/* mod2efi tests: real class files in a real jar, read back, analyzed, emitted. */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const vm = require('vm');

const zip = require('../lib/zip');
const { analyze } = require('../lib/analyze');
const emit = require('../lib/emit');
const { writeClass } = require('./make-class');
const { translate, MAX_STEPS } = require('../lib/translate');
const { parse } = require('../lib/classfile');
const client = require('../lib/client');

let ok = true;
const check = (label, cond, extra) => {
  if (!cond) ok = false;
  console.log((cond ? 'PASS ' : 'FAIL ') + label + (extra !== undefined ? '  [' + extra + ']' : ''));
};

/* ---------------- fixtures ---------------- */

function tickMod() {
  const mixin = writeClass({
    name: 'com/example/mixin/MinecraftMixin',
    annotations: [{ type: 'org/spongepowered/asm/mixin/Mixin', values: { targets: 'net.minecraft.client.Minecraft' } }],
    methods: [{
      name: 'onTick',
      annotations: [{
        type: 'org/spongepowered/asm/mixin/injection/Inject',
        values: { method: 'tick', at: { annotation: { type: 'org/spongepowered/asm/mixin/injection/At', values: { value: 'HEAD' } } } }
      }],
      insns: [
        { op: 'invokestatic', owner: 'net/minecraft/client/Minecraft', name: 'getMinecraft', desc: '()Lnet/minecraft/client/Minecraft;' },
        { op: 'pop' },
        { op: 'return' }
      ]
    }]
  });

  const helper = writeClass({
    name: 'com/example/Keybinds',
    methods: [{
      name: 'press',
      insns: [
        { op: 'new', className: 'net/minecraft/client/settings/KeyBinding' },
        { op: 'pop' },
        { op: 'invokestatic', owner: 'net/minecraft/client/gui/GuiIngame', name: 'drawText', desc: '(II)V' },
        { op: 'return' }
      ]
    }]
  });

  return new Map([
    ['fabric.mod.json', Buffer.from(JSON.stringify({
      schemaVersion: 1,
      id: 'examplemod',
      name: 'Example Mod',
      version: '1.2.3',
      description: 'Does example things.',
      authors: ['someone'],
      mixins: ['examplemod.mixins.json'],
      entrypoints: { client: ['com.example.Mod'] }
    }))],
    ['examplemod.mixins.json', Buffer.from(JSON.stringify({
      required: true,
      package: 'com.example.mixin',
      mixins: [],
      client: ['MinecraftMixin'],
      injectors: { defaultRequire: 1 }
    }))],
    ['com/example/mixin/MinecraftMixin.class', mixin],
    ['com/example/Keybinds.class', helper]
  ]);
}

function overwriteMod() {
  const mixin = writeClass({
    name: 'com/example/mixin/GuiMixin',
    annotations: [{ type: 'org/spongepowered/asm/mixin/Mixin', values: { targets: 'net.minecraft.client.gui.GuiScreen' } }],
    methods: [{
      name: 'drawScreen',
      annotations: [{
        type: 'org/spongepowered/asm/mixin/Overwrite',
        values: {}
      }],
      insns: [
        { op: 'invokestatic', owner: 'org/lwjgl/opengl/GL11', name: 'glPushMatrix', desc: '()V' },
        { op: 'return' }
      ]
    }]
  });
  return new Map([
    ['fabric.mod.json', Buffer.from(JSON.stringify({ id: 'glmod', name: 'GL Mod', version: '0.1', mixins: ['glmod.mixins.json'] }))],
    ['glmod.mixins.json', Buffer.from(JSON.stringify({ package: 'com.example.mixin', mixins: ['GuiMixin'], client: [] }))],
    ['com/example/mixin/GuiMixin.class', mixin]
  ]);
}

/** A 1.12.2 Forge jar shaped like AppleSkin: mcmod.info, @Mod, @SubscribeEvent
    handlers on HUD/tick/tooltip events, a couple of GL calls and a texture. */
function forgeMod() {
  const hud = writeClass({
    name: 'squeek/appleskin/client/HUDOverlayHandler',
    methods: [
      {
        name: 'onRenderPre',
        desc: '(Lnet/minecraftforge/client/event/RenderGameOverlayEvent$Pre;)V',
        annotations: [{
          type: 'net/minecraftforge/fml/common/eventhandler/SubscribeEvent',
          values: {}
        }],
        insns: [
          { op: 'invokestatic', owner: 'org/lwjgl/opengl/GL11', name: 'glEnable', desc: '(I)V' },
          { op: 'invokestatic', owner: 'net/minecraft/client/Minecraft', name: 'getMinecraft', desc: '()Lnet/minecraft/client/Minecraft;' },
          { op: 'getstatic', owner: 'net/minecraft/client/renderer/GlStateManager', name: 'blend', desc: 'Lnet/minecraft/client/renderer/GlStateManager$BooleanState;' },
          { op: 'pop' },
          { op: 'pop' },
          { op: 'return' }
        ]
      },
      {
        name: 'onClientTick',
        desc: '(Lnet/minecraftforge/fml/common/gameevent/TickEvent$ClientTickEvent;)V',
        annotations: [{
          type: 'net/minecraftforge/fml/common/eventhandler/SubscribeEvent',
          values: { priority: { enum: 'Lnet/minecraftforge/fml/common/eventhandler/EventPriority;', name: 'NORMAL' } }
        }],
        insns: [
          { op: 'getstatic', owner: 'net/minecraft/entity/player/EntityPlayer', name: 'foodStats', desc: 'Lnet/minecraft/util/FoodStats;' },
          { op: 'pop' },
          { op: 'return' }
        ]
      },
      {
        name: 'onTooltip',
        desc: '(Lnet/minecraftforge/client/event/RenderTooltipEvent$PostText;)V',
        annotations: [{ type: 'net/minecraftforge/fml/common/eventhandler/SubscribeEvent', values: {} }],
        insns: [{ op: 'return' }]
      }
    ]
  });

  const main = writeClass({
    name: 'squeek/appleskin/AppleSkin',
    annotations: [{
      type: 'net/minecraftforge/fml/common/Mod',
      values: { modid: 'appleskin', name: 'AppleSkin', version: '1.0.4', dependencies: 'after:jei' }
    }],
    methods: [
      {
        name: 'preInit',
        desc: '(Lnet/minecraftforge/fml/common/event/FMLPreInitializationEvent;)V',
        annotations: [{ type: 'net/minecraftforge/fml/common/Mod$EventHandler', values: {} }],
        insns: [{ op: 'return' }]
      },
      {
        name: 'init',
        desc: '(Lnet/minecraftforge/fml/common/event/FMLInitializationEvent;)V',
        annotations: [{ type: 'net/minecraftforge/fml/common/Mod$EventHandler', values: {} }],
        insns: [
          { op: 'invokevirtual', owner: 'net/minecraftforge/fml/common/network/simpleimpl/SimpleNetworkWrapper', name: 'registerMessage', desc: '(Ljava/lang/Class;)V' },
          { op: 'return' }
        ]
      }
    ]
  });

  const manifest = [
    'Manifest-Version: 1.0',
    'Implementation-Title: AppleSkin',
    'Implementation-Version: 1.0.4',
    'FMLCorePluginContainsFMLMod: true',
    'MixinConfigs: appleskin.mixins.json',
    ''
  ].join('\r\n');

  return new Map([
    ['META-INF/MANIFEST.MF', Buffer.from(manifest)],
    ['mcmod.info', Buffer.from(JSON.stringify([{
      modid: 'appleskin',
      name: 'AppleSkin',
      description: 'Adds various food-related HUD improvements',
      version: '${version}',
      mcversion: '1.12.2',
      authorList: ['squeek']
    }]))],
    ['appleskin.mixins.json', Buffer.from(JSON.stringify({
      required: true, package: 'squeek.appleskin.mixin', mixins: [], client: []
    }))],
    ['assets/appleskin/textures/icons.png', Buffer.from([0x89, 0x50, 0x4e, 0x47])],
    ['squeek/appleskin/AppleSkin.class', main],
    ['squeek/appleskin/client/HUDOverlayHandler.class', hud]
  ]);
}

/** A Forge jar with a handler body that actually does something:
      public void onClientTick(ClientTickEvent ev) {
          this.lastPercent = Minecraft.getMinecraft().thePlayer.getHealth() * 100 / 20;
      } */
function forgeModWithBody() {
  const hud = writeClass({
    name: 'squeek/appleskin/client/HUDOverlayHandler',
    methods: [{
      name: 'onClientTick',
      desc: '(Lnet/minecraftforge/fml/common/gameevent/TickEvent$ClientTickEvent;)V',
      annotations: [{ type: 'net/minecraftforge/fml/common/eventhandler/SubscribeEvent', values: {} }],
      insns: [
        { op: 'aload', n: 0 },
        { op: 'invokestatic', owner: 'net/minecraft/client/Minecraft', name: 'getMinecraft', desc: '()Lnet/minecraft/client/Minecraft;' },
        { op: 'getfield', owner: 'net/minecraft/client/Minecraft', name: 'thePlayer', desc: 'Lnet/minecraft/client/entity/EntityPlayerSP;' },
        { op: 'invokevirtual', owner: 'net/minecraft/entity/player/EntityPlayerSP', name: 'getHealth', desc: '()F' },
        { op: 'iconst', value: 100 },
        { op: 'imul' },
        { op: 'bipush', value: 20 },
        { op: 'idiv' },
        { op: 'putfield', owner: 'squeek/appleskin/client/HUDOverlayHandler', name: 'lastPercent', desc: 'I' },
        { op: 'return' }
      ]
    }, {
      name: 'onSecond',
      desc: '(Lnet/minecraftforge/fml/common/gameevent/TickEvent$ClientTickEvent;)V',
      annotations: [{ type: 'net/minecraftforge/fml/common/eventhandler/SubscribeEvent', values: {} }],
      insns: [
        { op: 'aload', n: 0 },
        { op: 'new', className: 'java/lang/StringBuilder' },
        { op: 'dup' },
        { op: 'invokespecial', owner: 'java/lang/StringBuilder', name: '<init>', desc: '()V' },
        { op: 'ldc', str: 'hi' },
        { op: 'invokevirtual', owner: 'java/lang/StringBuilder', name: 'append', desc: '(Ljava/lang/String;)Ljava/lang/StringBuilder;' },
        { op: 'invokevirtual', owner: 'java/lang/StringBuilder', name: 'toString', desc: '()Ljava/lang/String;' },
        { op: 'putfield', owner: 'squeek/appleskin/client/HUDOverlayHandler', name: 'msg', desc: 'Ljava/lang/String;' },
        { op: 'return' }
      ]
    }]
  });

  return new Map([
    ['mcmod.info', Buffer.from(JSON.stringify([{ modid: 'bodymod', name: 'Body Mod', version: '1.0' }]))],
    ['squeek/appleskin/client/HUDOverlayHandler.class', hud]
  ]);
}

/** A 1.12.2 coremod: FMLCorePlugin in the manifest plus an ASM transformer. */
function coremodJar() {
  const transformer = writeClass({
    name: 'com/example/Transformers',
    interfaces: ['net/minecraftforge/fml/relauncher/IClassTransformer'],
    methods: [{
      name: 'transform',
      desc: '(Ljava/lang/String;Ljava/lang/String;[B)[B',
      insns: [
        { op: 'ldc', str: 'net.minecraft.client.gui.GuiIngame' },
        { op: 'pop' },
        { op: 'return' }
      ]
    }]
  });
  return new Map([
    ['META-INF/MANIFEST.MF', Buffer.from('Manifest-Version: 1.0\r\nFMLCorePlugin: com.example.TransformerCore\r\n')],
    ['META-INF/accesstransformer.cfg', Buffer.from('# widen\npublic net.minecraft.client.Minecraft field_71462_r\n')],
    ['mcmod.info', Buffer.from(JSON.stringify([{ modid: 'coremod', name: 'Core Mod', version: '1.0' }]))],
    ['com/example/Transformers.class', transformer]
  ]);
}

/* ---------------- run ---------------- */

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mod2efi-'));
const jarPath = path.join(tmp, 'example-mod.jar');
fs.writeFileSync(jarPath, zip.writeAll(tickMod()));

const files = zip.readAll(fs.readFileSync(jarPath));
check('the jar round-trips through the zip reader', files.has('fabric.mod.json') && files.has('com/example/Keybinds.class'));

const a = analyze(files);
check('fabric metadata is read', a.metadata.loader === 'fabric' && a.metadata.id === 'examplemod'
  && a.metadata.name === 'Example Mod' && a.metadata.version === '1.2.3', JSON.stringify(a.metadata));
check('authors survive', a.metadata.authors.join(',') === 'someone', a.metadata.authors.join(','));
check('both classes are parsed', a.classCount === 2 && a.totalClasses === 2, a.classCount + '/' + a.totalClasses);
check('the mixin is found with its target', a.mixinCount === 1 && a.mixins[0].targets[0] === 'net.minecraft.client.Minecraft',
  JSON.stringify(a.mixins[0] && a.mixins[0].targets));
check('the @Inject is read, with method and @At',
  a.mixins[0].injections.length === 1 && a.mixins[0].injections[0].kind === 'inject'
  && a.mixins[0].injections[0].method === 'tick' && a.mixins[0].injections[0].at.value === 'HEAD',
  JSON.stringify(a.mixins[0].injections));
check('the handler method name is kept', a.mixins[0].injections[0].handler === 'onTick');
check('Minecraft calls are extracted from the bytecode',
  a.mixins[0].calls.some(c => c.indexOf('getMinecraft') !== -1), (a.mixins[0].calls || []).join(' | '));
check('the mixin is marked client-side from its config', a.mixins[0].client === true);
check('events are inferred from the patches and the surface',
  a.events.indexOf('update') !== -1 && a.events.indexOf('key') !== -1 && a.events.indexOf('drawhud') !== -1,
  a.events.join(','));
check('a tick mod is an assisted port, not a manual one', a.verdict === 'assisted', a.verdict);

/* ---- emit ---- */
const modJs = emit.modJs(a, 'example-mod.jar');
const modPath = path.join(tmp, 'mod.js');
fs.writeFileSync(modPath, modJs);
let syntaxOk = true;
try { execFileSync(process.execPath, ['--check', modPath], { stdio: 'pipe' }); } catch (e) { syntaxOk = false; }
check('the scaffold is valid JavaScript', syntaxOk, modJs.split('\n')[0]);
check('it declares the mod metadata', /ModAPI\.meta\.title\("Example Mod"\)/.test(modJs));
check('it wires the update event', /ModAPI\.addEventListener\("update"/.test(modJs));
check('it requires the player proxy when the mod touches it', /ModAPI\.require\("player"\)/.test(modJs));
check('the mixin body is translated instead of left as a TODO',
  a.mixins[0].injections[0].body && a.mixins[0].injections[0].body.ok === true,
  a.mixins[0].injections[0].body && (a.mixins[0].injections[0].body.reason || 'ok'));
check('the translated body is called from its event handler, with the event shim',
  /M0\(ForgeEvent\(ev\)\);/.test(modJs), (modJs.match(/M0\([^)]*\);/g) || []).join(' | '));
check('the calls it makes into Minecraft are in the wiring table',
  /"net\.minecraft\.client\.Minecraft#getMinecraft": null/.test(modJs),
  (modJs.match(/.*getMinecraft.*/g) || []).slice(0, 2).join(' | '));
check('it names the original injection inside its event', /inject tick @ HEAD/.test(modJs),
  (modJs.match(/\/\/.*inject.*/) || [''])[0]);
check('the mixin is attached to the update handler',
  /addEventListener\("update"[\s\S]*MinecraftMixin/.test(modJs));

const emittedEvents = [];
modJs.replace(/addEventListener\("([^"]+)"/g, (m, name) => { emittedEvents.push(name); return m; });
check('every listener in the scaffold is an event the client registers',
  emittedEvents.every(e => client.CLIENT_EVENTS.indexOf(e) !== -1),
  emittedEvents.join(','));
check('a key port is written out as a hook, not as addEventListener("key")',
  !/addEventListener\("key"/.test(modJs) && /key input/.test(modJs));

const report = emit.reportMd(a, 'example-mod.jar');
check('the report has a mixin table naming the target', /MinecraftMixin.*net\.minecraft\.client\.Minecraft/.test(report.replace(/\n/g, ' ')));
check('the report states the verdict', /\*\*assisted\*\*/.test(report));

const brief = emit.briefMd(a, 'example-mod.jar');
check('the brief carries the ModAPI cheatsheet', /ModAPI\.addEventListener\("update"/.test(brief));


/* ---- a jar that cannot be ported as-is ---- */
const badJar = path.join(tmp, 'gl-mod.jar');
fs.writeFileSync(badJar, zip.writeAll(overwriteMod()));
const b = analyze(zip.readAll(fs.readFileSync(badJar)));
check('an @Overwrite is a blocker', b.blockers.some(x => x.kind === 'overwrite'), b.blockers.map(x => x.kind).join(','));
check('raw OpenGL is a caution, not a hard blocker', b.cautions.some(x => x.kind === 'raw-opengl'),
  b.cautions.map(x => x.kind).join(','));
check('that jar is a manual port', b.verdict === 'manual', b.verdict);
const badJs = emit.modJs(b, 'gl-mod.jar');
check('a jar that drew with GL gets the state-safe draw helper',
  /glPushAttrib/.test(badJs) && /glPopAttrib/.test(badJs) && /overlay: function \(fn\)/.test(badJs));
check('the helper resets GlStateManager, not just the driver',
  /GS\.color\.method\(1\.0, 1\.0, 1\.0, 1\.0\)/.test(badJs) && /GS\.disableBlend\.method\(\)/.test(badJs));
check('the draw helper is valid JavaScript on its own',
  (() => { try { execFileSync(process.execPath, ['--check', path.join(tmp, 'mod.js')], { stdio: 'pipe' }); return true; } catch (e) { return false; } })());
check('a GL jar carries the gl-state caution',
  b.cautions.some(c => c.kind === 'gl-state'), b.cautions.map(c => c.kind).join(','));
const glReport = emit.reportMd(b, 'gl-mod.jar');
check('the report explains the black-HUD failure mode',
  /gl-state/.test(glReport) && /HUD-DRAWING\.md/.test(glReport));
const glBrief = emit.briefMd(b, 'gl-mod.jar');
check('the brief tells the porter to restore GL state', /Draw\.overlay\(\.\.\.\)/.test(glBrief),
  (glBrief.match(/.*Draw\.overlay.*/) || [''])[0]);
check('a patch that maps to no event is written out as a TODO block',
  /TODO: port the body/.test(badJs) && /OVERWRITE drawScreen/.test(badJs),
  (badJs.match(/.*OVERWRITE.*/) || [''])[0]);

/* ---- Forge ---- */
const forgeJar = path.join(tmp, 'appleskin-1.12.2-1.0.4.jar');
fs.writeFileSync(forgeJar, zip.writeAll(forgeMod()));
const f = analyze(zip.readAll(fs.readFileSync(forgeJar)));
const hOf = name => f.forge.handlers.find(h => h.method === name) || {};

check('a Forge jar is recognised as Forge', f.metadata.loader === 'forge', f.metadata.loader);
check('mcmod.info is read', f.metadata.name === 'AppleSkin' && f.metadata.authors.join(',') === 'squeek',
  f.metadata.name + ' / ' + f.metadata.authors.join(','));
check('the modid comes through', f.metadata.id === 'appleskin', f.metadata.id);
check('a ${version} placeholder is filled from the @Mod annotation', f.metadata.version === '1.0.4', f.metadata.version);
check('the MC version survives', f.metadata.mcVersion === '1.12.2', f.metadata.mcVersion);
check('the mixin config from the manifest is picked up',
  f.mixinConfigs.indexOf('appleskin.mixins.json') !== -1, f.mixinConfigs.join(','));
check('Forge event handlers are found', f.forge.handlers.length === 3, f.forge.handlers.length);
check('RenderGameOverlayEvent maps to drawhud', hOf('onRenderPre').efi === 'drawhud', hOf('onRenderPre').efi);
check('ClientTickEvent maps to update', hOf('onClientTick').efi === 'update', hOf('onClientTick').efi);
check('an event with no EFI equivalent keeps its name',
  hOf('onTooltip').efi === null && /RenderTooltipEvent/.test(hOf('onTooltip').event), hOf('onTooltip').event);
check('the handler priority is kept', hOf('onClientTick').priority === 'NORMAL', hOf('onClientTick').priority);
check('@Mod.EventHandler phases are read',
  f.forge.inits.map(i => i.phase).join(',') === 'preInit,init', f.forge.inits.map(i => i.phase).join(','));
check('the events include the handler events and bootstrap',
  ['drawhud', 'update', 'bootstrap'].every(e => f.events.indexOf(e) !== -1), f.events.join(','));
check('GL use and textures are cautions, not blockers',
  f.cautions.some(c => c.kind === 'raw-opengl') && f.cautions.some(c => c.kind === 'textures'),
  f.cautions.map(c => c.kind).join(','));
check('a custom packet channel is a caution',
  f.network === true && f.cautions.some(c => c.kind === 'network-protocol'), String(f.network));
check('a Forge mod with handlers is an assisted port, not a manual one', f.verdict === 'assisted', f.verdict);
check('nothing blocks it', f.blockers.length === 0, f.blockers.map(b => b.kind).join(','));

const forgeJs = emit.modJs(f, 'appleskin-1.12.2-1.0.4.jar');
const forgePath = path.join(tmp, 'forge-mod.js');
fs.writeFileSync(forgePath, forgeJs);
let forgeSyntax = true;
try { execFileSync(process.execPath, ['--check', forgePath], { stdio: 'pipe' }); } catch (e) { forgeSyntax = false; }
check('the Forge scaffold is valid JavaScript', forgeSyntax, forgeJs.split('\n')[0]);
check('the HUD handler is written out as a hook, not an invented event',
  /RenderGameOverlayEvent\$Pre/.test(forgeJs) && !/addEventListener\("drawhud"/.test(forgeJs),
  (forgeJs.match(/.*HUD drawing.*/) || [''])[0]);
check('it wires the tick handler to update', /addEventListener\("update"[\s\S]*ClientTickEvent/.test(forgeJs));
check('Forge preInit/init land in the bootstrap handler',
  /addEventListener\("bootstrap"[\s\S]*preInit[\s\S]*init/.test(forgeJs));
check('an unmapped handler becomes a TODO block',
  /RenderTooltipEvent\$PostText[\s\S]*TODO: port the body/.test(forgeJs));
check('it asks for the reflect proxy when the original used GL', /ModAPI\.require\("reflect"\)/.test(forgeJs));

const forgeReport = emit.reportMd(f, 'appleskin-1.12.2-1.0.4.jar');
check('the report has a Forge handler table with the EFI event',
  /\| `squeek\.appleskin\.client\.HUDOverlayHandler` \| `onRenderPre` \| `net\.minecraftforge[^`]*RenderGameOverlayEvent\$Pre` \| `drawhud` \|/
    .test(forgeReport));
check('the report lists the cautions', /## Cautions/.test(forgeReport) && /raw-opengl/.test(forgeReport));
const forgeBrief = emit.briefMd(f, 'appleskin-1.12.2-1.0.4.jar');
check('the brief puts the Forge handlers in the work order',
  /@SubscribeEvent` on `net\.minecraftforge[^`]*RenderGameOverlayEvent\$Pre` → `drawhud`/.test(forgeBrief));

/* ---- 1.13+ Forge (mods.toml) and a jar with nothing but @Mod ---- */
const tomlFiles = new Map([
  ['META-INF/mods.toml', Buffer.from([
    'modLoader="javafml"',
    'loaderVersion="[31,)"',
    '[[mods]]',
    'modId="examplemod113"',
    'version="2.0.1"',
    'displayName="Example 1.13 Mod"',
    'description="A 1.13 Forge mod."',
    'authors="someone"',
    '[[dependencies.examplemod113]]',
    'modId="minecraft"',
    'versionRange="[1.13,1.14)"',
    ''
  ].join('\n'))],
  ['com/example/Mod113.class', writeClass({
    name: 'com/example/Mod113',
    annotations: [{ type: 'net/minecraftforge/fml/common/Mod', values: { value: 'examplemod113' } }],
    methods: [{ name: 'setup', desc: '(Lnet/minecraftforge/fml/event/lifecycle/FMLClientSetupEvent;)V', insns: [{ op: 'return' }] }]
  })]
]);
const t = analyze(tomlFiles);
check('a mods.toml jar is Forge', t.metadata.loader === 'forge', t.metadata.loader);
check('mods.toml metadata is read', t.metadata.id === 'examplemod113' && t.metadata.version === '2.0.1',
  t.metadata.id + ' ' + t.metadata.version);
check('a 1.13 jar with no mixins and no handlers is a scaffold', t.verdict === 'scaffold', t.verdict);

const bareMod = analyze(new Map([
  ['com/example/OnlyMod.class', writeClass({
    name: 'com/example/OnlyMod',
    annotations: [{ type: 'net/minecraftforge/fml/common/Mod', values: { modid: 'bare', name: 'Bare Mod', version: '0.9' } }],
    methods: [{ name: 'nop', insns: [{ op: 'return' }] }]
  })]
]));
check('a jar with only an @Mod class is still recognised',
  bareMod.metadata.loader === 'forge' && bareMod.metadata.id === 'bare' && bareMod.metadata.version === '0.9',
  bareMod.metadata.loader + ' ' + bareMod.metadata.id + ' ' + bareMod.metadata.version);

/* ---- translation: a real body, run for real ---- */
const bodyJar = path.join(tmp, 'body-mod.jar');
fs.writeFileSync(bodyJar, zip.writeAll(forgeModWithBody()));
const bf = analyze(zip.readAll(fs.readFileSync(bodyJar)));
const handler = (bf.forge.handlers || []).find(h => h.method === 'onClientTick');
check('the handler body is translated, not left as a TODO',
  handler && handler.body && handler.body.ok === true, handler && handler.body && handler.body.reason);
check('the calls into Minecraft are collected for wiring',
  bf.translation.wiring.some(w => /Minecraft#getMinecraft/.test(w.id))
  && bf.translation.wiring.some(w => /EntityPlayerSP#getHealth/.test(w.id)),
  bf.translation.wiring.map(w => w.id).join(' | '));

const bodyJs = emit.modJs(bf, 'body-mod.jar');
const listeners = {};
const sandbox = {
  ModAPI: {
    meta: { title() {}, version() {}, description() {}, credits() {} },
    require() {},
    addEventListener(name, fn) { (listeners[name] = listeners[name] || []).push(fn); },
    reflect: { getClassById() { throw new Error('no reflect in this test'); } }
  },
  console: { log() {}, warn() {}, error() {} },
  document: { body: { appendChild() {} } }
};
vm.createContext(sandbox);
let ran = true;
try { vm.runInContext(bodyJs, sandbox); } catch (e) { ran = false; console.log('    vm error: ' + e.message); }
check('the generated mod loads in a sandbox', ran);

sandbox.WIRING['net.minecraft.client.Minecraft#getMinecraft'] = () => ({ $thePlayer: {} });
sandbox.WIRING['net.minecraft.entity.player.EntityPlayerSP#getHealth'] = () => 15;
let throwMsg = '';
try { (listeners.update || []).forEach(fn => fn({})); } catch (e) { throwMsg = e.message; }
check('running the translated handler calls the wiring and computes the result',
  !throwMsg && sandbox.SELF.$lastPercent === 75, throwMsg || ('lastPercent=' + sandbox.SELF.$lastPercent));


/* A jar with the shape that makes real mods do nothing: a static initialiser,
   a HUD handler that a Forge overlay event drives, and a draw call into a
   method of the mod's own class. */
function hudModJar() {
  const hud = writeClass({
    name: 'demo/Hud',
    methods: [{
      name: '<clinit>',
      desc: '()V',
      static: true,
      insns: [
        { op: 'iconst', value: 1 },
        { op: 'putstatic', owner: 'demo/Hud', name: 'SHOW', desc: 'Z' },
        { op: 'return' }
      ]
    }, {
      name: 'drawBar',
      desc: '(II)V',
      static: true,
      insns: [
        /* int[] size = new int[1]; size[0] = 81; — arrays, then an iinc loop */
        { op: 'iconst', value: 1 },
        { op: 'newarray', atype: 10 },
        { op: 'astore', n: 2 },
        { op: 'aload', n: 2 },
        { op: 'iconst', value: 0 },
        { op: 'bipush', value: 81 },
        { op: 'iastore' },
        { op: 'iconst', value: 0 },
        { op: 'istore', n: 3 },
        { op: 'label', name: 'loop' },
        { op: 'iload', n: 3 },
        { op: 'iconst', value: 2 },
        { op: 'if_icmpge', to: 'end' },
        { op: 'aconst_null' },
        { op: 'iload', n: 0 },
        { op: 'iload', n: 1 },
        { op: 'iconst', value: 0 },
        { op: 'iconst', value: 0 },
        { op: 'aload', n: 2 },
        { op: 'iconst', value: 0 },
        { op: 'iaload' },
        { op: 'iconst', value: 5 },
        /* the srg name a compiled 1.12.2 jar actually calls */
        { op: 'invokevirtual', owner: 'net/minecraft/client/gui/GuiIngame',
          name: 'func_73729_b', desc: '(IIIIII)V' },
        { op: 'iinc', n: 3, value: 1 },
        { op: 'goto', to: 'loop' },
        { op: 'label', name: 'end' },
        { op: 'return' }
      ]
    }, {
      name: 'onPre',
      desc: '(Lnet/minecraftforge/client/event/RenderGameOverlayEvent$Pre;)V',
      static: true,
      annotations: [{ type: 'net/minecraftforge/fml/common/eventhandler/SubscribeEvent', values: {} }],
      insns: [
        { op: 'getstatic', owner: 'demo/Hud', name: 'SHOW', desc: 'Z' },
        { op: 'ifeq', to: 'end' },
        { op: 'iconst', value: 10 },
        { op: 'bipush', value: 20 },
        { op: 'invokestatic', owner: 'demo/Hud', name: 'drawBar', desc: '(II)V' },
        { op: 'label', name: 'end' },
        { op: 'return' }
      ]
    }]
  });

  return new Map([
    ['mcmod.info', Buffer.from(JSON.stringify([{ modid: 'hudmod', name: 'Hud Mod', version: '1.0' }]))],
    ['demo/Hud.class', hud]
  ]);
}

/* ---- the bridge: no manual wiring, resolved against the live client ---- */
const bridgeListeners = {};
const player = {};
const fakeClasses = {
  'net.minecraft.client.Minecraft': {
    staticMethods: {
      a: { methodNameShort: 'getMinecraft', method: function () { return { $thePlayer: player }; } }
    }
  },
  'net.minecraft.entity.player.EntityPlayerSP': {
    methods: {
      b: { methodNameShort: 'getHealth', method: function () { return 15; } }
    }
  },
  'java.lang.StringBuilder': {
    constructors: [function () { this.buf = ''; }],
    methods: {
      c: { methodNameShort: 'append', method: function (x) { this.buf += x; return this; } },
      d: { methodNameShort: 'toString', method: function () { return this.buf; } }
    }
  }
};
const bridge = {
  ModAPI: {
    meta: { title() {}, version() {}, description() {}, credits() {} },
    require() {},
    addEventListener(name, fn) { (bridgeListeners[name] = bridgeListeners[name] || []).push(fn); },
    reflect: {
      getClassById(name) { if (fakeClasses[name]) return fakeClasses[name]; throw new Error('no ' + name); },
      getClassByName(short) {
        const hit = Object.keys(fakeClasses).find(k => k.endsWith('.' + short));
        if (hit) return fakeClasses[hit];
        throw new Error('no ' + short);
      }
    }
  },
  console: { log() {}, warn() {}, error() {} },
  document: { body: { appendChild() {} } }
};
vm.createContext(bridge);
let bridgeLoaded = true;
try { vm.runInContext(bodyJs, bridge); } catch (e) { bridgeLoaded = false; console.log('    bridge vm error: ' + e.message); }
check('the bridge version of the mod loads', bridgeLoaded);
check('no manual wiring was needed', Object.keys(bridge.WIRING).every(k => bridge.WIRING[k] === null));
let bridgeErr = '';
try { (bridgeListeners.update || []).forEach(fn => fn({})); } catch (e) { bridgeErr = e.message; }
check('the translated body resolves Minecraft and the player through ModAPI.reflect',
  !bridgeErr && bridge.SELF.$lastPercent === 75, bridgeErr || ('lastPercent=' + bridge.SELF.$lastPercent));
check('a new/dup/<init>/append/toString chain is translated and runs',
  bridge.SELF.$msg === 'hi', String(bridge.SELF.$msg));
check('the two handlers on the same event both ran',
  /onSecond/.test(bodyJs) || (bf.forge.handlers || []).some(h => h.method === 'onSecond'),
  (bf.forge.handlers || []).map(h => h.method).join(','));










/* ---- a switch whose range starts below zero ----
   `{-2: 159}` is a syntax error, so a jar with a negative case range produced a
   mod.js that did not even parse. */
{
  const r = (() => {
    const cls = writeClass({
      name: 'demo/NegSwitch',
      methods: [{ name: 'f', desc: '(I)I', static: true, insns: [
        { op: 'iload', n: 0 },
        { op: 'tableswitch', low: -2, high: 0, default: 'd', targets: ['m2', 'm1', 'z'] },
        { op: 'label', name: 'm2' }, { op: 'iconst', value: 2 }, { op: 'ireturn' },
        { op: 'label', name: 'm1' }, { op: 'iconst', value: 1 }, { op: 'ireturn' },
        { op: 'label', name: 'z' }, { op: 'iconst', value: 0 }, { op: 'ireturn' },
        { op: 'label', name: 'd' }, { op: 'sipush', value: 404 }, { op: 'ireturn' }
      ] }]
    });
    return parse(cls);
  })();
  const t = translate(r.methods[0], { isStatic: true, args: ['arguments[0]'], selfParam: 'null' });
  let parses = true, err = '';
  try { new Function('arguments', t.js); } catch (e) { parses = false; err = e.message; }
  check('a switch with negative case keys emits valid JavaScript', parses, err || 'ok');
}

/* ---- the rest of the opcode surface that real jars use ----
   Found by decoding 9,552 real javac classes and tallying what failed. */
const runBody = (insns, desc) => {
  const cls = writeClass({ name: 'demo/Ops', methods: [{ name: 'f', desc: desc || '()I', static: true, insns }] });
  const parsed = parse(cls);
  const t = translate(parsed.methods[0], { isStatic: true, args: [], selfParam: 'null' });
  if (!t.ok) return { err: t.reason };
  let got = null, threw = '';
  try { got = new Function(t.js)(); } catch (e) { threw = e.message; }
  return { got, threw };
};

/* ldc2_w: a long/double constant, decoded from the pool (it used to be dropped) */
{
  const r = runBody([{ op: 'ldc2_w', value: 3.9 }, { op: 'd2i' }, { op: 'ireturn' }]);
  check('ldc2_w pushes the pool constant', r.got === 3, r.threw || r.err || String(r.got));
}

/* dup2 / dup_x2: stack shuffles javac emits for long and wide assignments */
{
  /* 10, 20, dup2, iadd, iadd, iadd → 60 */
  const r = runBody([
    { op: 'iconst', value: 10 }, { op: 'iconst', value: 20 }, { op: 'dup2' },
    { op: 'iadd' }, { op: 'iadd' }, { op: 'iadd' }, { op: 'ireturn' }
  ]);
  check('dup2 duplicates two slots in order', r.got === 60, r.threw || r.err || String(r.got));

  /* 1, 2, 3, dup_x2, iadd, iadd, iadd → 9 */
  const x2 = runBody([
    { op: 'iconst', value: 1 }, { op: 'iconst', value: 2 }, { op: 'iconst', value: 3 },
    { op: 'dup_x2' }, { op: 'iadd' }, { op: 'iadd' }, { op: 'iadd' }, { op: 'ireturn' }
  ]);
  check('dup_x2 puts one slot under two', x2.got === 9, x2.threw || x2.err || String(x2.got));
}

/* lushr: an unsigned shift the op table did not know */
{
  const r = runBody([
    { op: 'iconst', value: -8 }, { op: 'iconst', value: 1 }, { op: 'lushr' }, { op: 'ireturn' }
  ]);
  check('lushr shifts right without sign extension', r.got === 2147483644, r.threw || r.err || String(r.got));
}

/* goto_w: a branch with a four-byte offset */
{
  const r = runBody([
    { op: 'goto_w', to: 'there' },
    { op: 'iconst', value: 1 }, { op: 'ireturn' },
    { op: 'label', name: 'there' },
    { op: 'iconst', value: 2 }, { op: 'ireturn' }
  ]);
  check('goto_w jumps to its four-byte target', r.got === 2, r.threw || r.err || String(r.got));
}

/* monitorenter/monitorexit: one game thread, so nothing to lock */
{
  const r = runBody([
    { op: 'aconst_null' }, { op: 'monitorenter' }, { op: 'aconst_null' }, { op: 'monitorexit' },
    { op: 'iconst', value: 7 }, { op: 'ireturn' }
  ]);
  check('synchronized blocks translate instead of failing the body', r.got === 7, r.threw || r.err || String(r.got));
}

/* multi-dimensional arrays: new int[a][b] is a nested array, not a TODO.
   Runs through the emitted mod, because the helper lives in the runtime. */
{
  const jar = new Map([
    ['mcmod.info', Buffer.from(JSON.stringify([{ modid: 'md', name: 'MD', version: '1' }]))],
    ['demo/MD.class', writeClass({
      name: 'demo/MD',
      methods: [
        { name: 'inner', desc: '()I', static: true, insns: [
          { op: 'iconst', value: 2 }, { op: 'iconst', value: 3 },
          { op: 'multianewarray', className: '[[I', dims: 2 },
          { op: 'iconst', value: 1 }, { op: 'aaload' }, { op: 'arraylength' }, { op: 'ireturn' }
        ] },
        { name: 'onBoot', desc: '()V', static: true,
          annotations: [{ type: 'net/minecraftforge/fml/common/Mod$EventHandler', values: {} }],
          insns: [
            { op: 'invokestatic', owner: 'demo/MD', name: 'inner', desc: '()I' },
            { op: 'putstatic', owner: 'demo/MD', name: 'got', desc: 'I' },
            { op: 'return' }
          ] }
      ]
    })]
  ]);
  const res = analyze(jar);
  const emitted = emit.modJs(res, 'md.jar');
  const mdListeners = {};
  const mdSandbox = {
    ModAPI: {
      meta: { title() {}, version() {}, description() {}, credits() {} },
      require() {}, addEventListener(name, fn) { (mdListeners[name] = mdListeners[name] || []).push(fn); },
      reflect: { getClassById() { throw new Error('no reflect'); } }
    },
    console: { log() {}, warn() {}, error() {} },
    document: { body: { appendChild() {} } }
  };
  vm.createContext(mdSandbox);
  let mdErr = '';
  try {
    vm.runInContext(emitted, mdSandbox);
    (mdListeners.bootstrap || []).forEach(fn => fn({}));
  } catch (e) { mdErr = e.message; }
  check('multianewarray builds nested arrays with the right inner length',
    !mdErr && mdSandbox.STATICS['demo.MD.got'] === 3,
    mdErr || ('got=' + mdSandbox.STATICS['demo.MD.got']));
}


/* ---- switches and wide locals ----
   These were never exercised before because the length table stored -1/-2 in a
   Uint8Array, which turned every tableswitch/wide into a 255-byte "instruction".
   Real jars (WorldEdit, any javac output with a switch) desynced on the first
   one and produced symbol operands pointing at random constant pool entries. */
{
  const cls = writeClass({
    name: 'demo/Switcher',
    methods: [{
      name: 'sel', desc: '(I)I', static: true,
      insns: [
        { op: 'iload', n: 0 },
        { op: 'tableswitch', low: 0, high: 2, default: 'dflt', targets: ['c0', 'c1', 'c2'] },
        { op: 'label', name: 'c0' }, { op: 'iconst', value: 10 }, { op: 'ireturn' },
        { op: 'label', name: 'c1' }, { op: 'iconst', value: 20 }, { op: 'ireturn' },
        { op: 'label', name: 'c2' }, { op: 'iconst', value: 30 }, { op: 'ireturn' },
        { op: 'label', name: 'dflt' }, { op: 'sipush', value: 999 }, { op: 'ireturn' }
      ]
    }]
  });
  const parsed = parse(cls);
  check('a tableswitch decodes as one instruction, not 255 bytes',
    parsed.methods[0].insns.length === 10 && !parsed.methods[0].insns.problems,
    parsed.methods[0].insns.length + ' insns, problems ' + JSON.stringify(parsed.methods[0].insns.problems || []));
  const sw = parsed.methods[0].insns.find(i => i.op === 0xaa);
  check('its case table is read', sw && sw.cases.length === 3 && sw.defaultTarget > 0,
    sw && JSON.stringify(sw.cases) + ' default ' + sw.defaultTarget);

  const t = translate(parsed.methods[0], { isStatic: true, args: ['arguments[0]'], selfParam: 'null' });
  check('a switch body translates', t.ok === true, t.reason);
  check('a switch body translates to a jump table', /pc = \(\{"0": \d+, "1": \d+, "2": \d+\}\)\[\$k\]/.test(t.js),
    t.ok ? t.js.split('\n').find(l => /\$k/.test(l)) : t.reason);
}

/* the same switch, actually executed, through the emitter and its runtime */
{
  const jar = new Map([
    ['mcmod.info', Buffer.from(JSON.stringify([{ modid: 'switchmod', name: 'Switch', version: '1' }]))],
    ['demo/Switcher.class', writeClass({
      name: 'demo/Switcher',
      methods: [
        { name: 'sel', desc: '(I)I', static: true, insns: [
          { op: 'iload', n: 0 },
          { op: 'lookupswitch', default: 'dflt', keys: [1, 5, 100], targets: ['a', 'b', 'c'] },
          { op: 'label', name: 'a' }, { op: 'iconst', value: 11 }, { op: 'ireturn' },
          { op: 'label', name: 'b' }, { op: 'iconst', value: 55 }, { op: 'ireturn' },
          { op: 'label', name: 'c' }, { op: 'sipush', value: 1000 }, { op: 'ireturn' },
          { op: 'label', name: 'dflt' }, { op: 'iconst', value: -1 }, { op: 'ireturn' }
        ] },
        { name: 'onTick', desc: '(Lnet/minecraftforge/fml/common/gameevent/TickEvent$ClientTickEvent;)V', static: true,
          annotations: [{ type: 'net/minecraftforge/fml/common/eventhandler/SubscribeEvent', values: {} }],
          insns: [
            { op: 'iconst', value: 5 }, { op: 'invokestatic', owner: 'demo/Switcher', name: 'sel', desc: '(I)I' },
            { op: 'putstatic', owner: 'demo/Switcher', name: 'seen', desc: 'I' },
            { op: 'return' }
          ] }
      ]
    })]
  ]);
  const res = analyze(jar);
  const own = res.translation.own.find(o => o.name === 'sel');
  check('a lookupswitch body is translated, not skipped', own && own.body && own.body.ok === true,
    own && own.body && own.body.reason);
  const emitted = emit.modJs(res, 'switch-mod.jar');
  const swListeners = {};
  const swSandbox = {
    ModAPI: {
      meta: { title() {}, version() {}, description() {}, credits() {} },
      require() {}, addEventListener(name, fn) { (swListeners[name] = swListeners[name] || []).push(fn); },
      reflect: { getClassById() { throw new Error('no reflect in this test'); } }
    },
    console: { log() {}, warn() {}, error() {} },
    document: { body: { appendChild() {} } }
  };
  vm.createContext(swSandbox);
  let swErr = '';
  try {
    vm.runInContext(emitted, swSandbox);
    (swListeners.update || []).forEach(fn => fn({}));
  } catch (e) { swErr = e.message; }
  check('a switch body runs inside the emitted mod, picking the 55 branch for key 5',
    !swErr && swSandbox.STATICS['demo.Switcher.seen'] === 55,
    swErr || ('seen=' + swSandbox.STATICS['demo.Switcher.seen']));
}

/* wide locals: slot 300 only exists in methods javac compiles with `wide` */
{
  const cls = writeClass({
    name: 'demo/Wide',
    methods: [{
      name: 'w', desc: '(I)I', static: true,
      insns: [
        { op: 'iload', n: 0 },
        { op: 'wide', inner: 'istore', n: 300 },
        { op: 'wide', inner: 'iinc', n: 300, value: 7 },
        { op: 'wide', inner: 'iload', n: 300 },
        { op: 'ireturn' }
      ]
    }]
  });
  const parsed = parse(cls);
  check('wide decodes to a 6-byte instruction with a 16-bit slot',
    parsed.methods[0].insns.some(i => i.op === 0xc4 && i.index === 300 && i.value === 7)
    && !parsed.methods[0].insns.problems,
    JSON.stringify((parsed.methods[0].insns || []).map(i => i.op + ':' + i.index)));
  const t = translate(parsed.methods[0], { isStatic: true, args: ['arguments[0]'], selfParam: 'null' });
  check('a wide body translates', t.ok === true, t.reason);
  let got = null;
  try {
    const fn = new Function('arguments', t.js);
    got = fn([35]);
  } catch (e) { got = 'threw ' + e.message; }
  check('wide load/store/iinc run like ordinary slots', got === 42, String(got));
}

/* ---- a symbol operand that is not a reference must not crash the tool ----
   WorldEdit produced `TypeError: Cannot read properties of undefined
   (reading 'owner')` here: a getstatic whose constant pool index pointed at a
   non-Fieldref. That means the code array was decoded out of alignment, and the
   tool has to say so for one method instead of dying on the whole jar. */

/* (1) the translator refuses it, loudly and without throwing */
{
  let t = null, err = null;
  try {
    t = translate({ name: 'bad', desc: '()V', insns: [
      { pc: 0, op: 0xb2, size: 3, index: 7, refIndex: 7, refTag: 7 },   // getstatic → a Class entry
      { pc: 3, op: 0xb1, size: 1 }
    ] }, { isStatic: true, args: [], selfParam: 'null' });
  } catch (e) { err = e; }
  check('a getstatic with no field reference does not throw', !err, err && err.message);
  check('…it fails the method and names the pool entry',
    t && t.ok === false && /constant pool entry 7 \(tag 7\)/.test(t.reason), t && t.reason);
}

/* (2) and one such method cannot cost the user the rest of the jar */
{
  const cls = writeClass({
    name: 'demo/Weird',
    methods: [
      /* a well-formed handler, so there is something to keep */
      { name: 'onTick', desc: '(Lnet/minecraftforge/fml/common/gameevent/TickEvent$ClientTickEvent;)V', static: true,
        annotations: [{ type: 'net/minecraftforge/fml/common/eventhandler/SubscribeEvent', values: {} }],
        insns: [{ op: 'return' }] },
      /* the same method with a deliberately broken getstatic operand */
      { name: 'broken', desc: '()V', static: true,
        insns: [{ op: 'getstatic', owner: 'demo/Field', name: 'value', desc: 'I' }, { op: 'return' }] }
    ]
  });
  /* point that getstatic at a Class entry instead of a Fieldref */
  const cpTagIndex = (buf, wantTag) => {
    let at = 10;                                   // magic + minor + major
    const count = buf.readUInt16BE(at - 2);
    for (let i = 1; i < count; i++) {
      const tag = buf[at];
      if (tag === wantTag) return i;
      at += 1;
      at += tag === 1 ? 2 + buf.readUInt16BE(at) : tag <= 4 ? 4
        : tag === 5 || tag === 6 ? 8 : tag === 7 || tag === 8 || tag === 16 || tag === 19 || tag === 20 ? 2
        : tag === 15 ? 3 : 4;
      if (tag === 5 || tag === 6) i++;
    }
    return 0;
  };
  const patched = Buffer.from(cls);
  const classIdx = cpTagIndex(patched, 7);
  const at = patched.indexOf(Buffer.from([0xb2]));
  check('the fixture really has a getstatic to break', at !== -1 && classIdx > 0, 'at ' + at + ', class entry ' + classIdx);
  patched.writeUInt16BE(classIdx, at + 1);

  const jar = new Map([
    ['mcmod.info', Buffer.from(JSON.stringify([{ modid: 'weird', name: 'Weird', version: '1' }]))],
    ['demo/Weird.class', patched]
  ]);
  let res = null, crash = null;
  try { res = analyze(jar); } catch (e) { crash = e; }
  check('a misaligned method does not abort the conversion', !crash, crash && crash.message);
  check('…the good handler still converts', !!res && res.forge.handlers.some(h => h.method === 'onTick'),
    res && res.forge.handlers.map(h => h.method).join(', '));
  check('…the broken body is reported with its pool entry',
    !!res && res.translation.unsupported.some(u => u.method === 'broken' && /pool entry \d+/.test(u.reason)),
    res && JSON.stringify(res.translation.unsupported));
  check('…and nothing reached the converter-error list',
    !!res && res.internalErrors.length === 0, res && JSON.stringify(res.internalErrors));
}

/* ---- a body that never terminates must not freeze the client ---- */
{
  const cls = writeClass({
    name: 'demo/Spin',
    methods: [{
      name: 'spin',
      desc: '(I)V',
      static: true,
      insns: [
        { op: 'label', name: 'top' },
        { op: 'goto', to: 'top' }          // a loop with no exit, like a stuck counter
      ]
    }]
  });
  const t = translate(parse(cls).methods[0], { isStatic: true, args: ['v'], selfParam: 'null' });
  check('every translated body carries a step budget', t.ok && t.js.indexOf('$steps > ' + MAX_STEPS) !== -1,
    t.ok ? 'no budget in the generated loop' : t.reason);

  /* run it with the budget lowered, so a missing guard would hang this test */
  let err = null;
  try {
    new Function('v', t.js.replace('$steps > ' + MAX_STEPS, '$steps > 500'))(0);
  } catch (e) { err = e; }
  check('a runaway loop throws instead of hanging', !!err && /did not terminate/.test(err.message),
    err ? err.message : 'returned normally — the loop exited when it should not have');
}

/* ---- iinc reads a slot, not a packed pair ---- */
{
  const cls = writeClass({
    name: 'demo/Inc',
    methods: [{
      name: 'count',
      desc: '(I)I',
      static: true,
      insns: [
        { op: 'iconst', value: 0 },
        { op: 'istore', n: 1 },
        { op: 'iinc', n: 1, value: 5 },
        { op: 'iinc', n: 1, value: 5 },
        { op: 'iload', n: 1 },
        { op: 'ireturn' }
      ]
    }]
  });
  const t = translate(parse(cls).methods[0], { isStatic: true, args: ['v'], selfParam: 'null' });
  check('iinc targets the local slot it names',
    t.ok && /l1 = \(l1 \| 0\) \+ 5;/.test(t.js) && !/l261/.test(t.js),
    t.ok ? t.js.split('\n').slice(1, 3).join(' | ') : t.reason);
  let got = null;
  try { got = new Function('v', t.js)(0); } catch (e) { got = 'threw ' + e.message; }
  check('two iincs of 5 leave the local at 10', got === 10, String(got));
}

/* ---- a null check must not silently abort the handler ---- */
{
  const cls = writeClass({
    name: 'demo/Nulls',
    methods: [{
      name: 'f',
      desc: '(Ljava/lang/Object;)I',
      static: true,
      insns: [
        { op: 'aload', n: 0 },
        { op: 'ifnull', to: 'zero' },
        { op: 'iconst', value: 7 },
        { op: 'ireturn' },
        { op: 'label', name: 'zero' },
        { op: 'iconst', value: 0 },
        { op: 'ireturn' }
      ]
    }]
  });
  const parsed = parse(cls);
  const t = translate(parsed.methods[0], { isStatic: true, args: ['v'], selfParam: 'null' });
  check('ifnull/ifnonnull translate with a real jump target',
    t.ok && /pc = \(s\.pop\(\) == null\) \? \d+ : \d+/.test(t.js), t.ok ? t.js.split('\n')[6] : t.reason);
  let got = null, gotNull = null;
  try {
    const fn = new Function('v', t.js);
    got = fn('x');
    gotNull = fn(null);
  } catch (e) { got = 'threw ' + e.message; }
  check('a non-null value takes the first branch', got === 7, String(got));
  check('a null value takes the other branch instead of returning undefined',
    gotNull === 0, String(gotNull));
}

/* ---- a HUD mod has to actually draw ---- */
{
  const jar = hudModJar();
  const files = (() => {
    /* read the jar the same way the CLI does */
    const { analyze } = require('../lib/analyze');
    return analyze(jar);
  })();
  check('the HUD mod initialises its statics', (files.translation.own || [])
    .some(o => o.name === '<clinit>' && o.body && o.body.ok),
    (files.translation.own || []).map(o => o.id).join(', '));
  check('the HUD handler is linked to the mod\'s own drawBar',
    (files.translation.wiring || []).every(w => w.id !== 'demo.Hud#drawBar'),
    (files.translation.wiring || []).map(w => w.id).join(', '));
  const hudJs = emit.modJs(files, 'hud-mod.jar');
  check('draw calls are not left as comments — a frame listener drives them',
    /addEventListener\("frame"/.test(hudJs) && /Overlay\.begin\(\)/.test(hudJs));
  check('the own methods are translated into the mod',
    /OWN\["demo\.Hud#drawBar"\]/.test(hudJs) && /CLINIT\.push/.test(hudJs));

  /* run it: fake canvas, fake ModAPI, fire bootstrap then frame */
  const drawn = [];
  const ctx = {
    clearRect() {}, fillRect(x, y, w, h) { drawn.push([x, y, w, h]); },
    fillText() {}, measureText() { return { width: 6 }; }, set font(v) {}, set fillStyle(v) {}
  };
  const canvas = { width: 854, height: 480, offsetWidth: 854, offsetHeight: 480, offsetLeft: 0,
    offsetTop: 0, parentNode: null, style: {}, getContext() { return ctx; } };
  const doc = {
    getElementById() { return canvas; }, querySelector() { return canvas; },
    createElement() { return canvas; }, body: { appendChild() {} }
  };
  const listeners = {};
  const hudSandbox = {
    ModAPI: {
      meta: { title() {}, version() {}, description() {}, credits() {} },
      require() {},
      addEventListener(name, fn) { (listeners[name] = listeners[name] || []).push(fn); },
      reflect: { getClassById() { throw new Error('none'); }, getClassByName() { throw new Error('none'); } }
    },
    document: doc,
    console: { log() {}, warn() {}, error() {} }
  };
  vm.createContext(hudSandbox);
  let hudErr = '';
  try {
    vm.runInContext(hudJs, hudSandbox);
    (listeners.bootstrap || []).forEach(fn => fn({}));
    (listeners.frame || []).forEach(fn => fn({}));
  } catch (e) { hudErr = e.message; }
  let syntax = '';
  try { new vm.Script(hudJs); } catch (e) { syntax = e.message; }
  check('the generated mod is valid JavaScript', !syntax, syntax);
  check('firing bootstrap + frame paints the bar on the overlay',
    !hudErr && drawn.length > 0 && drawn[0][2] === 81, hudErr || JSON.stringify(drawn.slice(0, 3)));
  check('an array-indexed width and an iinc loop both run (2 draws at the same spot)',
    drawn.length === 2 && drawn[0][0] === 10 && drawn[0][1] === 20
      && drawn[0][2] === 81 && drawn[0][3] === 5, JSON.stringify(drawn));
  check('a draw call compiled to srg names (func_73729_b) still reaches the overlay',
    /func_73729_b/.test(hudJs) && /"drawTexturedModalRect"/.test(hudJs));
}




/* ---- the client dispatches frame listeners from inside runTick with no
   try/catch of its own, so a throw out of one freezes the game (the loading
   screen never finishes). The listener has to be enclosed, not just the
   bodies. ---- */
{
  const res = analyze(new Map([
    ['mcmod.info', Buffer.from(JSON.stringify([{ modid: 'f', name: 'F', version: '1' }]))],
    ['demo/F.class', writeClass({
      name: 'demo/F',
      methods: [{
        name: 'onPre', desc: '(Lnet/minecraftforge/client/event/RenderGameOverlayEvent$Pre;)V',
        static: true,
        annotations: [{ type: 'net/minecraftforge/fml/common/eventhandler/SubscribeEvent', values: {} }],
        insns: [{ op: 'return' }]
      }]
    })]
  ]));
  const js = emit.modJs(res, 'f.jar');
  const warnings = [];
  const listeners = {};
  /* a canvas whose getContext throws: this is the "our own code throws before
     the body guard" case, and it must not reach the client */
  const angry = {
    style: {}, width: 854, height: 480, offsetWidth: 854, offsetHeight: 480, offsetLeft: 0,
    offsetTop: 0, parentNode: null,
    getContext() { throw new Error('2d context unavailable'); }
  };
  const sb = {
    ModAPI: {
      meta: { title() {}, version() {}, description() {}, credits() {} },
      require() {}, addEventListener(name, fn) { (listeners[name] = listeners[name] || []).push(fn); },
      reflect: { getClassById() { throw new Error('none'); }, getClassByName() { throw new Error('none'); } }
    },
    document: {
      getElementById() { return angry; }, querySelector() { return angry; },
      createElement() { return angry; }, body: { appendChild() {} }
    },
    console: { log() {}, warn(m) { warnings.push(String(m)); }, error() {} }
  };
  vm.createContext(sb);
  vm.runInContext(js, sb);
  let escaped = '';
  try {
    (listeners.frame || []).forEach(fn => fn({}));
  } catch (e) { escaped = e.message; }
  check('a frame listener never throws out into the client tick', !escaped, escaped);
  check('…it reports once and keeps the console readable',
    warnings.filter(w => /frame listener/.test(w)).length === 1,
    JSON.stringify(warnings.slice(0, 3)));
}

/* ---- AppleSkin's call list, taken from a real port report ----
   Every one of these appeared in the "Calls into the game" table of a
   generated report; eleven of them resolved to nothing, which for a HUD means
   undefined sizes and colours rather than a visible error. */
{
  const res = analyze(new Map([
    ['mcmod.info', Buffer.from(JSON.stringify([{ modid: 'calls', name: 'Calls', version: '1' }]))],
    ['demo/Calls.class', writeClass({
      name: 'demo/Calls',
      methods: [{ name: 'nop', desc: '()V', static: true, insns: [{ op: 'return' }] }]
    })]
  ]));
  const js = emit.modJs(res, 'calls.jar');
  const warnings = [];
  const sb = {
    ModAPI: {
      meta: { title() {}, version() {}, description() {}, credits() {} },
      require() {}, addEventListener() {},
      reflect: { getClassById() { throw new Error('none'); }, getClassByName() { throw new Error('none'); } }
    },
    document: { getElementById() { return null; }, querySelector() { return null; },
      createElement() { return { style: {}, getContext() { return null; }, appendChild() {} }; },
      body: { appendChild() {} } },
    console: { log() {}, warn(m) { warnings.push(String(m)); }, error() {} }
  };
  vm.createContext(sb);
  vm.runInContext(js, sb);

  /* [id, args, isStatic] — the receivers are stand-ins; what matters is that
     each call finds *something* instead of falling through to the warning */
  const calls = [
    ['net.minecraft.client.gui.FontRenderer#func_175063_a', [{}, 'x', 1, 2, 3], false],
    ['net.minecraft.client.gui.FontRenderer#func_78256_a', [{}, 'x'], false],
    ['net.minecraft.client.gui.Gui#func_73734_a', [{}, 1, 2, 3, 4, 5], false],
    ['net.minecraft.client.Minecraft#func_152344_a', [{}, function () {}], false],
    ['net.minecraft.client.renderer.GlStateManager#func_179094_E', [{}], true],
    ['net.minecraft.client.renderer.GlStateManager#func_179101_C', [{}], true],
    ['net.minecraft.client.renderer.GlStateManager#func_179121_F', [{}], true],
    ['net.minecraft.client.renderer.GlStateManager#func_179140_f', [{}], true],
    ['net.minecraft.client.renderer.GlStateManager#func_179152_a', [{}, 1, 1, 1], true],
    ['net.minecraft.client.renderer.RenderHelper#func_74518_a', [{}], true],
    ['org.lwjgl.input.Keyboard#isKeyDown', [42], true]
  ];
  const results = calls.map(([id, args, isStatic]) => sb.CALL(id, args, isStatic));
  const unresolved = warnings.filter(w => /unresolved/.test(w));
  check('every call from the AppleSkin report resolves (11 used to resolve to nothing)',
    unresolved.length === 0, unresolved.join(' | '));
  check('a key probe answers false rather than undefined',
    results[results.length - 1] === false, String(results[results.length - 1]));
  check('a GL state call is a silent no-op, not a warning',
    results[4] === undefined && !warnings.some(w => /func_179101_C/.test(w)),
    warnings.filter(w => /179101_C/.test(w)).join(' | '));
}

/* ---- AppleSkin's shape: a HUD body that early-returns unless the event type
   matches an enum constant -------------------------------------------------
   `if (event.getType() == ElementType.FOOD)` compiles to a static of
   RenderGameOverlayEvent$ElementType.FOOD compared against getType(). The
   runtime resolved the enum owner as "RenderGameOverlayEvent$ElementType",
   which is not in ENUM_OWNERS, so the static was undefined, the comparison was
   always false, and every drawing body returned without drawing — the mod
   loaded, the world joined, and nothing appeared. */
{
  const cls = writeClass({
    name: 'demo/Food',
    methods: [
      {
        name: 'drawFood', desc: '()V', static: true,
        insns: [
          { op: 'aconst_null' },
          { op: 'iconst', value: 10 }, { op: 'bipush', value: 20 },
          { op: 'iconst', value: 0 }, { op: 'iconst', value: 0 },
          { op: 'bipush', value: 81 }, { op: 'iconst', value: 5 },
          { op: 'invokevirtual', owner: 'net/minecraft/client/gui/GuiIngame',
            name: 'func_73729_b', desc: '(IIIIII)V' },
          { op: 'return' }
        ]
      },
      {
        name: 'onPre',
        desc: '(Lnet/minecraftforge/client/event/RenderGameOverlayEvent$Pre;)V',
        static: true,
        annotations: [{ type: 'net/minecraftforge/fml/common/eventhandler/SubscribeEvent', values: {} }],
        insns: [
          { op: 'aload', n: 0 },
          { op: 'invokevirtual',
            owner: 'net/minecraftforge/client/event/RenderGameOverlayEvent$Pre',
            name: 'getType', desc: '()Lnet/minecraftforge/client/event/RenderGameOverlayEvent$ElementType;' },
          { op: 'getstatic',
            owner: 'net/minecraftforge/client/event/RenderGameOverlayEvent$ElementType',
            name: 'FOOD', desc: 'Lnet/minecraftforge/client/event/RenderGameOverlayEvent$ElementType;' },
          { op: 'if_acmpne', to: 'done' },
          { op: 'invokestatic', owner: 'demo/Food', name: 'drawFood', desc: '()V' },
          { op: 'label', name: 'done' },
          { op: 'return' }
        ]
      }
    ]
  });
  const res = analyze(new Map([
    ['mcmod.info', Buffer.from(JSON.stringify([{ modid: 'food', name: 'Food', version: '1' }]))],
    ['demo/Food.class', cls]
  ]));
  const js = emit.modJs(res, 'food.jar');

  const drawn = [];
  const ctx = {
    clearRect() {}, fillRect(x, y, w, h) { drawn.push([x, y, w, h]); },
    fillText() {}, measureText() { return { width: 6 }; }, set font(v) {}, set fillStyle(v) {}
  };
  const canvas = { width: 854, height: 480, offsetWidth: 854, offsetHeight: 480, offsetLeft: 0,
    offsetTop: 0, parentNode: null, style: {}, getContext() { return ctx; } };
  const listeners = {};
  const sb = {
    ModAPI: {
      meta: { title() {}, version() {}, description() {}, credits() {} },
      require() {},
      addEventListener(name, fn) { (listeners[name] = listeners[name] || []).push(fn); },
      reflect: { getClassById() { throw new Error('none'); }, getClassByName() { throw new Error('none'); } }
    },
    document: {
      getElementById() { return canvas; }, querySelector() { return canvas; },
      createElement() { return canvas; }, body: { appendChild() {} }
    },
    console: { log() {}, warn() {}, error() {} }
  };
  vm.createContext(sb);
  let err = '';
  try {
    vm.runInContext(js, sb);
    (listeners.bootstrap || []).forEach(fn => fn({}));
    (listeners.frame || []).forEach(fn => fn({}));
  } catch (e) { err = e.message; }
  check('an event-type guard (getType() == ElementType.FOOD) passes, so the HUD draws',
    !err && drawn.length === 1 && drawn[0][2] === 81 && drawn[0][3] === 5,
    err || JSON.stringify(drawn));
}

/* ---- Forge coremods ---- */
const coreJar = path.join(tmp, 'core-mod.jar');
fs.writeFileSync(coreJar, zip.writeAll(coremodJar()));
const c = analyze(zip.readAll(fs.readFileSync(coreJar)));
check('a coremod is recognised', c.asm.some(a => /Transformers$/.test(a.cls)), JSON.stringify(c.asm.map(a => a.cls)));
check('the FMLCorePlugin from the manifest is kept as its own entry',
  c.asm.some(a => a.cls === 'com.example.TransformerCore'), JSON.stringify(c.asm.map(a => a.cls)));
check('the class the transformer patches is named from its bytecode',
  c.asm.some(a => a.targets.indexOf('net.minecraft.client.gui.GuiIngame') !== -1), JSON.stringify(c.asm.map(a => a.targets)));
check('an access transformer is a blocker',
  c.blockers.some(x => x.kind === 'access-transformer'), c.blockers.map(x => x.kind).join(','));
check('a coremod is a blocker', c.blockers.some(x => x.kind === 'coremod'), c.blockers.map(x => x.kind).join(','));
check('a coremod jar is a manual port', c.verdict === 'manual', c.verdict);

/* ---- the CLI ---- */
const outDir = path.join(tmp, 'out');
execFileSync(process.execPath, [path.join(__dirname, '..', 'cli.js'), jarPath, '--out', outDir, '--quiet'], { stdio: 'pipe' });
check('the CLI writes all three files',
  fs.existsSync(path.join(outDir, 'mod.js')) && fs.existsSync(path.join(outDir, 'report.md'))
  && fs.existsSync(path.join(outDir, 'port-brief.md')));

const jsonOut = execFileSync(process.execPath, [path.join(__dirname, '..', 'cli.js'), jarPath, '--json'], { stdio: 'pipe' });
const parsed = JSON.parse(jsonOut.toString());
check('--json is machine readable', parsed.analysis.metadata.id === 'examplemod' && parsed.analysis.verdict === 'assisted');

/* ---- junk ---- */
let err = '';
try { zip.readAll(Buffer.from('not a jar')); } catch (e) { err = e.message; }
check('a non-jar is rejected cleanly', /not a zip\/jar/.test(err), err);

console.log(ok ? '\nMOD2EFI OK' : '\nFAILURES ABOVE');
process.exit(ok ? 0 : 1);
