/* tools/forgejs against the real AppleSkin jar, in a sandbox with no Node.
 *
 * The point of this suite is the constraint, not the feature: the jar reader has
 * to run in the page. So the sandbox has no Buffer, no process and no require —
 * only a tiny CommonJS loader — and the jar's bytes are handed over as plain
 * Uint8Arrays, which is what packs.js produces after unzipping.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const zip = require('../../mod2efi/lib/zip');

let ok = true;
const check = (label, cond, extra) => {
  if (!cond) ok = false;
  console.log((cond ? 'PASS ' : 'FAIL ') + label + (extra !== undefined ? '  [' + extra + ']' : ''));
};

const ROOT = path.join(__dirname, '..', '..', '..');

/* ------------- a module loader with nothing Node-specific in it ------------- */

function makeBrowserSandbox() {
  const ctx = vm.createContext({
    console,
    TextDecoder,
    DataView,
    Uint8Array,
    ArrayBuffer,
    Object,
    Array,
    String,
    Number,
    Boolean,
    Set,
    Map,
    Proxy,
    Error,
    JSON,
    Math,
    isNaN
  });
  const cache = {};

  const resolveId = (from, id) => {
    if (!id.startsWith('.')) throw new Error('the page has no bare requires: ' + id);
    const dir = from.split('/').slice(0, -1);
    const parts = id.split('/');
    parts.forEach(p => {
      if (p === '.') return;
      if (p === '..') dir.pop();
      else dir.push(p);
    });
    let file = dir.join('/');
    if (!file.endsWith('.js')) file += '.js';
    return file;
  };

  function load(file) {
    if (cache[file]) return cache[file].exports;
    const abs = path.join(ROOT, file);
    const src = fs.readFileSync(abs, 'utf8');
    const mod = { exports: {} };
    cache[file] = mod;
    const fn = vm.runInContext('(function (module, exports, require) {\n' + src + '\n})',
      ctx, { filename: file });
    fn(mod, mod.exports, id => load(resolveId(file, id)));
    return mod.exports;
  }

  return { ctx, load };
}

/* the jar as the browser would hold it: plain Uint8Array, nothing Buffer-shaped */
function jarAsUint8Array(jarPath) {
  const files = zip.readAll(fs.readFileSync(jarPath));
  const out = new Map();
  [...files.keys()].forEach(name => {
    const b = files.get(name);
    out.set(name, new Uint8Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)));
  });
  return out;
}

/* ================= the reader runs in the page ================= */

const { ctx, load } = makeBrowserSandbox();
check('sandbox has no Buffer', typeof vm.runInContext('typeof Buffer', ctx) === 'string'
  && vm.runInContext('typeof Buffer', ctx) === 'undefined', vm.runInContext('typeof Buffer', ctx));
check('sandbox has no process', vm.runInContext('typeof process', ctx) === 'undefined');
check('sandbox has no require global', vm.runInContext('typeof require', ctx) === 'undefined');

const contract = load('tools/forgejs/contract.js');
check('the reader module loads with no Node globals', typeof contract.contract === 'function');

/* ================= the real jar ================= */

const files = jarAsUint8Array(path.join(ROOT, 'AppleSkin-mc1.12-1.0.14.jar'));
const c = contract.contract(files);

check('recognises the jar as Forge', c.isForge === true);
check('finds the @Mod class', c.mods.length === 1 && c.mods[0].cls === 'squeek.appleskin.AppleSkin',
  c.mods.map(m => m.cls).join(','));
check('reads the modid and version', c.mods[0].modid === 'appleskin' && c.mods[0].version === '1.0.14',
  c.mods[0].modid + ' ' + c.mods[0].version);
check('reads the loader phases it wants', c.inits.map(i => i.phase).sort().join(',') === 'init,preInit',
  c.inits.map(i => i.phase).join(','));
check('parses every class in the jar', c.classes === 22 && c.broken.length === 0,
  c.classes + ' parsed, ' + c.broken.length + ' broken');

/* the regression that mattered: a sliced buffer decoded as comma-joined bytes
   produced zero references and zero handlers */
check('extracts the @SubscribeEvent handlers', c.handlers.length === 9, c.handlers.length);
check('extracts the exact event a handler listens for',
  c.handlers.some(h => h.cls === 'squeek.appleskin.client.HUDOverlayHandler'
    && h.method === 'onClientTick'
    && h.event === 'net.minecraftforge.fml.common.gameevent.TickEvent$ClientTickEvent'),
  c.handlers.find(h => h.method === 'onClientTick') && c.handlers.find(h => h.method === 'onClientTick').event);
check('keeps the event priority', c.handlers.some(h => h.method === 'onPreRender' && h.priority === 'LOW'),
  c.handlers.find(h => h.method === 'onPreRender').priority);

check('lists the Forge API symbols to implement', c.api.forge.length === 29, c.api.forge.length);
['net.minecraftforge.common.MinecraftForge',
  'net.minecraftforge.fml.common.eventhandler.EventBus',
  'net.minecraftforge.common.config.Configuration',
  'net.minecraftforge.fml.common.network.simpleimpl.SimpleNetworkWrapper'].forEach(sym => {
  check('  needs ' + sym, c.api.forge.indexOf(sym) !== -1);
});

check('lists the Minecraft symbols to bind', c.api.minecraft.length === 20, c.api.minecraft.length);
check('  including the class hunger lives on',
  c.api.minecraft.indexOf('net.minecraft.util.FoodStats') !== -1,
  c.api.minecraft.filter(s => /FoodStats|Food/.test(s)).join(','));
check('  including the client itself', c.api.minecraft.indexOf('net.minecraft.client.Minecraft') !== -1);

check('sees the assets a model loader would need', c.assets.textures === 1 && c.assets.models.length === 0,
  c.assets.textures + ' textures, ' + c.assets.models.length + ' models');
check('is not a coremod', c.coremod.present === false);
check('states what is missing before anything runs',
  c.verdict.status === 'needs-forge-runtime', c.verdict.status);

/* ================= a resolver makes the missing list real ================= */

const withResolver = contract.contract(files, { resolve: id => id !== 'net.minecraft.client.gui.Gui' });
check('a resolver turns the contract into a pass/fail list',
  withResolver.verdict.status === 'missing-bindings', withResolver.verdict.status);
check('  names the symbol that is missing',
  withResolver.api.missing.length === 1 && withResolver.api.missing[0] === 'net.minecraft.client.gui.Gui',
  withResolver.api.missing.join(','));
check('  and says so in the verdict', /not on this client/.test(withResolver.verdict.reasons.join(' ')),
  withResolver.verdict.reasons.join(' '));

/* ================= coremods are refused, by name ================= */

const enc = s => new TextEncoder().encode(s);
const coremodJar = new Map([
  ['META-INF/MANIFEST.MF', enc('Manifest-Version: 1.0\r\nFMLCorePlugin: com.example.CorePlugin\r\n')],
  ['mcmod.info', enc('[{"modid":"example"}]')]
]);
const core = contract.contract(coremodJar);
check('a coremod is refused', core.verdict.status === 'refused', core.verdict.status);
check('  and the refusal names the plugin',
  core.verdict.reasons.join(' ').indexOf('com.example.CorePlugin') !== -1,
  core.verdict.reasons.join(' '));

/* ================= not a Forge jar at all ================= */

const plainJar = new Map([['META-INF/MANIFEST.MF', enc('Manifest-Version: 1.0\r\n')]]);
const plain = contract.contract(plainJar);
check('a jar with no @Mod is not pretended to be Forge', plain.isForge === false);
check('  and the verdict says why', plain.verdict.status === 'not-forge'
  && /no @Mod class/.test(plain.verdict.reasons.join(' ')), plain.verdict.reasons.join(' '));

/* ================= the rendering is the report ================= */

const text = contract.render(c, 'AppleSkin-mc1.12-1.0.14.jar');
check('the report names the handlers', /HUDOverlayHandler#onClientTick/.test(text));
check('the report states the verdict', /verdict: needs-forge-runtime/.test(text));

console.log(ok ? '\nFORGEJS OK' : '\nFORGEJS FAILED');
process.exit(ok ? 0 : 1);
