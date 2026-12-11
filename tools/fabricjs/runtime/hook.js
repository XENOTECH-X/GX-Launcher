/* The hook a spliced call runs through.
 *
 * spans.js rewrites a marked call into
 *
 *     $fj(123, a3, [b, c], $f_123)
 *
 * and this is `$fj`. A mixin registers a handler for a site, and what the handler receives is
 * @WrapOperation's contract: the receiver, the arguments, and an operation whose `call()`
 * runs the original. A handler may call it, not call it, or call it twice — the arguments
 * were evaluated once, before the hook, so none of that changes how often the game's own
 * side effects happen.
 *
 * A site with no handler runs the original and costs one function call: a client with
 * spliced calls but no mixins behaves exactly like the client it was built from.
 */

/** one handler per site; a second registration is refused rather than silently replacing */
function createHook(options = {}) {
  const handlers = new Map();
  const log = options.log || (() => {});
  const hits = new Map();

  /** the operation a handler is handed: what @WrapOperation's Operation interface means */
  function operationOf(original, receiver, args) {
    return {
      // what the mod's bytecode calls when it invokes Operation.call(...)
      //
      // `original` is the closure spans.js hoisted: `function ($r, $f0, $f1) { return $r.name($f0, $f1) }`
      // — positional, so the arguments are spread. Passing them as one array works by accident
      // for a single numeric argument (an array of one number coerces to that number) and
      // silently produces NaN for two, which is exactly the kind of bug a fixture has to catch.
      call(...overrideArgs) {
        return original(receiver, ...(overrideArgs.length ? overrideArgs : args));
      },
      getReceiver: () => receiver,
      getArgs: () => args.slice(),
      // the shim marker the binder looks for when a mod calls an interface method
      $shim: 'com/llamalad7/mixinextras/injector/wrapoperation/Operation'
    };
  }

  /** `$fj(site, receiver, args, original)` — the name spans.js splices in */
  function $fj(site, receiver, args, original) {
    const handler = handlers.get(site);
    if (!handler) return original(receiver, ...args);
    hits.set(site, (hits.get(site) || 0) + 1);
    return handler(operationOf(original, receiver, args), receiver, ...args);
  }

  return {
    $fj,
    /** register a handler for a call site; returns an unregister function */
    install(site, handler, meta = {}) {
      if (typeof handler !== 'function') throw new Error(`fabricjs: handler for site ${site} is not a function`);
      if (handlers.has(site)) {
        throw new Error(`fabricjs: two handlers for call site ${site} — ${meta.mod || 'a mod'} cannot take one that exists`);
      }
      handlers.set(site, handler);
      log({ event: 'install', site, ...meta });
      return () => handlers.delete(site);
    },
    installed: () => [...handlers.keys()],
    hits: site => hits.get(site) || 0,
    /** every site that was hit with no handler — the client's own path, untouched */
    misses: () => Object.fromEntries([...hits].filter(([site]) => !handlers.has(site)))
  };
}

module.exports = { createHook };
