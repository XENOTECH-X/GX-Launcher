/* mod2efi tests: real class files in a real jar, read back, analyzed, emitted. */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const zip = require('../lib/zip');
const { analyze } = require('../lib/analyze');
const emit = require('../lib/emit');
const { writeClass } = require('./make-class');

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
check('it leaves a TODO where the Java body was', /\/\/ TODO/.test(modJs));
check('it names the original injection inside its event', /inject tick @ HEAD/.test(modJs),
  (modJs.match(/\/\/.*inject.*/) || [''])[0]);
check('the mixin is attached to the update handler',
  /addEventListener\("update"[\s\S]*MinecraftMixin/.test(modJs));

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
check('raw OpenGL is a blocker', b.blockers.some(x => x.kind === 'raw-opengl'), b.blockers.map(x => x.kind).join(','));
check('that jar is a manual port', b.verdict === 'manual', b.verdict);
const badJs = emit.modJs(b, 'gl-mod.jar');
check('a patch that maps to no event is written out as a TODO block',
  /TODO: port the body/.test(badJs) && /OVERWRITE drawScreen/.test(badJs),
  (badJs.match(/.*OVERWRITE.*/) || [''])[0]);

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
