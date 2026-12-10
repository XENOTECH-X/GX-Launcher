#!/usr/bin/env node
/* The catalog has to match the folders on disk.
   Three versions were unreachable for a long time because their ids disagreed
   with the folder names by one character — on a case-sensitive host that is a
   silent 404 that falls through to a mirror. This is the test that stops it
   happening again, plus the checks for the pages that were removed. */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
const failures = [];
const check = (name, cond, detail) => {
  if (cond) pass++;
  else { fail++; failures.push(name + (detail !== undefined ? ' — ' + detail : '')); }
};

const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

/* ---------- the catalogs ---------- */
const catalog = (() => {
  const sandbox = { console };
  vm.createContext(sandbox);
  // `const` at the top of a script is lexical, not a property of the global,
  // so ask the same script to hand the values back.
  return vm.runInContext(read('versions-data.js') + '\n;({ VERSION_CATALOG, CLIENT_CATALOG })', sandbox);
})();

const versions = catalog.VERSION_CATALOG || [];
const clients = catalog.CLIENT_CATALOG || [];
const all = versions.concat(clients);

check('the catalog is not empty', versions.length > 50, versions.length);
check('there are client entries too', clients.length > 0, clients.length);

const ids = all.map(v => v.id);
const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
check('no id appears twice', dupes.length === 0, dupes.join(', '));

const folders = fs.readdirSync(path.join(ROOT, 'game'))
  .filter(name => fs.statSync(path.join(ROOT, 'game', name)).isDirectory());
const have = new Set(folders);

const missing = all.filter(v => !have.has(v.id)).map(v => v.id);
check('every catalog entry has a folder in game/', missing.length === 0, missing.join(', '));

const orphans = folders.filter(f => !ids.includes(f));
// Not an error: some builds ship without being listed. Printed so drift is visible.
if (orphans.length) console.log('  (folders with no catalog entry: ' + orphans.join(', ') + ')');

/* ids become folder names in a URL: spaces are fine (they are encoded), but a
   path separator or a query character would point somewhere else entirely */
const unsafe = ids.filter(id => /[/?#%]/.test(id));
check('no id can break out of its path segment', unsafe.length === 0, unsafe.join(', '));
const roundTrip = ids.filter(id => decodeURIComponent(encodeURIComponent(id)) !== id);
check('every id encodes and decodes back', roundTrip.length === 0, roundTrip.join(', '));

/* ---------- the pages that were removed ---------- */
const GONE = ['chat.html', 'clients.html', 'downloads.html', 'news.html', 'downloads-data.js'];
GONE.forEach(file => check(file + ' is gone', !fs.existsSync(path.join(ROOT, file))));

const sources = fs.readdirSync(ROOT).filter(f => /\.(js|html)$/.test(f));
const stragglers = [];
sources.forEach(file => {
  const body = read(file);
  GONE.forEach(file2 => { if (body.includes(file2)) stragglers.push(file + ' → ' + file2); });
});
check('nothing still links to them', stragglers.length === 0, stragglers.join(', '));

const script = read('script.js');
check('their redirect helpers went with them',
  !/redirectTo(News|Clients|Downloads|Chat)/.test(script));

/* nothing may still call itself GX */
const titled = sources.filter(f => /\.html$/.test(f) && /<title>[^<]*GX/i.test(read(f)));
check('no page is titled GX', titled.length === 0, titled.join(', '));

/* ---------- an unavailable version says so ---------- */
check('a version with no reachable files resolves to null',
  /return null;\s*\}\s*$/m.test(script.slice(script.indexOf('async function resolveGameUrl'), script.indexOf('async function resolveGameUrl') + 2000)));
check('and the launch path stops instead of opening a dead url',
  /if \(!absUrl\)/.test(script) && /is not available right now/.test(script),
  'no guard after resolveGameUrl');
check('the guard names the version', /catalogById\(launchVersion\)/.test(script));

/* ---------- storage is visible ---------- */
const index = read('index.html');
const settings = read('settings.js');
const versionsJs = read('versions.js');

check('settings shows storage usage', index.includes('id="storage-desc"'));
check('and can refresh it', /function refreshStorageRow/.test(settings) && index.includes('refreshStorageRow()'));
check('and can test the import path', index.includes('importTestBuild()'));
check('the module can report a quota', /function estimate/.test(read('custom-builds.js')));
check('an import checks the quota before writing',
  /CustomBuilds\.estimate\(\)/.test(versionsJs) && /Not enough browser storage/.test(versionsJs));

console.log('\n' + pass + ' checks passed, ' + fail + ' failed');
if (fail) {
  console.log('\nFAILURES:');
  failures.forEach(f => console.log('  ✗ ' + f));
  process.exit(1);
}
console.log('CATALOG OK');
