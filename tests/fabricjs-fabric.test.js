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
const patches = require('../tools/fabricjs/runtime/patches');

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

/* ---------- the tick, which is the clock AppleSkin's sync runs on ---------- */

{
  const surface = fabric.createSurface();
  const ref = 'net.fabricmc.fabric.api.event.lifecycle.v1.ServerTickEvents#END_LEVEL_TICK Lnet/fabricmc/fabric/api/event/Event;';
  const event = surface.field(ref);
  const seen = [];
  event.register(level => seen.push(level.name));

  check('before anything fires it, a tick event is pending rather than served',
    surface.audit([ref]).pending.length === 1,
    surface.audit([ref]).pending.map(p => p.why).join(''));

  /* the client the table describes: a class with an alias, and the method the table names */
  function level() {}
  level.prototype.b = function () { this.ticks = (this.ticks || 0) + 1; return 'the original ran'; };
  const global = { a3f: level };
  const names = { classes: { 'net/minecraft/server/level/ServerLevel': 'a3f' }, instanceMethods: { 'tick()V': 'b' } };

  const installed = surface.installTicks({ patches, names, global });
  check('the end-level tick is wrapped where the table says the level ticks',
    installed.installed.length === 1 && installed.refused.length === 0,
    JSON.stringify(installed.refused));

  const world = new level();
  world.name = 'overworld';
  const answer = world.b();
  check('the event fires with the level, after the original runs',
    seen.length === 1 && seen[0] === 'overworld' && world.ticks === 1, JSON.stringify(seen));
  check('and what the original answered is still the answer', answer === 'the original ran', answer);

  check('a tick that fires is served, not pending', surface.audit([ref]).served.length === 1);

  installed.installed[0].remove();
  seen.length = 0;
  world.b();
  check('and removing the hook puts the method back, so a page can be rebuilt', seen.length === 0);

  /* names.json keys classes the Java way; a loader that writes them the bytecode way has to be
   * able to ask anyway — accepting only one spelling is how the tick installer found nothing on a
   * real table while its fixture, which was slashed, passed */
  const dotted = fabric.createSurface();
  dotted.tickEvent('END_LEVEL_TICK').register(() => {});
  const dottedInstall = dotted.installTicks({
    patches,
    names: { classes: { 'net.minecraft.server.level.ServerLevel': 'a3f' }, instanceMethods: { 'tick()V': 'b' } },
    global: { a3f: level }
  });
  check('a table that spells the class the Java way installs the same hook',
    dottedInstall.installed.length === 1 && dottedInstall.refused.length === 0,
    JSON.stringify(dottedInstall.refused));

  const nothing = fabric.createSurface();
  nothing.tickEvent('END_LEVEL_TICK').register(() => {});
  const refused = nothing.installTicks({ patches, names: { classes: {}, instanceMethods: {} }, global: {} });
  check('a table without the level class is refused by name, not silently un-fired',
    refused.refused.length === 1 && /ServerLevel/.test(refused.refused[0].why),
    refused.refused[0] && refused.refused[0].why);

  const noMethod = fabric.createSurface();
  noMethod.tickEvent('END_LEVEL_TICK').register(() => {});
  const refused2 = noMethod.installTicks({ patches, names: { classes: { 'net/minecraft/server/level/ServerLevel': 'a3f' }, instanceMethods: {} }, global: { a3f: level } });
  check('and a table with the class but not the tick method is refused by that method',
    refused2.refused.length === 1 && /tick\(\)V/.test(refused2.refused[0].why),
    refused2.refused[0] && refused2.refused[0].why);
}

/* a client-only page must not install a server-side tick it cannot fire */
{
  const remote = fabric.createSurface({ mode: 'remote' });
  remote.tickEvent('END_LEVEL_TICK').register(() => {});
  function level() {}
  level.prototype.b = () => {};
  const out = remote.installTicks({
    patches,
    names: { classes: { 'net/minecraft/server/level/ServerLevel': 'a3f' }, instanceMethods: { 'tick()V': 'b' } },
    global: { a3f: level }
  });
  check('a page that is only a client refuses to install a server tick, even with a table that matches',
    out.installed.length === 0 && out.refused.length === 1 && /client only/.test(out.refused[0].why),
    out.refused[0] && out.refused[0].why);
}

/* ---------- custom particles: a type the mod made, a provider it registered ---------- */

{
  const surface = fabric.createSurface();
  const TYPE_REF = 'net.fabricmc.fabric.api.particle.v1.FabricParticleTypes#simple (Z)Lnet/minecraft/core/particles/SimpleParticleType;';
  const REGISTRY_REF = 'net.fabricmc.fabric.api.client.particle.v1.ParticleProviderRegistry#getInstance ()Lnet/fabricmc/fabric/api/client/particle/v1/ParticleProviderRegistry;';

  const type = surface.call(TYPE_REF, false);
  check('simple() answers with a type, and says it is this runtime\'s own',
    type && type.$fabricjs === 'SimpleParticleType' && /^fabricjs:particle\/\d+$/.test(type.id) &&
    type.overrideLimiter === false, type && String(type));
  check('two types are two objects, and compare by identity the way the game does',
    surface.call(TYPE_REF, false) !== type);

  /* the mod's provider: an emitted object with a createParticle method */
  const drawn = [];
  const provider = { createParticle: (t, level, x, y, z) => { drawn.push([t.id, x, y, z]); return { spawned: true }; } };
  const registry = surface.call(REGISTRY_REF);
  check('the registry is the object the API hands out, and register() takes the type and the provider',
    registry.register(type, provider) === registry && registry.providerFor(type) === provider && registry.size() === 1);

  let twice = null;
  try { registry.register(type, provider); } catch (e) { twice = e.message; }
  check('a second provider for one type is refused by name, because the first would never be beaten',
    /two providers for fabricjs:particle/.test(twice || ''), twice);

  /* the client the table describes: a class with an alias and the engine's createParticle */
  function engine() {}
  engine.prototype.b = function (options) { this.asked = options; return 'the engine made a particle'; };
  const global = { e1: engine };
  const names = { classes: { 'net/minecraft/client/particle/ParticleEngine': 'e1' },
    instanceMethods: { 'createParticle(Lnet/minecraft/core/particles/ParticleOptions;DDDDDD)Lnet/minecraft/client/particle/Particle;': 'b' } };

  /* no provider registered yet: the engine is left alone rather than wrapped for nothing */
  const empty = fabric.createParticles();
  const skipped = empty.install({ global, names, patches });
  check('with nothing registered the engine is not wrapped, and the reason says so',
    skipped.ok === false && /no provider was registered/.test(skipped.why), skipped.why);

  const install = surface.installParticles({ global, names, patches });
  check('with a provider registered the engine call is wrapped where the table says it is',
    install.ok === true && install.alias === 'e1' && install.key === 'b' && install.providers === 1,
    JSON.stringify(install.why || install.key));

  const e = new engine();
  /* the mod's own ParticleOptions class: the type is behind a call, not the argument itself */
  const options = { type: () => type };
  const made = e.b(options, 1, 2, 3, 0, 0, 0);
  check('a particle of a registered type is drawn by the provider the mod registered',
    made && made.spawned === true && drawn.length === 1 && drawn[0].join(',') === 'fabricjs:particle/1,1,2,3',
    JSON.stringify(drawn));

  /* a type nobody registered goes to the engine, untouched */
  const other = surface.call(TYPE_REF, true);
  const answered = e.b({ type: () => other }, 0, 0, 0, 0, 0, 0);
  check('a type with no provider falls through to the engine\'s own behaviour',
    answered === 'the engine made a particle', answered);

  /* a provider that throws: the client keeps its particles, and the failure is named */
  const brokenBy = fabric.createSurface();
  const brokenType = brokenBy.call(TYPE_REF, false);
  brokenBy.call(REGISTRY_REF).register(brokenType, { createParticle() { throw new Error('no level to spawn into'); } });
  function engine2() {}
  engine2.prototype.b = () => 'the engine made a particle';
  const broken = brokenBy.installParticles({ global: { e1: engine2 }, names, patches });
  const failure = new engine2().b({ type: () => brokenType });
  check('a provider that throws does not take the client\'s particles with it',
    broken.ok === true && failure === 'the engine made a particle', failure);
  check('and what it threw is recorded, not swallowed',
    brokenBy.particles.failures().length === 1 && /no level to spawn into/.test(brokenBy.particles.failures()[0].why),
    JSON.stringify(brokenBy.particles.failures()));

  check('a table without the engine is refused by name, not guessed at',
    /ParticleEngine/.test(fabric.createSurface().particles.install({ global: {}, names: { classes: {}, instanceMethods: {} }, patches }).why || ''));
}

/* ---------- the mod's own resources, and its client commands: both pending, both answered ---------- */

{
  const surface = fabric.createSurface();
  const RESOURCE_REF = 'net.fabricmc.fabric.api.resource.ResourceManagerHelper#get (Lnet/minecraft/server/packs/PackType;)Lnet/fabricmc/fabric/api/resource/ResourceManagerHelper;';
  const COMMAND_REF = 'net.fabricmc.fabric.api.client.command.v2.ClientCommandRegistrationCallback#EVENT Lnet/fabricmc/fabric/api/event/Event;';

  const helper = surface.call(RESOURCE_REF, 'CLIENT_RESOURCES');
  const listener = { getFabricId: () => 'particlerain:particles' };
  check('the resource helper is an object a listener can be registered on',
    helper && helper.registerReloadListener(listener) === listener && surface.resources.count() === 1);
  check('registering the same listener twice does not add it twice',
    helper.registerReloadListenerIfAbsent(listener) && surface.resources.count() === 1);

  const commands = surface.field(COMMAND_REF);
  const seen = [];
  commands.register(() => seen.push('a command'));
  check('the client command event is an event a listener can be registered on',
    commands.listeners().length === 1 && seen.length === 0);

  const audit = surface.audit([RESOURCE_REF, COMMAND_REF]);
  check('both are pending, and each says what is missing rather than being called served',
    audit.pending.length === 2 && audit.served.length === 0 &&
    audit.pending.some(p => /not loaded/.test(p.why)) && audit.pending.some(p => /dispatcher/.test(p.why)),
    audit.pending.map(p => p.why.slice(0, 40)).join(' | '));
}

/* ---------- and the mod's own code can reach all of it ----------
 * A member being in the surface is not the same as a mod being able to call it. None of
 * fabric-api was compiled into the client, so a site naming it has no class to look up; before
 * this wiring, every Fabric mod was unbound at load whatever the runtime could answer. These
 * four checks are that seam: a class whose bytecode calls fabric-api, bound and run. */
{
  const { Assembler, classFile, ACCESS } = require('../tools/fabricjs/loader/assemble');
  const emit = require('../tools/fabricjs/loader/emit');
  const bindModule = require('../tools/fabricjs/runtime/bind');
  const EMPTY = { classes: {}, instanceMethods: {}, staticMethods: {}, instanceFields: {}, staticFields: {} };

  function callsFabric() {
    const body = new Assembler({ maxLocals: 1, maxStack: 2 });
    body.iconst(0);
    body.op('invokestatic', {
      owner: 'net/fabricmc/fabric/api/particle/v1/FabricParticleTypes',
      name: 'simple', desc: '(Z)Lnet/minecraft/core/particles/SimpleParticleType;'
    });
    body.op('areturn');
    const field = new Assembler({ maxLocals: 1, maxStack: 1 });
    field.op('getstatic', {
      owner: 'net/fabricmc/fabric/api/client/command/v2/ClientCommandRegistrationCallback',
      name: 'EVENT', desc: 'Lnet/fabricmc/fabric/api/event/Event;'
    });
    field.op('areturn');
    return classFile({
      name: 'demo/Calls',
      methods: [
        { name: 'make', desc: '()Ljava/lang/Object;', code: body, access: ACCESS.PUBLIC | ACCESS.STATIC },
        { name: 'event', desc: '()Ljava/lang/Object;', code: field, access: ACCESS.PUBLIC | ACCESS.STATIC }
      ]
    });
  }

  const jarFiles = new Map([['demo/Calls.class', Buffer.from(callsFabric())]]);
  const emitted = emit.emitJar(jarFiles);
  const surface = fabric.createSurface();

  const without = bindModule.bind(emitted, { names: EMPTY, client: {}, strict: false });
  check('without a surface, a call into fabric-api has no class to bind to and says so',
    without.unbound.length === 2 && /fabric/.test(without.unbound[0].reason),
    without.unbound.map(u => u.reason).join(' | '));

  const bound = bindModule.bind(emitted, { names: EMPTY, client: {}, strict: false, fabric: surface });
  check('with one, the same two sites bind', bound.unbound.length === 0,
    JSON.stringify(bound.unbound.map(u => u.reason)));

  const cls = emitted.classes.find(c => String(c.name).includes('demo/Calls'));
  const code = name => {
    const method = cls.methods.find(m => m.name === name);
    return new Function('$c', `return (${method.code});`)(bound.$c);
  };
  const type = code('make')();
  check('and the mod gets the type the runtime made, not undefined',
    type && type.$fabricjs === 'SimpleParticleType', type && String(type));

  const pendingEvent = code('event')();
  check('a pending member binds too, and is the object the mod registers on',
    pendingEvent && typeof pendingEvent.register === 'function', typeof pendingEvent);
  check('the binding says what was parked, so a report can repeat it',
    surface.audit(['net.fabricmc.fabric.api.client.command.v2.ClientCommandRegistrationCallback#EVENT']).pending.length === 1);

  /* a member nobody has heard of is refused at load, with the runtime's sentence, not at the call */
  const unknown = new Assembler({ maxLocals: 1, maxStack: 1 });
  unknown.op('invokestatic', {
    owner: 'net/fabricmc/fabric/api/transfer/v1/transaction/Transaction', name: 'open',
    desc: '()Lnet/fabricmc/fabric/api/transfer/v1/transaction/Transaction;'
  });
  unknown.op('areturn');
  const unknownJar = new Map([['demo/Unknown.class', Buffer.from(classFile({
    name: 'demo/Unknown',
    methods: [{ name: 'go', desc: '()Ljava/lang/Object;', code: unknown, access: ACCESS.PUBLIC | ACCESS.STATIC }]
  }))]]);
  const refusedBind = bindModule.bind(emit.emitJar(unknownJar), { names: EMPTY, client: {}, strict: false, fabric: surface });
  check('a fabric-api member the runtime does not answer fails to bind, with the reason',
    refusedBind.unbound.length === 1 && /refused rather than stubbed/.test(refusedBind.unbound[0].reason),
    refusedBind.unbound[0] && refusedBind.unbound[0].reason.slice(0, 90));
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

  check('nothing AppleSkin calls is refused any more',
    audit.refused.length === 0,
    audit.refused.map(r => r.ref.split('#')[1].split(' ')[0]).join(', ') || 'none');

  check('its three networking calls are served, not refused',
    audit.served.filter(r => /networking/.test(r)).length === 3,
    audit.served.filter(r => /networking/.test(r)).map(r => r.split('#')[1].split(' ')[0]).join(', '));
}

/* ---------- the payload channel, which is a loopback in singleplayer ---------- */

const SEND = 'net.fabricmc.fabric.api.networking.v1.ServerPlayNetworking#send (Lnet/minecraft/server/level/ServerPlayer;Lnet/minecraft/network/protocol/common/custom/CustomPacketPayload;)V';
const RECEIVE = 'net.fabricmc.fabric.api.client.networking.v1.ClientPlayNetworking#registerGlobalReceiver (Lnet/minecraft/network/protocol/common/custom/CustomPacketPayload$Type;Lnet/fabricmc/fabric/api/client/networking/v1/ClientPlayNetworking$PlayPayloadHandler;)Z';

{
  const client = { player: { name: 'the local player' } };
  const s2 = fabric.createSurface({ client });
  const type = { id: () => 'appleskin:saturation' };

  /* the mod declares the type first, as it does in its own initialiser */
  s2.call('net.fabricmc.fabric.api.networking.v1.PayloadTypeRegistry#clientboundPlay ()Lnet/fabricmc/fabric/api/networking/v1/PayloadTypeRegistry;')
    .register(type, { codec: true });

  const got = [];
  const registered = s2.call(RECEIVE, type, (payload, context) => got.push([payload.value, context.player().name]));
  const sent = { type: () => type, value: 7 };
  const delivered = s2.call(SEND, { name: 'the server player' }, sent);

  check('a receiver registered by the client is called when the server sends that payload',
    registered === true && delivered === true && got.length === 1 && got[0][0] === 7, JSON.stringify(got));
  check('and the context the handler is given answers with the client player',
    got.length === 1 && got[0][1] === 'the local player', got[0] && got[0][1]);

  /* a packet would be a copy: a mod must not be able to watch its own object change after sending */
  sent.value = 99;
  check('what the receiver holds is a copy, so mutating the payload afterwards changes nothing',
    got[0][0] === 7, got[0][0]);

  check('the channel remembers what it delivered', s2.channel.delivered() === 1 && s2.channel.mode() === 'singleplayer',
    JSON.stringify(s2.channel.counters()));

  let unregistered = null;
  try { s2.call(SEND, { name: 'srv' }, { type: () => ({ id: () => 'appleskin:exhaustion' }) }); }
  catch (e) { unregistered = e.message; }
  check('a type that was never registered is refused, the way a server refuses it',
    unregistered && unregistered.includes('appleskin:exhaustion') && /not registered/.test(unregistered), unregistered);

  /* registered but nobody listening is a dropped packet, not an error */
  const other = { id: () => 'appleskin:exhaustion' };
  s2.call('net.fabricmc.fabric.api.networking.v1.PayloadTypeRegistry#clientboundPlay ()Lnet/fabricmc/fabric/api/networking/v1/PayloadTypeRegistry;')
    .register(other, { codec: true });
  const droppedResult = s2.call(SEND, { name: 'srv' }, { type: () => other });
  check('a payload nobody receives is dropped, and counted, instead of breaking the send',
    droppedResult === false && s2.channel.dropped() === 1, JSON.stringify(s2.channel.counters()));

  let twice = null;
  try { s2.call(RECEIVE, type, () => {}); } catch (e) { twice = e.message; }
  check('a second receiver for the same type is refused, because it would never be called',
    twice && twice.includes('appleskin:saturation'), twice);
}

/* a page that is only a client: the server half is somewhere else, so its sends are refused */
{
  const remote = fabric.createSurface({ client: { player: { name: 'me' } }, mode: 'remote' });
  remote.call('net.fabricmc.fabric.api.networking.v1.PayloadTypeRegistry#clientboundPlay ()Lnet/fabricmc/fabric/api/networking/v1/PayloadTypeRegistry;')
    .register({ id: () => 'appleskin:saturation' }, { codec: true });
  remote.call('net.fabricmc.fabric.api.client.networking.v1.ClientPlayNetworking#registerGlobalReceiver (Lnet/minecraft/network/protocol/common/custom/CustomPacketPayload$Type;Lnet/fabricmc/fabric/api/client/networking/v1/ClientPlayNetworking$PlayPayloadHandler;)Z',
    { id: () => 'appleskin:saturation' }, () => {});
  let threw = null;
  try {
    remote.channel.send({}, { type: () => ({ id: () => 'appleskin:saturation' }) });
  } catch (e) { threw = e.message; }
  check('in a connection to a server elsewhere, a server-side send is refused with a reason',
    threw && /not in this page/.test(threw), threw);

  const got = [];
  remote.call('net.fabricmc.fabric.api.client.networking.v1.ClientPlayNetworking#registerGlobalReceiver (Lnet/minecraft/network/protocol/common/custom/CustomPacketPayload$Type;Lnet/fabricmc/fabric/api/client/networking/v1/ClientPlayNetworking$PlayPayloadHandler;)Z',
    { id: () => 'appleskin:exhaustion' }, payload => got.push(payload.value));
  remote.channel.receive({ type: () => ({ id: () => 'appleskin:exhaustion' }), value: 3 });
  check('and a payload arriving over that connection reaches its receiver',
    got.length === 1 && got[0] === 3, JSON.stringify(got));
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

/* ---------- Particle Rain: a client-side mod measured, not guessed at ---------- */

const particleRainPath = path.join(__dirname, '..', 'particlerain-4.0.4+26.2-fabric.jar');
if (fs.existsSync(particleRainPath)) {
  const files = jar.read(fs.readFileSync(particleRainPath));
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
  check('Particle Rain names seven members of fabric-api, and every one is accounted for',
    members.size === 7 && audit.unknown.length + audit.served.length + audit.pending.length === 7,
    `${members.size} named, ${audit.served.length} served, ${audit.pending.length} pending, ${audit.unknown.length} unknown`);
  /* what used to be four unknowns: the particle pair is answered, and the resource helper and the
   * client command event are pending with the piece that is missing named */
  check('the particle pair is answered, and the other two are pending with their missing piece named',
    audit.served.filter(r => /Particle/.test(r)).length === 2 && audit.pending.length === 3 &&
    /not loaded/.test(audit.pending.find(p => /ResourceManagerHelper/.test(p.ref)).why) &&
    /dispatcher/.test(audit.pending.find(p => /ClientCommandRegistration/.test(p.ref)).why),
    audit.pending.map(p => p.ref.split('#')[1].split(' ')[0]).join(', '));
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
