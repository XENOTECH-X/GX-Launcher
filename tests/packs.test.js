/* Core tests for packs.js — a real zip, a real IndexedDB, the module booted in a vm. */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const zlib = require('zlib');
const { IDBFactory } = require('fake-indexeddb');

let ok = true;
const check = (label, cond, extra) => {
  if (!cond) ok = false;
  console.log((cond ? 'PASS ' : 'FAIL ') + label + (extra !== undefined ? '  [' + extra + ']' : ''));
};

/* ---------------- a real zip ---------------- */
const TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = buf => {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

function makeZip(files) {
  const locals = [];
  const central = [];
  let offset = 0;
  files.forEach(f => {
    const name = Buffer.from(f.name, 'utf8');
    const raw = Buffer.from(f.data);
    const deflated = zlib.deflateRawSync(raw);
    const body = deflated.length < raw.length ? deflated : raw;
    const method = body === raw ? 0 : 8;
    const crc = crc32(raw);

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x800, 6);
    lh.writeUInt16LE(method, 8); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(body.length, 18);
    lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(name.length, 26);
    locals.push(lh, name, body);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x800, 8); cd.writeUInt16LE(method, 10); cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(body.length, 20); cd.writeUInt32LE(raw.length, 24);
    cd.writeUInt16LE(name.length, 28); cd.writeUInt32LE(offset, 42);
    central.push(cd, name);
    offset += lh.length + name.length + body.length;
  });
  const cdBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10); eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cdBuf, eocd]);
}

const ab = buf => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);

const MCMETA = JSON.stringify({ pack: { pack_format: 22, description: 'Clean blocks, no grid lines.' } });
const ZIP = makeZip([
  { name: 'pack.mcmeta', data: MCMETA },
  { name: 'pack.png', data: Buffer.from([0x89, 0x50, 0x4e, 0x47]) },
  { name: 'assets/minecraft/textures/block/stone.png', data: Buffer.from('stone') },
  { name: 'assets/minecraft/lang/en_us.lang', data: Buffer.from('a=b') }
]);

/* ---------------- sandbox ---------------- */
const store = new Map();
const toasts = [];
const idb = new IDBFactory();

const sandbox = {
  console, setTimeout, clearTimeout, TextEncoder, TextDecoder, Blob, Response,
  DecompressionStream, CompressionStream, btoa, atob,
  URL: { createObjectURL: () => 'blob:icon' },
  indexedDB: idb,
  document: {
    readyState: 'complete',
    getElementById: () => null,
    addEventListener: () => {},
    createElement: () => ({
      classList: { add() {}, remove() {}, toggle() {} },
      style: {}, appendChild() {}, querySelector: () => null, setAttribute() {}
    })
  },
  localStorage: {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: k => store.delete(k),
    get length() { return store.size; },
    key: i => Array.from(store.keys())[i]
  },
  VERSION_CATALOG: [
    { id: '26.2-wasm', name: '26.2', label: '26.2 WASM', group: 'release', wasm: true },
    { id: '1.21.11', name: '1.21.11', label: '1.21.11', group: 'release' },
    { id: '1.20.6-wasm', name: '1.20.6', label: '1.20.6 WASM', group: 'release', wasm: true },
    { id: '1.8.8', name: '1.8.8', label: '1.8.8', group: 'release' },
    { id: '1.12.2', name: '1.12.2', label: '1.12.2', group: 'release' },
    { id: 'classic-0.3.0-wasm', name: 'Classic 0.3.0', label: 'Classic', group: 'legacy', wasm: true }
  ],
  EaglerProfileBridge: {
    namespaceFor: id => ({
      '1.8.8': '_eaglercraftX',
      '26.2-wasm': '_eaglercraftX',
      '1.12.2': '_eaglercraft_1.12',
      '1.21.11': '_eaglercraft_1.21'
    }[id] || null)
  },
  showToast: m => toasts.push(m)
};
sandbox.window = sandbox;
sandbox.self = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'packs.js'), 'utf8'), sandbox);
const P = vm.runInContext('EaglerPacks', sandbox);

const DEFAULT_DB = P._defaultDatabase;
const PLATFORM_1122_DB = '_net_lax1dude_eaglercraft_v1_8_internal_PlatformFilesystem_1_12_2_resourcePacks';
const FORK_DB = '_net_eymnemswmc_eaglercraft_v1_8_internal_PlatformFilesystem_1_8_8_resourcePacks';

const openDb = name => new Promise((res, rej) => {
  const r = sandbox.indexedDB.open(name);
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
  r.onupgradeneeded = () => {
    if (!r.result.objectStoreNames.contains('filesystem')) r.result.createObjectStore('filesystem', { keyPath: ['path'] });
  };
});
const rowsOf = db => new Promise((res, rej) => {
  const out = [];
  const t = db.transaction('filesystem', 'readonly');
  const r = t.objectStore('filesystem').openCursor();
  r.onsuccess = () => { const c = r.result; if (!c) return res(out); out.push(c.value); c.continue(); };
  r.onerror = () => rej(r.error);
});
const manifestOf = db => new Promise((res, rej) => {
  const t = db.transaction('filesystem', 'readonly');
  const r = t.objectStore('filesystem').get(['resourcepacks/manifest.json']);
  r.onsuccess = () => {
    const v = r.result;
    res(v && v.data ? JSON.parse(Buffer.from(v.data).toString('utf8')).resourcePacks : []);
  };
  r.onerror = () => rej(r.error);
});
const optsText = key => {
  const raw = store.get(key);
  return raw ? zlib.gunzipSync(Buffer.from(raw, 'base64')).toString('utf8') : '';
};
const writeOpts = (key, text) => store.set(key, zlib.gzipSync(Buffer.from(text, 'utf8')).toString('base64'));

(async () => {
  /* ---- naming ---- */
  check('the shared pack folder is the 1_8_8 one', DEFAULT_DB === '_net_lax1dude_eaglercraft_v1_8_internal_PlatformFilesystem_1_8_8_resourcePacks', DEFAULT_DB);
  check('every build that ships packs is listed', P.packVersions().length === 5, P.packVersions().map(v => v.id).join(','));
  check('classic ports are left out', !P.packVersions().some(v => v.id === 'classic-0.3.0-wasm'));
  check('26.2 keeps the default namespace', P.nsFor('26.2-wasm') === '_eaglercraftX', P.nsFor('26.2-wasm'));
  check('1.8.8 keeps the default namespace', P.nsFor('1.8.8') === '_eaglercraftX', P.nsFor('1.8.8'));
  check('1.20.6 is not rejected any more', P.packVersions().some(v => v.id === '1.20.6-wasm'));
  check('the 1.12.2 line is its own platform folder',
    P.platformFor('1.12.2') === '1_12_2' && P.platformFor('1.12.2-wasm') === '1_12_2', P.platformFor('1.12.2'));
  check('everything else uses the 1_8_8 folder',
    P.platformFor('1.8.8') === '1_8_8' && P.platformFor('26.2-wasm') === '1_8_8' && P.platformFor('1.21.11') === '1_8_8');

  /* ---- which file of a project gets downloaded ---- */
  check('a build is read as its Minecraft version',
    P._mcVersionOf('1.8.8') === '1.8.8' && P._mcVersionOf('26.2-wasm') === '26.2' &&
    P._mcVersionOf('1.12.2-wasm') === '1.12.2', P._mcVersionOf('26.2-wasm'));

  const PROJECT = [
    { id: 'new', version_type: 'release', game_versions: ['1.21.11', '1.21.4'], files: [{ primary: true, url: 'https://cdn/x-new.zip', filename: 'new.zip' }] },
    { id: 'old', version_type: 'release', game_versions: ['1.8.9', '1.8.8'], files: [{ primary: true, url: 'https://cdn/x-old.zip', filename: 'old.zip' }] },
    { id: 'mid', version_type: 'beta', game_versions: ['1.12.2'], files: [{ primary: true, url: 'https://cdn/x-mid.zip', filename: 'mid.zip' }] }
  ];
  const rankFor = target => P._rankVersions(PROJECT, target).map(v => v.id);
  check('a 1.8.8 build gets the 1.8.8 file, not the newest', rankFor('1.8.8')[0] === 'old', rankFor('1.8.8').join(','));
  check('a 1.21.11 build gets the 1.21.11 file', rankFor('1.21.11')[0] === 'new', rankFor('1.21.11').join(','));
  check('a 1.12.2 build gets the 1.12.2 file', rankFor('1.12.2')[0] === 'mid', rankFor('1.12.2').join(','));
  check('an exact match beats a nearer-by-number one',
    P._rankVersions([
      { id: 'near', version_type: 'release', game_versions: ['1.8'], files: [] },
      { id: 'exact', version_type: 'release', game_versions: ['1.8.8'], files: [] }
    ], '1.8.8')[0].id === 'exact');
  check('a release beats a beta for the same version', P._rankVersions([
    { id: 'b', version_type: 'beta', game_versions: ['1.9'], files: [] },
    { id: 'r', version_type: 'release', game_versions: ['1.9'], files: [] }
  ], '1.9')[0].id === 'r');
  check('a target nobody supports still falls back to the newest file',
    P._rankVersions(PROJECT, '26.2')[0].id === 'new', rankFor('26.2').join(','));
  check('with no build selected the newest file wins', P._rankVersions(PROJECT, '')[0].id === 'new');

  /* ---- install into a fresh browser ---- */
  const res = await P.install(ab(ZIP), 'Natural Textures.zip', ['1.8.8', '26.2-wasm', '1.20.6-wasm']);
  check('install keeps the pack name', res.name === 'Natural Textures', res.name);
  check('a fresh browser gets both platform folders', res.databases.length === 2 &&
    res.databases[0].db === DEFAULT_DB && res.databases[1].db === PLATFORM_1122_DB,
    res.databases.map(d => d.db).join(','));
  check('the 1.12.2 folder really was created', (await sandbox.indexedDB.databases()).some(d => d.name === PLATFORM_1122_DB));

  const db = await openDb(DEFAULT_DB);
  const rows = await rowsOf(db);
  const paths = rows.map(r => r.path).sort();
  check('files land under resourcepacks/<folder>/',
    paths.indexOf('resourcepacks/Natural Textures/assets/minecraft/textures/block/stone.png') !== -1, paths.join(' | '));
  check('files keep their own bytes', Buffer.from(rows.find(r => r.path.endsWith('stone.png')).data).toString() === 'stone');

  const mcRow = rows.find(r => r.path === 'resourcepacks/Natural Textures/pack.mcmeta');
  const mc = JSON.parse(Buffer.from(mcRow.data).toString('utf8'));
  check('the pack keeps the format it declares', mc.pack.pack_format === 22, mc.pack.pack_format);
  check('the original description survives', mc.pack.description === 'Clean blocks, no grid lines.', String(mc.pack.description));
  check('the zip\'s own pack.mcmeta is not written twice',
    paths.filter(p => p.endsWith('pack.mcmeta')).length === 1, paths.filter(p => p.endsWith('pack.mcmeta')).join(','));

  const manifest = await manifestOf(db);
  check('manifest entry matches the client format',
    manifest.length === 1 && manifest[0].folder === 'Natural Textures' && manifest[0].name === 'Natural Textures' &&
    Array.isArray(manifest[0].domains) && manifest[0].domains.indexOf('minecraft') !== -1 &&
    typeof manifest[0].timestamp === 'number', JSON.stringify(manifest));

  /* ---- options ---- */
  const x = optsText('_eaglercraftX.g');
  check('1.8.8/26.2 are switched on', x.indexOf('resourcePacks:["Natural Textures","file/Natural Textures.zip"]') !== -1, x.replace(/\n/g, ' ⏎ '));
  check('and marked loadable-anyway', x.indexOf('incompatibleResourcePacks:["Natural Textures","file/Natural Textures.zip"]') !== -1, x.replace(/\n/g, ' ⏎ '));
  check('1.20.6 fell back to the default namespace too', /Natural Textures/.test(x));
  check('readEnabled agrees', JSON.stringify(await P.readEnabled('26.2-wasm')) === '["Natural Textures"]');
  check('the launcher remembers the intent',
    JSON.stringify(P.wantFor('26.2-wasm')) === '["Natural Textures"]', JSON.stringify(P.wantFor('26.2-wasm')));

  /* ---- the client trims the list (what a failed load looks like) ---- */
  writeOpts('_eaglercraftX.g', 'fov:0.5\ngamma:1.0\nresourcePacks:[]\nincompatibleResourcePacks:[]\nlastServer:');
  check('a trimmed list reads as empty', JSON.stringify(await P.readEnabled('1.8.8')) === '[]');
  const back = await P.ensureForLaunch('1.8.8');
  check('the launcher puts it back before launch', JSON.stringify(back.applied) === '["Natural Textures"]', JSON.stringify(back));
  const after = optsText('_eaglercraftX.g');
  check('the pack is on again', after.indexOf('resourcePacks:["Natural Textures","file/Natural Textures.zip"]') !== -1, after.replace(/\n/g, ' ⏎ '));
  check('and the other settings survived', after.indexOf('fov:0.5') === 0 && after.indexOf('lastServer:') !== -1);

  /* ---- a pack the client knows nothing about ---- */
  const gone = await P.ensureForLaunch('1.12.2');
  check('a build with nothing wanted is left alone', gone.applied.length === 0 && gone.missing.length === 0, JSON.stringify(gone));

  /* ---- toggling off ---- */
  await P.setEnabled('1.8.8', 'Natural Textures', false);
  const offText = optsText('_eaglercraftX.g');
  check('turning off drops both lines', offText.indexOf('resourcePacks:[]') !== -1 && offText.indexOf('incompatibleResourcePacks:[]') !== -1, offText.replace(/\n/g, ' ⏎ '));
  check('and stops it coming back on launch', P.wantFor('1.8.8').length === 0);
  const relaunch = await P.ensureForLaunch('1.8.8');
  check('nothing is re-applied after an explicit off', relaunch.applied.length === 0);

  /* ---- name clash ---- */
  const res2 = await P.install(ab(ZIP), 'Natural Textures.zip', ['1.8.8']);
  check('a clashing name gets the client\'s "-" suffix', res2.folder === 'Natural Textures-', res2.folder);
  check('both packs are in the manifest', (await manifestOf(db)).length === 2);

  /* ---- a fork's own pack folder ---- */
  await new Promise((res3, rej3) => {   // make the fork database exist
    const r = sandbox.indexedDB.open(FORK_DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('filesystem', { keyPath: ['path'] });
    r.onsuccess = () => { r.result.close(); res3(); };
    r.onerror = () => rej3(r.error);
  });
  const dbs = await P.databasesWithPacks();
  check('a fork\'s pack folder is picked up too', dbs.length === 3 && dbs[0] === DEFAULT_DB, dbs.join(' , '));
  const res3 = await P.install(ab(ZIP), 'Fork Pack.zip', ['1.8.8']);
  check('and the pack is written into every folder', res3.databases.length === 3, res3.databases.map(d => d.db).join(' , '));

  /* ---- a store that cannot be opened is skipped, not fatal ---- */
  const broken = '_net_someone_eaglercraft_1_8_internal_PlatformFilesystem_1_8_8_resourcepacks';
  await new Promise(res4 => {
    const r = sandbox.indexedDB.open(broken, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('notfilesystem', { keyPath: ['path'] });
    r.onsuccess = () => { r.result.close(); res4(); };
    r.onerror = () => res4();
  });
  const res4 = await P.install(ab(ZIP), 'Skipped.zip', ['1.8.8']);
  check('a foreign database is skipped, the rest still install', res4.skipped.indexOf(broken) !== -1 && res4.databases.length === 3,
    'skipped: ' + res4.skipped.length + ', wrote: ' + res4.databases.length);

  /* ---- a pack with no pack.mcmeta at all ---- */
  const noMeta = makeZip([
    { name: 'assets/minecraft/textures/block/dirt.png', data: Buffer.from('dirt') }
  ]);
  const res5 = await P.install(ab(noMeta), 'No Meta.zip', ['1.8.8']);
  check('a pack without pack.mcmeta gets one', res5.mcmeta.mode === 'added', res5.mcmeta.mode);
  const db2 = await openDb(DEFAULT_DB);
  const synth = (await rowsOf(db2)).find(r => r.path === 'resourcepacks/No Meta/pack.mcmeta');
  check('and it is valid json with format 1',
    !!synth && JSON.parse(Buffer.from(synth.data).toString('utf8')).pack.pack_format === 1);

  /* ---- options.txt clients ---- */
  const forkDb = await openDb(FORK_DB);
  await new Promise((res6, rej6) => {
    const t = forkDb.transaction('filesystem', 'readwrite');
    t.objectStore('filesystem').put({
      path: 'options.txt',
      data: new TextEncoder().encode('fov:0.5\ngamma:1.0\nresourcePacks:[]').buffer
    });
    t.oncomplete = () => res6();
    t.onerror = () => rej6(t.error);
  });
  const res6 = await P.install(ab(ZIP), 'File Options.zip', ['1.8.8']);
  const forkText = Buffer.from((await rowsOf(forkDb)).find(r => r.path === 'options.txt').data).toString('utf8');
  check('a client that keeps options in a file gets it patched too',
    forkText.indexOf('resourcePacks:["File Options","file/File Options.zip"]') !== -1 && forkText.indexOf('fov:0.5') === 0, forkText.replace(/\n/g, ' ⏎ '));
  check('and the install says so', res6.databases.some(d => d.optionsFile));

  /* ---- dangling manifest entries are dropped ---- */
  await new Promise(res7 => {
    const t = forkDb.transaction('filesystem', 'readwrite');
    t.objectStore('filesystem').put({
      path: 'resourcepacks/manifest.json',
      data: new TextEncoder().encode(JSON.stringify({
        resourcePacks: [{ folder: 'File Options', name: 'File Options', timestamp: 1, domains: ['minecraft'] },
                        { folder: 'Ghost', name: 'Ghost', timestamp: 2, domains: [] }]
      })).buffer
    });
    t.oncomplete = () => res7();
  });
  await P.install(ab(ZIP), 'After Ghost.zip', ['1.8.8']);
  const cleaned = (await manifestOf(forkDb)).map(e => e.folder);
  check('a manifest entry with no files behind it is dropped', cleaned.indexOf('Ghost') === -1, cleaned.join(','));
  check('the real ones stay', cleaned.indexOf('File Options') !== -1);

  /* ---- reading back ---- */
  const listed = await P.listPacks();
  check('listPacks sees the packs', listed.length >= 3, listed.map(p => p.folder).join(' | '));
  check('listPacks reads the description', listed[0].desc.length > 0, listed[0].desc);
  check('listPacks says where it came from', !!listed[0].database);

  /* ---- self check ---- */
  const sc = await P.selfCheck('1.8.8');
  check('selfCheck reports the databases', sc.databases.length >= 2, sc.databases.length);
  check('selfCheck reports the namespace', sc.namespace === '_eaglercraftX', sc.namespace);
  check('selfCheck reports the packs', sc.packs.some(p => p.packs.length), JSON.stringify(sc.packs.map(p => p.packs.length)));

  /* ---- removing ---- */
  await P.removePack(DEFAULT_DB, 'No Meta');
  const left = (await rowsOf(db2)).map(r => r.path);
  check('remove deletes the folder', !left.some(p => p.indexOf('resourcepacks/No Meta/') === 0));
  check('remove forgets the intent as well', P.wantFor('1.8.8').indexOf('No Meta') === -1);

  /* ---- a pack installed for one build stays with that build ---- */
  const res7 = await P.install(ab(ZIP), 'Only For One Twelve.zip', ['1.12.2']);
  check('the install says which builds own it', JSON.stringify(res7.owners) === '["1.12.2"]', JSON.stringify(res7.owners));
  check('ownership is remembered', P.ownedBy('1.12.2').indexOf('Only For One Twelve') !== -1, JSON.stringify(P.ownedBy('1.12.2')));
  check('a build that did not get it does not own it', P.ownedBy('1.8.8').indexOf('Only For One Twelve') === -1);

  const storeDb = await openDb(DEFAULT_DB);
  const zipRow = (await rowsOf(storeDb)).find(r => r.path === 'resourcepacks/Only For One Twelve.zip');
  check('the zip itself is stored, for the builds that read zips', !!zipRow && zipRow.data.byteLength === ZIP.length,
    zipRow && zipRow.data.byteLength);

  writeOpts('_eaglercraft_1.12.g', 'resourcePacks:["file/Only For One Twelve.zip"]\nincompatibleResourcePacks:[]');
  check('a "file/<x>.zip" id reads back as the folder name',
    JSON.stringify(await P.readEnabled('1.12.2')) === '["Only For One Twelve"]',
    JSON.stringify(await P.readEnabled('1.12.2')));

  /* 1.8.8 launches: a 1.12.2 pack is not in its list at all */
  const hid = await P.ensureForLaunch('1.8.8');
  check('launching another build parks the pack', hid.hidden.indexOf('Only For One Twelve') !== -1, JSON.stringify(hid.hidden));
  const parked = await rowsOf(storeDb);
  check('the parked pack keeps its files but its pack.mcmeta is put away',
    parked.some(r => r.path === 'resourcepacks/Only For One Twelve/pack.mcmeta.potato') &&
    !parked.some(r => r.path === 'resourcepacks/Only For One Twelve/pack.mcmeta'));
  const mf188 = (await manifestOf(storeDb)).map(e => e.folder);
  check('1.8.8 does not list it', mf188.indexOf('Only For One Twelve') === -1, mf188.join(','));
  check('1.8.8 still lists its own packs', mf188.indexOf('Natural Textures') !== -1 || mf188.indexOf('Natural Textures-') !== -1, mf188.join(','));

  /* 1.12.2 launches: its pack comes back */
  const back2 = await P.ensureForLaunch('1.12.2');
  check('launching the owner puts it back', back2.shown.indexOf('Only For One Twelve') !== -1, JSON.stringify(back2.shown));
  const restored = await rowsOf(storeDb);
  check('its pack.mcmeta is back', restored.some(r => r.path === 'resourcepacks/Only For One Twelve/pack.mcmeta'));
  check('and so is its manifest entry', (await manifestOf(storeDb)).some(e => e.folder === 'Only For One Twelve'));
  const on12 = optsText('_eaglercraft_1.12.g');
  check('the pack is on in the options again under both of its names',
    on12.indexOf('"Only For One Twelve"') !== -1 && on12.indexOf('"file/Only For One Twelve.zip"') !== -1 &&
    on12.indexOf('incompatibleResourcePacks:["Only For One Twelve","file/Only For One Twelve.zip"]') !== -1,
    on12.replace(/\n/g, ' ⏎ '));

  /* ---- removing ---- */
  await P.removePack(DEFAULT_DB, 'Only For One Twelve');
  const afterRemove = await rowsOf(storeDb);
  check('removing a pack takes its zip copy too', !afterRemove.some(r => r.path === 'resourcepacks/Only For One Twelve.zip'));
  check('and forgets who owned it', P.ownedBy('1.12.2').indexOf('Only For One Twelve') === -1, JSON.stringify(P.ownedBy('1.12.2')));

  /* ---- junk ---- */
  let err = null;
  try { await P._unzip(new TextEncoder().encode('not a zip').buffer); } catch (e) { err = e.message; }
  check('a non-zip is rejected cleanly', /not a zip/.test(String(err)), err);

  err = null;
  try { await P.install(ab(ZIP), 'x.zip', []); } catch (e) { err = e.message; }
  check('installing into nothing is refused', /no build/.test(String(err)), err);

  console.log(ok ? '\nPACK CORE OK' : '\nFAILURES ABOVE');
  process.exit(ok ? 0 : 1);
})().catch(e => { console.error('THREW', e); process.exit(1); });
