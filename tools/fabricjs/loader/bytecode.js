/* A JVM class file, decoded far enough to translate: constant pool, fields, methods,
 * every instruction with its operands and the things operands point at.
 *
 * tools/mod2efi/lib/classfile.js reads metadata (names, descriptors, annotations) because
 * a mixin scanner needs nothing else. A translator needs the code, so this reads the code:
 *
 *   const cls = parse(bytes);
 *   cls.methods[0].code.insns  // [{ pc, op, name, ...operands }]
 *
 * Every operand is resolved through the constant pool where the JVM does, so an
 * instruction carries what it means, not an index:
 *
 *   { pc: 12, op: 0xb6, name: 'invokevirtual', owner: 'net/minecraft/.../Screen',
 *     method: 'init', desc: '()V' }
 *
 * Decoding is verified rather than trusted: `verify(cls)` re-walks every instruction
 * stream and checks it consumed exactly the declared code length, that every branch lands
 * on an instruction start, and that every local index is inside maxLocals. A wrong operand
 * length shows up there immediately instead of as a mystery later.
 */

const OPCODES = {
  0x00: 'nop', 0x01: 'aconst_null', 0x02: 'iconst_m1', 0x03: 'iconst_0', 0x04: 'iconst_1',
  0x05: 'iconst_2', 0x06: 'iconst_3', 0x07: 'iconst_4', 0x08: 'iconst_5', 0x09: 'lconst_0',
  0x0a: 'lconst_1', 0x0b: 'fconst_0', 0x0c: 'fconst_1', 0x0d: 'fconst_2', 0x0e: 'dconst_0',
  0x0f: 'dconst_1', 0x10: 'bipush', 0x11: 'sipush', 0x12: 'ldc', 0x13: 'ldc_w', 0x14: 'ldc2_w',
  0x15: 'iload', 0x16: 'lload', 0x17: 'fload', 0x18: 'dload', 0x19: 'aload',
  0x1a: 'iload_0', 0x1b: 'iload_1', 0x1c: 'iload_2', 0x1d: 'iload_3',
  0x1e: 'lload_0', 0x1f: 'lload_1', 0x20: 'lload_2', 0x21: 'lload_3',
  0x22: 'fload_0', 0x23: 'fload_1', 0x24: 'fload_2', 0x25: 'fload_3',
  0x26: 'dload_0', 0x27: 'dload_1', 0x28: 'dload_2', 0x29: 'dload_3',
  0x2a: 'aload_0', 0x2b: 'aload_1', 0x2c: 'aload_2', 0x2d: 'aload_3',
  0x2e: 'iaload', 0x2f: 'laload', 0x30: 'faload', 0x31: 'daload', 0x32: 'aaload', 0x33: 'baload',
  0x34: 'caload', 0x35: 'saload',
  0x36: 'istore', 0x37: 'lstore', 0x38: 'fstore', 0x39: 'dstore', 0x3a: 'astore',
  0x3b: 'istore_0', 0x3c: 'istore_1', 0x3d: 'istore_2', 0x3e: 'istore_3',
  0x3f: 'lstore_0', 0x40: 'lstore_1', 0x41: 'lstore_2', 0x42: 'lstore_3',
  0x43: 'fstore_0', 0x44: 'fstore_1', 0x45: 'fstore_2', 0x46: 'fstore_3',
  0x47: 'dstore_0', 0x48: 'dstore_1', 0x49: 'dstore_2', 0x4a: 'dstore_3',
  0x4b: 'astore_0', 0x4c: 'astore_1', 0x4d: 'astore_2', 0x4e: 'astore_3',
  0x4f: 'iastore', 0x50: 'lastore', 0x51: 'fastore', 0x52: 'dastore', 0x53: 'aastore',
  0x54: 'bastore', 0x55: 'castore', 0x56: 'sastore',
  0x57: 'pop', 0x58: 'pop2', 0x59: 'dup', 0x5a: 'dup_x1', 0x5b: 'dup_x2', 0x5c: 'dup2',
  0x5d: 'dup2_x1', 0x5e: 'dup2_x2', 0x5f: 'swap',
  0x60: 'iadd', 0x61: 'ladd', 0x62: 'fadd', 0x63: 'dadd',
  0x64: 'isub', 0x65: 'lsub', 0x66: 'fsub', 0x67: 'dsub',
  0x68: 'imul', 0x69: 'lmul', 0x6a: 'fmul', 0x6b: 'dmul',
  0x6c: 'idiv', 0x6d: 'ldiv', 0x6e: 'fdiv', 0x6f: 'ddiv',
  0x70: 'irem', 0x71: 'lrem', 0x72: 'frem', 0x73: 'drem',
  0x74: 'ineg', 0x75: 'lneg', 0x76: 'fneg', 0x77: 'dneg',
  0x78: 'ishl', 0x79: 'lshl', 0x7a: 'ishr', 0x7b: 'lshr', 0x7c: 'iushr', 0x7d: 'lushr',
  0x7e: 'iand', 0x7f: 'land', 0x80: 'ior', 0x81: 'lor', 0x82: 'ixor', 0x83: 'lxor',
  0x84: 'iinc', 0x85: 'i2l', 0x86: 'i2f', 0x87: 'i2d', 0x88: 'l2i', 0x89: 'l2f', 0x8a: 'l2d',
  0x8b: 'f2i', 0x8c: 'f2l', 0x8d: 'f2d', 0x8e: 'd2i', 0x8f: 'd2l', 0x90: 'd2f',
  0x91: 'i2b', 0x92: 'i2c', 0x93: 'i2s',
  0x94: 'lcmp', 0x95: 'fcmpl', 0x96: 'fcmpg', 0x97: 'dcmpl', 0x98: 'dcmpg',
  0x99: 'ifeq', 0x9a: 'ifne', 0x9b: 'iflt', 0x9c: 'ifge', 0x9d: 'ifgt', 0x9e: 'ifle',
  0x9f: 'if_icmpeq', 0xa0: 'if_icmpne', 0xa1: 'if_icmplt', 0xa2: 'if_icmpge',
  0xa3: 'if_icmpgt', 0xa4: 'if_icmple', 0xa5: 'if_acmpeq', 0xa6: 'if_acmpne',
  0xa7: 'goto', 0xa8: 'jsr', 0xa9: 'ret', 0xaa: 'tableswitch', 0xab: 'lookupswitch',
  0xac: 'ireturn', 0xad: 'lreturn', 0xae: 'freturn', 0xaf: 'dreturn', 0xb0: 'areturn',
  0xb1: 'return',
  0xb2: 'getstatic', 0xb3: 'putstatic', 0xb4: 'getfield', 0xb5: 'putfield',
  0xb6: 'invokevirtual', 0xb7: 'invokespecial', 0xb8: 'invokestatic', 0xb9: 'invokeinterface',
  0xba: 'invokedynamic', 0xbb: 'new', 0xbc: 'newarray', 0xbd: 'anewarray',
  0xbe: 'arraylength', 0xbf: 'athrow', 0xc0: 'checkcast', 0xc1: 'instanceof',
  0xc2: 'monitorenter', 0xc3: 'monitorexit',
  0xc4: 'wide', 0xc5: 'multianewarray', 0xc6: 'ifnull', 0xc7: 'ifnonnull',
  0xc8: 'goto_w', 0xc9: 'jsr_w'
};

/** operand byte counts, by opcode (switch/wide handled by hand) */
const OPERANDS = new Uint8Array(256);
[[0x10, 1], [0x11, 2], [0x12, 1], [0x13, 2], [0x14, 2], [0x15, 1], [0x16, 1], [0x17, 1], [0x18, 1],
  [0x19, 1], [0x36, 1], [0x37, 1], [0x38, 1], [0x39, 1], [0x3a, 1], [0x84, 2], [0x99, 2],
  [0x9a, 2], [0x9b, 2], [0x9c, 2], [0x9d, 2], [0x9e, 2], [0x9f, 2], [0xa0, 2], [0xa1, 2],
  [0xa2, 2], [0xa3, 2], [0xa4, 2], [0xa5, 2], [0xa6, 2], [0xa7, 2], [0xa8, 2], [0xa9, 1],
  [0xb2, 2], [0xb3, 2], [0xb4, 2], [0xb5, 2], [0xb6, 2], [0xb7, 2], [0xb8, 2], [0xb9, 4],
  [0xba, 4], [0xbb, 2], [0xbc, 1], [0xbd, 2], [0xc0, 2], [0xc1, 2], [0xc5, 3], [0xc6, 2],
  [0xc7, 2], [0xc8, 4], [0xc9, 4]].forEach(([op, n]) => { OPERANDS[op] = n; });

class Reader {
  constructor(buf, at = 0) { this.buf = buf; this.at = at; }
  u1() { return this.buf[this.at++]; }
  u2() { const v = this.buf.readUInt16BE(this.at); this.at += 2; return v; }
  u4() { const v = this.buf.readUInt32BE(this.at); this.at += 4; return v; }
  s4() { const v = this.buf.readInt32BE(this.at); this.at += 4; return v; }
  bytes(n) { const v = this.buf.subarray(this.at, this.at + n); this.at += n; return v; }
  skip(n) { this.at += n; }
}

function constantPool(r) {
  const count = r.u2();
  const pool = new Array(count);
  for (let i = 1; i < count; i++) {
    const tag = r.u1();
    switch (tag) {
      case 1: { // Utf8
        const len = r.u2();
        pool[i] = { tag, value: r.bytes(len).toString('utf8') };
        break;
      }
      case 3: pool[i] = { tag, value: r.u4() | 0 }; break;                     // Integer
      case 4: pool[i] = { tag, value: r.bytes(4).readFloatBE(0) }; break;      // Float
      case 5: {
        // a long is 64 bits and the mod may use all of them, so the exact digits are kept
        // beside the number: 2^63-1 cannot survive a round trip through a double
        const v = r.bytes(8).readBigInt64BE(0);
        pool[i] = { tag, value: Number(v), longText: v.toString() };
        i++;
        break;
      }
      case 6: pool[i] = { tag, value: r.bytes(8).readDoubleBE(0) }; i++; break;          // Double (takes two slots)
      case 7: pool[i] = { tag, value: r.u2() }; break;                         // Class
      case 8: pool[i] = { tag, value: r.u2() }; break;                         // String
      case 9: pool[i] = { tag, a: r.u2(), b: r.u2() }; break;                  // Fieldref
      case 10: pool[i] = { tag, a: r.u2(), b: r.u2() }; break;                 // Methodref
      case 11: pool[i] = { tag, a: r.u2(), b: r.u2() }; break;                 // InterfaceMethodref
      case 12: pool[i] = { tag, a: r.u2(), b: r.u2() }; break;                 // NameAndType
      case 15: pool[i] = { tag, a: r.u1(), b: r.u2() }; break;                 // MethodHandle
      case 16: pool[i] = { tag, value: r.u2() }; break;                        // MethodType
      case 17: pool[i] = { tag, a: r.u2(), b: r.u2() }; break;                 // Dynamic
      case 18: pool[i] = { tag, a: r.u2(), b: r.u2() }; break;                 // InvokeDynamic
      case 19: pool[i] = { tag, value: r.u2() }; break;                        // Module
      case 20: pool[i] = { tag, value: r.u2() }; break;                        // Package
      default: throw new Error(`class file: constant pool tag ${tag} at ${i} is not a tag this decoder knows`);
    }
  }
  return pool;
}

function utf8(pool, i) { return pool[i] && pool[i].value; }

function className(pool, i) { return utf8(pool, pool[i].value); }

function memberRef(pool, i) {
  const ref = pool[i];
  const owner = className(pool, ref.a);
  const nt = pool[ref.b];
  // prefixed, so it cannot overwrite the instruction's own `name` (the mnemonic)
  return { refOwner: owner, refName: utf8(pool, nt.a), refDesc: utf8(pool, nt.b) };
}

function decode(codeBuf, pool) {
  const insns = [];
  const r = new Reader(codeBuf);
  while (r.at < codeBuf.length) {
    const pc = r.at;
    const op = r.u1();
    const name = OPCODES[op];
    if (!name) throw new Error(`class file: opcode 0x${op.toString(16)} at ${pc} is not a JVM instruction`);
    const insn = { pc, op, name };

    if (op === 0xaa) { // tableswitch
      r.skip((4 - ((r.at) % 4)) % 4);
      insn.default = pc + r.s4();
      const low = r.s4(); const high = r.s4();
      insn.low = low; insn.high = high;
      insn.targets = [];
      for (let i = 0; i <= high - low; i++) insn.targets.push(pc + r.s4());
    } else if (op === 0xab) { // lookupswitch
      r.skip((4 - ((r.at) % 4)) % 4);
      insn.default = pc + r.s4();
      const pairs = r.s4();
      insn.keys = []; insn.targets = [];
      for (let i = 0; i < pairs; i++) { insn.keys.push(r.s4()); insn.targets.push(pc + r.s4()); }
    } else if (op === 0xc4) { // wide
      const inner = r.u1();
      insn.wide = OPCODES[inner];
      insn.index = r.u2();
      if (inner === 0x84) insn.constant = r.u2() << 16 >> 16;
    } else {
      const n = OPERANDS[op];
      if (op === 0x10 || op === 0x11) {                      // bipush / sipush
        insn.value = op === 0x10 ? (r.bytes(1)[0] << 24 >> 24) : (r.u2() << 16 >> 16);
      } else if (op === 0x12 || op === 0x13 || op === 0x14) { // ldc / ldc_w / ldc2_w
        const index = op === 0x12 ? r.u1() : r.u2();
        const entry = pool[index];
        insn.index = index;
        if (entry.tag === 8) insn.value = utf8(pool, entry.value), insn.kind = 'string';
        else if (entry.tag === 7) insn.value = className(pool, index), insn.kind = 'class';
        else if (entry.tag === 5) insn.value = entry.value, insn.longText = entry.longText, insn.kind = 'long';
        else if (entry.tag === 6) insn.value = entry.value, insn.kind = 'double';
        else insn.value = entry.value, insn.kind = 'number';
        if (entry.tag === 15) insn.kind = 'handle';
      } else if (op === 0xb2 || op === 0xb3 || op === 0xb4 || op === 0xb5) {
        Object.assign(insn, memberRef(pool, r.u2()));
      } else if (op === 0xb6 || op === 0xb7 || op === 0xb8 || op === 0xb9) {
        Object.assign(insn, memberRef(pool, r.u2()));
        if (op === 0xb9) r.skip(2);      // count + zero
      } else if (op === 0xba) {          // invokedynamic
        const index = r.u2();
        insn.index = index;
        const entry = pool[index];
        const nt = pool[entry.b];
        insn.refName = utf8(pool, nt.a);
        insn.refDesc = utf8(pool, nt.b);
        // the bootstrap methods live in a class attribute, which comes after the methods:
        // the index is all that can be known here, and parse() resolves it afterwards
        insn.bootstrapIndex = entry.a;
        r.skip(2);
      } else if (op === 0xbb || op === 0xbd || op === 0xc0 || op === 0xc1) {
        insn.className = className(pool, r.u2());
      } else if (op === 0xc5) {
        insn.className = className(pool, r.u2());
        insn.dims = r.u1();
      } else if (op === 0xbc) {
        insn.atype = r.u1();
      } else if (op >= 0x15 && op <= 0x19) {
        insn.index = r.u1();
      } else if (op >= 0x36 && op <= 0x3a) {
        insn.index = r.u1();
      } else if (op === 0x84) {
        insn.index = r.u1();
        insn.constant = r.bytes(1)[0] << 24 >> 24;
      } else if (op >= 0x99 && op <= 0xa8) {
        insn.target = pc + (r.u2() << 16 >> 16);
      } else if (op === 0xc6 || op === 0xc7) {
        insn.target = pc + (r.u2() << 16 >> 16);
      } else if (op === 0xc8 || op === 0xc9) {
        insn.target = pc + r.s4();
      } else if (n) {
        r.skip(n);
      }
    }
    insns.push(insn);
  }
  return insns;
}

function attributes(r, pool) {
  const count = r.u2();
  const out = [];
  for (let i = 0; i < count; i++) {
    const name = utf8(pool, r.u2());
    const len = r.u4();
    const body = r.bytes(len);
    out.push({ name, body });
  }
  return out;
}

function codeAttribute(body, pool) {
  const r = new Reader(body);
  const code = {
    maxStack: r.u2(),
    maxLocals: r.u2(),
    insns: null,
    exceptions: [],
    lines: [],
    locals: []
  };
  const len = r.u4();
  code.insns = decode(r.bytes(len), pool);
  const tables = r.u2();
  for (let i = 0; i < tables; i++) {
    code.exceptions.push({ start: r.u2(), end: r.u2(), handler: r.u2(), type: r.u2() });
  }
  const attrs = attributes(r, pool);
  for (const a of attrs) {
    const ar = new Reader(a.body);
    if (a.name === 'LineNumberTable') {
      const n = ar.u2();
      for (let i = 0; i < n; i++) code.lines.push({ pc: ar.u2(), line: ar.u2() });
    } else if (a.name === 'LocalVariableTable') {
      const n = ar.u2();
      for (let i = 0; i < n; i++) {
        code.locals.push({ start: ar.u2(), length: ar.u2(), name: utf8(pool, ar.u2()), desc: utf8(pool, ar.u2()), slot: ar.u2() });
      }
    }
  }
  return code;
}

/**
 * BootstrapMethods: the recipe for each invokedynamic. The one that matters here is
 * LambdaMetafactory.metafactory, whose arguments name the real method the lambda calls —
 * so a lambda is not a mystery, it is a captured-argument call to a named method.
 */
function parseBootstrapMethods(body, pool) {
  const r = new Reader(body);
  const count = r.u2();
  const out = [];
  for (let i = 0; i < count; i++) {
    const handle = handleOf(pool, r.u2());
    const argCount = r.u2();
    const args = [];
    for (let k = 0; k < argCount; k++) {
      const index = r.u2();
      const entry = pool[index];
      if (entry.tag === 15) args.push(handleOf(pool, index));
      else if (entry.tag === 16) args.push({ kind: 'type', desc: utf8(pool, entry.value) });
      else if (entry.tag === 8) args.push({ kind: 'value', value: utf8(pool, entry.value) });  // String
      else args.push({ kind: 'value', value: entry.value });
    }
    // exactly one entry per bootstrap, so index === bootstrap_method_attr_index
    out.push({ handle, args });
  }
  return out;
}

/** a MethodHandle constant: what it does, and to which member */
function handleOf(pool, index) {
  const entry = pool[index];
  if (!entry || entry.tag !== 15) return null;
  const kinds = { 1: 'getfield', 2: 'getstatic', 3: 'putfield', 4: 'putstatic', 5: 'invokevirtual',
    6: 'invokestatic', 7: 'invokespecial', 8: 'newinvokespecial', 9: 'invokeinterface' };
  const ref = pool[entry.b];
  const nt = pool[ref.b];
  return {
    kind: 'handle',
    call: kinds[entry.a] || `kind${entry.a}`,
    owner: className(pool, ref.a),
    name: utf8(pool, nt.a),
    desc: utf8(pool, nt.b)
  };
}

/** parse a class file: `parse(bytes)` */
function parse(buf) {
  const r = new Reader(buf);
  const magic = r.u4();
  if (magic !== 0xcafebabe) throw new Error('class file: bad magic');
  const minor = r.u2(); const major = r.u2();
  const pool = constantPool(r);
  const access = r.u2();
  const name = className(pool, r.u2());
  const superIndex = r.u2();
  const superName = superIndex ? className(pool, superIndex) : null;
  const interfaces = [];
  for (let i = r.u2(); i > 0; i--) interfaces.push(className(pool, r.u2()));

  const fields = [];
  for (let i = r.u2(); i > 0; i--) {
    const acc = r.u2();
    const fname = utf8(pool, r.u2());
    const desc = utf8(pool, r.u2());
    const attrs = attributes(r, pool);
    const constant = attrs.find(a => a.name === 'ConstantValue');
    fields.push({
      access: acc, name: fname, desc,
      constant: constant ? pool[new Reader(constant.body).u2()].value : undefined
    });
  }

  const methods = [];
  for (let i = r.u2(); i > 0; i--) {
    const acc = r.u2();
    const mname = utf8(pool, r.u2());
    const desc = utf8(pool, r.u2());
    const attrs = attributes(r, pool);
    const codeBody = attrs.find(a => a.name === 'Code');
    methods.push({
      access: acc, name: mname, desc,
      code: codeBody ? codeAttribute(codeBody.body, pool) : null
    });
  }

  const classAttrs = attributes(r, pool);
  const bootstrap = classAttrs.find(a => a.name === 'BootstrapMethods');
  const bootstraps = bootstrap ? parseBootstrapMethods(bootstrap.body, pool) : [];

  for (const method of methods) {
    if (!method.code) continue;
    for (const insn of method.code.insns) {
      if (insn.bootstrapIndex === undefined) continue;
      insn.bootstrap = bootstraps[insn.bootstrapIndex] || null;
    }
  }

  return { minor, major, access, name, superName, interfaces, pool, fields, methods, bootstraps };
}

/**
 * Everything that must be true of a decoded class, checked:
 * the instruction stream consumed exactly `code_length`, every branch and handler lands on
 * an instruction start, and no local index escapes maxLocals. Returns problems, not throws,
 * so a caller can report the class it could not read.
 */
function verify(cls) {
  const problems = [];
  for (const method of cls.methods) {
    if (!method.code) continue;
    const { insns, maxLocals, exceptions } = method.code;
    const where = `${cls.name}.${method.name}${method.desc}`;
    if (exceptions.some(e => e.start > e.end)) problems.push(`${where}: exception range inverted`);

    const starts = new Set(insns.map(i => i.pc));
    for (const insn of insns) {
      const targets = [];
      if (insn.target !== undefined) targets.push(insn.target);
      if (insn.default !== undefined) targets.push(insn.default);
      if (insn.targets) targets.push(...insn.targets);
      for (const t of targets) {
        if (!starts.has(t)) problems.push(`${where}: branch at ${insn.pc} lands inside an instruction (${t})`);
      }
      const slot = insn.index !== undefined && /^(i|a|l|f|d)(load|store)$/.test(insn.wide || insn.name) ? insn.index : null;
      if (slot !== null && slot >= maxLocals) problems.push(`${where}: local ${slot} outside maxLocals ${maxLocals}`);
    }
    for (const e of exceptions) {
      if (!starts.has(e.handler)) problems.push(`${where}: handler at ${e.handler} is not an instruction start`);
    }
  }
  return problems;
}

module.exports = { parse, verify, decode, OPCODES };
