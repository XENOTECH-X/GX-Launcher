/* A class file writer, small on purpose.
 *
 * The emitter has to be tested on bytecode whose answer is known, and there is no javac in
 * the sandbox. So the fixture is assembled here instead of compiled: a method is a list of
 * instructions, labels resolve to offsets, and the result is a real class file the decoder
 * reads back — which also means every fixture doubles as a round-trip test of the decoder.
 *
 *   const a = new Assembler({ maxLocals: 2, maxStack: 2 });
 *   a.iload(0); a.iload(1); a.iadd(); a.returnInt();
 *   const bytes = classFile({ name: 'demo/Arith', methods: [{ name: 'add', desc: '(II)I', code: a }] });
 */

const ACCESS = { PUBLIC: 0x0001, PRIVATE: 0x0002, STATIC: 0x0008, FINAL: 0x0010 };

const OP = {
  nop: 0x00, aconst_null: 0x01, iconst_m1: 0x02,
  iconst_0: 0x03, iconst_1: 0x04, iconst_2: 0x05, iconst_3: 0x06, iconst_4: 0x07, iconst_5: 0x08,
  bipush: 0x10, sipush: 0x11, ldc: 0x12, ldc_w: 0x13,
  iload: 0x15, lload: 0x16, fload: 0x17, dload: 0x18, aload: 0x19,
  iload_0: 0x1a, iload_1: 0x1b, iload_2: 0x1c, iload_3: 0x1d,
  aload_0: 0x2a, aload_1: 0x2b, aload_2: 0x2c, aload_3: 0x2d,
  istore: 0x36, astore: 0x3a,
  istore_0: 0x3b, istore_1: 0x3c, istore_2: 0x3d, istore_3: 0x3e,
  astore_0: 0x4b, astore_1: 0x4c, astore_2: 0x4d, astore_3: 0x4e,
  pop: 0x57, pop2: 0x58, dup: 0x59, dup2: 0x5c, swap: 0x5f,
  lsub: 0x65, dadd: 0x63, lshl: 0x79, i2l: 0x85, l2i: 0x88, lcmp: 0x94, dreturn: 0xaf,
  iadd: 0x60, ladd: 0x61, isub: 0x64, imul: 0x68, idiv: 0x6c, irem: 0x70, ineg: 0x74,
  iinc: 0x84,
  ifeq: 0x99, ifne: 0x9a, iflt: 0x9b, ifge: 0x9c, ifgt: 0x9d, ifle: 0x9e,
  if_icmpeq: 0x9f, if_icmpne: 0xa0, if_icmplt: 0xa1, if_icmpge: 0xa2, if_icmpgt: 0xa3, if_icmple: 0xa4,
  if_acmpeq: 0xa5, if_acmpne: 0xa6, goto: 0xa7,
  tableswitch: 0xaa, lookupswitch: 0xab,
  ireturn: 0xac, lreturn: 0xad, areturn: 0xb0, return: 0xb1,
  getstatic: 0xb2, putstatic: 0xb3, getfield: 0xb4, putfield: 0xb5,
  invokevirtual: 0xb6, invokespecial: 0xb7, invokestatic: 0xb8, invokeinterface: 0xb9,
  new: 0xbb, anewarray: 0xbd, checkcast: 0xc0, instanceof: 0xc1
};

class Assembler {
  constructor({ maxLocals = 8, maxStack = 8 } = {}) {
    this.maxLocals = maxLocals;
    this.maxStack = maxStack;
    this.ops = [];
    this.labels = new Map();
    this.labelAt = 0;
  }

  /** a fresh label; `mark` says where it lands */
  label(name = null) {
    const key = name || `L${this.labelAt++}`;
    this.labels.set(key, null);
    return key;
  }

  mark(key) {
    this.labels.set(key, this.ops.length);
    return this;
  }

  op(name, ...operands) {
    this.ops.push({ name, operands });
    return this;
  }

  // conveniences
  iconst(n) { return this.op(n >= -1 && n <= 5 ? 'iconst_' + n : 'bipush', n); }
  iload(n) { return this.op('iload', n); }
  istore(n) { return this.op('istore', n); }
  aload(n) { return this.op('aload', n); }
  astore(n) { return this.op('astore', n); }
  iadd() { return this.op('iadd'); }
  isub() { return this.op('isub'); }
  imul() { return this.op('imul'); }
  idiv() { return this.op('idiv'); }
  irem() { return this.op('irem'); }
  ineg() { return this.op('ineg'); }
  pop() { return this.op('pop'); }
  dup() { return this.op('dup'); }
  returnInt() { return this.op('ireturn'); }
  returnRef() { return this.op('areturn'); }
  returnVoid() { return this.op('return'); }
  iinc(slot, amount) { return this.op('iinc', slot, amount); }
  goto(label) { return this.op('goto', { label }); }
  ifeq(label) { return this.op('ifeq', { label }); }
  ifne(label) { return this.op('ifne', { label }); }
  ifIc(cmp, label) { return this.op('if_icmp' + cmp, { label }); }
  invokestatic(owner, name, desc) { return this.op('invokestatic', { owner, name, desc }); }
  invokevirtual(owner, name, desc) { return this.op('invokevirtual', { owner, name, desc }); }
  getstatic(owner, name, desc) { return this.op('getstatic', { owner, name, desc }); }
  putstatic(owner, name, desc) { return this.op('putstatic', { owner, name, desc }); }
  newOp(owner) { return this.op('new', { owner }); }
  ldc(value) { return this.op('ldc', { value }); }
  /** raw bytes, for the opcodes this assembler has no helper for (a refusal test, say) */
  raw(name) { return this.op(name); }
}

/* ---------- writing the file ---------- */

function u1(n) { return [n & 0xff]; }
function u2(n) { return [(n >> 8) & 0xff, n & 0xff]; }
function u4(n) { return [(n >> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff]; }

class Pool {
  constructor() {
    this.entries = [];
    this.index = new Map();
    this.utf8Cache = new Map();
  }

  add(key, bytes) {
    if (this.index.has(key)) return this.index.get(key);
    const at = this.entries.length + 1;   // slot 0 is unused
    this.entries.push(bytes);
    this.index.set(key, at);
    return at;
  }

  utf8(text) {
    if (this.utf8Cache.has(text)) return this.utf8Cache.get(text);
    const bytes = Buffer.from(text, 'utf8');
    const at = this.add('utf8:' + text, [1, ...u2(bytes.length), ...bytes]);
    this.utf8Cache.set(text, at);
    return at;
  }

  klass(name) { return this.add('class:' + name, [7, ...u2(this.utf8(name))]); }
  integer(value) { return this.add('int:' + value, [3, ...u4(value)]); }
  string(text) { return this.add('str:' + text, [8, ...u2(this.utf8(text))]); }
  nameAndType(name, desc) { return this.add('nt:' + name + desc, [12, ...u2(this.utf8(name)), ...u2(this.utf8(desc))]); }

  member(kind, owner, name, desc) {
    const tag = { field: 9, method: 10 }[kind];
    return this.add(`${kind}:${owner}.${name}${desc}`,
      [tag, ...u2(this.klass(owner)), ...u2(this.nameAndType(name, desc))]);
  }

  bytes() {
    return [0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 52, ...u2(this.entries.length + 1), ...this.entries.flat()];
  }
}

/* ---------- annotations ----------
 * Mixin's annotations are @Retention(CLASS), so they are written as
 * `RuntimeInvisibleAnnotations` — the same attribute the reader looks in. Element values are
 * written the way the reader resolves them: a string as a Utf8 index, a class as a Utf8
 * descriptor index (not a CONSTANT_Class), an enum as its type and its name, a nested
 * annotation or an array recursively.
 */

function elementValue(pool, value) {
  if (value && typeof value === 'object' && value.annotation) {
    return [0x40, ...annotationBytes(pool, value.annotation)];      // '@'
  }
  if (Array.isArray(value)) {
    return [0x5b, ...u2(value.length), ...value.flatMap(v => elementValue(pool, v))];  // '['
  }
  if (value && typeof value === 'object') {
    if (value.enum) {
      const [type, name] = Array.isArray(value.enum) ? value.enum : [value.enum, value.name];
      return [0x65, ...u2(pool.utf8(type)), ...u2(pool.utf8(name))];  // 'e'
    }
    if (value.class) return [0x63, ...u2(pool.utf8(value.class))];    // 'c'
  }
  if (typeof value === 'boolean') return [0x5a, ...u2(pool.integer(value ? 1 : 0))];  // 'Z'
  if (typeof value === 'number' && Number.isInteger(value)) {
    return [0x49, ...u2(pool.integer(value))];                        // 'I'
  }
  return [0x73, ...u2(pool.utf8(String(value)))];                     // 's'
}

/** `{ type: 'org/spongepowered/asm/mixin/injection/Inject', values: {…} }` -> annotation bytes */
function annotationBytes(pool, annotation) {
  const type = String(annotation.type || '').replace(/\./g, '/');
  const descriptor = type.startsWith('L') ? type : `L${type};`;
  const pairs = Object.entries(annotation.values || {});
  return [
    ...u2(pool.utf8(descriptor)),
    ...u2(pairs.length),
    ...pairs.flatMap(([name, value]) => [...u2(pool.utf8(name)), ...elementValue(pool, value)])
  ];
}

/** one attribute, with its length filled in */
function attribute(pool, name, body) {
  return [...u2(pool.utf8(name)), ...u4(body.length), ...body];
}

function annotationAttribute(pool, annotations) {
  if (!annotations || !annotations.length) return [];
  const body = [...u2(annotations.length), ...annotations.flatMap(a => annotationBytes(pool, a))];
  return attribute(pool, 'RuntimeInvisibleAnnotations', body);
}

function assembleCode(assembler, pool) {
  // pass one: sizes, so labels land where they will really be
  const offsets = [];
  let at = 0;
  for (const item of assembler.ops) {
    offsets.push(at);
    at += sizeOf(item);
  }
  offsets.push(at);

  const resolve = (target) => {
    const index = assembler.labels.get(target.label);
    if (index === null || index === undefined) throw new Error(`assemble: label ${target.label} is never marked`);
    return offsets[index];
  };

  const out = [];
  assembler.ops.forEach((item, i) => {
    const pc = offsets[i];
    const name = item.name;
    const operands = item.operands;
    switch (name) {
      case 'iconst_m1': case 'iconst_0': case 'iconst_1': case 'iconst_2': case 'iconst_3': case 'iconst_4': case 'iconst_5':
      case 'iadd': case 'isub': case 'imul': case 'idiv': case 'irem': case 'ineg':
      case 'pop': case 'dup': case 'swap': case 'ireturn': case 'areturn': case 'return':
      case 'nop': case 'aconst_null':
        out.push(OP[name]);
        break;
      case 'bipush': out.push(OP.bipush, operands[0] & 0xff); break;
      case 'sipush': out.push(OP.sipush, ...u2(operands[0])); break;
      case 'iload': case 'lload': case 'fload': case 'dload': case 'aload':
      case 'istore': case 'lstore': case 'fstore': case 'dstore': case 'astore':
        out.push(OP[name], operands[0] & 0xff);
        break;
      case 'iinc': out.push(OP.iinc, operands[0] & 0xff, operands[1] & 0xff); break;
      case 'goto': case 'ifeq': case 'ifne': case 'iflt': case 'ifge': case 'ifgt': case 'ifle':
      case 'if_icmpeq': case 'if_icmpne': case 'if_icmplt': case 'if_icmpge': case 'if_icmpgt': case 'if_icmple':
        out.push(OP[name], ...u2(resolve(operands[0]) - pc));
        break;
      case 'invokeinterface': {
        /* invokeinterface carries the argument slot count and a zero byte after the member */
        const member = pool.member('method', operands[0].owner, operands[0].name, operands[0].desc);
        const slots = (operands[0].desc.match(/[^)]*?\)/) ? operands[0].desc.slice(1, operands[0].desc.indexOf(')')) : '');
        const count = (operands[0].count !== undefined ? operands[0].count : 1 + paramsCount(slots)) & 0xff;
        out.push(OP.invokeinterface, ...u2(member), count, 0x00);
        break;
      }
      case 'invokestatic': case 'invokevirtual': case 'invokespecial':
      case 'getstatic': case 'putstatic': case 'getfield': case 'putfield': {
        const kind = name.startsWith('get') || name.startsWith('put') ? 'field' : 'method';
        out.push(OP[name], ...u2(pool.member(kind, operands[0].owner, operands[0].name, operands[0].desc)));
        break;
      }
      case 'new': out.push(OP.new, ...u2(pool.klass(operands[0].owner))); break;
      case 'anewarray': out.push(OP.anewarray, ...u2(pool.klass(operands[0].owner))); break;
      case 'checkcast': out.push(OP.checkcast, ...u2(pool.klass(operands[0].owner))); break;
      case 'ldc': {
        const value = operands[0].value;
        const index = typeof value === 'number' ? pool.integer(value) : pool.string(value);
        out.push(OP.ldc, index & 0xff);
        break;
      }
      default:
        // any opcode with no operands can still be assembled, which is what a refusal
        // test needs: the point is that the emitter meets it, not that it is supported
        if (OP[name] !== undefined && operands.length === 0) out.push(OP[name]);
        else throw new Error(`assemble: ${name} has no encoder yet`);
    }
  });
  if (out.some(b => typeof b !== 'number' || Number.isNaN(b))) {
    throw new Error(`assemble: an operand came out as ${out.find(b => typeof b !== 'number' || Number.isNaN(b))}`);
  }
  return { bytes: out, length: at };
}

/** how many values a descriptor's parameter list holds, counting longs and doubles twice */
function paramsCount(text) {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '[') continue;
    if (c === 'L') { i = text.indexOf(';', i); n++; continue; }
    n += (c === 'J' || c === 'D') ? 2 : 1;
  }
  return n;
}

function sizeOf(item) {
  const name = item.name;
  if (name === 'bipush' || name === 'ldc') return 2;
  /* a load or a store with an index: two bytes, whichever type it moves — this is what a
   * branch offset is measured against, so it has to include the types the tests use */
  if (/^(i|l|f|d|a)(load|store)$/.test(name)) return 2;
  if (name === 'sipush' || name === 'iinc' || name === 'new' || name === 'anewarray' || name === 'checkcast' || name === 'invokestatic' ||
      name === 'invokevirtual' || name === 'invokespecial' || name === 'getstatic' || name === 'putstatic' ||
      name === 'getfield' || name === 'putfield') return 3;
  if (name === 'invokeinterface') return 5;
  if (name === 'goto' || /^if/.test(name)) return 3;
  return 1;
}

/** build a class file: { name, superName, interfaces, access, fields, methods } */
function classFile({
  name,
  superName = 'java/lang/Object',
  interfaces = [],
  access = ACCESS.PUBLIC,
  fields = [],
  methods = [],
  annotations = []
}) {
  const pool = new Pool();
  const thisClass = pool.klass(name);
  const superClass = superName ? pool.klass(superName) : 0;
  const interfaceIndices = interfaces.map(i => pool.klass(i));

  const classAnnotations = annotationAttribute(pool, annotations);

  const fieldEntries = fields.map(f => {
    const entry = [0x00, 0x00, ...u2(pool.utf8(f.name)), ...u2(pool.utf8(f.desc)), 0x00, 0x00];
    entry[0] = (f.access || ACCESS.PUBLIC | ACCESS.STATIC) >> 8;
    entry[1] = (f.access || ACCESS.PUBLIC | ACCESS.STATIC) & 0xff;
    return entry;
  });

  const methodEntries = methods.map(m => {
    const acc = m.access === undefined ? ACCESS.PUBLIC | ACCESS.STATIC : m.access;
    const annotations = annotationAttribute(pool, m.annotations);
    const head = [...u2(acc), ...u2(pool.utf8(m.name)), ...u2(pool.utf8(m.desc)),
      ...u2(annotations.length ? 2 : 1)];
    const code = assembleCode(m.code, pool);
    const body = [
      ...u2(m.maxStack !== undefined ? m.maxStack : m.code.maxStack),
      ...u2(m.maxLocals !== undefined ? m.maxLocals : m.code.maxLocals),
      ...u4(code.length),
      ...code.bytes,
      0x00, 0x00,     // exception table
      0x00, 0x00      // code attributes
    ];
    return [
      ...head,
      ...attribute(pool, 'Code', body),
      ...annotations
    ];
  });

  const out = [
    ...pool.bytes(),
    ...u2(access),
    ...u2(thisClass),
    ...u2(superClass),
    ...u2(interfaceIndices.length), ...interfaceIndices.flatMap(i => u2(i)),
    ...u2(fieldEntries.length), ...fieldEntries.flat(),
    ...u2(methodEntries.length), ...methodEntries.flat(),
    ...(classAnnotations.length ? u2(1) : u2(0)), ...classAnnotations
  ];
  return Buffer.from(out);
}

module.exports = { Assembler, classFile, ACCESS, OP };
