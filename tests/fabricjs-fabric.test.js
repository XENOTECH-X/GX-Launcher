/* What a Fabric mod asks of fabric-api, and what this runtime answers.
 *
 * The measurement is the point: AppleSkin names eight members of fabric-api in its whole
 * bytecode, and each of the eight is either served or refused by name. A stand-in that returns
 * undefined is what this suite exists to forbid. */

'use strict';

const fs = require('fs');
const path = require('path');
const jar = require('../tools/fabricjs/loader/jar');
const { parse } = require('../tools/mod2efi/lib/classfile');
const fabric = require('../tools/fabricjs/runtime/fabric');

let passes = 0;
const failures = [];
function check(name, pass, detail) {
  if (pass) { passes++; console.log(`PASS ${name}${detail === undefined ? '' : `  [${detail}]`}`); }
  else { failures.push(name); console.log(`FAIL ${name}${detail === undefined ? '' : `  [${detail}]`}`); }
}

const surface = fabric.createSurface({ mods: [{ id: 'appleskin', version: '3.0.10' }] });

/* ---------- the event bus ---------- */

{
  const event = fabric.createEvent();
  const order = [];
  event.register(() => order.push('first'));
  event.register(() => order.push('second'));
  event.invoker()();
  check('a listener registered on an event is called when it is invoked', order.length === 2, order.join(','));
  check('later listeners run first, as an array-backed event invokes them', order[0] === 'second', order.join(','));
}

{
  const event = fabric.createEvent();
  const seen = [];
  event.register((a1, a2) => { seen.push([a1, a2]); return 1; });
  event.register(() => 42);
  const result = event.invoker()(7, 9);
  check('the arguments reach every listener', seen.length === 1 && seen[0][0] === 7 && seen[0][1] === 9, JSON.stringify(seen));
  // listeners run from the end of the array backwards, so the first one registered runs last,
  // and its return is the one the invoker answers — 42 is overwritten, which is Fabric's rule too
  check('and the invoker answers the listener that ran last, which is the first one registered',
    result === 1, result);
}

{
  const event = fabric.createEvent();
  let threw = null;
  try { event.register('not a function'); } catch (e) { threw = e.message; }
  check('a listener that is not callable is refused rather than stored',
    threw && /has to be a function or an object with invoke/.test(threw), threw);
}

{
  /* a translated Java listener is an object with the interface method on it */
  const event = fabric.createEvent();
  const seen = [];
  event.register({ invoke: (...args) => seen.push(args) });
  event.invoker()(5);
  check('a listener object with invoke() is called the same way a function is',
    seen.length === 1 && seen[0][0] === 5, JSON.stringify(seen));
}

/* ---------- the loader handle ---------- */

{
  const loader = surface.call('net.fabricmc.loader.api.FabricLoader#getInstance ()Lnet/fabricmc/loader/api/FabricLoader;');
  check('FabricLoader.getInstance() knows the mod it was given', loader.isModLoaded('appleskin'));
  check('and does not claim a mod that is not there', !loader.isModLoaded('create'));
}

/* ---------- the tick events ---------- */

{
  const ref = 'net.fabricmc.fabric.api.event.lifecycle.v1.ServerTickEvents#END_LEVEL_TICK Lnet/fabricmc/fabric/api/event/Event;';
  const a = surface.field(ref);
  const b = surface.field(ref);
  let hits = 0;
  a.register(() => { hits++; });
  b.invoker()();
  check('a tick event read twice is one event, so a listener registered through either is called', hits === 1, hits);
}

/* ---------- value types: versions and enum constants ---------- */

{
  const { SemanticVersion } = fabric;
  const v = SemanticVersion.parse('1.2.3-beta.1+b7');
  check('a version keeps its components, prerelease key and build key apart',
    v.getVersionComponent(0) === 1 && v.getVersionComponent(2) === 3 &&
    v.getPrereleaseKey().join('.') === 'beta.1' && v.getBuildKey().join('.') === 'b7',
    v.toString());
  check('a missing component is zero, so 1.2 and 1.2.0 compare equal',
    SemanticVersion.parse('1.2').compareTo(SemanticVersion.parse('1.2.0')) === 0 &&
    SemanticVersion.parse('1.2').compareTo(SemanticVersion.parse('1.2.3')) < 0);
  check('components compare as numbers, not as text', SemanticVersion.parse('1.2.10').compareTo(SemanticVersion.parse('1.2.9')) > 0);
  check('a release outranks a prerelease of the same version',
    SemanticVersion.parse('2.0.0').compareTo(SemanticVersion.parse('2.0.0-rc.1')) > 0 &&
    SemanticVersion.parse('2.0.0-rc.1').compareTo(SemanticVersion.parse('2.0.0')) < 0);
  check('and the build key never changes the order', SemanticVersion.parse('1.0.0+a').compareTo(SemanticVersion.parse('1.0.0+b')) === 0);

  const env = surface.field('net.fabricmc.loader.api.metadata.ModEnvironment#CLIENT Lnet/fabricmc/loader/api/metadata/ModEnvironment;');
  check('an enum constant is handed out as the value the API defines',
    env.name === 'CLIENT' && env.toString() === 'CLIENT');

  const viaCall = surface.call('net.fabricmc.loader.api.SemanticVersion#parse (Ljava/lang/String;)Lnet/fabricmc/loader/api/SemanticVersion;', '3.1.0');
  check('SemanticVersion.parse is answered through the surface, not only by the class',
    viaCall.getVersionComponent(1) === 1, viaCall.toString());
}

/* ---------- the measurement ---------- */

const jarPath = path.join(__dirname, '..', 'appleskin-fabric-mc26.2-3.0.10.jar');
if (!fs.existsSync(jarPath)) {
  console.log('SKIP the real jar is not in the checkout: fabric-api members go unmeasured here');
} else {
  const files = jar.read(fs.readFileSync(jarPath));
  const members = new Set();
  for (const [name, buf] of files) {
    if (!name.endsWith('.class') || name.startsWith('META-INF/versions/')) continue;
    const parsed = parse(buf);
    parsed.refs.methods.forEach(ref => { if (/^net\.fabricmc\./.test(ref)) members.add(ref); });
    parsed.refs.fields.forEach(ref => { if (/^net\.fabricmc\./.test(ref)) members.add(ref); });
  }
  const refs = [...members].sort();
  const audit = surface.audit(refs);

  check('AppleSkin names eight members of fabric-api, and all eight are accounted for',
    refs.length === 8 && audit.unknown.length === 0,
    `${refs.length} named, ${audit.served.length} served, ${audit.pending.length} pending, ` +
    `${audit.refused.length} refused, ${audit.unknown.length} unknown`);

  check('the tick event is pending, not served: the object exists, nothing fires it yet',
    audit.pending.length === 1 && /ServerTickEvents#END_LEVEL_TICK/.test(audit.pending[0].ref) &&
    /wrapper that fires this event is not installed/.test(audit.pending[0].why),
    audit.pending.map(p => p.why).join(' | ').slice(0, 100));

  check('every refusal carries a sentence, not just a name',
    audit.refused.every(r => typeof r.why === 'string' && r.why.split(' ').length >= 4),
    audit.refused.map(r => r.why).join(' | ').slice(0, 120));

  check('the networking calls are the ones refused, and they are named',
    audit.refused.length === 3 && audit.refused.every(r => /networking/.test(r.ref)),
    audit.refused.map(r => r.ref.split('#')[1].split(' ')[0]).join(', '));

  const refused = audit.refused[0];
  let threw = null;
  try { surface.call(refused.ref); } catch (e) { threw = e.message; }
  check('calling a refused member throws its sentence instead of returning undefined',
    threw && threw.includes(refused.why), threw);

  global.__refused = refused.ref;
}

const modmenuPath = path.join(__dirname, '..', 'tools', 'eagler-modloader', 'mods', 'modmenu-20.0.3.jar');
if (fs.existsSync(modmenuPath)) {
  const files = jar.read(fs.readFileSync(modmenuPath));
  const own = new Set([...files.keys()].filter(n => n.endsWith('.class')).map(n => n.slice(0, -6).replace(/\//g, '.')));
  const members = new Set();
  for (const [name, buf] of files) {
    if (!name.endsWith('.class')) continue;
    const parsed = parse(buf);
    [parsed.refs.methods, parsed.refs.fields].forEach(refs => refs.forEach(ref => {
      if (/^net\.fabricmc\./.test(ref) && !own.has(ref.split('#')[0])) members.add(ref);
    }));
  }
  const audit = surface.audit([...members].sort());
  check('every member of fabric-api Mod Menu names is accounted for, none unknown',
    members.size === 11 && audit.unknown.length === 0,
    `${members.size} named, ${audit.served.length} served, ${audit.pending.length} pending, ${audit.refused.length} refused`);
}

/* ---------- hooks: pending ones have a name, refused ones have a sentence ---------- */

{
  const audit = surface.audit([
    'net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents#END_CLIENT_TICK Lnet/fabricmc/fabric/api/event/Event;',
    'net.fabricmc.fabric.api.client.screen.v1.ScreenEvents#AFTER_INIT Lnet/fabricmc/fabric/api/event/Event;',
    'net.fabricmc.fabric.api.client.keymapping.v1.KeyMappingHelper#registerKeyMapping (Lnet/minecraft/client/KeyMapping;)Lnet/minecraft/client/KeyMapping;',
    'net.fabricmc.fabric.api.client.screen.v1.Screens#getWidgets (Lnet/minecraft/client/gui/screens/Screen;)Ljava/util/List;'
  ]);
  check('a tick or screen event whose wrapper is missing is pending, not unknown',
    audit.pending.length === 2 && audit.unknown.length === 0,
    audit.pending.map(p => p.ref.split('#')[1].split(' ')[0]).join(', '));
  check('and the pending reason names the wrapper that would fire it',
    audit.pending.every(p => /wrapper that fires this event/.test(p.why)));
  check('a call that hooks the game is refused with a sentence',
    audit.refused.length === 2 && audit.refused.every(r => r.why.split(' ').length >= 4),
    audit.refused.map(r => r.ref.split('#')[1].split(' ')[0]).join(', '));
}

/* ---------- refusals that are not on the list ---------- */

{
  let threw = null;
  try { surface.call('net.fabricmc.fabric.api.transfer.v1.transaction.Transaction#open ()Lnet/fabricmc/fabric/api/transfer/v1/transaction/Transaction;'); }
  catch (e) { threw = e.message; }
  check('a member of the API nobody has heard of is refused too, not stubbed',
    threw && /refused rather than stubbed/.test(threw), threw);
}

/* ---------- the report ---------- */

{
  const lines = fabric.render({ served: ['a#b ()V'], refused: [{ ref: 'c#d ()V', why: 'because it cannot' }], unknown: ['e#f ()V'] });
  const text = lines.join('\n');
  check('the report says how many of each, and names the refused member with its reason',
    /1 served, 0 pending, 1 refused, 1 not known/.test(text) && text.includes('because it cannot') && text.includes('e#f'),
    lines.length + ' lines');
  const withPending = fabric.render({ served: [], pending: [{ ref: 'p#q ()V', why: 'the hook is not installed' }], refused: [], unknown: [] });
  check('and a pending member is named with the hook that is missing',
    withPending.join('\n').includes('pending  p#q') && withPending.join('\n').includes('the hook is not installed'));
}

console.log(failures.length ? `\nFAILURES\n${failures.map(f => '  ' + f).join('\n')}` : `\nALL PASS (${passes} checks)`);
process.exit(failures.length ? 1 : 0);
