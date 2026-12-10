/* Binding: what turns an emitted jar's sites into calls the client can answer.
 *
 * The emitter never names a Minecraft symbol. It emits `$c.s7(self, [a, b])` and carries
 * `{ id: 's7', kind: 'virtual', owner: 'net/minecraft/world/item/ItemStack', name: 'getCount',
 * desc: '()I' }`. names.json says ItemStack is called `a1` and getCount is `c3`. This file
 * joins the two, and it is the only place where "the mod wants Java" meets "the page has
 * JavaScript".
 *
 * The client itself is behind an adapter, because how a TeaVM-compiled object is called is
 * a property of the client, not of this loader:
 *
 *   classAlias(name)             -> 'a1' | null
 *   staticMethod(alias, name, desc)  -> fn(...args) | null
 *   instanceMethod(alias, name, desc) -> fn(self, ...args) | null
 *   constructor(alias, desc)     -> fn(...args) | null
 *   fieldGet(alias, name) / fieldSet(alias, name) -> fn | null
 *   newObject(alias)             -> object | null
 *
 * `teavm()` below is a best guess at that shape, marked as such: it is checked against a
 * real client the first time one exists, not assumed now.
 *
 * Nothing here silently substitutes. A site that cannot be bound is collected with the
 * reason, and `strict` turns the first one into a thrown error naming the symbol — a mod
 * never gets an `undefined` where a method should be.
 */

/** the tables names.json provides, with the key shapes the build writes */
function lookupKeys(site) {
  const owner = String(site.owner || '').replace(/\//g, '.');
  const desc = site.desc || '';
  return {
    owner,
    method: `${site.name}${desc}`,
    static: `${owner}#${site.name}${desc}`,
    field: `${site.name}`,
    staticField: `${owner}#${site.name}`
  };
}

/**
 * Resolve one site against a name table and an adapter. Returns {call, reason} — a callable
 * or a named reason it could not be built. Never returns undefined silently.
 */
function resolveSite(site, { names, client }) {
  const keys = lookupKeys(site);
  const alias = names.classes && names.classes[keys.owner];
  if (!alias) return { reason: `class ${keys.owner} is not in the name table` };

  if (site.kind === 'lambda') {
    // the impl method is a static method on the mixin class itself
    const impl = client.staticMethod && client.staticMethod(alias, site.name, site.desc);
    if (!impl) return { reason: `lambda target ${keys.owner}.${keys.method} is not a static method of the client` };
    return { call: (self, captured) => (...args) => impl(...captured, ...args) };
  }

  if (site.kind === 'static') {
    const fn = client.staticMethod && client.staticMethod(alias, site.name, site.desc);
    if (!fn) return { reason: `${keys.owner}.${keys.method} is not a static method in the client` };
    return { call: (self, args) => fn(...args) };
  }

  if (site.kind === 'virtual' || site.kind === 'interface' || site.kind === 'special') {
    const fn = client.instanceMethod && client.instanceMethod(alias, site.name, site.desc);
    if (!fn) return { reason: `${keys.owner}.${keys.method} is not an instance method in the client` };
    return { call: (self, args) => fn(self, ...args) };
  }

  return { reason: `unknown call kind ${site.kind}` };
}

function resolveField(site, { names, client }) {
  const keys = lookupKeys(site);
  const alias = names.classes && names.classes[keys.owner];
  if (!alias) return { reason: `class ${keys.owner} is not in the name table` };

  if (site.kind === 'static') {
    const get = client.fieldGet && client.fieldGet(alias, site.name, true);
    const set = client.fieldSet && client.fieldSet(alias, site.name, true);
    if (!get) return { reason: `static field ${keys.owner}.${site.name} is not reachable in the client` };
    return { call: (...args) => (args.length ? (set && set(args[0]), args[0]) : get()) };
  }

  const get = client.fieldGet && client.fieldGet(alias, site.name, false);
  const set = client.fieldSet && client.fieldSet(alias, site.name, false);
  if (!get) return { reason: `field ${keys.owner}.${site.name} is not reachable in the client` };
  return { call: (self, ...values) => (values.length
    ? (set && set(self, values[0]), values[0])
    : get(self)) };
}

/**
 * Build the `$c` object for one emitted jar.
 *
 * Returns `{ $c, unbound, classes }`. `unbound` is a list of named failures, so the loader
 * can refuse a jar by saying which symbol is missing rather than crashing somewhere later.
 */
function bind(emitted, { names, client, strict = true }) {
  const unbound = [];
  const bound = {};

  const take = (site, resolved) => {
    if (resolved.reason) {
      unbound.push({ site: site.id, kind: site.kind, owner: site.owner, name: site.name, desc: site.desc, reason: resolved.reason });
      // a bound-but-failing function keeps the failure at the call, with the symbol in it
      bound[site.id] = () => { throw new Error(`fabricjs: ${site.owner}.${site.name}${site.desc || ''} — ${resolved.reason}`); };
      return;
    }
    bound[site.id] = resolved.call;
  };

  for (const cls of emitted.classes || [emitted]) {
    (cls.sites || []).forEach(site => take(site, resolveSite(site, { names, client })));
    (cls.fieldSites || []).forEach(site => take(site, resolveField(site, { names, client })));
  }

  if (strict && unbound.length) {
    const first = unbound[0];
    throw new Error(`fabricjs: ${unbound.length} symbol(s) cannot be bound; first is ${first.owner}.${first.name}${first.desc || ''}: ${first.reason}`);
  }

  const classes = new Map();
  const $c = Object.assign(Object.create(null), bound, {
    /** the emitter's constructor and class registry */
    defineClass(name, superName, interfaces, fields, methods) {
      classes.set(name, { name, superName, interfaces, fields, methods });
    },
    alloc(owner) {
      const alias = names.classes && names.classes[String(owner).replace(/\//g, '.')];
      const made = alias && client.newObject ? client.newObject(alias) : null;
      if (!made) throw new Error(`fabricjs: cannot allocate ${owner} — not in the name table, or the client cannot make one`);
      return made;
    },
    isInstance(value, owner) {
      const alias = names.classes && names.classes[String(owner).replace(/\//g, '.')];
      return Boolean(alias && client.isInstance && client.isInstance(value, alias));
    },
    classRef(owner) {
      const alias = names.classes && names.classes[String(owner).replace(/\//g, '.')];
      return client.classRef ? client.classRef(alias) : alias;
    }
  });

  return { $c, unbound, classes };
}

/**
 * A best guess at TeaVM's shape, kept in one place so it can be corrected by evidence
 * instead of being spread through the loader.
 *
 * TeaVM compiles a class to a JavaScript object with its methods as properties and keeps
 * the class metadata in `$rt_metadata`; the alias the compiler chose for each method is
 * what names.json records. The honest statement is: this works when the client exposes
 * those aliases on the objects, and the first real build is what will say whether it does.
 */
function teavm(global, names) {
  const at = (obj, key) => {
    if (!obj) return null;
    const value = obj[key];
    return typeof value === 'function' ? value : null;
  };
  return {
    classAlias(name) { return (names.classes && names.classes[name]) || null; },
    staticMethod(alias, name, desc) {
      const cls = global[alias];
      const table = (names.staticMethods && names.staticMethods[`${alias}#${name}${desc}`]) || null;
      return at(cls, name) || (table ? at(cls, table) : null);
    },
    instanceMethod(alias, name, desc) {
      const proto = global[alias] && global[alias].prototype;
      const table = (names.instanceMethods && names.instanceMethods[`${name}${desc}`]) || null;
      return at(proto, name) || (table ? at(proto, table) : null);
    },
    constructor(alias) { return typeof global[alias] === 'function' ? global[alias] : null; },
    fieldGet(alias, name, isStatic) {
      const holder = isStatic ? global[alias] : global[alias] && global[alias].prototype;
      if (!holder) return null;
      return () => holder[name];
    },
    fieldSet(alias, name, isStatic) {
      const holder = isStatic ? global[alias] : global[alias] && global[alias].prototype;
      if (!holder) return null;
      return (self, value) => { (isStatic ? holder : self)[name] = isStatic ? value : value; };
    },
    newObject(alias) {
      const ctor = global[alias];
      return typeof ctor === 'function' ? new ctor() : null;
    },
    isInstance(value, alias) {
      const ctor = global[alias];
      return Boolean(ctor && value instanceof ctor);
    },
    classRef(alias) { return global[alias] || alias; }
  };
}

module.exports = { bind, resolveSite, resolveField, teavm, lookupKeys };
