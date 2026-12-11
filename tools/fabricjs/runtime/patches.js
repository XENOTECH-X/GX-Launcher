/* Method-level hooks: the whole method, replaced or surrounded.
 *
 * A call-site splice edits the text of one call before the client runs. This is the other half:
 * `@Inject` at `HEAD` or `RETURN`, and `@Overwrite`, address the *method*, and there is no text
 * to edit — but there is something better. A TeaVM bundle calls a method by looking its alias up
 * on the object (`this[a3]`), so replacing that property replaces every call to it, however it
 * was compiled, with no dispatcher and no per-call cost beyond the wrapper that was asked for.
 *
 *   const verdict = verdict(handler, names);          // which alias, which property, which mode
 *   install({ global, target, wrapperFor: wrapper(handler, shape, body, target) });
 *
 * The wrapper is installed once the client is up, and the original is kept so the handler can
 * call through. Three contracts live here, all decided by shape.js:
 *
 *   @Inject at HEAD      handler runs first, then the body; cancelling skips the body
 *   @Inject at RETURN    the body runs, then the handler, which sees the value in a
 *                        CallbackInfoReturnable if it asks for one
 *   @Overwrite           the handler *is* the body
 *
 * Every wrapper has the same JavaScript shape as the method it replaces — the same `this`, the
 * same arguments, the same return — so nothing above it can tell the difference.
 */

const { paramsOf, callShape, callbackInfo, defaultOf, returnOf, modifyReturnShape } = require('./shape');

/* the annotation points that address a method rather than a call inside it */
const METHOD_POINTS = new Set(['HEAD', 'RETURN', 'TAIL']);

const INSTANCE = 'instance';
const STATIC = 'static';

/** the return type of the method a target descriptor describes */
const returnTypeOf = target => returnOf({ callee: `x${target.desc}` });

/**
 * Which property of which class object a handler is talking about.
 *
 * The mixin says the target class (`@Mixin(InGameHud.class)`) and the method (`method =
 * "renderFood"`, or `"renderFood(F)V"`). The name table says the alias of the class and the
 * property of the method, keyed by descriptor. An `@Overwrite` has no `method =`: its handler is
 * named after the target and copies its signature (with the instance optionally in front), so
 * its own name and descriptor say the same thing.
 *
 * A name with several overloads in the table is resolved by the descriptor the mixin gave; if
 * that still leaves a choice, it is refused rather than guessed at.
 *
 * Returns `{ ok, owner, alias, key, kind, desc }` or `{ ok: false, why }`.
 */
function resolve(handler, names) {
  if (!names || !names.classes) return { ok: false, why: 'there is no name table to ask' };
  const instanceTable = names.instanceMethods || {};
  const staticTable = names.staticMethods || {};

  const owners = (handler.targets || []).slice();
  if (!owners.length) return { ok: false, why: 'the mixin names no target class' };

  const written = String(handler.methodRef || handler.target || '').trim();
  /* `render`, `render(F)V`, and also the whole `create(Lfoo;)Lbar;` a MixinExtras target
   * sometimes writes: the descriptor includes its return type, and a name table is keyed that way */
  const named = /^([^(\s]+)\s*(\([^)]*\)[^\s]*)?$/.exec(written);
  if (!named) return { ok: false, why: `cannot read the target method from "${written}"` };
  const name = named[1];

  /* the descriptors this handler will accept for the name it gave */
  const wanted = [];
  if (named[2]) wanted.push(named[2]);
  if (handler.injector === 'Overwrite' && handler.desc) {
    const ret = handler.desc.slice(handler.desc.lastIndexOf(')') + 1);
    const params = paramsOf(handler.desc);
    wanted.push(handler.desc);
    if (params.length) wanted.push('(' + params.slice(1).join('') + ')' + ret);
  }

  for (const dotted of owners) {
    const alias = names.classes[dotted];
    if (!alias) continue;

    const overloads = Object.keys(instanceTable).filter(k => k.startsWith(name + '('));
    const matching = wanted.length ? overloads.filter(k => wanted.includes(k.slice(name.length))) : overloads;
    if (matching.length === 1) {
      return { ok: true, owner: dotted, alias, key: instanceTable[matching[0]], kind: INSTANCE, desc: matching[0].slice(name.length) };
    }
    if (matching.length > 1) {
      return {
        ok: false,
        why: `${dotted}.${name} has ${matching.length} overloads that fit and the mixin does not say which`
      };
    }
    if (overloads.length) {
      return { ok: false, why: `${dotted}.${name} has no overload matching ${wanted.join(' or ')}` };
    }

    const statics = Object.keys(staticTable).filter(k => k.endsWith(`#${name}`) || k.includes(`#${name}(`));
    const staticMatch = wanted.length ? statics.filter(k => wanted.includes(k.slice(k.indexOf('#') + 1 + name.length))) : statics;
    if (staticMatch.length === 1) {
      return {
        ok: true, owner: dotted, alias, key: staticTable[staticMatch[0]], kind: STATIC,
        desc: staticMatch[0].slice(staticMatch[0].indexOf('#') + 1 + name.length)
      };
    }
  }
  return { ok: false, why: `${owners.join(', ')}.${name} is not in the name table` };
}

/**
 * How a handler's parameters line up with the method it patches.
 *
 * A method offers exactly what a call site offers — its instance (unless it is static), then its
 * arguments — so the same rule applies, including "a handler may ask for fewer". At RETURN the
 * value the method computed is offered to a `CallbackInfoReturnable`, which is where Mixin puts
 * it too.
 */
function shapeOf(handler, target) {
  const args = paramsOf(target.desc);
  const self = target.kind === STATIC ? null : `L${String(target.owner).replace(/\./g, '/')};`;
  const shape = callShape(handler.desc, args.length, { self, args });
  if (shape.reason) return shape;
  if (handler.injector === 'Overwrite') {
    /* an overwrite is the method itself: same arguments, no callback, its own return value */
    if (shape.mode !== 'wrap' || shape.wantsOperation) {
      return { reason: 'an @Overwrite takes the method\'s own arguments and returns its value, with no Operation and no CallbackInfo' };
    }
    return { ...shape, mode: 'overwrite' };
  }
  return shape;
}

/**
 * The wrapper for one handler.
 *
 * Returns a function of the original method: given it, the wrapper that replaces it. The
 * original never escapes into module scope, so two hooks on one method, or a page rebuilt from
 * the same module, cannot capture each other's copy.
 */
function wrapper(handler, shape, body, target) {
  const returnType = returnTypeOf(target);
  const picksOf = offered => (shape.picks || offered.map((_, i) => i)).map(i => offered[i]);

  if (shape.mode === 'modifyReturn') {
    /* the body runs, and what the handler answers is what the method answers */
    return original => function (...args) {
      const value = original.apply(this, args);
      return body(...(shape.takesSelf ? [this, this, value] : [this, value]));
    };
  }

  if (shape.mode === 'overwrite') {
    return original => function (...args) {
      const offered = target.kind === STATIC ? args : [this, ...args];
      return body(...picksOf(offered));
    };
  }

  if (!shape.wantsCallback) {
    throw new Error('a method-level @Inject needs a CallbackInfo to be told what to do');
  }
  const returnable = shape.wantsCallback === 'returnable';
  const atReturn = String(handler.at || '').toUpperCase() !== 'HEAD';
  if (returnable && returnType === 'V') {
    throw new Error('a CallbackInfoReturnable needs a method that returns something, and this one is void');
  }
  if (!returnable && returnType !== 'V' && !atReturn) {
    throw new Error(`a CallbackInfo can only cancel a void method, and this one returns ${returnType}`);
  }

  if (!atReturn) {
    /* HEAD: the handler runs first and may cancel the body */
    return original => function (...args) {
      const offered = target.kind === STATIC ? args : [this, ...args];
      const ci = callbackInfo(returnable);
      body(...picksOf(offered), ci);
      if (ci.isCancelled()) return returnable && ci.value !== undefined ? ci.value : defaultOf(returnType);
      return original.apply(this, args);
    };
  }

  /* RETURN / TAIL: the body runs, then the handler sees the value it computed */
  return original => function (...args) {
    const value = original.apply(this, args);
    const offered = target.kind === STATIC ? args : [this, ...args];
    const ci = callbackInfo(returnable);
    ci.value = value;
    body(...picksOf(offered), ci);
    /* Mixin ignores setReturnValue at RETURN; honouring it is the only thing a handler that
     * asked for a Returnable can do with the value here, and doing it is visible in the report */
    if (returnable && ci.cancelled) return ci.value;
    return value;
  };
}

/**
 * Install a method hook.
 *
 * `wrapperFor(original)` returns the function that replaces the method. Returns
 * `{ ok, target, remove() }` — a hook has to be removable, or a page cannot be rebuilt.
 */
function install(options) {
  const { global, target } = options;
  const holder = target.kind === STATIC
    ? global[target.alias]
    : global[target.alias] && global[target.alias].prototype;
  if (!holder) return { ok: false, why: `the client emitted no ${target.alias}` };

  const original = holder[target.key];
  if (typeof original !== 'function') {
    return { ok: false, why: `${target.alias} has no ${target.key} to hook (the table said it would)` };
  }
  const replacement = options.wrapperFor(original, target);
  if (typeof replacement !== 'function') return { ok: false, why: 'the wrapper is not a function' };

  replacement.$original = original;
  holder[target.key] = replacement;
  return {
    ok: true,
    target,
    remove() {
      if (holder[target.key] !== replacement) {
        throw new Error(`fabricjs: ${target.alias}.${target.key} was replaced under this hook; not restoring over it`);
      }
      holder[target.key] = original;
    }
  };
}

/**
 * The verdict a report asks for: can this handler be wrapped around the method it names?
 *
 * The same function boot() uses, so a report cannot promise a hook the page would refuse.
 */
function verdict(handler, names) {
  if (handler.injector === 'Overwrite') {
    /* still has to be found in the table, which the lookup below does */
  } else if (handler.injector === 'ModifyReturnValue') {
    /* method-level, like an @Inject at RETURN, but the value is a parameter and a return */
  } else if (handler.injector !== 'Inject') {
    return { ok: false, why: `@${handler.injector} is not a method-level hook` };
  } else if (!METHOD_POINTS.has(String(handler.at || '').toUpperCase())) {
    return { ok: false, why: `injects at ${handler.at || '(no point)'}, which is not HEAD or RETURN` };
  }

  const target = resolve(handler, names);
  if (!target.ok) return { ok: false, why: target.why };

  if (handler.injector === 'ModifyReturnValue') {
    const shape = modifyReturnShape(handler.desc, returnTypeOf(target));
    if (shape.reason) return { ok: false, why: shape.reason };
    return {
      ok: true,
      mode: 'modifyReturn',
      target,
      shape,
      why: `wraps ${target.owner}.${String(handler.methodRef || handler.target).trim()} via ${target.alias}.${target.key}`
    };
  }

  const shape = shapeOf(handler, target);
  if (shape.reason) return { ok: false, why: shape.reason };

  const returnType = returnTypeOf(target);
  const returnable = shape.wantsCallback === 'returnable';
  const atReturn = String(handler.at || '').toUpperCase() !== 'HEAD';
  if (shape.mode !== 'overwrite') {
    if (!shape.wantsCallback) {
      return { ok: false, why: 'a method-level @Inject needs a CallbackInfo, and this handler takes none' };
    }
    if (returnable && returnType === 'V') {
      return { ok: false, why: 'a CallbackInfoReturnable needs a method that returns something, and this one is void' };
    }
    if (!returnable && returnType !== 'V' && !atReturn) {
      return { ok: false, why: `a CallbackInfo can only cancel a void method, and this one returns ${returnType}` };
    }
  }
  return {
    ok: true,
    mode: shape.mode === 'overwrite' ? 'overwrite' : (atReturn ? 'return' : 'head'),
    target,
    shape,
    why: `wraps ${target.owner}.${String(handler.methodRef || handler.target).trim()} via ${target.alias}.${target.key}`
  };
}

module.exports = {
  resolve, shapeOf, wrapper, install, verdict, METHOD_POINTS, INSTANCE, STATIC
};
