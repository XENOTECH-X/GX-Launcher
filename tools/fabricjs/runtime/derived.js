/* Answering a member the name table lost, from what the game's source says it does.
 *
 * The compiler names a method only where the program calls it. A one-line getter is inlined into
 * its caller and never emitted; a record's accessor is never emitted at all; an overload nobody
 * calls is dropped. So a jar calling `Hud.getGuiTicks()` is told the client has no such method,
 * while the client is holding `tickCount` and the source says `return this.tickCount;`.
 *
 * `loader/derive.js` reads the game's source and writes those bodies down as data:
 *
 *   get field            `return this.tickCount;`
 *   set field            `this.saturation = value;`
 *   call sibling         `this.blit(…, -1);`      — an overload that does exist
 *
 * This turns one of those into a call into the live client, so the missing name stops being a
 * wall. It answers only shapes the source decides outright: no local variables, no branches, no
 * loops. A guessed body that returns the wrong number would be worse than a refusal.
 *
 * Three things make the lookup wider than a single class, because the source is a class tree and
 * the client's objects are instances of it:
 *
 *   - a member may be inherited (`ServerPlayer#getFoodData` is `Player`'s), so the supertypes are
 *     walked, and the reason says which class actually answered;
 *   - an overload is not named by the table, so a sibling call is found by *name and arity*
 *     among the table's descriptors — and refused if two overloads of that arity disagree;
 *   - a field is found through the table's field names, falling back to the Java name, because
 *     some fields keep it.
 */

const { methodKey, fieldKey } = require('./receiver');
const { JAVA } = require('./jdk');

/** how many arguments a JVM descriptor takes: `(Lfoo;I[BI)V` is 4 */
function descriptorArity(desc) {
  const text = String(desc || '');
  const open = text.indexOf('(');
  const close = text.indexOf(')');
  if (open < 0 || close < open) return null;
  const params = text.slice(open + 1, close);
  let n = 0;
  for (let i = 0; i < params.length; i++) {
    const ch = params[i];
    if (ch === '[') continue;
    if (ch === 'L') { while (i < params.length && params[i] !== ';') i++; n++; continue; }
    n++;
  }
  return n;
}

/**
 * The alias for `name` with `n` arguments, from a per-descriptor table.
 *
 * Two overloads of the same arity get different JavaScript names, and the table does not say
 * which one a call means, so more than one answer is a refusal — `{ambiguous: [...]}` — not a
 * guess.
 */
function arityIndex(table) {
  const byArity = new Map();
  for (const [key, alias] of Object.entries(table || {})) {
    const m = /^([^(]+)\((.*)\)(.+)$/.exec(key);
    const name = m ? m[1] : key;
    const n = m ? descriptorArity(`(${m[2]})V`) : null;
    if (n == null) continue;
    const at = `${name}/${n}`;
    const list = byArity.get(at) || new Map();
    list.set(key, alias);
    byArity.set(at, list);
  }
  return byArity;
}

/** a cast the source wrote in front of a delegated call: `(int)Math.floor(v)` */
function castOf(value, cast) {
  if (!cast) return value;
  if (cast === 'long') return BigInt(Math.trunc(Number(value)));
  if (cast === 'float' || cast === 'double') return Number(value);
  return Math.trunc(Number(value));
}

/** the runtime's own entry for `owner.name` with that many arguments, if it has one */
function javaStatic(ownerDot, name, arity) {
  for (const [key, fn] of Object.entries(JAVA)) {
    if (!key.startsWith(`${ownerDot}.${name}(`)) continue;
    if (descriptorArity(key.slice(ownerDot.length + 1 + name.length)) === arity) return fn;
  }
  return null;
}

function uniqueAlias(list) {
  if (!list) return { alias: null, reason: 'no overload' };
  const aliases = new Set([...list.values()]);
  if (aliases.size === 1) return { alias: [...aliases][0], key: [...list.keys()][0] };
  return { alias: null, reason: `${[...list.keys()].join(', ')} all take that many arguments` };
}

function createDerived(options = {}) {
  const table = options.table || {};
  const names = options.names || {};
  const client = options.client || null;
  const bodies = table.bodies || {};
  const parents = table.parents || {};
  const instances = arityIndex(names.instanceMethods);
  const statics = arityIndex(names.staticMethods);
  const answered = [];
  const refused = [];

  /** the body for `owner#name/arity`, walking supertypes; answers where it was found */
  function bodyFor(owner, name, arity, seen = new Set()) {
    const key = `${owner}#${name}/${arity}`;
    if (seen.has(key)) return null;
    seen.add(key);
    if (bodies[key]) return { body: bodies[key], owner };
    for (const parent of parents[owner] || []) {
      const found = bodyFor(parent, name, arity, seen);
      if (found) return found;
    }
    return null;
  }

  /**
   * The field a `getX`/`isX`/`setX` name is about, when the table knows the field but the source
   * has nothing to say — a class outside the pinned tree, or a getter whose body is not one line.
   * Only a field the table already carries is used: this narrows a name, it does not invent one.
   */
  function fieldByName(name) {
    const match = /^(get|is|has|set)([A-Z_].*)$/.exec(name);
    if (!match) return null;
    const bare = match[2][0].toLowerCase() + match[2].slice(1);
    const fields = names.instanceFields || {};
    for (const candidate of [bare, name.slice(match[1].length)]) {
      /* the table's key, and the JavaScript property it maps to (the two differ: `bar` is `a1`) */
      const key = Object.keys(fields).find(k => k === candidate || k.split(':')[0] === candidate);
      if (key) return { field: candidate, key: fields[key] || candidate };
    }
    return null;
  }

  /** the JavaScript alias for a class, spelled the table's way (dots) */
  const aliasOf = owner => (names.classes && (names.classes[owner] || names.classes[String(owner).replace(/\//g, '.')])) || null;

  const dot = owner => String(owner || '').replace(/\//g, '.');

  /** a call into the client for one shape, or null with the reason in `why` */
  function build(owner, site) {
    const arity = site.desc ? descriptorArity(site.desc) : null;
    const found = bodyFor(owner, site.name, arity == null ? 0 : arity);
    if (!found) return null;
    const { body } = found;
    const alias = aliasOf(owner) || aliasOf(found.owner);
    const from = `${found.owner}#${site.name}${site.desc || ''} (source: ${body.op}` +
      `${body.field ? ` ${body.field}` : ''}${body.op === 'call' ? ` ${body.name}` : ''})`;

    if (body.op === 'get') {
      if (body.static) {
        const get = client && client.fieldGet && client.fieldGet(alias, body.field, true, { owner: dot(found.owner) });
        if (!get) return null;
        return { call: () => get(), from };
      }
      return {
        call: self => {
          if (self == null) throw new Error(`fabricjs: ${found.owner}#${site.name} read on null`);
          const key = (names.instanceFields && names.instanceFields[body.field]) || body.field;
          const value = self[key];
          if (value === undefined) {
            throw new Error(`fabricjs: ${found.owner}#${site.name} is ${found.owner}#${body.field} and the object has no ${key}`);
          }
          return value;
        },
        from
      };
    }

    if (body.op === 'set') {
      return {
        call: (self, args) => {
          if (self == null) throw new Error(`fabricjs: ${found.owner}#${site.name} written on null`);
          const key = (names.instanceFields && names.instanceFields[body.field]) || body.field;
          const value = (args || [])[body.from || 0];
          self[key] = value;
          return value;
        },
        from: `${from} <- argument ${body.from || 0}`
      };
    }

    if (body.op === 'static') {
      /* `return (int)Math.floor(v);` — answer it from the runtime's own JDK table when the class it
       * names is one of those, and otherwise from a static the client does carry. */
      const targetArity = body.args.length;
      const values = body.args.map(a => ('param' in a ? { param: a.param } : { value: a.value }));
      const pickArgs = args => values.map(a => ('param' in a ? (args || [])[a.param] : a.value));
      const from = `${found.owner}#${site.name}${site.desc || ''} (source: ${dot(body.owner)}.${body.name}` +
        `${body.cast ? ` cast to ${body.cast}` : ''})`;

      const mine = javaStatic(dot(body.owner), body.name, targetArity);
      if (mine) {
        return { call: (self, args) => castOf(mine(undefined, ...pickArgs(args)), body.cast), from };
      }
      const pick = uniqueAlias(statics.get(`${body.name}/${targetArity}`));
      const targetAlias = aliasOf(dot(body.owner)) || aliasOf(body.owner);
      if (pick.alias && pick.key && targetAlias && client && client.staticMethod) {
        const key = pick.key;                       /* `name(desc)return` */
        const desc = key.slice(body.name.length);
        const call = client.staticMethod(targetAlias, body.name, desc, { owner: dot(body.owner) });
        if (call) return { call: (self, args) => castOf(call(...pickArgs(args)), body.cast), from };
      }
      refused.push({ owner: found.owner, name: site.name,
        why: `delegates to ${dot(body.owner)}.${body.name}/${targetArity}, which neither the runtime nor the client answers` });
      return null;
    }

    if (body.op === 'call') {
      /* the sibling overload this one hands off to — found by name and arity, never guessed */
      const targetArity = body.args.length;
      const pick = uniqueAlias((site.kind === 'static' ? statics : instances).get(`${body.name}/${targetArity}`));
      const fallbackKey = methodKey(names, body.name, null);
      const targetAlias = pick.alias || (pick.key ? null : fallbackKey);
      if (!targetAlias) {
        refused.push({ owner: found.owner, name: site.name, why: `delegates to ${body.name}/${targetArity}, ${pick.alias === null && pick.reason ? pick.reason : 'which the table has no name for'}` });
        return null;
      }
      const mapped = body.args.map(a => ('param' in a ? { param: a.param } : { value: a.value }));
      if (site.kind === 'static') {
        const at = client && client.classAlias && client.classAlias(dot(found.owner));
        if (!at) return null;
        return {
          call: (self, args) => {
            const callArgs = mapped.map(a => ('param' in a ? (args || [])[a.param] : a.value));
            return client.staticMethod(at, body.name, null, { owner: dot(found.owner) })(...callArgs);
          },
          from
        };
      }
      return {
        call: (self, args) => {
          const callArgs = mapped.map(a => ('param' in a ? (args || [])[a.param] : a.value));
          const fn = self && self[targetAlias];
          if (typeof fn !== 'function') {
            throw new Error(`fabricjs: ${found.owner}#${site.name} delegates to ${body.name}/${targetArity}, and the receiver has no ${targetAlias}`);
          }
          return fn.apply(self, callArgs);
        },
        from
      };
    }

    return null;
  }

  return {
    /** the body the source gives, for a report or a test */
    bodyFor,
    /** how a site resolves: `{call, from}` or `{why}` */
    resolve(site, owner, keys) {
      const ownerSlash = String(owner || '').replace(/\./g, '/');
      const ownerDot = String(owner || '').replace(/\//g, '.');
      for (const candidate of [ownerDot, ownerSlash]) {
        const built = build(candidate, site);
        if (built) { answered.push({ owner: candidate, name: site.name, desc: site.desc, from: built.from }); return built; }
      }
      /* the source has nothing; the table may still carry the field the name is about */
      const field = fieldByName(site.name);
      if (field && aliasOf(ownerDot)) {
        const isSet = /^set/.test(site.name);
        const from = `${ownerDot}#${site.name}${site.desc || ''} (by name: ${isSet ? 'write' : 'read'} ${field.field})`;
        answered.push({ owner: ownerDot, name: site.name, desc: site.desc, from });
        if (isSet) {
          return { call: (self, args) => { if (self == null) return undefined; self[field.key] = (args || [])[0]; return (args || [])[0]; }, from };
        }
        return {
          call: self => {
            if (self == null) throw new Error(`fabricjs: ${ownerDot}#${site.name} read on null`);
            const value = self[field.key];
            if (value === undefined) {
              throw new Error(`fabricjs: ${ownerDot}#${site.name} is ${field.field} by name, and the object has no ${field.key}`);
            }
            return value;
          },
          from
        };
      }

      const key = `${ownerSlash}#${site.name}/${site.desc ? descriptorArity(site.desc) : 0}`;
      refused.push({ owner: ownerDot, name: site.name, why: bodies[key] ? 'the body it has is not derivable' : 'the source says nothing decidable' });
      return null;
    },
    stats() {
      return { answered: answered.slice(), refused: refused.slice(), bodies: Object.keys(bodies).length };
    }
  };
}

module.exports = { createDerived, descriptorArity, arityIndex, uniqueAlias };
