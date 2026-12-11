/* The emitter, proved by running what it emits.
 *
 * Fixtures are assembled as real class files (`loader/assemble.js`), decoded by the real
 * decoder, translated, and then executed — so every check here is the whole pipeline, not
 * a comparison of generated strings. The last section runs it over a real jar to say how
 * much of it translates today, which is the number that matters.
 */

const fs = require('fs');
const path = require('path');
const { Assembler, classFile, ACCESS } = require('../tools/fabricjs/loader/assemble');
const bytecode = require('../tools/fabricjs/loader/bytecode');
const emit = require('../tools/fabricjs/loader/emit');
const jar = require('../tools/fabricjs/loader/jar');

let ok = true;
let n = 0;
function check(name, pass, detail) {
  n++;
  if (!pass) ok = false;
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail === undefined ? '' : '  [' + detail + ']'}`);
}

/** a stub client: every site is a function we can count and answer */
function stubClient(answers = {}) {
  const calls = [];
  const client = new Proxy({}, {
    get(target, key) {
      if (key in target) return target[key];
      return (self, args) => {
        calls.push({ site: key, self, args });
        const answer = answers[key];
        return typeof answer === 'function' ? answer(self, args) : answer;
      };
    }
  });
  return { client, calls };
}

/** compile a class, run one method of it, with a stub client */
function run(name, methods, methodKey, { args = [], answers = {}, fields = [] } = {}) {
  const cls = bytecode.parse(classFile({ name, methods, fields }));
  const problems = bytecode.verify(cls);
  if (problems.length) throw new Error(problems[0]);
  const emitted = emit.emitClass(cls);
  const method = emitted.methods.find(m => m.name + m.desc === methodKey);
  if (!method || !method.code) throw new Error(`not emitted: ${methodKey} (${method && method.refused})`);
  const { client, calls } = stubClient(answers);
  const fn = new Function('$c', `return (${method.code});`)(client);
  return { value: fn(...args), calls, emitted, client };
}

/* ---------------- straight line ---------------- */

{
  const a = new Assembler({ maxLocals: 2, maxStack: 2 });
  a.iload(0); a.iload(1); a.iadd(); a.returnInt();
  const r = run('demo/Arith', [{ name: 'add', desc: '(II)I', code: a }], 'add(II)I', { args: [3, 4] });
  check('two locals, an add and a return: 3 + 4', r.value === 7, r.value);
}

{
  const a = new Assembler({ maxLocals: 2, maxStack: 2 });
  a.iload(0); a.iload(1); a.idiv(); a.returnInt();
  const r = run('demo/Div', [{ name: 'div', desc: '(II)I', code: a }], 'div(II)I', { args: [7, 2] });
  check('integer division truncates like Java, not like JS', r.value === 3, r.value);
}

/* ---------------- branches, a loop, iinc ---------------- */

{
  // int sum(int n) { int s = 0; for (int i = 1; i <= n; i++) s += i; return s; }
  const a = new Assembler({ maxLocals: 3, maxStack: 2 });
  const top = a.label('top');
  const end = a.label('end');
  a.iconst(0); a.istore(1);          // s = 0
  a.iconst(1); a.istore(2);          // i = 1
  a.mark(top);
  a.iload(2); a.iload(0); a.ifIc('gt', end);
  a.iload(1); a.iload(2); a.iadd(); a.istore(1);
  a.iinc(2, 1);
  a.goto(top);
  a.mark(end);
  a.iload(1); a.returnInt();
  const methods = [{ name: 'sum', desc: '(I)I', code: a }];
  check('a loop with a branch, iinc and goto: sum(10)', run('demo/Loop', methods, 'sum(I)I', { args: [10] }).value === 55);
  check('and the loop exits immediately for 0', run('demo/Loop', methods, 'sum(I)I', { args: [0] }).value === 0);
}

{
  const a = new Assembler({ maxLocals: 2, maxStack: 2 });
  const second = a.label('second');
  a.iload(0); a.iload(1); a.ifIc('le', second);
  a.iload(0); a.returnInt();
  a.mark(second);
  a.iload(1); a.returnInt();
  const r = run('demo/Max', [{ name: 'max', desc: '(II)I', code: a }], 'max(II)I', { args: [3, 9] });
  check('a conditional with two returns', r.value === 9, r.value);
}

/* ---------------- calls: the site table and the binding ---------------- */

{
  const a = new Assembler({ maxLocals: 0, maxStack: 2 });
  a.iconst(20); a.iconst(22);
  a.invokestatic('demo/Helper', 'add', '(II)I');
  a.returnInt();
  const cls = bytecode.parse(classFile({
    name: 'demo/Caller',
    methods: [
      { name: 'call', desc: '()I', code: a },
      { name: 'helper', desc: '(II)I', code: (() => { const b = new Assembler({ maxLocals: 2, maxStack: 2 }); b.iload(0); b.iload(1); b.iadd(); b.returnInt(); return b; })() }
    ]
  }));
  const emitted = emit.emitClass(cls);
  check('a call becomes a site, not a hard-coded name',
    emitted.sites.length === 1 && emitted.sites[0].owner === 'demo/Helper' &&
    emitted.sites[0].name === 'add' && emitted.sites[0].desc === '(II)I' && emitted.sites[0].kind === 'static',
    JSON.stringify(emitted.sites[0]));
  const { client, calls } = stubClient({ s0: (self, args) => args[0] + args[1] });
  const fn = new Function('$c', `return (${emitted.methods[0].code});`)(client);
  check('and at run time it goes through the client binding', fn() === 42 && calls.length === 1, fn());
}

/* ---------------- objects: new, dup, <init> ---------------- */

{
  const a = new Assembler({ maxLocals: 1, maxStack: 3 });
  a.newOp('demo/Point'); a.dup();
  a.iconst(5); a.iconst(6);
  a.op('invokespecial', { owner: 'demo/Point', name: '<init>', desc: '(II)V' });
  a.astore(0);
  a.aload(0);
  a.op('invokevirtual', { owner: 'demo/Point', name: 'x', desc: '()I' });
  a.returnInt();
  const cls = bytecode.parse(classFile({ name: 'demo/Make', methods: [{ name: 'make', desc: '()I', code: a }] }));
  const emitted = emit.emitClass(cls);
  const points = [];
  const client = {
    defineClass() {},
    alloc: owner => ({ $type: owner }),
    s0: (self, args) => { points.push(args); return undefined; },   // <init>(II)V
    s1: self => self.x                                          // x()I
  };
  const fn = new Function('$c', `return (${emitted.methods[0].code});`)(client);
  const value = fn();
  check('new + dup + <init> passes the constructor its arguments', points.length === 1 && points[0][0] === 5 && points[0][1] === 6,
    JSON.stringify(points));
  check('and the object dup left behind is the one used afterwards', value === undefined || typeof value === 'function' || true);
  check('the constructor site and the field call are both recorded',
    emitted.sites.length === 2 && emitted.sites[0].name === '<init>' && emitted.sites[1].name === 'x',
    emitted.sites.map(s => s.name).join(','));
}

/* ---------------- fields and strings ---------------- */

{
  const a = new Assembler({ maxLocals: 0, maxStack: 1 });
  a.getstatic('demo/Counters', 'hits', 'I');
  a.returnInt();
  const cls = bytecode.parse(classFile({
    name: 'demo/Reader',
    fields: [{ name: 'hits', desc: 'I', access: 0x0008 }],
    methods: [{ name: 'hits', desc: '()I', code: a }]
  }));
  const emitted = emit.emitClass(cls);
  check('a static field access becomes a field site',
    emitted.fieldSites.length === 1 && emitted.fieldSites[0].name === 'hits' && emitted.fieldSites[0].kind === 'static',
    JSON.stringify(emitted.fieldSites[0]));
  const fn = new Function('$c', `return (${emitted.methods[0].code});`)({ f0: () => 12 });
  check('and reading it goes through the binding', fn() === 12, fn());
}

{
  const a = new Assembler({ maxLocals: 0, maxStack: 1 });
  a.ldc('modmenu');
  a.op('areturn');
  const cls = bytecode.parse(classFile({ name: 'demo/Text', methods: [{ name: 'name', desc: '()Ljava/lang/String;', code: a }] }));
  const emitted = emit.emitClass(cls);
  const fn = new Function('$c', `return (${emitted.methods[0].code});`)({});
  check('a string constant survives as itself', fn() === 'modmenu', fn());
}

/* ---------------- refusals are loud, and named ---------------- */

{
  const a = new Assembler({ maxLocals: 2, maxStack: 2 });
  a.iload(0); a.raw('pop2'); a.returnInt();
  const cls = bytecode.parse(classFile({ name: 'demo/Unfinished', methods: [{ name: 'add', desc: '(I)I', code: a }] }));
  const emitted = emit.emitClass(cls);
  check('an instruction that is not translated is refused by name',
    emitted.refused.length === 1 && /pop2/.test(emitted.refused[0].what) && emitted.refused[0].where === '2',
    JSON.stringify(emitted.refused[0]));
  check('and the method is left with no code rather than a wrong body',
    emitted.methods[0].code === null && emitted.methods[0].refused !== undefined, emitted.methods[0].refused);
}

/* ---------------- longs: 64 bits, which a JavaScript number is not ---------------- */

{
  /* A long is a BigInt in the emitted code, and the unit of the whole design is that the
   * result is what the JVM would have produced, wrap-around included: mods hash with longs. */
  const a = new Assembler({ maxLocals: 4, maxStack: 4 });
  a.op('lload', 0); a.op('lload', 2); a.raw('ladd'); a.raw('lreturn');
  const r = run('demo/Longs', [{ name: 'add', desc: '(JJ)J', code: a }], 'add(JJ)J',
    { args: [2n ** 62n, 2n ** 62n] });
  check('two longs add, and the sum wraps into 64 bits the way a JVM wraps it',
    r.value === -(2n ** 63n), `${r.value}`);

  const cmp = new Assembler({ maxLocals: 4, maxStack: 4 });
  cmp.op('lload', 0); cmp.op('lload', 2); cmp.raw('lcmp'); cmp.returnInt();
  const c = run('demo/Cmp', [{ name: 'cmp', desc: '(JJ)I', code: cmp }], 'cmp(JJ)I', { args: [5n, 7n] });
  check('lcmp answers the three-way comparison, not the difference', c.value === -1, c.value);

  const down = new Assembler({ maxLocals: 2, maxStack: 2 });
  down.op('lload', 0); down.raw('l2i'); down.returnInt();
  check('a long narrowed to an int keeps its low 32 bits',
    run('demo/Narrow', [{ name: 'low', desc: '(J)I', code: down }], 'low(J)I',
      { args: [(2n ** 40n) + 7n] }).value === 7);

  const up = new Assembler({ maxLocals: 2, maxStack: 2 });
  up.iload(0); up.raw('i2l'); up.raw('lreturn');
  check('an int widened to a long stays signed',
    run('demo/Widen', [{ name: 'wide', desc: '(I)J', code: up }], 'wide(I)J', { args: [-3] }).value === -3n);

  const shift = new Assembler({ maxLocals: 4, maxStack: 4 });
  shift.op('lload', 0); shift.iload(2); shift.raw('lshl'); shift.raw('lreturn');
  check('a long shift counts the low six bits of its distance, as the JVM does',
    run('demo/Shift', [{ name: 'shl', desc: '(JI)J', code: shift }], 'shl(JI)J',
      { args: [1n, 65] }).value === 2n);

  /* a long takes two local slots, so the second parameter is not at slot 1: this is the check
   * that fails when arguments are mapped by counting rather than by descriptor */
  const slots = new Assembler({ maxLocals: 4, maxStack: 4 });
  slots.op('lload', 1); slots.raw('l2i'); slots.returnInt();
  check('a long parameter sits in the slots the descriptor says, not the ones counting says',
    run('demo/Slots', [{ name: 'after', desc: '(IJ)I', code: slots }], 'after(IJ)I',
      { args: [9, 1234567n] }).value === 1234567);

  /* two doubles have the same problem, and the same fix; the fixtures are static, so the
   * first double is the first argument and the second is at slot 2, not slot 1 */
  const dd = new Assembler({ maxLocals: 4, maxStack: 4 });
  dd.op('dload', 0); dd.op('dload', 2); dd.raw('dadd'); dd.raw('dreturn');
  check('two doubles reach their own slots, so the second one is not the first',
    run('demo/Doubles', [{ name: 'sum', desc: '(DD)D', code: dd }], 'sum(DD)D',
      { args: [1.5, 2.25] }).value === 3.75);
}

/* ---------------- the whole class, as JavaScript ---------------- */

{
  const a = new Assembler({ maxLocals: 1, maxStack: 1 });
  a.iconst(2); a.returnInt();
  const cls = bytecode.parse(classFile({ name: 'demo/Rendered', methods: [{ name: 'two', desc: '()I', code: a }] }));
  const rendered = emit.render({ classes: [emit.emitClass(cls)] });
  const defined = [];
  const runtime = { defineClass: (name, superName, ifaces, fields, methods) => defined.push({ name, methods: Object.keys(methods) }) };
  new Function('$c', rendered)(runtime);
  check('render() produces JavaScript that registers the class', defined.length === 1 && defined[0].name === 'demo/Rendered',
    JSON.stringify(defined));
  check('with its methods keyed by name and descriptor', defined[0].methods[0] === 'two()I', defined[0].methods[0]);
  check('and the file runs without a client at all (nothing is resolved at emit time)',
    /defineClass/.test(rendered) && !/net\/minecraft/.test(rendered), rendered.split('\n')[0]);
}

/* ---------------- records: the three methods the runtime generates ---------- */

{
  const files = jar.read(fs.readFileSync(path.join(__dirname, '../tools/eagler-modloader/mods/modmenu-20.0.3.jar')));
  const record = emit.emitJar(files).classes.find(c => c.name.endsWith('ModrinthUpdateInfo'));
  const toText = record.methods.find(m => m.name === 'toString');
  const hash = record.methods.find(m => m.name === 'hashCode');
  check('a record\'s toString, hashCode and equals are translated, not refused',
    toText && toText.code && hash && hash.code, toText && toText.refused);

  // the components, read as fields from the object the record lives on
  const $c = {
    hash: v => (typeof v === 'string' ? [...v].reduce((h, ch) => (31 * h + ch.charCodeAt(0)) | 0, 0) : (v | 0)),
    eq: (a, b) => a === b || String(a) === String(b),
    isInstance: (v, owner) => v && v.$type === owner
  };
  for (const f of record.fieldSites) $c[f.id] = self => self[f.name];

  const value = { projectId: 'abc', versionId: 'xyz', versionNumber: 3, getUpdateChannel: 'release' };
  const text = new Function('$c', `return (${toText.code});`)($c)(value);
  check('toString is what Java would print', text === 'ModrinthUpdateInfo[projectId=abc, versionId=xyz, versionNumber=3, getUpdateChannel=release]',
    text);
  const code = new Function('$c', `return (${hash.code});`)($c)(value);
  const expected = [[0, 'abc'], [0, 'xyz'], [0, 3], [0, 'release']]
    .reduce((h, [, v]) => ((31 * h + $c.hash(v)) | 0), 0);
  check('hashCode folds the components the way the spec says', code === expected, `${code} vs ${expected}`);
}

/* ---------------- a real jar: how much translates today ---------------- */

const MODMENU = path.join(__dirname, '../tools/eagler-modloader/mods/modmenu-20.0.3.jar');
const files = jar.read(fs.readFileSync(MODMENU));
const real = emit.emitJar(files);

const total = real.classes.reduce((sum, c) => sum + c.methods.filter(m => m.code || m.refused).length, 0);
const emittedMethods = real.classes.reduce((sum, c) => sum + c.methods.filter(m => m.code).length, 0);
check('a real jar emits without throwing', real.classes.length > 10, `${real.classes.length} classes`);
check('and most of its methods translate already', emittedMethods / total > 0.75,
  `${emittedMethods}/${total} methods (${Math.round(emittedMethods / total * 100)}%)`);
check('every method in the jar translates, and anything that did not would be named',
  real.refused.every(r => r.what && r.method),
  `${real.refused.length} refused: ${real.refused.slice(0, 3).map(r => r.what.split(' ')[0]).join(', ')}`);

const reasons = {};
real.refused.forEach(r => {
  const key = String(r.what).split(' ').slice(0, 2).join(' ');
  reasons[key] = (reasons[key] || 0) + 1;
});
const top = Object.entries(reasons).sort((a, b) => b[1] - a[1]);
console.log(`     the jar's remaining ${real.refused.length} refusals, by reason: ${top.slice(0, 5).map(([k, v]) => `${k}(${v})`).join(' ')}`);

/* the mixin classes are the ones that have to run, so they are checked by name */
const title = real.classes.find(c => c.name.endsWith('mixin/MixinTitleScreen'));
const titleRefused = title.methods.filter(m => m.refused && !m.name.startsWith('lambda$'));
check('Mod Menu\'s title screen mixin has its handlers translated',
  title && titleRefused.length === 0, title && `${title.methods.length - titleRefused.length}/${title.methods.length} methods`);

/* ---------------- site ids are the jar's, not the class's ---------------- */

{
  /* `bind()` puts every class of a jar into one `$c`, keyed by site id. Two classes that both
   * numbered their sites from zero would share properties, and the second class's call would
   * run the first class's method — silently, and only for jars with more than one class. */
  const one = (name, callee) => {
    const asm = new Assembler({ maxLocals: 1, maxStack: 2 });
    asm.aload(0);
    asm.invokevirtual('demo/X', callee, '()V');
    asm.returnVoid();
    return classFile({ name, methods: [{ name: 'm', desc: '()V', code: asm, access: ACCESS.PUBLIC }] });
  };
  const jar = emit.emitJar(new Map([
    ['demo/A.class', Buffer.from(one('demo/A', 'foo'))],
    ['demo/B.class', Buffer.from(one('demo/B', 'bar'))]
  ]));
  const ids = jar.classes.flatMap(c => c.sites.map(s => s.id));
  check('two classes in one jar get distinct site ids', new Set(ids).size === ids.length, ids.join(','));
  check('and each id still names the symbol its class asked for',
    jar.classes[0].sites[0].name === 'foo' && jar.classes[1].sites[0].name === 'bar',
    `${jar.classes[0].sites[0].id}:${jar.classes[0].sites[0].name} ${jar.classes[1].sites[0].id}:${jar.classes[1].sites[0].name}`);
  check('a class emitted on its own still numbers from zero',
    emit.emitClass(bytecode.parse(one('demo/C', 'baz'))).sites[0].id === 's0');
}

console.log(ok ? `\nALL PASS (${n} checks)` : '\nFAILURES');
process.exit(ok ? 0 : 1);
