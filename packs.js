/* ============================================================
   PACKS.JS — resource packs, put where the client actually looks
   ------------------------------------------------------------
   Read out of the EaglercraftX 1.8.8 sources, not guessed:

     - A client keeps its resource packs in IndexedDB, in a
       database called
  _net_lax1dude_eaglercraft_v1_8_internal_PlatformFilesystem_<platform>_resourcePacks
       where <platform> is a constant baked into that build
       (1_8_8 for the 26.x / 1.8.8 / 1.7.10 / 1.4.7 line and the
       1.8-based clients, 1_12_2 for the 1.12.2 … 1.21.11 ports).
     - One object store, "filesystem", with keyPath ["path"] — a
       compound key, so records are looked up with ["some/path"].
       Each record is { path: "some/path", data: ArrayBuffer }.
     - Files are plain "/" separated paths. Packs live under
       "resourcepacks/<folder>/…" and are listed in
       "resourcepacks/manifest.json" as
       { folder, name, timestamp, domains: [] }.
       (EaglerFolderResourcePack.importResourcePack)

   What is NOT shared between versions is which packs are switched
   on: that list lives in the client's own options blob,
   localStorage["<namespace>.g"] = base64(gzip(options.txt)), on the
   line  resourcePacks:["pack","another"]  — the same per-build
   namespaces launcher-profile.js already knows.

   So installing = write the files + append to the manifest once per
   runtime, then tick the pack on in each version you picked.
   ============================================================ */

const EaglerPacks = (function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const toast = (msg, err, ms) => (typeof showToast === 'function' ? showToast(msg, err, ms) : console.log(msg));

  const DB_PREFIX = '_net_lax1dude_eaglercraft_v1_8_internal_PlatformFilesystem_';
  const DB_SUFFIX = '_resourcePacks';
  const STORE = 'filesystem';
  const RP = 'resourcepacks';
  const MANIFEST_PATH = RP + '/manifest.json';

  /* ---------- the two runtimes ----------

     A build's pack database is decided by the platform layer it was
     compiled against, and every build in a family shares it. The family
     is readable off the localStorage namespace each build ships with
     (the same map launcher-profile.js uses), so we classify by that
     rather than by version number — 1.14.4 is "modern", 1.4.7 is not. */
  const BUCKETS = [
    {
      id: 'x18',
      label: '1.8.8 runtime',
      platform: '1_8_8',
      namespaces: ['_eaglercraftX'],
      blurb: '26.x, 1.8.8, 1.7.10, 1.4.7 and the 1.8-based clients'
    },
    {
      id: 'x112',
      label: '1.12 runtime',
      platform: '1_12_2',
      namespaces: ['_eaglercraft_1.12', '_eaglercraft_1.0_', '_eaglercraft_1.21'],
      blurb: '1.12.2 through 1.21.11, EFI and the newer clients'
    }
  ];

  function bucketById(id) {
    for (let i = 0; i < BUCKETS.length; i++) if (BUCKETS[i].id === id) return BUCKETS[i];
    return null;
  }

  function dbName(bucket) {
    return DB_PREFIX + bucket.platform + DB_SUFFIX;
  }

  /** Primary localStorage namespace of a build, or null if unknown. */
  function nsFor(versionId) {
    try {
      if (typeof EaglerProfileBridge !== 'undefined' && EaglerProfileBridge.namespaceFor) {
        return EaglerProfileBridge.namespaceFor(versionId);
      }
    } catch (e) {}
    return null;
  }

  /** Which runtime a build writes its packs to. null = no pack folder. */
  function bucketForVersion(versionId) {
    const ns = nsFor(versionId);
    if (!ns) return null;
    for (let i = 0; i < BUCKETS.length; i++) {
      if (BUCKETS[i].namespaces.indexOf(ns) !== -1) return BUCKETS[i];
    }
    return null;
  }

  function catalog() {
    try { return typeof VERSION_CATALOG !== 'undefined' ? VERSION_CATALOG : []; } catch (e) { return []; }
  }

  /** Every catalogue build that lives on a given runtime, newest first. */
  function versionsIn(bucket) {
    return catalog().filter(v => {
      const b = bucketForVersion(v.id);
      return b && b.id === bucket.id;
    });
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
      try { req = indexedDB.open(name, 1); } catch (e) { reject(e); return; }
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
    /* switching a pack off must also drop it from the "yes, I know it's
       incompatible" list, otherwise re-adding it would need confirming twice */
    edit(INCOMPAT_LINE, false);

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

  async function setEnabled(versionId, folder, on) {
    const ns = nsFor(versionId);
    if (!ns) throw new Error('unknown build');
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

  /* ---------- install ---------- */

  async function install(arrayBuffer, filename, versionIds) {
    const entries = await unzip(arrayBuffer);
    const prefixLen = packPrefixLen(entries);
    const displayName = String(filename || 'resource pack').replace(/\.zip$/i, '');

    const ids = versionIds.slice();
    const bucketIds = [];
    ids.forEach(id => {
      const b = bucketForVersion(id);
      if (b && bucketIds.indexOf(b.id) === -1) bucketIds.push(b.id);
    });
    if (!bucketIds.length) throw new Error('no build to install into');

    const done = [];

    for (let bi = 0; bi < bucketIds.length; bi++) {
      const bucket = bucketById(bucketIds[bi]);
      const db = await openFs(dbName(bucket));
      try {
        const rows = await getAllRows(db);
        const manifest = parseManifest(rows);
        const folder = folderFor(displayName, manifest.map(e => e.folder));

        const writes = [];
        for (let i = 0; i < entries.length; i++) {
          const entry = entries[i];
          if (entry.name.length <= prefixLen) continue;
          writes.push({
            path: RP + '/' + folder + '/' + entry.name.slice(prefixLen),
            data: entry.bytes.buffer.slice(entry.bytes.byteOffset, entry.bytes.byteOffset + entry.bytes.byteLength)
          });
        }

        manifest.push({
          folder: folder,
          name: displayName,
          timestamp: Date.now(),
          domains: domainsOf(entries, prefixLen)
        });
        writes.push({
          path: MANIFEST_PATH,
          data: encodeUtf8(JSON.stringify({ resourcePacks: manifest })).buffer
        });

        await putRows(db, writes);
        done.push({ bucket: bucket.id, folder: folder, files: writes.length - 1 });

        /* switch it on for every build the user ticked on this runtime */
        for (let i = 0; i < ids.length; i++) {
          const b = bucketForVersion(ids[i]);
          if (!b || b.id !== bucket.id) continue;
          try { await setEnabled(ids[i], folder, true); } catch (e) { /* never fail the install over this */ }
        }
      } finally {
        db.close();
      }
    }

    return { name: displayName, folder: done[0] ? done[0].folder : '', buckets: done };
  }

  /* ---------- reading packs back (for the packs screen) ---------- */

  async function listPacks(bucket) {
    const db = await openFs(dbName(bucket));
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

  async function removePack(bucket, folder) {
    const db = await openFs(dbName(bucket));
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
    if (startId && bucketForVersion(startId)) picked.add(startId);

    $('pk-pack-name').textContent = name || 'resource pack';
    buildGroups();
    refreshSummary();
    const modal = $('pk-modal');
    modal.classList.add('is-open');
    $('pk-scrim').classList.add('is-open');
    modal.setAttribute('aria-hidden', 'false');
    setTimeout(() => { const p = $('pk-proceed'); if (p && !p.disabled) p.focus(); }, 30);
  }

  function closeInstall() {
    pending = null;
    picked = null;
    const modal = $('pk-modal');
    if (modal) { modal.classList.remove('is-open'); modal.setAttribute('aria-hidden', 'true'); }
    const scrim = $('pk-scrim');
    if (scrim) scrim.classList.remove('is-open');
  }

  function buildGroups() {
    const host = $('pk-groups');
    if (!host) return;
    host.innerHTML = '';

    BUCKETS.forEach(bucket => {
      const versions = versionsIn(bucket);
      if (!versions.length) return;

      const group = document.createElement('section');
      group.className = 'pk-group';
      group.dataset.bucket = bucket.id;

      const head = document.createElement('button');
      head.type = 'button';
      head.className = 'pk-group-head';
      head.innerHTML = '<span class="pk-tick" aria-hidden="true"></span>' +
        '<span class="pk-group-text"><span class="pk-group-name"></span>' +
        '<span class="pk-group-note"></span></span>' +
        '<span class="pk-group-count"></span>';
      head.querySelector('.pk-group-name').textContent = bucket.label;
      head.querySelector('.pk-group-note').textContent = bucket.blurb;
      head.querySelector('.pk-group-count').textContent = versions.length + ' builds';
      head.onclick = () => {
        const all = versions.every(v => picked.has(v.id));
        versions.forEach(v => { if (all) picked.delete(v.id); else picked.add(v.id); });
        syncGroups();
      };
      group.appendChild(head);

      const pills = document.createElement('div');
      pills.className = 'pk-pills';
      versions.forEach(v => {
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = 'pk-pill';
        pill.dataset.version = v.id;
        pill.textContent = v.name || v.id;
        pill.title = v.label || v.id;
        pill.onclick = () => {
          if (picked.has(v.id)) picked.delete(v.id); else picked.add(v.id);
          syncGroups();
        };
        pills.appendChild(pill);
      });
      group.appendChild(pills);
      host.appendChild(group);
    });

    syncGroups();
  }

  function syncGroups() {
    const host = $('pk-groups');
    if (!host) return;
    Array.prototype.forEach.call(host.querySelectorAll('.pk-group'), group => {
      const id = group.dataset.bucket;
      const bucket = bucketById(id);
      const versions = versionsIn(bucket);
      const chosen = versions.filter(v => picked.has(v.id)).length;
      group.classList.toggle('is-on', chosen > 0);
      group.classList.toggle('is-all', chosen === versions.length && versions.length > 0);
      Array.prototype.forEach.call(group.querySelectorAll('.pk-pill'), pill => {
        pill.classList.toggle('is-on', picked.has(pill.dataset.version));
      });
    });
    refreshSummary();
  }

  function refreshSummary() {
    const n = picked ? picked.size : 0;
    const sum = $('pk-summary');
    if (sum) {
      if (!n) sum.textContent = 'Pick at least one build';
      else {
        const buckets = new Set();
        picked.forEach(id => { const b = bucketForVersion(id); if (b) buckets.add(b.id); });
        sum.textContent = 'on in ' + n + (n === 1 ? ' build' : ' builds') +
          ' · stored once in ' + buckets.size + (buckets.size === 1 ? ' runtime' : ' runtimes');
      }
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
      toast('Installed ' + res.name + ' — on in ' + ids.length + ' build' + (ids.length === 1 ? '' : 's'));
      if (screenOpen) openScreen(screenVersion);
    } catch (e) {
      go.disabled = false;
      go.textContent = label;
      toast('Could not install that pack (' + (e && e.message ? e.message : e) + ').', true, 7000);
    }
  }

  /* ---------- the packs screen ---------- */

  let screenOpen = false;
  let screenVersion = '';

  async function openScreen(versionId) {
    const id = versionId || currentVersionId();
    if (!id) { toast('Pick a version first.', true); return; }
    screenVersion = id;
    screenOpen = true;

    const screen = $('pk-screen');
    screen.classList.add('is-open');
    screen.setAttribute('aria-hidden', 'false');

    const bucket = bucketForVersion(id);
    const label = versionLabel(id);
    $('pk-screen-sub').textContent = label;

    if ($('pk-screen-note')) {
      $('pk-screen-note').textContent = bucket
        ? 'Everything in this list lives in the ' + bucket.label + '’s own storage, so every build on it sees the same packs. ' +
          'Click a pack to switch it on or off for ' + label + ' — the change is written the moment you click.'
        : 'This build does not have a resource pack folder, so there is nothing to switch on here.';
    }

    const grid = $('pk-grid');
    grid.innerHTML = '';
    $('pk-screen-empty').hidden = true;

    if (!bucket) {
      $('pk-screen-empty').hidden = false;
      $('pk-screen-empty').textContent = 'This build predates resource packs — try 1.8.8 or newer.';
      return;
    }

    let packs = [];
    let on = [];
    try { packs = await listPacks(bucket); } catch (e) { packs = []; }
    try { on = await readEnabled(id); } catch (e) { on = []; }

    if (!packs.length) {
      $('pk-screen-empty').hidden = false;
      $('pk-screen-empty').textContent = 'Nothing installed yet — grab a pack from Browse → Textures and hit Install.';
      return;
    }

    packs.forEach(pack => grid.appendChild(packTile(pack, bucket, id, on.indexOf(pack.folder) !== -1)));
  }

  function packTile(pack, bucket, versionId, isOn) {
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
    tile.onclick = () => togglePack(tile, bucket, versionId, pack);
    return tile;
  }

  async function togglePack(tile, bucket, versionId, pack) {
    const next = !tile.classList.contains('is-on');
    tile.classList.toggle('is-on', next);
    tile.setAttribute('aria-pressed', next ? 'true' : 'false');
    const flag = tile.querySelector('.pk-tile-flag');
    if (flag) flag.textContent = next ? 'ON' : 'OFF';
    try {
      await setEnabled(versionId, pack.folder, next);
      toast((next ? 'Turned on ' : 'Turned off ') + (pack.name || pack.folder));
    } catch (e) {
      tile.classList.toggle('is-on', !next);
      tile.setAttribute('aria-pressed', !next ? 'true' : 'false');
      if (flag) flag.textContent = !next ? 'ON' : 'OFF';
      toast('Could not save that (' + (e && e.message ? e.message : e) + ').', true);
    }
  }

  function closeScreen() {
    screenOpen = false;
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
    bucketForVersion,
    versionsIn,
    buckets: BUCKETS,
    _patchOptions: patchOptions,
    _unzip: unzip,
    _folderFor: folderFor,
    _dbName: dbName
  };
})();

try { window.EaglerPacks = EaglerPacks; } catch (e) {}
