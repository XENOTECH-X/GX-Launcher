/* The source-derived layer: members the name table lost, answered from the game's own source.
 *
 * The thing under test is the seam AppleSkin died on. `Hud.getGuiTicks()` is `return
 * this.tickCount;` — one line, inlined away by the compiler, absent from names.json. The client
 * still holds the field. So the runtime reads the body from `derived-data.js` (generated from the
 * workspace source) and does the read itself.
 *
 * The fake client here is deliberately shaped like TeaVM's output as receiver.js describes it:
 * a method is a JavaScript name per descriptor, a field is a property on the object. No method is
 * registered for `getGuiTicks`, which is the whole point — if it were, the table would answer and
 * this layer would not be exercised.
 */
const path = require('path');
const { receiver } = require('../tools/fabricjs/runtime/receiver');
const { resolveSite } = require('../tools/fabricjs/runtime/bind');
const { createDerived, descriptorArity } = require('../tools/fabricjs/runtime/derived');
const table = require('../tools/fabricjs/runtime/derived-data');

let ok = true;
const check = (label, cond, extra) => {
  if (!cond) ok = false;
  console.log((cond ? 'PASS ' : 'FAIL ') + label + (extra !== undefined ? '  [' + extra + ']' : ''));
};

/* ---------------- descriptors ---------------- */

check('a descriptor says how many arguments it takes', descriptorArity('(Lnet/minecraft/x;I[BI)V') === 4);
check('a no-argument descriptor is zero', descriptorArity('()I') === 0);
check('a descriptor that is not one answers null', descriptorArity('nonsense') === null);

/* ---------------- the table says nothing; the source does ---------------- */

const names = {
  classes: {
    'net.minecraft.client.gui.Hud': 'nmc_Hud',
    'net.minecraft.world.entity.player.Player': 'nmc_Player',
    'net.minecraft.server.level.ServerPlayer': 'nmc_ServerPlayer',
    'net.minecraft.world.food.FoodData': 'nmc_FoodData',
    'net.minecraft.world.food.FoodProperties': 'nmc_FoodProperties',
    'net.minecraft.client.gui.GuiGraphicsExtractor': 'nmc_GGE'
  },
  /* deliberately NOT containing getGuiTicks, getFoodData, nutrition, saturation … */
  instanceMethods: { 'tick()V': 'q', 'blit(Lnmc_RP;Lnmc_Id;IIFFIIIIIII)V': 'b13' },
  instanceFields: { tickCount: 'a1', foodData: 'a2', saturationLevel: 'a3', nutrition: 'a4' }
};

/* a Hud with the field the source says the getter returns, and no method for it */
let global = null;
function makeClient() {
  global = {};
  global.nmc_Hud = function Hud() {};
  global.nmc_Player = function Player() {};
  global.nmc_ServerPlayer = function ServerPlayer() {};
  global.nmc_FoodData = function FoodData() {};
  global.nmc_FoodProperties = function FoodProperties() {};
  global.nmc_GGE = function GuiGraphicsExtractor() {};
  global.nmc_GGE.prototype.b13 = function () { this.called = (this.called || 0) + 1; return 'drawn'; };
  return { global, client: receiver({ global, names }) };
}

const site = (owner, name, desc, kind = 'virtual') => ({ id: 1, kind, owner, name, desc });

{
  const { client } = makeClient();
  const resolved = resolveSite(site('net/minecraft/client/gui/Hud', 'getGuiTicks', '()I'), { names, client });
  check('a getter the table lost is answered from the source', typeof resolved.call === 'function', resolved.reason);
  check('and the reason says where it came from', /source: get tickCount/.test(resolved.from || ''), resolved.from);
  const hud = { a1: 4321 };
  check('calling it reads the field', resolved.call(hud) === 4321, resolved.call(hud));
}

{
  /* the field name is not in the table: the Java name is tried, which is what a kept field uses */
  const bare = { ...names, instanceFields: {} };
  const { client } = makeClient();
  const resolved = resolveSite(site('net/minecraft/client/gui/Hud', 'getGuiTicks', '()I'), { names: bare, client });
  check('a field the table does not name is read by its Java name', resolved.call({ tickCount: 7 }) === 7);
  let threw = null;
  try { resolved.call({}); } catch (e) { threw = e.message; }
  check('and an object without it is a named failure, not undefined', threw && /tickCount/.test(threw), threw);
}

/* ---------------- inherited: ServerPlayer#getFoodData is Player's ---------------- */

{
  const { client } = makeClient();
  const resolved = resolveSite(site('net/minecraft/server/level/ServerPlayer', 'getFoodData', '()Lnmc_FoodData;'), { names, client });
  check('an inherited getter is found on the supertype', typeof resolved.call === 'function', resolved.reason);
  check('and the reason names the class that has it', /Player#getFoodData/.test(resolved.from || ''), resolved.from);
  const food = { level: 20 };
  check('it reads through to the value', resolved.call({ a2: food }) === food);
}

/* ---------------- a record accessor is a field read by definition ---------------- */

{
  const { client } = makeClient();
  const resolved = resolveSite(site('net/minecraft/world/food/FoodProperties', 'nutrition', '()I'), { names, client });
  check('a record component is answered', resolved.call({ a4: 6 }) === 6, resolved.reason);
  check('the source layer calls it what it is', /source: get nutrition/.test(resolved.from || ''), resolved.from);
}

/* ---------------- a setter writes the field ---------------- */

{
  const { client } = makeClient();
  const resolved = resolveSite(site('net/minecraft/world/food/FoodData', 'setSaturation', '(F)V'), { names, client });
  const food = {};
  resolved.call(food, [0.5]);
  check('a setter writes the field it names', food.a3 === 0.5, JSON.stringify(food));
}

/* ---------------- delegation: blit's colour overload hands off to the one vanilla calls -------- */

{
  const { client } = makeClient();
  const desc = '(Lnmc_RP;Lnmc_Id;IIFFIIIIII)I';   /* 12 arguments: the colour overload */
  const resolved = resolveSite(site('net/minecraft/client/gui/GuiGraphicsExtractor', 'blit', desc), { names, client });
  check('the colour overload of blit is answerable', typeof resolved.call === 'function', resolved.reason);
  const gge = new global.nmc_GGE();
  const args = ['rp', 'id', 1, 2, 0, 0, 8, 8, 8, 8, 256, 256];
  const out = resolved.call(gge, args);
  check('and it reaches the overload that exists', out === 'drawn' && gge.called === 1, `${out} ${gge.called}`);
}

/* ---------------- ambiguity is a refusal, never a guess ---------------- */

{
  const twoNames = {
    ...names,
    instanceMethods: {
      ...names.instanceMethods,
      'other(Lnmc_RP;)V': 'zz',
      'other(Lnmc_Id;)V': 'zy'
    }
  };
  /* a source body that delegates to a 1-argument sibling, where two 1-argument methods exist */
  const derived = createDerived({
    table: { bodies: { 'net/minecraft/Test#go/1': { op: 'call', on: 'this', name: 'other', args: [{ param: 0 }], void: true } }, parents: {} },
    names: twoNames,
    client: receiver({ global: {}, names: twoNames })
  });
  const out = derived.resolve({ kind: 'virtual', name: 'go', desc: '(Lnmc_RP;)V' }, 'net/minecraft/Test', {});
  check('a delegation to an ambiguous overload is refused', out === null);
  check('and says which overloads it could have been', /other\(/.test(derived.stats().refused.map(r => r.why).join()), derived.stats().refused.map(r => r.why).join(' | '));
}

/* ---------------- nothing claimed where the source decides nothing ---------------- */

{
  const derived = createDerived({ table: { bodies: {}, parents: {} }, names, client: null });
  const out = derived.resolve(site('net/minecraft/client/gui/Hud', 'nothingHere', '()V'), 'net/minecraft/client/gui/Hud', {});
  check('a member the source has no one-line body for is still a miss', out === null);
  check('and the miss has a reason', derived.stats().refused.length === 1, JSON.stringify(derived.stats().refused));
}

/* ---------------- the table's own field, when the source says nothing ---------------- */

{
  /* a class outside the pinned source (a library, or a mod's own target) with a getter the table
   * never recorded: the name plus the table's field is still narrower than a refusal */
  const libNames = {
    classes: { 'com.example.Thing': 'ex_Thing' },
    instanceMethods: {},
    instanceFields: { count: 'c0' },
    staticMethods: {}
  };
  const derived = createDerived({ table: { bodies: {}, parents: {} }, names: libNames, client: receiver({ global: {}, names: libNames }) });
  const read = derived.resolve({ kind: 'virtual', name: 'getCount', desc: '()I' }, 'com.example.Thing', {});
  check('a getter outside the source reads the table field of that name', read && read.call({ c0: 12 }) === 12, read && read.from);
  check('and says it guessed from the name, not the source', /by name: read count/.test(read.from || ''), read.from);
  const write = derived.resolve({ kind: 'virtual', name: 'setCount', desc: '(I)V' }, 'com.example.Thing', {});
  const thing = {};
  write.call(thing, [3]);
  check('a setter writes it', thing.c0 === 3, JSON.stringify(thing));
  const none = derived.resolve({ kind: 'virtual', name: 'render', desc: '()V' }, 'com.example.Thing', {});
  check('a name with no field behind it is still a refusal', none === null);
}

/* ---------------- a delegation to another class's static, with a cast ---------------- */

{
  const { client } = makeClient();
  const names0 = { ...names, classes: { ...names.classes, 'net.minecraft.util.Mth': 'nmc_Mth' } };
  const derivedLayer = createDerived({ table: require('../tools/fabricjs/runtime/derived-data'), names: names0, client });
  const out = derivedLayer.resolve({ kind: 'static', name: 'floor', desc: '(D)I', owner: 'net/minecraft/util/Mth' },
    'net.minecraft.util.Mth', {});
  check('Mth.floor is answered from the source', out !== null, out && out.from);
  check('as Math.floor with the cast the source wrote', out && out.call(undefined, [2.7]) === 2 && out.call(undefined, [-2.7]) === -3,
    out && `${out.call(undefined, [2.7])} ${out.call(undefined, [-2.7])}`);
  check('and says what it did', /source: java\.lang\.Math\.floor cast to int/.test(out.from || ''), out.from);
}

/* ---------------- the generated table itself ---------------- */

check('the table is generated and says what produced it', Object.keys(table.bodies).length > 5000, Object.keys(table.bodies).length);
check('it carries record components', (table.records['net/minecraft/world/food/FoodProperties'] || []).includes('nutrition'));
check('it carries supertypes', (table.parents['net/minecraft/server/level/ServerPlayer'] || [])
  .includes('net/minecraft/world/entity/player/Player'));

if (!ok) process.exitCode = 1;
console.log(ok ? '\nALL PASS' : '\nFAILURES');
