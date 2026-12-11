/* The receiver: how a call from a mod's code reaches an object the client made.
 *
 * The bundle below is shaped the way TeaVM 0.13 lays one out — a class is a function, methods
 * are properties on its prototype named by a table the build records, and fields are properties
 * on the *instance*. That last one is why these tests exist: reading a field off the prototype
 * answers `undefined` and looks like a working call until a mod multiplies by it.
 *
 * Nothing here compiles anything. The point is the object model, so the model is written down
 * once and checked clause by clause.
 */

const { receiver, methodKey, fieldKey, staticFieldKey } = require('../tools/fabricjs/runtime/receiver');

let ok = true;
let n = 0;
function check(name, pass, detail) {
  n++;
  if (!pass) ok = false;
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail === undefined ? '' : '  [' + detail + ']'}`);
}

/* ---------------- a bundle, minified, the way the build emits one ---------------- */

function bundle() {
  /* Minecraft: one method, no fields. The names are TeaVM's, not readable ones. */
  function nmc_Minecraft() {}
  nmc_Minecraft.prototype.a = function () { return this === mc; };

  /* Player: extends something, so the inherited method is reached through the chain */
  function nmc_Player() { nmc_Minecraft.call(this); }
  nmc_Player.prototype = Object.create(nmc_Minecraft.prototype);
  nmc_Player.prototype.k = function (amount) { this.g = amount; return amount; };

  /* ItemStack: a method that reads a field, and the field itself */
  function nmi_ItemStack() { this.c = 0; }
  nmi_ItemStack.prototype.b = function () { return this.c; };
  nmi_ItemStack.prototype.h = function (count) { this.c = count; };

  /* Hooks: a class with a static method and two static fields */
  function nmcgh_Hooks() {}
  nmcgh_Hooks.m = function (x) { return x + 1; };
  nmcgh_Hooks.e = 7;
  nmcgh_Hooks.f = 'ready';

  const mc = new nmc_Minecraft();
  const g = {
    nmc_Minecraft, nmc_Player, nmi_ItemStack, nmcgh_Hooks,
    nmi_ItemStackInstance: null
  };
  return g;
}

const names = {
  format: 1,
  classes: {
    'net.minecraft.client.Minecraft': 'nmc_Minecraft',
    'net.minecraft.client.network.ClientPlayerEntity': 'nmc_Player',
    'net.minecraft.item.ItemStack': 'nmi_ItemStack',
    'net.minecraft.client.gui.hud.InGameHud': 'nmcgh_Hooks'
  },
  instanceMethods: {
    /* named per descriptor, program-wide: this is the fact the table is shaped around */
    'method_1551()V': 'a',
    'method_7000(I)V': 'k',
    'getCount()I': 'b',
    'setCount(I)V': 'h'
  },
  staticMethods: { 'nmcgh_Hooks#method_1234(I)I': 'm' },
  instanceFields: { 'method_5837': 'c', 'field_2023': 'g' },
  staticFields: { 'net.minecraft.client.gui.hud.InGameHud#field_1759': 'e', 'net.minecraft.client.gui.hud.InGameHud#name': 'f' }
};

/* ---------------- the symbols ---------------- */

const g = bundle();
const client = receiver({ global: g, names });

check('a class is found by the name the build gave it', client.classAlias('net.minecraft.item.ItemStack') === 'nmi_ItemStack');
check('a class the table does not mention answers null', client.classAlias('net.minecraft.Unknown') === null);

const stack = new g.nmi_ItemStack();
stack.c = 42;

const count = client.instanceMethod('nmi_ItemStack', 'getCount', '()I');
check('an instance method is a function', typeof count === 'function');
check('it resolves through the descriptor alias, and runs with the object as this',
  count(stack) === 42, count(stack));

/* the bug this file was written to not have: the prototype has no `c` */
check('the prototype really has no such property, so this was not a lucky read',
  g.nmi_ItemStack.prototype.c === undefined, g.nmi_ItemStack.prototype.c);

const setCount = client.instanceMethod('nmi_ItemStack', 'setCount', '(I)V');
setCount(stack, 5);
check('a setter writes to the object', stack.c === 5 && count(stack) === 5, stack.c);

/* an inherited method: `Player` has no `a` of its own */
const mc = new g.nmc_Minecraft();
const player = Object.create(g.nmc_Player.prototype);
g.nmc_Player.call(player);
const tick = client.instanceMethod('nmc_Player', 'method_1551', '()V');
check('an inherited method is found through the prototype chain', typeof tick === 'function');
check('and it runs against the object that inherited it', tick(player) === false, tick(player));

/* interface calls: nothing is emitted for an interface, so the owner cannot be checked */
const viaInterface = client.instanceMethod(null, 'getCount', '()I', 'interface');
check('an interface call is not refused for having no class object', typeof viaInterface === 'function');
check('it still dispatches on the receiver, at the call', viaInterface(stack) === 5, viaInterface(stack));

/* a method the table does not have, on a class it does: a named refusal, not a silent null */
const before = client.misses.length;
const missing = client.instanceMethod('nmi_ItemStack', 'method_9999', '()V');
check('a method the bundle has no property for is refused', missing === null);
check('and says which symbol and which property', /nmi_ItemStack\.method_9999/.test(client.misses[before].symbol)
  && /no property method_9999/.test(client.misses[before].reason), client.misses[before].reason);

/* ---------------- fields ---------------- */

const field = client.fieldGet('nmi_ItemStack', 'method_5837', false);
check('an instance field reads from the object', field(stack) === 5, field(stack));
const fieldSet = client.fieldSet('nmi_ItemStack', 'method_5837', false);
check('an instance field writes to the object and answers what it stored',
  fieldSet(stack, 9) === 9 && stack.c === 9, stack.c);
check('a field read on null is undefined, not a crash', field(null) === undefined);

const staticGet = client.fieldGet('nmcgh_Hooks', 'field_1759', true, { owner: 'net.minecraft.client.gui.hud.InGameHud' });
check('a static field reads from the class object', staticGet() === 7, staticGet());
const staticSet = client.fieldSet('nmcgh_Hooks', 'field_1759', true, { owner: 'net.minecraft.client.gui.hud.InGameHud' });
staticSet(null, 11);
check('and writes to it', g.nmcgh_Hooks.e === 11, g.nmcgh_Hooks.e);
check('the other static field is a different name', client.fieldGet('nmcgh_Hooks', 'name', true,
  { owner: 'net.minecraft.client.gui.hud.InGameHud' })() === 'ready');

/* ---------------- statics ---------------- */

const twice = client.staticMethod('nmcgh_Hooks', 'method_1234', '(I)I');
check('a static method is resolved by owner, not by descriptor', typeof twice === 'function');
check('and it runs', twice(4) === 5, twice(4));
const noClass = client.staticMethod(null, 'method_1234', '(I)I');
check('a static with no class is refused rather than called', noClass === null);
check('and is recorded as a miss, not dropped', client.misses.some(m => /method_1234/.test(m.symbol)));

/* ---------------- allocation ---------------- */

const made = client.newObject('nmi_ItemStack');
check('allocation gives an object of the class, without running the Java constructor',
  made instanceof g.nmi_ItemStack && made.c === 0, made && made.constructor && made.constructor.name);
check('and the receiver recognises it', client.isInstance(made, 'nmi_ItemStack') === true);
check('it does not recognise a foreign object', client.isInstance({}, 'nmi_ItemStack') === false);
check('nor null', client.isInstance(null, 'nmi_ItemStack') === false);

/* ---------------- call-time failures carry the symbol ---------------- */

let thrown = null;
try { client.instanceMethod(null, 'getCount', '()I', 'interface')(null); } catch (e) { thrown = e.message; }
check('calling through a null receiver says which method', /cannot call \?\.getCount/.test(thrown || ''), thrown);

thrown = null;
try { client.instanceMethod(null, 'getCount', '()I', 'interface')({ c: 1 }); } catch (e) { thrown = e.message; }
check('a receiver without the property says so, instead of returning undefined',
  /has no b/.test(thrown || ''), thrown);

/* ---------------- a table-less bundle: readable names still work ---------------- */

const readable = { a1: function () {} };
readable.a1.prototype.getCount = function () { return 1; };
const plain = receiver({ global: readable, names: { classes: { 'demo.X': 'a1' } } });
check('with no table, the Java name is used as-is', plain.instanceMethod('a1', 'getCount', '()I')(new readable.a1()) === 1);

/* ---------------- the table helpers, asked directly ---------------- */

check('a descriptor is the key, so two owners share one alias', methodKey(names, 'getCount', '()I') === 'b');
check('a field is keyed by its name', fieldKey(names, 'method_5837') === 'c');
check('a static field is keyed by owner and name',
  staticFieldKey(names, 'net.minecraft.client.gui.hud.InGameHud', 'field_1759') === 'e');
check('an ambiguous static field with no owner is refused',
  staticFieldKey({ staticFields: { 'a#x': '1', 'b#x': '2' } }, null, 'x') === null);
check('a unique one is still found', staticFieldKey({ staticFields: { 'a#y': '1', 'b#x': '2' } }, null, 'y') === '1');

/* ---------------- the loop closes: a bound site calls through the receiver ---------------- */

const bind = require('../tools/fabricjs/runtime/bind');
const bound = bind.bind({
  classes: [{
    name: 'demo/Counts',
    sites: [{ id: 's1', kind: 'virtual', owner: 'net/minecraft/item/ItemStack', name: 'getCount', desc: '()I' }],
    fieldSites: [{ id: 'f1', kind: 'virtual', owner: 'net/minecraft/item/ItemStack', name: 'method_5837' }]
  }]
}, { names, client, strict: true });
check('a site on a client-owned type binds against a TeaVM-shaped bundle', bound.unbound.length === 0,
  JSON.stringify(bound.unbound[0] || null));
check('the call reaches the field through the method alias', bound.$c.s1(stack, []) === 9, bound.$c.s1(stack, []));
check('the field site reads the same place', bound.$c.f1(stack) === 9, bound.$c.f1(stack));

/* ---------------- a real jar, reaching for a client-owned object ---------------- */

const runtime = require('../tools/fabricjs/runtime');
const { Assembler, classFile, ACCESS } = require('../tools/fabricjs/loader/assemble');

/*   class demo/UsesStack {
 *     int count;
 *     UsesStack() { count = 0; }
 *     void onInitializeClient() { count = new ItemStack().getCount(); }
 *   }
 */
function usesStackMod() {
  const ctor = new Assembler({ maxLocals: 1, maxStack: 2 });
  ctor.aload(0);
  ctor.op('invokespecial', { owner: 'java/lang/Object', name: '<init>', desc: '()V' });
  ctor.aload(0);
  ctor.iconst(0);
  ctor.op('putfield', { owner: 'demo/UsesStack', name: 'count', desc: 'I' });
  ctor.returnVoid();

  const init = new Assembler({ maxLocals: 2, maxStack: 3 });
  init.aload(0);
  init.newOp('net/minecraft/item/ItemStack');
  init.dup();
  init.op('invokespecial', { owner: 'net/minecraft/item/ItemStack', name: '<init>', desc: '()V' });
  init.invokevirtual('net/minecraft/item/ItemStack', 'getCount', '()I');
  init.op('putfield', { owner: 'demo/UsesStack', name: 'count', desc: 'I' });
  init.returnVoid();

  const cls = classFile({
    name: 'demo/UsesStack',
    fields: [{ name: 'count', desc: 'I', access: ACCESS.PRIVATE }],
    methods: [
      { name: '<init>', desc: '()V', code: ctor, access: ACCESS.PUBLIC },
      { name: 'onInitializeClient', desc: '()V', code: init, access: ACCESS.PUBLIC }
    ]
  });

  return new Map([
    ['fabric.mod.json', Buffer.from(JSON.stringify({
      schemaVersion: 1, id: 'usesstack', version: '1.0.0', environment: 'client',
      entrypoints: { client: ['demo.UsesStack'] }
    }))],
    ['demo/UsesStack.class', Buffer.from(cls)]
  ]);
}

/* a window with the class the mod will ask for, and a constructor the mod can call */
const window = bundle();
window.nmi_ItemStack.prototype.init = function () { this.c = 12; };
names.instanceMethods['<init>()V'] = 'init';

const loaded = runtime.load(usesStackMod(), { global: window, names });
check('a jar with a window and a table needs no adapter of its own', loaded.ok === true,
  JSON.stringify(loaded.errors[0] || null));
const started = loaded.run();
check('it starts', started.started.length === 1 && started.failures.length === 0, JSON.stringify(started.failures));
/* run the initialiser by hand so the object it filled in can be looked at */
const demos = loaded.classes.find(c => c.name === 'demo/UsesStack');
const body = name => new Function('$c', `return (${demos.methods.find(m => m.name === name).code});`)(loaded.$c);
const self = {};
body('<init>')(self);
body('onInitializeClient')(self);
check('and the value it stored is what the client object held', self.count === 12, self.count);

/* ---------------- the report ---------------- */

const report = client.describe();
check('the report lists what could not be answered', Array.isArray(report.misses) && report.misses.length >= 2,
  report.misses.length);
check('and counts the classes it knows', report.classes === 4, report.classes);

/* a recorded name is used even when the class alias's prototype does not carry it: the name is per
 * descriptor, and the method lives on whichever class implements it */
{
  const iface = { classes: { 'java.util.List': 'ifc_List' }, instanceMethods: { 'size()I': 'sz' } };
  const r2 = require('../tools/fabricjs/runtime/receiver').receiver({ global: { ifc_List: function () {} }, names: iface });
  const fn = r2.instanceMethod('ifc_List', 'size', '()I', 'virtual');
  check('a recorded name is not refused for being absent from the interface prototype',
    typeof fn === 'function' && fn({ sz: () => 42 }) === 42);
  check('an unrecorded name still is', r2.instanceMethod('ifc_List', 'clear', '()V', 'virtual') === null);
}

console.log(`\n${ok ? 'ALL PASS' : 'FAILURES'} (${n} checks)`);
process.exit(ok ? 0 : 1);
