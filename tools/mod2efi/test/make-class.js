/* Builds real .class files so the reader is tested against the format and not
   against a mock. Only the parts this tool reads are emitted: constant pool,
   a couple of methods with bytecode, and annotations. */

class Pool {
  constructor() {
    this.items = [null];
    this.index = new Map();
  }
  add(key, bytes) {
    if (this.index.has(key)) return this.index.get(key);
    const i = this.items.length;
    this.items.push(bytes);
    this.index.set(key, i);
    return i;
  }
  utf8(s) {
    const b = Buffer.from(s, 'utf8');
    const head = Buffer.alloc(3);
    head[0] = 1;
    head.writeUInt16BE(b.length, 1);
    return this.add('u:' + s, Buffer.concat([head, b]));
  }
  cls(name) {
    const n = this.utf8(name);
    const b = Buffer.alloc(3);
    b[0] = 7;
    b.writeUInt16BE(n, 1);
    return this.add('c:' + name, b);
  }
  nameType(name, desc) {
    const n = this.utf8(name);
    const d = this.utf8(desc);
    const b = Buffer.alloc(5);
    b[0] = 12;
    b.writeUInt16BE(n, 1);
    b.writeUInt16BE(d, 3);
    return this.add('nt:' + name + desc, b);
  }
  ref(tag, owner, name, desc) {
    const c = this.cls(owner);
    const nt = this.nameType(name, desc);
    const b = Buffer.alloc(5);
    b[0] = tag;
    b.writeUInt16BE(c, 1);
    b.writeUInt16BE(nt, 3);
    return this.add('r:' + tag + owner + name + desc, b);
  }
  /** CONSTANT_String */
  string(s) {
    const u = this.utf8(s);
    const b = Buffer.alloc(3);
    b[0] = 8;
    b.writeUInt16BE(u, 1);
    return this.add('str:' + s, b);
  }
  /** CONSTANT_Double. It takes two pool slots, so a zero-byte filler holds the
      second one — the reader has to skip it the way a real class file does. */
  dbl(v) {
    const b = Buffer.alloc(9);
    b[0] = 6;
    b.writeDoubleBE(v, 1);
    const i = this.add('dbl:' + v, b);
    const filler = this.add('filler:' + v, Buffer.alloc(0));
    if (filler !== i + 1) throw new Error('make-class: pool filler landed at ' + filler + ', not ' + (i + 1));
    return i;
  }
  method(owner, name, desc) { return this.ref(10, owner, name, desc); }
  field(owner, name, desc) { return this.ref(9, owner, name, desc); }
  toBuffer() {
    return Buffer.concat(this.items.slice(1));
  }
}

const u2 = v => { const b = Buffer.alloc(2); b.writeUInt16BE(v); return b; };
const u4 = v => { const b = Buffer.alloc(4); b.writeUInt32BE(v); return b; };

function elementValue(pool, v) {
  if (Array.isArray(v)) {
    return Buffer.concat([Buffer.from('['), u2(v.length), ...v.map(x => elementValue(pool, x))]);
  }
  if (v && typeof v === 'object' && v.enum && v.name) {
    return Buffer.concat([Buffer.from('e'), u2(pool.utf8(v.enum)), u2(pool.utf8(v.name))]);
  }
  if (v && typeof v === 'object' && v.annotation) {
    return Buffer.concat([Buffer.from('@'), annotationBody(pool, v.annotation)]);
  }
  return Buffer.concat([Buffer.from('s'), u2(pool.utf8(String(v)))]);
}

function annotationBody(pool, a) {
  const values = Object.entries(a.values || {});
  return Buffer.concat([
    u2(pool.utf8('L' + a.type + ';')),
    u2(values.length),
    ...values.map(([k, v]) => Buffer.concat([u2(pool.utf8(k)), elementValue(pool, v)]))
  ]);
}

function annotations(pool, list) {
  return Buffer.concat([u2(list.length), ...list.map(a => annotationBody(pool, a))]);
}

function attribute(pool, name, body) {
  return Buffer.concat([u2(pool.utf8(name)), u4(body.length), body]);
}

/**
 * writeClass({
 *   name, superName, interfaces,
 *   annotations: [{ type, values }],
 *   methods: [{ name, desc, code: Buffer, annotations: [{type, values}] }]
 * })
 */
function writeClass(spec) {
  const pool = new Pool();
  const thisIdx = pool.cls(spec.name);
  const superIdx = pool.cls(spec.superName || 'java/lang/Object');
  /* registered up front: the pool is serialised before the body is concatenated */
  const ifaceIdx = (spec.interfaces || []).map(i => pool.cls(i));

  const classAnnotations = spec.annotations && spec.annotations.length
    ? attribute(pool, 'RuntimeVisibleAnnotations', annotations(pool, spec.annotations))
    : null;

  const methods = (spec.methods || []).map(m => {
    const code = m.code || assemble(pool, m.insns || [{ op: 'return' }]);
    const codeAttr = Buffer.concat([
      u2(4), u2(4), u4(code.length), code, u2(0), u2(0)
    ]);
    const attrs = [attribute(pool, 'Code', codeAttr)];
    if (m.annotations && m.annotations.length) {
      attrs.push(attribute(pool, 'RuntimeVisibleAnnotations', annotations(pool, m.annotations)));
    }
    return Buffer.concat([
      u2(0x0001 | (m.static ? 0x0008 : 0)),              // public [static]
      u2(pool.utf8(m.name)),
      u2(pool.utf8(m.desc || '()V')),
      u2(attrs.length),
      ...attrs
    ]);
  });

  const body = Buffer.concat([
    u4(0xcafebabe), u2(0), u2(52),                       // java 8
    u2(pool.items.length),                               // constant_pool_count
    pool.toBuffer(),
    u2(0x0021),                                          // public super
    u2(thisIdx),
    u2(superIdx),
    u2(ifaceIdx.length),
    ...ifaceIdx.map(i => u2(i)),
    u2(0),                                               // fields
    u2(methods.length),
    ...methods,
    u2(classAnnotations ? 1 : 0),
    ...(classAnnotations ? [classAnnotations] : [])
  ]);
  return body;
}

/* Turns a tiny instruction list into real bytecode, adding pool entries as it
   goes. Two passes so labels and branches get real offsets. */
const LABEL_OPS = { goto: 0xa7, ifeq: 0x99, ifne: 0x9a, iflt: 0x9b, ifge: 0x9c, ifgt: 0x9d,
  ifle: 0x9e, ifnull: 0xc6, ifnonnull: 0xc7,
  if_icmpeq: 0x9f, if_icmpne: 0xa0, if_icmplt: 0xa1, if_icmpge: 0xa2,
  if_icmpgt: 0xa3, if_icmple: 0xa4, if_acmpeq: 0xa5, if_acmpne: 0xa6 };

function assemble(pool, insns) {
  /* pass 1: sizes; labels take no space but remember their pc */
  const labels = {};
  let pc = 0;
  const switchPad = p => (4 - ((p + 1) % 4)) % 4;         // padding after the opcode
  const switchSpan = (i, p) => i.op === 'tableswitch'
    ? 1 + switchPad(p) + 12 + 4 * (i.high - i.low + 1)
    : 1 + switchPad(p) + 8 + 8 * i.keys.length;
  const wideSpan = i => (i.inner === 'iinc' ? 6 : 4);

  insns.forEach(i => {
    if (i.op === 'label') { labels[i.name] = pc; return; }
    if (i.op === 'tableswitch' || i.op === 'lookupswitch') { pc += switchSpan(i, pc); return; }
    if (i.op === 'wide') { pc += wideSpan(i); return; }
    pc += insnSize(i);
  });

  /* pass 2: emit */
  const out = [];
  let at = 0;
  let mark = 0;
  const jump = (opcode, to) => {
    const rel = labels[to] - at;
    out.push(Buffer.from([opcode]), (() => { const b = Buffer.alloc(2); b.writeInt16BE(rel); return b; })());
  };

  insns.forEach(i => {
    if (i.op === 'label') return;
    const before = at;
    switch (i.op) {
      case 'invokestatic': out.push(Buffer.from([0xb8]), u2(pool.method(i.owner, i.name, i.desc))); break;
      case 'invokevirtual': out.push(Buffer.from([0xb6]), u2(pool.method(i.owner, i.name, i.desc))); break;
      case 'invokespecial': out.push(Buffer.from([0xb7]), u2(pool.method(i.owner, i.name, i.desc))); break;
      case 'getstatic': out.push(Buffer.from([0xb2]), u2(pool.field(i.owner, i.name, i.desc))); break;
      case 'getfield': out.push(Buffer.from([0xb4]), u2(pool.field(i.owner, i.name, i.desc))); break;
      case 'putfield': out.push(Buffer.from([0xb5]), u2(pool.field(i.owner, i.name, i.desc))); break;
      case 'putstatic': out.push(Buffer.from([0xb3]), u2(pool.field(i.owner, i.name, i.desc))); break;
      case 'new': out.push(Buffer.from([0xbb]), u2(pool.cls(i.className))); break;
      case 'ldc': {
        const idx = pool.string(i.str);
        out.push(Buffer.from([idx > 255 ? 0x13 : 0x12]));
        out.push(idx > 255 ? u2(idx) : Buffer.from([idx]));
        break;
      }
      case 'iconst': {
        const v = i.value;
        out.push(Buffer.from([v >= -1 && v <= 5 ? 0x03 + v : 0x10]));   // iconst_* or bipush
        if (!(v >= -1 && v <= 5)) out.push(Buffer.from([v & 0xff]));
        break;
      }
      case 'aconst_null': out.push(Buffer.from([0x01])); break;
      case 'newarray': out.push(Buffer.from([0xbc, i.atype === undefined ? 10 : i.atype])); break;
      case 'arraylength': out.push(Buffer.from([0xbe])); break;
      case 'iaload': out.push(Buffer.from([0x2e])); break;
      case 'iastore': out.push(Buffer.from([0x4f])); break;
      case 'aaload': out.push(Buffer.from([0x32])); break;
      case 'aastore': out.push(Buffer.from([0x53])); break;
      case 'iinc': out.push(Buffer.from([0x84, i.n & 0xff, i.value & 0xff])); break;
      case 'bipush': out.push(Buffer.from([0x10, i.value & 0xff])); break;
      case 'sipush': {
        out.push(Buffer.from([0x11]));
        const b = Buffer.alloc(2); b.writeInt16BE(i.value); out.push(b);
        break;
      }
      /* Xload_0/Xstore_0 sit at a fixed base, so the short forms are base + n */
      case 'iload': case 'aload': case 'fload': {
        const base = i.op === 'iload' ? 0x15 : i.op === 'aload' ? 0x19 : 0x17;
        const short = i.op === 'iload' ? 0x1a : i.op === 'aload' ? 0x2a : 0x22;
        if (i.n <= 3) out.push(Buffer.from([short + i.n]));
        else out.push(Buffer.from([base, i.n]));
        break;
      }
      case 'istore': case 'astore': case 'fstore': {
        const base = i.op === 'istore' ? 0x36 : i.op === 'astore' ? 0x3a : 0x38;
        const short = i.op === 'istore' ? 0x3b : i.op === 'astore' ? 0x4b : 0x43;
        if (i.n <= 3) out.push(Buffer.from([short + i.n]));
        else out.push(Buffer.from([base, i.n]));
        break;
      }
      case 'iinc': out.push(Buffer.from([0x84, i.n, i.value & 0xff])); break;
      case 'goto': jump(0xa7, i.to); break;
      case 'ifeq': case 'ifne': case 'iflt': case 'ifge': case 'ifgt': case 'ifle':
      case 'ifnull': case 'ifnonnull': case 'if_icmpeq': case 'if_icmpne':
      case 'if_icmplt': case 'if_icmpge': case 'if_icmpgt': case 'if_icmple':
      case 'if_acmpeq': case 'if_acmpne':
        jump(LABEL_OPS[i.op], i.to); break;
      case 'tableswitch': {
        const pad = (4 - ((before + 1) % 4)) % 4;
        const i32 = v => { const b = Buffer.alloc(4); b.writeInt32BE(v); return b; };
        out.push(Buffer.from([0xaa]), Buffer.alloc(pad));
        out.push(i32(labels[i.default] - before), i32(i.low), i32(i.high));
        for (let k = i.low; k <= i.high; k++) out.push(i32(labels[i.targets[k - i.low]] - before));
        break;
      }
      case 'lookupswitch': {
        const pad = (4 - ((before + 1) % 4)) % 4;
        const i32 = v => { const b = Buffer.alloc(4); b.writeInt32BE(v); return b; };
        out.push(Buffer.from([0xab]), Buffer.alloc(pad));
        out.push(i32(labels[i.default] - before), i32(i.keys.length));
        i.keys.forEach((k, n) => out.push(i32(k), i32(labels[i.targets[n]] - before)));
        break;
      }
      case 'wide': {
        const u2b = v => { const b = Buffer.alloc(2); b.writeUInt16BE(v); return b; };
        const inner = { iload: 0x15, aload: 0x19, istore: 0x36, astore: 0x3a, iinc: 0x84 }[i.inner];
        out.push(Buffer.from([0xc4, inner]), u2b(i.n));
        if (i.inner === 'iinc') {
          const b = Buffer.alloc(2); b.writeInt16BE(i.value);
          out.push(b);
        }
        break;
      }
      case 'ldc2_w': {
        const idx = i.pool !== undefined ? i.pool : pool.dbl(i.value);
        out.push(Buffer.from([0x14]), u2(idx));
        break;
      }
      case 'lushr': out.push(Buffer.from([0x7d])); break;
      case 'multianewarray': out.push(Buffer.from([0xc5]), u2(pool.cls(i.className)), Buffer.from([i.dims])); break;
      case 'd2i': out.push(Buffer.from([0x8e])); break;
      case 'dup2': out.push(Buffer.from([0x5c])); break;
      case 'dup_x2': out.push(Buffer.from([0x5b])); break;
      case 'monitorenter': out.push(Buffer.from([0xc2])); break;
      case 'monitorexit': out.push(Buffer.from([0xc3])); break;
      case 'goto_w': {
        out.push(Buffer.from([0xc8]));
        const b = Buffer.alloc(4); b.writeInt32BE(labels[i.to] - before); out.push(b);
        break;
      }
      case 'iadd': out.push(Buffer.from([0x60])); break;
      case 'isub': out.push(Buffer.from([0x64])); break;
      case 'imul': out.push(Buffer.from([0x68])); break;
      case 'idiv': out.push(Buffer.from([0x6c])); break;
      case 'irem': out.push(Buffer.from([0x70])); break;
      case 'ineg': out.push(Buffer.from([0x74])); break;
      case 'i2f': out.push(Buffer.from([0x86])); break;
      case 'f2i': out.push(Buffer.from([0x8b])); break;
      case 'ireturn': out.push(Buffer.from([0xac])); break;
      case 'areturn': out.push(Buffer.from([0xb0])); break;
      case 'return': out.push(Buffer.from([0xb1])); break;
      case 'pop': out.push(Buffer.from([0x57])); break;
      case 'dup': out.push(Buffer.from([0x59])); break;
      default: throw new Error('make-class: unknown insn ' + i.op);
    }
    at = before + out.slice(mark).reduce((n, b) => n + b.length, 0);
    mark = out.length;
  });
  return Buffer.concat(out);
}

function insnSize(i) {
  switch (i.op) {
    case 'label': return 0;
    case 'invokestatic': case 'invokevirtual': case 'invokespecial':
    case 'getstatic': case 'getfield': case 'putfield': case 'putstatic':
    case 'new': return 3;
    case 'iconst': return (i.value >= -1 && i.value <= 5) ? 1 : 2;
    case 'aconst_null': return 1;
    case 'newarray': return 2;
    case 'arraylength': case 'iaload': case 'iastore': case 'aaload': case 'aastore': return 1;
    case 'iinc': return 3;
    case 'bipush': return 2;
    case 'sipush': return 3;
    case 'iload': case 'aload': case 'fload':
    case 'istore': case 'astore': case 'fstore': return i.n <= 3 ? 1 : 2;
    case 'iinc': return 3;
    case 'goto': case 'ifeq': case 'ifne': case 'iflt': case 'ifge': case 'ifgt': case 'ifle':
    case 'ifnull': case 'ifnonnull': case 'if_icmpeq': case 'if_icmpne':
    case 'if_icmplt': case 'if_icmpge': case 'if_icmpgt': case 'if_icmple':
    case 'if_acmpeq': case 'if_acmpne': return 3;
    case 'ldc': return 2;
    case 'ldc2_w': case 'goto_w': return 5;
    case 'multianewarray': return 4;
    case 'lushr': case 'd2i': case 'dup2': case 'dup_x2':
    case 'monitorenter': case 'monitorexit': return 1;
    case 'tableswitch': case 'lookupswitch': case 'wide':
      throw new Error('make-class: ' + i.op + ' needs its pc, handled in assemble()');
    default: return 1;
  }
}

module.exports = { writeClass, Pool, u2, u4, assemble };
