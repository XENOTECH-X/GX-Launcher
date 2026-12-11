/* The pipeline: a jar goes in, something that runs comes out.
 *
 *   load(files, { client, names, global })  read the mod, emit every class, bind every site
 *   run()                            call the entrypoints, with an API object
 *
 * Three separate jobs, kept separate on purpose:
 *
 *   mod.js    reads fabric.mod.json — id, version, which entrypoints, which mixins
 *   emit.js   turns bytecode into JavaScript that names no client symbol
 *   bind.js   joins those symbols to a client through names.json, or refuses by name
 *
 * What this file adds is the order and the API a mod is handed when it starts: Fabric gives
 * a mod initialiser an object with the mod's own metadata and a few registries, and nothing
 * else. That surface is defined here, in one place, so it can grow as mods need it instead
 * of being guessed at every call site.
 */

const modjs = require('../loader/mod');
const spans = require('../loader/spans');
const { createHook } = require('./hook');
const emit = require('../loader/emit');
const bind = require('./bind');

/** what a mod's initialiser is given. Deliberately small, and honest about being ours. */
function apiFor(mod, context) {
  const api = {
    mod: {
      id: mod.id,
      name: mod.name,
      version: mod.version,
      environment: mod.environment || 'client'
    },
    /** the loader's own log: mods that call it get their line tagged with their id */
    log(message) {
      context.log(`[${mod.id}] ${message}`);
    },
    /** the client's classes, for a mod that wants to reach them */
    client: context.client,
    /** events the loader raises; a mod subscribes with on(name, fn) */
    events: {
      on(name, fn) {
        const list = context.listeners.get(name) || [];
        list.push(fn);
        context.listeners.set(name, list);
        return () => context.listeners.delete(name);
      }
    }
  };
  return api;
}

/**
 * Prepare a jar.
 *
 * Returns `{ ok, mod, classes, $c, errors, warnings, run, emit }`. `ok` is false when the
 * mod cannot be prepared — and `errors` says exactly which symbols or which instructions,
 * never "something went wrong". Preparing is not running: nothing is initialised until
 * `run()` is called, because a mod's initialiser can touch a client that is not up yet.
 */
function load(files, options = {}) {
  const {
    names = { classes: {}, instanceMethods: {}, staticMethods: {}, instanceFields: {}, staticFields: {} },
    log = () => {},
    strict = false
  } = options;

  /* the client is either handed over as an adapter, or reached through `global` — the object
   * a TeaVM bundle defines its classes on. Building the adapter here means a caller that has a
   * window and a name table does not have to know what an adapter is. */
  const client = options.client || (options.global ? bind.teavm(options.global, names) : {});

  const read = modjs.read(files);
  if (!read.ok) {
    return { ok: false, mod: read.mod, errors: read.errors, warnings: read.warnings || [], classes: [], $c: null };
  }

  const emitted = emit.emitJar(files);
  const problems = emitted.refused.map(r => `cannot translate ${r.name}.${r.method}: ${r.what}${r.where ? ' (at ' + r.where + ')' : ''}`);

  let bound;
  try {
    /* fabric-api is answered by the surface: without it every Fabric mod is unbound at load,
     * because none of the API was compiled into the client */
    bound = bind.bind(emitted, { names, client, strict: false, fabric: options.fabric || null });
  } catch (e) {
    return { ok: false, mod: read.mod, errors: [...problems, e.message], warnings: [], classes: emitted.classes, $c: null };
  }

  const unbound = bound.unbound.map(u => `cannot bind ${u.owner}.${u.name}${u.desc || ''}: ${u.reason}`);
  const errors = [...problems, ...unbound];

  const context = { client, listeners: new Map(), log };
  context.hook = options.hook || createHook({ log: m => log(m) });
  const classes = new Map();
  emitted.classes.forEach(c => classes.set(c.name, c));

  /** the methods of one emitted class, by `name<descriptor>` — the shape the emitter keeps */
  const methodsOf = name => {
    const cls = classes.get(String(name).replace(/\./g, '/')) || classes.get(name);
    if (!cls) return null;
    const byKey = Object.create(null);
    for (const method of cls.methods) byKey[`${method.name}${method.desc}`] = method;
    return byKey;
  };

  const instantiate = (className) => {
    const methods = methodsOf(className);
    if (!methods) throw new Error(`fabricjs: ${className} is not in this jar`);
    const ctor = methods['<init>()V'];
    if (!ctor || !ctor.code) throw new Error(`fabricjs: ${className} has no constructor to call`);
    const self = {};
    // the class's own methods go on the object, so `this.foo()` works from inside the mod
    for (const [key, method] of Object.entries(methods)) {
      if (method.code && !key.startsWith('<')) {
        self[key.slice(0, key.indexOf('('))] = new Function('$c', `return (${method.code});`)(bound.$c);
      }
    }
    // the emitter's convention: the receiver is arguments[0], which becomes local 0
    new Function('$c', `return (${ctor.code});`)(bound.$c)(self);
    return self;
  };

  /** start the mod: every client entrypoint, in order, with an API object */
  const run = () => {
    const started = [];
    const api = apiFor(read.mod, context);
    const entrypoints = [
      ...(read.mod.entrypoints.client || []),
      ...(read.mod.entrypoints.main || [])
    ];
    const failures = [];
    for (const entry of entrypoints) {
      if (entry.runs === false) continue;
      const className = String(entry.cls || entry.value || '').replace(/\./g, '/');
      try {
        const instance = instantiate(className);
        const methods = methodsOf(className);
        const start = methods['onInitializeClient()V'] || methods['onInitialize()V'] ||
          (entry.method ? methods[`${entry.method}()V`] : null);
        if (!start || !start.code) {
          failures.push(`${className}: the entrypoint class has no onInitializeClient()/onInitialize() to call`);
          continue;
        }
        new Function('$c', `return (${start.code});`)(bound.$c)(instance);
        started.push(className);
      } catch (e) {
        failures.push(`${className}: ${e.message}`);
      }
    }
    return { started, failures, api };
  };

  return {
    ok: strict ? errors.length === 0 : true,
    mod: read.mod,
    classes: emitted.classes,
    $c: bound.$c,
    errors,
    warnings: read.warnings || [],
    run,
    hook: context.hook,
    /* the sites the name table could not answer but the game's source could: not errors, and
     * worth showing, because they are the members a rebuild would otherwise have to buy back */
    fromSource: bound.fromSource || [],
    count: {
      classes: emitted.classes.length,
      sites: bound.unbound.length,
      fromSource: (bound.fromSource || []).length
    }
  };
}

module.exports = { load, apiFor };
