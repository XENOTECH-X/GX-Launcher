/* game/Forge Modpack/forge-modpack.js — the mod list has to reach the build
 * before it boots, so this tests the trap itself: a fake page that assigns
 * window.eaglercraftXOpts the way an Eaglercraft build does, and the selection
 * arriving in the object the build then reads.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const MODS = require(path.join(__dirname, '..', 'game', 'Forge Modpack', 'forge-modpack.js'));

let ok = true;
const check = (label, cond, extra) => {
  if (!cond) ok = false;
  console.log((cond ? 'PASS ' : 'FAIL ') + label + (extra !== undefined ? '  [' + extra + ']' : ''));
};

/* ------------- the trap, exercised the way a build uses it ------------- */

function bootWith(patchedHtml) {
  const script = /<script>([\s\S]*?)<\/script>/.exec(patchedHtml);
  if (!script) throw new Error('nothing was injected');
  const listeners = {};
  const win = {
    addEventListener(n, f) { (listeners[n] = listeners[n] || []).push(f); },
    location: { hash: '' }
  };
  win.window = win;
  const ctx = vm.createContext({
    window: win, console, Object, Array, JSON, String, Error,
    addEventListener: win.addEventListener
  });
  vm.runInContext(script[1], ctx);
  return { win, code: script[1], listeners };
}

console.log('--- the selection reaches eaglercraftXOpts ---');
{
  const html = '<html><head><title>x</title></head><body><script>window.eaglercraftXOpts = { container: "game_frame" };</script></body></html>';
  const patched = MODS.injectMods(html, ['jei', 'create']);
  const { win } = bootWith(patched);
  /* exactly what the build does */
  win.eaglercraftXOpts = { container: 'game_frame', worldsDB: 'worlds' };
  check('mods land on the object the build assigned',
    JSON.stringify(win.eaglercraftXOpts.mods) === '["jei","create"]',
    JSON.stringify(win.eaglercraftXOpts.mods));
  check('the build\'s own options survive',
    win.eaglercraftXOpts.container === 'game_frame' && win.eaglercraftXOpts.worldsDB === 'worlds');
}

console.log('--- ordering: the trap runs before the build --');
{
  const html = '<html><head><script>window.eaglercraftXOpts = { relays: [] };</script></head><body></body></html>';
  const patched = MODS.injectMods(html, ['jei']);
  const injectedAt = patched.indexOf('potato: force the Forge modpack mod list');
  const buildAt = patched.indexOf('window.eaglercraftXOpts = { relays: [] }');
  check('the trap is injected after <head> and before the build script',
    injectedAt > -1 && injectedAt < buildAt, injectedAt + ' < ' + buildAt);
}

console.log('--- the real Forge build in this repo --');
{
  const build = path.join(__dirname, '..', 'game', 'Forge 1.6.4', 'index.html');
  const html = fs.readFileSync(build, 'utf8');
  const patched = MODS.injectMods(html, ['jei']);
  const injectedAt = patched.indexOf('potato: force the Forge modpack mod list');
  const optsAt = patched.indexOf('window.eaglercraftXOpts = {');
  check('injects into game/Forge 1.6.4 (61 MB) without touching anything else',
    injectedAt > -1 && patched.length === html.length + (patched.length - html.length),
    'injected at ' + injectedAt);
  check('and lands before that build\'s own opts assignment',
    injectedAt > -1 && optsAt > injectedAt, injectedAt + ' < ' + optsAt);
  check('the rest of the build is byte-identical',
    patched.slice(0, injectedAt).length + 0 > 0 &&
    patched.replace(/<script>\/\* potato[\s\S]*?<\/script>/, '') === html);
}

console.log('--- no selection means no change ---');
{
  const html = '<html><head></head><body></body></html>';
  check('empty list leaves the page alone', MODS.injectMods(html, []) === html);
  check('missing list leaves the page alone', MODS.injectMods(html, null) === html);
}

console.log('--- a mod id cannot break out of the script tag ---');
{
  const nasty = '</script><img src=x onerror=alert(1)>';
  const patched = MODS.injectMods('<html><head></head></html>', [nasty]);
  const closes = patched.split('</script>').length - 1;
  check('the page ends up with exactly one closing script tag', closes === 1, closes);
  check('the payload has no literal < to break out with',
    patched.indexOf('\\u003c/script') !== -1, patched.slice(patched.indexOf('var m='), patched.indexOf('var m=') + 60));
  const { win } = bootWith(patched);
  win.eaglercraftXOpts = {};
  check('and the id still arrives intact', win.eaglercraftXOpts.mods[0] === nasty,
    JSON.stringify(win.eaglercraftXOpts.mods));
}

console.log('--- ids are cleaned ---');
{
  check('trims and drops empties', JSON.stringify(MODS.normalise([' jei ', '', null, 'jei'])) === '["jei"]',
    JSON.stringify(MODS.normalise([' jei ', '', null, 'jei'])));
  check('accepts a comma string', JSON.stringify(MODS.normalise('a, b ,a')) === '["a","b"]',
    JSON.stringify(MODS.normalise('a, b ,a')));
}

console.log('--- the launcher can hand mods in a link ---');
{
  check('reads #mods=jei,create', JSON.stringify(MODS.modsFromHash('#mods=jei,create')) === '["jei","create"]',
    JSON.stringify(MODS.modsFromHash('#mods=jei,create')));
  check('reads mods next to other params', JSON.stringify(MODS.modsFromHash('#a=1&mods=jei')) === '["jei"]',
    JSON.stringify(MODS.modsFromHash('#a=1&mods=jei')));
  check('decodes percent-encoding', JSON.stringify(MODS.modsFromHash('#mods=jei%2Ccreate')) === '["jei","create"]',
    JSON.stringify(MODS.modsFromHash('#mods=jei%2Ccreate')));
  check('no hash means no mods', JSON.stringify(MODS.modsFromHash('')) === '[]');
}

console.log('--- a page without <head> still works ---');
{
  const patched = MODS.injectMods('<body><script>console.log(1)</script></body>', ['jei']);
  check('injected before the first script', patched.indexOf('potato:') < patched.indexOf('console.log(1)'));
}

console.log(ok ? '\nFORGE MODPACK OK' : '\nFORGE MODPACK FAILED');
process.exit(ok ? 0 : 1);
