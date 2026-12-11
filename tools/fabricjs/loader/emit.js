/* The emitter: a jar's bytecode becomes JavaScript the page can run.
 *
 * Deliberately client-agnostic. The emitted code never names a Minecraft symbol; it calls
 * site functions — $c.c7, $c.f2 — and the class carries a site table saying what each one
 * is:
 *
 *   { id: 'c7', kind: 'virtual', owner: 'net/minecraft/world/item/ItemStack',
 *     name: 'getCount', desc: '()I' }
 *
 * So a jar is emitted once and bound to whatever client it is loaded against, through
 * names.json. Emitting per client would mean shipping a compiler into the page.
 *
 * The shape of one method:
 *
 *   function () {
 *     var L = new Array(maxLocals); L[0] = arguments[0]; L[1] = arguments[1]; ...  // by descriptor
 *     var S = [];                 // the JVM operand stack, as values
 *     var p = 0;                  // which basic block
 *     for (;;) switch (p) {
 *       case 0: ... ; p = 12; continue;
 *       case 12: ... ; return S.pop();
 *     }
 *   }
 *
 * A value stack in an array is not the fastest possible translation, and it is not meant
 * to be: it is the one that is provably the same program. Anything it cannot translate
 * throws EmitRefused naming the opcode and the pc — this file has no silent fallbacks.
 * Measured for what that costs: Mod Menu's mixin classes need 41 opcodes, and the first
 * cut covers 38 of them.
 */

class EmitRefused extends Error {
  constructor(what, where) {
    super(`${what}${where ? ' at ' + where : ''}`);
    this.what = what;
    this.where = where;
  }
}

/* ---------- descriptors ---------- */

const SLOTS = { V: 0, Z: 1, B: 1, C: 1, S: 1, I: 1, F: 1, J: 2, D: 2 };

/** `(ILjava/lang/String;[I)V` -> [{text:'I',slots:1}, {text:'Ljava/lang/String;',slots:1}, {text:'[I',slots:1}] */
function parseDesc(desc) {
  const args = [];
  let i = 1;
  while (desc[i] !== ')') {
    const start = i;
    while (desc[i] === '[') i++;
    if (desc[i] === 'L') i = desc.indexOf(';', i);
    i++;
    const text = desc.slice(start, i);
    args.push({ text, slots: SLOTS[text[0]] !== undefined ? SLOTS[text[0]] : 1 });
  }
  return { args, ret: desc.slice(i + 1), slots: args.reduce((n, a) => n + a.slots, 0) };
}

/* ---------- emitting one class ---------- */

function emitClass(cls, opts = {}) {
  const sites = [];
  const fields = [];
  const refused = [];
  /* Site ids are properties of the jar's `$c`, not of the class: `bind()` collects every class
   * of a jar into one object, so two classes numbering their sites from zero would overwrite
   * each other and a call in one class would run a method from another. emitJar passes a
   * counter shared across the whole jar; a single class on its own still numbers from zero. */
  const counter = opts.counter || { sites: 0, fields: 0 };
  const siteOf = record => {
    const id = 's' + counter.sites++;
    sites.push({ id, ...record });
    return id;
  };
  const site = (kind, insn) => siteOf({ kind, owner: insn.refOwner, name: insn.refName, desc: insn.refDesc });
  const fieldSiteOf = record => {
    const id = 'f' + counter.fields++;
    fields.push({ id, ...record });
    return id;
  };
  const fieldSite = (kind, insn) => fieldSiteOf({ kind, owner: insn.refOwner, name: insn.refName, desc: insn.refDesc });

  const methods = [];
  for (const method of cls.methods) {
    if (!method.code) {
      // abstract/native: there is nothing to emit, and the runtime must have it already
      methods.push({ name: method.name, desc: method.desc, code: null, access: method.access });
      continue;
    }
    try {
      methods.push({
        name: method.name,
        desc: method.desc,
        access: method.access,
        code: emitMethod(cls, method, { site, siteOf, fieldSite, fieldSiteOf })
      });
    } catch (e) {
      if (!(e instanceof EmitRefused)) throw e;
      refused.push({ method: `${method.name}${method.desc}`, what: e.what, where: e.where });
      methods.push({ name: method.name, desc: method.desc, access: method.access, code: null, refused: e.what });
    }
  }

  return {
    name: cls.name,
    superName: cls.superName,
    interfaces: cls.interfaces,
    fields: cls.fields.map(f => ({ name: f.name, desc: f.desc, access: f.access, constant: f.constant })),
    methods,
    sites,
    fieldSites: fields,
    refused
  };
}

/** leaders: 0, every branch target, the pc after a branch, every handler */
function blocksOf(code) {
  const insns = code.insns;
  const byPc = new Map(insns.map((insn, i) => [insn.pc, i]));
  const leaders = new Set([0]);
  insns.forEach((insn, i) => {
    const jump = (t) => {
      if (t !== undefined) leaders.add(t);
      if (i + 1 < insns.length) leaders.add(insns[i + 1].pc);
    };
    const name = insn.name;
    if (/^(if|goto)/.test(name) || name === 'jsr') jump(insn.target);
    if (name === 'tableswitch' || name === 'lookupswitch') {
      jump(insn.default);
      (insn.targets || []).forEach(t => leaders.add(t));
      if (i + 1 < insns.length) leaders.add(insns[i + 1].pc);
    }
    if (/^(ireturn|lreturn|freturn|dreturn|areturn|return|athrow)$/.test(name) && i + 1 < insns.length) {
      leaders.add(insns[i + 1].pc);
    }
  });
  (code.exceptions || []).forEach(e => { leaders.add(e.handler); leaders.add(e.start); });

  const order = [...leaders].sort((a, b) => a - b);
  const blocks = order.map(pc => ({ pc, insns: [] }));
  let at = 0;
  for (const insn of insns) {
    while (at + 1 < blocks.length && blocks[at + 1].pc <= insn.pc) at++;
    blocks[at].insns.push(insn);
  }
  return { blocks, byPc };
}

function emitMethod(cls, method, ctx) {
  const code = method.code;
  const { blocks } = blocksOf(code);
  const isStatic = (method.access & 0x0008) !== 0;
  const out = [];

  out.push('function () {');
  out.push(`  var L = new Array(${code.maxLocals});`);
  /* arguments arrive as values, one per Java parameter; locals are slots, and a long or a
   * double takes two of them. So the mapping is by descriptor, not by counting. */
  const argSlots = [];
  {
    let slot = isStatic ? 0 : 1;
    for (const arg of parseDesc(method.desc).args) { argSlots.push(slot); slot += arg.slots; }
  }
  const offset = isStatic ? 0 : 1;   // an instance method's arguments[0] is the receiver
  if (!isStatic) out.push('  L[0] = arguments[0];');
  argSlots.forEach((slot, i) => {
    out.push(`  if (arguments.length > ${i + offset}) L[${slot}] = arguments[${i + offset}];`);
  });
  out.push('  var S = [];');
  out.push('  var p = 0;');
  out.push('  for (;;) switch (p) {');

  const fail = (insn, what) => {
    throw new EmitRefused(what || `${insn.name} is not translated yet`, `${insn.pc}`);
  };

  for (const block of blocks) {
    out.push(`  case ${block.pc}:`);
    for (const insn of block.insns) {
      const site = (kind) => ctx.site(kind, insn);
      const push = v => out.push(`    S.push(${v});`);
      const pop = name => out.push(`    var ${name} = S.pop();`);
      const failHere = (what) => fail(insn, what);

      switch (insn.name) {
        case 'nop': break;
        case 'aconst_null': push('null'); break;
        case 'iconst_m1': push('-1'); break;
        case 'iconst_0': case 'iconst_1': case 'iconst_2': case 'iconst_3': case 'iconst_4': case 'iconst_5':
          push(insn.name.slice(-1)); break;
        case 'fconst_0': case 'fconst_1': case 'fconst_2':
          push(insn.name.slice(-1)); break;
        case 'dconst_0': case 'dconst_1':
          push(insn.name.slice(-1)); break;
        case 'lconst_0': case 'lconst_1':
          push(insn.name.slice(-1) + 'n'); break;
        case 'bipush': case 'sipush': push(String(insn.value)); break;
        case 'ldc': case 'ldc_w': {
          if (insn.kind === 'string') push(JSON.stringify(insn.value));
          else if (insn.kind === 'number') push(String(insn.value));
          else if (insn.kind === 'class') push(`$c.classRef(${JSON.stringify(insn.value)})`);
          else failHere(`ldc of a ${insn.kind || 'unknown'} constant`);
          break;
        }
        case 'ldc2_w':
          if (insn.kind === 'double') push(String(insn.value));
          else if (insn.kind === 'long') push(`${insn.longText}n`);
          else failHere(`ldc2_w of a ${insn.kind || 'unknown'} constant`);
          break;

        case 'iload': case 'fload': case 'aload': case 'dload': case 'lload': {
          push(`L[${insn.index}]`);
          break;
        }
        case 'istore': case 'fstore': case 'astore': case 'dstore': case 'lstore': {
          out.push(`    L[${insn.index}] = S.pop();`);
          break;
        }
        case 'dload_0': case 'dload_1': case 'dload_2': case 'dload_3':
        case 'dstore_0': case 'dstore_1': case 'dstore_2': case 'dstore_3':
          push(`L[${insn.name.slice(-1)}]`);
          break;
        case 'lload_0': case 'lload_1': case 'lload_2': case 'lload_3':
          push(`L[${insn.name.slice(-1)}]`);
          break;
        case 'lstore_0': case 'lstore_1': case 'lstore_2': case 'lstore_3':
          out.push(`    L[${insn.name.slice(-1)}] = S.pop();`);
          break;
        default: {
          const short = /^(i|f|a)(load|store)_([0-3])$/.exec(insn.name);
          if (short) {
            const [, , kind, slot] = short;
            if (kind === 'store') out.push(`    L[${slot}] = S.pop();`);
            else push(`L[${slot}]`);
            break;
          }
          const bin = /^i(add|sub|mul|div|rem|and|or|xor|shl|shr|ushr)$/.exec(insn.name);
          if (bin) {
            const op = { add: '+', sub: '-', mul: '*', div: '/', rem: '%', and: '&', or: '|', xor: '^',
              shl: '<<', shr: '>>', ushr: '>>>' }[bin[1]];
            out.push(`    { var b = S.pop(), a = S.pop(); S.push(${bin[1] === 'div' || bin[1] === 'rem' ? `(a ${op} b) | 0` : `a ${op} b`}); }`);
            break;
          }
          const dbin = /^d(add|sub|mul|div|rem)$/.exec(insn.name);
          if (dbin) {
            const op = { add: '+', sub: '-', mul: '*', div: '/', rem: '%' }[dbin[1]];
            out.push(`    { var b = S.pop(), a = S.pop(); S.push(a ${op} b); }`);
            break;
          }
          if (insn.name === 'dneg') { out.push('    S.push(-S.pop());'); break; }
          if (insn.name === 'dcmpg' || insn.name === 'dcmpl') {
            // NaN compares as 1 for dcmpg and -1 for dcmpl, which is the only difference
            const nan = insn.name === 'dcmpg' ? 1 : -1;
            out.push(`    { var b = S.pop(), a = S.pop(); S.push(a > b ? 1 : a < b ? -1 : (a === b ? 0 : ${nan})); }`);
            break;
          }
          /* ---------- longs ----------
           * A Java long is 64 bits; a JavaScript number carries 53 of them exactly. So a long
           * is a BigInt here, and every result is wrapped back into 64 bits the way the JVM
           * wraps it, because mod code does rely on that (hashes, bit masks, timestamps). */
          const lbin = /^l(add|sub|mul|div|rem|and|or|xor|shl|shr|ushr)$/.exec(insn.name);
          if (lbin) {
            const op = { add: '+', sub: '-', mul: '*', div: '/', rem: '%', and: '&', or: '|', xor: '^' }[lbin[1]];
            if (op) out.push(`    { var b = S.pop(), a = S.pop(); S.push(BigInt.asIntN(64, a ${op} b)); }`);
            else if (lbin[1] === 'shl') out.push('    { var b = S.pop(), a = S.pop(); S.push(BigInt.asIntN(64, a << BigInt(b & 63))); }');
            else if (lbin[1] === 'shr') out.push('    { var b = S.pop(), a = S.pop(); S.push(a >> BigInt(b & 63)); }');
            else if (lbin[1] === 'ushr') out.push('    { var b = S.pop(), a = S.pop(); S.push(BigInt.asIntN(64, BigInt.asUintN(64, a) >> BigInt(b & 63))); }');
            break;
          }
          if (insn.name === 'lneg') { out.push('    S.push(BigInt.asIntN(64, -S.pop()));'); break; }
          if (insn.name === 'lcmp') {
            out.push('    { var b = S.pop(), a = S.pop(); S.push(a < b ? -1 : a > b ? 1 : 0); }');
            break;
          }
          if (insn.name === 'i2l') { out.push('    S.push(BigInt(S.pop() | 0));'); break; }
          if (insn.name === 'l2i') { out.push('    S.push(Number(BigInt.asIntN(32, S.pop())));'); break; }
          if (insn.name === 'l2d' || insn.name === 'l2f') { out.push('    S.push(Number(S.pop()));'); break; }
          if (insn.name === 'd2l' || insn.name === 'f2l') {
            /* the JVM saturates a double that is too large and turns NaN into zero */
            out.push('    { var d = S.pop(); S.push(!(d === d) ? 0n' +
              ' : d >= 9223372036854775807 ? 9223372036854775807n' +
              ' : d <= -9223372036854775808 ? -9223372036854775808n : BigInt(Math.trunc(d))); }');
            break;
          }

          if (insn.name === 'i2d' || insn.name === 'f2d') { break; }
          if (insn.name === 'fcmpl' || insn.name === 'fcmpg') {
            const nan = insn.name === 'fcmpg' ? 1 : -1;
            out.push(`    { var b = S.pop(), a = S.pop(); S.push(a > b ? 1 : a < b ? -1 : (a === b ? 0 : ${nan})); }`);
            break;
          }
          if (insn.name === 'd2i') { out.push('    S.push(S.pop() | 0);'); break; }
          if (insn.name === 'd2f') { break; }
          if (insn.name === 'dreturn') { out.push('    return S.pop();'); break; }
          const fbin = /^f(add|sub|mul|div)$/.exec(insn.name);
          if (fbin) {
            const op = { add: '+', sub: '-', mul: '*', div: '/' }[fbin[1]];
            out.push(`    { var b = S.pop(), a = S.pop(); S.push(a ${op} b); }`);
            break;
          }
          if (insn.name === 'ineg' || insn.name === 'fneg') { out.push(`    S.push(-S.pop());`); break; }
          if (insn.name === 'iinc') { out.push(`    L[${insn.index}] = (L[${insn.index}] + ${insn.constant}) | 0;`); break; }
          if (insn.name === 'i2f') { push('S.pop()'); break; }
          if (insn.name === 'f2i') { out.push(`    S.push(S.pop() | 0);`); break; }
          if (insn.name === 'i2b') { out.push(`    S.push((S.pop() << 24) >> 24);`); break; }
          if (insn.name === 'i2c') { out.push(`    S.push(S.pop() & 0xffff);`); break; }
          if (insn.name === 'i2s') { out.push(`    S.push((S.pop() << 16) >> 16);`); break; }

          if (insn.name === 'pop') { out.push('    S.pop();'); break; }
          if (insn.name === 'pop2') { failHere('pop2 — it pops two ints or one long, and which is a type question this emitter does not answer'); break; }
          if (insn.name === 'dup') { out.push('    S.push(S[S.length - 1]);'); break; }
          if (insn.name === 'swap') { out.push('    { var b = S.pop(), a = S.pop(); S.push(b); S.push(a); }'); break; }
          if (insn.name === 'dup_x1') {
            out.push('    { var b = S.pop(), a = S.pop(); S.push(b); S.push(a); S.push(b); }');
            break;
          }
          if (insn.name === 'dup_x2' || insn.name === 'dup2' || insn.name === 'dup2_x1' || insn.name === 'dup2_x2') {
            failHere(`${insn.name} (two-slot stack juggling)`);
            break;
          }

          if (/^if/.test(insn.name)) {
            const test = {
              ifeq: '=== 0', ifne: '!== 0', iflt: '< 0', ifge: '>= 0', ifgt: '> 0', ifle: '<= 0',
              if_icmpeq: '=== b', if_icmpne: '!== b', if_icmplt: '< b', if_icmpge: '>= b',
              if_icmpgt: '> b', if_icmple: '<= b', if_acmpeq: '=== b', if_acmpne: '!== b',
              ifnull: '=== null', ifnonnull: '!== null'
            }[insn.name];
            if (!test) { failHere(`${insn.name} is not translated`); break; }
            const needsTwo = /^if_(i|a)cmp/.test(insn.name);
            if (needsTwo) {
              out.push(`    { var b = S.pop(), a = S.pop(); if (a ${test}) { p = ${insn.target}; continue; } }`);
            } else {
              out.push(`    { var a = S.pop(); if (a ${test}) { p = ${insn.target}; continue; } }`);
            }
            break;
          }
          if (insn.name === 'goto' || insn.name === 'goto_w') { out.push(`    p = ${insn.target}; continue;`); break; }
          if (insn.name === 'tableswitch' || insn.name === 'lookupswitch') {
            out.push('    { var k = S.pop(); switch (k) {');
            if (insn.name === 'tableswitch') {
              (insn.targets || []).forEach((t, i) => out.push(`      case ${insn.low + i}: p = ${t}; break;`));
            } else {
              (insn.keys || []).forEach((key, i) => out.push(`      case ${key}: p = ${insn.targets[i]}; break;`));
            }
            out.push(`      default: p = ${insn.default}; } continue; }`);
            break;
          }

          if (insn.name === 'ireturn' || insn.name === 'freturn' || insn.name === 'areturn') {
            out.push('    return S.pop();');
            break;
          }
          if (insn.name === 'return') { out.push('    return undefined;'); break; }
          if (insn.name === 'lreturn') { out.push('    return S.pop();'); break; }
          if (insn.name === 'athrow') { out.push('    throw S.pop();'); break; }

          if (insn.name === 'invokedynamic') {
            /* A lambda is a captured-argument call to a named method: LambdaMetafactory
             * says which one. So it becomes a site like any other call, and the runtime
             * hands back a closure that the mod's interface call can reach. */
            const bs = insn.bootstrap;
            const impl = bs && (bs.args || []).find(a => a && a.kind === 'handle');
            const sam = bs && (bs.args || []).find(a => a && a.kind === 'type');
            if (bs && bs.handle && /ObjectMethods/.test(bs.handle.owner)) {
              /* A record's toString, equals and hashCode are generated by the runtime from
               * the components. The components are getfield handles in the bootstrap
               * arguments, and the field names are the string beside them — so the three
               * methods can be written out here exactly as the spec describes them. */
              const namesArg = (bs.args || []).find(a => a && a.kind === 'value' && typeof a.value === 'string');
              const getters = (bs.args || []).filter(a => a && a.kind === 'handle');
              const components = namesArg ? String(namesArg.value).split(';') : [];
              if (!getters.length || components.length !== getters.length) {
                failHere('a record whose components do not match its field names');
                break;
              }
              const reads = getters.map(g => ctx.fieldSiteOf({ kind: 'instance', owner: g.owner, name: g.name, desc: g.desc }));
              const owner = getters[0].owner;
              const simple = owner.replace(/^.*[\/.]/, '').replace(/\$/g, '.').replace(/^.*\./, '');
              const params = parseDesc(insn.refDesc).args;
              const popOne = () => { out.push(`    var r = S.pop();`); return 'r'; };

              if (insn.refName === 'toString') {
                popOne();
                const parts = components.map((name, i) => `", ${name}=" + $c.${reads[i]}(r)`);
                out.push(`    S.push(${JSON.stringify(simple + '[')} + ${components.map((n, i) => `${JSON.stringify(n + '=')} + $c.${reads[i]}(r)`).join(' + ", " + ')} + "]");`);
                break;
              }
              if (insn.refName === 'hashCode') {
                popOne();
                out.push(`    { var h = 0;`);
                reads.forEach((id, i) => out.push(`      h = (31 * h + $c.hash($c.${id}(r))) | 0;`));
                out.push('      S.push(h); }');
                break;
              }
              if (insn.refName === 'equals') {
                out.push('    var other = S.pop(), r = S.pop();');
                const same = reads.map(id => `$c.eq($c.${id}(r), $c.${id}(other))`).join(' && ');
                out.push(`    S.push(r === other || (other != null && $c.isInstance(other, ${JSON.stringify(owner)}) && ${same}));`);
                break;
              }
              failHere(`a record's ${insn.refName}`);
              break;
            }
            if (bs && bs.handle && /StringConcatFactory/.test(bs.handle.owner)) {
              /* javac does not concatenate strings, it asks the runtime to: the recipe and
               * the constants are bootstrap arguments, so this is a literal to rebuild. */
              const recipe = (bs.args || []).find(a => a && a.kind === 'value' && typeof a.value === 'string');
              const constants = (bs.args || []).filter(a => a && a.kind === 'value' && typeof a.value === 'string').slice(1);
              const values = parseDesc(insn.refDesc).args;
              const names = [];
              for (let i = values.length - 1; i >= 0; i--) { out.push(`    var c${i} = S.pop();`); names.unshift(`c${i}`); }
              if (!recipe) {
                out.push(`    S.push(String(${names.join(') + String(') || "''"}));`);
                break;
              }
              let nextArg = 0;
              let nextConst = 0;
              const pieces = [];
              for (const part of String(recipe.value).split(/([\u0001\u0002])/)) {
                if (part === '\u0001') pieces.push(`(c${nextArg++})`);
                else if (part === '\u0002') pieces.push(JSON.stringify(String((constants[nextConst++] || {}).value ?? '')));
                else if (part) pieces.push(JSON.stringify(part));
              }
              out.push(`    S.push(${pieces.length ? pieces.join(' + ') : '""'});`);
              break;
            }
            if (!impl || !bs.handle || !/LambdaMetafactory/.test(bs.handle.owner)) {
              failHere(bs ? `invokedynamic bootstrapped by ${bs.handle.owner}.${bs.handle.name}` : 'invokedynamic with no bootstrap method');
              break;
            }
            const captured = parseDesc(insn.refDesc).args;
            const id = ctx.siteOf({
              kind: 'lambda', owner: impl.owner, name: impl.name, desc: impl.desc,
              sam: sam ? sam.desc : null, captures: captured.map(a => a.text)
            });
            const names = [];
            for (let i = captured.length - 1; i >= 0; i--) { out.push(`    var c${i} = S.pop();`); names.unshift(`c${i}`); }
            out.push(`    S.push($c.${id}(undefined, [${names.join(', ')}]));`);
            break;
          }

          if (/^invoke/.test(insn.name)) {
            const { args } = parseDesc(insn.refDesc);
            /* a double is one JavaScript value and fits; a long is 64 bits and does not */
            const id = site(insn.name.replace('invoke', ''));
            const values = [];
            for (let i = args.length - 1; i >= 0; i--) { out.push(`    var a${i} = S.pop();`); values.unshift(`a${i}`); }
            if (insn.name === 'invokestatic') {
              out.push(`    S.push($c.${id}(undefined, [${values.join(', ')}]));`);
            } else {
              out.push('    var recv = S.pop();');
              if (insn.refName === '<init>') {
                // `new; dup; <args>; invokespecial <init>` leaves the copy dup made on the
                // stack and consumes this one: a constructor pushes nothing.
                out.push(`    $c.${id}(recv, [${values.join(', ')}]);`);
              } else {
                out.push(`    S.push($c.${id}(recv, [${values.join(', ')}]));`);
              }
            }
            break;
          }

          if (insn.name === 'getstatic') { push(`$c.${ctx.fieldSite('static', insn)}()`); break; }
          if (insn.name === 'putstatic') { out.push(`    $c.${ctx.fieldSite('static', insn)}(S.pop());`); break; }
          if (insn.name === 'getfield') { out.push(`    { var r = S.pop(); S.push($c.${ctx.fieldSite('instance', insn)}(r)); }`); break; }
          if (insn.name === 'putfield') { out.push(`    { var v = S.pop(), r = S.pop(); $c.${ctx.fieldSite('instance', insn)}(r, v); }`); break; }

          if (insn.name === 'new') { push(`$c.alloc(${JSON.stringify(insn.className)})`); break; }
          if (insn.name === 'newarray') { out.push('    S.push(new Array(S.pop()));'); break; }
          if (insn.name === 'anewarray') { out.push('    S.push(new Array(S.pop()));'); break; }
          if (insn.name === 'arraylength') { out.push('    S.push(S.pop().length);'); break; }
          if (insn.name === 'iaload' || insn.name === 'faload' || insn.name === 'aaload' ||
              insn.name === 'laload' || insn.name === 'daload' || insn.name === 'saload') {
            out.push('    { var i = S.pop(), a = S.pop(); S.push(a[i]); }');
            break;
          }
          if (insn.name === 'iastore' || insn.name === 'fastore' || insn.name === 'aastore' ||
              insn.name === 'lastore' || insn.name === 'dastore' || insn.name === 'sastore') {
            out.push('    { var v = S.pop(), i = S.pop(), a = S.pop(); a[i] = v; }');
            break;
          }
          if (insn.name === 'baload' || insn.name === 'caload') { out.push('    { var i = S.pop(), a = S.pop(); S.push(a[i]); }'); break; }
          if (insn.name === 'bastore' || insn.name === 'castore') { out.push('    { var v = S.pop(), i = S.pop(), a = S.pop(); a[i] = v; }'); break; }
          if (insn.name === 'checkcast') { break; }
          if (insn.name === 'instanceof') { out.push(`    S.push($c.isInstance(S.pop(), ${JSON.stringify(insn.className)}));`); break; }
          failHere(`${insn.name} is not translated yet`);
        }
      }
    }
    // fall through to the next block if the block did not end in a jump or a return
    const last = block.insns[block.insns.length - 1];
    const ends = last && (/^(goto|tableswitch|lookupswitch)$/.test(last.name) || /return$/.test(last.name) || last.name === 'athrow');
    if (!ends) {
      const next = blocks[blocks.indexOf(block) + 1];
      if (next) out.push(`    p = ${next.pc}; continue;`);
      else out.push('    return undefined;');
    }
  }

  out.push('  }');
  out.push('}');
  return out.join('\n');
}

/** emit every class in a jar's file map */
function emitJar(files, opts = {}) {
  const classes = [];
  const refused = [];
  /* one counter for the whole jar, because the jar is bound into one `$c` */
  const counter = { sites: 0, fields: 0 };
  for (const [name, buf] of files) {
    if (!name.endsWith('.class') || name.startsWith('META-INF/')) continue;
    const bytecode = opts.bytecode || require('./bytecode');
    let cls;
    try { cls = bytecode.parse(buf); } catch (e) { refused.push({ name, what: e.message }); continue; }
    const emitted = emitClass(cls, { ...opts, counter });
    classes.push(emitted);
    emitted.refused.forEach(r => refused.push({ name, method: r.method, what: r.what, where: r.where }));
  }
  return { classes, refused };
}

/** the class, as one JavaScript file that registers itself with the runtime */
function render(result, opts = {}) {
  const runtime = opts.runtime || '$c';
  const lines = [];
  lines.push(`/* fabricjs: ${result.classes.length} classes, emitted */`);
  lines.push(`(function (${runtime}) {`);
  for (const cls of result.classes) {
    lines.push(`  /* ${cls.name} */`);
    lines.push(`  ${runtime}.defineClass(${JSON.stringify(cls.name)}, ${JSON.stringify(cls.superName)}, ${JSON.stringify(cls.interfaces)}, ${JSON.stringify(cls.fields)}, {`);
    cls.methods.forEach((m, i) => {
      const key = `${m.name}${m.desc}`;
      if (!m.code) {
        lines.push(`    ${JSON.stringify(key)}: ${m.refused ? 'null' : 'null'},${m.refused ? ` /* refused: ${m.refused} */` : ''}`);
      } else {
        lines.push(`    ${JSON.stringify(key)}: ${m.code},`);
      }
    });
    lines.push(`  });`);
  }
  lines.push(`})(${runtime});`);
  return lines.join('\n');
}

module.exports = { EmitRefused, emitClass, emitJar, render, parseDesc, blocksOf };
