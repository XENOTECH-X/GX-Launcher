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

/**
 * The handful of java.lang methods every class uses and no client needs to provide.
 *
 * A constructor's first instruction is `super.<init>()`; if that cannot bind, no object can
 * ever be made. These are not stubs standing in for the client — they are the parts of Java
 * that map onto JavaScript itself, and they are listed here so the mapping is visible.
 */
const JAVA = {
  'java.lang.Object.<init>()V': { call: () => undefined },
  'java.lang.Object.equals(Ljava/lang/Object;)Z': { call: (self, other) => self === other },
  'java.lang.Object.hashCode()I': { call: self => (self && self.__hash) || 0 },
  'java.lang.Object.toString()Ljava/lang/String;': { call: self => String(self) },
  'java.lang.Object.getClass()Ljava/lang/Class;': { call: self => self && self.$class },
  'java.lang.String.length()I': { call: self => String(self).length },
  'java.lang.String.equals(Ljava/lang/Object;)Z': { call: (self, other) => String(self) === String(other) },
  'java.lang.String.hashCode()I': { call: self => { let h = 0; const t = String(self); for (let i = 0; i < t.length; i++) h = (31 * h + t.charCodeAt(i)) | 0; return h; } },
  'java.lang.String.toString()Ljava/lang/String;': { call: self => String(self) },
  'java.lang.String.charAt(I)C': { call: (self, i) => String(self).charCodeAt(i) },
  'java.lang.String.isEmpty()Z': { call: self => String(self).length === 0 },
  'java.lang.Integer.valueOf(I)Ljava/lang/Integer;': { call: (self, n) => n | 0 },
  'java.lang.Integer.intValue()I': { call: self => self | 0 },
  'java.lang.Double.valueOf(D)Ljava/lang/Double;': { call: (self, d) => d },
  'java.lang.Double.intValue()I': { call: self => self | 0 },
  'java.lang.Boolean.valueOf(Z)Ljava/lang/Boolean;': { call: (self, b) => Boolean(b) },
  'java.lang.Boolean.booleanValue()Z': { call: self => Boolean(self) },
  'java.lang.Math.max(II)I': { call: (self, a, b) => Math.max(a, b) },
  'java.lang.Math.min(II)I': { call: (self, a, b) => Math.min(a, b) },
  'java.lang.Math.abs(I)I': { call: (self, a) => Math.abs(a) }
};

/**
 * Objects the loader itself hands to mixin code. A mixin handler's `Operation.call()` is an
 * interface call on an object this loader made, not on anything the client knows, so it is
 * answered by the object when its type says it is one of ours.
 */
const SHIMS = new Set([
  'com/llamalad7/mixinextras/injector/wrapoperation/Operation',
  'com/llamalad7/mixinextras/sugar/ref/LocalIntRef',
  'com/llamalad7/mixinextras/sugar/ref/LocalBooleanRef',
  'com/llamalad7/mixinextras/sugar/ref/LocalRef',
  'org/spongepowered/asm/mixin/injection/callback/CallbackInfo',
  'org/spongepowered/asm/mixin/injection/callback/CallbackInfoReturnable'
]);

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
function resolveSite(site, { names, client, own }) {
  const keys = lookupKeys(site);
  const java = JAVA[`${keys.owner}.${keys.method}`];
  if (java) return java;
  if (own && own.has(keys.owner)) {
    // the jar's own classes are JavaScript objects, so their calls are property lookups
    // emitted methods take the receiver as the first argument (it lands in local 0), so it
    // is passed both ways: as `this` and as arguments[0]
    return { call: (self, args) => {
      const fn = self && self[site.name];
      if (typeof fn !== 'function') throw new Error(`fabricjs: ${keys.owner}.${site.name} is not a method on the object`);
      return fn.call(self, self, ...(args || []));
    } };
  }
  const alias = (names.classes && names.classes[keys.owner]) || (SHIMS.has(site.owner) ? site.owner : null);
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
    /* an interface the loader implements itself: Operation.call(), LocalIntRef.get() and
     * the rest are answered by the object, because the object is the loader's */
    if (SHIMS.has(site.owner)) {
      return { call: (self, args) => {
        const fn = self && self[site.name];
        if (typeof fn !== 'function') {
          throw new Error(`fabricjs: ${site.owner.split('/').pop()}.${site.name} is not on the object the loader passed`);
        }
        return fn.apply(self, args || []);
      } };
    }
    if (site.owner === 'java/lang/Object' || site.owner.startsWith('java/')) {
      const java = JAVA[`${keys.owner}.${keys.method}`];
      if (java) return java;
    }
    const fn = client.instanceMethod && client.instanceMethod(alias, site.name, site.desc);
    if (!fn) return { reason: `${keys.owner}.${keys.method} is not an instance method in the client` };
    return { call: (self, args) => fn(self, ...args) };
  }

  return { reason: `unknown call kind ${site.kind}` };
}

function resolveField(site, { names, client, own }) {
  const keys = lookupKeys(site);
  const java = JAVA[`${keys.owner}.${keys.method}`];
  if (java) return java;
  if (own && own.has(keys.owner)) {
    return { call: (self, ...values) => (values.length
      ? (self[site.name] = values[0], values[0])
      : self[site.name]) };
  }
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
  // the jar's own classes are ours: their calls and fields are JavaScript properties
  const own = new Set((emitted.classes || [emitted]).map(c => String(c.name).replace(/\//g, '.')));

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
    (cls.sites || []).forEach(site => take(site, resolveSite(site, { names, client, own })));
    (cls.fieldSites || []).forEach(site => take(site, resolveField(site, { names, client, own })));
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
    /** Java's Objects.equals, near enough for a record component */
    eq(a, b) {
      if (a === b) return true;
      if (a == null || b == null) return false;
      if (typeof a === 'number' && typeof b === 'number') return a === b;
      return String(a) === String(b);
    },
    /** Java's hashCode for the value types a record component can hold */
    hash(value) {
      if (value == null) return 0;
      if (typeof value === 'number') return value | 0;
      if (typeof value === 'boolean') return value ? 1231 : 1237;
      if (typeof value === 'string') {
        let h = 0;
        for (let i = 0; i < value.length; i++) h = (31 * h + value.charCodeAt(i)) | 0;
        return h;
      }
      if (typeof value.hashCode === 'function') return value.hashCode() | 0;
      return 0;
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
