/* Java bytecode → JavaScript, for the subset that shows up in mod code.
 *
 * This is not a decompiler and it does not run a JVM. It turns a method's
 * instruction list into a small stack machine in JS: a `switch (pc)` loop with
 * one case per instruction, which is what bytecode is. That keeps control flow
 * (if/goto/loops) exactly as the Java had it, without pretending to recover
 * structured code that is not there.
 *
 * Anything the subset does not cover fails the whole method — a half-translated
 * body would be worse than an honest TODO. The caller gets the reason.
 *
 * Calls into Minecraft become CALL("owner#name", args) so the port has one
 * obvious place to wire each one (WIRING, in the emitted file) instead of
 * guesses scattered through the logic.
 */

/** How many bytecode steps one body may take in a single call. A HUD or tick
    handler that needs this many is looping forever, not drawing. */
const MAX_STEPS = 2000000;

const OP = {
  NOP: 0x00, ACONST_NULL: 0x01,
  ICONST_M1: 0x02, ICONST_0: 0x03, ICONST_5: 0x08,
  LCONST_0: 0x09, FCONST_0: 0x0b, DCONST_0: 0x0e,
  BIPUSH: 0x10, SIPUSH: 0x11, LDC: 0x12, LDC_W: 0x13, LDC2_W: 0x14,
  ILOAD: 0x15, LLOAD: 0x16, FLOAD: 0x17, DLOAD: 0x18, ALOAD: 0x19,
  ILOAD_0: 0x1a, LLOAD_0: 0x1e, FLOAD_0: 0x22, DLOAD_0: 0x26, ALOAD_0: 0x2a,
  ISTORE: 0x36, LSTORE: 0x37, FSTORE: 0x38, DSTORE: 0x39, ASTORE: 0x3a,
  ISTORE_0: 0x3b, LSTORE_0: 0x3f, FSTORE_0: 0x43, DSTORE_0: 0x47, ASTORE_0: 0x4b,
  POP: 0x57, POP2: 0x58, DUP: 0x59, DUP_X1: 0x5a, DUP_X2: 0x5b,
  DUP2: 0x5c, DUP2_X1: 0x5d, DUP2_X2: 0x5e, SWAP: 0x5f,
  IADD: 0x60, LADD: 0x61, FADD: 0x62, DADD: 0x63,
  ISUB: 0x64, LSUB: 0x65, FSUB: 0x66, DSUB: 0x67,
  IMUL: 0x68, LMUL: 0x69, FMUL: 0x6a, DMUL: 0x6b,
  IDIV: 0x6c, LDIV: 0x6d, FDIV: 0x6e, DDIV: 0x6f,
  IREM: 0x70, LREM: 0x71, FREM: 0x72, DREM: 0x73,
  INEG: 0x74, LNEG: 0x75, FNEG: 0x76, DNEG: 0x77,
  ISHL: 0x78, LSHL: 0x79, ISHR: 0x7a, LSHR: 0x7b, IUSHR: 0x7c, LUSHR: 0x7d,
  IAND: 0x7e, LAND: 0x7f, IOR: 0x80, LOR: 0x81, IXOR: 0x82, LXOR: 0x83,
  IINC: 0x84,
  I2L: 0x85, I2F: 0x86, I2D: 0x87, L2I: 0x88, L2F: 0x89, L2D: 0x8a,
  F2I: 0x8b, F2L: 0x8c, F2D: 0x8d, D2I: 0x8e, D2L: 0x8f, D2F: 0x90,
  I2B: 0x91, I2C: 0x92, I2S: 0x93, LCMP: 0x94, FCMPL: 0x95, FCMPG: 0x96,
  IFEQ: 0x99, IFNE: 0x9a, IFLT: 0x9b, IFGE: 0x9c, IFGT: 0x9d, IFLE: 0x9e,
  IF_ICMPEQ: 0x9f, IF_ICMPNE: 0xa0, IF_ICMPLT: 0xa1, IF_ICMPGE: 0xa2,
  IF_ICMPGT: 0xa3, IF_ICMPLE: 0xa4, IF_ACMPEQ: 0xa5, IF_ACMPNE: 0xa6,
  GOTO: 0xa7, JSR: 0xa8, RET: 0xa9, TABLESWITCH: 0xaa, LOOKUPSWITCH: 0xab,
  IRETURN: 0xac, LRETURN: 0xad, FRETURN: 0xae, DRETURN: 0xaf, ARETURN: 0xb0, RETURN: 0xb1,
  GETSTATIC: 0xb2, PUTSTATIC: 0xb3, GETFIELD: 0xb4, PUTFIELD: 0xb5,
  INVOKEVIRTUAL: 0xb6, INVOKESPECIAL: 0xb7, INVOKESTATIC: 0xb8, INVOKEINTERFACE: 0xb9,
  INVOKEDYNAMIC: 0xba, NEW: 0xbb, NEWARRAY: 0xbc, ANEWARRAY: 0xbd, ARRAYLENGTH: 0xbe,
  ATHROW: 0xbf, CHECKCAST: 0xc0, INSTANCEOF: 0xc1,
  IALOAD: 0x2e, LALOAD: 0x2f, FALOAD: 0x30, DALOAD: 0x31, AALOAD: 0x32,
  BALOAD: 0x33, CALOAD: 0x34, SALOAD: 0x35,
  IASTORE: 0x4f, LASTORE: 0x50, FASTORE: 0x51, DASTORE: 0x52, AASTORE: 0x53,
  BASTORE: 0x54, CASTORE: 0x55, SASTORE: 0x56,
  MONITORENTER: 0xc2, MONITOREXIT: 0xc3, MULTIANEWARRAY: 0xc5,
  IFNULL: 0xc6, IFNONNULL: 0xc7
};

const NAME = {};
Object.keys(OP).forEach(k => { NAME[OP[k]] = k.toLowerCase(); });

/* how each opcode reads in a report */
function opName(op) {
  if (NAME[op]) return NAME[op];
  if (op >= OP.ILOAD_0 && op <= OP.ILOAD_0 + 3) return 'iload_' + (op - OP.ILOAD_0);
  if (op >= OP.LLOAD_0 && op <= OP.LLOAD_0 + 3) return 'lload_' + (op - OP.LLOAD_0);
  if (op >= OP.FLOAD_0 && op <= OP.FLOAD_0 + 3) return 'fload_' + (op - OP.FLOAD_0);
  if (op >= OP.DLOAD_0 && op <= OP.DLOAD_0 + 3) return 'dload_' + (op - OP.DLOAD_0);
  if (op >= OP.ALOAD_0 && op <= OP.ALOAD_0 + 3) return 'aload_' + (op - OP.ALOAD_0);
  if (op >= OP.ISTORE_0 && op <= OP.ISTORE_0 + 3) return 'istore_' + (op - OP.ISTORE_0);
  if (op >= OP.ASTORE_0 && op <= OP.ASTORE_0 + 3) return 'astore_' + (op - OP.ASTORE_0);
  return 'op 0x' + op.toString(16);
}

/** Number of argument values a method descriptor takes. */
function argCount(desc) {
  const inner = String(desc || '').slice(1, String(desc || '').indexOf(')'));
  let n = 0;
  for (let i = 0; i < inner.length; i++) {
    if (inner[i] === '[') { continue; }
    if (inner[i] === 'L') { n++; i = inner.indexOf(';', i); continue; }
    n++;
  }
  return n;
}

/** Return descriptor letter, e.g. 'V', 'I', 'L' for objects. */
function returnKind(desc) {
  const r = String(desc || '').slice(String(desc || '').indexOf(')') + 1);
  if (r === 'V') return 'V';
  if (r.startsWith('L') || r.startsWith('[')) return 'L';
  return r;
}

/**
 * translate({ name, desc, insns }, { selfName, localMethods }) →
 *   { ok: true, js, calls: [...], cases }
 *   { ok: false, reason, unsupported: [...] }
 */
function translate(method, opts) {
  const options = opts || {};
  const insns = method.insns || [];
  if (!insns.length) return { ok: false, reason: 'no bytecode' };

  const unsupported = new Set();
  const calls = new Map();
  const labels = new Map();                 // pc → case lines
  insns.forEach(i => labels.set(i.pc, []));

  const fail = (insn, why) => {
    unsupported.add(why || opName(insn.op));
  };

  /* A symbol operand has to be a field/method reference. When it is not, the
     class's code array was decoded out of alignment (an opcode we sized wrong,
     or a constant pool we read wrong), and the honest thing is to name the
     entry and fail this one method — not to crash the whole conversion on an
     undefined dereference. */
  const symbol = (insn, what) => {
    if (insn.ref) return insn.ref;
    const tag = insn.refTag === undefined ? 'missing' : insn.refTag;
    fail(insn, what + ' at pc ' + insn.pc + ' reads constant pool entry ' + insn.refIndex
      + ' (tag ' + tag + '), not a field/method reference — this method decoded out of alignment');
    return null;
  };

  const locals = (options.isStatic ? 0 : 1) + argCount(method.desc);
  const local = n => 'l' + n;
  const nextPc = i => i.pc + i.size;
  const gotoLine = (i, target) => (target === nextPc(i)
    ? 'pc = ' + nextPc(i) + '; break;'
    : 'pc = ' + target + '; break;');

  const bin = (opjs) => ({
    push: '',
    lines: ['{ var $b = s.pop(), $a = s.pop(); s.push($a ' + opjs + ' $b); }']
  });

  const binInt = (opjs) => ({
    push: '',
    lines: ['{ var $b = s.pop(), $a = s.pop(); s.push(($a ' + opjs + ' $b) | 0); }']
  });

  const seen = new Set();
  insns.forEach(i => {
    const L = labels.get(i.pc);
    const op = i.op;
    const next = nextPc(i);
    const fall = 'pc = ' + next + '; break;';

    const call = (isStatic) => {
      const ref = i.ref;
      if (!ref) { fail(i, 'call without a symbol'); return; }
      const id = ref.owner + '#' + ref.name;
      const n = argCount(ref.desc) + (isStatic ? 0 : 1);
      calls.set(id, ref.desc);
      /* the operands sit on the stack deepest-first, so they come off backwards */
      L.push('{ var $a = POPN(' + n + '); s.push(CALL(' + JSON.stringify(id) + ', $a'
        + (isStatic ? ', true' : '') + ')); }');
      L.push(fall);
    };

    switch (op) {
      case OP.NOP: L.push(fall); break;
      case OP.ACONST_NULL: L.push('s.push(null);', fall); break;

      case OP.ICONST_M1: case OP.ICONST_0: case 0x04: case 0x05: case 0x06: case 0x07: case OP.ICONST_5:
        L.push('s.push(' + (op - OP.ICONST_0) + ');', fall); break;
      case OP.LCONST_0: case 0x0a: case OP.FCONST_0: case 0x0c: case 0x0d:
      case OP.DCONST_0: case 0x0f:
        L.push('s.push(' + ({ 0x09: 0, 0x0a: 1, 0x0b: 0, 0x0c: 1, 0x0d: 2, 0x0e: 0, 0x0f: 1 })[op] + ');', fall);
        break;
      case OP.BIPUSH: case OP.SIPUSH:
        L.push('s.push(' + Number(i.value || 0) + ');', fall); break;
      case OP.LDC: case OP.LDC_W: {
        const v = i.value;
        if (typeof v === 'string') L.push('s.push(' + JSON.stringify(v) + ');', fall);
        else if (typeof v === 'number') L.push('s.push(' + v + ');', fall);
        else fail(i, 'ldc of a class/constant');
        break;
      }
      case OP.LDC2_W: {
        const v = i.value;
        if (typeof v !== 'number') { fail(i, 'a long/double constant this decoder could not read'); break; }
        L.push('s.push(' + (Number.isFinite(v) ? v : 0) + ');', fall);
        break;
      }

      case OP.ILOAD: case OP.LLOAD: case OP.FLOAD: case OP.DLOAD: case OP.ALOAD:
        L.push('s.push(' + local(i.index) + ');', fall); break;
      case OP.ISTORE: case OP.LSTORE: case OP.FSTORE: case OP.DSTORE: case OP.ASTORE:
        L.push(local(i.index) + ' = s.pop();', fall); break;

      case OP.IINC: L.push(local(i.index) + ' = (' + local(i.index) + ' | 0) + ' + Number(i.value || 0) + ';', fall); break;

      case OP.POP: L.push('s.pop();', fall); break;
      case OP.POP2: L.push('s.pop(); s.pop();', fall); break;
      case OP.DUP: L.push('s.push(s[s.length - 1]);', fall); break;
      case OP.DUP_X1: L.push('{ var $1 = s.pop(), $2 = s.pop(); s.push($1, $2, $1); }', fall); break;
      /* the two-slot forms. A Java long/double is one JS number here, so the
         single-slot and two-slot variants share one implementation. */
      case OP.DUP_X2: L.push('{ var $1 = s.pop(), $2 = s.pop(), $3 = s.pop(); s.push($1, $3, $2, $1); }', fall); break;
      case OP.DUP2: L.push('{ var $1 = s.pop(), $2 = s.pop(); s.push($2, $1, $2, $1); }', fall); break;
      case OP.DUP2_X1: L.push('{ var $1 = s.pop(), $2 = s.pop(), $3 = s.pop(); s.push($2, $1, $3, $2, $1); }', fall); break;
      case OP.DUP2_X2: L.push('{ var $1 = s.pop(), $2 = s.pop(), $3 = s.pop(), $4 = s.pop(); s.push($2, $1, $4, $3, $2, $1); }', fall); break;
      case OP.SWAP: L.push('{ var $1 = s.pop(), $2 = s.pop(); s.push($1, $2); }', fall); break;

      /* int and long arithmetic stays 32-bit, the way the JVM's does */
      case OP.IADD: case OP.LADD: L.push(...binInt('+').lines, fall); break;
      case OP.FADD: case OP.DADD: L.push(...bin('+').lines, fall); break;
      case OP.ISUB: case OP.LSUB: L.push(...binInt('-').lines, fall); break;
      case OP.FSUB: case OP.DSUB: L.push(...bin('-').lines, fall); break;
      case OP.IMUL: case OP.LMUL: L.push(...binInt('*').lines, fall); break;
      case OP.FMUL: case OP.DMUL: L.push(...bin('*').lines, fall); break;
      case OP.IDIV: case OP.LDIV: L.push(...binInt('/').lines, fall); break;
      case OP.FDIV: case OP.DDIV: L.push(...bin('/').lines, fall); break;
      case OP.IREM: case OP.LREM: L.push(...binInt('%').lines, fall); break;
      case OP.FREM: case OP.DREM: L.push(...bin('%').lines, fall); break;
      case OP.ISHL: case OP.LSHL: L.push(...bin('<<').lines, fall); break;
      case OP.ISHR: case OP.LSHR: L.push(...bin('>>').lines, fall); break;
      case OP.IUSHR: case OP.LUSHR: L.push(...bin('>>>').lines, fall); break;
      case OP.IAND: case OP.LAND: L.push(...bin('&').lines, fall); break;
      case OP.IOR: case OP.LOR: L.push(...bin('|').lines, fall); break;
      case OP.IXOR: case OP.LXOR: L.push(...bin('^').lines, fall); break;
      case OP.INEG: case OP.LNEG: case OP.FNEG: case OP.DNEG:
        L.push('s.push(-s.pop());', fall); break;

      case OP.I2L: case OP.I2F: case OP.I2D: case OP.L2F: case OP.L2D: case OP.F2D: case OP.D2F:
      case OP.F2L: case OP.D2L:
        L.push(fall); break;                                    // JS has one number type
      case OP.L2I: case OP.F2I: case OP.D2I: case OP.I2B: case OP.I2C: case OP.I2S:
        L.push('s.push(Math.trunc(s.pop()));', fall); break;
      case OP.LCMP: case OP.FCMPL: case OP.FCMPG: case 0x97: case 0x98:
        L.push('{ var $b = s.pop(), $a = s.pop(); s.push($a < $b ? -1 : ($a > $b ? 1 : 0)); }', fall);
        break;

      case OP.IFEQ: case OP.IFNE: case OP.IFLT: case OP.IFGE: case OP.IFGT: case OP.IFLE: {
        if (i.target == null) { fail(i, 'a branch with no target'); break; }
        const cmp = ({ 0x99: '=== 0', 0x9a: '!== 0', 0x9b: '< 0', 0x9c: '>= 0', 0x9d: '> 0', 0x9e: '<= 0' })[op];
        L.push('if (s.pop() ' + cmp + ') { pc = ' + i.target + '; } else { pc = ' + next + '; } break;');
        break;
      }
      case OP.IF_ICMPEQ: case OP.IF_ICMPNE: case OP.IF_ICMPLT: case OP.IF_ICMPGE:
      case OP.IF_ICMPGT: case OP.IF_ICMPLE: case OP.IF_ACMPEQ: case OP.IF_ACMPNE: {
        const cmp = ({
          0x9f: '===', 0xa0: '!==', 0xa1: '<', 0xa2: '>=', 0xa3: '>', 0xa4: '<=', 0xa5: '===', 0xa6: '!=='
        })[op];
        L.push('{ var $b = s.pop(), $a = s.pop(); pc = ($a ' + cmp + ' $b) ? ' + i.target + ' : ' + next + '; } break;');
        break;
      }
      case OP.IFNULL: case OP.IFNONNULL:
        if (i.target == null) { fail(i, 'a branch with no target'); break; }
        L.push('pc = (s.pop() ' + (op === OP.IFNULL ? '==' : '!=') + ' null) ? ' + i.target + ' : ' + next + '; break;');
        break;
      case OP.GOTO: L.push('pc = ' + i.target + '; break;'); break;
      case OP.JSR: case OP.RET: fail(i); break;
      case 0xc8:                                              // goto_w
        if (i.target == null) { fail(i, 'a wide branch with no target'); break; }
        L.push('pc = ' + i.target + '; break;');
        break;
      case 0xc9: fail(i, 'a wide subroutine call'); break;    // jsr_w
      case OP.TABLESWITCH: case OP.LOOKUPSWITCH: {
        /* keys are quoted by hand, not with JSON.stringify: a tableswitch can
           start at a negative value and `{-2: 159}` is not valid JavaScript.
           Quoting the number directly keeps this independent of JSON. */
        const map = (i.cases || []).map(([k, t]) => '"' + k + '": ' + t).join(', ');
        L.push('{ var $k = s.pop(); pc = ({' + map + '})[$k]; if (pc === undefined) pc = ' + i.defaultTarget + '; } break;');
        break;
      }

      case OP.IRETURN: case OP.LRETURN: case OP.FRETURN: case OP.DRETURN: case OP.ARETURN:
        L.push('return s.pop();'); break;
      case OP.RETURN: L.push('return;'); break;

      case OP.GETSTATIC: {
        const r = symbol(i, 'getstatic');
        if (r) L.push('s.push(ST(' + JSON.stringify(r.owner + '.' + r.name) + '));', fall);
        break;
      }
      case OP.PUTSTATIC: {
        const r = symbol(i, 'putstatic');
        if (r) L.push('SETSTATIC(' + JSON.stringify(r.owner + '.' + r.name) + ', s.pop());', fall);
        break;
      }
      case OP.GETFIELD: {
        const r = symbol(i, 'getfield');
        if (r) L.push('s.push(GET(s.pop(), ' + JSON.stringify(r.name) + '));', fall);
        break;
      }
      case OP.PUTFIELD: {
        const r = symbol(i, 'putfield');
        if (r) L.push('{ var $v = s.pop(), $o = s.pop(); SET($o, ' + JSON.stringify(r.name) + ', $v); }', fall);
        break;
      }

      case OP.INVOKESTATIC: call(true); break;
      case OP.INVOKESPECIAL:
        if (i.ref && i.ref.name === '<init>') {
          /* new/dup/args/<init>: the marker every reference shares gets the object */
          const n = argCount(i.ref.desc) + 1;             // the marker is the receiver
          L.push('{ var $a = POPN(' + n + '); var $m = $a.shift(); $m.__init = NEWINST('
            + JSON.stringify(i.ref.owner) + ', $a); }');
          L.push(fall);
          break;
        }
        call(false);
        break;
      case OP.INVOKEVIRTUAL: case OP.INVOKEINTERFACE: call(false); break;
      case OP.INVOKEDYNAMIC: fail(i); break;

      case OP.CHECKCAST: L.push(fall); break;                   // no cast needed in JS
      case OP.NEW:
        L.push('s.push(NEWMARK(' + JSON.stringify(i.className) + '));', fall);
        break;
      case OP.NEWARRAY:
        L.push('s.push(NEWARRAY(s.pop()));', fall);              // zero-filled, like Java
        break;
      case OP.ANEWARRAY:
        L.push('s.push(NEWARRAY(s.pop(), null));', fall);        // null-filled
        break;
      case OP.MULTIANEWARRAY: {
        const dims = i.dims || 1;
        if (dims === 1) { L.push('s.push(NEWARRAY(s.pop(), null));', fall); break; }
        /* the outermost size is pushed first, so popping gives innermost first */
        L.push('{ var $d = []; for (var $i = 0; $i < ' + dims + '; $i++) $d.unshift(s.pop()); '
          + 's.push(MULTINEWARRAY($d)); }', fall);
        break;
      }
      case OP.INSTANCEOF:
        L.push('s.push(INSTANCEOF(s.pop(), ' + JSON.stringify(i.className) + '));', fall);
        break;
      case OP.ARRAYLENGTH: L.push('s.push(s.pop().length | 0);', fall); break;
      /* array element loads: [array, index] on the stack, index on top */
      case OP.IALOAD: case OP.LALOAD: case OP.FALOAD: case OP.DALOAD: case OP.AALOAD:
        L.push('{ var $i = s.pop(), $a = s.pop(); s.push($a[$i | 0]); }', fall); break;
      case OP.BALOAD:                                        // byte, sign-extended
        L.push('{ var $i = s.pop(), $a = s.pop(); s.push((($a[$i | 0] << 24) >> 24) | 0); }', fall); break;
      case OP.CALOAD:
        L.push('{ var $i = s.pop(), $a = s.pop(); s.push($a[$i | 0] & 0xffff); }', fall); break;
      case OP.SALOAD:
        L.push('{ var $i = s.pop(), $a = s.pop(); s.push(($a[$i | 0] << 16) >> 16); }', fall); break;
      case OP.IASTORE: case OP.LASTORE: case OP.FASTORE: case OP.DASTORE: case OP.AASTORE:
        L.push('{ var $v = s.pop(), $i = s.pop(), $a = s.pop(); $a[$i | 0] = $v; }', fall); break;
      case OP.BASTORE:
        L.push('{ var $v = s.pop(), $i = s.pop(), $a = s.pop(); $a[$i | 0] = ($v << 24) >> 24; }', fall); break;
      case OP.CASTORE:
        L.push('{ var $v = s.pop(), $i = s.pop(), $a = s.pop(); $a[$i | 0] = $v & 0xffff; }', fall); break;
      case OP.SASTORE:
        L.push('{ var $v = s.pop(), $i = s.pop(), $a = s.pop(); $a[$i | 0] = ($v << 16) >> 16; }', fall); break;

      case OP.ATHROW: fail(i); break;
      /* Every mod body runs on the client's one game thread, so a monitor can
         never be contended: entering and leaving it have nothing to do here. */
      case OP.MONITORENTER: case OP.MONITOREXIT: L.push(fall); break;

      default:
        if (op === 0xc4) {                                    // wide <op> <u2 slot>
          const inner = i.next;
          const slot = 'l' + i.index;
          if (inner === 0x84) { L.push(slot + ' = (' + slot + ' | 0) + ' + Number(i.value || 0) + ';', fall); break; }
          if (inner >= 0x15 && inner <= 0x19) { L.push('s.push(' + slot + ');', fall); break; }
          if (inner >= 0x36 && inner <= 0x3a) { L.push(slot + ' = s.pop();', fall); break; }
          if (inner === 0xa9) { fail(i, 'a subroutine return'); break; }
          fail(i);
          break;
        }
        /* the short forms of the load/store family */
        if (op >= OP.ILOAD_0 && op < OP.ILOAD_0 + 4) { L.push('s.push(' + local(op - OP.ILOAD_0) + ');', fall); break; }
        if (op >= OP.LLOAD_0 && op < OP.LLOAD_0 + 4) { L.push('s.push(' + local(op - OP.LLOAD_0) + ');', fall); break; }
        if (op >= OP.FLOAD_0 && op < OP.FLOAD_0 + 4) { L.push('s.push(' + local(op - OP.FLOAD_0) + ');', fall); break; }
        if (op >= OP.DLOAD_0 && op < OP.DLOAD_0 + 4) { L.push('s.push(' + local(op - OP.DLOAD_0) + ');', fall); break; }
        if (op >= OP.ALOAD_0 && op < OP.ALOAD_0 + 4) { L.push('s.push(' + local(op - OP.ALOAD_0) + ');', fall); break; }
        if (op >= OP.ISTORE_0 && op < OP.ISTORE_0 + 4) { L.push(local(op - OP.ISTORE_0) + ' = s.pop();', fall); break; }
        if (op >= OP.LSTORE_0 && op < OP.LSTORE_0 + 4) { L.push(local(op - OP.LSTORE_0) + ' = s.pop();', fall); break; }
        if (op >= OP.FSTORE_0 && op < OP.FSTORE_0 + 4) { L.push(local(op - OP.FSTORE_0) + ' = s.pop();', fall); break; }
        if (op >= OP.DSTORE_0 && op < OP.DSTORE_0 + 4) { L.push(local(op - OP.DSTORE_0) + ' = s.pop();', fall); break; }
        if (op >= OP.ASTORE_0 && op < OP.ASTORE_0 + 4) { L.push(local(op - OP.ASTORE_0) + ' = s.pop();', fall); break; }
        fail(i);
    }
  });

  if (unsupported.size) {
    return { ok: false, reason: 'uses ' + [...unsupported].join(', '), unsupported: [...unsupported] };
  }

  /* a case per instruction, in program order */
  const cases = [];
  labels.forEach((lines, pc) => {
    cases.push([pc, lines]);
  });
  cases.sort((x, y) => x[0] - y[0]);

  const selfParam = options.selfParam || '$this';
  const argNames = options.args || [];
  const decls = [];
  let slot = 0;
  if (!options.isStatic) decls.push('l' + (slot++) + ' = ' + selfParam);
  argNames.forEach(a => decls.push('l' + (slot++) + ' = ' + a));

  /* every slot the bytecode touches, so a store never creates a global */
  let maxLocal = decls.length - 1;
  const note = n => { if (n > maxLocal) maxLocal = n; };
  insns.forEach(i => {
    const op = i.op;
    /* only the local-variable instructions carry a slot; index is the constant
       pool index for everything else */
    if (op === 0x84 || op === 0xa9
      || (op >= 0x15 && op <= 0x19) || (op >= 0x36 && op <= 0x3a)) note(i.index);
    else if (op >= 0x1a && op <= 0x2d) note((op - 0x1a) % 4);            // *load_0..3
    else if (op >= 0x3b && op <= 0x4e) note((op - 0x3b) % 4);            // *store_0..3
  });
  for (let n = decls.length; n <= maxLocal; n++) decls.push('l' + n);

  const body = [];
  if (decls.length) body.push('var ' + decls.join(', ') + ';');
  body.push('var s = [], pc = 0;');
  body.push('/* pops n operands and hands them back in source order */');
  body.push('function POPN(n) { var out = new Array(n); for (var i = n - 1; i >= 0; i--) out[i] = s.pop(); return out; }');
  /* A translated body runs inside the client's frame loop, so a body that
     never terminates freezes the game rather than failing — and a frozen frame
     loop is what makes the integrated server report a stuck WORLD_LOADING
     state. Count steps and throw instead: the listener catches it, the client
     lives, and the mod logs what it was doing. */
  body.push('for (var $steps = 0; ; ) {');
  body.push('    if (++$steps > ' + MAX_STEPS + ') throw new Error("mod2efi: a loop in this body did not terminate");');
  body.push('    switch (pc) {');
  cases.forEach(([pc, lines]) => {
    body.push('    case ' + pc + ':');
    if (!lines.length) body.push('        pc = ' + (pc + 1) + '; break;');
    lines.forEach(l => body.push('        ' + l));
  });
  body.push('    default: return undefined;');
  body.push('    }');
  body.push('}');

  return {
    ok: true,
    js: body.join('\n'),
    locals,
    calls: [...calls.entries()].map(([id, desc]) => ({ id, desc }))
  };
}

module.exports = { translate, opName, argCount, returnKind, OP, MAX_STEPS };
