/* A mixin written here, and honoured: the @Inject contract, end to end.
 *
 * The other page tests take a real jar and a hand-made sidecar. This one manufactures the whole
 * thing — the mixin class, its annotations, the config, the jar, the sidecar and the client —
 * so the one path that cannot be found in a local jar (a cancellable @Inject at an INVOKE) is
 * still checked by running it.
 *
 * The class file writer emits RuntimeInvisibleAnnotations now, which is what makes this
 * possible: Mixin's annotations are CLASS-retention, so they are written and read as that
 * attribute, and the mixin reader parses this fixture exactly as it parses a real jar.
 */

const vm = require('vm');
const { Assembler, classFile, ACCESS } = require('../tools/fabricjs/loader/assemble');
const spans = require('../tools/fabricjs/loader/spans');
const page = require('../tools/fabricjs/runtime/page');

let ok = true;
let n = 0;
function check(name, pass, detail) {
  n++;
  if (!pass) ok = false;
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail === undefined ? '' : '  [' + detail + ']'}`);
}

const CALLBACK = 'Lorg/spongepowered/asm/mixin/injection/callback/CallbackInfo;';
const MIXIN = 'org/spongepowered/asm/mixin/Mixin';
const INJECT = 'org/spongepowered/asm/mixin/injection/Inject';
const AT = 'org/spongepowered/asm/mixin/injection/At';

const inject = (method, target) => ({
  type: INJECT,
  values: {
    method,
    at: { annotation: { type: AT, values: { value: 'INVOKE', target } } },
    cancellable: true
  }
});

/**
 *   @Mixin(demo.Counter.class)
 *   class DemoMixin {
 *     @Inject(at = @At(value = "INVOKE", target = "Ldemo/Counter;add(II)I"))
 *     void onAdd(CallbackInfo ci) { ci.cancel(); }
 *
 *     @Inject(at = @At(value = "INVOKE", target = "Ldemo/Counter;sub(II)I"))
 *     void onSub(CallbackInfo ci) { }
 *   }
 */
function demoJar() {
  const cancels = new Assembler({ maxLocals: 1, maxStack: 1 });
  cancels.aload(0);
  cancels.op('invokeinterface', { owner: 'org/spongepowered/asm/mixin/injection/callback/CallbackInfo', name: 'cancel', desc: '()V' });
  cancels.returnVoid();

  const ignores = new Assembler({ maxLocals: 1, maxStack: 1 });
  ignores.returnVoid();

  const mixin = classFile({
    name: 'demo/mixin/DemoMixin',
    annotations: [{ type: MIXIN, values: { value: [{ class: 'Ldemo/Counter;' }] } }],
    methods: [
      {
        name: 'onAdd', desc: `(${CALLBACK})V`, code: cancels, access: ACCESS.PUBLIC,
        annotations: [inject('tick', 'Ldemo/Counter;add(II)V')]
      },
      {
        name: 'onSub', desc: `(${CALLBACK})V`, code: ignores, access: ACCESS.PUBLIC,
        annotations: [inject('tick', 'Ldemo/Counter;sub(II)V')]
      }
    ]
  });

  return wrap(mixin);
}

/** the rest of a mod: an initialiser that does nothing, a config that names the mixin */
function wrap(mixinBytes) {
  const ctor = new Assembler({ maxLocals: 1, maxStack: 1 });
  ctor.aload(0);
  ctor.op('invokespecial', { owner: 'java/lang/Object', name: '<init>', desc: '()V' });
  ctor.returnVoid();
  const init = new Assembler({ maxLocals: 1, maxStack: 1 });
  init.returnVoid();
  const main = classFile({
    name: 'demo/DemoMod',
    methods: [
      { name: '<init>', desc: '()V', code: ctor, access: ACCESS.PUBLIC },
      { name: 'onInitializeClient', desc: '()V', code: init, access: ACCESS.PUBLIC }
    ]
  });

  return new Map([
    ['fabric.mod.json', Buffer.from(JSON.stringify({
      schemaVersion: 1, id: 'demoinject', version: '1.0.0', environment: 'client',
      entrypoints: { client: ['demo.DemoMod'] }, mixins: ['demo.mixins.json']
    }))],
    ['demo.mixins.json', Buffer.from(JSON.stringify({ package: 'demo.mixin', mixins: ['DemoMixin'] }))],
    ['demo/mixin/DemoMixin.class', Buffer.from(mixinBytes)],
    ['demo/DemoMod.class', Buffer.from(main)]
  ]);
}

/* two marked calls: the first is cancelled, the second is not */
const clientHtml = `<script>
var calls = [];
var counter = { add: function (a, b) { calls.push('add'); return a + b; },
                sub: function (a, b) { calls.push('sub'); return a - b; } };
window.calls = calls;
window.first = /*@s1*/counter.add(1, 2)/*@e1*/;
window.second = /*@s2*/counter.sub(5, 1)/*@e2*/;
</script>`;

const sidecar = spans.fromTsv([
  '# fabricjs spans 1: id, method, callee, call type, ordinal',
  '1\tdemo.Counter.tick()V\tdemo.Counter.add(II)V\tDYNAMIC\t1',
  '2\tdemo.Counter.tick()V\tdemo.Counter.sub(II)V\tDYNAMIC\t1'
].join('\n'));

/* ---------------- the jar is read the way a real one is ---------------- */

const mixins = require('../tools/fabricjs/loader/mixins');
const report = mixins.read(demoJar(), ['demo.mixins.json']);
check('the mixin config is read and the class found', report.configs.length === 1 && report.problems.length === 0,
  report.problems[0]);
check('both handlers are read as call-site injects',
  report.handlers.length === 2 && report.handlers.every(h => h.injector === 'Inject' && h.callee),
  report.handlers.map(h => `${h.method}:${h.callee}`).join(' '));
check('the injection point and the target survive the round trip through the class file',
  report.handlers[0].callee === 'Ldemo/Counter;add(II)V' && report.handlers[0].target === 'tick',
  `${report.handlers[0].target} / ${report.handlers[0].callee}`);

/* ---------------- boot ---------------- */

const booted = page.boot({ html: clientHtml, spans: sidecar, names: { classes: {} }, mods: [demoJar()] });

check('the mod loads', booted.mods.length === 1, JSON.stringify(booted.refused[0] || null));
check('both handlers are installed, as injects',
  booted.installed.length === 2 && booted.installed.every(i => i.mode === 'inject'),
  JSON.stringify(booted.installed.map(i => `${i.method}:${i.mode}`)));
check('and both sites are spliced into the client text', booted.spliced.join(',') === '1,2', booted.spliced.join(','));
check('the splice names the hook', /\$fj\(1,/.test(booted.html), (booted.html.match(/\$fj\(\d+,[^)]*/) || [])[0]);

/* ---------------- the client runs ---------------- */

{
  const context = vm.createContext({ window: {} });
  context.$fj = booted.hook.$fj;
  context.window.$fj = booted.hook.$fj;
  const js = /<script[^>]*>([\s\S]*)<\/script>/.exec(booted.html)[1];
  let threw = null;
  try { vm.runInContext(js, context); } catch (e) { threw = e.stack || e.message; }
  check('the spliced client runs', threw === null, threw && String(threw).slice(0, 120));

  const w = context.window;
  check('the cancelled call never reached the client', w.calls.join(',') === 'sub', w.calls.join(','));
  check('cancelling a call leaves the default value for its return type', w.first === undefined, w.first);
  check('a handler that does not cancel lets the call through', w.second === 4, w.second);
  check('the hook counted both sites as handled', booted.hook.hits(1) === 1 && booted.hook.hits(2) === 1,
    `${booted.hook.hits(1)}/${booted.hook.hits(2)}`);
}

/* ---------------- @ModifyArg: an argument is in the expression, so it can be rewritten ---------------- */

{
  /*   @Mixin(demo.Counter.class)
   *   class DemoMixin {
   *     @ModifyArg(method = "tick", at = @At(value = "INVOKE", target = "Ldemo/Counter;add(II)V"), index = 0)
   *     int bumpFirst(int a) { return a + 1; }
   *   }
   */
  const bump = new Assembler({ maxLocals: 2, maxStack: 2 });
  bump.iload(1); bump.iconst(1); bump.iadd(); bump.returnInt();

  const modify = (index) => ({
    type: 'org/spongepowered/asm/mixin/injection/ModifyArg',
    values: {
      method: 'tick',
      index,
      at: { annotation: { type: AT, values: { value: 'INVOKE', target: 'Ldemo/Counter;add(II)V' } } }
    }
  });

  const mixin = classFile({
    name: 'demo/mixin/DemoMixin',
    annotations: [{ type: MIXIN, values: { value: [{ class: 'Ldemo/Counter;' }] } }],
    methods: [{
      name: 'bumpFirst', desc: '(I)I', code: bump, access: ACCESS.PUBLIC,
      annotations: [modify(0)]
    }]
  });

  const out = page.boot({ html: clientHtml, spans: sidecar, names: { classes: {} }, mods: [wrap(mixin)] });
  check('an @ModifyArg on a marked call is installed rather than refused',
    out.installed.length === 1 && out.installed[0].mode === 'modifyArg',
    `${out.installed.length} installed, ${(out.refused[0] || {}).reason || 'nothing refused'}`);
  check('and its own site is the one spliced', out.spliced.join(',') === '1', out.spliced.join(','));

  const context = vm.createContext({ window: {} });
  context.$fj = out.hook.$fj;
  context.window.$fj = out.hook.$fj;
  const js = /<script[^>]*>([\s\S]*)<\/script>/.exec(out.html)[1];
  let threw = null;
  try { vm.runInContext(js, context); } catch (e) { threw = e.stack || e.message; }
  check('the spliced client with an argument rewritten runs', threw === null, threw && String(threw).slice(0, 120));
  check('the callee received the rewritten argument', context.window.first === 4, context.window.first);
  check('and it still ran: the rewrite changes an argument, not whether the call happens',
    context.window.calls.join(',') === 'add,sub', context.window.calls.join(','));
  check('a call with no handler still goes straight through', context.window.second === 4, context.window.second);

  /* an index the call does not have is a refusal with the number in it, not a silent no-op */
  const past = classFile({
    name: 'demo/mixin/DemoMixin',
    annotations: [{ type: MIXIN, values: { value: [{ class: 'Ldemo/Counter;' }] } }],
    methods: [{
      name: 'bumpFirst', desc: '(I)I', code: bump, access: ACCESS.PUBLIC,
      annotations: [modify(7)]
    }]
  });
  const bad = page.boot({ html: clientHtml, spans: sidecar, names: { classes: {} }, mods: [wrap(past)] });
  check('an index past the end of the call is refused by index',
    bad.installed.length === 0 && bad.refused.some(r => /index 7 is past the 2 arguments of the call/.test(r.reason)),
    (bad.refused[0] || {}).reason);

  /* the handler has to take the argument it claims to rewrite */
  const wrong = classFile({
    name: 'demo/mixin/DemoMixin',
    annotations: [{ type: MIXIN, values: { value: [{ class: 'Ldemo/Counter;' }] } }],
    methods: [{
      name: 'bumpFirst', desc: '(J)I', code: bump, access: ACCESS.PUBLIC,
      annotations: [modify(0)]
    }]
  });
  const mismatched = page.boot({ html: clientHtml, spans: sidecar, names: { classes: {} }, mods: [wrap(wrong)] });
  check('a handler whose parameter is not the argument type is refused by type',
    mismatched.installed.length === 0 &&
      mismatched.refused.some(r => /handler takes J and the argument at index 0 is I/.test(r.reason)),
    (mismatched.refused[0] || {}).reason);
}

/* ---------------- @ModifyExpressionValue: the call's value, in and out ---------------- */

{
  /*   @ModifyExpressionValue(method = "tick", at = @At(value = "INVOKE", target = "Ldemo/Counter;add(II)V"))
   *   int tenTimes(int original) { return original * 10; }
   */
  const times = new Assembler({ maxLocals: 2, maxStack: 2 });
  times.iload(1); times.iconst(10); times.imul(); times.returnInt();

  const mixin = classFile({
    name: 'demo/mixin/DemoMixin',
    annotations: [{ type: MIXIN, values: { value: [{ class: 'Ldemo/Counter;' }] } }],
    methods: [{
      name: 'tenTimes', desc: '(I)I', code: times, access: ACCESS.PUBLIC,
      annotations: [{
        type: 'com/llamalad7/mixinextras/injector/ModifyExpressionValue',
        values: {
          method: 'tick',
          at: { annotation: { type: AT, values: { value: 'INVOKE', target: 'Ldemo/Counter;add(II)I' } } }
        }
      }]
    }]
  });

  /* the sidecar says what the call returns; a value can only be modified if it is declared */
  const valueSidecar = spans.fromTsv([
    '1\tdemo.Counter.tick()V\tdemo.Counter.add(II)I\tDYNAMIC\t1',
    '2\tdemo.Counter.tick()V\tdemo.Counter.sub(II)I\tDYNAMIC\t1'
  ].join('\n'));
  const out = page.boot({ html: clientHtml, spans: valueSidecar, names: { classes: {} }, mods: [wrap(mixin)] });
  check('a @ModifyExpressionValue on a marked call is installed',
    out.installed.length === 1 && out.installed[0].mode === 'modifyValue',
    `${out.installed.length} installed, ${(out.refused[0] || {}).reason || 'nothing refused'}`);

  const context = vm.createContext({ window: {} });
  context.$fj = out.hook.$fj;
  context.window.$fj = out.hook.$fj;
  const js = /<script[^>]*>([\s\S]*)<\/script>/.exec(out.html)[1];
  let threw = null;
  try { vm.runInContext(js, context); } catch (e) { threw = e.stack || e.message; }
  check('the spliced client with the value rewritten runs', threw === null, threw && String(threw).slice(0, 120));
  check('the caller gets what the handler answered, not what the call computed',
    context.window.first === 30, context.window.first);
  check('and the call itself still happened', context.window.calls.join(',') === 'add,sub', context.window.calls.join(','));

  /* a void call has no value to hand over */
  const voidSidecar = spans.fromTsv('1\tdemo.Counter.tick()V\tdemo.Counter.add(II)V\tDYNAMIC\t1');
  const voidClient = '<script>var counter={add:function(a,b){}};window.x=/*@s1*/counter.add(1,2)/*@e1*/;</script>';
  const voidable = classFile({
    name: 'demo/mixin/DemoMixin',
    annotations: [{ type: MIXIN, values: { value: [{ class: 'Ldemo/Counter;' }] } }],
    methods: [{
      name: 'tenTimes', desc: '(I)I', code: times, access: ACCESS.PUBLIC,
      annotations: [{
        type: 'com/llamalad7/mixinextras/injector/ModifyExpressionValue',
        values: {
          method: 'tick',
          at: { annotation: { type: AT, values: { value: 'INVOKE', target: 'Ldemo/Counter;add(II)V' } } }
        }
      }]
    }]
  });
  const voidOut = page.boot({ html: voidClient, spans: voidSidecar, names: { classes: {} }, mods: [wrap(voidable)] });
  check('a call that returns nothing has no value to modify, and says so',
    voidOut.installed.length === 0 &&
      voidOut.refused.some(r => /the call returns nothing, so there is no value to modify/.test(r.reason)),
    (voidOut.refused[0] || {}).reason);
}

/* ---------------- what is refused, and why ---------------- */

{
  /* the same jar with the handler's CallbackInfo removed: the call returns int, so a plain
   * CallbackInfo can no longer cancel it and the install must say so */
  const bad = new Assembler({ maxLocals: 1, maxStack: 1 });
  bad.returnVoid();
  const mixin = classFile({
    name: 'demo/mixin/DemoMixin',
    annotations: [{ type: MIXIN, values: { value: [{ class: 'Ldemo/Counter;' }] } }],
    methods: [{
      name: 'onAdd', desc: `(${CALLBACK})V`, code: bad, access: ACCESS.PUBLIC,
      annotations: [inject('tick', 'Ldemo/Counter;count()I')]
    }]
  });
  /* site 1 in this sidecar returns int: the check is the site's, not the handler's */
  const intSidecar = spans.fromTsv('1\tdemo.Counter.tick()I\tdemo.Counter.count()I\tDYNAMIC\t1');
  const out = page.boot({ html: clientHtml, spans: intSidecar, names: { classes: {} }, mods: [wrap(mixin)] });
  check('a plain CallbackInfo on a call that returns something is refused by name',
    out.installed.length === 0 && out.refused.some(r => /only cancel a void call, and this one returns I/.test(r.reason)),
    (out.refused[0] || {}).reason);
}

console.log(`\n${ok ? 'ALL PASS' : 'FAILURES'} (${n} checks)`);
process.exit(ok ? 0 : 1);
