/* The Fabric API a mod calls, answered one member at a time.
 *
 * A mod jar is bytecode naming classes. The client is already compiled JavaScript, so a class
 * that is not in it cannot be added later: fabric-api is Java, and none of its bytecode runs in
 * this client. That sounds like "no Fabric mod works", and it is not, because a mod needs far
 * less of the API than the API contains. Measured: AppleSkin 3.0.10+mc26.2 names **eight**
 * members of fabric-api in its entire bytecode — an event bus, a loader handle, and four
 * networking calls. Eight is a list a runtime can answer for.
 *
 * So each member is exactly one of three things:
 *
 *   served   the runtime does what the API would have done (an event bus is an event bus)
 *   pending  the object exists and can be registered on, but nothing fires it yet — the hook
 *            that would is named, so a listener that never runs is a known state, not a mystery
 *   refused  named, with the reason, before the mod's first call rather than at it
 *
 * A stand-in that returns undefined would make the mod look loaded and behave wrong, which is
 * the failure mode this whole tree exists to prevent: `call()` throws for a member that was not
 * provided, and the refusal sentence is the error. A pending member is the quieter version of
 * the same danger, which is why it is stated rather than counted as served: a mod that registers
 * on an event nobody fires has not been honoured, it has been parked.
 */

/* Fabric's ArrayBackedEvent invokes listeners in reverse registration order and returns whatever
 * the last one returns — that is the part a mod can observe, so it is the part that is honoured. */
function createEvent() {
  const listeners = [];
  return {
    register(listener) {
      if (typeof listener === 'function') { listeners.push(listener); return; }
      /* a translated Java listener is an object whose interface method is `invoke`; Fabric's own
       * listeners are that shape too, so both are accepted and neither is guessed at */
      if (listener && typeof listener.invoke === 'function') {
        listeners.push((...args) => listener.invoke(...args));
        return;
      }
      throw new Error('fabricjs: an event listener has to be a function or an object with invoke()');
    },
    invoker() {
      return (...args) => {
        let result;
        for (let i = listeners.length - 1; i >= 0; i--) result = listeners[i](...args);
        return result;
      };
    },
    listeners: () => listeners.slice()
  };
}

/* Every member of fabric-api this runtime can answer for, in the spelling the bytecode uses. */
const { SemanticVersion } = require('./semver');

const SERVED = new Map([
  ['net.fabricmc.loader.api.SemanticVersion#parse (Ljava/lang/String;)Lnet/fabricmc/loader/api/SemanticVersion;', 'version'],
  ['net.fabricmc.fabric.api.event.Event#invoker ()Ljava/lang/Object;', 'event'],
  ['net.fabricmc.fabric.api.event.Event#register (Ljava/lang/Object;)V', 'event'],
  ['net.fabricmc.fabric.api.event.EventFactory#createArrayBacked (Ljava/lang/Class;Ljava/util/function/Function;)Lnet/fabricmc/fabric/api/event/Event;', 'factory'],
  ['net.fabricmc.loader.api.FabricLoader#getInstance ()Lnet/fabricmc/loader/api/FabricLoader;', 'loader']
]);

/* An event object a mod can register on, whose firing depends on a hook in the compiled client
 * that has not been installed yet. The object is handed out exactly as the API would hand it
 * out — registering must be possible before the hook lands — and the member is reported as
 * pending, with the hook said out loud, so a listener that never runs is visible in the table
 * and not only in a mod's behaviour. */
const SERVED_FIELDS = new Map([
  ['net.fabricmc.fabric.api.event.lifecycle.v1.ServerTickEvents#END_LEVEL_TICK', 'END_LEVEL_TICK'],
  ['net.fabricmc.fabric.api.event.lifecycle.v1.ServerTickEvents#END_WORLD_TICK', 'END_WORLD_TICK'],
  ['net.fabricmc.fabric.api.event.lifecycle.v1.ServerTickEvents#START_LEVEL_TICK', 'START_LEVEL_TICK'],
  ['net.fabricmc.fabric.api.event.lifecycle.v1.ServerTickEvents#START_WORLD_TICK', 'START_WORLD_TICK']
]);

/* Which method in the compiled client is the moment each tick event names. A level tick is
 * `ServerLevel.tick()`, and the world tick is the server's own tick; the entry is a target the
 * names table has to resolve before anything can be wrapped. */
const TICK_TARGETS = new Map([
  ['END_LEVEL_TICK', { cls: 'net/minecraft/server/level/ServerLevel', method: 'tick()V', before: false }],
  ['START_LEVEL_TICK', { cls: 'net/minecraft/server/level/ServerLevel', method: 'tick()V', before: true }],
  ['END_WORLD_TICK', { cls: 'net/minecraft/server/MinecraftServer', method: 'tickServer()V', before: false }],
  ['START_WORLD_TICK', { cls: 'net/minecraft/server/MinecraftServer', method: 'tickServer()V', before: true }]
]);

/* Custom particles, and the two members that make one.
 *
 *   SimpleParticleType type = FabricParticleTypes.simple(false);
 *   ParticleProviderRegistry.getInstance().register(type, provider);
 *
 * `simple()` has to answer with something a `ParticleOptions` can hold, and the type has to be
 * recognised when the client asks what to spawn. On a compiled client there is no registry to
 * insert into — `ParticleTypes` is a static table that was built at compile time — so the type
 * this makes is *ours*, marked `$fabricjs`, and it is recognised on the way back in: the engine's
 * `createParticle` is wrapped, and an options object holding one of our types is answered by the
 * provider the mod registered. That is a real answer to the call, and it is not the same as the
 * type being in the game's registry — which is said in the audit's note, not hidden here.
 *
 * A provider that throws is caught and logged, and the call falls through to the engine's own
 * behaviour: a broken mod does not take the client's particles with it, and the failure is named
 * in `failures()` rather than swallowed. */
const PARTICLE_ENGINE = 'net.minecraft.client.particle.ParticleEngine';
const PARTICLE_OPTIONS = 'Lnet/minecraft/core/particles/ParticleOptions;';

const FABRIC_PARTICLE_SIMPLE =
  'net.fabricmc.fabric.api.particle.v1.FabricParticleTypes#simple (Z)Lnet/minecraft/core/particles/SimpleParticleType;';
const FABRIC_PARTICLE_REGISTRY =
  'net.fabricmc.fabric.api.client.particle.v1.ParticleProviderRegistry#getInstance ()Lnet/fabricmc/fabric/api/client/particle/v1/ParticleProviderRegistry;';

/* The mod's own resources. `get(PackType)` is answered with a helper a listener can be registered
 * on — registering has to work, because the mod does it at initialisation — but nothing calls the
 * listener: the compiled client reads its own packs, and serving a jar's files into that pipeline
 * is not wired. So the member is pending, and the sentence says what is missing. */
const RESOURCE_HELPER_GET =
  'net.fabricmc.fabric.api.resource.ResourceManagerHelper#get (Lnet/minecraft/server/packs/PackType;)Lnet/fabricmc/fabric/api/resource/ResourceManagerHelper;';

/* Calls this runtime answers with a real object (not a stub), each of which has a note, because
 * "answered" and "the same as the API" are not the same sentence. */
const ANSWERED_CALLS = new Set([FABRIC_PARTICLE_SIMPLE, FABRIC_PARTICLE_REGISTRY]);

const CAVEATS = new Map([
  [FABRIC_PARTICLE_SIMPLE,
    'the type is made by this runtime, not inserted into the client\'s particle registry — a provider ' +
    'reaches it because the engine\'s createParticle is wrapped, and `simple()` says so on the object'],
  [FABRIC_PARTICLE_REGISTRY,
    'a provider is registered here and called from the wrapped engine call; a type that never goes ' +
    'through createParticle is not seen']
]);

const PENDING_CALLS = new Map([
  [RESOURCE_HELPER_GET,
    'the helper exists and a listener can be registered on it, but the client reads its own packs: ' +
    'nothing calls the listener, so a mod\'s own resource files are not loaded']
]);

/* A field reference carries the field's type after the name (`Owner#NAME Ltype;`), and a mod
 * may name any of the four tick events by its own descriptor: the lookup is by `Owner#NAME`. */
const fieldKey = ref => String(ref).split(' ')[0];

/* The members a browser client cannot serve yet, each with the sentence a mod's author would
 * need. These are refusals of capability, not of effort: a custom payload needs a channel the
 * compiled client opens, and nothing here can open one. */
/* The custom-payload channel, served as a loopback.
 *
 * In singleplayer the server and the client are the same page: `ServerPlayNetworking.send(player,
 * payload)` and `ClientPlayNetworking.registerGlobalReceiver(type, handler)` are two ends of a
 * call inside one JavaScript runtime, and the payload never has to become bytes. So the three
 * members AppleSkin uses are answered by handing the object straight to the receiver.
 *
 * What that means precisely: a payload is delivered to a receiver registered in this client, on
 * the same tick, without serialising it. A remote server would need the codec and a socket; this
 * client has neither, and the sentence says so rather than pretending the call was a packet. */
const SERVED_CHANNEL = new Map([
  ['net.fabricmc.fabric.api.client.networking.v1.ClientPlayNetworking#registerGlobalReceiver (Lnet/minecraft/network/protocol/common/custom/CustomPacketPayload$Type;Lnet/fabricmc/fabric/api/client/networking/v1/ClientPlayNetworking$PlayPayloadHandler;)Z',
    'receiver'],
  ['net.fabricmc.fabric.api.networking.v1.ServerPlayNetworking#send (Lnet/minecraft/server/level/ServerPlayer;Lnet/minecraft/network/protocol/common/custom/CustomPacketPayload;)V',
    'send'],
  ['net.fabricmc.fabric.api.networking.v1.PayloadTypeRegistry#clientboundPlay ()Lnet/fabricmc/fabric/api/networking/v1/PayloadTypeRegistry;',
    'types'],
  ['net.fabricmc.fabric.api.networking.v1.PayloadTypeRegistry#serverboundPlay ()Lnet/fabricmc/fabric/api/networking/v1/PayloadTypeRegistry;',
    'types']
]);

const REFUSED = new Map([]);

/* Enum constants a mod reads with GETSTATIC. Each is a value the API defines, not a behaviour:
 * `ModEnvironment.CLIENT` is the string 'client' with a type around it, and a mod comparing
 * against it is asking a question this client can answer exactly. */
const SERVED_ENUMS = new Map([
  ['net.fabricmc.loader.api.metadata.ModEnvironment#CLIENT', 'CLIENT'],
  ['net.fabricmc.loader.api.metadata.ModEnvironment#SERVER', 'SERVER'],
  ['net.fabricmc.loader.api.metadata.ModEnvironment#UNIVERSAL', 'UNIVERSAL'],
  ['net.fabricmc.loader.api.metadata.ModOrigin$Kind#PATH', 'PATH'],
  ['net.fabricmc.loader.api.metadata.ModOrigin$Kind#NESTED', 'NESTED'],
  ['net.fabricmc.loader.api.metadata.CustomValue$CvType#OBJECT', 'OBJECT'],
  ['net.fabricmc.loader.api.metadata.CustomValue$CvType#STRING', 'STRING'],
  ['net.fabricmc.loader.api.metadata.CustomValue$CvType#NUMBER', 'NUMBER'],
  ['net.fabricmc.loader.api.metadata.CustomValue$CvType#BOOLEAN', 'BOOLEAN'],
  ['net.fabricmc.loader.api.metadata.CustomValue$CvType#ARRAY', 'ARRAY']
]);

/* Members whose object exists but is not fired yet: the reason is the hook that is missing. */
const PENDING_FIELDS = new Map([
  ['net.fabricmc.fabric.api.event.lifecycle.v1.ServerTickEvents#END_LEVEL_TICK',
    'the server tick runs in the compiled client, but the wrapper that fires this event is not installed'],
  ['net.fabricmc.fabric.api.event.lifecycle.v1.ServerTickEvents#END_WORLD_TICK',
    'the server tick runs in the compiled client, but the wrapper that fires this event is not installed'],
  ['net.fabricmc.fabric.api.event.lifecycle.v1.ServerTickEvents#START_LEVEL_TICK',
    'the server tick runs in the compiled client, but the wrapper that fires this event is not installed'],
  ['net.fabricmc.fabric.api.event.lifecycle.v1.ServerTickEvents#START_WORLD_TICK',
    'the server tick runs in the compiled client, but the wrapper that fires this event is not installed']
]);

/* Screen and client-tick events: the same shape as the server tick. The game has these
 * moments, and the wrapper that would fire them from the compiled client is not installed, so
 * the object is handed out (a mod must be able to register where Fabric would let it) and the
 * member is pending with the missing wrapper named. */
const PENDING_HOOKS = new Map([
  ['net.fabricmc.fabric.api.client.command.v2.ClientCommandRegistrationCallback#EVENT',
    'the client builds its command tree in the compiled client and dispatches from it, and nothing ' +
    'in this runtime reaches that dispatcher, so a listener registered here is never called'],
  ['net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents#END_CLIENT_TICK',
    'the client tick exists in the compiled client, but the wrapper that fires this event is not installed'],
  ['net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents#START_CLIENT_TICK',
    'the client tick exists in the compiled client, but the wrapper that fires this event is not installed']
]);

['AFTER_INIT', 'BEFORE_INIT', 'BEFORE_TICK', 'AFTER_TICK', 'BEFORE_RENDER', 'AFTER_RENDER',
  'ALLOW_MOUSE_CLICK', 'ALLOW_MOUSE_SCROLL', 'ALLOW_KEY_PRESS', 'ALLOW_KEY_RELEASE']
  .forEach(name => PENDING_HOOKS.set(`net.fabricmc.fabric.api.client.screen.v1.ScreenEvents#${name}`,
    'screens exist in the compiled client, but the wrapper that fires this event from them is not installed'));

/* Calls that are a screen or key-mapping hook rather than a value: refused by name, because a
 * key binding a mod registers has to end up in the game key list and this runtime cannot put it
 * there yet. Named so that the gap is a row in the table, not a surprise at runtime. */
const REFUSED_HOOKS = new Map([
  ['net.fabricmc.fabric.api.client.keymapping.v1.KeyMappingHelper#registerKeyMapping (Lnet/minecraft/client/KeyMapping;)Lnet/minecraft/client/KeyMapping;',
    'registering a key binding needs an entry in the game key list, which the compiled client does not expose'],
  ['net.fabricmc.fabric.api.client.screen.v1.Screens#getWidgets (Lnet/minecraft/client/gui/screens/Screen;)Ljava/util/List;',
    'the widget list of a screen is rebuilt by the compiled client each frame and is not exposed at runtime']
]);

/* A payload's type is reached the way the API reaches it: `payload.type()` for a payload,
 * `.id()` for a type. Both are also accepted as plain fields, because an emitted class may hold
 * the value rather than answer a call. */
function typeIdOf(value) {
  if (typeof value === 'string') return value;
  if (!value) return null;
  const answered = typeof value.id === 'function' ? value.id()
    : typeof value.getId === 'function' ? value.getId()
      : value.id || null;
  if (answered && answered !== value) return typeIdOf(answered);
  if (value.identifier) return String(value.identifier);
  return null;
}

function payloadTypeOf(payload) {
  if (!payload) return null;
  if (typeof payload.type === 'function') return payload.type();
  if (typeof payload.getType === 'function') return payload.getType();
  return payload.type || payload.getType || null;
}

function createChannel(options = {}) {
  const client = options.client || {};
  const log = options.log || (() => {});
  /* 'singleplayer' is the integrated server: the same page, the same objects. 'remote' is a
   * connection to a server that is somewhere else, and then this page is only ever the client. */
  const mode = options.mode || 'singleplayer';
  const types = new Map();
  const receivers = new Map();
  const counters = { delivered: 0, dropped: 0, unsent: 0 };

  const types_ = {
    register(type, codec) {
      const id = typeIdOf(type);
      if (!id) throw new Error('fabricjs: a payload type has to say what its identifier is');
      types.set(id, codec || null);
      return types_;
    },
    registerClientbound: (...args) => types_.register(...args),
    registerServerbound: (...args) => types_.register(...args)
  };

  /* an arriving payload is copied before it is handed over. A packet would be, so a mod cannot
   * tell a loopback from a network by watching its own object change under it afterwards. */
  function snapshot(payload) {
    if (!payload || typeof payload !== 'object') return payload;
    const type = payloadTypeOf(payload) || (payload.type ? payload.type() : null);
    const copy = Object.create(Object.getPrototypeOf(payload));
    Object.assign(copy, payload);
    if (type) {
      try { copy.type = () => type; } catch (e) { /* a frozen payload keeps its own */ }
    }
    return copy;
  }

  const channel = {
    mode: () => mode,
    /** what the client half of the API is: a receiver per type, delivered in this page */
    registerGlobalReceiver(type, handler) {
      const id = typeIdOf(type);
      if (!id) throw new Error('fabricjs: a global receiver needs a payload type with an identifier');
      if (receivers.has(id)) {
        throw new Error(`fabricjs: two client receivers for ${id} — the second would never be called`);
      }
      receivers.set(id, handler);
      log({ event: 'receiver', id });
      return true;
    },

    /** what a server-side send is here: hand the payload to the receiver, on this tick */
    send(_player, payload) {
      const id = typeIdOf(payloadTypeOf(payload));
      if (!id) throw new Error('fabricjs: a payload has to say what type it is before it can be sent');
      /* Fabric refuses an unregistered type on the way out, and so does this: a payload nothing
       * has declared cannot be put in a packet either */
      if (!types.has(id)) {
        throw new Error(`fabricjs: ${id} is not registered with PayloadTypeRegistry, ` +
          'so the send is refused the way the server would refuse it');
      }
      if (mode === 'remote') {
        /* the server is not in this page: its sends are its own business, over its own socket */
        counters.unsent++;
        throw new Error(`fabricjs: ${id} was sent from a server that is not in this page — ` +
          'this runtime has no connection to carry it, and no codec to encode it with');
      }
      const handler = receivers.get(id);
      if (!handler) {
        /* a packet to a client with no receiver is dropped by the network, not an error */
        counters.dropped++;
        log({ event: 'dropped', id });
        return false;
      }
      counters.delivered++;
      const context = {
        player: () => client.player || null,
        client: () => client.player || null,
        responseSender: () => channel
      };
      handler(snapshot(payload), context);
      return true;
    },

    /** a payload arriving from somewhere else — the client half of a connection */
    receive(payload) {
      const id = typeIdOf(payloadTypeOf(payload));
      const handler = id ? receivers.get(id) : undefined;
      if (!handler) {
        counters.dropped++;
        log({ event: 'dropped', id });
        return false;
      }
      counters.delivered++;
      handler(snapshot(payload), {
        player: () => client.player || null,
        client: () => client.player || null,
        responseSender: () => channel
      });
      return true;
    },

    payloadTypes: () => [...types.keys()],
    receivers: () => [...receivers.keys()],
    delivered: () => counters.delivered,
    dropped: () => counters.dropped,
    counters: () => ({ ...counters })
  };

  return { channel, types: types_ };
}

/* The particle half: a type the mod made, a provider it registered, and the engine call that asks.
 *
 * The type is an object, not a registry entry, so the identifier is ours (`fabricjs:particle/1`)
 * and says so. It answers `toString`, keeps its `overrideLimiter`, and compares by identity —
 * which is how the game compares types too, so a mod's own `==` checks keep working.
 */
function createParticles(options = {}) {
  const log = options.log || (() => {});
  const providers = new Map();
  const failures = [];
  let counter = 0;

  function simple(overrideLimiter) {
    counter++;
    const id = `fabricjs:particle/${counter}`;
    return {
      /* the marker that says this type came from here and not from the game's registry */
      $fabricjs: 'SimpleParticleType',
      id,
      overrideLimiter: Boolean(overrideLimiter),
      toString: () => id
    };
  }

  const registry = {
    /** `registry.register(type, provider)` — the provider is the object the mod emitted */
    register(type, provider) {
      if (!type) throw new Error('fabricjs: ParticleProviderRegistry.register needs a type');
      if (!provider) throw new Error(`fabricjs: ParticleProviderRegistry.register(${type.id || type}) needs a provider`);
      if (providers.has(type)) {
        throw new Error(`fabricjs: two providers for ${type.id || type} — the second would never be called`);
      }
      providers.set(type, provider);
      log({ event: 'particle-provider', type: type.id || String(type), known: providers.size });
      return registry;
    },
    providerFor: type => providers.get(type) || null,
    size: () => providers.size,
    types: () => [...providers.keys()],
    failures: () => failures.slice()
  };

  /* The type inside whatever the engine was handed: our type, or a ParticleOptions holding it.
   * A mod writes its own ParticleOptions class, so the engine sees that class and never the type
   * directly — the lookup has to go through `.type()` / `.getType()`, and only twice, because
   * beyond that it is a cycle or a guess. */
  function typeOf(value, depth = 0) {
    if (!value || typeof value !== 'object' || depth > 2) return null;
    if (providers.has(value)) return value;
    let inner = null;
    try {
      if (typeof value.type === 'function') inner = value.type();
      else if (typeof value.getType === 'function') inner = value.getType();
      else inner = value.type || value.getType || null;
    } catch (e) { return null; }
    return inner && inner !== value ? typeOf(inner, depth + 1) : null;
  }

  /**
   * Wrap the engine's `createParticle` so a registered type is answered by its provider.
   *
   * The method is found through the name table by name and by its first parameter — the client
   * has no `ParticleEngine.createParticle` spelled that way, it has an alias — and a table that
   * has none, or more than one, is refused by name rather than guessed at.
   */
  function install({ global, names, patches }) {
    if (!names || !global) throw new Error('fabricjs: installing particle providers needs the name table and the client');
    const alias = classAlias(names, PARTICLE_ENGINE);
    if (!alias) {
      return { ok: false, why: `the name table has no ${PARTICLE_ENGINE.replace(/\//g, '.')}` };
    }
    const table = (names && names.instanceMethods) || {};
    const matching = Object.keys(table).filter(k => k.startsWith('createParticle(') && k.includes(PARTICLE_OPTIONS));
    if (!matching.length) {
      return { ok: false, why: `${PARTICLE_ENGINE.replace(/\//g, '.')} has no createParticle(ParticleOptions…) in the name table` };
    }
    if (matching.length > 1) {
      return { ok: false, why: `${PARTICLE_ENGINE.replace(/\//g, '.')} has ${matching.length} createParticle overloads that fit and this runtime does not know which` };
    }
    const key = table[matching[0]];
    /* no providers were registered: wrapping the engine would cost every particle a call and
     * answer nothing, so the hook is not installed and the reason is said */
    if (!providers.size) {
      return { ok: false, why: 'no provider was registered, so the engine was left alone' };
    }
    const hook = patches.install({
      global,
      target: { kind: 'virtual', alias, key },
      wrapperFor: original => function (...args) {
        const type = typeOf(args[0]);
        if (!type) return original.apply(this, args);
        const provider = providers.get(type);
        const create = provider && (typeof provider.createParticle === 'function' ? provider.createParticle
          : typeof provider.create === 'function' ? provider.create : null);
        if (!create) {
          failures.push({ type: type.id, why: 'the provider has no createParticle method to call' });
          log({ event: 'particle-provider-missing', type: type.id });
          return original.apply(this, args);
        }
        try {
          /* Fabric's contract: the type, the level, then the position and velocity. The engine's
           * call carries no level of its own here, so what is passed is the engine's — a provider
           * that reads it gets the client's level, and one that does not never looks. */
          const level = this && this.level ? this.level : null;
          return create.call(provider, type, level, ...args.slice(1));
        } catch (e) {
          failures.push({ type: type.id, why: e && e.message ? e.message : String(e) });
          log({ event: 'particle-provider-failed', type: type.id, error: e && e.message });
          return original.apply(this, args);
        }
      }
    });
    if (!hook.ok) return { ok: false, why: hook.why };
    log({ event: 'particle-provider-hook', alias, key, providers: providers.size });
    return { ok: true, alias, key, providers: providers.size, remove: hook.remove };
  }

  return { simple, registry, install, typeOf, size: () => providers.size, failures: () => failures.slice() };
}

/* The resource half: a helper a listener can be registered on, and the count of what is waiting.
 * It answers the API's shape — `get(PackType)` returns a helper, `registerReloadListener` returns
 * the listener — and nothing calls the listener, which is what `PENDING_CALLS` says out loud. */
function createResources(options = {}) {
  const log = options.log || (() => {});
  const listeners = [];

  function helper(packType) {
    return {
      $packType: packType || null,
      registerReloadListener(listener) {
        if (!listener) throw new Error('fabricjs: registerReloadListener needs a listener');
        listeners.push({ listener, packType });
        log({ event: 'resource-listener', packType: String(packType), waiting: listeners.length });
        return listener;
      },
      registerReloadListenerIfAbsent(listener) {
        if (!listener) throw new Error('fabricjs: registerReloadListenerIfAbsent needs a listener');
        if (!listeners.some(l => l.listener === listener)) listeners.push({ listener, packType });
        return listener;
      }
    };
  }

  return { helper, listeners: () => listeners.slice(), count: () => listeners.length };
}

/**
 * The alias of a Java class, however the table spells it.
 *
 * `names.json` keys `classes` the Java way (`net.minecraft.client.Minecraft`), and a loader that
 * writes its target the bytecode way (`net/minecraft/client/Minecraft`) has to be able to ask.
 * Both spellings are accepted here because both are correct in their own file — and the first
 * version of the tick installer accepted only the slashed one, which meant it found nothing on a
 * real table and would have said "the name table has no ServerLevel" about a table that had it.
 */
function classAlias(names, javaName) {
  const classes = (names && names.classes) || {};
  const dotted = String(javaName).replace(/\//g, '.');
  const slashed = String(javaName).replace(/\./g, '/');
  return classes[dotted] || classes[slashed] || null;
}

/* Fire a tick event from the client's own tick.
 *
 * The event object was already handed out; this is the half that makes it fire. The method is
 * found through the name table (the client has no `ServerLevel`, it has whatever alias TeaVM
 * gave that class), wrapped by patches.install, and the event is fired with the level as its
 * only argument — which is what the API passes and what a handler reads.
 *
 * Nothing here guesses: a class or a method the table does not have is refused by name, so a
 * listener that will never run is reported at install time rather than discovered as silence. */
function installTicks(options) {
  const { surface, patches, names, global } = options;
  if (!surface || !patches || !names || !global) {
    throw new Error('fabricjs: installing tick hooks needs the surface, the patches, the name table and the client');
  }
  const installed = [];
  const refused = [];

  for (const [member, target] of TICK_TARGETS) {
    const event = surface.tickEvent(member);
    if (!event.listeners().length) continue;
    /* a page that is only a client has no server level to tick, whatever the table says. A hook
     * installed here would fire for a level that does not exist, or worse, for a client level
     * that happens to share the alias — so it is refused by name instead. */
    if (surface.mode && surface.mode() === 'remote') {
      refused.push({ member, why: 'this page is a client only: there is no server level here to tick, ' +
        'so a server-side listener would never run and is refused rather than installed' });
      continue;
    }
    const alias = classAlias(names, target.cls);
    if (!alias) {
      refused.push({ member, why: `the name table has no ${target.cls.replace(/\//g, '.')}` });
      continue;
    }
    const key = (names.instanceMethods && names.instanceMethods[target.method]) || null;
    if (!key) {
      refused.push({ member, why: `the name table has no ${target.cls.replace(/\//g, '.')}#${target.method}` });
      continue;
    }
    const hook = patches.install({
      global,
      target: { kind: 'virtual', alias, key },
      wrapperFor: original => function (...args) {
        if (target.before) event.invoker()(this);
        const result = original.apply(this, args);
        if (!target.before) event.invoker()(this);
        return result;
      }
    });
    if (!hook.ok) refused.push({ member, why: hook.why });
    else {
      /* the member stops being pending the moment something fires it */
      surface.markTickLive(member);
      installed.push({ member, alias, key, remove: hook.remove });
    }
  }

  return { installed, refused };
}

function createSurface(options = {}) {
  const mods = options.mods || [];
  const log = options.log || (() => {});
  const provided = new Map();
  const ticks = new Map();
  const particles = createParticles({ log });
  const resources = createResources({ log });
  const mode = options.mode || 'singleplayer';
  const net = createChannel({ client: options.client || {}, log, mode });
  const liveTicks = new Set();
  const used = new Map();

  const loader = {
    isModLoaded: id => mods.some(m => (m && (m.id || m)) === id || id === 'fabricloader' || id === 'fabric-api'),
    getAllMods: () => mods.map(m => ({ getMetadata: () => ({ getId: () => (m && m.id) || m, getVersion: () => ({ getFriendlyString: () => (m && m.version) || '0' }) }) }))
  };

  const events = new Map();
  const tickEvent = name => {
    if (!events.has(name)) events.set(name, createEvent());
    return events.get(name);
  };

  const factory = () => {
    /* createArrayBacked(Class, Function) — the Function is the invoker factory the mod's
     * interface provides; in this runtime it is a function of the listener list. */
    const event = createEvent();
    return event;
  };

  /** what a translated call site asks for, by the spelling of the member it names */
  function call(ref, ...args) {
    used.set(ref, (used.get(ref) || 0) + 1);
    const kind = SERVED.get(ref);
    if (kind === 'event') {
      const event = args[0];
      if (ref.includes('#invoker')) return event.invoker();
      const current = events.get('event') || null;
      return current;
    }
    if (kind === 'factory') {
      const made = factory();
      return made;
    }
    if (kind === 'loader') return loader;
    if (kind === 'version') return SemanticVersion.parse(args[0]);
    if (REFUSED_HOOKS.has(ref)) throw new Error(`fabricjs: ${ref} — ${REFUSED_HOOKS.get(ref)}`);
    /* a custom particle: the type is this runtime's own, and the provider is reached through the
     * wrapped engine call (see createParticles) */
    if (ref === FABRIC_PARTICLE_SIMPLE) return particles.simple(args[0]);
    if (ref === FABRIC_PARTICLE_REGISTRY) return particles.registry;
    /* pending, but answered: the helper is a real object a mod registers on, and nothing calls it */
    if (ref === RESOURCE_HELPER_GET) return resources.helper(args[0]);
    const channelKind = SERVED_CHANNEL.get(ref);
    if (channelKind === 'receiver') return net.channel.registerGlobalReceiver(args[0], args[1]);
    if (channelKind === 'send') return net.channel.send(args[0], args[1]);
    if (channelKind === 'types') return net.types;
    if (SERVED_FIELDS.has(fieldKey(ref))) return tickEvent(SERVED_FIELDS.get(fieldKey(ref)));
    const why = REFUSED.get(ref);
    if (why) throw new Error(`fabricjs: ${ref} — ${why}`);
    throw new Error(`fabricjs: ${ref} is not part of the Fabric API this runtime knows, so it is refused rather than stubbed`);
  }

  /** a field read (`GETSTATIC`), which is how a mod reaches an event object */
  function field(ref) {
    used.set(ref, (used.get(ref) || 0) + 1);
    const key = fieldKey(ref);
    if (SERVED_FIELDS.has(key)) return tickEvent(SERVED_FIELDS.get(key));
    if (PENDING_HOOKS.has(key)) return tickEvent(key);
    if (REFUSED_HOOKS.has(key)) throw new Error(`fabricjs: ${ref} — ${REFUSED_HOOKS.get(key)}`);
    if (SERVED_ENUMS.has(key)) {
      const constant = SERVED_ENUMS.get(key);
      const type = key.split('#')[0];
      return { name: constant, ordinal: [...SERVED_ENUMS.keys()].filter(k => k.split('#')[0] === type).indexOf(key),
        toString: () => constant, $enum: type };
    }
    const why = REFUSED.get(key);
    if (why) throw new Error(`fabricjs: ${ref} — ${why}`);
    throw new Error(`fabricjs: ${ref} is not part of the Fabric API this runtime knows, so it is refused rather than stubbed`);
  }

  /** what a jar asks of fabric-api, split into what is answered and what is refused */
  function audit(refs) {
    const served = [];
    const pending = [];
    const refused = [];
    const unknown = [];
    refs.forEach(ref => {
      const key = String(ref);
      const field = fieldKey(key);
      if (PENDING_CALLS.has(key)) {
        pending.push({ ref: key, why: PENDING_CALLS.get(key) });
      }
      else if (SERVED.has(key) || SERVED_CHANNEL.has(key) || SERVED_ENUMS.has(field) ||
        ANSWERED_CALLS.has(key)) served.push(key);
      else if (SERVED_FIELDS.has(field) && liveTicks.has(SERVED_FIELDS.get(field))) served.push(key);
      else if (SERVED_FIELDS.has(field) || PENDING_HOOKS.has(field)) {
        pending.push({ ref: key, why: PENDING_FIELDS.get(field) || PENDING_HOOKS.get(field) || 'nothing fires this yet' });
      }
      else if (REFUSED.has(key) || REFUSED.has(field) || REFUSED_HOOKS.has(key)) {
        refused.push({ ref: key, why: REFUSED.get(key) || REFUSED.get(field) || REFUSED_HOOKS.get(key) });
      }
      else unknown.push(key);
    });
    return { served, pending, refused, unknown };
  }

  const api = {
    call,
    field,
    loader,
    installTicks: opts => installTicks({ surface: api, patches: opts.patches, names: opts.names, global: opts.global }),
    channel: net.channel,
    payloadTypes: net.types,
    particles,
    resources,
    /** wrap the engine's createParticle so a registered provider answers for its type */
    installParticles: opts => particles.install(opts),
    audit,
    /** an event nobody fires yet is still an object a mod can register on */
    events,
    tickEvent,
    mode: () => mode,
    markTickLive: member => liveTicks.add(member),
    liveTicks: () => [...liveTicks],
    used: () => Object.fromEntries(used),
    provided: () => [...provided.keys()]
  };
  return api;
}

function render(audit) {
  const lines = [];
  const pending = audit.pending || [];
  const total = audit.served.length + pending.length + audit.refused.length + audit.unknown.length;
  if (!total) return lines;
  lines.push(`fabric api: ${total} members named — ${audit.served.length} served, ` +
    `${pending.length} pending, ${audit.refused.length} refused, ${audit.unknown.length} not known`);
  audit.served.forEach(ref => {
    lines.push(`  served   ${ref}`);
    const note = CAVEATS.get(ref);
    if (note) lines.push(`           note: ${note}`);
  });
  pending.forEach(p => {
    lines.push(`  pending  ${p.ref}`);
    lines.push(`           ${p.why}`);
  });
  audit.refused.forEach(r => {
    lines.push(`  refused  ${r.ref}`);
    lines.push(`           ${r.why}`);
  });
  audit.unknown.forEach(ref => lines.push(`  unknown  ${ref}  (refused rather than stubbed)`));
  return lines;
}

module.exports = {
  createSurface, createEvent, render, createParticles, createResources,
  SERVED, SERVED_CHANNEL, SERVED_FIELDS, SERVED_ENUMS, PENDING_FIELDS, PENDING_HOOKS,
  REFUSED, REFUSED_HOOKS, SemanticVersion, createChannel, installTicks, TICK_TARGETS,
  PENDING_CALLS, CAVEATS, PARTICLE_ENGINE
};
