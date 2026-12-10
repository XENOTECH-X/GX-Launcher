/* A JVM class-file reader — just enough of one to answer the only question this
   tool asks: "which Minecraft things does this class touch, and where does it
   patch them in?" No bytecode is executed; it is walked for its references. */

const utf8 = buf => buf.toString('utf8');

/* operand sizes for every opcode, so the walker lands on instruction starts */
const LEN = (() => {
  /* Int16Array, not Uint8Array: the variable-length markers are -1 and -2, and
     a Uint8Array silently stores them as 255 and 254. That turned every
     tableswitch, lookupswitch and wide into a 255-byte "instruction", which
     desynced the walk and produced getstatic operands pointing at whatever
     constant pool entry the garbage bytes named. */
  const t = new Int16Array(256).fill(1);
  // 0x10 bipush, 0x12 ldc, 0x15-0x19 loads, 0x36-0x3a stores, 0xa9 ret, 0xbc newarray
  [0x10, 0x12, 0x15, 0x16, 0x17, 0x18, 0x19, 0x36, 0x37, 0x38, 0x39, 0x3a, 0xa9, 0xbc]
    .forEach(op => { t[op] = 2; });
  // 0x11 sipush, 0x13/0x14 ldc_w/ldc2_w, 0x84 iinc, branches, 0xb2-0xb8 refs,
  // 0xbb new, 0xbd anewarray, 0xc0 checkcast, 0xc1 instanceof, 0xc6/0xc7 ifnull
  [0x11, 0x13, 0x14, 0x84, 0x99, 0x9a, 0x9b, 0x9c, 0x9d, 0x9e, 0x9f, 0xa0, 0xa1, 0xa2,
   0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xbb,
   0xbd, 0xc0, 0xc1, 0xc6, 0xc7].forEach(op => { t[op] = 3; });
  t[0xc5] = 4;          // multianewarray
  t[0xb9] = 5;          // invokeinterface
  t[0xba] = 5;          // invokedynamic
  t[0xc8] = 5;          // goto_w
  t[0xc9] = 5;          // jsr_w
  t[0xaa] = -1;         // tableswitch (variable)
  t[0xab] = -1;         // lookupswitch (variable)
  t[0xc4] = -2;         // wide (variable)
  return t;
})();

/* Turns a method's code array into instructions with their operands resolved:
   { pc, op, size, value?, index?, ref?, target?, next? }. Anything the walker
   cannot size is skipped rather than guessed at. */
function decode(buf, start, len, pool) {
  const out = [];
  const end = start + len;

  const str = i => (pool[i] && pool[i].tag === 1 ? pool[i].value : '');
  const className = i => {
    const e = pool[i];
    return e && e.tag === 7 ? str(e.classIndex) : '';
  };
  const constant = i => {
    const e = pool[i];
    if (!e) return undefined;
    if (e.tag === 8) return str(e.stringIndex);
    if (e.tag === 7) return className(i);
    return e.value;
  };
  const memberRef = i => {
    const e = pool[i];
    if (!e || (e.tag !== 9 && e.tag !== 10 && e.tag !== 11)) return undefined;
    const nt = pool[e.nameTypeIndex] || {};
    return { owner: className(e.classIndex).replace(/\//g, '.'), name: str(nt.nameIndex), desc: str(nt.descriptorIndex), tag: e.tag };
  };

  let at = start;
  while (at < end) {
    const pc = at - start;
    const op = buf[at];
    const size = LEN[op];
    if (size === undefined) { at++; continue; }

    if (size === -1) {                    // tableswitch / lookupswitch
      at++;                               // opcode
      const afterOp = at - start;
      at += (4 - (afterOp % 4)) % 4;      // padding is relative to the code start
      const defaultTarget = pc + buf.readInt32BE(at); at += 4;
      const cases = [];
      if (op === 0xaa) {
        const low = buf.readInt32BE(at); at += 4;
        const high = buf.readInt32BE(at); at += 4;
        for (let k = low; k <= high; k++) { cases.push([k, pc + buf.readInt32BE(at)]); at += 4; }
      } else {
        const n = buf.readInt32BE(at); at += 4;
        for (let k = 0; k < n; k++) {
          const key = buf.readInt32BE(at);
          cases.push([key, pc + buf.readInt32BE(at + 4)]);
          at += 8;
        }
      }
      out.push({ pc, op, size: at - start - pc, defaultTarget, cases });
      continue;
    }
    if (size === -2) {                    // wide
      const next = buf[at + 1];
      const span = next === 0x84 ? 6 : 4;
      const insn = { pc, op, size: span, next, index: buf.readUInt16BE(at + 2) };
      if (next === 0x84) insn.value = buf.readInt16BE(at + 4);
      out.push(insn);
      at += span;
      continue;
    }

    const insn = { pc, op, size };
    if (size === 2) {
      insn.index = buf[at + 1];
    } else if (size === 3) {
      insn.index = buf.readUInt16BE(at + 1);
    } else if (op === 0xb9 || op === 0xba) {
      insn.index = buf.readUInt16BE(at + 1);
    }

    if (op === 0x10) insn.value = buf.readInt8(at + 1);          // bipush
    else if (op === 0x11) insn.value = buf.readInt16BE(at + 1);   // sipush
    else if (op === 0x84) {                                       // iinc: u1 slot, s1 delta
      insn.index = buf[at + 1];
      insn.value = buf.readInt8(at + 2);
    }
    else if (op === 0x12) insn.value = constant(buf[at + 1]);
    else if (op === 0x13 || op === 0x14) insn.value = constant(insn.index);
    else if ((op >= 0xb2 && op <= 0xb5) || (op >= 0xb6 && op <= 0xb9)) {
      /* the ref is what the translator wants, but keep the raw index and tag:
         if the entry is not a field/method reference the method's code was
         decoded out of alignment, and the translator has to be able to say so
         instead of dying on an undefined dereference */
      insn.ref = memberRef(insn.index);
      insn.refIndex = insn.index;
      insn.refTag = pool[insn.index] ? pool[insn.index].tag : 0;
    }
    else if (op === 0xbb || op === 0xbd || op === 0xc0 || op === 0xc1) insn.className = className(insn.index);
    else if (op === 0xbc) insn.atype = buf[at + 1];                // newarray element type
    else if (op === 0xc5) { insn.className = className(buf.readUInt16BE(at + 1)); insn.dims = buf[at + 3]; }
    else if ((op >= 0x99 && op <= 0xa8) || op === 0xc6 || op === 0xc7) {
      insn.target = pc + buf.readInt16BE(at + 1);      // if*/goto/jsr and ifnull/ifnonnull
    }
    else if (op === 0xc8 || op === 0xc9) {
      insn.isWideBranch = true;
      insn.target = pc + buf.readInt32BE(at + 1);      // goto_w / jsr_w: a 4-byte offset
    }

    out.push(insn);
    at += size;
  }

  /* ---------- self-audit ----------
     A bytecode walk that loses alignment does not throw: it reads the next
     "instruction" out of the middle of an operand, and the only symptom shows
     up much later as a symbol pointing at the wrong constant pool entry. Check
     the invariants here instead, so a desync is named where it starts —
     with the bytes, so it can be reported without shipping the jar. */
  const problems = [];
  const pcs = new Set(out.map(i => i.pc));
  const hex = pc => buf.slice(start + pc, Math.min(start + pc + 8, end)).toString('hex');
  out.forEach(i => {
    if (i.op >= 0xca) problems.push({ pc: i.pc, what: 'reserved or unknown opcode 0x' + i.op.toString(16), near: hex(i.pc) });
    if (i.target !== undefined && !pcs.has(i.target)) {
      problems.push({ pc: i.pc, what: 'branch to ' + i.target + ', which is not an instruction boundary', near: hex(i.pc) });
    }
    if (i.cases) {
      i.cases.forEach(([, t]) => {
        if (!pcs.has(t)) problems.push({ pc: i.pc, what: 'switch case to ' + t + ', which is not an instruction boundary', near: hex(i.pc) });
      });
      if (!pcs.has(i.defaultTarget)) problems.push({ pc: i.pc, what: 'switch default to ' + i.defaultTarget + ', which is not an instruction boundary', near: hex(i.pc) });
    }
  });
  if (out.length && out[out.length - 1].pc + out[out.length - 1].size !== len) {
    problems.push({ pc: out[out.length - 1].pc, what: 'the walk ended at ' + (out[out.length - 1].pc + out[out.length - 1].size) + ' of ' + len + ' bytes', near: hex(out[out.length - 1].pc) });
  }
  if (problems.length) out.problems = problems;
  return out;
}

function parse(buf, opts) {
  /* Mixin's annotations are @Retention(CLASS), so they live in
     RuntimeInvisibleAnnotations — invisible to the JVM, and to a reader that only
     looks at the visible list. Off by default so every existing caller keeps the
     byte-for-byte behaviour it had; tools/fabricjs/loader turns it on. */
  const invisible = !!(opts && opts.invisibleAnnotations);
  let at = 0;
  const u1 = () => buf[at++];
  const u2 = () => { const v = buf.readUInt16BE(at); at += 2; return v; };
  const u4 = () => { const v = buf.readUInt32BE(at); at += 4; return v; };
  const skip = n => { at += n; };

  if (u4() !== 0xcafebabe) throw new Error('not a class file');
  const minor = u2();
  const major = u2();

  /* ---------- constant pool ---------- */
  const count = u2();
  const pool = new Array(count);
  for (let i = 1; i < count; i++) {
    const tag = u1();
    switch (tag) {
      case 1: { const len = u2(); pool[i] = { tag, value: utf8(buf.slice(at, at + len)) }; skip(len); break; }
      case 3: pool[i] = { tag, value: buf.readInt32BE(at) }; skip(4); break;
      case 4: pool[i] = { tag, value: buf.readFloatBE(at) }; skip(4); break;
      /* long and double take two pool slots, and their value is worth keeping:
         ldc2_w is how mods push clock times and large literals */
      case 5: pool[i] = { tag, value: Number(buf.readBigInt64BE(at)) }; skip(8); i++; break;
      case 6: pool[i] = { tag, value: buf.readDoubleBE(at) }; skip(8); i++; break;
      case 7: pool[i] = { tag, classIndex: u2() }; break;
      case 8: pool[i] = { tag, stringIndex: u2() }; break;
      case 9: case 10: case 11: pool[i] = { tag, classIndex: u2(), nameTypeIndex: u2() }; break;
      case 12: pool[i] = { tag, nameIndex: u2(), descriptorIndex: u2() }; break;
      case 15: pool[i] = { tag, kind: u1(), refIndex: u2() }; break;
      case 16: pool[i] = { tag, descriptorIndex: u2() }; break;
      case 17: case 18: pool[i] = { tag, bootstrapIndex: u2(), nameTypeIndex: u2() }; break;
      case 19: case 20: pool[i] = { tag, nameIndex: u2() }; break;
      default: throw new Error('bad constant pool tag ' + tag + ' at ' + i);
    }
  }

  const str = i => (pool[i] && pool[i].tag === 1 ? pool[i].value : '');
  const className = i => {
    const e = pool[i];
    return e && e.tag === 7 ? str(e.classIndex) : '';
  };
  const refOf = i => {
    const e = pool[i];
    if (!e) return null;
    if (e.tag === 9 || e.tag === 10 || e.tag === 11) {
      const nt = pool[e.nameTypeIndex] || {};
      return { owner: className(e.classIndex), name: str(nt.nameIndex), desc: str(nt.descriptorIndex), kind: e.tag };
    }
    if (e.tag === 7) return { owner: className(e.classIndex), name: '', desc: '', kind: 7 };
    return null;
  };

  /* ---------- annotations (@Mixin, @Inject, @At, …) ----------
     Values are resolved to plain JS here, so the analyzer never has to know
     about the constant pool. */

  function elementValue() {
    const tag = String.fromCharCode(u1());
    switch (tag) {
      case 's': case 'c': return str(u2());
      case 'B': case 'C': case 'D': case 'F': case 'I': case 'J': case 'S': case 'Z': {
        const e = pool[u2()];
        return e && typeof e.value !== 'undefined' ? e.value : null;
      }
      case 'e': return { enum: str(u2()), name: str(u2()) };
      case '@': return { annotation: annotation() };
      case '[': {
        const n = u2();
        const out = [];
        for (let i = 0; i < n; i++) out.push(elementValue());
        return out;
      }
      default: throw new Error('bad element_value tag ' + tag);
    }
  }

  function annotation() {
    const type = annotationNameOf(str(u2()));
    const pairs = u2();
    const values = {};
    for (let i = 0; i < pairs; i++) {
      const key = str(u2());
      values[key] = elementValue();
    }
    return { type, values };
  }

  function annotationNameOf(type) {
    return String(type || '').replace(/^L/, '').replace(/;$/, '').replace(/\//g, '.');
  }

  function readAnnotations() {
    const n = u2();
    const out = [];
    for (let i = 0; i < n; i++) out.push(annotation());
    return out;
  }

  /* ---------- members ---------- */
  const refs = { classes: new Set(), methods: new Set(), fields: new Set(), gl: new Set() };
  const noteRef = r => {
    if (!r || !r.owner) return;
    const owner = r.owner.replace(/\//g, '.');
    if (r.kind === 7) { refs.classes.add(owner); return; }
    const target = owner + (r.name ? '#' + r.name : '') + (r.desc ? ' ' + r.desc : '');
    (r.kind === 9 ? refs.fields : refs.methods).add(target);
    /* owning a called member counts as touching the class, which is what the
       analyzer's "Minecraft surface" list is built from */
    refs.classes.add(owner);
  };

  function codeRefs(len) {
    const end = at + len;
    const codeStart = at;
    while (at < end) {
      const op = buf[at];
      const size = LEN[op];
      if (size === undefined) { at++; continue; }
      if (size === -1) {                  // tableswitch / lookupswitch
        at++;
        /* padding is counted from the start of the code array, not the file */
        at += (4 - ((at - codeStart) % 4)) % 4;
        if (op === 0xaa) {
          at += 4;                        // default
          const low = buf.readInt32BE(at); at += 4;
          const high = buf.readInt32BE(at); at += 4;
          at += (high - low + 1) * 4;
        } else {
          at += 4;                        // default
          const n = buf.readInt32BE(at); at += 4;
          at += n * 8;
        }
        continue;
      }
      if (size === -2) {                  // wide
        const next = buf[at + 1];
        at += next === 0x84 ? 6 : 4;
        continue;
      }
      if (op >= 0xb2 && op <= 0xb8) noteRef(refOf(buf.readUInt16BE(at + 1)));
      else if (op === 0xbb || op === 0xbd || op === 0xc0 || op === 0xc1) {
        noteRef({ kind: 7, owner: className(buf.readUInt16BE(at + 1)) });
      } else if (op === 0x12) {
        const e = pool[buf[at + 1]];
        if (e && e.tag === 8) noteRef(refOf(e.stringIndex));
      } else if (op === 0x13 || op === 0x14) {
        const e = pool[buf.readUInt16BE(at + 1)];
        if (e && e.tag === 8) noteRef(refOf(e.stringIndex));
      }
      at += size;
    }
    at = end;
  }

  function member(isMethod) {
    const access = u2();
    const name = str(u2());
    const desc = str(u2());
    const attrs = u2();
    const annotations = [];
    let code = null;
    for (let i = 0; i < attrs; i++) {
      const attrName = str(u2());
      const len = u4();
      const stop = at + len;
      if (attrName === 'Code') {
        skip(4);                       // max_stack + max_locals
        const codeLen = u4();
        code = { offset: at, length: codeLen };
        skip(codeLen);
        at = stop;
      } else if (attrName === 'RuntimeVisibleAnnotations' || (invisible && attrName === 'RuntimeInvisibleAnnotations')) {
        readAnnotations().forEach(a => annotations.push(a));
        at = stop;
      } else {
        at = stop;
      }
    }
    return { access, name, desc, annotations, code, isMethod };
  }

  const access = u2();
  const thisIndex = u2();
  const superIndex = u2();
  const ifaceCount = u2();
  const interfaces = [];
  for (let i = 0; i < ifaceCount; i++) interfaces.push(className(u2()));

  const fieldCount = u2();
  const fields = [];
  for (let i = 0; i < fieldCount; i++) fields.push(member(false));

  const methodCount = u2();
  const methods = [];
  for (let i = 0; i < methodCount; i++) {
    const m = member(true);
    methods.push(m);
  }

  const classAnnotations = [];
  const classAttrs = u2();
  for (let i = 0; i < classAttrs; i++) {
    const attrName = str(u2());
    const len = u4();
    const stop = at + len;
    if (attrName === 'RuntimeVisibleAnnotations' || (invisible && attrName === 'RuntimeInvisibleAnnotations')) {
      readAnnotations().forEach(a => classAnnotations.push(a));
    }
    at = stop;
  }

  /* every string literal in the pool — coremod transformers name their patch
     targets this way ("net.minecraft.client.Minecraft") */
  const stringPool = new Set();
  for (let i = 1; i < count; i++) {
    const e = pool[i];
    if (e && e.tag === 8) {
      const v = str(e.stringIndex);
      if (v && v.length < 200) stringPool.add(v);
    }
  }

  /* second pass: bytecode references (needs the pool to be complete) */
  methods.forEach(m => {
    if (!m.code) return;
    const save = at;
    at = m.code.offset;
    codeRefs(m.code.length);
    at = save;
  });

  /* third pass: a decoded instruction list per method, for the translator */
  methods.forEach(m => {
    m.insns = m.code ? decode(buf, m.code.offset, m.code.length, pool) : null;
  });

  return {
    major, minor, access,
    name: className(thisIndex),
    superName: className(superIndex),
    interfaces,
    fields: fields.map(f => ({ name: f.name, desc: f.desc, access: f.access })),
    methods: methods.map(m => ({
      name: m.name, desc: m.desc, access: m.access,
      annotations: m.annotations,
      hasCode: !!m.code,
      /* kept so a decode problem can be reported with the actual bytes */
      codeOffset: m.code ? m.code.offset : 0,
      codeLength: m.code ? m.code.length : 0,
      insns: m.insns
    })),
    annotations: classAnnotations,
    strings: [...stringPool],
    refs: {
      classes: [...refs.classes].sort(),
      methods: [...refs.methods].sort(),
      fields: [...refs.fields].sort()
    }
  };
}

/** annotation type, without the L…; wrapper: org/spongepowered/asm/mixin/injection/Inject */
function annotationName(type) {
  return String(type || '').replace(/^L/, '').replace(/;$/, '');
}

module.exports = { parse, annotationName };
