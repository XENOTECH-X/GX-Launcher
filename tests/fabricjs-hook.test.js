/* The whole call-site mechanism, run as one thing.
 *
 * A client with a marked call, spliced into an interceptable one by spans.js, dispatched by
 * the hook, and handled the way a @WrapOperation handler is: given the receiver, the
 * arguments and an operation that runs the original. The assertions are about behaviour —
 * what the client computes — not about the text that was generated.
 */

const vm = require('vm');
const spans = require('../tools/fabricjs/loader/spans');
const { createHook } = require('../tools/fabricjs/runtime/hook');
const bind = require('../tools/fabricjs/runtime/bind');

let ok = true;
let n = 0;
function check(name, pass, detail) {
  n++;
  if (!pass) ok = false;
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail === undefined ? '' : '  [' + detail + ']'}`);
}

/* a client: one marked call, and a side effect in its argument */
const client = `<script>
window.side = 0;
function arg() { window.side++; return 3; }
var o = { n: 2, mul: function (x) { this.calls = (this.calls || 0) + 1; return x * this.n; } };
window.o = o;
window.result = /*@s7*/o.mul(arg())/*@e7*/;
</script>`;

function runIn(html, hook) {
  const js = /<script[^>]*>([\s\S]*)<\/script>/.exec(html)[1];
  const context = vm.createContext({ window: {} });
  context.window.window = context.window;
  context.window.$fj = hook.$fj;
  context.$fj = hook.$fj;
  vm.runInContext(js, context);
  return context.window;
}

function spliced(hook = '$fj') {
  return spans.rewrite(client, [7], { hook }).source;
}

/* ---------------- nothing installed: the client it was built from ---------------- */

{
  const hook = createHook();
  const out = runIn(client, hook);
  check('the untouched client works', out.result === 6, out.result);
  check('the splice alone changes nothing', runIn(spliced(), hook).result === 6);
  check('and a call with no handler is not counted as handled', hook.installed().length === 0);
}

/* ---------------- a handler replaces the result ---------------- */

{
  const hook = createHook();
  hook.install(7, (operation) => operation.call() * 10, { mod: 'mymod' });
  const out = runIn(spliced(), hook);
  check('a handler sees the result and can replace it', out.result === 60, out.result);
  check('the receiver is the real object, not a copy', out.o && out.o.n === 2 && out.o.calls === 1,
    out.o && `${out.o.n}/${out.o.calls}`);
  check('the handler knows it ran', hook.hits(7) === 1, hook.hits(7));
}

/* ---------------- the mixin's choices: skip, repeat ---------------- */

{
  const hook = createHook();
  hook.install(7, () => 999);
  const out = runIn(spliced(), hook);
  check('a handler that never calls the original replaces it entirely', out.result === 999, out.result);
  check('but the argument was still evaluated, as Java would have evaluated it',
    out.side === 1, out.side);
}

{
  const hook = createHook();
  hook.install(7, (operation) => operation.call() + operation.call());
  const out = runIn(spliced(), hook);
  check('a handler may call the original twice', out.result === 12, out.result);
  check('and the argument is still evaluated once, because it was evaluated before the hook',
    out.side === 1, out.side);
  check('while the original itself ran twice', out.o.calls === 2, out.o.calls);
}

/* ---------------- two mods, one call site ---------------- */

{
  const hook = createHook();
  hook.install(7, (op) => op.call());
  let refused = null;
  try { hook.install(7, (op) => op.call(), { mod: 'other' }); } catch (e) { refused = e.message; }
  check('a second handler for the same site is refused, not silently applied',
    refused && /two handlers for call site 7/.test(refused), refused && refused.slice(0, 60));
}

/* ---------------- what the handler receives ---------------- */

{
  const hook = createHook();
  const seen = [];
  hook.install(7, (operation, receiver, ...args) => {
    seen.push({ receiver, args, same: operation.getReceiver() === receiver });
    return operation.call();
  });
  const out = runIn(spliced(), hook);
  check('the handler is handed the receiver and the arguments separately',
    seen[0] && seen[0].args.length === 1 && seen[0].args[0] === 3, JSON.stringify(seen[0] && seen[0].args));
  check('and they are the same receiver the operation reports', seen[0].same);
  check('the client still computed what it should', out.result === 6, out.result);
}

/* ---------------- a mod calling back into the operation ---------------- */

{
  // this is what a mod's bytecode does: invokeinterface Operation.call() on the shim object
  const hook = createHook();
  const operationSite = {
    kind: 'interface',
    owner: 'com/llamalad7/mixinextras/injector/wrapoperation/Operation',
    name: 'call',
    desc: '(Ljava/lang/Object;)Ljava/lang/Object;'
  };
  const resolved = bind.resolveSite(operationSite, { names: { classes: {} }, client: {} });
  check('Operation.call() resolves without a name table, because the loader made the object',
    Boolean(resolved.call), resolved.reason);

  let throughMod = 0;
  hook.install(7, (operation, receiver, ...args) => {
    // the mod calls operation.call() from inside its own emitted bytecode
    throughMod++;
    return resolved.call(operation, args);
  });
  const out = runIn(spliced(), hook);
  check('a handler using the shim interface runs the original', out.result === 6, out.result);
  check('and the call went through the mod', throughMod === 1, throughMod);
}

/* ---------------- sites that are hit but not handled ---------------- */

{
  const hook = createHook();
  hook.install(99, () => 0);          // a handler for a site this client does not have
  const out = runIn(spliced(), hook);
  check('an unhandled site runs the original', out.result === 6, out.result);
  check('and the hook says the site it handles was never hit', hook.hits(99) === 0, hook.hits(99));
}

console.log(ok ? `\nALL PASS (${n} checks)` : '\nFAILURES');
process.exit(ok ? 0 : 1);
