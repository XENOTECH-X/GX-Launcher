/* The packs UI driven through the real page in jsdom, including a launch. */
const { JSDOM, VirtualConsole } = require('jsdom');
const { IDBFactory } = require('fake-indexeddb');
const zlib = require('zlib');

const wait = ms => new Promise(r => setTimeout(r, ms));
let ok = true;
const check = (label, cond, extra) => {
  if (!cond) ok = false;
  console.log((cond ? 'PASS ' : 'FAIL ') + label + (extra !== undefined ? '  [' + extra + ']' : ''));
};

/* ---- a real zip ---- */
const TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = b => {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8);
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

const ZIP = makeZip([
  { name: 'pack.mcmeta', data: Buffer.from(JSON.stringify({ pack: { pack_format: 46, description: 'Grid-free blocks.' } })) },
  { name: 'pack.png', data: Buffer.from([0x89, 0x50, 0x4e, 0x47]) },
  { name: 'assets/minecraft/textures/block/dirt.png', data: Buffer.from('dirt') }
]);

const SEARCH = {
  hits: [{
    project_id: 'abc123', slug: 'natural-textures', title: 'Natural Textures',
    description: 'Gives blocks variation.', author: 'spiderbat', downloads: 1200,
    project_type: 'resourcepack', icon_url: '', gallery: []
  }],
  total_hits: 1, offset: 0, limit: 20
};

(async () => {
  const errs = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => { if (!/Could not load|Not implemented|css/i.test(e.message)) errs.push(e.message); });

  const dom = await JSDOM.fromURL('http://localhost:8000/index.html#/browse', {
    runScripts: 'dangerously',
    resources: 'usable',
    pretendToBeVisual: true,
    virtualConsole: vc,
    beforeParse(w) {
      w.HTMLCanvasElement.prototype.getContext = () => null;
      w.indexedDB = new IDBFactory();
      w.TextEncoder = TextEncoder;
      w.TextDecoder = TextDecoder;
      w.Blob = Blob;
      w.Response = Response;
      w.CompressionStream = CompressionStream;
      w.DecompressionStream = DecompressionStream;
      w.__opened = [];
      w.open = url => { w.__opened.push(String(url)); return { focus() {}, closed: false }; };
      w.__fetched = [];
      w.fetch = url => {
        const u = String(url);
        w.__fetched.push(u);
        if (u.indexOf('/search') !== -1) {
          return Promise.resolve(new Response(JSON.stringify(SEARCH), { status: 200, headers: { 'content-type': 'application/json' } }));
        }
        if (u.indexOf('/version') !== -1) {
          /* newest first, exactly like the real API — the 1.21.11 file is the
             newest and must NOT be the one the launcher downloads */
          return Promise.resolve(new Response(JSON.stringify([
            { id: 'v3', version_number: '3.0', version_type: 'release', game_versions: ['1.21.11'],
              files: [{ primary: true, url: 'https://cdn.modrinth.com/data/abc123/natural-1.21.11.zip', filename: 'natural-1.21.11.zip' }] },
            { id: 'v2', version_number: '2.0', version_type: 'release', game_versions: ['26.3', '26.2'],
              files: [{ primary: true, url: 'https://cdn.modrinth.com/data/abc123/natural-26.3.zip', filename: 'natural-26.3.zip' }] },
            { id: 'v1', version_number: '1.0', version_type: 'release', game_versions: ['1.8.9', '1.8.8'],
              files: [{ primary: true, url: 'https://cdn.modrinth.com/data/abc123/natural-1.8.8.zip', filename: 'natural-1.8.8.zip' }] }
          ]), { status: 200, headers: { 'content-type': 'application/json' } }));
        }
        if (u.indexOf('cdn.modrinth.com') !== -1) return Promise.resolve(new Response(ZIP, { status: 200 }));
        // the launcher asks with HEAD whether the version's files exist
        if (u.indexOf('/game/') !== -1) {
          return w.__offline
            ? Promise.reject(new Error('offline: ' + u))
            : Promise.resolve(new Response('', { status: 200 }));
        }
        return Promise.reject(new Error('offline: ' + u));
      };
    }
  });

  const w = dom.window;
  const d = w.document;
  await wait(4000);

  check('packs.js loaded', typeof w.EaglerPacks === 'object');
  check('config button next to the home Launch', !!d.getElementById('pk-config-home'));
  check('config button next to the versions Launch', !!d.getElementById('pk-config-version'));

  // Browse opens on the Mods tab now; this test is about the packs on Textures.
  const texturesTab = d.querySelector('.browse-tab[data-tab="resourcepack"]');
  check('there is a Textures tab to switch to', !!texturesTab);
  if (texturesTab) texturesTab.click();
  await wait(1800);

  const card = d.querySelector('#results-grid .bf-card');
  check('a texture card rendered', !!card);
  check('cards say Install', !!card.querySelector('.bf-install'));
  check('download moved to the little arrow', !!card.querySelector('.bf-grab'));

  card.querySelector('.bf-install').click();
  await wait(1500);

  check('the file for the build on screen is downloaded, not the newest one',
    w.__fetched.some(u => u.indexOf('natural-26.3.zip') !== -1),
    w.__fetched.filter(u => u.indexOf('cdn.modrinth.com') !== -1).join(' | '));
  check('and the newest file is left alone',
    !w.__fetched.some(u => u.indexOf('natural-1.21.11.zip') !== -1),
    w.__fetched.filter(u => u.indexOf('cdn.modrinth.com') !== -1).join(' | '));
  const gotToast = [...d.querySelectorAll('.toast')].map(t => t.textContent).join(' ');
  check('it says which file it took', /Got the 26\.3 file of Natural Textures/.test(gotToast), gotToast.slice(0, 120));

  const modal = d.getElementById('pk-modal');
  check('Install opens the popup', modal.classList.contains('is-open'));
  check('the popup names the file it got', /26\.3 file/.test(d.getElementById('pk-pack-name').textContent),
    d.getElementById('pk-pack-name').textContent);
  const rows = [...modal.querySelectorAll('.pk-row')];
  check('one flat list of builds', rows.length > 30, rows.length);
  check('1.20.6 is in it', !!modal.querySelector('.pk-row[data-version="1.20.6-wasm"]'));
  check('the current build is ticked', !!modal.querySelector('.pk-row.is-on[data-version="26.3-wasm"]'),
    (modal.querySelector('.pk-row.is-on') || {}).dataset ? modal.querySelector('.pk-row.is-on').dataset.version : 'none');

  modal.querySelector('.pk-row[data-version="1.8.8"]').click();
  modal.querySelector('.pk-row[data-version="26.2-wasm"]').click();
  check('summary counts the picks', /on in 3 builds/.test(d.getElementById('pk-summary').textContent),
    d.getElementById('pk-summary').textContent);

  d.getElementById('pk-proceed').click();
  await wait(2000);

  const toastText = [...d.querySelectorAll('.toast')].map(t => t.textContent).join(' ');
  check('the toast reports what happened', /Installed Natural Textures/.test(toastText) && /client folder/.test(toastText),
    toastText.slice(0, 120) || 'no toast');

  const db = await new Promise((res, rej) => {
    const r = w.indexedDB.open('_net_lax1dude_eaglercraft_v1_8_internal_PlatformFilesystem_1_8_8_resourcePacks');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  const paths = await new Promise((res, rej) => {
    const out = [];
    const t = db.transaction('filesystem', 'readonly');
    const r = t.objectStore('filesystem').openCursor();
    r.onsuccess = () => { const c = r.result; if (!c) return res(out); out.push(c.value.path); c.continue(); };
    r.onerror = () => rej(r.error);
  });
  check('the client folder has the pack', paths.indexOf('resourcepacks/Natural Textures/pack.mcmeta') !== -1, paths.join(' | '));

  const readOpts = key => {
    const raw = w.localStorage.getItem(key);
    return raw ? zlib.gunzipSync(Buffer.from(raw, 'base64')).toString('utf8') : '';
  };
  check('26.2 has it switched on, under both of its names',
    readOpts('_eaglercraftX.g').indexOf('resourcePacks:["Natural Textures","file/Natural Textures.zip"]') !== -1,
    readOpts('_eaglercraftX.g').replace(/\n/g, ' ⏎ '));

  /* ---- the reported bug: the client trims the list, then you launch ---- */
  const gz = text => zlib.gzipSync(Buffer.from(text, 'utf8')).toString('base64');
  w.localStorage.setItem('_eaglercraftX.g', gz('fov:0.5\ngamma:1.0\nresourcePacks:[]\nincompatibleResourcePacks:[]'));
  check('the client wiped the selection', readOpts('_eaglercraftX.g').indexOf('resourcePacks:[]') !== -1);

  const launch = d.getElementById('play-btn');
  launch.disabled = false;
  d.querySelector('.tab[data-route="versions"]');
  w._selectedVersion = '26.2-wasm';
  launch.click();
  await wait(3000);

  check('launching put the pack back', readOpts('_eaglercraftX.g').indexOf('resourcePacks:["Natural Textures","file/Natural Textures.zip"]') !== -1,
    readOpts('_eaglercraftX.g').replace(/\n/g, ' ⏎ '));
  check('and left the other settings alone', readOpts('_eaglercraftX.g').indexOf('fov:0.5') === 0);
  check('the game was still opened', w.__opened.length > 0, w.__opened.join(' , ').slice(0, 80));

  /* ---- a version whose files are missing ---- */
  {
    const openedBefore = w.__opened.length;
    w.__offline = true;
    launch.click();
    await wait(600);
    w.__offline = false;

    check('an unavailable version opens nothing', w.__opened.length === openedBefore,
      w.__opened.slice(openedBefore).join(' , ').slice(0, 80));
    check('and says so on screen', /not available right now/.test(
      [...d.querySelectorAll('#toast-stack .toast, .toast')].map(t => t.textContent).join(' | ')
      || (d.getElementById('status-line') || {}).textContent || ''),
      [...d.querySelectorAll('#toast-stack .toast, .toast')].map(t => t.textContent).join(' | ').slice(0, 120));
  }

  /* ---- the packs screen ---- */
  d.getElementById('pk-config-home').click();
  await wait(900);
  const screen = d.getElementById('pk-screen');
  check('the config button opens the textures screen', screen.classList.contains('is-open'));
  const tiles = screen.querySelectorAll('.pk-tile');
  check('the pack is listed', tiles.length === 1, tiles.length);
  check('it is ON', tiles[0].classList.contains('is-on'));
  tiles[0].click();
  await wait(700);
  check('clicking turns it off', !tiles[0].classList.contains('is-on'));
  check('and the options agree', readOpts('_eaglercraftX.g').indexOf('resourcePacks:[]') !== -1,
    readOpts('_eaglercraftX.g').replace(/\n/g, ' ⏎ '));
  tiles[0].click();
  await wait(700);
  check('clicking again turns it back on', tiles[0].classList.contains('is-on'));
  check('only this build\'s packs are listed, so there is nothing else to reveal',
    d.getElementById('pk-more').hidden === true, d.getElementById('pk-more').textContent);

  /* ---- a different build: the pack is installed but not on for it ---- */
  d.getElementById('pk-screen-close').click();
  w.selectVersion('1.12.2', '1.12.2', false);
  d.getElementById('pk-config-home').click();
  await wait(900);

  check('another build starts with an empty screen',
    d.querySelectorAll('#pk-grid .pk-tile').length === 0,
    d.querySelectorAll('#pk-grid .pk-tile').length + ' tiles');
  check('and says so', /No packs for 1\.12\.2/.test(d.getElementById('pk-screen-empty').textContent),
    d.getElementById('pk-screen-empty').textContent);
  const more = d.getElementById('pk-more');
  check('the packs installed for other builds are behind a button',
    more.hidden === false && /1 pack installed for other builds/.test(more.textContent), more.textContent);

  more.click();
  await wait(300);
  const otherTiles = d.querySelectorAll('#pk-grid .pk-tile');
  check('the button reveals them', otherTiles.length === 1, otherTiles.length);
  check('and they read as OFF', !otherTiles[0].classList.contains('is-on'));
  check('the button flips to hiding them again', /Only show what 1\.12\.2/.test(d.getElementById('pk-more').textContent),
    d.getElementById('pk-more').textContent);

  otherTiles[0].click();
  await wait(800);
  check('turning one on for this build keeps it in the list',
    d.querySelectorAll('#pk-grid .pk-tile.is-on').length === 1,
    d.querySelectorAll('#pk-grid .pk-tile.is-on').length);
  check('and writes it into that build\'s options',
    (w.localStorage.getItem('_eaglercraft_1.12.g') || '').length > 0 &&
    readOpts('_eaglercraft_1.12.g').indexOf('resourcePacks:["Natural Textures","file/Natural Textures.zip"]') !== -1,
    readOpts('_eaglercraft_1.12.g').replace(/\n/g, ' ⏎ '));

  /* ---- a pack installed for one build stays out of the others ---- */
  d.getElementById('pk-screen-close').click();
  const only12 = await w.EaglerPacks.install(Uint8Array.from(ZIP).buffer, 'Twelve Only.zip', ['1.12.2']);
  check('the second pack is claimed by 1.12.2 alone',
    JSON.stringify(only12.owners) === '["1.12.2"]', JSON.stringify(only12.owners));

  w.selectVersion('1.8.8', '1.8.8', false);
  d.getElementById('pk-config-home').click();
  await wait(900);
  const eightTiles = [...d.querySelectorAll('#pk-grid .pk-tile')].map(t => t.querySelector('.pk-tile-name').textContent);
  check('1.8.8 lists its own pack only', eightTiles.length === 1 && eightTiles[0] === 'Natural Textures', eightTiles.join(' | '));
  check('and offers the 1.12.2 one behind the button',
    d.getElementById('pk-more').hidden === false && /1 pack installed for other builds/.test(d.getElementById('pk-more').textContent),
    d.getElementById('pk-more').textContent);
  d.getElementById('pk-screen-close').click();

  /* launching 1.8.8 parks the 1.12.2 pack so the game cannot list it either */
  const launchBtn = d.getElementById('play-btn');
  launchBtn.disabled = false;
  w.open = url => { w.__opened.push(String(url)); return { focus() {}, closed: false }; };
  launchBtn.click();
  await wait(3000);

  const packPaths = await new Promise((res, rej) => {
    const out = [];
    const t = db.transaction('filesystem', 'readonly');
    const r = t.objectStore('filesystem').getAllKeys();
    r.onsuccess = () => { (r.result || []).forEach(k => out.push(Array.isArray(k) ? k[0] : k)); res(out); };
    r.onerror = () => rej(r.error);
  });
  check('1.8.8 keeps its own pack readable',
    packPaths.indexOf('resourcepacks/Natural Textures/pack.mcmeta') !== -1);
  check('the 1.12.2 pack is parked while 1.8.8 runs',
    packPaths.indexOf('resourcepacks/Twelve Only/pack.mcmeta.potato') !== -1 &&
    packPaths.indexOf('resourcepacks/Twelve Only/pack.mcmeta') === -1,
    packPaths.filter(p => p.indexOf('Twelve Only') !== -1).join(' | '));

  /* and 1.12.2 gets it back the moment it launches */
  w.selectVersion('1.12.2', '1.12.2', false);
  const back2 = await w.EaglerPacks.ensureForLaunch('1.12.2');
  check('1.12.2 gets its pack back', back2.shown.indexOf('Twelve Only') !== -1 || back2.visible.indexOf('Twelve Only') !== -1,
    JSON.stringify({ shown: back2.shown, visible: back2.visible }));
  const backPaths = await new Promise((res, rej) => {
    const out = [];
    const t = db.transaction('filesystem', 'readonly');
    const r = t.objectStore('filesystem').getAllKeys();
    r.onsuccess = () => { (r.result || []).forEach(k => out.push(Array.isArray(k) ? k[0] : k)); res(out); };
    r.onerror = () => rej(r.error);
  });
  check('with its pack.mcmeta back in place', backPaths.indexOf('resourcepacks/Twelve Only/pack.mcmeta') !== -1);

  console.log('\npage errors: ' + (errs.length ? errs.slice(0, 3).join(' | ') : 'none'));
  if (errs.length) ok = false;
  console.log(ok ? '\nPACKS UI OK' : '\nFAILURES ABOVE');
  process.exit(ok ? 0 : 1);
})().catch(e => { console.error('THREW', e); process.exit(1); });
