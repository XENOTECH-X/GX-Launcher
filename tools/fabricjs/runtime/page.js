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
const patches = require('./patches');
const fabricApi = require('./fabric');
const shape = require('./shape');
const {
  paramsOf, OPERATION, CALLBACK_INFO, CALLBACK_RETURNABLE, fills,
  callShape, modifyArgShape, modifyValueShape, typesOf, callbackInfo, defaultOf, returnOf
} = shape;

const SPLICEABLE = new Set(['WrapOperation', 'Redirect', 'Inject']);
const MEMBER_ONLY = new Set(['Shadow', 'Accessor', 'Invoker', 'Final', 'Mutable']);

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

  if (shape.mode === 'modifyValue') {
    return (operation, receiver, ...args) => body(receiver, operation.call());
  }

  if (shape.mode === 'modifyArg') {
    /* the argument is in the call expression, so it is rewritten there: everything else about
     * the call is untouched — the receiver, the other arguments, and the value it returns */
    return (operation, receiver, ...args) => {
      const changed = args.slice();
      /* the handler's own `this` is filled with the call's receiver, exactly as an @Inject's
       * first value is: either way the handler is a method of the mixin, and a spliced call has
       * no mixin object to hand it. What it asked to see comes after. */
      const values = shape.takesSelf ? [receiver, receiver, args[shape.index]] : [receiver, args[shape.index]];
      changed[shape.index] = body(...values);
      return operation.call(...changed);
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
  if (handler.injector === 'ModifyExpressionValue') {
    /* MixinExtras: the value the marked call returned goes in, the replacement comes back */
    if (!handler.callee) {
      const at = handler.at && handler.at !== '*' ? `its injection point is ${handler.at} and names no call` : 'it names no call';
      return { ok: false, why: `${at}, so there is no marked call whose value could be modified` };
    }
    if (!site) return { ok: false, why: `no marked call matches ${handler.callee}` };
    const valueShape = modifyValueShape(handler.desc, returnOf(site));
    if (valueShape.reason) return { ok: false, why: valueShape.reason };
    return { ok: true, mode: 'modifyValue', shape: valueShape, why: `call site ${site.id} is spliced (value)` };
  }
  if (handler.injector === 'ModifyArg') {
    /* the argument is part of the call expression, so this is one of the few members of the
     * family a splice can honour instead of refusing */
    if (!handler.callee) {
      const at = handler.at && handler.at !== '*' ? `its injection point is ${handler.at} and names no call` : 'it names no call';
      return { ok: false, why: `${at}, so there is no marked call to rewrite an argument of` };
    }
    if (!site) return { ok: false, why: `no marked call matches ${handler.callee}` };
    const index = handler.index === undefined ? 0 : Number(handler.index);
    if (!Number.isInteger(index) || index < 0) {
      return { ok: false, why: `index ${handler.index} is not an argument position` };
    }
    const argShape = modifyArgShape(handler.desc, index, typesOf(site));
    if (argShape.reason) return { ok: false, why: argShape.reason };
    return { ok: true, mode: 'modifyArg', shape: argShape, why: `call site ${site.id} is spliced (argument ${index})` };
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
  /* one surface for the page: what a mod asks of fabric-api is answered here, and what has to be
   * installed later (the tick wrappers, the particle provider hook) is installed from it */
  const fabric = options.fabric || fabricApi.createSurface({ mods, log });
  const sites = sidecar ? sidecar.sites : new Map();
  const loaded = [];
  const refused = [];
  const installed = [];
  /* method hooks are applied once the client is up, because the class they wrap is a property
   * of the bundle that does not exist yet while this runs */
  const pending = [];
  const patched = [];
  const patchErrors = [];
  let apiInstalled = null;

  for (const files of mods) {
    let prepared;
    try {
      /* `client` is the adapter when the launcher has one; `global` is the window the bundle
       * defines its classes on, and the runtime builds the adapter from it */
      prepared = runtime.load(files, { client, global, names, hook, fabric, log: m => log(m) });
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
      /* two ways to honour a handler, and a handler gets whichever one fits it. A call-site
       * handler is spliced into the text; a method-level one (@Inject HEAD/RETURN, @Overwrite)
       * is wrapped around the method once the client is up. Both are decided by signature. */
      const splice = spliceVerdict(handler, site);
      const wrap = splice.ok ? { ok: false, why: '' } : patches.verdict(handler, names);
      if (!splice.ok && !wrap.ok) {
        const why = handler.callee ? splice.why : (wrap.why || splice.why);
        refused.push({ mod: prepared.mod.id, reason: `${handler.mixin}.${handler.method || '?'}: ${why}` });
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

      if (splice.ok) {
        hook.install(siteId, spliceHandler(splice.shape, body, site),
          { mod: prepared.mod.id, mixin: handler.mixin, injector: handler.injector });
        installed.push({
          mod: prepared.mod.id, site: siteId, mixin: handler.mixin, method: handler.method,
          injector: handler.injector, mode: splice.mode, callee: site.callee
        });
        continue;
      }

      pending.push({
        mod: prepared.mod.id, mixin: handler.mixin, method: handler.method,
        injector: handler.injector, verdict: wrap, body,
        target: wrap.target, wrapperFor: patches.wrapper(handler, wrap.shape, body, wrap.target),
        describe: { mod: prepared.mod.id, mixin: handler.mixin, method: handler.method,
          injector: handler.injector, mode: wrap.mode, target: wrap.target.owner, key: wrap.target.key }
      });
    }

    loaded.push(prepared);
  }

  /** splice every installed site, in one pass, and hand back the client's new text */
  const ids = installed.map(i => i.site);
  // the name spliced into the client; the page installs the hook under it before the client runs
  const splicedHtml = ids.length ? spans.rewrite(html, ids, { hook: options.hookName || '$fj' }) : html;

  /**
   * Apply the method hooks. Called by start() and safe to call twice: the second call is a
   * no-op, because installing a wrapper over a wrapper would double every handler.
   */
  let applied = false;
  function installPatches() {
    if (applied) return patched;
    applied = true;
    for (const entry of pending) {
      if (!global) {
        patchErrors.push({ mod: entry.mod, reason: `${entry.mixin}.${entry.method}: a method hook needs the client's window, and none was handed over` });
        continue;
      }
      let result;
      try {
        result = patches.install({ global, target: entry.target, wrapperFor: entry.wrapperFor });
      } catch (e) {
        patchErrors.push({ mod: entry.mod, reason: `${entry.mixin}.${entry.method}: ${e.message}` });
        continue;
      }
      if (!result.ok) {
        patchErrors.push({ mod: entry.mod, reason: `${entry.mixin}.${entry.method}: ${result.why}` });
        continue;
      }
      patched.push(entry.describe);
    }
    return patched;
  }

  return {
    html: splicedHtml.source || html,
    /** what the source layer answered, per mod: the members the table lost but the game decides */
    answeredFromSource: loaded.flatMap(m => (m.fromSource || []).map(a => ({ mod: m.mod && m.mod.id, ...a }))),
    spliced: splicedHtml.rewritten || [],
    missing: splicedHtml.missing || [],
    hook,
    mods: loaded,
    refused,
    installed,
    /** method hooks waiting for the client to exist */
    pending: pending.map(p => p.describe),
    installPatches,
    fabric,
    /** the wrappers fabric-api asked for: the tick events, the particle providers */
    installApi() {
      const out = { ticks: null, particles: null };
      if (!global) return out;
      try { out.ticks = fabric.installTicks({ patches, names, global }); } catch (e) { out.ticks = { installed: [], refused: [{ member: 'ticks', why: e.message }] }; }
      try { out.particles = fabric.installParticles({ patches, names, global }); } catch (e) { out.particles = { ok: false, why: e.message }; }
      return out;
    },
    get api() { return apiInstalled; },
    get patched() { return patched; },
    get patchErrors() { return patchErrors; },
    start() {
      installPatches();
      /* the API's own wrappers go on before the mods run: a mod's initialiser registers on an
       * event or a particle type, and the wrapper that fires it has to be in place by then */
      apiInstalled = this.installApi();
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

/** the mixin handler's own method name (mixinReport keeps the target method separately) */
function handlerMethodName(report, handler) {
  return handler.method || '';
}

module.exports = {
  boot, callShape, typesOf, fills, paramsOf, countArgs, returnOf,
  callbackInfo, defaultOf, spliceHandler, spliceVerdict, SPLICEABLE, MEMBER_ONLY
};
