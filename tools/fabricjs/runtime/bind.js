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
 * `teavm()` below is that shape for a TeaVM bundle; receiver.js is where the object model is
 * stated, and it is the file to correct when a real build disagrees with it.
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
  /* a long arrives as a BigInt, so the box is the value and hashCode is the JVM's folding of
   * its two halves — mods use entity ids and seeds as map keys */
  'java.lang.Long.valueOf(J)Ljava/lang/Long;': { call: (self, v) => BigInt(v) },
  'java.lang.Long.longValue()J': { call: self => BigInt(self) },
  'java.lang.Long.hashCode()I': { call: self => Number(BigInt.asIntN(32, BigInt(self) ^ (BigInt(self) >> 32n))) },
  'java.lang.Long.compare(JJ)I': { call: (self, a, b) => (a < b ? -1 : a > b ? 1 : 0) },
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

const { receiver, fieldKey } = require('./receiver');
const { createDerived } = require('./derived');
const { served } = require('./served');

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
/**
 * The client's name for a member whose *class* the table does not carry.
 *
 * TeaVM names a method per descriptor, not per class: `size()I` has one JavaScript name in the
 * whole program, because a call site is resolved by looking the name up on the receiver. So a site
 * naming `java.util.List` does not need `java.util.List` in `classes` at all — it needs the name
 * `size()I` happens to have, which the table does carry whenever the client called that method
 * from anywhere.
 *
 * Without this, every interface a mod's own Java reaches for (`List.size()`, `Iterator.next()`,
 * `Map.put()`, `StringBuilder.append()`) was refused at the class line, and the count of unbound
 * sites was dominated by the JDK rather than by the game.
 */
function descriptorName(names, site, owner) {
  const desc = site.desc || '';
  if (!desc) return null;
  if (site.kind === 'static') {
    const table = names.staticMethods || {};
    const exact = table[`${owner}#${site.name}${desc}`];
    if (exact) return exact;
    /* no owner: accept a single answer rather than choose between two */
    const hits = Object.keys(table).filter(k => k.endsWith(`#${site.name}${desc}`)).map(k => table[k]);
    return new Set(hits).size === 1 ? [...new Set(hits)][0] : null;
  }
  return (names.instanceMethods || {})[`${site.name}${desc}`] || null;
}

/** one source-derived layer per name table: the arity indexes are built once, not per site */
const sourceLayers = new WeakMap();
function defaultDerived(names, client) {
  const key = names && typeof names === 'object' ? names : null;
  if (!key) return createDerived({ table: require('./derived-data'), names, client });
  let layer = sourceLayers.get(key);
  if (!layer) {
    layer = createDerived({ table: require('./derived-data'), names, client });
    sourceLayers.set(key, layer);
  }
  return layer;
}

/** a member of fabric-api is answered by the surface, not by the client */
const FABRIC = 'net.fabricmc.';

/**
 * What a call into fabric-api binds to.
 *
 * fabric-api is Java, and none of it was compiled into the client, so a site naming it has no
 * class to look up — which used to make every Fabric mod unbound at load, whatever the runtime
 * could answer for it. What answers now is the surface, by the same spelling the audit uses, and
 * only for a member the surface says it answers: an unknown member is still a refusal, named at
 * load time rather than thrown the first time the mod calls it.
 */
function fabricCall(site, keys, fabric) {
  const ref = `${keys.owner}#${site.name}${site.desc ? ' ' + site.desc : ''}`;
  const verdict = fabric.audit([ref]);
  if (!verdict.served.length && !verdict.pending.length) {
    const why = (verdict.refused[0] && verdict.refused[0].why) ||
      (verdict.unknown.length ? `${ref} is not part of the Fabric API this runtime knows, so it is refused rather than stubbed` : 'the runtime cannot answer it');
    return { reason: why };
  }
  if (verdict.pending.length) {
    /* answered, but the listener it feeds may never run: the call still has to work, and the
     * pending sentence is kept so a report can say what was parked */
    return { call: (self, args) => fabric.call(ref, ...(args || [])), pending: verdict.pending[0].why };
  }
  return { call: (self, args) => fabric.call(ref, ...(args || [])) };
}

function resolveSite(site, { names, client, own, accessors, fabric, derived }) {
  const keys = lookupKeys(site);
  /* what the game's source says a lost member does; built once per name table */
  const source = () => derived || defaultDerived(names, client);
  /* a member the runtime writes itself, because the client and the source both have nothing */
  const handed = () => served(site, { names, client, global: client && client.global });
  const java = JAVA[`${keys.owner}.${keys.method}`];
  if (java) return java;

  /* an accessor mixin's method is not on any object: it is a mapping to a field read, a field
   * write or a call to something that does exist. It is checked before the jar's own classes,
   * because the accessor interface *is* one of the jar's own classes and would otherwise be
   * looked for as a method on itself. */
  if (fabric && keys.owner.startsWith(FABRIC)) return fabricCall(site, keys, fabric);

  const accessor = accessors && accessors.calls && accessors.calls.get(`${keys.owner}#${keys.method}`);
  if (accessor) {
    if (accessor.kind === 'invoke') {
      const fn = client.instanceMethod && client.instanceMethod(accessor.alias, accessor.member, accessor.memberDesc, 'virtual');
      if (!fn) {
        const hand = handed();
        if (hand && hand.call) return hand;
        const viaSource = source().resolve(
          { kind: 'virtual', name: accessor.member, desc: accessor.memberDesc, owner: accessor.owner },
          accessor.owner, keys);
        if (viaSource) return viaSource;
        return { reason: `${keys.owner}.${keys.method} is an @Invoker for ${accessor.owner}#${accessor.member}, which the client does not answer` };
      }
      return { call: (self, args) => fn(self, ...(args || [])) };
    }
    if (accessor.kind === 'set') {
      const write = client.fieldSet && client.fieldSet(accessor.alias, accessor.member, false, { owner: accessor.owner });
      if (!write) return { reason: `${keys.owner}.${keys.method} is an @Accessor for ${accessor.owner}#${accessor.member}, which the client does not answer` };
      return { call: (self, args) => write(self, (args || [])[0]) };
    }
    const read = client.fieldGet && client.fieldGet(accessor.alias, accessor.member, false, { owner: accessor.owner });
    if (!read) return { reason: `${keys.owner}.${keys.method} is an @Accessor for ${accessor.owner}#${accessor.member}, which the client does not answer` };
    return { call: self => read(self) };
  }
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
  if (!alias) {
    /* a member the runtime writes itself does not need a class in the client: log4j is nowhere
     * in a game, and that is exactly why `getLogger` is served rather than looked up */
    const hand = handed();
    if (hand && hand.call) return hand;
    /* the class is missing, but the *method* may still have a name: one per descriptor, decided
     * by the whole program rather than by this owner */
    const key = site.kind === 'static' ? null : descriptorName(names, site, keys.owner);
    if (key) {
      const from = `descriptor name '${key}' for ${keys.method}, whose class ${keys.owner} the table does not carry`;
      return {
        call: (self, args) => {
          if (self == null) throw new Error(`fabricjs: ${keys.owner}.${keys.method} called on null`);
          const fn = self[key];
          if (typeof fn !== 'function') {
            throw new Error(`fabricjs: ${keys.owner}.${keys.method} — the receiver has no '${key}', so the name the table gives that descriptor is not on this object`);
          }
          return fn.apply(self, args || []);
        },
        from
      };
    }
    if (hand && hand.why) return { reason: hand.why };
    return { reason: `class ${keys.owner} is not in the name table` };
  }

  if (site.kind === 'lambda') {
    // the impl method is a static method on the mixin class itself
    const impl = client.staticMethod && client.staticMethod(alias, site.name, site.desc, { owner: keys.owner });
    if (!impl) return { reason: `lambda target ${keys.owner}.${keys.method} is not a static method of the client` };
    return { call: (self, captured) => (...args) => impl(...captured, ...args) };
  }

  if (site.kind === 'static') {
    const fn = client.staticMethod && client.staticMethod(alias, site.name, site.desc, { owner: keys.owner });
    if (!fn) {
      const hand = handed();
      if (hand && hand.call) return hand;
      const viaSource = source().resolve(site, keys.owner, keys);
      if (viaSource) return viaSource;
      if (hand && hand.why) return { reason: hand.why };
      return { reason: `${keys.owner}.${keys.method} is not a static method in the client` };
    }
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
      /* a JDK member is not in `classes` (the compiler never emitted a class for java.util.List),
       * but its *name* is in the table whenever the client called that method from anywhere --
       * `size()I` has one name in the whole program. Looking it up here is what turns the JDK
       * surface from 793 refused sites into calls. */
      const named = alias ? null : descriptorName(names, site, keys.owner);
      if (named) {
        return {
          call: (self, args) => {
            if (self == null) throw new Error(`fabricjs: ${keys.owner}.${keys.method} called on null`);
            const fn = self[named];
            if (typeof fn !== 'function') {
              throw new Error(`fabricjs: ${keys.owner}.${keys.method} — the receiver has no '${named}', so the table's name for that descriptor is not on this object`);
            }
            return fn.apply(self, args || []);
          },
          from: `descriptor name '${named}' for ${keys.method}, whose class the table does not carry`
        };
      }
    }
    const fn = client.instanceMethod && client.instanceMethod(alias, site.name, site.desc, site.kind);
    if (!fn) {
      /* the table lost it; the runtime's own table goes first, then the game's source */
      const hand = handed();
      if (hand && hand.call) return hand;
      const viaSource = source().resolve(site, keys.owner, keys);
      if (viaSource) return viaSource;
      if (hand && hand.why) return { reason: hand.why };
      return { reason: `${keys.owner}.${keys.method} is not an instance method in the client` };
    }
    return { call: (self, args) => fn(self, ...args) };
  }

  return { reason: `unknown call kind ${site.kind}` };
}

function resolveField(site, { names, client, own, fabric }) {
  const keys = lookupKeys(site);
  if (fabric && keys.owner.startsWith(FABRIC)) {
    const ref = `${keys.owner}#${site.name}`;
    const verdict = fabric.audit([ref]);
    if (!verdict.served.length && !verdict.pending.length) {
      const why = (verdict.refused[0] && verdict.refused[0].why) ||
        `${ref} is not part of the Fabric API this runtime knows, so it is refused rather than stubbed`;
      return { reason: why };
    }
    return { call: (self, ...values) => fabric.field(ref) };
  }
  const java = JAVA[`${keys.owner}.${keys.method}`];
  if (java) return java;
  if (own && own.has(keys.owner)) {
    return { call: (self, ...values) => (values.length
      ? (self[site.name] = values[0], values[0])
      : self[site.name]) };
  }
  const alias = names.classes && names.classes[keys.owner];
  if (!alias) {
    /* fields are named per program too, so a field of a class the table does not carry is still
     * readable when the field's own name is in the table */
    const key = fieldKey(names, site.name);
    if (key && site.kind !== 'static') {
      return {
        call: (self, ...values) => {
          if (self == null) return undefined;
          if (values.length) { self[key] = values[0]; return values[0]; }
          return self[key];
        },
        from: `field name '${key}' for ${keys.owner}.${site.name}, whose class the table does not carry`
      };
    }
    return { reason: `class ${keys.owner} is not in the name table` };
  }

  if (site.kind === 'static') {
    const get = client.fieldGet && client.fieldGet(alias, site.name, true, { owner: keys.owner });
    const set = client.fieldSet && client.fieldSet(alias, site.name, true, { owner: keys.owner });
    if (!get) return { reason: `static field ${keys.owner}.${site.name} is not reachable in the client` };
    return { call: (...args) => (args.length ? (set && set(args[0]), args[0]) : get()) };
  }

  const get = client.fieldGet && client.fieldGet(alias, site.name, false, { owner: keys.owner });
  const set = client.fieldSet && client.fieldSet(alias, site.name, false, { owner: keys.owner });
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
function bind(emitted, { names, client, strict = true, accessors = null, fabric = null, derived = null }) {
  const unbound = [];
  const bound = {};
  /* the source-derived layer: bodies the compiler inlined away, read from the game's own source */
  const source = defaultDerived(names, client);
  const fromSource = [];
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
    if (resolved.from) fromSource.push({ site: site.id, owner: site.owner, name: site.name, desc: site.desc, from: resolved.from });
  };

  for (const cls of emitted.classes || [emitted]) {
    (cls.sites || []).forEach(site => take(site, resolveSite(site, { names, client, own, accessors, fabric, derived: source })));
    (cls.fieldSites || []).forEach(site => take(site, resolveField(site, { names, client, own, fabric })));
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

  return { $c, unbound, classes, fromSource, derived: source.stats() };
}

/**
 * The client adapter `bind()` wants, built on top of receiver.js.
 *
 * The guess that used to live here has moved: receiver.js states how TeaVM actually names and
 * stores methods and fields, and says where it is unverified. This function is only the
 * handover, so `bind(..., { client: teavm(window, names) })` keeps working unchanged.
 */
function teavm(global, names) {
  return receiver({ global, names });
}

module.exports = { bind, resolveSite, resolveField, teavm, lookupKeys, receiver, defaultDerived };
