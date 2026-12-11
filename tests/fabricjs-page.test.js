/* Booting a page: the sidecar, the table, the jar and the client, in the right order.
 *
 * The mixin half is checked against a real jar (Mod Menu's own mixin classes, translated by
 * the real emitter) with the sidecar and the client supplied here — because the sidecar the
 * build writes is exactly a map from (method, callee, ordinal) to a marked call, and that
 * shape can be stated honestly without waiting for a build.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const jar = require('../tools/fabricjs/loader/jar');
const spans = require('../tools/fabricjs/loader/spans');
const page = require('../tools/fabricjs/runtime/page');

let ok = true;
let n = 0;
function check(name, pass, detail) {
  n++;
  if (!pass) ok = false;
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail === undefined ? '' : '  [' + detail + ']'}`);
}

/* ---------------- the shapes, as pure functions ---------------- */

const shape = page.callShape;
const op = 'Lcom/llamalad7/mixinextras/injector/wrapoperation/Operation;';
check('a wrapper takes the instance, the arguments and the operation',
  JSON.stringify(shape(`(Ldemo/T;II${op})I`, 2)) === JSON.stringify({ takesSelf: true, picks: [0, 1, 2], wantsOperation: true, mode: 'wrap' }),
  JSON.stringify(shape(`(Ldemo/T;II${op})I`, 2)));
check('an older redirect takes just the instance and the arguments',
  JSON.stringify(shape('(Ldemo/T;II)I', 2)) === JSON.stringify({ takesSelf: true, picks: [0, 1, 2], wantsOperation: false, mode: 'wrap' }),
  JSON.stringify(shape('(Ldemo/T;II)I', 2)));

const ci = 'Lorg/spongepowered/asm/mixin/injection/callback/CallbackInfo;';
const cir = 'Lorg/spongepowered/asm/mixin/injection/callback/CallbackInfoReturnable;';
check('an @Inject handler takes the instance, the arguments and a CallbackInfo',
  JSON.stringify(shape(`(Ldemo/T;II${ci})V`, 2)) ===
    JSON.stringify({ takesSelf: true, picks: [0, 1, 2], wantsOperation: false, wantsCallback: 'void', mode: 'inject' }),
  JSON.stringify(shape(`(Ldemo/T;II${ci})V`, 2)));
check('a returnable one is the same with the other class',
  shape(`(Ldemo/T;II${cir})V`, 2).wantsCallback === 'returnable',
  shape(`(Ldemo/T;II${cir})V`, 2).wantsCallback);
check('the callback is not counted as one of the call\'s arguments',
  shape(`(Ldemo/T;${ci})V`, 0).takesSelf === true && !shape(`(Ldemo/T;${ci})V`, 0).reason,
  JSON.stringify(shape(`(Ldemo/T;${ci})V`, 0)));
check('the call\'s return type is read from the callee, not the handler',
  page.returnOf({ callee: 'net.minecraft.Widget.add(Lnet/minecraft/A;I)V' }) === 'V'
  && page.returnOf({ callee: 'net.minecraft.ItemStack.getCount()I' }) === 'I'
  && page.returnOf({ callee: 'net.minecraft.Foo.bar(JLjava/lang/String;)Lnet/minecraft/X;' }) === 'Lnet/minecraft/X;');

/* ---------------- the two contracts, run ---------------- */

{
  /* @WrapOperation: the handler replaces the call */
  const seen = [];
  const wrap = page.spliceHandler(shape(`(Ldemo/T;II${op})I`, 2),
    (self, a, b, operation) => { seen.push('wrap'); return operation.call(a, b + 1) * 2; },
    { callee: 'demo.Widget.add(II)I' });
  const operation = { call: (...a) => { seen.push('original'); return a[0] + a[1]; } };
  const value = wrap(operation, { id: 1 }, 3, 4);
  check('a wrapper runs instead of the original, with the arguments it chose',
    value === 16 && seen.join(',') === 'wrap,original', `${value} ${seen.join(',')}`);
}

{
  /* @Inject on a void call: the handler runs first and may cancel the call */
  const seen = [];
  const body = (self, a, b, info) => {
    seen.push('handler');
    if (a === 0) info.cancel();
  };
  const inject = page.spliceHandler(shape(`(Ldemo/T;II${ci})V`, 2), body, { callee: 'demo.Widget.add(II)V' });
  const operation = { call: () => { seen.push('original'); return undefined; } };

  seen.length = 0;
  inject(operation, {}, 1, 2);
  check('an injected handler runs before the call, and the call still runs',
    seen.join(',') === 'handler,original', seen.join(','));

  seen.length = 0;
  inject(operation, {}, 0, 2);
  check('cancelling skips the call entirely', seen.join(',') === 'handler', seen.join(','));
}

{
  /* @Inject on a call that returns something: the value has to come from somewhere */
  const body = (self, info) => { info.setReturnValue(self.value); };
  const inject = page.spliceHandler(shape('(Ldemo/T;Lorg/spongepowered/asm/mixin/injection/callback/CallbackInfoReturnable;)I', 0),
    body, { callee: 'demo.Widget.count()I' });
  let ran = false;
  const operation = { call: () => { ran = true; return 7; } };
  check('setReturnValue answers the call and cancels it', inject(operation, { value: 42 }) === 42 && ran === false);

  const silent = page.spliceHandler(
    shape('(Ldemo/T;Lorg/spongepowered/asm/mixin/injection/callback/CallbackInfoReturnable;)I', 0),
    (self, info) => { info.cancel(); }, { callee: 'demo.Widget.count()I' });
  check('cancelling without a value answers the type\'s default, not undefined', silent(operation, {}) === 0, silent(operation, {}));

  let refused = null;
  try {
    page.spliceHandler(shape('(Ldemo/T;Lorg/spongepowered/asm/mixin/injection/callback/CallbackInfo;)V', 0),
      () => {}, { callee: 'demo.Widget.count()I' });
  } catch (e) { refused = e.message; }
  check('a plain CallbackInfo on a call that returns something is refused by name',
    refused && /only cancel a void call/.test(refused), refused);
}
check('a handler that does not match the call is refused, with the counts',
  /takes 3 values and the call has 1/.test(shape('(Ldemo/T;II)I', 1).reason), shape('(Ldemo/T;II)I', 1).reason);
check('arguments are counted from the callee the sidecar wrote',
  page.countArgs({ callee: 'net.minecraft.Widget.add(Lnet/minecraft/A;I)V' }) === 2);

/* ---------------- a client with no markers cannot be spliced ---------------- */

let noMarks = null;
try {
  page.boot({ html: '<script>var x = 1;</script>', spans: { sites: new Map() }, names: {}, mods: [] });
} catch (e) { noMarks = e.message; }
check('a client without markers is refused before anything else happens',
  noMarks && /no usable call markers/.test(noMarks), noMarks && noMarks.slice(0, 70));

/* ---------------- a page with no mods is the client it was given ---------------- */

const plain = page.boot({ html: '<script>var x = 1;</script>', spans: null, names: {}, mods: [] });
check('a page with no mods hands back the client untouched', plain.html === '<script>var x = 1;</script>');
check('and installs nothing', plain.installed.length === 0 && plain.refused.length === 0);

/* ---------------- a real mod, spliced by the real sidecar shape ---------------- */

const files = jar.read(fs.readFileSync(path.join(__dirname, '../tools/eagler-modloader/mods/modmenu-20.0.3.jar')));
const prepared = require('../tools/fabricjs/runtime').load(files, {
  client: { staticMethod: () => () => null, instanceMethod: () => () => null, newObject: () => ({}), fieldGet: () => () => 0, fieldSet: () => () => 0, isInstance: () => false, classRef: a => a },
  names: new Proxy({}, { get: () => new Proxy({}, { get: () => 'a' }) })
});

/* the handlers this jar asks for, and a sidecar that answers every one of them */
const rows = ['# fabricjs spans 1: id, method, callee, call type, ordinal'];
const marks = [];
let id = 1;
for (const handler of prepared.mod.mixins ? [] : []) { /* kept for clarity: the report is re-read below */ }
const mixins = require('../tools/fabricjs/loader/mixins');
const report = mixins.read(files, prepared.mod.mixins || []);
for (const handler of report.handlers) {
  if (handler.ok || !handler.callee) continue;
  rows.push(`${id}\t${(handler.targets || ['x'])[0]}.${handler.target}()V\t${spans.targetOf(handler.callee)}\tDYNAMIC\t1`);
  marks.push(`/*@s${id}*/a.b(0)/*@e${id}*/`);
  id++;
}
const clientHtml = `<script>var calls = [];\nvar a = { b: function (n) { calls.push(n); return n; } };\nfunction go() { return ${marks.join(' + ')}; }\nwindow.go = go;</script>`;
const sidecar = spans.fromTsv(rows.join('\n'));

check('the client carries a marker per handler the jar asks for',
  marks.length === 4 && spans.check(clientHtml).spans === 4, `${marks.length} marks`);

const booted = page.boot({
  html: clientHtml,
  spans: sidecar,
  names: new Proxy({}, { get: () => new Proxy({}, { get: () => 'a' }) }),
  client: {
    staticMethod: () => () => null,
    instanceMethod: () => () => null,
    newObject: () => ({}),
    fieldGet: () => () => 0,
    fieldSet: () => () => 0,
    isInstance: () => false,
    classRef: a => a
  },
  mods: [files]
});

check('the mod loads', booted.mods.length === 1 && !booted.refused.some(r => /not in the name table/.test(r.reason)),
  booted.refused[0] && booted.refused[0].reason);
/* Two of this jar's call-site handlers have a shape a splice can feed: the @WrapOperation that
 * replaces the call, and a @ModifyArg that rewrites one of its arguments — an argument is in the
 * call expression, so it can be rewritten there. The rest take a CallbackInfo, or capture a
 * local from the enclosing method, and a spliced call has the receiver and the arguments —
 * nothing else. Refusing those by name is the honest answer, and it is what happens below. */
check('the handlers whose signatures match the call are installed',
  booted.installed.length === 2 &&
    /modifyModdedVersionString/.test(JSON.stringify(booted.installed)) &&
    /ModifyArg/.test(JSON.stringify(booted.installed)),
  JSON.stringify(booted.installed.map(i => `${i.mixin}:${i.injector}`)));
check('a handler that wants a local from the enclosing method is refused, by shape',
  booted.refused.some(r => /handler asks for .+ and the call offers .+/.test(r.reason)),
  booted.refused.map(r => r.reason).find(r => /asks for/.test(r)));
check('the @ModifyArg is installed as one, so the report can say an argument is rewritten',
  booted.installed.some(i => i.mode === 'modifyArg' && i.injector === 'ModifyArg'),
  booted.installed.map(i => `${i.injector}:${i.mode}`).join(' '));
check('a handler whose injection point is neither a call nor HEAD/RETURN is refused, and says so',
  booted.refused.some(r => /injects at MIXINEXTRAS:EXPRESSION, which is not HEAD or RETURN/.test(r.reason)),
  booted.refused.map(r => r.reason).find(r => /EXPRESSION/.test(r)));
check('nothing of this jar needs a method hook, so none is pending',
  booted.pending.length === 0, JSON.stringify(booted.pending));
check('the mode is recorded, so a report can say how a site is hooked',
  booted.installed.every(i => ['wrap', 'inject', 'modifyArg'].includes(i.mode)),
  booted.installed.map(i => i.mode).join(','));
check('and the client text is spliced for exactly what was installed',
  booted.spliced.length === booted.installed.length && /\$fj\(/.test(booted.html), booted.spliced.join(','));

/* the spliced client still runs: with no handlers installed it must behave like the original */
{
  const { createHook } = require('../tools/fabricjs/runtime/hook');
  const bare = createHook();
  const context = vm.createContext({ window: {} });
  context.$fj = bare.$fj;
  context.window.$fj = bare.$fj;
  const js = /<script[^>]*>([\s\S]*)<\/script>/.exec(booted.html)[1];
  let threw = null;
  let value = null;
  try { vm.runInContext(js, context); value = context.window.go(); } catch (e) { threw = e.message; }
  check('the spliced client runs', threw === null, threw && threw.slice(0, 90));
  check('and every marked call still returns what it did before splicing',
    value === 0, value);
}

console.log(ok ? `\nALL PASS (${n} checks)` : '\nFAILURES');
process.exit(ok ? 0 : 1);
