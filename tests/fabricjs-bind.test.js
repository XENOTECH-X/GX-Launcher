/* Binding: an emitted jar's sites, joined to a client through names.json.
 *
 * The emitter emits `$c.s7(self, [a, b])` and a table saying s7 is
 * `ItemStack.getCount()I`. These tests prove the join: the right method is called with the
 * right arguments, and — the part that matters more — a symbol that cannot be bound is a
 * named failure, never an `undefined` that a mod would call.
 */

const fs = require('fs');
const path = require('path');
const { Assembler, classFile } = require('../tools/fabricjs/loader/assemble');
const bytecode = require('../tools/fabricjs/loader/bytecode');
const emit = require('../tools/fabricjs/loader/emit');
const jar = require('../tools/fabricjs/loader/jar');
const bind = require('../tools/fabricjs/runtime/bind');
const accessors = require('../tools/fabricjs/runtime/accessors');

let ok = true;
let n = 0;
function check(name, pass, detail) {
  n++;
  if (!pass) ok = false;
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail === undefined ? '' : '  [' + detail + ']'}`);
}

/* ---------------- a fixture that calls out twice ---------------- */

const a = new Assembler({ maxLocals: 1, maxStack: 3 });
a.newOp('demo/Item'); a.dup();
a.iconst(1);
a.op('invokespecial', { owner: 'demo/Item', name: '<init>', desc: '(I)V' });
a.invokevirtual('demo/Item', 'getCount', '()I');
a.invokestatic('demo/Util', 'twice', '(I)I');
a.returnInt();
const cls = bytecode.parse(classFile({ name: 'demo/Caller', methods: [{ name: 'call', desc: '()I', code: a }] }));
const emitted = emit.emitClass(cls);

const sitesOf = emitted.sites.map(s => `${s.kind} ${s.owner}.${s.name}${s.desc}`);

/* a name table the way the build writes one, and a client that answers every alias */
const names = {
  classes: { 'demo.Item': 'a1', 'demo.Util': 'a2' },
  staticMethods: { 'a2#twice(I)I': 'b7' },
  instanceMethods: { 'getCount()I': 'c3' }
};
const calls = [];
const client = {
  staticMethod: (alias, name) => (alias === 'a2' && name === 'twice' ? x => { calls.push(['static', x]); return x * 2; } : null),
  instanceMethod: (alias, name) => {
    if (alias !== 'a1') return null;
    if (name === 'getCount') return self => { calls.push(['getCount', self.n]); return self.n; };
    if (name === '<init>') return (self, v) => { calls.push(['init', v]); self.n = v; };
    return null;
  },
  newObject: alias => ({ $type: alias, n: 0 }),
  isInstance: (value, alias) => value && value.$type === alias,
  classRef: alias => alias
};

const bound = bind.bind({ classes: [emitted] }, { names, client, strict: false });
check('every site in this fixture binds', bound.unbound.length === 0, JSON.stringify(bound.unbound[0] || null));

/* the constructor is a site too, so it is bound by the same machinery */
const initSite = emitted.sites.find(s => s.name === '<init>');
check('a constructor is bound as an instance method',
  initSite && Boolean(bound.$c[initSite.id]), initSite && initSite.kind);

const fn = new Function('$c', `return (${emitted.methods[0].code});`)(bound.$c);
const value = fn();
check('the constructor is called with its argument, on the object alloc made',
  calls[0] && calls[0][0] === 'init' && calls[0][1] === 1, JSON.stringify(calls[0]));
check('the instance call sees the object the constructor filled in',
  calls[1] && calls[1][0] === 'getCount' && calls[1][1] === 1, JSON.stringify(calls[1]));
check('and the static call gets what the instance call returned', calls[2] && calls[2][0] === 'static' && calls[2][1] === 1,
  JSON.stringify(calls[2]));
check('the whole chain returns what the client computed', value === 2, value);

/* ---------------- what a missing symbol looks like ---------------- */

const emptyTable = { classes: {}, staticMethods: {}, instanceMethods: {} };
let thrown = null;
try {
  bind.bind({ classes: [emitted] }, { names: emptyTable, client, strict: true });
} catch (e) { thrown = e.message; }
check('strict binding refuses, and names the symbol it could not bind',
  thrown && /demo\/Item|<init>|demo.Item/.test(thrown) && /not in the name table/.test(thrown),
  thrown && thrown.slice(0, 90));

const soft = bind.bind({ classes: [emitted] }, { names: emptyTable, client, strict: false });
check('lenient binding still lists every unbound site', soft.unbound.length === emitted.sites.length,
  `${soft.unbound.length} of ${emitted.sites.length}`);
let atCall = null;
try { soft.$c[emitted.sites[0].id](null, []); } catch (e) { atCall = e.message; }
check('and calling one fails with the symbol in the message, not "undefined is not a function"',
  atCall && atCall.includes('demo/Item') && atCall.includes('not in the name table'), atCall && atCall.slice(0, 80));

/* ---------------- fields ---------------- */

const f = new Assembler({ maxLocals: 0, maxStack: 1 });
f.getstatic('demo/Counters', 'hits', 'I');
f.returnInt();
const reader = emit.emitClass(bytecode.parse(classFile({
  name: 'demo/Reader',
  fields: [{ name: 'hits', desc: 'I', access: 0x0008 }],
  methods: [{ name: 'hits', desc: '()I', code: f }]
})));
const fieldBound = bind.bind({ classes: [reader] }, {
  names: { classes: { 'demo.Counters': 'a9' } },
  client: { fieldGet: (alias, name) => (alias === 'a9' && name === 'hits' ? () => 5 : null) },
  strict: true
});
const readHits = new Function('$c', `return (${reader.methods[0].code});`)(fieldBound.$c);
check('a static field read goes through the binding', readHits() === 5, readHits());

let fieldRefusal = null;
try {
  bind.bind({ classes: [reader] }, { names: { classes: {} }, client: {}, strict: true });
} catch (e) { fieldRefusal = e.message; }
check('an unreachable field is refused by name', fieldRefusal && /hits/.test(fieldRefusal), fieldRefusal && fieldRefusal.slice(0, 80));

/* ---------------- the TeaVM adapter shape ---------------- */

const namesForAdapter = {
  classes: { 'demo.Thing': 'x1' },
  staticMethods: { 'x1#make(I)I': 'y2' },
  instanceMethods: { 'size()I': 'z3' },
  staticFields: {},
  instanceFields: {}
};
function X1() {}
X1.y2 = function (n) { return n + 1; };
X1.prototype.z3 = function () { return 7; };
const global = { x1: X1 };
const adapter = bind.teavm(global, namesForAdapter);
check('the TeaVM adapter finds a static method by its alias', adapter.staticMethod('x1', 'make', '(I)I')(1) === 2);
check('and an instance method on the prototype', adapter.instanceMethod('x1', 'size', '()I')(new X1()) === 7);
check('and says null, not undefined, when a method is not there',
  adapter.staticMethod('x1', 'nope', '()V') === null && adapter.instanceMethod('x1', 'nope', '()V') === null);

/* ---------------- a real jar against a made-up client ---------------- */

const files = jar.read(fs.readFileSync(path.join(__dirname, '../tools/eagler-modloader/mods/modmenu-20.0.3.jar')));
const real = emit.emitJar(files);
/** a client that answers every alias, and a table that names every symbol: the shape a
 *  working build produces, so the check is about the join and not about the stub */
const answering = {
  staticMethod: () => () => null,
  instanceMethod: () => () => null,
  fieldGet: () => () => 0,
  fieldSet: () => () => 0,
  newObject: () => ({}),
  isInstance: () => false,
  classRef: a => a
};
const permissiveNames = new Proxy({}, {
  get(target, key) {
    if (key === 'format' || key === 'mc' || key === 'teavm' || key === 'source') return 1;
    return new Proxy({}, { get: () => 'alias' });
  }
});
const realBound = bind.bind(real, { names: permissiveNames, client: answering, strict: false });
const siteCount = real.classes.reduce((k, c) => k + (c.sites || []).length + (c.fieldSites || []).length, 0);
check('every site of a real jar binds when the client and the table both answer',
  siteCount > 3000 && realBound.unbound.length === 0,
  `${siteCount} sites, ${realBound.unbound.length} unbound`);

const mixinTitle = real.classes.find(c => c.name.endsWith('mixin/MixinTitleScreen'));
const mixinBound = bind.bind({ classes: [mixinTitle] }, { names: permissiveNames, client: answering, strict: true });
check('and the mixin class binds every one of its sites',
  mixinBound.unbound.length === 0 && Object.keys(mixinBound.$c).length > 20,
  `${Object.keys(mixinBound.$c).length} bound`);

/* ---------------- two classes in one jar, each with its own calls ---------------- */

{
  /* A jar is bound into one `$c`. If two classes numbered their sites separately, both would
   * be `$c.s0` and one class\'s call would run the other\'s method; the ids have to be the
   * jar\'s. This is a rebinding of the same machine as a jar of two classes. */
  const one = (name, owner, method) => {
    const asm = new Assembler({ maxLocals: 1, maxStack: 1 });
    asm.aload(0);
    asm.invokevirtual(owner, method, '()I');
    asm.returnInt();
    return classFile({ name, methods: [{ name: 'm', desc: '()I', code: asm, access: 1 }] });
  };
  const twoClasses = emit.emitJar(new Map([
    ['demo/One.class', one('demo/One', 'demo/Alpha', 'a')],
    ['demo/Two.class', one('demo/Two', 'demo/Beta', 'b')]
  ]));
  const table = { classes: { 'demo.Alpha': 'x1', 'demo.Beta': 'x2' }, staticMethods: {}, instanceMethods: {}, instanceFields: {}, staticFields: {} };
  const answers = {
    staticMethod: () => null,
    instanceMethod: (alias, name) => {
      if (alias === 'x1' && name === 'a') return () => 1;
      if (alias === 'x2' && name === 'b') return () => 2;
      return null;
    },
    newObject: () => ({}), fieldGet: () => () => 0, fieldSet: () => () => 0, isInstance: () => false, classRef: a => a
  };
  const both = bind.bind(twoClasses, { names: table, client: answers, strict: true });
  const [first, second] = twoClasses.classes;
  const call = (cls, id) => new Function('$c', `return (${cls.methods[0].code});`)(both.$c)({}, []);
  check('two classes in one jar bind without sharing a site id',
    first.sites[0].id !== second.sites[0].id, `${first.sites[0].id} / ${second.sites[0].id}`);
  check('and each class\'s call reaches its own method',
    call(first, first.sites[0].id) === 1 && call(second, second.sites[0].id) === 2,
    `${call(first, first.sites[0].id)} / ${call(second, second.sites[0].id)}`);
}

/* ---------------- accessors: a method the jar added to a class it does not own ---------------- */

{
  const names = {
    classes: { 'net.minecraft.client.particle.ParticleEngine': 'a1f' },
    instanceMethods: { 'clearParticles()V': 'z' },
    instanceFields: { particles: 'b' },
    staticMethods: {}, staticFields: {}
  };
  const declared = [
    { mixin: 'pr/ParticleEngineAccessor', method: 'getParticles', desc: '()Ljava/util/Map;', kind: 'get', target: 'net.minecraft.client.particle.ParticleEngine', member: 'particles' },
    { mixin: 'pr/ParticleEngineAccessor', method: 'setParticles', desc: '(Ljava/util/Map;)V', kind: 'set', target: 'net.minecraft.client.particle.ParticleEngine', member: 'particles' },
    { mixin: 'pr/ParticleEngineAccessor', method: 'callClear', desc: '()V', kind: 'invoke', target: 'net.minecraft.client.particle.ParticleEngine', member: 'clearParticles', memberDesc: '()V' }
  ];
  const plan = accessors.plan(declared, names);
  check('an accessor is mapped to the field the table names', plan.calls.get('pr.ParticleEngineAccessor#getParticles()Ljava/util/Map;').key === 'b',
    JSON.stringify(plan.calls.get('pr.ParticleEngineAccessor#getParticles()Ljava/util/Map;')));
  check('and nothing in that set is refused', plan.refused.length === 0, JSON.stringify(plan.refused));

  const client = {
    fieldGet: (alias, name) => self => self[name],
    fieldSet: (alias, name) => (self, value) => { self[name] = value; return value; },
    instanceMethod: (alias, name, desc) => self => `called ${name}`
  };
  const emitted = { classes: [{ name: 'pr/ParticleEngineAccessor', sites: [
    { id: 'g1', kind: 'interface', owner: 'pr/ParticleEngineAccessor', name: 'getParticles', desc: '()Ljava/util/Map;' },
    { id: 's1', kind: 'interface', owner: 'pr/ParticleEngineAccessor', name: 'setParticles', desc: '(Ljava/util/Map;)V' },
    { id: 'i1', kind: 'interface', owner: 'pr/ParticleEngineAccessor', name: 'callClear', desc: '()V' }
  ] }] };
  const bound = bind.bind(emitted, { names, client, strict: false, accessors: plan });
  const engine = { particles: 'the live map' };
  check('the getter reads the field off the object it was cast from', bound.$c.g1(engine) === 'the live map', bound.$c.g1(engine));
  /* a setter site is called the way the emitter calls it: the arguments arrive as one array */
  check('the setter writes it and answers what it stored',
    bound.$c.s1(engine, ['a new map']) === 'a new map' && engine.particles === 'a new map', engine.particles);
  check('and the invoker calls the method the interface stands for', bound.$c.i1(engine) === 'called clearParticles', bound.$c.i1(engine));

  const withoutField = accessors.plan([declared[0]], { classes: names.classes, instanceMethods: {}, instanceFields: {} });
  check('a field the table does not have is refused by name, not answered undefined',
    withoutField.calls.size === 0 && /no field net\.minecraft\.client\.particle\.ParticleEngine#particles/.test(withoutField.refused[0].why),
    withoutField.refused[0] && withoutField.refused[0].why);

  const staticOne = accessors.plan([{ mixin: 'a/B', method: 'getX', desc: '()I', kind: 'get', target: 'a.C', member: 'x', static: true }], names);
  check('a static accessor is refused with its own sentence', staticOne.refused.length === 1 && /class object/.test(staticOne.refused[0].why),
    staticOne.refused[0] && staticOne.refused[0].why);
}

/* ---------------- a member whose class the table does not carry ---------------- */
{
  /* TeaVM names a method per descriptor, not per class, so `List.size()I` has one name in the whole
   * program. A site naming `java.util.List` therefore does not need `java.util.List` in `classes`;
   * before this, every JDK interface a mod's own Java reached for was refused at the class line, and
   * those refusals were most of AppleSkin's unbound sites. */
  const globalNames = {
    classes: {},
    instanceMethods: { 'size()I': 'sz', 'next()Ljava/lang/Object;': 'nx' },
    staticMethods: {},
    instanceFields: { count: 'c0' },
    staticFields: {}
  };
  const client = require('../tools/fabricjs/runtime/receiver').receiver({ global: {}, names: globalNames });
  const listSite = { id: 90, kind: 'interface', owner: 'java/util/List', name: 'size', desc: '()I' };
  const size = bind.resolveSite(listSite, { names: globalNames, client });
  check('a method is found by its descriptor when its class is not in the table',
    typeof size.call === 'function' && size.call({ sz: () => 12 }) === 12, size.reason || size.from);
  check('and the reason says the name came from the descriptor, not the class',
    /descriptor name 'sz'/.test(size.from || ''), size.from);

  const missing = bind.resolveSite({ id: 91, kind: 'interface', owner: 'java/util/List', name: 'clear', desc: '()V' },
    { names: globalNames, client });
  check('a member with no name anywhere is still refused', /is not in the name table/.test(missing.reason || ''), missing.reason);

  /* the guard is at the call, naming the property it wanted: an object of the wrong class says so */
  let wrong = null;
  try { size.call({}); } catch (e) { wrong = e.message; }
  check('an object without the name fails at the call, naming it', /receiver has no 'sz'/.test(wrong || ''), wrong);
  /* a JDK owner takes a different branch (the runtime's own JAVA table, then the client), so the
   * descriptor lookup has to be there too — that branch is where java.lang and java.util land */
  const jdk = bind.resolveSite({ id: 93, kind: 'virtual', owner: 'java/lang/StringBuilder', name: 'toString', desc: '()Ljava/lang/String;' },
    { names: { ...globalNames, instanceMethods: { ...globalNames.instanceMethods, 'toString()Ljava/lang/String;': 'ts' } }, client });
  check('a JDK member is found by its descriptor as well',
    typeof jdk.call === 'function' && jdk.call({ ts: () => 'built' }) === 'built', jdk.reason || jdk.from);

  check('a field is found the same way', (() => {
    const field = bind.resolveField({ id: 92, kind: 'virtual', owner: 'java/util/List', name: 'count' }, { names: globalNames, client });
    return field.call({ c0: 5 }) === 5;
  })());
}

console.log(ok ? `\nALL PASS (${n} checks)` : '\nFAILURES');
process.exit(ok ? 0 : 1);

