/* ============================================================
   PACKS.JS — resource packs, put where the client actually looks
   ------------------------------------------------------------
   Read out of the shipped bundles (unpacked game/1.8.8, game/1.21.11
   and the 26.2 wasm), not guessed:

     - Packs live in IndexedDB, in
  _net_lax1dude_eaglercraft_v1_8_internal_PlatformFilesystem_<platform>_resourcePacks
       and 1.8.8, 1.21.11 and 26.2 all use <platform> = 1_8_8 — it is the
       same folder for every build on that platform, not one per version.
       The 1.12.2 line is the exception: its bundle says
       "..._PlatformFilesystem_1_12_2_", so it opens a *different* database
       that a browser which has never run that build does not have yet. Every
       install therefore writes into both platform databases (creating the
       missing one), which is why a 1.12.2 pack used to install "fine" and
       then never appear.
     - One object store, "filesystem", keyPath ["path"] (compound, so
       records are looked up as ["some/path"]), record { path, data }.
     - Packs sit under "resourcepacks/<folder>/…" and are listed in
       "resourcepacks/manifest.json" as
       { folder, name, timestamp, domains: [] }.
       (EaglerFolderResourcePack.importResourcePack)
     - A copy of the zip itself is kept at "resourcepacks/<folder>.zip": the
       newer wasm build (26.x) has no manifest.json at all — it discovers
       packs by scanning the folder for pack.mcmeta, and its options refer to
       packs as "file/<name>.zip". Both layouts are written so one install
       covers both generations.

   Which packs are switched ON is per build: an options blob in
   localStorage["<namespace>.g"] = base64(gzip(options.txt)) with the line
     resourcePacks:["folder","another"]
   and, for the same folder,
     incompatibleResourcePacks:["folder"]
   The second line matters: when a pack's pack_format does not match the
   build, the client drops it from resourcePacks on boot and saves that
   trimmed list on exit. Listing the folder as "incompatible" is its own
   override, so the pack stays on.

   Which namespace a build uses is not guessable from its version number, so
   it comes from launcher-profile's table; a build missing from that table
   uses whatever "<ns>.g" key it has already left in localStorage, and only
   then the platform default _eaglercraftX.

   Because the folder is shared, every build on the platform sees every pack
   stored there — which is how "I installed 1 pack for 1.8.8 and three others
   for other versions, and 1.8.8 had all of them" happens. Which build a pack
   belongs to is therefore recorded here (potatoPacksOwned) and enforced in
   the client at launch: see syncVisibility().
   ============================================================ */

const EaglerPacks = (function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const toast = (msg, err, ms) => (typeof showToast === 'function' ? showToast(msg, err, ms) : console.log(msg));

  const DB_PREFIX = '_net_lax1dude_eaglercraft_v1_8_internal_PlatformFilesystem_';
  const DB_SUFFIX = '_resourcePacks';
  /* the platform folders that ship in this launcher; a database that does not
     exist yet is created on install, because the build that reads it would
     otherwise open an empty one */
  const PLATFORMS = ['1_8_8', '1_12_2'];
  const DEFAULT_PLATFORM = '1_8_8';
  const DEFAULT_DB = DB_PREFIX + DEFAULT_PLATFORM + DB_SUFFIX;
  const STORE = 'filesystem';
  const RP = 'resourcepacks';
  const MANIFEST_PATH = RP + '/manifest.json';
  const HIDDEN_MC = 'pack.mcmeta.potato';

  /* ---------- which pack folder a build opens ----------

     Both are read out of the shipped bundles: 1.8.8, 1.21.11 and the 26.x
     wasm all name "..._PlatformFilesystem_1_8_8_"; the 1.12.2 line names
     "..._1_12_2_". We do not need this to be exact — installs go into both —
     but the 1.12.2 one is newer than the fixed 1_8_8 default and is where that
     generation looks first. */
  function platformFor(versionId) {
    const id = String(versionId || '');
    if (/1[._]12/.test(id)) return '1_12_2';
    let label = '';
    try {
      const v = catalogById(id);
      if (v) label = String(v.name || '') + ' ' + String(v.label || '');
    } catch (e) {}
    if (/1[._]12/.test(label)) return '1_12_2';
    return DEFAULT_PLATFORM;
  }

  function dbFor(platform) {
    return DB_PREFIX + platform + DB_SUFFIX;
  }

  /* ---------- the databases to write into ----------
     Every platform database we know about, plus any other client's pack
     database the browser already has (forks keep their own prefix), so a pack
     lands wherever some build might look for it. Missing ones are created by
     openFs(); they are inert until that build runs. */
  function databasesWithPacks() {
    const defaults = PLATFORMS.map(dbFor);
    return new Promise(resolve => {
      const finish = found => {
        const out = defaults.slice();
        (found || []).forEach(n => { if (typeof n === 'string' && out.indexOf(n) === -1) out.push(n); });
        resolve(out);
      };
      const fallback = () => finish([]);
      try {
        if (!indexedDB || typeof indexedDB.databases !== 'function') return fallback();
        const req = indexedDB.databases();
        if (!req || typeof req.then !== 'function') return fallback();
        req.then(list => {
          const names = (list || [])
            .map(d => (d && d.name) || '')
            /* any client's pack folder, not just this package's: forks keep
               their own prefix (_net_…_eaglercraft_…_resourcePacks) and a pack
               written only into the lax1dude one would be invisible to them */
            .filter(n => typeof n === 'string' && /_resourcepacks$/i.test(n));
          finish(names);
        }).catch(fallback);
      } catch (e) { fallback(); }
    });
  }

  /**
   * The localStorage namespace a build keeps its options in.
   *
   * Builds we have a literal for (launcher-profile's table, read out of each
   * bundle) get exactly that key. Everything else — 1.20.6-wasm and the rest
   * of the newer ports — falls back to "_eaglercraftX", which is the default
   * every build on this platform starts from when the page does not set
   * eaglercraftXOpts.localStorageNamespace. Guessing here can only miss a
   * toggle; it can never corrupt anything.
   */
  function nsFor(versionId) {
    let mapped = null;
    try {
      if (typeof EaglerProfileBridge !== 'undefined' && EaglerProfileBridge.namespaceFor) {
        mapped = EaglerProfileBridge.namespaceFor(versionId);
      }
    } catch (e) {}
    if (mapped) return mapped;
    return nsFromStorage(versionId) || '_eaglercraftX';
  }

  /* A build with no table entry can still say where it lives: once it has been
     launched, its own "<namespace>.g" options blob is in localStorage, and the
     ports name that namespace after their version ("_eaglercraft_1.20"). This
     only ever reads evidence the browser already has — it never guesses a
     namespace for a build that has not run yet. */
  function nsFromStorage(versionId) {
    const m = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(String(versionId || ''));
    if (!m) return null;
    /* exact names only — "_eaglercraft_1.20" or "_eaglercraft_1.20.6". A prefix
       match would let 1.20.1 claim 1.20.6's key and switch the pack on in a
       build the user never picked. */
    const wants = ['_eaglercraft_' + m[1] + '.' + m[2]];
    if (m[3]) wants.push('_eaglercraft_' + m[1] + '.' + m[2] + '.' + m[3]);
    let hit = null;
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const ns = /^(_[A-Za-z0-9_.\-]+)\.[gp]$/.exec(localStorage.key(i) || '');
        if (ns && wants.indexOf(ns[1]) !== -1) { hit = ns[1]; break; }
      }
    } catch (e) {}
    return hit;
  }

  function catalog() {
    try { return typeof VERSION_CATALOG !== 'undefined' ? VERSION_CATALOG : []; } catch (e) { return []; }
  }

  /* classic/indev/alpha ports predate resource packs entirely — everything
     else (releases, betas and clients) gets a row in the picker */
  function canUsePacks(version) {
    return !!version && version.group !== 'legacy';
  }

  /** Every build that can be picked, newest first. */
  function packVersions() {
    return catalog().filter(canUsePacks);
  }

  function currentVersionId() {
    try {
      if (typeof _selectedVersion === 'string' && _selectedVersion) return _selectedVersion;
    } catch (e) {}
    try { return window._selectedVersion || ''; } catch (e) { return ''; }
  }

  /* ---------- bytes <-> text ---------- */

  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const encodeUtf8 = str => enc.encode(str);
  /* a copy that owns its own buffer — IndexedDB stores whatever it is given,
     and a view into the zip array would drag the whole zip along with it */
  const bytesToArrayBuffer = bytes => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const decodeUtf8 = buf => dec.decode(buf instanceof Uint8Array ? buf : new Uint8Array(buf));

  function bytesToBase64(bytes) {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  function base64ToBytes(b64) {
    const bin = atob(String(b64));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function gzipBytes(bytes) {
    if (typeof CompressionStream !== 'function') throw new Error('gzip unsupported');
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  async function gunzipBytes(bytes) {
    if (typeof DecompressionStream !== 'function') throw new Error('gunzip unsupported');
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  async function inflateRaw(bytes) {
    if (typeof DecompressionStream !== 'function') throw new Error('zip support missing');
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  /* ---------- IndexedDB ---------- */

  function openFs(name) {
    return new Promise((resolve, reject) => {
      let req;
      /* no explicit version: this opens whatever version the client already
         created, and only makes a v1 database when the build has never run.
         Pinning 1 here would throw VersionError on a client that bumped it. */
      try { req = indexedDB.open(name); } catch (e) { reject(e); return; }
      req.onupgradeneeded = () => {
        const db = req.result;
        try {
          if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: ['path'] });
        } catch (e) {}
      };
      req.onsuccess = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          db.close();
          reject(new Error('no filesystem store'));
          return;
        }
        resolve(db);
      };
      req.onerror = () => reject(req.error || new Error('could not open pack storage'));
      req.onblocked = () => reject(new Error('pack storage is locked — close the game first'));
    });
  }

  function getAllRows(db) {
    return new Promise((resolve, reject) => {
      const out = [];
      const t = db.transaction(STORE, 'readonly');
      const r = t.objectStore(STORE).openCursor();
      r.onsuccess = () => {
        const cur = r.result;
        if (!cur) { resolve(out); return; }
        const rec = cur.value || {};
        const path = typeof rec.path === 'string' ? rec.path : (cur.key && cur.key[0]) || '';
        out.push({ path: path, data: rec.data });
        cur.continue();
      };
      r.onerror = () => reject(r.error || new Error('read failed'));
    });
  }

  /* every path in the store, without dragging the pack bytes along: a launch
     re-checks storage, and loading a 200 MB pack just to list it is silly */
  function allPaths(db) {
    return new Promise((resolve, reject) => {
      const t = db.transaction(STORE, 'readonly');
      let req;
      try { req = t.objectStore(STORE).getAllKeys(); } catch (e) { resolve([]); return; }
      req.onsuccess = () => {
        const out = [];
        (req.result || []).forEach(k => {
          if (Array.isArray(k)) { if (typeof k[0] === 'string') out.push(k[0]); }
          else if (typeof k === 'string') out.push(k);
        });
        resolve(out);
      };
      req.onerror = () => reject(req.error || new Error('read failed'));
    });
  }

  function readRow(db, p) {
    return new Promise((resolve, reject) => {
      const t = db.transaction(STORE, 'readonly');
      const req = t.objectStore(STORE).get([p]);
      req.onsuccess = () => {
        const v = req.result;
        resolve(v ? { path: v.path, data: v.data } : null);
      };
      req.onerror = () => reject(req.error || new Error('read failed'));
    });
  }

  /* the pack folders that exist in one database, and whether each still has a
     readable pack.mcmeta or is parked under the hidden name */
  function foldersIn(paths) {
    const map = Object.create(null);
    const order = [];
    for (let i = 0; i < paths.length; i++) {
      const m = /^resourcepacks\/([^/]+)\/(.+)$/.exec(paths[i]);
      if (!m) continue;
      const folder = m[1];
      const rest = m[2];
      let info = map[folder];
      if (!info) { info = map[folder] = { folder: folder, mc: false, hidden: false, icon: false }; order.push(folder); }
      if (rest === 'pack.mcmeta') info.mc = true;
      else if (rest === HIDDEN_MC) info.hidden = true;
      else if (rest === 'pack.png') info.icon = true;
    }
    return order.map(f => map[f]);
  }

  function putRows(db, rows) {
    return new Promise((resolve, reject) => {
      const t = db.transaction(STORE, 'readwrite');
      const store = t.objectStore(STORE);
      rows.forEach(row => store.put({ path: row.path, data: row.data }));
      t.oncomplete = () => resolve(true);
      t.onerror = () => reject(t.error || new Error('write failed'));
      t.onabort = () => reject(t.error || new Error('write aborted'));
    });
  }

  /* ---------- zip ---------- */

  async function unzip(arrayBuffer) {
    const u8 = new Uint8Array(arrayBuffer);
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);

    let eocd = -1;
    const stop = Math.max(0, u8.length - 66000);
    for (let i = u8.length - 22; i >= stop; i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('that file is not a zip');

    const count = dv.getUint16(eocd + 10, true);
    let off = dv.getUint32(eocd + 16, true);
    const out = [];

    for (let n = 0; n < count; n++) {
      if (off + 46 > u8.length || dv.getUint32(off, true) !== 0x02014b50) break;
      const flags = dv.getUint16(off + 8, true);
      const method = dv.getUint16(off + 10, true);
      const csize = dv.getUint32(off + 20, true);
      const nameLen = dv.getUint16(off + 28, true);
      const extraLen = dv.getUint16(off + 30, true);
      const commentLen = dv.getUint16(off + 32, true);
      const lho = dv.getUint32(off + 42, true);
      const name = decodeUtf8(u8.subarray(off + 46, off + 46 + nameLen));
      off += 46 + nameLen + extraLen + commentLen;

      if (!name || name.charAt(name.length - 1) === '/') continue;
      if (name.indexOf('__MACOSX/') === 0) continue;
      if (/(^|\/)\.DS_Store$/.test(name)) continue;
      /* no climbing out of the pack's own folder */
      if (name.indexOf('..') !== -1 || name.charAt(0) === '/') continue;
      if (flags & 0x1) throw new Error('that pack is password protected');

      if (lho + 30 > u8.length || dv.getUint32(lho, true) !== 0x04034b50) continue;
      const start = lho + 30 + dv.getUint16(lho + 26, true) + dv.getUint16(lho + 28, true);
      const raw = u8.subarray(start, start + csize);
      let bytes;
      if (method === 0) bytes = raw.slice();
      else if (method === 8) bytes = await inflateRaw(raw);
      else throw new Error('that zip uses an unsupported compression method');
      out.push({ name: name, bytes: bytes });
    }

    if (!out.length) throw new Error('that zip is empty');
    return out;
  }

  /* ---------- what the client would do with one ---------- */

  /** Where "assets/…" starts inside the zip (the client's prefixLen). */
  function packPrefixLen(entries) {
    let prefixLen = Infinity;
    for (let i = 0; i < entries.length; i++) {
      const name = entries[i].name;
      if (name === 'pack.mcmeta' || /\/pack\.mcmeta$/.test(name)) {
        const len = name.length - 'pack.mcmeta'.length;
        if (prefixLen > len) prefixLen = len;
      }
    }
    return prefixLen === Infinity ? 0 : prefixLen;
  }

  function domainsOf(entries, prefixLen) {
    const set = [];
    for (let i = 0; i < entries.length; i++) {
      const rel = entries[i].name.slice(prefixLen);
      if (rel.indexOf('assets/') !== 0) continue;
      const slash = rel.indexOf('/', 7);
      if (slash === -1) continue;
      const domain = rel.slice(7, slash);
      if (domain && set.indexOf(domain) === -1) set.push(domain);
    }
    return set;
  }

  /** The folder name the client would pick, "-" and all. */
  function folderFor(name, taken) {
    let base = String(name || 'pack').replace(/\.zip$/i, '');
    base = base.replace(/[^A-Za-z0-9\-_ ()]/g, '_').slice(0, 60) || 'pack';
    let folder = base;
    for (let guard = 0; guard < 200; guard++) {
      let clash = false;
      for (let i = 0; i < taken.length; i++) {
        if (String(taken[i]).toLowerCase() === folder.toLowerCase()) { clash = true; break; }
      }
      if (!clash) return folder;
      folder = base + '-';
    }
    return base + '-' + Date.now().toString(36);
  }

  function parseManifest(rows) {
    for (let i = 0; i < rows.length; i++) {
      if (rows[i].path !== MANIFEST_PATH || !rows[i].data) continue;
      return entriesOf(rows[i].data);
    }
    return [];
  }

  function parseManifestRow(row) {
    return row && row.path === MANIFEST_PATH && row.data ? entriesOf(row.data) : [];
  }

  function entriesOf(data) {
    try {
      const json = JSON.parse(decodeUtf8(data));
      if (Array.isArray(json.resourcePacks)) return json.resourcePacks.filter(e => e && e.folder);
    } catch (e) {}
    return [];
  }

  /** Every pack installed anywhere, de-duplicated by folder name. */
  async function listPacks(databases) {
    const dbs = databases || await databasesWithPacks();
    const seen = {};
    const out = [];
    for (let i = 0; i < dbs.length; i++) {
      let packs = [];
      try { packs = await listPacksFrom(dbs[i]); } catch (e) { packs = []; }
      for (let j = 0; j < packs.length; j++) {
        const key = packs[j].folder.toLowerCase();
        if (seen[key]) continue;
        seen[key] = true;
        packs[j].database = dbs[i];
        out.push(packs[j]);
      }
    }
    return out;
  }

  /* ---------- the options blob (which packs are ON) ---------- */

  const RP_LINE = 'resourcePacks:';
  const INCOMPAT_LINE = 'incompatibleResourcePacks:';

  /* The two names one pack can have in a client's options: the folder name
     every 1.8.8-lineage build uses, and "file/<name>.zip", which is how the
     newer wasm builds name a pack that is a zip. Whichever one a build reads,
     the pack is on; the spelling it does not understand is dropped by the
     client itself ("Removed resource pack {} from options because it doesn't
     seem to exist anymore"), so writing both is safe. */
  function packIds(folder) {
    return [folder, 'file/' + folder + '.zip'];
  }

  function folderOfId(id) {
    return String(id).replace(/^file\//, '').replace(/\.zip$/i, '');
  }

  function patchOptions(text, folder, on) {
    const ids = Array.isArray(folder) ? folder.filter(x => typeof x === 'string') : [String(folder)];
    const lines = String(text == null ? '' : text).replace(/\r\n?/g, '\n').split('\n');

    const edit = (prefix, add) => {
      let at = -1;
      let list = [];
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].indexOf(prefix) !== 0) continue;
        at = i;
        try {
          const parsed = JSON.parse(lines[i].slice(prefix.length));
          if (Array.isArray(parsed)) list = parsed.filter(x => typeof x === 'string');
        } catch (e) {}
      }
      if (add) ids.forEach(id => { if (list.indexOf(id) === -1) list.push(id); });
      else list = list.filter(x => ids.indexOf(x) === -1);
      const line = prefix + JSON.stringify(list);
      if (at >= 0) lines[at] = line;
      else if (add || list.length) lines.push(line);
    };

    edit(RP_LINE, on);
    /* the client drops a selected pack on boot when its pack_format does not
       match the build ("Removed selected resource pack ... because it's no
       longer compatible") and then saves the trimmed list on exit — which is
       exactly how a pack could read as ON here and OFF after one launch.
       This list is the client's own "load it anyway": an entry in it keeps
       the pack selected whatever its format says. */
    edit(INCOMPAT_LINE, on);

    /* a fresh file with no options at all still needs the key so the client
       does not fall back to "no packs" on its own defaults */
    let hasRp = false;
    for (let i = 0; i < lines.length; i++) if (lines[i].indexOf(RP_LINE) === 0) hasRp = true;
    if (!hasRp) lines.push(RP_LINE + '[]');

    /* no blank line at either end — the client writes one line per setting */
    while (lines.length && lines[0] === '') lines.shift();
    while (lines.length && lines[lines.length - 1] === '') lines.pop();
    return lines.join('\n');
  }

  /* ---------- what the user asked for ----------

     Kept here, not in the client's options blob: the client rewrites that blob
     whenever it feels like it (it drops packs it cannot load and saves the
     trimmed list), so the launcher remembers the intent and re-applies it
     before every launch instead of trusting what it finds. */

  const WANT_KEY = 'potatoPacksWanted';

  function readWant() {
    try {
      const raw = localStorage.getItem(WANT_KEY);
      const json = raw ? JSON.parse(raw) : null;
      return json && typeof json === 'object' && !Array.isArray(json) ? json : {};
    } catch (e) { return {}; }
  }

  function writeWant(map) {
    try { localStorage.setItem(WANT_KEY, JSON.stringify(map)); } catch (e) {}
  }

  function wantFor(versionId) {
    const list = readWant()[versionId];
    return Array.isArray(list) ? list.filter(x => typeof x === 'string') : [];
  }

  function setWant(versionId, folder, on) {
    const map = readWant();
    const list = wantFor(versionId).filter(x => x !== folder);
    if (on) list.push(folder);
    if (list.length) map[versionId] = list; else delete map[versionId];
    writeWant(map);
    return list;
  }

  /* ---------- which build a pack belongs to ----------

     Storage is shared, so "installed" cannot answer "whose pack is this". That
     is recorded here: install() claims the pack for the builds the user ticked,
     and switching a pack on for a build claims it there too. A pack nobody has
     claimed (everything installed before this existed) is left visible
     everywhere, as before. */

  const OWNED_KEY = 'potatoPacksOwned';

  function readOwned() {
    try {
      const raw = localStorage.getItem(OWNED_KEY);
      const json = raw ? JSON.parse(raw) : null;
      return json && typeof json === 'object' && !Array.isArray(json) ? json : {};
    } catch (e) { return {}; }
  }

  function writeOwned(map) {
    try { localStorage.setItem(OWNED_KEY, JSON.stringify(map)); } catch (e) {}
  }

  function ownedBy(versionId) {
    const list = readOwned()[versionId];
    return Array.isArray(list) ? list.filter(x => typeof x === 'string') : [];
  }

  function setOwned(versionId, folder, on) {
    const map = readOwned();
    const list = ownedBy(versionId).filter(x => x !== folder);
    if (on) list.push(folder);
    if (list.length) map[versionId] = list; else delete map[versionId];
    writeOwned(map);
    return list;
  }

  /** Every build that has claimed this pack. */
  function ownerBuilds(folder) {
    const map = readOwned();
    return Object.keys(map).filter(id => Array.isArray(map[id]) && map[id].indexOf(folder) !== -1);
  }

  function forgetOwnership(folder) {
    const map = readOwned();
    let touched = false;
    Object.keys(map).forEach(id => {
      if (!Array.isArray(map[id]) || map[id].indexOf(folder) === -1) return;
      const list = map[id].filter(x => x !== folder);
      if (list.length) map[id] = list; else delete map[id];
      touched = true;
    });
    if (touched) writeOwned(map);
  }

  /* ---------- keeping a build's packs its own ----------

     Both generations of client read the same pack folder, so a pack installed
     for one build is listed by all of them — "I installed 1 pack for 1.8.8 and
     three others for other versions, and 1.8.8 had all of them". Two small,
     reversible edits hide the packs that belong to other builds:

       - the 1.8.8 / 1.12.2 / 1.21.11 line lists packs from
         resourcepacks/manifest.json, so that file is rewritten for the build
         that is about to open;
       - the 26.x wasm build has no manifest at all and scans the folder for
         pack.mcmeta, so a pack belonging to another build has that one file
         parked as "pack.mcmeta.potato" instead.

     Nothing is ever deleted, a pack claimed by no build is left untouched, and
     every launch re-runs this for itself, so a pack can never stay hidden. */

  async function hidePack(db, info) {
    if (!info.mc) return false;
    const row = await readRow(db, RP + '/' + info.folder + '/pack.mcmeta');
    if (!row || !row.data) return false;
    await putRows(db, [{ path: RP + '/' + info.folder + '/' + HIDDEN_MC, data: wrapBuffer(row.data) }]);
    await deleteRows(db, [RP + '/' + info.folder + '/pack.mcmeta']);
    return true;
  }

  async function showPack(db, info) {
    if (info.mc || !info.hidden) return false;
    const row = await readRow(db, RP + '/' + info.folder + '/' + HIDDEN_MC);
    if (!row || !row.data) return false;
    await putRows(db, [{ path: RP + '/' + info.folder + '/pack.mcmeta', data: wrapBuffer(row.data) }]);
    await deleteRows(db, [RP + '/' + info.folder + '/' + HIDDEN_MC]);
    return true;
  }

  function deleteRows(db, paths) {
    return new Promise((resolve, reject) => {
      const t = db.transaction(STORE, 'readwrite');
      const store = t.objectStore(STORE);
      paths.forEach(p => store.delete([p]));
      t.oncomplete = () => resolve(true);
      t.onerror = () => reject(t.error || new Error('delete failed'));
    });
  }

  /**
   * Make one build's storage show exactly that build's packs.
   * `visible` is the set it may see; everything else that some *other* build
   * has claimed is hidden from it.
   */
  async function syncVisibility(versionId, databases) {
    const visible = {};
    ownedBy(versionId).forEach(f => { visible[f] = true; });
    wantFor(versionId).forEach(f => { visible[f] = true; });

    const dbs = databases || await databasesWithPacks();
    const out = { version: versionId, visible: Object.keys(visible), hidden: [], shown: [], databases: [] };
    for (let i = 0; i < dbs.length; i++) {
      let db;
      try { db = await openFs(dbs[i]); } catch (e) { continue; }
      try {
        const folders = foldersIn(await allPaths(db));
        const shownEntries = [];
        for (let j = 0; j < folders.length; j++) {
          const info = folders[j];
          const mine = !!visible[info.folder];
          if (mine) {
            if (await showPack(db, info)) {
              info.mc = true; info.hidden = false;
              if (out.shown.indexOf(info.folder) === -1) out.shown.push(info.folder);
            }
            shownEntries.push(info.folder);
          } else if (ownerBuilds(info.folder).length) {
            /* another build's pack: not in this one's list */
            if (await hidePack(db, info)) {
              info.mc = false; info.hidden = true;
              if (out.hidden.indexOf(info.folder) === -1) out.hidden.push(info.folder);
            }
          } else {
            /* nobody claimed it — leave it exactly as it was */
            if (info.mc || info.hidden) shownEntries.push(info.folder);
          }
        }
        await writeManifest(db, folders, shownEntries);
        out.databases.push(dbs[i]);
      } catch (e) {
        /* a locked or foreign database is not worth failing a launch over */
      } finally {
        db.close();
      }
    }
    return out;
  }

  /* The manifest the older builds read. Only the packs in `shown` are listed,
     and an entry whose folder has no files behind it is dropped, because that
     is what makes the client throw while building its pack list. */
  async function writeManifest(db, folders, shown) {
    const present = Object.create(null);
    folders.forEach(info => {
      if (info.mc || info.hidden) present[info.folder] = info;
    });
    const old = parseManifestRow(await readRow(db, MANIFEST_PATH));
    const byFolder = Object.create(null);
    old.forEach(e => { byFolder[e.folder] = e; });

    const list = [];
    shown.forEach(folder => {
      if (!present[folder]) return;
      const entry = byFolder[folder];
      list.push(entry
        ? { folder: folder, name: entry.name || folder, timestamp: entry.timestamp || Date.now(), domains: entry.domains || ['minecraft'] }
        : { folder: folder, name: folder, timestamp: Date.now(), domains: ['minecraft'] });
    });
    await putRows(db, [{
      path: MANIFEST_PATH,
      data: encodeUtf8(JSON.stringify({ resourcePacks: list })).buffer
    }]);
    return list;
  }

  /**
   * Put every pack this build should start with back into its options blob and
   * hide the packs that belong to other builds.
   * Called from the launcher right before the game opens, so a client that
   * saved a trimmed list last time does not get to keep it.
   */
  async function ensureForLaunch(versionId) {
    const out = { version: versionId, applied: [], missing: [], hidden: [] };
    const databases = await databasesWithPacks();

    /* whatever is switched on in this build right now is its own: that is how
       packs installed before ownership existed end up with an owner */
    let onNow = [];
    try { onNow = await readEnabled(versionId); } catch (e) { onNow = []; }
    let have = [];
    try { have = (await listPacks(databases)).map(p => p.folder); } catch (e) { have = []; }
    if (have.length) {
      onNow.forEach(folder => { if (have.indexOf(folder) !== -1) setOwned(versionId, folder, true); });
    }

    const want = wantFor(versionId);
    for (let i = 0; i < want.length; i++) {
      const folder = want[i];
      if (have.length && have.indexOf(folder) === -1) { out.missing.push(folder); continue; }
      try { await setEnabled(versionId, folder, true, true); out.applied.push(folder); }
      catch (e) { out.missing.push(folder); }
    }

    try {
      const scoped = await syncVisibility(versionId, databases);
      out.hidden = scoped.hidden;
      out.shown = scoped.shown;
      out.visible = scoped.visible;
    } catch (e) { /* never block a launch over the pack list */ }

    return out;
  }

  async function readEnabled(versionId) {
    const ns = nsFor(versionId);
    if (!ns) return [];
    const raw = localStorage.getItem(ns + '.g');
    if (!raw) return [];
    const text = decodeUtf8(await gunzipBytes(base64ToBytes(raw)));
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].indexOf(RP_LINE) !== 0) continue;
      let list = [];
      try {
        const parsed = JSON.parse(lines[i].slice(RP_LINE.length));
        if (Array.isArray(parsed)) list = parsed.filter(x => typeof x === 'string');
      } catch (e) { return []; }
      /* "file/<folder>.zip" is the same pack as "<folder>" */
      const out = [];
      list.forEach(id => {
        const folder = folderOfId(id);
        if (folder && out.indexOf(folder) === -1) out.push(folder);
      });
      return out;
    }
    return [];
  }

  async function setEnabled(versionId, folder, on, keepWant) {
    const ns = nsFor(versionId);
    if (!ns) throw new Error('unknown build');
    if (!keepWant) setWant(versionId, folder, !!on);
    const key = ns + '.g';
    const raw = localStorage.getItem(key);
    let text = '';
    if (raw) {
      /* never clobber a blob we cannot read back */
      text = decodeUtf8(await gunzipBytes(base64ToBytes(raw)));
    }
    const next = patchOptions(text, packIds(folder), on);
    localStorage.setItem(key, bytesToBase64(await gzipBytes(encodeUtf8(next))));
    return next;
  }

  /* ---------- pack.mcmeta ----------

     A pack whose pack.mcmeta is missing or unparseable makes the client throw
     while it builds its pack list, and 1.8.8 answers that by dropping *every*
     selected pack ("Caught error loading resourcepacks, removing all selected
     resourcepacks"). So the copy we write always has a valid one, always with
     a pack_format — the pack's own when it declares one, 1 when it does not.

     Whichever format it ends up with, whether the build agrees with it or not
     is handled by listing the folder in incompatibleResourcePacks: that is the
     client's own "load it anyway" override, so a pack for a newer (26.x) or
     older (1.8.8) version is forced on regardless. */

  function mcmetaFor(entries, prefixLen, displayName) {
    let index = -1;
    for (let i = 0; i < entries.length; i++) {
      if (entries[i].name.slice(prefixLen) === 'pack.mcmeta') { index = i; break; }
    }

    let json = null;
    if (index >= 0) {
      try { json = JSON.parse(decodeUtf8(entries[index].bytes)); } catch (e) { json = null; }
    }
    const parsedOk = !!json && typeof json === 'object' && !Array.isArray(json);
    if (!parsedOk) json = {};

    if (!json.pack || typeof json.pack !== 'object' || Array.isArray(json.pack)) json.pack = {};
    const hadFormat = json.pack.pack_format;
    /* keep what the pack says about itself; only invent a format when there is
       none, because a missing one is the case the clients actually hate */
    const declared = typeof hadFormat === 'number' && hadFormat > 0 && hadFormat % 1 === 0;
    if (!declared) json.pack.pack_format = 1;
    if (!json.pack.description) json.pack.description = { text: displayName, color: 'white' };

    return {
      index: index,
      bytes: encodeUtf8(JSON.stringify(json, null, 2)),
      mode: index < 0 ? 'added' : (parsedOk ? 'forced' : 'repaired'),
      from: typeof hadFormat === 'number' ? hadFormat : null
    };
  }

  /* Some forks keep their settings as an options.txt *file* in the same store
     as the packs instead of in localStorage. If one is sitting there, patch
     that copy as well — it costs nothing and covers those clients. */
  async function patchOptionsFile(db, rows, folder, on) {
    let row = null;
    for (let i = 0; i < rows.length; i++) if (rows[i].path === 'options.txt' && rows[i].data) row = rows[i];
    if (!row) return false;
    let text;
    try { text = decodeUtf8(row.data); } catch (e) { return false; }
    /* not an options file at all (binary, gzipped, …) — leave it alone */
    if (!/^(?:[A-Za-z0-9_.]+:[^\n]*\n?){2,}$/.test(text)) return false;
    const next = patchOptions(text, packIds(folder), on);
    if (next === text) return false;
    await putRows(db, [{ path: 'options.txt', data: encodeUtf8(next).buffer }]);
    return true;
  }

  /* ---------- install ---------- */

  async function install(arrayBuffer, filename, versionIds) {
    const entries = await unzip(arrayBuffer);
    const prefixLen = packPrefixLen(entries);
    const displayName = String(filename || 'resource pack').replace(/\.zip$/i, '');

    const ids = (versionIds || []).slice();
    if (!ids.length) throw new Error('no build to install into');

    const mc = mcmetaFor(entries, prefixLen, displayName);
    const files = [];
    for (let i = 0; i < entries.length; i++) {
      const rel = entries[i].name.slice(prefixLen);
      if (!rel || rel === 'pack.mcmeta') continue;   // ours is written instead
      files.push({ path: rel, data: bytesToArrayBuffer(entries[i].bytes) });
    }
    const domains = domainsOf(entries, prefixLen);

    const dbs = await databasesWithPacks();
    const done = [];
    const skipped = [];
    let lastError = null;

    /* the folder name is picked once, against everything already stored in
       every database, so all of them end up with the same pack */
    const taken = [];
    for (let di = 0; di < dbs.length; di++) {
      let db = null;
      try { db = await openFs(dbs[di]); } catch (e) { continue; }
      try {
        foldersIn(await allPaths(db)).forEach(info => {
          if (taken.indexOf(info.folder) === -1) taken.push(info.folder);
        });
      } catch (e) { /* a locked database just contributes no names */ } finally {
        try { db.close(); } catch (e) {}
      }
    }
    const folder = folderFor(displayName, taken);

    /* the zip itself, for the builds that keep packs as zips */
    const zipBytes = bytesToArrayBuffer(new Uint8Array(arrayBuffer));

    for (let di = 0; di < dbs.length; di++) {
      let db;
      try { db = await openFs(dbs[di]); } catch (e) { skipped.push(dbs[di]); lastError = e; continue; }
      try {
        const rows = await getAllRows(db);

        /* only keep manifest entries whose folder still has files in it: a
           dangling entry is another way to make the client throw while it
           builds the list */
        const present = {};
        for (let i = 0; i < rows.length; i++) {
          const m = /^resourcepacks\/([^/]+)\//.exec(rows[i].path);
          if (m) present[m[1]] = true;
        }
        const manifest = parseManifest(rows).filter(e => present[e.folder]);

        const writes = [];
        for (let i = 0; i < files.length; i++) {
          writes.push({ path: RP + '/' + folder + '/' + files[i].path, data: files[i].data });
        }
        writes.push({ path: RP + '/' + folder + '/pack.mcmeta', data: bytesToArrayBuffer(mc.bytes) });
        writes.push({ path: RP + '/' + folder + '.zip', data: zipBytes });

        /* already listed → refresh the entry instead of adding a duplicate */
        const manifestNext = manifest.filter(e => e.folder !== folder);
        manifestNext.push({
          folder: folder,
          name: displayName,
          timestamp: Date.now(),
          domains: domains
        });
        writes.push({
          path: MANIFEST_PATH,
          data: encodeUtf8(JSON.stringify({ resourcePacks: manifestNext })).buffer
        });

        await putRows(db, writes);

        let optionsFile = false;
        try { optionsFile = await patchOptionsFile(db, rows, folder, true); } catch (e) {}

        done.push({ db: dbs[di], folder: folder, files: writes.length - 1, optionsFile: optionsFile });
      } catch (e) {
        lastError = e;
        skipped.push(dbs[di]);
      } finally {
        try { db.close(); } catch (e) {}
      }
    }

    if (!done.length) {
      throw new Error('could not open the game\'s pack storage'
        + (lastError && lastError.message ? ' (' + lastError.message + ')' : ''));
    }

    /* switch it on in every build the user ticked, remember the intent so the
       launcher can put it back before the next launch, and remember that the
       pack is *theirs* — that is what keeps it out of the other builds */
    const enabled = [];
    for (let i = 0; i < ids.length; i++) {
      try {
        setWant(ids[i], folder, true);
        setOwned(ids[i], folder, true);
        await setEnabled(ids[i], folder, true, true);
        enabled.push(ids[i]);
      } catch (e) { /* never fail the install over a settings write */ }
    }

    return {
      name: displayName,
      folder: folder,
      databases: done,
      skipped: skipped,
      mcmeta: mc,
      enabled: enabled,
      owners: enabled.slice()
    };
  }

  /* ---------- reading packs back (for the packs screen) ---------- */

  /* A pack is a folder under resourcepacks/ that still has its pack.mcmeta —
     not a manifest entry. The manifest is only what the older builds read, and
     the launcher rewrites it per launch, so it cannot be the inventory. */
  async function listPacksFrom(database) {
    const db = await openFs(database);
    try {
      const folders = foldersIn(await allPaths(db));
      const byFolder = Object.create(null);
      parseManifestRow(await readRow(db, MANIFEST_PATH)).forEach(e => { byFolder[e.folder] = e; });

      const out = [];
      for (let i = 0; i < folders.length; i++) {
        const info = folders[i];
        if (!info.mc && !info.hidden) continue;
        const base = RP + '/' + info.folder + '/';
        let icon = null;
        let desc = '';
        let format = null;
        if (info.icon) {
          try {
            const row = await readRow(db, base + 'pack.png');
            if (row && row.data) icon = URL.createObjectURL(new Blob([wrapBuffer(row.data)], { type: 'image/png' }));
          } catch (e) {}
        }
        try {
          const row = await readRow(db, base + (info.mc ? 'pack.mcmeta' : HIDDEN_MC));
          if (row && row.data) {
            const meta = JSON.parse(decodeUtf8(row.data)).pack || {};
            desc = meta.description ? flattenText(meta.description) : '';
            format = typeof meta.pack_format === 'number' ? meta.pack_format : null;
          }
        } catch (e) {}

        const entry = byFolder[info.folder];
        out.push({
          folder: info.folder,
          name: (entry && entry.name) || info.folder,
          domains: (entry && entry.domains) || [],
          icon: icon,
          desc: desc,
          format: format,
          hidden: !!info.hidden && !info.mc
        });
      }
      return out;
    } finally {
      db.close();
    }
  }

  function wrapBuffer(data) {
    if (data instanceof ArrayBuffer) return data;
    if (ArrayBuffer.isView(data)) return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
    if (data && data.buffer) return data.buffer;
    return new ArrayBuffer(0);
  }

  /* pack.mcmeta descriptions can be a plain string or a chat component */
  function flattenText(value) {
    if (typeof value === 'string') return value;
    if (Array.isArray(value)) return value.map(flattenText).join('');
    if (value && typeof value === 'object') {
      let out = typeof value.text === 'string' ? value.text : '';
      if (value.extra) out += flattenText(value.extra);
      return out;
    }
    return '';
  }

  async function removePack(database, folder) {
    const db = await openFs(database);
    try {
      const rows = await getAllRows(db);
      const prefix = RP + '/' + folder + '/';
      const zip = RP + '/' + folder + '.zip';
      const del = await new Promise((resolve, reject) => {
        const t = db.transaction(STORE, 'readwrite');
        const store = t.objectStore(STORE);
        rows.forEach(row => {
          if (row.path.indexOf(prefix) === 0 || row.path === zip) store.delete([row.path]);
        });
        t.oncomplete = () => resolve(true);
        t.onerror = () => reject(t.error || new Error('delete failed'));
      });
      const manifest = parseManifest(rows).filter(e => e.folder !== folder);
      await putRows(db, [{
        path: MANIFEST_PATH,
        data: encodeUtf8(JSON.stringify({ resourcePacks: manifest })).buffer
      }]);

      /* and nobody should expect it to come back on the next launch */
      const want = readWant();
      let touched = false;
      Object.keys(want).forEach(id => {
        const list = Array.isArray(want[id]) ? want[id].filter(x => x !== folder) : [];
        if (list.length) want[id] = list; else delete want[id];
        touched = true;
      });
      if (touched) writeWant(want);
      forgetOwnership(folder);
      return del;
    } finally {
      db.close();
    }
  }

  /* ---------- the install popup ---------- */

  let pending = null;        // { name, buffer, forMc }
  let picked = null;         // Set of version ids

  function openInstall(name, buffer, hintVersion, forMc) {
    pending = { name: name, buffer: buffer, forMc: forMc || '' };
    picked = new Set();

    const startId = hintVersion || currentVersionId();
    if (startId && canUsePacks(catalogById(startId))) picked.add(startId);

    /* say which Minecraft version the downloaded file was made for, so a pack
       with several files does not look like a mystery */
    $('pk-pack-name').textContent = (name || 'resource pack') + (forMc ? '  ·  ' + forMc + ' file' : '');
    buildList();
    const modal = $('pk-modal');
    modal.classList.add('is-open');
    $('pk-scrim').classList.add('is-open');
    modal.setAttribute('aria-hidden', 'false');
    /* 40-odd rows scroll: bring the ticked one into view, then focus Proceed */
    setTimeout(() => {
      const on = modal.querySelector('.pk-row.is-on') || modal.querySelector('.pk-row');
      if (on && typeof on.scrollIntoView === 'function') on.scrollIntoView({ block: 'center' });
      const p = $('pk-proceed');
      if (p && !p.disabled) p.focus();
    }, 30);
  }

  function closeInstall() {
    pending = null;
    picked = null;
    const modal = $('pk-modal');
    if (modal) { modal.classList.remove('is-open'); modal.setAttribute('aria-hidden', 'true'); }
    const scrim = $('pk-scrim');
    if (scrim) scrim.classList.remove('is-open');
  }

  function catalogById(id) {
    const list = catalog();
    for (let i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  /* ---------- which file of a Modrinth project to download ----------

     /project/<id>/version comes back newest first, so taking versions[0]
     always grabbed the newest *release of the pack* — a 1.21 file for a 1.8.8
     build. Modrinth lists the Minecraft versions each file is for in
     game_versions, so the file closest to the build being installed into is
     the one worth downloading. (The pack is still brute-forced on regardless —
     this only decides which file is downloaded.) */

  /** "1.8.8", "26.2", "Larp Client 1.12.2" → "1.8.8" / "26.2" / "1.12.2". */
  function mcVersionOf(versionId) {
    const id = String(versionId || '');
    const v = catalogById(id);
    const sources = [id, v && v.name, v && v.label];
    for (let i = 0; i < sources.length; i++) {
      if (!sources[i]) continue;
      const m = /(?:^|[^0-9])(\d{1,2}\.\d{1,2}(?:\.\d{1,2})?)(?![0-9])/.exec(String(sources[i]));
      if (m) return m[1];
    }
    return '';
  }

  /* one number per release so 1.7.10 < 1.8.8 < 1.9 < 1.12.2 < 26.2 holds */
  function versionValue(str) {
    const m = /^(\d{1,2})(?:\.(\d{1,2}))?(?:\.(\d{1,2}))?$/.exec(String(str || '').trim());
    if (!m) return null;
    return (parseInt(m[1], 10) * 1000000)
      + (parseInt(m[2] || '0', 10) * 1000)
      + parseInt(m[3] || '0', 10);
  }

  /** How far one Minecraft version is from another; null if either is odd
      (snapshots, "1.21.5-pre1", …). */
  function versionGap(target, candidate) {
    const a = versionValue(target);
    const b = versionValue(candidate);
    if (a === null || b === null) return null;
    return Math.abs(a - b);
  }

  /**
   * The project's files, best first: closest Minecraft version to `target`
   * wins, an exact match before a near one, a release before a beta, and the
   * newest of those (the API already returns newest first) last.
   */
  function rankVersions(versions, target) {
    const scored = [];
    (versions || []).forEach((v, index) => {
      let best = null;
      const list = (v && v.game_versions) || [];
      for (let i = 0; i < list.length; i++) {
        const gap = versionGap(target, list[i]);
        if (gap === null) continue;
        if (!best || gap < best.gap) best = { gap: gap, exact: String(list[i]) === String(target) };
        if (best.exact) break;
      }
      scored.push({
        version: v,
        index: index,
        gap: best ? best.gap : Number.MAX_SAFE_INTEGER,
        exact: best ? best.exact : false,
        stable: v && v.version_type !== 'beta' && v.version_type !== 'alpha'
      });
    });
    scored.sort((a, b) =>
      (a.gap - b.gap) ||
      (Number(b.exact) - Number(a.exact)) ||
      (Number(b.stable) - Number(a.stable)) ||
      (a.index - b.index));
    return scored.map(s => s.version);
  }

  /** The Minecraft version a project file actually matched, for the UI. */
  function bestGameVersion(version, target) {
    const list = (version && version.game_versions) || [];
    let best = '';
    let gap = null;
    for (let i = 0; i < list.length; i++) {
      const g = versionGap(target, list[i]);
      if (g === null) continue;
      if (gap === null || g < gap) { gap = g; best = String(list[i]); }
    }
    return best;
  }

  /** The first ranked file that is a downloadable .zip. */
  function firstZip(ranked) {
    for (let i = 0; i < (ranked || []).length; i++) {
      const v = ranked[i];
      const files = (v && v.files) || [];
      const file = files.find(f => f.primary) || files[0];
      if (!file || !file.url) continue;
      if (!/\.zip$/i.test(file.filename || file.url)) continue;
      return { version: v, file: file };
    }
    return null;
  }

  function buildList() {
    const host = $('pk-list');
    if (!host) return;
    host.innerHTML = '';

    packVersions().forEach(v => {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'pk-row';
      row.dataset.version = v.id;
      row.title = v.label || v.id;
      row.innerHTML = '<span class="pk-tick" aria-hidden="true"></span>' +
        '<span class="pk-row-name"></span><span class="pk-row-tag"></span>';
      row.querySelector('.pk-row-name').textContent = v.name || v.id;
      row.querySelector('.pk-row-tag').textContent = v.wasm ? 'wasm' : '';
      row.onclick = () => {
        if (picked.has(v.id)) picked.delete(v.id); else picked.add(v.id);
        syncList();
      };
      host.appendChild(row);
    });

    syncList();
  }

  function syncList() {
    const host = $('pk-list');
    if (!host) return;
    Array.prototype.forEach.call(host.querySelectorAll('.pk-row'), row => {
      row.classList.toggle('is-on', picked.has(row.dataset.version));
    });
    refreshSummary();
  }

  function refreshSummary() {
    const n = picked ? picked.size : 0;
    const sum = $('pk-summary');
    if (sum) {
      sum.textContent = n
        ? 'on in ' + n + (n === 1 ? ' build' : ' builds')
        : 'Pick at least one build';
    }
    const go = $('pk-proceed');
    if (go) go.disabled = n === 0;
  }

  async function proceed() {
    if (!pending || !picked || !picked.size) return;
    const ids = Array.from(picked);
    const name = pending.name;
    const buffer = pending.buffer;
    const go = $('pk-proceed');
    const label = go.textContent;
    go.disabled = true;
    go.textContent = 'Installing…';
    try {
      const res = await install(buffer, name, ids);
      res.forMc = pending.forMc || '';
      closeInstall();
      const where = res.databases.length + (res.databases.length === 1 ? ' client folder' : ' client folders');
      const on = res.enabled.length + (res.enabled.length === 1 ? ' build' : ' builds');
      const forMc = res.forMc || '';
      toast('Installed ' + res.name + (forMc ? ' (' + forMc + ' file)' : '') + ' — written to ' + where + ', on in ' + on);
      if (typeof console !== 'undefined' && console.info) {
        console.info('[packs] installed into', res.databases.map(d => d.db).join(', '),
          '| pack.mcmeta:', res.mcmeta.mode, res.mcmeta.from === null ? '' : '(was format ' + res.mcmeta.from + ')',
          '| on in:', res.enabled.join(', ') || 'nothing');
      }
      if (screenOpen) openScreen(screenVersion);
    } catch (e) {
      go.disabled = false;
      go.textContent = label;
      toast('Could not install that pack (' + (e && e.message ? e.message : e) + ').', true, 7000);
    }
  }

  /* ---------- the packs screen ----------

     One build at a time. Storage is shared, so "installed" is not the same as
     "on for this build" — every pack we have ever added sits in the same
     folder. Only the ones this build actually starts with belong on this
     screen; anything else is one click away behind the small button under the
     grid, instead of cluttering the list. */

  let screenOpen = false;
  let screenVersion = '';
  let screenPacks = [];
  let screenOn = [];
  let sessionOff = new Set();   // switched off here, kept visible so it can be undone
  let showAll = false;

  function onFor(folder) {
    return screenOn.indexOf(folder) !== -1 && !sessionOff.has(folder);
  }

  async function openScreen(versionId) {
    const id = versionId || currentVersionId();
    if (!id) { toast('Pick a version first.', true); return; }
    screenVersion = id;
    screenOpen = true;
    sessionOff = new Set();
    showAll = false;

    const screen = $('pk-screen');
    screen.classList.add('is-open');
    screen.setAttribute('aria-hidden', 'false');

    const label = versionLabel(id);
    $('pk-screen-sub').textContent = label;

    try { screenPacks = await listPacks(); } catch (e) { screenPacks = []; }
    try { screenOn = await readEnabled(id); } catch (e) { screenOn = []; }
    /* the launcher's own intent counts too: even if the client trimmed its
       options file, ensureForLaunch puts these back before the game opens */
    wantFor(id).forEach(folder => { if (screenOn.indexOf(folder) === -1) screenOn.push(folder); });

    /* a pack that is already on in this build belongs to it, even if it was
       installed before packs had owners */
    const have = screenPacks.map(p => p.folder);
    screenOn.forEach(folder => { if (have.indexOf(folder) !== -1) setOwned(id, folder, true); });

    renderScreen();
  }

  /** Packs this build owns, or has switched on here. */
  function ownedHere(folder) {
    return ownedBy(screenVersion).indexOf(folder) !== -1;
  }

  function renderScreen() {
    const id = screenVersion;
    const label = versionLabel(id);
    const grid = $('pk-grid');
    if (!grid) return;
    grid.innerHTML = '';

    /* this build's own packs: the ones installed for it, switched on here, or
       turned off here a moment ago; everything else is behind the button */
    const mine = screenPacks.filter(p =>
      ownedHere(p.folder) || onFor(p.folder) || sessionOff.has(p.folder) || !ownerBuilds(p.folder).length);
    const shown = showAll ? screenPacks : mine;
    const others = screenPacks.length - mine.length;

    if ($('pk-screen-note')) {
      $('pk-screen-note').textContent = 'These are ' + label + '\'s packs. Click one to switch it on or off — '
        + 'a pack installed for this build stays with it, and the other builds keep their own.';
    }

    const empty = $('pk-screen-empty');
    if (!screenPacks.length) {
      empty.hidden = false;
      empty.textContent = 'Nothing installed yet — grab a pack from Browse → Textures and hit Install.';
    } else if (!shown.length) {
      empty.hidden = false;
      empty.textContent = 'No packs for ' + label + ' yet — install one, or add one from another build below.';
    } else {
      empty.hidden = true;
      empty.textContent = '';
    }

    shown.forEach(pack => grid.appendChild(packTile(pack, id, onFor(pack.folder))));

    const more = $('pk-more');
    if (!more) return;
    if (!others) { more.hidden = true; more.textContent = ''; return; }
    more.hidden = false;
    more.textContent = showAll
      ? 'Only show what ' + label + ' starts with'
      : 'Show ' + others + (others === 1 ? ' pack' : ' packs') + ' installed for other builds';
    more.onclick = () => { showAll = !showAll; renderScreen(); };
  }

  function packTile(pack, versionId, isOn) {
    const tile = document.createElement('button');
    tile.type = 'button';
    tile.className = 'pk-tile' + (isOn ? ' is-on' : '');
    tile.setAttribute('aria-pressed', isOn ? 'true' : 'false');

    const art = document.createElement('div');
    art.className = 'pk-tile-art';
    if (pack.icon) {
      const img = document.createElement('img');
      img.src = pack.icon;
      img.alt = '';
      img.onerror = () => img.remove();
      art.appendChild(img);
    } else {
      const fallback = document.createElement('span');
      fallback.className = 'pk-tile-glyph';
      fallback.textContent = (pack.name || '?').trim().charAt(0).toUpperCase();
      art.appendChild(fallback);
    }
    tile.appendChild(art);

    const body = document.createElement('div');
    body.className = 'pk-tile-body';
    const name = document.createElement('span');
    name.className = 'pk-tile-name';
    name.textContent = pack.name || pack.folder;
    body.appendChild(name);
    if (pack.desc) {
      const desc = document.createElement('span');
      desc.className = 'pk-tile-desc';
      desc.textContent = pack.desc;
      body.appendChild(desc);
    }
    tile.appendChild(body);

    const flag = document.createElement('span');
    flag.className = 'pk-tile-flag';
    flag.textContent = isOn ? 'ON' : 'OFF';
    tile.appendChild(flag);

    tile.title = (isOn ? 'Switch off' : 'Switch on') + ' — ' + (pack.name || pack.folder);
    tile.onclick = () => togglePack(tile, versionId, pack);
    return tile;
  }

  async function togglePack(tile, versionId, pack) {
    const next = !tile.classList.contains('is-on');
    tile.classList.toggle('is-on', next);
    tile.setAttribute('aria-pressed', next ? 'true' : 'false');
    const flag = tile.querySelector('.pk-tile-flag');
    if (flag) flag.textContent = next ? 'ON' : 'OFF';
    try {
      await setEnabled(versionId, pack.folder, next);
      /* switching a pack on here claims it for this build, so it stays with
         this build and stops showing up in the others */
      if (next) setOwned(versionId, pack.folder, true);
      /* keep the screen honest without another round trip to storage */
      if (next) {
        sessionOff.delete(pack.folder);
        if (screenOn.indexOf(pack.folder) === -1) screenOn.push(pack.folder);
      } else {
        sessionOff.add(pack.folder);
        screenOn = screenOn.filter(f => f !== pack.folder);
      }
      toast((next ? 'Turned on for ' : 'Turned off for ') + versionLabel(versionId) + ' — ' + (pack.name || pack.folder));
      renderScreen();
    } catch (e) {
      tile.classList.toggle('is-on', !next);
      tile.setAttribute('aria-pressed', !next ? 'true' : 'false');
      if (flag) flag.textContent = !next ? 'ON' : 'OFF';
      toast('Could not save that (' + (e && e.message ? e.message : e) + ').', true);
    }
  }

  function closeScreen() {
    screenOpen = false;
    sessionOff = new Set();
    showAll = false;
    const screen = $('pk-screen');
    if (!screen) return;
    screen.classList.remove('is-open');
    screen.setAttribute('aria-hidden', 'true');
  }

  function versionLabel(id) {
    const list = catalog();
    for (let i = 0; i < list.length; i++) if (list[i].id === id) return list[i].name || list[i].id;
    return id;
  }

  /* ---------- Browse tab entry point ---------- */

  async function installFromProject(hit, btn) {
    const API = 'https://api.modrinth.com/v2';
    const label = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = 'Getting…'; }
    try {
      const buildVersion = currentVersionId();
      const target = mcVersionOf(buildVersion);
      const versions = await (await fetch(API + '/project/' + hit.project_id + '/version')).json();
      if (!versions || !versions.length) throw new Error('no files');

      /* the file for the build on screen — not simply the newest one */
      const chosen = firstZip(rankVersions(versions, target));
      if (!chosen) throw new Error('no .zip for that pack');
      const file = chosen.file;
      const forMc = bestGameVersion(chosen.version, target);

      if (btn) btn.textContent = 'Fetching…';
      const res = await fetch(file.url);
      if (!res.ok) throw new Error('download failed (' + res.status + ')');
      const buffer = await res.arrayBuffer();

      if (btn) { btn.textContent = label; btn.disabled = false; }
      if (forMc) {
        toast('Got the ' + forMc + ' file of ' + (hit.title || 'that pack')
          + (target && forMc !== target ? ' (closest to ' + target + ')' : ''));
      }
      /* the project title reads better than "natural-textures-v2.1.zip" both
         in the popup and in the client's own pack list */
      openInstall(hit.title || file.filename || 'resource pack', buffer, buildVersion, forMc);
    } catch (e) {
      if (btn) { btn.textContent = label; btn.disabled = false; }
      toast('Could not fetch that pack (' + (e && e.message ? e.message : e) + '). Try the download arrow instead.', true, 7000);
    }
  }

  /* ---------- what the launcher can see ----------

     Handy when a pack "installs" and then does nothing: EaglerPacks.selfCheck()
     in the console prints which client folders exist, what is in each manifest,
     what the build's options blob says, and what the launcher asked for. */

  async function selfCheck(versionId) {
    const id = versionId || currentVersionId();
    const out = {
      version: id, platform: platformFor(id), namespace: nsFor(id),
      wanted: wantFor(id), owned: ownedBy(id), databases: [], packs: [], enabled: []
    };
    try { out.databases = await databasesWithPacks(); } catch (e) {}
    for (let i = 0; i < out.databases.length; i++) {
      const name = out.databases[i];
      let packs = [];
      try { packs = await listPacksFrom(name); } catch (e) { packs = []; }
      out.packs.push({
        db: name,
        packs: packs.map(p => p.folder + ' [format ' + p.format + ', domains ' + (p.domains || []).join('+') + ']'
          + (p.hidden ? ' [parked for another build]' : '') + (ownerBuilds(p.folder).length ? ' [for ' + ownerBuilds(p.folder).join(', ') + ']' : ''))
      });
    }
    try { out.enabled = await readEnabled(id); } catch (e) {}
    if (typeof console !== 'undefined' && console.log) console.log('[packs] selfCheck', out);
    return out;
  }

  /* ---------- wiring ---------- */

  function boot() {
    const x = $('pk-modal-x');
    if (x) x.onclick = closeInstall;
    const cancel = $('pk-cancel');
    if (cancel) cancel.onclick = closeInstall;
    const go = $('pk-proceed');
    if (go) go.onclick = proceed;
    const scrim = $('pk-scrim');
    if (scrim) scrim.onclick = closeInstall;

    const sc = $('pk-screen-close');
    if (sc) sc.onclick = closeScreen;

    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      if ($('pk-modal') && $('pk-modal').classList.contains('is-open')) closeInstall();
      else if (screenOpen) closeScreen();
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  return {
    openInstall,
    closeInstall,
    install,
    installFromProject,
    openScreen,
    closeScreen,
    setEnabled,
    readEnabled,
    listPacks,
    removePack,
    packVersions,
    nsFor,
    databasesWithPacks,
    ensureForLaunch,
    syncVisibility,
    selfCheck,
    wantFor,
    ownedBy,
    mcVersionOf,
    setOwned,
    platformFor,
    _rankVersions: rankVersions,
    _mcVersionOf: mcVersionOf,
    _patchOptions: patchOptions,
    _unzip: unzip,
    _folderFor: folderFor,
    _defaultDatabase: DEFAULT_DB
  };
})();

try { window.EaglerPacks = EaglerPacks; } catch (e) {}
