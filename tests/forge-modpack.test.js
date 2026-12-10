/* game/Forge Modpack — the selection has to reach the build before it boots,
 * and the three states must stay distinct:
 *
 *   all    no `mods` key          -> the build loads every mod it ships
 *   none   `mods: []`             -> the modloader boots with none
 *   subset `mods: [ids...]`       -> exactly those
 *
 * Treating "none" as "all" is the bug this suite exists to prevent.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const MP = require(path.join(ROOT, 'game', 'Forge Modpack', 'forge-modpack.js'));

let ok = true;
const check = (label, cond, extra) => {
  if (!cond) ok = false;
  console.log((cond ? 'PASS ' : 'FAIL ') + label + (extra !== undefined ? '  [' + extra + ']' : ''));
};

/* run the injected trap, then assign eaglercraftXOpts exactly as a build does */
function boot(patchedHtml) {
  const script = /<script>([\s\S]*?)<\/script>/.exec(patchedHtml);
  if (!script) throw new Error('nothing was injected');
  const win = {};
  win.window = win;
  win.addEventListener = function () { };
  /* a browser has a global addEventListener as well as window.addEventListener */
  const ctx = vm.createContext({
    window: win, console, Object, Array, JSON, String, Error,
    addEventListener: win.addEventListener
  });
  vm.runInContext(script[1], ctx);
  win.eaglercraftXOpts = { container: 'game_frame', worldsDB: 'worlds' };
  return win.eaglercraftXOpts;
}

const PAGE = '<html><head><title>x</title></head><body><script>window.eaglercraftXOpts = {};</script></body></html>';

console.log('--- subset ---');
{
  const opts = boot(MP.inject(PAGE, { mode: 'subset', mods: ['jei', 'create'] }));
  check('the chosen ids land on the object the build assigned',
    JSON.stringify(opts.mods) === '["jei","create"]', JSON.stringify(opts.mods));
  check('the build\'s own options survive',
    opts.container === 'game_frame' && opts.worldsDB === 'worlds');
}

console.log('--- all: the key must not exist ---');
{
  const html = MP.inject(PAGE, { mode: 'all' });
  check('"all" leaves the build file untouched', html === PAGE);
  /* and if a caller forces the injection, the key is still absent */
  const opts = boot(MP.inject(PAGE, { mode: 'all', mods: ['jei'] }));
  check('an "all" injection deletes the key rather than setting it',
    !('mods' in opts), JSON.stringify(opts.mods));
}

console.log('--- none: [] is not the same as absent ---');
{
  const opts = boot(MP.inject(PAGE, { mode: 'none' }));
  check('"none" sets mods to an empty array', Array.isArray(opts.mods) && opts.mods.length === 0,
    JSON.stringify(opts.mods));
  check('"none" is distinguishable from "all"', 'mods' in opts);
  const emptySubset = boot(MP.inject(PAGE, { mode: 'subset', mods: [] }));
  check('an empty "subset" is treated as "none", not as "all"',
    'mods' in emptySubset && emptySubset.mods.length === 0, JSON.stringify(emptySubset.mods));
}

console.log('--- selection() inference ---');
{
  check('a non-empty list is a subset', MP.selection(['jei']).mode === 'subset');
  check('an empty list means all', MP.selection([]).mode === 'all');
  check('nothing means all', MP.selection(null).mode === 'all');
  check('a comma string is a subset', JSON.stringify(MP.selection('a,b')) === '{"mode":"subset","mods":["a","b"]}',
    JSON.stringify(MP.selection('a,b')));
  check('explicit none survives', MP.selection({ mode: 'none', mods: ['x'] }).mode === 'none');
}

console.log('--- the link form ---');
{
  check('#mods=jei,create is a subset',
    JSON.stringify(MP.modsFromHash('#mods=jei,create')) === '{"mode":"subset","mods":["jei","create"]}',
    JSON.stringify(MP.modsFromHash('#mods=jei,create')));
  check('#mods=none selects none', MP.modsFromHash('#mods=none').mode === 'none');
  check('#mods=all selects all', MP.modsFromHash('#mods=all').mode === 'all');
  check('percent-encoding decodes', MP.modsFromHash('#mods=jei%2Ccreate').mods.join(',') === 'jei,create');
  check('no hash means all', MP.modsFromHash('').mode === 'all');
}

console.log('--- ordering and safety ---');
{
  const patched = MP.inject('<html><head><script>boot()</script></head></html>', { mode: 'subset', mods: ['jei'] });
  check('the trap lands after <head> and before the build script',
    patched.indexOf('potato:') > -1 && patched.indexOf('potato:') < patched.indexOf('boot()'),
    patched.indexOf('potato:') + ' < ' + patched.indexOf('boot()'));
  const nasty = '</script><img src=x onerror=alert(1)>';
  const withNasty = MP.inject(PAGE, { mode: 'subset', mods: [nasty] });
  const from = withNasty.indexOf('potato:');
  const to = withNasty.indexOf('</script>', from);
  check('a hostile id cannot close the script tag',
    withNasty.slice(from, to).indexOf('<') === -1 && withNasty.slice(to, to + 9) === '</script>',
    withNasty.slice(from, to).slice(-40));
  check('and still arrives intact', boot(withNasty).mods[0] === nasty);
  check('a page without <head> still gets the trap first',
    MP.inject('<body><script>x()</script></body>', { mode: 'none' }).indexOf('potato:') <
    MP.inject('<body><script>x()</script></body>', { mode: 'none' }).indexOf('x()'));
  check('ids are trimmed and deduped',
    JSON.stringify(MP.normalise([' jei ', '', null, 'jei'])) === '["jei"]');
}

console.log('--- against the real Forge build in this repo ---');
{
  const file = path.join(ROOT, 'game', 'Forge 1.6.4', 'index.html');
  const html = fs.readFileSync(file, 'utf8');
  const patched = MP.inject(html, { mode: 'subset', mods: ['jei'] });
  const injectedAt = patched.indexOf('potato:');
  const optsAt = patched.indexOf('window.eaglercraftXOpts = {');
  check('injects into the 61 MB build', injectedAt > -1, injectedAt);
  check('before that build\'s own opts assignment', injectedAt < optsAt, injectedAt + ' < ' + optsAt);
  check('and changes nothing else',
    patched.replace(/<script>\/\* potato[\s\S]*?<\/script>/, '') === html);
}

console.log('--- the build catalog ---');
{
  const raw = fs.readFileSync(path.join(ROOT, 'game', 'Forge Modpack', 'builds.json'), 'utf8');
  let data = null;
  try { data = JSON.parse(raw); } catch (e) { }
  check('builds.json is valid JSON', !!data);
  const builds = (data && data.builds) || [];
  check('it declares builds', builds.length >= 2, builds.length);
  check('every build has an id, a name and somewhere to look',
    builds.every(b => b.id && b.name && ((b.local && b.local.length) || b.remote)));
  const mc = builds.filter(b => b.id === 'eaglercreate-1.12.2')[0];
  check('the 1.12.2 Forge build is declared', !!mc);
  check('  with a remote fallback', /^https:\/\//.test((mc && mc.remote) || ''), mc && mc.remote);
  check('  and the mods its README documents',
    !!mc && ['melonlib', 'create', 'jei', 'waila'].every(id => mc.mods.some(m => m.id === id)),
    mc && mc.mods.map(m => m.id).join(','));
}

console.log(ok ? '\nFORGE MODPACK OK' : '\nFORGE MODPACK FAILED');
process.exit(ok ? 0 : 1);
