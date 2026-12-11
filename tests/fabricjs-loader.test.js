/* The jar side of FabricJS: what a mod asks for, read off a real jar.
 *
 * Fixtures are files already in the repo rather than invented ones:
 *   tools/eagler-modloader/mods/modmenu-20.0.3.jar  a real Fabric mod (entrypoints,
 *                                                   nested fabric-api modules, mixins)
 *   AppleSkin-mc1.12-1.0.14.jar                     a real Forge mod, which this must refuse
 */
const fs = require('fs');
const path = require('path');
const jar = require('../tools/fabricjs/loader/jar');
const ensure = require('../tools/fabricjs/loader/mod');
const mixins = require('../tools/fabricjs/loader/mixins');
const mixins_classify = mixins.classifyMethod;
const { contract, render, splitRef } = require('../tools/fabricjs/loader/contract');

let ok = true;
const check = (label, cond, extra) => {
  if (!cond) ok = false;
  console.log((cond ? 'PASS ' : 'FAIL ') + label + (extra !== undefined ? '  [' + extra + ']' : ''));
};

const ROOT = path.join(__dirname, '..');
const MODMENU = path.join(ROOT, 'tools/eagler-modloader/mods/modmenu-20.0.3.jar');
const APPLESKIN = path.join(ROOT, 'AppleSkin-mc1.12-1.0.14.jar');

/* ---------------- a real Fabric mod ---------------- */
const files = jar.read(fs.readFileSync(MODMENU));

const mod = ensure.read(files);
check('a Fabric jar is read', mod.ok && mod.mod.id === 'modmenu', mod.errors.join('; '));
check('name and version', mod.mod.name === 'Mod Menu' && mod.mod.version === '20.0.3');
check('environment is client', mod.mod.environment === 'client');
check('the client entrypoint is found and runs',
  mod.mod.entrypoints.client.length === 1 && mod.mod.entrypoints.client[0].runs === true,
  mod.mod.entrypoints.client.map(e => e.cls).join());
check('the custom "modmenu" entrypoint is kept but not run',
  mod.mod.entrypoints.other.length === 1 && mod.mod.entrypoints.other[0].runs === false,
  mod.mod.entrypoints.other.map(e => e.key).join());
check('fabric api requirements are listed', mod.mod.fabricApi.length === 4, mod.mod.fabricApi.join());
check('the minecraft requirement is kept', /26\.2/.test(mod.mod.minecraft), mod.mod.minecraft);
check('nested jars are named', mod.mod.nestedJars.length === 5, mod.mod.nestedJars.length);

/* a nested jar is a jar: Fabric API ships its modules that way */
const inner = jar.nested(files);
const lifecycle = inner.find(n => n.name.includes('lifecycle-events'));
const lifecycleMod = lifecycle && ensure.read(lifecycle.files);
check('a nested fabric-api module reads as a mod', !!lifecycleMod && lifecycleMod.ok,
  lifecycleMod && lifecycleMod.mod && lifecycleMod.mod.id);

/* ---------------- mixins ---------------- */
const mix = mixins.read(files, mod.mod.mixins);
check('the mixin config is read', mix.configs.length === 1 && mix.configs[0].name === 'mixins.modmenu.json');
check('no mixin class is missing', mix.problems.length === 0, mix.problems.join('; '));

const handler = name => mix.handlers.find(h => h.method === name);
check('a @Shadow is honourable', handler('getHorizontalPosition') && handler('getHorizontalPosition').ok === true);
check('a @WrapOperation is not', handler('replaceInlinedConstant') && handler('replaceInlinedConstant').ok === false,
  handler('replaceInlinedConstant') && handler('replaceInlinedConstant').why);
check('a @ModifyArg is not', handler('adjustRealmsHeight') && handler('adjustRealmsHeight').ok === false);
check('an @Inject at INVOKE is not', handler('insertModMenuFullButton').at === 'INVOKE'
  && handler('insertModMenuFullButton').ok === false);
check('a MixinExtras expression point counts as a call site',
  handler('addModMenuIconWidget').at === 'MIXINEXTRAS:EXPRESSION' && handler('addModMenuIconWidget').ok === false,
  handler('addModMenuIconWidget').at);
check('every handler knows its target', mix.handlers.every(h => h.targets.length > 0),
  mix.handlers.filter(h => !h.targets.length).map(h => h.mixin).join());
check('the tally matches the handlers', mix.wrappable + mix.blocked === mix.handlers.length,
  `${mix.wrappable}+${mix.blocked} of ${mix.handlers.length}`);

/* ---------------- symbols, with and without a name table ---------------- */
const stated = contract(files);
check('the contract states symbols without a table', stated.verdict === 'states-only', stated.verdict);
check('minecraft symbols are found', stated.counts.mc > 50, stated.counts.mc);
check('fabric api symbols are found', stated.counts.fabric > 5, stated.counts.fabric);
check('own classes are not counted as external', stated.counts.other > 0 && !stated.symbols.mc.includes('com.terraformersmc.modmenu.ModMenu'));

/* a table that knows one Minecraft class: that one resolves, the rest do not */
const oneKnown = {
  classes: { 'net.minecraft.client.gui.screens.TitleScreen': 'nmcgs_TitleScreen' },
  instanceMethods: {}, staticMethods: {}, instanceFields: {}, staticFields: {}
};
const withNames = contract(files, { names: oneKnown });
check('with a table, unresolved is reported', withNames.verdict === 'unresolved', withNames.verdict);
check('the known class is not in the unresolved list',
  !withNames.unresolved.classes.includes('net.minecraft.client.gui.screens.TitleScreen'));
check('the unknown ones are, by name',
  withNames.unresolved.classes.includes('net.minecraft.client.gui.screens.Screen'),
  withNames.unresolved.classes.slice(0, 3).join(', '));
check('missing methods are listed with their owner',
  withNames.unresolved.methods.length > 0 && withNames.unresolved.methods[0].includes('#'),
  withNames.unresolved.methods[0]);

/* the rendered report says the thing a human needs to see */
const text = render(withNames);
check('the report names the mod and its verdict', /modmenu/.test(text) && /verdict: unresolved/.test(text));
check('the report lists what is out of reach', /out of reach/.test(text));
check('the report counts the symbols', /symbols: minecraft \d+/.test(text));

/* ---------------- a Forge jar is refused, by name ---------------- */
const forge = jar.read(fs.readFileSync(APPLESKIN));
const refuse = contract(forge);
check('a Forge jar is refused', refuse.verdict === 'refused', refuse.verdict);
check('and told where to go instead', /forgejs/.test(refuse.errors.join(' ')), refuse.errors[0]);

/* ---------------- reference splitting ---------------- */
const ref = splitRef('net.minecraft.client.Minecraft#getInstance ()Lnet/minecraft/client/Minecraft;');
check('a method reference splits into owner, name and descriptor',
  ref.owner === 'net.minecraft.client.Minecraft' && ref.name === 'getInstance'
  && ref.desc === '()Lnet/minecraft/client/Minecraft;');
check('a name table key is built the way names.json writes it',
  `${ref.name}${ref.desc}` === 'getInstance()Lnet/minecraft/client/Minecraft;');

/* ---------------- the survey: buckets, from real jars ---------------- */
const survey = require('../tools/fabricjs/loader/survey');
const rows = survey.collect([path.join(ROOT, 'tools/eagler-modloader/mods')]);
const byName = n => rows.find(r => r.file.startsWith(n));

check('a jar with call-site mixins is "blocked"', byName('modmenu') && byName('modmenu').bucket === 'blocked',
  byName('modmenu') && byName('modmenu').bucket);
check('a jar with no entrypoints is a library, not a refusal',
  byName('fabric-api') && byName('fabric-api').bucket === 'library', byName('fabric-api') && byName('fabric-api').why);
check('the summary counts loadable jars apart from blocked ones',
  survey.summary(rows).loadableJars === 0 && survey.summary(rows).blocked === 1,
  JSON.stringify(survey.summary(rows)));
check('nothing in this folder is refused', survey.summary(rows).refused === 0);
check('the rendered survey states the handler split', /1 honourable \(13%\)/.test(survey.render(rows)),
  survey.render(rows).split('\n').pop());

/* ---------------- with a name table, the accessor half stops being out of reach -------------
 * The table is built here from the jar's own accessors, one alias per member, because this
 * checkout does not carry the table the build produces. What is being checked is the rule, not
 * the aliases: a member the table names lifts its handler, a member it lacks keeps it blocked. */
{
  const prPath = path.join(ROOT, 'particlerain-4.0.4+26.2-fabric.jar');
  if (!fs.existsSync(prPath)) {
    console.log('SKIP Particle Rain is not in the checkout: its accessors go unmeasured here');
  } else {
    const accessors = require('../tools/fabricjs/runtime/accessors');
    const files = jar.read(fs.readFileSync(prPath));
    const mod = ensure.read(files);
    const report = mixins.read(files, mod.mod.mixins);
    /* names.json is three flat maps — class -> alias, `name+desc` -> alias, field -> alias —
     * because TeaVM hands every member of a shape the same alias */
    const names = { classes: {}, instanceMethods: {}, instanceFields: {}, staticMethods: {} };
    let n = 0;
    report.accessors.forEach(a => {
      const owner = String(a.target).replace(/\//g, '.');
      names.classes[owner] = 'c' + (n++);
      if (a.kind === 'invoke') names.instanceMethods[a.member + a.desc] = 'm' + n;
      else names.instanceFields[a.member] = 'f' + n;
      n++;
    });
    const planned = accessors.plan(report.accessors, names);
    check('every one of Particle Rain\'s 14 accessors maps once the table carries its member',
      planned.calls.size === 14 && planned.refused.length === 0,
      `${planned.calls.size} mapped, ${planned.refused.length} refused`);

    const withoutTable = survey.collect([prPath])[0];
    const withTable = survey.collect([prPath], names)[0];
    check('a table turns 9 of 32 honourable into 23 of 32', withoutTable.ok === 9 && withTable.ok === 23,
      `${withoutTable.ok} -> ${withTable.ok}`);
    check('and the jar stops being blocked by its accessors, only by its call sites',
      withoutTable.bucket === 'blocked' && withTable.bucket === 'blocked' && withTable.blocked === 9,
      `${withoutTable.bucket} ${withoutTable.blocked} -> ${withTable.bucket} ${withTable.blocked}`);

    /* one member removed: that accessor goes back to being refused, by name, and the count says so */
    delete names.instanceFields['xd'];
    const missing = accessors.plan(report.accessors, names);
    /* both the getter and the setter of that one field go with it, and each says so by name */
    check('a member the table lacks is refused with the class and the member named',
      missing.refused.length === 2 &&
      missing.refused.every(r => /net\.minecraft\.client\.particle\.Particle#xd\b/.test(r.why)),
      missing.refused.length ? missing.refused.map(r => r.method).join(' ') : '(nothing refused)');
  }
}

/* ---------------- Particle Rain, from its jar: where its 32 handlers actually land -------- */
{
  const prPath = path.join(ROOT, 'particlerain-4.0.4+26.2-fabric.jar');
  if (!fs.existsSync(prPath)) {
    console.log('SKIP Particle Rain is not in the checkout: its handlers go unmeasured here');
  } else {
    const files = jar.read(fs.readFileSync(prPath));
    const mod = ensure.read(files);
    const report = mixins.read(files, mod.mod.mixins);
    const kinds = {};
    report.handlers.forEach(h => { kinds[h.injector] = (kinds[h.injector] || 0) + 1; });
    check('Particle Rain declares 32 mixin handlers and nine of them can be honoured today',
      report.handlers.length === 32 && report.wrappable === 9,
      `${report.handlers.length} handlers, ${report.wrappable} ok, ${report.blocked} blocked`);
    check('its handlers are counted by kind, not lumped together',
      kinds.Inject === 10 && kinds.Shadow === 1 && kinds.Accessor === 8 &&
      kinds.Invoker === 6 && kinds.WrapOperation === 6 && kinds.ModifyExpressionValue === 1,
      JSON.stringify(kinds));
    const blockedKinds = {};
    report.handlers.filter(h => !h.ok).forEach(h => { blockedKinds[h.injector] = (blockedKinds[h.injector] || 0) + 1; });
    check('and the 23 it cannot have are fourteen accessors, seven call sites and two INVOKE points',
      blockedKinds.Accessor === 8 && blockedKinds.Invoker === 6 && blockedKinds.WrapOperation === 6 &&
      blockedKinds.Inject === 2 && blockedKinds.ModifyExpressionValue === 1,
      JSON.stringify(blockedKinds));
    check('and every blocked handler carries a reason of its own',
      report.handlers.filter(h => !h.ok).every(h => typeof h.why === 'string' && h.why.length > 10),
      report.handlers.find(h => !h.ok).why);
  }
}

/* ---------------- accessors: a method added to the target, not a member lookup ---------------- */
{
  const acc = mixins_classify({
    name: 'getParticles',
    desc: '()Ljava/util/List;',
    annotations: [{ type: 'org.spongepowered.asm.mixin.gen.Accessor', values: { value: 'particles' } }]
  })[0];
  check('an @Accessor is refused by name rather than counted as a member lookup',
    acc && acc.injector === 'Accessor' && acc.ok === false && /binder/.test(acc.why), acc && acc.why);
  check('and it carries the member it was asked to expose', acc && acc.member === 'particles', acc && acc.member);

  const inv = mixins_classify({
    name: 'spawnParticle',
    desc: '(Lnet/minecraft/core/particles/ParticleOptions;)V',
    annotations: [{ type: 'org.spongepowered.asm.mixin.gen.Invoker', values: { value: 'add' } }]
  })[0];
  check('an @Invoker is refused the same way, with its own word for why',
    inv && inv.ok === false && /adds spawnParticle/.test(inv.why), inv && inv.why);

  const shadow = mixins_classify({
    name: 'random',
    desc: 'Ljava/util/Random;',
    annotations: [{ type: 'org.spongepowered.asm.mixin.Shadow', values: {} }]
  })[0];
  check('a @Shadow is still honoured: it names a member of the target the binder resolves',
    shadow && shadow.ok === true, shadow && shadow.why);
}

/* ---------------- hook points: what a build would have to instrument ---------------- */
const hooks = require('../tools/fabricjs/loader/hookpoints');
const siteList = hooks.sitesOf(MODMENU);
check('every handler that cannot be honoured becomes a hook point', siteList.length === mix.blocked, siteList.length);
check('a hook point names the method and the callee it patches',
  siteList.every(s => s.owner && s.method) && siteList.some(s => /^(L|net\/)/.test(s.callee) || s.callee === ''),
  siteList[0] && `${siteList[0].method} <- ${siteList[0].callee.slice(0, 40)}`);
check('honourable handlers are not hook points', !siteList.some(s => s.injector === 'Shadow'));
const built = hooks.build([MODMENU]);
check('the set is deduplicated by site', built.summary.handlers === mix.blocked && built.summary.sites <= mix.blocked,
  JSON.stringify(built.summary));

console.log(ok ? '\nALL PASS' : '\nFAILURES');
process.exit(ok ? 0 : 1);
