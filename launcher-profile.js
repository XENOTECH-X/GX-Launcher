/* ============================================================
   LAUNCHER-PROFILE.JS
   ------------------------------------------------------------
   Hands the launcher's username + skin to the game that is about
   to be launched.

   How it works (verified against the Eaglercraft sources and the
   26.x bundles in game/):
     - The client has no username/skin launch option. Its profile
       lives in localStorage under  <namespace> + ".p"
       (default namespace "_eaglercraftX", so the key is
       "_eaglercraftX.p").
     - The value is the base64 of a GZIP-compressed NBT compound:
         presetSkin  int     -1 when a custom skin is selected
         customSkin  int      0 -> index into "skins"
         presetCape  int      0
         customCape  int     -1
         username    string
         skins       list of { name string, data byte[16384], model byte }
         capes       list of { name string, data byte[1173] }
       "data" is the 64x64 RGBA skin, 16384 raw bytes; model 0=Steve,
       1=Alex (slim).
     - The game reads that key on boot, and the game pages are
       same-origin with the launcher, so writing it here before we
       open the window is enough for every launch mode that runs
       from this origin (regular, popup, blob, about:blank, WISP).

   Safety: the previous value is backed up once before the first
   overwrite, and we only overwrite when the launcher profile has
   actually changed since the last push, so skins edited inside the
   game are left alone.
   ============================================================ */

const EaglerProfileBridge = (function () {
  const NAMESPACE_FALLBACK = '_eaglercraftX';
  const BACKUP_KEY = 'eaglerProfileBackup';
  const SIG_KEY = 'eaglerProfileInjected';

  /* ---------- tiny helpers ---------- */

  function lsGet(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }

  function lsSet(key, value) {
    try { localStorage.setItem(key, value); return true; } catch (e) { return false; }
  }

  function namespace() {
    return lsGet('eaglerProfileNamespace') || NAMESPACE_FALLBACK;
  }

  function profileKey() {
    return namespace() + '.p';
  }

  function currentName() {
    let raw = '';
    try {
      if (typeof currentUsername === 'function') return String(currentUsername()).slice(0, 16) || 'Player';
      if (typeof getCookie === 'function') raw = getCookie('username') || '';
    } catch (e) {}
    if (!raw) raw = lsGet('username') || '';
    return (raw.trim() || 'Player').slice(0, 16);
  }

  function isSlim() {
    return lsGet('customSlim') === '1';
  }

  function customSkinUrl() {
    return lsGet('customSkin');
  }

  /* ---------- NBT writer (big endian, as the client expects) ---------- */

  function utf8(str) {
    return new TextEncoder().encode(str);
  }

  function Writer() {
    const chunks = [];
    let length = 0;
    function push(bytes) { chunks.push(bytes); length += bytes.length; }
    return {
      u8(v) { push(new Uint8Array([v & 0xff])); },
      u16(v) { push(new Uint8Array([(v >>> 8) & 0xff, v & 0xff])); },
      i32(v) {
        push(new Uint8Array([
          (v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff
        ]));
      },
      bytes(u8) { push(u8); },
      // tag header: type + name
      tag(type, name) {
        this.u8(type);
        const b = utf8(name);
        this.u16(b.length);
        push(b);
      },
      string(v) {
        const b = utf8(String(v));
        this.u16(b.length);
        push(b);
      },
      finish() {
        const out = new Uint8Array(length);
        let off = 0;
        for (const c of chunks) { out.set(c, off); off += c.length; }
        return out;
      }
    };
  }

  const TAG_END = 0x00, TAG_BYTE = 0x01, TAG_INT = 0x03,
        TAG_STRING = 0x08, TAG_LIST = 0x09, TAG_COMPOUND = 0x0A,
        TAG_BYTE_ARRAY = 0x07;

  /**
   * Builds the NBT profile payload.
   * @param {string} username 1-16 chars
   * @param {Uint8Array|null} rawSkin 16384 bytes RGBA, or null for the preset skin
   * @param {number} modelId 0 = Steve, 1 = Alex (slim)
   */
  function buildNbt(username, rawSkin, modelId) {
    const w = new Writer();

    // root compound, empty name
    w.u8(TAG_COMPOUND); w.u16(0);

    w.tag(TAG_INT, 'presetSkin');  w.i32(rawSkin ? -1 : 0);
    w.tag(TAG_INT, 'customSkin');  w.i32(rawSkin ? 0 : -1);
    w.tag(TAG_INT, 'presetCape');  w.i32(0);
    w.tag(TAG_INT, 'customCape');  w.i32(-1);
    w.tag(TAG_STRING, 'username'); w.string(username);

    w.tag(TAG_LIST, 'skins');
    w.u8(TAG_COMPOUND);                       // element type
    w.i32(rawSkin ? 1 : 0);                   // element count
    if (rawSkin) {
      w.tag(TAG_STRING, 'name'); w.string('Launcher Skin');
      w.tag(TAG_BYTE_ARRAY, 'data'); w.i32(rawSkin.length); w.bytes(rawSkin);
      w.tag(TAG_BYTE, 'model'); w.u8(modelId ? 1 : 0);
      w.u8(TAG_END);                          // end of skin compound
    }

    w.tag(TAG_LIST, 'capes');
    w.u8(TAG_COMPOUND);
    w.i32(0);

    w.u8(TAG_END);                            // end of root compound
    return w.finish();
  }

  /* ---------- gzip with stored (uncompressed) deflate blocks ---------- */

  const CRC_TABLE = (function () {
    const t = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[n] = c;
    }
    return t;
  })();

  function crc32(bytes) {
    let c = -1;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ -1) >>> 0;
  }

  function gzipStored(bytes) {
    const blocks = [];
    let header = [0x1f, 0x8b, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xff];
    blocks.push(new Uint8Array(header));

    let offset = 0;
    if (bytes.length === 0) {
      blocks.push(new Uint8Array([0x01, 0x00, 0x00, 0xff, 0xff]));
    }
    while (offset < bytes.length) {
      const chunk = bytes.subarray(offset, Math.min(offset + 0xffff, bytes.length));
      const last = offset + chunk.length >= bytes.length ? 1 : 0;
      const head = new Uint8Array(5);
      head[0] = last;
      head[1] = chunk.length & 0xff;
      head[2] = (chunk.length >>> 8) & 0xff;
      const nlen = (~chunk.length) & 0xffff;
      head[3] = nlen & 0xff;
      head[4] = (nlen >>> 8) & 0xff;
      blocks.push(head, chunk);
      offset += chunk.length;
    }

    const trailer = new Uint8Array(8);
    const crc = crc32(bytes);
    const size = bytes.length >>> 0;
    [crc, size].forEach((v, i) => {
      trailer[i * 4] = v & 0xff;
      trailer[i * 4 + 1] = (v >>> 8) & 0xff;
      trailer[i * 4 + 2] = (v >>> 16) & 0xff;
      trailer[i * 4 + 3] = (v >>> 24) & 0xff;
    });
    blocks.push(trailer);

    let total = 0;
    blocks.forEach(b => { total += b.length; });
    const out = new Uint8Array(total);
    let off = 0;
    blocks.forEach(b => { out.set(b, off); off += b.length; });
    return out;
  }

  /* ---------- base64 ---------- */

  function toBase64(bytes) {
    let bin = '';
    const CHUNK = 0x8000;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    }
    return btoa(bin);
  }

  /* ---------- skin PNG -> 64x64 RGBA ---------- */

  function loadImage(src) {
    return new Promise(resolve => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }

  function skinToRaw(img) {
    try {
      const cv = document.createElement('canvas');
      cv.width = 64; cv.height = 64;
      const ctx = cv.getContext('2d');
      if (!ctx) return null;
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, 64, 64);

      if (img.height === 32) {
        // legacy 64x32 layout -> 64x64 (copy the right leg/arm across)
        ctx.drawImage(img, 0, 0, 64, 32, 0, 0, 64, 32);
        ctx.drawImage(cv, 0, 16, 16, 16, 16, 48, 16, 16);
        ctx.drawImage(cv, 40, 16, 16, 16, 32, 48, 16, 16);
      } else {
        ctx.drawImage(img, 0, 0, img.width, img.height, 0, 0, 64, 64);
      }

      const data = ctx.getImageData(0, 0, 64, 64).data;
      const out = new Uint8Array(64 * 64 * 4);
      out.set(data);
      return out;
    } catch (e) {
      return null;
    }
  }

  /* ---------- public API ---------- */

  async function buildProfileBase64() {
    const name = currentName();
    const url = customSkinUrl();
    let raw = null;

    if (url) {
      const img = await loadImage(url);
      if (img) raw = skinToRaw(img);
    }

    return toBase64(gzipStored(buildNbt(name, raw, isSlim() ? 1 : 0)));
  }

  function hasCustomProfile() {
    const name = currentName();
    return !!(customSkinUrl() || (name && name !== 'Player'));
  }

  /**
   * Writes the launcher profile into the same localStorage the game
   * reads on boot. Called right before a launch.
   * @returns {Promise<'written'|'unchanged'|'empty'|'error'>}
   */
  async function syncForLaunch() {
    try {
      if (!hasCustomProfile()) return 'empty';

      const b64 = await buildProfileBase64();
      if (!b64) return 'error';

      // already pushed this exact profile -> leave whatever the game has
      if (lsGet(SIG_KEY) === b64 && lsGet(profileKey())) return 'unchanged';

      const existing = lsGet(profileKey());
      if (existing && !lsGet(BACKUP_KEY)) lsSet(BACKUP_KEY, existing);

      if (!lsSet(profileKey(), b64)) return 'error';
      lsSet(SIG_KEY, b64);
      return 'written';
    } catch (e) {
      return 'error';
    }
  }

  function restoreBackup() {
    const backup = lsGet(BACKUP_KEY);
    if (!backup) return false;
    if (!lsSet(profileKey(), backup)) return false;
    try { localStorage.removeItem(BACKUP_KEY); } catch (e) {}
    try { localStorage.removeItem(SIG_KEY); } catch (e) {}
    return true;
  }

  return {
    syncForLaunch,
    buildProfileBase64,
    hasCustomProfile,
    restoreBackup,
    profileKey,
    // internals kept for tests
    _buildNbt: buildNbt,
    _gzipStored: gzipStored,
    _toBase64: toBase64
  };
})();

/* expose on window too, so other scripts (and the console) can reach it */
try { window.EaglerProfileBridge = EaglerProfileBridge; } catch (e) {}
