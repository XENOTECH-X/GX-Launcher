/* ============================================================
   PACKS.JS — resource packs, put where the client actually looks
   ------------------------------------------------------------
   Read out of the shipped bundles (unpacked game/1.8.8, game/1.21.11
   and the 26.2 wasm), not guessed:

     - Packs live in IndexedDB, in
  _net_lax1dude_eaglercraft_v1_8_internal_PlatformFilesystem_<platform>_resourcePacks
       and 1.8.8, 1.21.11 and 26.2 all use <platform> = 1_8_8 — it is the
       same folder for every build on that platform, not one per version.
     - One object store, "filesystem", keyPath ["path"] (compound, so
       records are looked up as ["some/path"]), record { path, data }.
     - Packs sit under "resourcepacks/<folder>/…" and are listed in
       "resourcepacks/manifest.json" as
       { folder, name, timestamp, domains: [] }.
       (EaglerFolderResourcePack.importResourcePack)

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

   Because the folder is shared, installing writes once per database the
   browser actually has; the picker then only decides which builds start
   with the pack switched on.
   ============================================================ */

const EaglerPacks = (function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const toast = (msg, err, ms) => (typeof showToast === 'function' ? showToast(msg, err, ms) : console.log(msg));

  const DB_PREFIX = '_net_lax1dude_eaglercraft_v1_8_internal_PlatformFilesystem_';
  const DB_SUFFIX = '_resourcePacks';
  const DEFAULT_DB = DB_PREFIX + '1_8_8' + DB_SUFFIX;
  const STORE = 'filesystem';
  const RP = 'resourcepacks';
  const MANIFEST_PATH = RP + '/manifest.json';

  /* ---------- one pack folder, not one per version ----------
     1.8.8, 1.21.11 and 26.2 all ship the same platform class, so they all
     open `..._PlatformFilesystem_1_8_8_resourcePacks` (checked by unpacking
     each bundle). Only a few forks differ — the "Modern Client" build has
     _1_12_2_ instead — so rather than guessing per build we ask the browser
     which *_resourcePacks databases exist and write into all of them. A
     build that has never run has no database yet, so a fresh browser gets
     the 1_8_8 one, which is what almost everything opens. */
  function databasesWithPacks() {
    return new Promise(resolve => {
      const fallback = () => resolve([DEFAULT_DB]);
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
            .filter(n => typeof n === 'string' && /_resourcepacks$/i.test(n))
            /* the 1_8_8 folder first — it is the one every build on this
               platform opens */
            .sort((a, b) => (b === DEFAULT_DB) - (a === DEFAULT_DB));
          resolve(names.length ? names : [DEFAULT_DB]);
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
      try {
        const json = JSON.parse(decodeUtf8(rows[i].data));
        if (Array.isArray(json.resourcePacks)) return json.resourcePacks.filter(e => e && e.folder);
      } catch (e) {}
    }
    return [];
  }

  /** Every pack installed anywhere, de-duplicated by folder name. */
  async function listPacks() {
    const dbs = await databasesWithPacks();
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

  function patchOptions(text, folder, on) {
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
      const has = list.indexOf(folder) !== -1;
      if (add && !has) list.push(folder);
      if (!add && has) list = list.filter(x => x !== folder);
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

  /**
   * Put every pack this build should start with back into its options blob.
   * Called from the launcher right before the game opens, so a client that
   * saved a trimmed list last time does not get to keep it.
   */
  async function ensureForLaunch(versionId) {
    const want = wantFor(versionId);
    const out = { version: versionId, applied: [], missing: [] };
    if (!want.length) return out;

    let have = null;
    try { have = (await listPacks()).map(p => p.folder); } catch (e) { have = null; }
    if (have && !have.length) return out;   // nothing stored yet: leave the blob alone

    for (let i = 0; i < want.length; i++) {
      const folder = want[i];
      if (have && have.indexOf(folder) === -1) { out.missing.push(folder); continue; }
      try { await setEnabled(versionId, folder, true, true); out.applied.push(folder); }
      catch (e) { out.missing.push(folder); }
    }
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
      try {
        const parsed = JSON.parse(lines[i].slice(RP_LINE.length));
        return Array.isArray(parsed) ? parsed.filter(x => typeof x === 'string') : [];
      } catch (e) { return []; }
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
    const next = patchOptions(text, folder, on);
    localStorage.setItem(key, bytesToBase64(await gzipBytes(encodeUtf8(next))));
    return next;
  }

  /* ---------- pack.mcmeta ----------

     A pack whose pack.mcmeta is missing or unparseable makes the client throw
     while it builds its pack list, and 1.8.8 answers that by dropping *every*
     selected pack ("Caught error loading resourcepacks, removing all selected
     resourcepacks"). So the copy we write always has a valid one, and its
     pack_format is forced to 1 — the format 1.8.8 keeps without consulting the
     incompatible list at all. The other direction ("pack is for a newer
     version") is covered by listing the folder in incompatibleResourcePacks,
     which is the client's own load-anyway override. */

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
    json.pack.pack_format = 1;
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
    const next = patchOptions(text, folder, on);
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
        const folder = folderFor(displayName, manifest.map(e => e.folder));

        const writes = [];
        for (let i = 0; i < files.length; i++) {
          writes.push({ path: RP + '/' + folder + '/' + files[i].path, data: files[i].data });
        }
        writes.push({ path: RP + '/' + folder + '/pack.mcmeta', data: bytesToArrayBuffer(mc.bytes) });

        manifest.push({
          folder: folder,
          name: displayName,
          timestamp: Date.now(),
          domains: domains
        });
        writes.push({
          path: MANIFEST_PATH,
          data: encodeUtf8(JSON.stringify({ resourcePacks: manifest })).buffer
        });

        await putRows(db, writes);

        let optionsFile = false;
        try { optionsFile = await patchOptionsFile(db, rows, folder, true); } catch (e) {}

        done.push({ db: dbs[di], folder: folder, files: writes.length - 1, optionsFile: optionsFile });
      } catch (e) {
        lastError = e;
        skipped.push(dbs[di]);
      } finally {
        db.close();
      }
    }

    if (!done.length) {
      throw new Error('could not open the game\'s pack storage'
        + (lastError && lastError.message ? ' (' + lastError.message + ')' : ''));
    }

    const folder = done[0].folder;

    /* switch it on in every build the user ticked, and remember the intent so
       the launcher can put it back before the next launch */
    const enabled = [];
    for (let i = 0; i < ids.length; i++) {
      try {
        setWant(ids[i], folder, true);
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
      enabled: enabled
    };
  }

  /* ---------- reading packs back (for the packs screen) ---------- */

  async function listPacksFrom(database) {
    const db = await openFs(database);
    try {
      const rows = await getAllRows(db);
      const manifest = parseManifest(rows);
      return manifest.map(entry => {
        const base = RP + '/' + entry.folder + '/';
        let icon = null;
        let desc = '';
        let format = null;
        for (let i = 0; i < rows.length; i++) {
          const row = rows[i];
          if (row.path === base + 'pack.png' && row.data) {
            try { icon = URL.createObjectURL(new Blob([wrapBuffer(row.data)], { type: 'image/png' })); } catch (e) {}
          } else if (row.path === base + 'pack.mcmeta' && row.data) {
            try {
              const meta = JSON.parse(decodeUtf8(row.data)).pack || {};
              desc = meta.description ? flattenText(meta.description) : '';
              format = typeof meta.pack_format === 'number' ? meta.pack_format : null;
            } catch (e) {}
          }
        }
        return {
          folder: entry.folder,
          name: entry.name || entry.folder,
          domains: entry.domains || [],
          icon: icon,
          desc: desc,
          format: format
        };
      });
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
      const del = await new Promise((resolve, reject) => {
        const t = db.transaction(STORE, 'readwrite');
        const store = t.objectStore(STORE);
        rows.forEach(row => { if (row.path.indexOf(prefix) === 0) store.delete([row.path]); });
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
      return del;
    } finally {
      db.close();
    }
  }

  /* ---------- the install popup ---------- */

  let pending = null;        // { name, buffer }
  let picked = null;         // Set of version ids

  function openInstall(name, buffer, hintVersion) {
    pending = { name: name, buffer: buffer };
    picked = new Set();

    const startId = hintVersion || currentVersionId();
    if (startId && canUsePacks(catalogById(startId))) picked.add(startId);

    $('pk-pack-name').textContent = name || 'resource pack';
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
      closeInstall();
      const where = res.databases.length + (res.databases.length === 1 ? ' client folder' : ' client folders');
      const on = res.enabled.length + (res.enabled.length === 1 ? ' build' : ' builds');
      toast('Installed ' + res.name + ' — written to ' + where + ', on in ' + on);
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

    renderScreen();
  }

  function renderScreen() {
    const id = screenVersion;
    const label = versionLabel(id);
    const grid = $('pk-grid');
    if (!grid) return;
    grid.innerHTML = '';

    const mine = screenPacks.filter(p => onFor(p.folder) || sessionOff.has(p.folder));
    const shown = showAll ? screenPacks : mine;
    const others = screenPacks.length - mine.length;

    if ($('pk-screen-note')) {
      $('pk-screen-note').textContent = 'This is what ' + label + ' starts with. The pack files are shared by every build, '
        + 'but which packs are switched on is per build — click a pack to change it here.';
    }

    const empty = $('pk-screen-empty');
    if (!screenPacks.length) {
      empty.hidden = false;
      empty.textContent = 'Nothing installed yet — grab a pack from Browse → Textures and hit Install.';
    } else if (!shown.length) {
      empty.hidden = false;
      empty.textContent = 'Nothing is on for ' + label + ' yet.';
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
      const versions = await (await fetch(API + '/project/' + hit.project_id + '/version')).json();
      if (!versions || !versions.length) throw new Error('no files');
      const v = versions[0];
      const file = (v.files || []).find(f => f.primary) || (v.files || [])[0];
      if (!file || !file.url) throw new Error('no files');
      if (!/\.zip$/i.test(file.filename || file.url)) throw new Error('not a .zip');

      if (btn) btn.textContent = 'Fetching…';
      const res = await fetch(file.url);
      if (!res.ok) throw new Error('download failed (' + res.status + ')');
      const buffer = await res.arrayBuffer();

      if (btn) { btn.textContent = label; btn.disabled = false; }
      /* the project title reads better than "natural-textures-v2.1.zip" both
         in the popup and in the client's own pack list */
      openInstall(hit.title || file.filename || 'resource pack', buffer, currentVersionId());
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
    const out = { version: id, namespace: nsFor(id), wanted: wantFor(id), databases: [], packs: [], enabled: [] };
    try { out.databases = await databasesWithPacks(); } catch (e) {}
    for (let i = 0; i < out.databases.length; i++) {
      const name = out.databases[i];
      let packs = [];
      try { packs = await listPacksFrom(name); } catch (e) { packs = []; }
      out.packs.push({
        db: name,
        packs: packs.map(p => p.folder + ' [format ' + p.format + ', domains ' + (p.domains || []).join('+') + ']')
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
    selfCheck,
    wantFor,
    _patchOptions: patchOptions,
    _unzip: unzip,
    _folderFor: folderFor,
    _defaultDatabase: DEFAULT_DB
  };
})();

try { window.EaglerPacks = EaglerPacks; } catch (e) {}
