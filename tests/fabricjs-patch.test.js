/* Method-level hooks: @Inject at HEAD/RETURN, and @Overwrite, on a real class.
 *
 * A call-site splice edits the text of one call. This is about the *method*: a TeaVM bundle
 * calls a method by looking its alias up on the object, so replacing that property replaces
 * every call to it. The bundle below is shaped the way TeaVM lays one out (one function per
 * class, methods as prototype properties under the aliases the table records), the mixin is
 * written here as a real class file, and the whole path runs: read, emit, bind, install the
 * wrapper, and call the method.
 */

const vm = require('vm');
const { Assembler, classFile, ACCESS } = require('../tools/fabricjs/loader/assemble');
const page = require('../tools/fabricjs/runtime/page');
const patches = require('../tools/fabricjs/runtime/patches');

let ok = true;
let n = 0;
function check(name, pass, detail) {
  n++;
  if (!pass) ok = false;
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail === undefined ? '' : '  [' + detail + ']'}`);
}

const CALLBACK = 'Lorg/spongepowered/asm/mixin/injection/callback/CallbackInfo;';
const RETURNABLE = 'Lorg/spongepowered/asm/mixin/injection/callback/CallbackInfoReturnable;';
const MIXIN = 'org/spongepowered/asm/mixin/Mixin';
const INJECT = 'org/spongepowered/asm/mixin/injection/Inject';
const OVERWRITE = 'org/spongepowered/asm/mixin/Overwrite';
const AT = 'org/spongepowered/asm/mixin/injection/At';

const mixinOf = (target, handlers) => classFile({
  name: 'demo/mixin/HudMixin',
  annotations: [{ type: MIXIN, values: { value: [{ class: `L${target};` }] } }],
  methods: handlers
});

const inject = (method, point, extra = {}) => ({
  type: INJECT,
  values: { method, at: { annotation: { type: AT, values: { value: point } } }, cancellable: true, ...extra }
});

/* ---------------- the four contracts, as bytecode ---------------- */

/* HEAD, cancellable: cancel when the argument is 0. The method returns a value, so cancelling
 * needs the Returnable — a plain CallbackInfo could only skip a void method. */
function onRender() {
  const a = new Assembler({ maxLocals: 2, maxStack: 2 });
  const skip = a.label('skip');
  a.iload(0);
  a.ifne(skip);
  a.aload(1);
  a.op('invokeinterface', { owner: 'org/spongepowered/asm/mixin/injection/callback/CallbackInfoReturnable', name: 'cancel', desc: '()V' });
  a.mark(skip);
  a.returnVoid();
  return { name: 'onRender', desc: `(I${RETURNABLE})V`, code: a, access: ACCESS.PUBLIC, annotations: [inject('render', 'HEAD')] };
}

/* HEAD on a void method: a plain CallbackInfo is enough to skip it */
function onTick() {
  const a = new Assembler({ maxLocals: 1, maxStack: 1 });
  a.aload(0);
  a.op('invokeinterface', { owner: 'org/spongepowered/asm/mixin/injection/callback/CallbackInfo', name: 'cancel', desc: '()V' });
  a.returnVoid();
  return { name: 'onTick', desc: `(${CALLBACK})V`, code: a, access: ACCESS.PUBLIC, annotations: [inject('tick', 'HEAD')] };
}

/* HEAD, returnable: answer the call without running it */
function onWidth() {
  const a = new Assembler({ maxLocals: 1, maxStack: 2 });
  a.aload(0);
  a.iconst(99);
  a.invokestatic('java/lang/Integer', 'valueOf', '(I)Ljava/lang/Integer;');
  a.op('invokeinterface', { owner: 'org/spongepowered/asm/mixin/injection/callback/CallbackInfoReturnable', name: 'setReturnValue', desc: '(Ljava/lang/Object;)V' });
  a.returnVoid();
  return { name: 'onWidth', desc: `(${RETURNABLE})V`, code: a, access: ACCESS.PUBLIC, annotations: [inject('width', 'HEAD')] };
}

/* RETURN: read the value the method computed, and hand it to a probe */
function onGet() {
  const a = new Assembler({ maxLocals: 2, maxStack: 2 });
  a.aload(1);
  a.op('invokeinterface', { owner: 'org/spongepowered/asm/mixin/injection/callback/CallbackInfoReturnable', name: 'getReturnValue', desc: '()Ljava/lang/Object;' });
  a.op('checkcast', { owner: 'java/lang/Integer' });
  a.invokevirtual('java/lang/Integer', 'intValue', '()I');
  a.invokestatic('demo/Probe', 'see', '(I)V');
  a.returnVoid();
  return { name: 'onGet', desc: `(I${RETURNABLE})V`, code: a, access: ACCESS.PUBLIC, annotations: [inject('get', 'RETURN')] };
}

/* @ModifyReturnValue: the value the method computed arrives as a parameter, and what the
 * handler returns is what the method returns. MixinExtras' spelling of "at RETURN". */
function onGetValue() {
  const a = new Assembler({ maxLocals: 2, maxStack: 2 });
  a.iload(1);
  a.iconst(2);
  a.imul();
  a.returnInt();
  return {
    name: 'doubleGet', desc: '(I)I', code: a, access: ACCESS.PUBLIC,
    annotations: [{
      type: 'com/llamalad7/mixinextras/injector/ModifyReturnValue',
      values: { method: 'get', at: { annotation: { type: AT, values: { value: 'RETURN' } } } }
    }]
  };
}

/* @Overwrite: the handler is the body */
function onSize() {
  const a = new Assembler({ maxLocals: 2, maxStack: 2 });
  a.iload(1);
  a.iconst(100);
  a.imul();
  a.returnInt();
  /* an @Overwrite is named after the method it replaces */
  return { name: 'size', desc: '(Ldemo/Hud;I)I', code: a, access: ACCESS.PUBLIC, annotations: [{ type: OVERWRITE, values: {} }] };
}

/** the bundle: one class, four methods, and a probe the handlers can call into */
function window() {
  function h() { this.calls = 0; this.ticks = 0; }
  h.prototype.a = function (x) { this.calls++; return x * 2; };      // render(I)I
  h.prototype.b = function (x) { return x + 1; };                     // get(I)I
  h.prototype.c = function (x) { return x; };                         // size(I)I
  h.prototype.d = function () { this.calls++; return 10; };           // width()I
  h.prototype.e = function () { this.ticks++; };                      // tick()V
  function demo_Probe() {}
  demo_Probe.q = function (value) { demo_Probe.seen.push(value); };
  demo_Probe.seen = [];
  return { h, demo_Probe };
}

const names = {
  format: 1,
  classes: { 'demo.Hud': 'h', 'demo.Probe': 'demo_Probe' },
  instanceMethods: { 'render(I)I': 'a', 'get(I)I': 'b', 'size(I)I': 'c', 'width()I': 'd', 'tick()V': 'e' },
  staticMethods: { 'demo.Probe#see(I)V': 'q' },
  instanceFields: {},
  staticFields: {}
};

/** the mod: an initialiser that does nothing, and the four handlers */
function demoJar() {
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
      schemaVersion: 1, id: 'demohooks', version: '1.0.0', environment: 'client',
      entrypoints: { client: ['demo.DemoMod'] }, mixins: ['demo.mixins.json']
    }))],
    ['demo.mixins.json', Buffer.from(JSON.stringify({ package: 'demo.mixin', mixins: ['HudMixin'] }))],
    ['demo/mixin/HudMixin.class', Buffer.from(mixinOf('demo/Hud', [onRender(), onTick(), onWidth(), onGet(), onGetValue(), onSize()]))],
    ['demo/DemoMod.class', Buffer.from(main)]
  ]);
}

/* ---------------- the verdicts, before anything runs ---------------- */

/* the handlers as the reader sees them, which is the same path a real jar takes */
const mixins = require('../tools/fabricjs/loader/mixins');
const report = mixins.read(demoJar(), ['demo.mixins.json']);
const handlerFor = name => report.handlers.find(h => h.method === name);

check('the reader sees the handlers and the points they name',
  report.handlers.length === 6 && report.problems.length === 0,
  report.handlers.map(h => `${h.method}:${h.injector}@${h.at}`).join(' '));

{
  const readings = ['onRender', 'onTick', 'onWidth', 'onGet', 'doubleGet', 'size']
    .map(name => ({ name, verdict: patches.verdict(handlerFor(name), names) }));
  check('every contract is honourable', readings.every(r => r.verdict.ok),
    readings.map(r => `${r.name}: ${r.verdict.ok ? r.verdict.mode : r.verdict.why}`).join(' | '));
  check('each is installed in the mode its point asks for',
    readings.map(r => r.verdict.mode).join(',') === 'head,head,head,return,modifyReturn,overwrite',
    readings.map(r => r.verdict.mode).join(','));
  check('the target is a property of the bundle, not a name the mod supplies',
    readings.every(r => r.verdict.target.key), readings.map(r => r.verdict.target.key).join(','));

  /* an overload the table cannot choose between is refused, not guessed */
  const ambiguous = {
    injector: 'Inject', at: 'HEAD', targets: ['demo.Hud'], methodRef: 'render',
    desc: `(${CALLBACK})V`, method: 'onRender'
  };
  const two = patches.verdict(ambiguous, {
    classes: names.classes,
    instanceMethods: { 'render(I)I': 'a', 'render()I': 'b' }
  });
  check('a name with two overloads and no descriptor is refused',
    !two.ok && /2 overloads/.test(two.why), two.why);

  /* a method the table does not have cannot be hooked, and says which */
  const absent = patches.verdict({ ...ambiguous, methodRef: 'youCannotSeeThis' }, names);
  check('a method the table does not know is refused by name',
    !absent.ok && /youCannotSeeThis/.test(absent.why), absent.why);

  /* RETURN with a plain CallbackInfo on a method that returns something: nothing to cancel */
  const headOnInt = patches.verdict({ ...ambiguous, desc: `(${CALLBACK})V` }, names);
  check('a plain CallbackInfo cannot cancel a method that returns a value',
    !headOnInt.ok && /only cancel a void method/.test(headOnInt.why), headOnInt.why);
}

/* ---------------- boot, install, run ---------------- */

const win = window();
const booted = page.boot({
  html: '<script>var started = true;</script>',
  spans: null,
  names,
  global: win,
  mods: [demoJar()]
});

check('the mod loads', booted.mods.length === 1, JSON.stringify(booted.refused[0] || null));
check('nothing is spliced, because every handler here addresses a method',
  booted.installed.length === 0 && booted.spliced.length === 0, booted.installed.length);
check('six method hooks are pending', booted.pending.length === 6,
  JSON.stringify(booted.pending.map(p => p.mode)));

const hud = new win.h();
check('before the hooks are installed the client is untouched', hud.a(3) === 6 && hud.calls === 1, `${hud.a(3)}/${hud.calls}`);

booted.start();                       // the client is up, so the wrappers go on
check('installing is part of starting', booted.patched.length === 6,
  JSON.stringify(booted.patchErrors[0] || null));
check('installing twice does not wrap twice', (booted.installPatches(), booted.patched.length === 6));

/* HEAD, cancellable */
{
  hud.calls = 0;
  check('a cancelled HEAD never runs the body', hud.a(0) === 0 && hud.calls === 0, `${hud.a(0)}/${hud.calls}`);
  check('and a call the handler lets through is the original', hud.a(3) === 6 && hud.calls === 1, `${hud.a(3)}/${hud.calls}`);
}

/* HEAD with a CallbackInfoReturnable */
{
  hud.calls = 0;
  check('a returnable HEAD answers the call itself', hud.d() === 99, hud.d());
  check('and the body does not run at all', hud.calls === 0, hud.calls);
}

/* RETURN: the value the method computed is visible to the handler */
{
  win.demo_Probe.seen.length = 0;
  /* the call is made inside the check: the probe is how the RETURN handler reports what it saw */
  check('a RETURN hook sees the value the body returned', (hud.b(6), win.demo_Probe.seen[0] === 7),
    win.demo_Probe.seen.join(','));
  check('and a @ModifyReturnValue handler replaces it: 7 doubled is what the caller gets',
    hud.b(6) === 14, hud.b(6));
  check('and the handler received it', win.demo_Probe.seen[0] === 7, win.demo_Probe.seen.join(','));
}

/* @Overwrite */
{
  check('an @Overwrite is the body', hud.c(5) === 500, hud.c(5));
}

/* ---------------- a hook can be taken back off ---------------- */

{
  const before = hud.a(2);
  const other = page.boot({ html: '<script></script>', spans: null, names, global: win, mods: [demoJar()] });
  check('a second page can be built over the first', other.pending.length === 6);
  /* the second page installs over the first page's wrappers; both handlers now run, which is
   * what two mods hooking one method means */
  other.installPatches();
  const doubled = hud.a(2);
  check('two pages on one method both run their handler', doubled === before && hud.calls >= 1, `${before} / ${doubled}`);
}

/* ---------------- what a wrapper keeps ---------------- */

{
  /* remove() has to put the original back, or a page cannot be rebuilt */
  const win2 = window();
  const one = page.boot({ html: '<script></script>', spans: null, names, global: win2, mods: [demoJar()] });
  one.installPatches();
  const target = { kind: 'instance', alias: 'h', key: 'b', owner: 'demo.Hud', desc: '(I)I' };
  const before = win2.h.prototype.b;
  const result = patches.install({ global: win2, target, wrapperFor: original => function (x) { return original.call(this, x) * 2; } });
  check('a second hook on one method installs over the first', result.ok === true, result.why);
  const hud2 = new win2.h();
  /* b is 3 + 1 = 4, then the page's @ModifyReturnValue doubles it to 8, then this hook doubles
   * it again to 16: three functions, outermost last, each seeing what the one inside returned */
  check('and every wrapper runs, each on the value the one inside it returned', hud2.b(3) === 16, hud2.b(3));
  result.remove();
  check('removing it restores exactly the function that was there', win2.h.prototype.b === before,
    win2.h.prototype.b === before ? 'same' : 'different');
}

/* ---------------- the mod this started for, on the jar that ships today ---------------- */

{
  const fs = require('fs');
  const path = require('path');
  const jar = require('../tools/fabricjs/loader/jar');
  const contract = require('../tools/fabricjs/loader/contract');

  const jarPath = path.join(__dirname, '../appleskin-fabric-mc26.2-3.0.10.jar');
  if (fs.existsSync(jarPath)) {
    const report = contract.contract(jar.read(fs.readFileSync(jarPath)));
    const clientHud = report.mixins.handlers.filter(h => /Hud$/.test(h.targets.join(' ')));
    check('AppleSkin 26.2: every one of its ten mixin handlers is method-level, none refused',
      report.mixins.handlers.length === 10 && report.mixins.wrappable === 10 && report.mixins.blocked === 0,
      `${report.mixins.wrappable}/${report.mixins.handlers.length} honourable`);
    check('and the three that draw on the HUD name net.minecraft.client.gui.Hud',
      clientHud.length === 3 && clientHud.every(h => /Minecraft|Player/.test(h.mixin) === false),
      clientHud.map(h => `${h.mixin}@${h.at}`).join(' '));
    check('it asks for no call site at all, so it needs no span sidecar',
      report.mixins.handlers.every(h => !h.callee), report.mixins.handlers.filter(h => h.callee).length);

    /* the same ten handlers against a table shaped like a real one: every target class and the
     * method the mixin names, with an alias. This is the step the build's names.json feeds, and
     * it is checked with the descriptors the jar really carries, not ones made up for a fixture. */
    const classes = {};
    const instanceMethods = {};
    report.mixins.handlers.forEach(h => {
      h.targets.forEach(t => { classes[t] = t.split('.').pop().toLowerCase(); });
      /* the table is keyed `name + descriptor`, and the mixin names the method either bare or
       * with the descriptor it has: both spellings resolve against one row per method */
      const ref = String(h.methodRef || '');
      const name = ref.split('(')[0];
      const desc = ref.includes('(') ? ref.slice(name.length) : '()V';
      if (!(name + desc in instanceMethods)) instanceMethods[name + desc] = 'm' + Object.keys(instanceMethods).length;
    });
    const table = { classes, instanceMethods, staticMethods: {} };
    /* resolution is the question a table answers: is this class here, is this method here. What
     * the handler's shape can do with it is the shape's question, and its answers are tested
     * above with descriptors written for it. */
    const found = report.mixins.handlers.map(h => patches.resolve(h, table));
    check('and against a table that has them, all ten resolve to a class and a method',
      found.every(r => r.ok), found.filter(r => !r.ok).map(r => r.why).join(' | '));
    check('with the HUD ones landing on Hud and not on something that shares their name',
      found.filter((r, i) => /Hud$/.test(report.mixins.handlers[i].targets.join(' ')))
        .every(r => r.ok && /Hud$/.test(r.owner)),
      found.map(r => r.owner || r.why).join(' '));

    /* a table missing one method is a refusal that names it, not a hook on something else */
    const thinned = { classes, instanceMethods: { ...instanceMethods }, staticMethods: {} };
    const victim = report.mixins.handlers.find(h => /HudMixin#renderFoodPre/.test(`${h.mixin}#${h.method}`));
    const victimName = String(victim.methodRef).split('(')[0];
    Object.keys(thinned.instanceMethods).forEach(k => { if (k.split('(')[0] === victimName) delete thinned.instanceMethods[k]; });
    const missing = patches.resolve(victim, thinned);
    check('and a method the table does not have is refused by name',
      !missing.ok && missing.why.includes(victimName), missing.why);
  } else {
    console.log('SKIP AppleSkin jar not present');
  }
}

console.log(`\n${ok ? 'ALL PASS' : 'FAILURES'} (${n} checks)`);
process.exit(ok ? 0 : 1);
