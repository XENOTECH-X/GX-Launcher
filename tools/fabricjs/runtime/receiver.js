/* The receiver: how a call from a mod's code reaches an object the client made.
 *
 * bind.js knows *what* a site wants (`net/minecraft/world/item/ItemStack#getCount()I`); this
 * file knows how TeaVM laid that out in JavaScript. The two facts it needs are both recorded
 * by the build, and both are unusual enough to say out loud:
 *
 *   methods are named per descriptor, not per class. TeaVM gives `method_1551()V` one
 *   JavaScript name for the whole program (`a`), because a call site is resolved by looking the
 *   name up on the object — the receiver's class decides which body runs, the name does not
 *   distinguish owners. So an instance method is `obj[$names.instanceMethods['method_1551()V']]`
 *   and an *inherited* one is found by walking the prototype chain, which the property lookup
 *   already does.
 *
 *   fields are renamed the same way but live on the object, not on the prototype. Reading
 *   `Owner.prototype[a]` therefore always answers `undefined` for a field, which is the mistake
 *   this file exists to not make. Statics live on the class object.
 *
 * Everything else follows from those two. A symbol that cannot be resolved is recorded by
 * name and answered with `null`, never with a function that would return `undefined`.
 *
 * `bind.teavm()` used to carry a guess at this shape inline. It now delegates here, so there is
 * one description of the client's object model instead of two that can drift.
 */

/** the class object TeaVM emitted for a Java class, or null */
function classObject(global, names, javaName) {
  const alias = names.classes && names.classes[javaName];
  if (!alias) return null;
  const cls = global[alias];
  return cls === undefined ? null : cls;
}

/** the property to read on a receiver for `name desc`, or null when the table has no answer */
function methodKey(names, name, desc) {
  const table = names.instanceMethods || {};
  const byDesc = table[`${name}${desc || ''}`];
  if (byDesc) return byDesc;
  if (desc) {
    const byName = table[name];
    if (byName) return byName;
  }
  return null;
}

/** the property to read for an instance field, or null */
function fieldKey(names, name) {
  const table = names.instanceFields || {};
  return table[name] || null;
}

/** the property to read on the class object for a static field, or null */
function staticFieldKey(names, javaName, name) {
  const table = names.staticFields || {};
  if (javaName && table[`${javaName}#${name}`]) return table[`${javaName}#${name}`];
  /* the owner was not handed over: accept a unique match rather than guess between two */
  const hits = Object.keys(table).filter(k => k.endsWith(`#${name}`)).map(k => table[k]);
  return hits.length === 1 ? hits[0] : null;
}

const onChain = (obj, key) => Boolean(obj) && typeof obj[key] === 'function';

/**
 * Build a receiver for one loaded client.
 *
 *   const client = receiver({ global: window, names });
 *   client.instanceMethod('nmc_Minecraft', 'method_1551', '()V')  -> (self, ...args) => …
 *
 * `global` is read at call time for statics, so a class captured before the client finished
 * evaluating is still found once it exists. `misses` is the list of symbols that could not be
 * answered, in the order they were asked for — the loader reports those by name.
 */
function receiver(options = {}) {
  const global = options.global || (typeof globalThis !== 'undefined' ? globalThis : {});
  const names = options.names || {};
  const log = options.log || (() => {});
  const misses = [];
  const miss = (symbol, reason) => {
    misses.push({ symbol, reason });
    log(`fabricjs: ${symbol} — ${reason}`);
    return null;
  };

  const classes = names.classes || {};

  return {
    misses,
    /** the object the client defined its classes on: a served member may need it */
    global,
    /** the client's name for a Java class — what a site's owner maps onto */
    classAlias(javaName) {
      return classes[javaName] || null;
    },

    /**
     * A static method. The class object and the property are looked up on each call, because
     * `bind()` runs while the bundle is still being assembled.
     */
    staticMethod(alias, name, desc, context) {
      if (!alias) return miss(`${name}${desc || ''}`, 'the site names a class the table does not have');
      const at = global[alias];
      if (at === undefined) return miss(`${alias}#${name}${desc || ''}`, 'the client emitted no class under that name');
      /* statics are keyed by the class's Java name, because a class is the only thing that can
       * own one — the alias is not in the table's key */
      const table = names.staticMethods || {};
      const owner = (context && context.owner) || null;
      const key = (owner && table[`${owner}#${name}${desc || ''}`])
        || table[`${alias}#${name}${desc || ''}`]
        || name;
      if (!onChain(at, key)) return miss(`${alias}#${name}${desc || ''}`, `the class has no static ${key}`);
      return (...args) => at[key](...args);
    },

    /**
     * An instance method. `kind` is the emit site's kind: an `interface` owner has no class
     * object in the bundle (nothing is emitted for an interface), so the only honest check is
     * against the receiver, at the moment of the call.
     */
    instanceMethod(alias, name, desc, kind) {
      const symbol = `${alias || '?'}.${name}${desc || ''}`;
      /* the name the build recorded for this descriptor, if it recorded one */
      const recorded = methodKey(names, name, desc);
      const key = recorded || name;
      const proto = alias && global[alias] && global[alias].prototype;
      /* A recorded name is used even when the class alias's own prototype does not carry it: the
       * name is per descriptor, not per class, so it lives on whichever class implements the
       * method (ArrayList's prototype, not List's). The call still checks the receiver, and a
       * receiver without the property fails there with the property in the message. Only a name
       * the table never recorded is refused here, because that one would be a property nobody
       * named. */
      if (!recorded && kind !== 'interface' && proto && !onChain(proto, key)) {
        return miss(symbol, `no property ${key} on ${alias}.prototype, and the table has no other name for ${name}`);
      }
      return (self, ...args) => {
        if (self == null) throw new Error(`fabricjs: cannot call ${symbol} on null`);
        const fn = self[key];
        if (typeof fn !== 'function') {
          throw new Error(`fabricjs: ${symbol} — the receiver has no ${key} (a null, a primitive, or a name the table did not record)`);
        }
        return fn.apply(self, args);
      };
    },

    /**
     * A field. The getter takes the object; the setter takes it and the value, and answers the
     * value it stored, which is what an emitted `putfield` leaves on the stack.
     */
    fieldGet(alias, name, isStatic, context) {
      const owner = (context && context.owner) || null;
      if (isStatic) {
        const key = staticFieldKey(names, owner, name);
        if (!key) return miss(`${owner || alias}#${name}`, 'the table has no static field by that name');
        return () => global[alias] && global[alias][key];
      }
      const key = fieldKey(names, name) || name;
      return self => (self == null ? undefined : self[key]);
    },

    fieldSet(alias, name, isStatic, context) {
      const owner = (context && context.owner) || null;
      if (isStatic) {
        const key = staticFieldKey(names, owner, name);
        if (!key) return miss(`${owner || alias}#${name}`, 'the table has no static field by that name');
        return (self, value) => {
          const at = global[alias];
          if (at) at[key] = value;
          return value;
        };
      }
      const key = fieldKey(names, name) || name;
      return (self, value) => {
        if (self != null) self[key] = value;
        return value;
      };
    },

    /**
     * A fresh object of a client class.
     *
     * TeaVM compiles a class to a function whose prototype holds the methods, so `new C()` is
     * an allocation without a constructor — exactly what `$c.alloc` wants when a mod only needs
     * somewhere to put fields. Running the Java constructor is a separate call on the object.
     */
    newObject(alias) {
      const ctor = alias && global[alias];
      if (typeof ctor !== 'function') return miss(`${alias}`, 'the client emitted no constructor under that name');
      return new ctor();
    },

    /** the constructor function, for code that wants to make one itself */
    constructor(alias) {
      const ctor = alias && global[alias];
      return typeof ctor === 'function' ? ctor : null;
    },

    isInstance(value, alias) {
      const ctor = alias && global[alias];
      if (!ctor || value == null) return false;
      if (typeof ctor !== 'function') return false;
      return value instanceof ctor || value.$cls === ctor || value.constructor === ctor;
    },

    classRef(alias) {
      return (alias && global[alias]) || alias;
    },

    /** what the receiver was asked for and could not answer — the loader's report */
    describe() {
      return { misses: misses.slice(), classes: Object.keys(classes).length };
    }
  };
}

module.exports = { receiver, classObject, methodKey, fieldKey, staticFieldKey };
