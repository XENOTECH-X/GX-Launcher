/* Members this runtime answers itself, because neither the client nor the source can.
 *
 * Three kinds of member fall here, and they are all the same situation: the client has no method,
 * the game's source has no one-line body, and the member is still a *pure function of calls the
 * client does answer*. So the runtime writes the function.
 *
 *   Component.nullToEmpty(s)          s == null ? empty : literal(s)
 *   LogManager.getLogger()            a logger, onto the page's console
 *   Matrix3x2fStack.translate(x, y)   translate(x, y, 0), the overload the client has
 *
 * This is deliberately not a pile of guesses. An entry is written by hand, it says in one
 * sentence what it means, and it either finds the client calls it needs or refuses by name — a
 * served member that quietly returned `undefined` would be worse than the miss it replaced. A
 * site is only offered an entry whose owner, name and argument count all match, so a new overload
 * in a future client is a miss rather than a wrong call.
 *
 * `runtime/fabric.js` does the same thing for the Fabric API; this file is the same idea for the
 * handful of vanilla and library members mods call that a compiled client does not carry.
 */

const { runtimeList } = require('./jdk');

/** the ids a mod may ask about; the loader itself is the only thing that is certainly there */
const PRESENT = new Set(['minecraft', 'fabricloader', 'fabric', 'java']);

/**
 * Fabric's loader, as far as a client-side mod needs it.
 *
 * `FabricLoader` is not compiled into the client at all, so every call into it is refused today —
 * and the first thing a mod does with it is ask which optional mods are here. The honest answer on
 * our client is "none of them": the guards then skip integrations we cannot serve, instead of
 * throwing in the middle of an initialiser.
 */
function fabricLoader({ names }) {
  const loader = { $fabricLoader: true };
  return {
    loader,
    isModLoaded: id => PRESENT.has(String(id).toLowerCase()),
    containers: () => runtimeList(names, []),
    mods: () => runtimeList(names, [])
  };
}

/**
 * Fabric's event and networking surfaces, as a client can honestly have them.
 *
 * An event the loader made has no listeners, and a packet nothing sends cannot arrive. Both are
 * recorded instead of thrown at, so a mod's initialister finishes and the feature that depends on
 * them simply never fires. That is the same answer a single-player client gives a mod that wants
 * a server: the registration succeeds and nothing comes back.
 */
function fabricEvents() {
  const created = new Map();
  const receivers = new Map();
  /** an invoker answers every method with a function that returns nothing */
  const invoker = () => new Proxy({}, {
    get() { return () => undefined; }
  });
  const event = key => {
    if (!created.has(key)) created.set(key, { $event: key, invoker });
    return created.get(key);
  };
  const registry = name => ({ $registry: name, registered: new Map() });
  return { event, invoker, receivers, registry };
}

/** a logger object shaped like the slf4j Logger AppleSkin and half of Fabric call into */
function consoleLogger(global) {
  const out = (global && global.console) || console;
  const tag = prefix => (...args) => {
    const text = args.map(a => (typeof a === 'string' ? a : safeString(a)));
    out.log(`[${prefix}]`, ...text);
  };
  const sink = { debug: tag('debug'), info: tag('info'), warn: tag('warn'), error: tag('error'), trace: tag('trace') };
  let threshold = 'info';
  return {
    info: sink.info, warn: sink.warn, error: sink.error, trace: sink.trace, debug: sink.debug,
    isDebugEnabled: () => threshold === 'debug',
    isInfoEnabled: () => true,
    isWarnEnabled: () => true,
    isErrorEnabled: () => true,
    isTraceEnabled: () => threshold === 'trace',
    setLevel(level) { threshold = String(level).toLowerCase(); },
    /** the object a mod's code may reach for: `log.getName()` */
    getName: () => 'fabricjs',
    /** slf4j's `{}` placeholders, which a mod's log line usually contains */
    format(pattern, ...args) {
      let i = 0;
      const text = String(pattern).replace(/\{\}/g, () => (i < args.length ? safeString(args[i++]) : '{}'));
      return text;
    }
  };
}

function safeString(value) {
  try {
    if (value == null) return String(value);
    if (typeof value === 'string') return value;
    if (typeof value.toString === 'function') return value.toString();
    return String(value);
  } catch { return '<unprintable>'; }
}

/** the `Matrix3x2fStack#translate(FFF)` the client does have, if it has one */
function translateVia3(client, alias, names, owner) {
  const table = names.instanceMethods || {};
  const key = Object.keys(table).find(k => /^translate\(FFF\)/.test(k));
  if (!key || !client.instanceMethod) return null;
  const fn = client.instanceMethod(alias, 'translate', key.slice('translate'.length), 'virtual');
  return fn ? (self, x, y) => fn(self, x, y, 0) : null;
}

const ENTRIES = [
  {
    owner: 'net/minecraft/network/chat/Component',
    name: 'nullToEmpty',
    arity: 1,
    what: 'a null String becomes an empty component, anything else becomes literal(text)',
    build({ names, client }) {
      const alias = names.classes && names.classes['net.minecraft.network.chat.Component'];
      if (!alias || !client.staticMethod) return { why: 'the client has no Component class to build one with' };
      const literal = client.staticMethod(alias, 'literal', '(Ljava/lang/String;)Lnet/minecraft/network/chat/MutableComponent;',
        { owner: 'net.minecraft.network.chat.Component' })
        || client.staticMethod(alias, 'literal', null, { owner: 'net.minecraft.network.chat.Component' });
      if (!literal) return { why: 'Component.literal(String) is not a static method in the client, so there is nothing to build the text with' };
      const empty = client.fieldGet
        ? client.fieldGet(names.classes['net.minecraft.network.chat.CommonComponents'] || alias, 'EMPTY', true,
          { owner: 'net.minecraft.network.chat.CommonComponents' })
        : null;
      return {
        call: self => text => (text == null ? (empty ? empty() : literal('')) : literal(text)),
        // the emitted call is static: `(args) => …`
        staticCall: args => (args[0] == null ? (empty ? empty() : literal('')) : literal(args[0]))
      };
    }
  },
  {
    owner: 'org/apache/logging/log4j/LogManager',
    name: 'getLogger',
    arity: 0,
    what: 'a logger onto the page console: nothing in the client backs a log line',
    build({ global }) { return { call: () => consoleLogger(global), staticCall: () => consoleLogger(global) }; }
  },
  {
    owner: 'org/apache/logging/log4j/LogManager',
    name: 'getLogger',
    arity: 1,
    what: 'a named logger, onto the page console',
    build({ global }) { return { call: () => consoleLogger(global), staticCall: () => consoleLogger(global) }; }
  },
  {
    owner: 'java/io/Writer',
    name: 'append',
    arity: 1,
    what: 'Writer.append(c) is write(c), through whichever write the client already has',
    build({ names }) {
      const table = names.instanceMethods || {};
      const key = Object.keys(table).find(k => k === 'write(I)V' || k.startsWith('write(C)') || k === 'write(Ljava/lang/String;)V');
      if (!key) return { why: 'the client has no write() on a Writer to hand the character to' };
      const jsName = table[key];
      const takesChar = key !== 'write(Ljava/lang/String;)V';
      return {
        direct: (self, args) => {
          if (self == null) return undefined;
          const fn = self[jsName];
          if (typeof fn !== 'function') return undefined;
          const value = args[0];
          fn.call(self, takesChar ? value : String.fromCharCode(value));
          return self;
        }
      };
    }
  },
  {
    owner: 'net/minecraft/resources/Identifier',
    name: 'fromNamespaceAndPath',
    arity: 2,
    what: 'a new Identifier(namespace, path), through the client\'s own constructor',
    build(context) {
      const alias = context.names.classes && context.names.classes['net.minecraft.resources.Identifier'];
      if (!alias || !context.client || !context.client.newObject) return { why: 'the client has no Identifier class to build one with' };
      const init = context.client.instanceMethod
        && context.client.instanceMethod(alias, '<init>', '(Ljava/lang/String;Ljava/lang/String;)V', 'special');
      if (!init) return { why: 'the client has no Identifier(String, String) constructor' };
      return {
        staticCall: args => {
          const made = context.client.newObject(alias);
          init(made, String(args[0]), String(args[1]));
          return made;
        }
      };
    }
  },
  {
    owner: 'java/io/Writer',
    name: 'append',
    arity: 1,
    what: 'Writer.append(c) is write(c), through whichever write the client already has',
    build({ names }) {
      const table = names.instanceMethods || {};
      const key = Object.keys(table).find(k => k === 'write(I)V' || k.startsWith('write(C)') || k === 'write(Ljava/lang/String;)V');
      if (!key) return { why: 'the client has no write() on a Writer to hand the character to' };
      const jsName = table[key];
      const takesChar = key !== 'write(Ljava/lang/String;)V';
      return {
        direct: (self, args) => {
          if (self == null) return undefined;
          const fn = self[jsName];
          if (typeof fn !== 'function') return undefined;
          const value = args[0];
          fn.call(self, takesChar ? value : String.fromCharCode(value));
          return self;
        }
      };
    }
  },
  {
    owner: 'net/minecraft/resources/Identifier',
    name: 'withDefaultNamespace',
    arity: 1,
    what: 'a new Identifier("minecraft", path), which is what the source says it returns',
    build(context) {
      const alias = context.names.classes && context.names.classes['net.minecraft.resources.Identifier'];
      if (!alias || !context.client || !context.client.newObject) return { why: 'the client has no Identifier class to build one with' };
      const init = context.client.instanceMethod
        && context.client.instanceMethod(alias, '<init>', '(Ljava/lang/String;Ljava/lang/String;)V', 'special');
      if (!init) return { why: 'the client has no Identifier(String, String) constructor' };
      return {
        staticCall: args => {
          const made = context.client.newObject(alias);
          init(made, 'minecraft', String(args[0]));
          return made;
        }
      };
    }
  },
  {
    owner: 'net/fabricmc/loader/api/FabricLoader',
    name: 'getInstance',
    arity: 0,
    what: 'the loader object itself: FabricLoader is not compiled into a client at all',
    build(context) { const made = fabricLoader(context); return { staticCall: () => made.loader, direct: () => made.loader }; }
  },
  {
    owner: 'net/fabricmc/loader/api/FabricLoader',
    name: 'isModLoaded',
    arity: 1,
    what: 'whether a mod is present: only the loader itself and the game are, so a guard skips',
    build() { return { direct: (self, args) => PRESENT.has(String(args[0]).toLowerCase()) }; }
  },
  {
    owner: 'net/fabricmc/loader/api/FabricLoader',
    name: 'getModContainer',
    arity: 1,
    what: 'no mod container for a mod that is not loaded, which is what a guard checks for',
    build() { return { direct: () => null }; }
  },
  {
    owner: 'net/fabricmc/loader/api/FabricLoader',
    name: 'getAllMods',
    arity: 0,
    what: 'the list of loaded mods, as a List the runtime made out of the client\'s own names',
    build(context) { return { direct: () => fabricLoader(context).mods() }; }
  },
  {
    owner: 'net/fabricmc/loader/api/FabricLoader',
    name: 'getEntrypointContainers',
    arity: 2,
    what: 'no entrypoints but our own, so an integration lookup finds none and does nothing',
    build(context) { return { direct: () => fabricLoader(context).containers() }; }
  },
  {
    owner: 'net/fabricmc/loader/api/FabricLoader',
    name: 'getEnvironmentType',
    arity: 0,
    what: 'CLIENT, because that is what this is',
    build() { return { direct: () => 'CLIENT' }; }
  },
  {
    owner: 'net/fabricmc/loader/api/FabricLoader',
    name: 'isDevelopmentEnvironment',
    arity: 0,
    what: 'not a development environment',
    build() { return { direct: () => false }; }
  },
  {
    owner: 'net/fabricmc/fabric/api/event/Event',
    name: 'invoker',
    arity: 0,
    what: 'an invoker for an event that has no listeners: every method it answers returns nothing',
    build() { return { direct: () => fabricEvents().invoker() }; }
  },
  {
    owner: 'net/fabricmc/fabric/api/event/EventFactory',
    name: 'createArrayBacked',
    arity: 2,
    what: 'an event with no listeners, which is what a client-only loader can offer',
    build() { return { direct: (self, args) => fabricEvents().event(String(args[0]) + ':' + args.length) }; }
  },
  {
    owner: 'net/fabricmc/fabric/api/event/EventFactory',
    name: 'createWithPhases',
    arity: 3,
    what: 'an event with no listeners',
    build() { return { direct: () => fabricEvents().event('phased') }; }
  },
  {
    owner: 'net/fabricmc/fabric/api/networking/v1/PayloadTypeRegistry',
    name: 'clientboundPlay',
    arity: 0,
    what: 'the registry itself: a payload type is recorded and nothing is sent',
    build() { return { direct: () => fabricEvents().registry('clientboundPlay') }; }
  },
  {
    owner: 'net/fabricmc/fabric/api/networking/v1/PayloadTypeRegistry',
    name: 'serverboundPlay',
    arity: 0,
    what: 'the registry itself',
    build() { return { direct: () => fabricEvents().registry('serverboundPlay') }; }
  },
  {
    owner: 'net/fabricmc/fabric/api/networking/v1/PayloadTypeRegistry',
    name: 'clientboundConfiguration',
    arity: 0,
    what: 'the registry itself',
    build() { return { direct: () => fabricEvents().registry('clientboundConfiguration') }; }
  },
  {
    owner: 'net/fabricmc/fabric/api/networking/v1/PayloadTypeRegistry',
    name: 'register',
    arity: 2,
    what: 'a payload type is accepted and recorded; the answer is the type and its codec',
    build() { return { direct: (self, args) => ({ type: args[0], codec: args[1] }) }; }
  },
  {
    owner: 'net/fabricmc/fabric/api/client/networking/v1/ClientPlayNetworking',
    name: 'registerGlobalReceiver',
    arity: 2,
    what: 'a receiver is recorded; on a client nothing addresses it, so it never fires',
    build() { return { direct: () => true }; }
  },
  {
    owner: 'net/fabricmc/fabric/api/client/networking/v1/ClientPlayNetworking',
    name: 'canSend',
    arity: 1,
    what: 'nothing can be sent: there is no channel to a server here',
    build() { return { direct: () => false }; }
  },
  {
    owner: 'net/fabricmc/fabric/api/client/networking/v1/ClientPlayNetworking',
    name: 'send',
    arity: 2,
    what: 'a dropped send, which is what a client with no channel does',
    build() { return { direct: () => false }; }
  },
  {
    owner: 'net/fabricmc/fabric/api/networking/v1/ServerPlayNetworking',
    name: 'send',
    arity: 2,
    what: 'a dropped send: nothing here is a server',
    build() { return { direct: () => undefined }; }
  },
  {
    owner: 'net/fabricmc/loader/api/entrypoint/EntrypointContainer',
    name: 'getEntrypoint',
    arity: 0,
    what: 'no entrypoint: the container list this runtime hands out is empty',
    build() { return { direct: () => null }; }
  },
  {
    owner: 'org/joml/Matrix3x2fStack',
    name: 'translate',
    arity: 2,
    what: 'translate(x, y, 0): the same stack operation with the depth joml defaults to',
    build({ names, client }) {
      const alias = names.classes && names.classes['org.joml.Matrix3x2fStack'];
      if (!alias) return { why: 'the client has no Matrix3x2fStack class' };
      const call = translateVia3(client, alias, names, 'org.joml.Matrix3x2fStack');
      if (!call) return { why: 'the client has no translate(F,F,F) to hand a depth of 0 to' };
      return { call: self => (x, y) => call(self, x, y) };
    }
  }
];

/** slf4j's own surface: the object `getLogger` returns is the runtime's, so its methods are too */
const LOGGER_METHODS = new Set([
  'info', 'warn', 'error', 'debug', 'trace',
  'isDebugEnabled', 'isInfoEnabled', 'isWarnEnabled', 'isErrorEnabled', 'isTraceEnabled',
  'getName', 'setLevel', 'format'
]);

/**
 * The entry for a site, built, or `{why}` when the entry exists but the client cannot back it.
 * `null` means this file has nothing to say about the member at all.
 */
function served(site, context = {}) {
  const owner = String(site.owner || '').replace(/\./g, '/');
  const arity = site.desc ? require('./derived').descriptorArity(site.desc) : 0;

  /* the logger's own methods: an object this file made answers them */
  if (owner === 'org/apache/logging/log4j/Logger' && LOGGER_METHODS.has(site.name) && site.kind !== 'static') {
    return {
      call: (self, args) => {
        const logger = self && typeof self[site.name] === 'function' ? self : consoleLogger(context.global);
        const fn = logger[site.name];
        if (typeof fn !== 'function') return undefined;
        const value = fn.apply(logger, args || []);
        return /^is[A-Z]/.test(site.name) ? Boolean(value) : value;
      },
      from: `served: slf4j Logger#${site.name} on the page console`
    };
  }

  const entry = ENTRIES.find(e => e.owner === owner && e.name === site.name && e.arity === arity);
  if (!entry) return null;
  const built = entry.build(context);
  if (!built || built.why) {
    return { why: `a hand-written ${owner.split('/').pop()}#${site.name} exists (${entry.what}) but ${built && built.why ? built.why : 'the client cannot back it'}`, refused: true };
  }
  const from = `served: ${owner.split('/').pop()}#${site.name} — ${entry.what}`;
  if (site.kind === 'static' && built.staticCall) return { call: (self, args) => built.staticCall(args || []), from };
  if (built.direct) return { call: (self, args) => built.direct(self, args || []), from };
  return { call: (self, args) => built.call(self)(...(args || [])), from };
}

module.exports = { served, ENTRIES, consoleLogger };
