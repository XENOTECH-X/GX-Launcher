/* Boot: everything the page has to do before a mod can run.
 *
 *   const page = boot({ html, spans, names, mods, client, global });
 *   page.html        the client's JavaScript with the mods' call sites spliced in
 *   page.mods        what loaded, what refused, and why
 *   page.start()     run the entrypoints, once the client is up
 *
 * The order is forced by the dependencies and is worth stating plainly:
 *
 *   1. read the sidecar (spans.tsv) — the build's record of where each call ended up
 *   2. prepare each jar (mod.js → emit.js → bind.js), which needs names.json
 *   3. resolve each mixin handler to a marked call, and register it
 *   4. splice those calls into the client's text, which has to happen before it is evaluated
 *
 * Step 4 is why this cannot be lazy: a call site is text. Everything before it is data.
 *
 * A handler becomes a hook by one of two contracts — @WrapOperation replaces the call, @Inject
 * runs before it and may cancel it — and both are decided by the handler's own signature, in
 * callShape(), rather than by the annotation's name.
 */

const spans = require('../loader/spans');
const emit = require('../loader/emit');
const bytecode = require('../loader/bytecode');
const runtime = require('./index');
const { createHook } = require('./hook');

/** `(Ldemo/Target;ILcom/.../Operation;)I` -> the parameter types, for matching a handler */
function paramsOf(desc) {
  const out = [];
  let i = 1;
  while (desc[i] !== ')') {
    const start = i;
    while (desc[i] === '[') i++;
    if (desc[i] === 'L') i = desc.indexOf(';', i);
    i++;
    out.push(desc.slice(start, i));
  }
  return out;
}

const OPERATION = 'Lcom/llamalad7/mixinextras/injector/wrapoperation/Operation;';
const CALLBACK_INFO = 'Lorg/spongepowered/asm/mixin/injection/callback/CallbackInfo;';
const CALLBACK_RETURNABLE = 'Lorg/spongepowered/asm/mixin/injection/callback/CallbackInfoReturnable;';

const PRIMITIVES = new Set(['B', 'C', 'D', 'F', 'I', 'J', 'S', 'Z']);
const isRef = type => Boolean(type) && (type[0] === 'L' || type[0] === '[');

/* The injectors a marked call can carry. `@WrapOperation` and `@Redirect` replace the call;
 * `@Inject` at an INVOKE runs before it. Everything else in the family rewrites a different
 * part of the expression — an argument, a constant, the value a following instruction gets —
 * and a splice has no slot for that, so those are refused rather than mistranslated. */
const SPLICEABLE = new Set(['WrapOperation', 'Redirect', 'Inject']);
const MEMBER_ONLY = new Set(['Shadow', 'Accessor', 'Invoker', 'Final', 'Mutable']);

/**
 * Can this handler parameter be filled from this value?
 *
 * Primitives must match exactly. So do references — with two exceptions the loader can defend:
 * position 0 is the instance the call is made on, so the handler's declared target class is
 * the same object whatever the callee's declaring class says; and `Object` holds anything
 * reference-shaped. Being strict everywhere else matters, because Mixin fills a handler's
 * parameters by type from the *target method's locals*, and a reference it cannot name is a
 * local this mechanism does not have: `(CallbackInfo, RowHelper)` looks satisfiable against
 * `(LayoutElement, int, LayoutSettings)` until the types are compared, and then it plainly is
 * not. A false refusal is reported by name; a wrong value is not.
 */
function fills(paramType, valueType, position) {
  if (!valueType) return false;
  if (PRIMITIVES.has(paramType[0])) return paramType === valueType;
  if (!isRef(valueType)) return false;
  if (position === 0) return true;
  return paramType === valueType || paramType === 'Ljava/lang/Object;';
}

/**
 * How a mixin handler's parameters line up with a call site.
 *
 * Two contracts reach the same marked call, and they differ in who runs it:
 *
 *   @WrapOperation / @Redirect   (self, the call's arguments..., Operation) — the handler
 *                                *replaces* the call; it gets an object that runs the original,
 *                                and its return value is the call's value.
 *   @Inject at an INVOKE         (self, the call's arguments..., CallbackInfo) — the handler
 *                                runs *before* the call, and may cancel it. Cancelling a call
 *                                that returns something needs a CallbackInfoReturnable, which
 *                                carries the value to return instead.
 *
 * Mixin also lets a handler ask for *fewer* values than the call offers — it fills parameters by
 * type from the target's locals, which is why `(CallbackInfo ci)` alone is a legal cancellable
 * inject. The same rule is applied here, restricted to the leading values the call site has
 * (the instance, then the arguments, in order): a handler that asks for a value the call does
 * not lead with is refused by name, because Mixin would have found it further down the locals
 * and this mechanism cannot.
 *
 * `types` is `{ self, args }` when the call site's types are known; without it only the two
 * exact shapes are accepted.
 */
function callShape(desc, argCount, types) {
  const params = paramsOf(desc);
  const last = params[params.length - 1];
  const wantsOperation = last === OPERATION;
  const wantsCallback = last === CALLBACK_INFO ? 'void' : last === CALLBACK_RETURNABLE ? 'returnable' : null;
  const values = (wantsOperation || wantsCallback) ? params.slice(0, -1) : params;

  const finish = (shape) => {
    shape.wantsOperation = wantsOperation;
    if (wantsCallback) {
      shape.wantsCallback = wantsCallback;
      shape.mode = 'inject';
    } else {
      shape.mode = 'wrap';
    }
    return shape;
  };

  if (!types || !types.args) {
    const takesSelf = values.length === argCount + 1;
    const takesArgsOnly = values.length === argCount;
    if (!takesArgsOnly && !takesSelf) {
      return { reason: `handler takes ${values.length} values and the call has ${argCount} (plus the instance)` };
    }
    return finish({
      takesSelf,
      picks: takesSelf ? values.map((_, i) => i) : values.map((_, i) => i + 1)
    });
  }

  /* the values a call site can offer, in the order Mixin would fill them: the instance first */
  const offered = (types.self ? [types.self] : []).concat(types.args);
  if (values.length > offered.length) {
    return {
      reason: `handler asks for ${values.length} values and the call offers ${offered.length}` +
        ` (${types.self ? 'the instance plus ' : ''}${types.args.length} argument${types.args.length === 1 ? '' : 's'})`
    };
  }
  /* the instance is optional: a handler may start at the first argument instead */
  for (const shift of types.self ? [0, 1] : [0]) {
    const picks = [];
    let ok = true;
    for (let i = 0; i < values.length; i++) {
      const at = shift + i;
      if (at >= offered.length || !fills(values[i], offered[at], i)) { ok = false; break; }
      picks.push(at);
    }
    if (ok) return finish({ takesSelf: Boolean(types.self) && picks[0] === 0, picks });
  }
  return { reason: `handler asks for (${values.join(' ')}) and the call offers (${offered.join(' ')})` };
}

/**
 * The values a call site's descriptor says it takes: `(I, Lnet/minecraft/ItemStack;)V` ->
 * `{ self, args: ['I', 'Lnet/minecraft/ItemStack;'] }`. The instance is the call's owner, and a
 * static call has none — the sidecar's call type says which, and the callee carries the owner.
 */
function typesOf(site) {
  const text = String((site && site.callee) || '');
  const open = text.indexOf('(');
  const close = text.lastIndexOf(')');
  if (open < 0 || close < open) return null;
  const args = paramsOf(text.slice(open, close + 1));
  const type = String((site && site.type) || '');
  const statik = /static/i.test(type) || /\bstatic\b/i.test(text);
  let owner = site && site.owner ? `L${String(site.owner).replace(/\./g, '/')};` : null;
  if (!owner) {
    const dot = text.indexOf('.');
    if (dot > 0) owner = `L${text.slice(0, dot).trim().replace(/\./g, '/')};`;
  }
  return { self: statik ? null : owner, args };
}

/**
 * The `CallbackInfo` a mixin's handler is handed.
 *
 * It is a plain object on purpose: the mod's bytecode calls `cancel()` / `isCancelled()` /
 * `setReturnValue(v)` through the binder's shim branch, so anything with those methods answers
 * for the interface — no class needs to exist on the client side.
 */
function callbackInfo(returnable) {
  const ci = {
    cancelled: false,
    cancel() { ci.cancelled = true; },
    isCancelled() { return ci.cancelled; },
    $shim: 'org/spongepowered/asm/mixin/injection/callback/CallbackInfo'
  };
  if (returnable) {
    ci.value = undefined;
    ci.getReturnValue = () => ci.value;
    ci.setReturnValue = value => { ci.value = value; ci.cancelled = true; };
    ci.$shim = 'org/spongepowered/asm/mixin/injection/callback/CallbackInfoReturnable';
  }
  return ci;
}

/** the value a cancelled call answers with, when the mixin did not choose one */
function defaultOf(returnType) {
  const type = String(returnType || 'V');
  if (type === 'V') return undefined;
  if (type === 'Z') return false;
  if (type === 'J' || type === 'D' || type === 'F' || type === 'I' || type === 'S' || type === 'B' || type === 'C') return 0;
  return null;
}

/**
 * The function a site's handler becomes, once its shape is known.
 *
 * `body` is the translated mixin method: it takes the values the call offers, in the order the
 * shape decided, plus the operation or the CallbackInfo. Everything the two contracts disagree
 * about lives here, in one place, so boot() stays a loop over handlers.
 */
function spliceHandler(shape, body, site) {
  const returnType = returnOf(site);
  const pick = (offered) => (shape.picks || offered.map((_, i) => i)).map(i => offered[i]);

  if (shape.mode === 'inject') {
    const returnable = shape.wantsCallback === 'returnable';
    if (returnable && returnType === 'V') {
      throw new Error('a CallbackInfoReturnable needs a call that returns something, and this one is void');
    }
    if (!returnable && returnType !== 'V') {
      throw new Error(`a CallbackInfo can only cancel a void call, and this one returns ${returnType}`);
    }
    return (operation, receiver, ...args) => {
      const ci = callbackInfo(returnable);
      body(...pick([receiver, ...args]), ci);
      if (!ci.isCancelled()) return operation.call();
      return returnable && ci.value !== undefined ? ci.value : defaultOf(returnType);
    };
  }

  return (operation, receiver, ...args) => {
    const values = pick([receiver, ...args]);
    if (shape.wantsOperation) return body(...values, operation);
    return body(...values);
  };
}

/**
 * Whether a handler can be installed at a site, and how.
 *
 * This is the single decision procedure: boot() installs by it, and the report uses it to say
 * what a jar would get without emitting anything. Keeping one copy matters — a report that
 * counts a handler as honourable when the page would refuse it is the same failure as a mod
 * that loads and does nothing, one step earlier.
 *
 * `shape` is what spliceHandler needs to build the function; `why` is what a refusal is called.
 */
function spliceVerdict(handler, site, shapeOverride) {
  if (MEMBER_ONLY.has(handler.injector)) {
    return { ok: false, member: true, why: `@${handler.injector} is a member lookup, not a handler` };
  }
  if (handler.injector === 'Overwrite') {
    return { ok: false, why: '@Overwrite replaces the whole method, and method bodies are not spliced' };
  }
  if (!SPLICEABLE.has(handler.injector)) {
    return { ok: false, why: `@${handler.injector} rewrites something other than the call itself` };
  }
  if (!handler.callee) {
    const at = handler.at && handler.at !== '*' ? `its injection point is ${handler.at} and names no call` : 'it names no call';
    return { ok: false, why: `${at}, so there is no marked site to splice` };
  }
  if (!site) return { ok: false, why: `no marked call matches ${handler.callee}` };

  const shape = shapeOverride
    || callShape(handler.desc, countArgs(site), typesOf(site));
  if (shape.reason) return { ok: false, why: shape.reason };

  if (shape.mode === 'inject') {
    const returnType = returnOf(site);
    const returnable = shape.wantsCallback === 'returnable';
    if (returnable && returnType === 'V') {
      return { ok: false, why: 'a CallbackInfoReturnable needs a call that returns something, and this one is void' };
    }
    if (!returnable && returnType !== 'V') {
      return { ok: false, why: `a CallbackInfo can only cancel a void call, and this one returns ${returnType}` };
    }
  }
  return { ok: true, mode: shape.mode, shape, why: `call site ${site.id} is spliced (${shape.mode})` };
}

/**
 * Prepare a page.
 *
 * `mods` is a list of jar file maps (the same shape jar.read returns). Nothing here fetches:
 * the launcher supplies the bytes, the table and the sidecar.
 */
function boot(options) {
  const {
    html,
    spans: sidecar,
    names,
    mods = [],
    client = null,
    global = null,
    log = () => {}
  } = options;

  if (!html) throw new Error('fabricjs: boot needs the client HTML');
  const marks = spans.check(html);
  if (!marks.ok && sidecar) {
    throw new Error(`fabricjs: the client carries no usable call markers, so nothing can be spliced: ${marks.error || 'none found'}`);
  }

  const hook = options.hook || createHook({ log });
  const sites = sidecar ? sidecar.sites : new Map();
  const loaded = [];
  const refused = [];
  const installed = [];

  for (const files of mods) {
    let prepared;
    try {
      /* `client` is the adapter when the launcher has one; `global` is the window the bundle
       * defines its classes on, and the runtime builds the adapter from it */
      prepared = runtime.load(files, { client, global, names, hook, log: m => log(m) });
    } catch (e) {
      refused.push({ mod: '?', reason: e.message });
      continue;
    }
    if (!prepared.ok) {
      refused.push({ mod: prepared.mod && prepared.mod.id, reason: prepared.errors.join('; ') });
      continue;
    }

    /* each mixin handler that names a call becomes a hook on the site the build marked */
    const mixins = require('../loader/mixins');
    const mixinReport = mixins.read(files, prepared.mod.mixins || []);
    for (const handler of mixinReport.handlers) {
      /* a shadow is a member lookup, not a handler: it is not installed anywhere */
      if (MEMBER_ONLY.has(handler.injector)) continue;
      const matches = spans.findSites(sites, handler);
      const siteId = matches.length ? (matches[(Number(handler.ordinal) || 1) - 1] || matches[0]).id : null;
      const site = siteId === null ? null : sites.get(siteId);

      /* mixinReport names a mixin by its simple name; the package is in the config, and the
       * jar's own class list is the authority on what that adds up to */
      const simple = String(handler.mixin).replace(/\./g, '/');
      const cls = prepared.classes.find(c => c.name === simple)
        || prepared.classes.find(c => c.name.endsWith('/' + simple + '.class') || c.name.endsWith('/' + simple));
      const method = cls && ((handler.desc && cls.methods.find(m => m.name === handler.method && m.desc === handler.desc))
        || cls.methods.find(m => m.name === handlerMethodName(mixinReport, handler)));
      const verdict = spliceVerdict(handler, site);
      if (!verdict.ok) {
        refused.push({ mod: prepared.mod.id, reason: `${handler.mixin}.${handler.method || '?'}: ${verdict.why}` });
        continue;
      }
      if (!method || method.refused || !method.code) {
        refused.push({
          mod: prepared.mod.id,
          reason: `${handler.mixin}.${handler.method || '?'}: ${(method && method.refused) || (method ? 'not translated' : (cls ? 'the handler method is not in the emitted class' : 'the class is not in the jar'))}`
        });
        continue;
      }

      const body = new Function('$c', `return (${method.code});`)(prepared.$c);
      hook.install(siteId, spliceHandler(verdict.shape, body, site),
        { mod: prepared.mod.id, mixin: handler.mixin, injector: handler.injector });
      installed.push({
        mod: prepared.mod.id, site: siteId, mixin: handler.mixin, method: handler.method,
        injector: handler.injector, mode: verdict.mode, callee: site.callee
      });
    }

    loaded.push(prepared);
  }

  /** splice every installed site, in one pass, and hand back the client's new text */
  const ids = installed.map(i => i.site);
  // the name spliced into the client; the page installs the hook under it before the client runs
  const splicedHtml = ids.length ? spans.rewrite(html, ids, { hook: options.hookName || '$fj' }) : html;

  return {
    html: splicedHtml.source || html,
    spliced: splicedHtml.rewritten || [],
    missing: splicedHtml.missing || [],
    hook,
    mods: loaded,
    refused,
    installed,
    start() {
      return loaded.map(mod => ({ mod: mod.mod.id, ...mod.run() }));
    }
  };
}

/**
 * How many arguments the call takes. The sidecar writes the callee as
 * `owner.name(descriptor)return`, so the descriptor is in the string itself — that is what
 * says whether a handler's parameters can be filled from the call or not.
 */
function countArgs(site) {
  const text = String((site && site.callee) || '');
  const open = text.indexOf('(');
  if (open < 0) return 0;
  return paramsOf(text.slice(open)).length;
}

/**
 * The call's return type, read from the callee the sidecar wrote —
 * `net.minecraft.Widget.add(L…;I)V` ends with `V`, `ItemStack.getCount()I` with `I`.
 * Cancellation needs this: a void call can be skipped, a call that returns something has to be
 * given the value to return instead.
 */
function returnOf(site) {
  const text = String((site && site.callee) || '');
  const open = text.indexOf('(');
  if (open < 0) return '';
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')') {
      depth--;
      if (!depth) return text.slice(i + 1).trim();
    }
  }
  return '';
}

/** the mixin handler's own method name (mixinReport keeps the target method separately) */
function handlerMethodName(report, handler) {
  return handler.method || '';
}

module.exports = {
  boot, callShape, typesOf, fills, paramsOf, countArgs, returnOf,
  callbackInfo, defaultOf, spliceHandler, spliceVerdict, SPLICEABLE, MEMBER_ONLY
};
