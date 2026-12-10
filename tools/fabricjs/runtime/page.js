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

/**
 * How a mixin handler's parameters line up with a call site.
 *
 * MixinExtras' convention for a wrapper is `(self, the call's arguments..., Operation)` — the
 * target's own instance first, then what the call was given, then the operation. An older
 * `@Redirect` is the same without the operation and returns the value itself. If neither
 * shape matches, the handler is refused by name rather than called with the wrong arguments.
 */
function callShape(desc, argCount) {
  const params = paramsOf(desc);
  const wantsOperation = params[params.length - 1] === OPERATION;
  const values = wantsOperation ? params.slice(0, -1) : params;
  const takesSelf = values.length === argCount + 1;
  const takesArgsOnly = values.length === argCount;
  if (!takesArgsOnly && !takesSelf) {
    return { reason: `handler takes ${values.length} values and the call has ${argCount} (plus the instance)` };
  }
  return { takesSelf, wantsOperation };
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
    const handlers = (prepared.mod && prepared.mod.mixins) || [];
    const mixinClasses = [];
    for (const entry of handlers) {
      const name = typeof entry === 'string' ? entry : entry.config;
      if (!name) continue;
      mixinClasses.push(name);
    }

    const mixins = require('../loader/mixins');
    const mixinReport = mixins.read(files, prepared.mod.mixins || []);
    for (const handler of mixinReport.handlers) {
      if (handler.ok) continue;
      const matches = spans.findSites(sites, handler);
      if (!matches.length) {
        refused.push({
          mod: prepared.mod.id,
          reason: `${handler.mixin}#${handler.method || handler.injector}: no marked call matches ${handler.callee || '(no target)'}`
        });
        continue;
      }
      const siteId = (matches[(Number(handler.ordinal) || 1) - 1] || matches[0]).id;
      const site = sites.get(siteId);
      const argCount = countArgs(site);

      /* mixinReport names a mixin by its simple name; the package is in the config, and the
       * jar's own class list is the authority on what that adds up to */
      const simple = String(handler.mixin).replace(/\./g, '/');
      const cls = prepared.classes.find(c => c.name === simple)
        || prepared.classes.find(c => c.name.endsWith('/' + simple + '.class') || c.name.endsWith('/' + simple));
      const method = cls && ((handler.desc && cls.methods.find(m => m.name === handler.method && m.desc === handler.desc))
        || cls.methods.find(m => m.name === handlerMethodName(mixinReport, handler)));
      const shape = method ? callShape(method.desc, argCount) : { reason: 'the handler method is not in the emitted class' };
      if (!method || method.refused || !method.code || shape.reason) {
        refused.push({
          mod: prepared.mod.id,
          reason: `${handler.mixin}.${handler.method || '?'}: ${shape.reason || (method && method.refused) || (cls ? 'not translated' : 'the class is not in the jar')}`
        });
        continue;
      }

      const body = new Function('$c', `return (${method.code});`)(prepared.$c);
      hook.install(siteId, (operation, receiver, ...args) => {
        const values = shape.takesSelf ? [receiver, ...args] : [...args];
        if (shape.wantsOperation) return body(...values, operation);
        return body(...values);
      }, { mod: prepared.mod.id, mixin: handler.mixin, injector: handler.injector });
      installed.push({
        mod: prepared.mod.id, site: siteId, mixin: handler.mixin, method: handler.method,
        injector: handler.injector, callee: site.callee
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

/** the mixin handler's own method name (mixinReport keeps the target method separately) */
function handlerMethodName(report, handler) {
  return handler.method || '';
}

module.exports = { boot, callShape, paramsOf, countArgs };
