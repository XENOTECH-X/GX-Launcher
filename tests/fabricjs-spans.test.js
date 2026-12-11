/* The page half of call-site mixins: text in, text out, then actually run it.
 *
 * The build puts markers around the calls it emits; these tests prove that what the
 * loader does with them produces JavaScript that behaves the way @WrapOperation says it
 * should — receiver intact, arguments evaluated exactly once, and the mixin free to call
 * the original zero, one or two times.
 */

const vm = require('vm');
const spans = require('../tools/fabricjs/loader/spans');

let ok = true;
let n = 0;
function check(name, pass, detail) {
  n++;
  if (!pass) ok = false;
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail === undefined ? '' : '  [' + detail + ']'}`);
}

/* ---------------- reading markers ---------------- */

const src = 'var a=/*@s1*/f(1)/*@e1*/+/*@s2*/g(2)/*@e2*/;';
const found = spans.read(src);
check('both spans are found', found.size === 2, found.size);
check('a span carries the text of the call', found.get(2).body === 'g(2)', found.get(2).body);
check('a well-formed client passes the check', spans.check(src).ok === true);

let crossed = null;
try { spans.read('/*@s1*/a/*@s2*/b/*@e1*/c/*@e2*/'); } catch (e) { crossed = e.message; }
check('crossing spans are refused, not guessed at', /^span 1 closes while span 2 is still open/.test(crossed), crossed);

let unclosed = null;
try { spans.read('/*@s1*/a'); } catch (e) { unclosed = e.message; }
check('an unclosed span is refused', unclosed === 'span 1 never closes', unclosed);

/* ---------------- reading JavaScript ---------------- */

const call = spans.splitCall('a3.c4(b,f(1,2))');
check('a call is split into receiver, name and arguments',
  call.receiver === 'a3' && call.name === 'c4' && call.args.length === 2 && call.args[1] === 'f(1,2)',
  JSON.stringify(call));
const stat = spans.splitCall('q7e_m9(a)');
check('a static call has no receiver', stat.receiver === null && stat.name === 'q7e_m9', JSON.stringify(stat));
const nested = spans.splitCall('x.y("a,b",[1,2],{k:3})');
check('commas inside strings, arrays and objects do not split arguments',
  nested.args.length === 3 && nested.args[0] === '"a,b"', JSON.stringify(nested.args));
const outer = spans.splitCall('$rt_ustr(new A().b(1))');
check('the outermost call is the call', outer.name === '$rt_ustr' && outer.args[0] === 'new A().b(1)', JSON.stringify(outer));
const dotted = spans.splitCall('$rt_ustr(x).b(1)');
check('a receiver that is itself a call is kept whole',
  dotted.name === 'b' && dotted.receiver === '$rt_ustr(x)', JSON.stringify(dotted));

/* ---------------- the rewrite, executed ---------------- */

const client = `<html><body><script>
window.log = [];
function side() { window.log.push('side'); return 2; }
var obj = { n: 'k', mul: function (a, b) { window.sawThis = this; return a * b; } };
window.result = /*@s7*/obj.mul(side(), 3)/*@e7*/;
</script></body></html>`;

/** the code inside the client's script tag, which is where spans live */
function jsOf(html) {
  const found = /<script[^>]*>([\s\S]*)<\/script>/.exec(html);
  return found ? found[1] : html;
}

function run(text, hookCalls) {
  const sandbox = { window: {} };
  sandbox.window.window = sandbox.window;
  const hook = function (site, receiver, args, call) {
    hookCalls.push({ site, receiver, args: args.slice() });
    return call(receiver, ...args);
  };
  const context = vm.createContext(sandbox);
  context.$fj = hook;
  vm.runInContext(jsOf(text), context);
  return context.window;
}

const direct = run(client, []);
check('the untouched client works on its own', direct.result === 6, direct.result);

const calls = [];
const out = spans.rewrite(client, [7]);
check('the span is the only thing rewritten', out.rewritten.length === 1 && out.missing.length === 0,
  JSON.stringify(out.rewritten));
check('the markers are gone from the result', !out.source.includes('/*@'), out.source.includes('/*@'));
check('the original call is hoisted once, not allocated per call',
  /var \$f_7=function\(\$r,\$f0,\$f1\)\{return \$r\.mul\(\$f0,\$f1\);\};/.test(out.source),
  out.source.slice(out.source.indexOf('var $f_7'), out.source.indexOf('var $f_7') + 60));

const wrapped = run(out.source, calls);
check('a wrapped call still returns what it returned', wrapped.result === 6, wrapped.result);
check('the receiver is the real object, so `this` is intact', wrapped.sawThis === wrapped.result || wrapped.sawThis.n === 'k');
check('the mixin is handed the site, the receiver and the arguments',
  calls.length === 1 && calls[0].site === 7 && calls[0].args.length === 2 && calls[0].args[0] === 2,
  JSON.stringify(calls));
check('arguments are evaluated exactly once', wrapped.log.length === 1, wrapped.log.length);

/* the contract a mixin needs: replace the result without the game's side effects repeating */
const replaced = spans.rewrite(client, [7]).source;
const ctx = vm.createContext({ window: {} });
ctx.$fj = (site, receiver, args) => 999; // never calls the original
vm.runInContext(jsOf(replaced), ctx);
check('a mixin may refuse to call the original at all', ctx.window.result === 999, ctx.window.result);
check('and then the arguments are still evaluated (Java semantics: they were pushed)',
  ctx.window.log.length === 1, ctx.window.log.length);

/* a static call, which has no receiver */
const statSrc = `<script>
function q7e_m9(a) { return a + 1; }
window.r = /*@s4*/q7e_m9(41)/*@e4*/;
</script>`;
const statRun = run(spans.rewrite(statSrc, [4]).source, []);
check('a static call is wrapped with a null receiver', statRun.r === 42, statRun.r);

/* ---------------- what the loader must refuse ---------------- */

const handlers = [
  { injector: 'WrapOperation', span: 7 },
  { injector: 'ModifyArg', span: 99 }
];
const res = spans.rewriteHandlers(client, handlers);
check('a handler with no matching span is reported, not skipped',
  res.unmatched.length === 1 && res.unmatched[0].span === 99, res.unmatched.length);
check('and the result is marked unverified', res.verified === false, res.verified);
const good = spans.rewriteHandlers(client, [{ injector: 'WrapOperation', span: 7 }]);
check('every handler resolved means verified', good.verified === true && good.rewritten[0] === 7, good.verified);

/* ---------------- the build's sidecar, matched back to a mixin ---------------- */

const sidecar = spans.fromTsv([
  '# fabricjs spans 1: id, method, callee, call type, ordinal',
  '12\tnet.minecraft.client.gui.screens.TitleScreen.init()V\tnet.minecraft.client.gui.screens.PauseScreen.createPauseMenu()V\tDYNAMIC\t1',
  '13\tnet.minecraft.client.gui.screens.TitleScreen.init()V\tnet.minecraft.client.gui.screens.PauseScreen.createPauseMenu()V\tDYNAMIC\t2',
  '',
  'not a row'
].join('\n'));
check('the sidecar is read into sites', sidecar.sites.size === 2, sidecar.sites.size);
check('a malformed row is reported, not skipped', sidecar.problems.length === 1, sidecar.problems[0]);

const handler = {
  injector: 'WrapOperation',
  target: 'init',
  callee: 'Lnet/minecraft/client/gui/screens/PauseScreen;createPauseMenu()V'
};
const matches = spans.findSites(sidecar.sites, handler);
check('a mixin finds the span by its @At target', matches.length === 2 && matches[0].id === 12,
  JSON.stringify(matches.map(m => m.id)));
check('the second ordinal is the second call', matches[1].ordinal === 2, matches[1].ordinal);
check('a mixin for a different method finds nothing',
  spans.findSites(sidecar.sites, { ...handler, target: 'render' }).length === 0);
check('an @At with no target (HEAD/RETURN) is not treated as a call site',
  spans.findSites(sidecar.sites, { ...handler, callee: '' }).length === 0);

/* ---------------- a real jar: does the verdict actually move? ---------------- */

const fs = require('fs');
const path2 = require('path');
const jar = require('../tools/fabricjs/loader/jar');
const contract = require('../tools/fabricjs/loader/contract');
const MODMENU = path2.join(__dirname, '../tools/eagler-modloader/mods/modmenu-20.0.3.jar');

const modFiles = jar.read(fs.readFileSync(MODMENU));
const before = contract.contract(modFiles);
check('without a table the contract only states, and 7 handlers are out of reach',
  before.verdict === 'states-only' && before.mixins.blocked === 7,
  `${before.verdict} / ${before.mixins.blocked} blocked`);

/* three of them name no callee at all: they are MixinExtras @Expression targets, which
 * need the @Expression annotation read before they can be resolved. Splicing does not
 * claim them, and the count below is what says so. */
const withCallee = before.mixins.handlers.filter(h => !h.ok && h.callee).length;
check('splicing only claims the handlers that name a call',
  withCallee === 4 && before.mixins.blocked - withCallee === 3, `${withCallee} named, ${before.mixins.blocked - withCallee} not`);

/* a sidecar and a client shaped the way the build would write them, for the calls this
 * jar actually asks for — the @At targets are real, only the ids are made up here */
const rows = ['# fabricjs spans 1: id, method, callee, call type, ordinal'];
const clientParts = [];
let nextId = 1;
const ordinals = new Map();
before.mixins.handlers.filter(h => !h.ok).forEach(h => {
  if (!h.callee) return;
  const callee = spans.targetOf(h.callee);
  const key = (h.target || 'unknown') + '|' + callee;
  const ordinal = (ordinals.get(key) || 0) + 1;
  ordinals.set(key, ordinal);
  const id = nextId++;
  const owner = ((h.targets || [])[0] || 'net.minecraft.client.Minecraft').replace(/\./g, '.');
  rows.push(`${id}\t${owner}.${h.target}()V\t${callee}\tDYNAMIC\t${ordinal}`);
  clientParts.push(`/*@s${id}*/a3.c4(${id})/*@e${id}*/`);
});
const sidecarText = rows.join('\n') + '\n';
const clientText = `<script>var x=${clientParts.join('+')};</script>`;

check('the sidecar covers the calls this jar asks for', nextId > 1, nextId - 1);
check('the synthetic client is well formed', spans.check(clientText).ok === true, spans.check(clientText).spans);

const after = contract.contract(modFiles, { spans: spans.fromTsv(sidecarText) });

/* A marked call is necessary and not sufficient. Of the four handlers that name a call, two
 * have a signature the splice can fill — the @WrapOperation on I18n#get, and a @ModifyArg whose
 * argument is part of the call expression — and the rest ask for something a call site does not
 * carry: a local (`GridLayout$RowHelper`, `LocalIntRef`), or a MixinExtras expression. The count
 * below is the page's verdict, not this test's opinion: contract.js asks
 * page.spliceVerdict() the same question boot() does. */
check('two handlers of the four that name a call can be spliced, and are',
  after.spliced === 2 && after.mixins.blocked === before.mixins.blocked - 2,
  `${after.spliced} spliced, ${after.mixins.blocked} still out of reach`);
check('and they are the @WrapOperation whose signature fits the call, and the @ModifyArg',
  after.mixins.handlers.filter(h => h.ok && h.splice).map(h => h.method).sort().join(',') ===
    ['adjustRealmsHeight', 'modifyModdedVersionString'].join(','),
  after.mixins.handlers.filter(h => h.ok && h.splice).map(h => h.method).join(','));
check('every handler that named a call still carries the span it was matched to',
  after.mixins.handlers.filter(h => h.span).length === withCallee,
  after.mixins.handlers.filter(h => h.span).length);
check('splicing rewrites the span of each one that can be spliced',
  spans.rewrite(clientText, after.mixins.handlers.filter(h => h.ok && h.span).map(h => h.span)).rewritten.length === 2);
check('the ones that stay out of reach say what did not line up',
  after.mixins.handlers.filter(h => h.splice && !h.splice.ok).every(h => h.splice.why && h.splice.why.length > 20),
  after.mixins.handlers.filter(h => h.splice && !h.splice.ok).map(h => h.splice.why).join(' | '));
check('nothing that addresses something other than a call or one of its arguments is spliced',
  after.mixins.handlers.filter(h => h.ok && h.splice)
    .every(h => h.callee && /WrapOperation|Redirect|Inject|ModifyArg/.test(h.injector)),
  after.mixins.handlers.filter(h => h.ok && h.splice).map(h => h.injector).join(','));
check('the report says so', /by splicing a marked call/.test(contract.render(after)),
  contract.render(after).split('\n').find(l => l.startsWith('mixins:')));

/* and nothing is claimed when the sidecar does not cover the jar */
const wrapRow = rows.filter(r => !r.startsWith('#')).pop();
const partial = contract.contract(modFiles, { spans: spans.fromTsv(wrapRow) });
check('a sidecar covering only the wrapper\'s call resolves only that handler',
  partial.spliced === 1 && partial.mixins.blocked === before.mixins.blocked - 1,
  `${partial.spliced} spliced`);
const nothing = contract.contract(modFiles, { spans: spans.fromTsv(rows.slice(0, 2).join('\n')) });
check('a sidecar covering calls whose handlers cannot be filled claims nothing',
  nothing.spliced === 0 && nothing.mixins.blocked === before.mixins.blocked,
  `${nothing.spliced} spliced`);

console.log(ok ? `\nALL PASS (${n} checks)` : '\nFAILURES');
process.exit(ok ? 0 : 1);
