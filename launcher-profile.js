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
         capes       list of { name string, data byte[1173] }  (23x17 RGB)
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
  const PREPARED_KEY = 'eaglerProfilePrepared';

  /* ---------- where each build keeps its profile ----------

     Every client picks its own localStorage namespace and stores the profile
     at "<namespace>.p". It is NOT the same everywhere and it does not follow
     the version number: 1.12.2/1.13.2/1.15.2 write "_eaglercraft_1.12",
     1.14.4 writes "_eaglercraft_1.0_", 1.21.11 writes "_eaglercraft_1.21",
     while 1.4.7/1.7.10/1.8.8 and the 26.x builds use "_eaglercraftX".

     Each entry below was read out of that build's own bundle
     (ClientConfigAdapter / EaglerProfile: the string it uses when
     eaglercraftXOpts.localStorageNamespace is not set). Builds that are not
     listed get looked up by version number, by the namespaces already in
     storage, and by the fallback above. */
  const VERSION_NAMESPACES = {
    '1.0':                '_eaglercraft_1.0.0',
    '1.0-wasm':           '_eaglercraft_1.0.0',
    '1.1':                '_eaglercraft_1.0.0',
    '1.12.2':             '_eaglercraft_1.12',
    '1.12.2-wasm':        '_eaglercraft_1.12',
    '1.13.2':             '_eaglercraft_1.12',
    '1.13.2-wasm':        '_eaglercraft_1.12',
    '1.14.4':             '_eaglercraft_1.0_',
    '1.14.4-wasm':        '_eaglercraft_1.0_',
    '1.15.2':             '_eaglercraft_1.12',
    '1.15.2-wasm':        '_eaglercraft_1.12',
    '1.2.3':              '_net_norshare_eaglercraft_1.2.3_',
    '1.2.3-wasm':         '_net_norshare_eaglercraft_1.2.3_',
    '1.21.11':            '_eaglercraft_1.21',
    '1.21.11-wasm':       '_eaglercraft_1.21',
    '1.3.2-wasm':         '_eaglercraft_1.3.2',
    '1.4.7':              '_eaglercraftX',
    '1.4.7-wasm':         '_eaglercraftX',
    '1.7.10':             '_eaglercraftX',
    '1.7.10-wasm':        '_eaglercraftX',
    '1.8.8':              '_eaglercraftX',
    '1.8.8-wasm':         '_eaglercraftX',
    '1.9.4':              '_net_norshare_eaglercraft_1.9.4_',
    '1.9.4-wasm':         '_net_norshare_eaglercraft_1.9.4_',
    '26.1.2-wasm':        '_eaglercraftX',
    '26.2-wasm':          '_eaglercraftX',
    '26.3-wasm':          '_eaglercraftX',
    'Aero Client':        '_eaglercraft_1.12',
    'Eaglerforge':        '_eaglercraftX',
    'Eclipse Client':     '_eaglercraftX',
    'Kozmo Client':       '_eaglercraft_1.12',
    'alpha-1.0.1_01':     '_eaglercraft_b1.1_02',
    'alpha-1.0.4':        '_eaglercraft_b1.1_02',
    'alpha-1.0.6_03':     '_eaglercraft_1.12',
    'alpha-1.1.2_01':     '_eaglercraft_1.12',
    'beta-1.0':           '_eaglercraft_b1.0',
    'beta-1.1':           '_eaglercraft_b1.1_02',
    'beta-1.2':           '_eaglercraft_Beta 1.2_02',
    'beta-1.3':           '_dev_colbster937_eaglercraft_b1.3-01_',
    'beta-1.3-wasm':      '_dev_colbster937_eaglercraft_b1.3-01_',
    'beta-1.4':           '_eaglercraft_b1.4',
    'beta-1.6.4':         '_eaglercraft_b1.4',
    'beta-1.8.1':         '_dev_colbster937_eaglercraft_b1.8.1_',
    'beta-1.8.1-wasm':    '_dev_colbster937_eaglercraft_b1.8.1_',
    'beta-1.9':           '_net_norshare_eaglercraft_b1.9_pre_5_',
    'beta-1.9-wasm':      '_net_norshare_eaglercraft_b1.9_pre_5_',
    'efi-1.12.2':         '_eaglercraft_1.12',
    'efi-1.8.8':          '_eaglercraftX',
    'indev-20100214':     '_ports_norshare_indev_',
    'indev-20100214-wasm': '_ports_norshare_indev_',
  };

  const KNOWN_NAMESPACES = Object.keys(VERSION_NAMESPACES).reduce(function (list, id) {
    const ns = VERSION_NAMESPACES[id];
    if (list.indexOf(ns) === -1) list.push(ns);
    return list;
  }, []);

  /* ---------- tiny helpers ---------- */

  function lsGet(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }

  function lsSet(key, value) {
    try { localStorage.setItem(key, value); return true; } catch (e) { return false; }
  }

  /** Every ".p" namespace this origin already has, e.g. after a build ran. */
  function storedNamespaces() {
    const out = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        // real namespaces start with "_" (e.g. "_eaglercraft_1.12"); this
        // keeps our own backup keys ("eaglerProfileBackup.<key>") out
        const match = /^(_[A-Za-z0-9_.\-]*eaglercraft[A-Za-z0-9_.\-]*)\.p$/.exec(localStorage.key(i) || '');
        if (match && out.indexOf(match[1]) === -1) out.push(match[1]);
      }
    } catch (e) {}
    return out;
  }

  /**
   * Namespaces to write for a given build, most likely first.
   * @param {string} versionId catalogue id, e.g. "1.21.11-wasm"
   */
  function namespacesFor(versionId) {
    const out = [];
    const add = ns => { if (ns && out.indexOf(ns) === -1) out.push(ns); };

    // explicit override, for anyone who sets one by hand
    const override = lsGet('eaglerProfileNamespace');
    if (override) { add(override); return out; }

    const id = String(versionId || '');
    const mapped = VERSION_NAMESPACES[id];
    add(mapped);

    // namespaces this origin already has (cheap, and catches a build that
    // moved its own key without us knowing)
    storedNamespaces().forEach(add);

    if (!mapped) {
      // build we have no literal for: cover the version number and every
      // namespace any known client uses
      const num = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(id);
      if (num) {
        add('_eaglercraft_' + num[1] + '.' + num[2]);
        if (num[3]) add('_eaglercraft_' + num[1] + '.' + num[2] + '.' + num[3]);
      }
      KNOWN_NAMESPACES.forEach(add);
    }

    add(NAMESPACE_FALLBACK);
    return out;
  }

  /** The literal namespace a build ships with, or null if we have no entry. */
  function namespaceFor(versionId) {
    return VERSION_NAMESPACES[String(versionId || '')] || null;
  }

  /** The ".p" keys to write for a given build. */
  function profileKeys(versionId) {
    return namespacesFor(versionId).map(ns => ns + '.p');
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
  function buildNbt(username, rawSkin, modelId, cape) {
    const w = new Writer();

    // root compound, empty name
    w.u8(TAG_COMPOUND); w.u16(0);

    w.tag(TAG_INT, 'presetSkin');  w.i32(rawSkin ? -1 : 0);
    w.tag(TAG_INT, 'customSkin');  w.i32(rawSkin ? 0 : -1);
    // presetCape -1 means "use the custom cape at customCape's index",
    // otherwise it is a DefaultCapes id and the capes list stays empty
    const customCape = !!(cape && cape.data);
    w.tag(TAG_INT, 'presetCape');  w.i32(customCape ? -1 : (cape && cape.preset ? cape.preset : 0));
    w.tag(TAG_INT, 'customCape');  w.i32(customCape ? 0 : -1);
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
    w.u8(TAG_COMPOUND);                       // element type
    w.i32(customCape ? 1 : 0);                // element count
    if (customCape) {
      w.tag(TAG_STRING, 'name'); w.string(cape.name);
      w.tag(TAG_BYTE_ARRAY, 'data'); w.i32(cape.data.length); w.bytes(cape.data);
      w.u8(TAG_END);                          // end of cape compound
    }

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
      let done = false;
      const finish = img => { if (!done) { done = true; resolve(img); } };
      const img = new Image();
      img.onload = () => finish(img);
      img.onerror = () => finish(null);
      // an image that never settles must not keep a launch waiting
      setTimeout(() => finish(null), 3000);
      try { img.src = src; } catch (e) { finish(null); }
    });
  }

  /**
   * Channel order, straight from the Eaglercraft sources:
   *
   *  - PlatformAssets.loadImageFile() decodes a PNG into canvas RGBA bytes and
   *    wraps that buffer as an int[] (TeaVMUtils.wrapIntArrayBuffer), so a
   *    pixel int is A<<24 | B<<16 | G<<8 | R.
   *  - PlatformOpenGL._wglTexSubImage2D(IntBuffer) uploads the little-endian
   *    byte view of those ints, i.e. [R, G, B, A] -> GL_RGBA. Correct.
   *  - EaglerSkinTexture(byte[]) rebuilds the int as
   *    b0<<24 | b1<<16 | b2<<8 | b3, so the stored 16384-byte array is the
   *    big-endian form of that int: [A, B, G, R].
   *
   * GuiScreenEditProfile writes exactly that (it labels the bytes R/G/B but
   * shifts them out as A/B/G/R). Anything else swaps channels - RGBA gave
   * holes everywhere, [A,R,G,B] gave correct holes but red/blue swapped.
   */
  function imageToPixels(img) {
    const cv = document.createElement('canvas');
    cv.width = 64; cv.height = 64;
    const ctx = cv.getContext('2d');
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, 64, 64);

    if (img.height === 32) {
      ctx.drawImage(img, 0, 0, img.width, img.height, 0, 0, 64, 32);
    } else {
      ctx.drawImage(img, 0, 0, img.width, img.height, 0, 0, 64, 64);
    }

    return rgbaToPixels(ctx.getImageData(0, 0, 64, 64).data);
  }

  /** canvas RGBA bytes -> the client's packed pixel ints */
  function rgbaToPixels(d) {
    const px = new Int32Array(4096);
    for (let i = 0; i < 4096; i++) {
      const j = i << 2;
      px[i] = ((d[j + 3] & 0xff) << 24) | ((d[j + 2] & 0xff) << 16) |
              ((d[j + 1] & 0xff) << 8) | (d[j] & 0xff);
    }
    return px;
  }

  /* portable copy of SkinConverter.copyRawPixels (64x64 target) */
  function copyPriv(src, dst, srcX, srcY, dstX, dstY, w, h, flip) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = src[(srcY + y) * 64 + srcX + x];
        if (i === undefined) continue;
        const dx = flip ? dstX + w - x - 1 : dstX + x;
        dst[(dstY + y) * 64 + dx] = i;
      }
    }
  }

  function copyRaw(src, dst, dx1, dy1, dx2, dy2, sx1, sy1, sx2, sy2) {
    const w = sx2 - sx1, h = sy2 - sy1;
    if (dx1 > dx2) copyPriv(src, dst, sx1, sy1, dx2, dy1, w, h, true);
    else copyPriv(src, dst, sx1, sy1, dx1, dy1, w, h, false);
  }

  /** 64x32 legacy skin -> 64x64 modern layout (SkinConverter.convert64x32to64x64) */
  function convertLegacy(src) {
    const dst = new Int32Array(4096);
    copyPriv(src, dst, 0, 0, 0, 0, 64, 32, false);
    copyRaw(src, dst, 24, 48, 20, 52, 4, 16, 8, 20);
    copyRaw(src, dst, 28, 48, 24, 52, 8, 16, 12, 20);
    copyRaw(src, dst, 20, 52, 16, 64, 8, 20, 12, 32);
    copyRaw(src, dst, 24, 52, 20, 64, 4, 20, 8, 32);
    copyRaw(src, dst, 28, 52, 24, 64, 0, 20, 4, 32);
    copyRaw(src, dst, 32, 52, 28, 64, 12, 20, 16, 32);
    copyRaw(src, dst, 40, 48, 36, 52, 44, 16, 48, 20);
    copyRaw(src, dst, 44, 48, 40, 52, 48, 16, 52, 20);
    copyRaw(src, dst, 36, 52, 32, 64, 48, 20, 52, 32);
    copyRaw(src, dst, 40, 52, 36, 64, 44, 20, 48, 32);
    copyRaw(src, dst, 44, 52, 40, 64, 40, 20, 44, 32);
    copyRaw(src, dst, 48, 52, 44, 64, 52, 20, 56, 32);
    return dst;
  }

  /** packed A<<24|B<<16|G<<8|R ints -> the 16384-byte skin array the client stores */
  function pixelsToBytes(px) {
    const out = new Uint8Array(64 * 64 * 4);
    for (let i = 0, j = 0; i < 4096; i++, j += 4) {
      const k = px[i];
      out[j]     = (k >>> 24) & 0xff;  // A
      out[j + 1] = (k >>> 16) & 0xff;  // B
      out[j + 2] = (k >>> 8) & 0xff;   // G
      out[j + 3] = k & 0xff;           // R
    }
    // the client forces this body region opaque after an upload
    for (let y = 20; y < 32; y++) {
      for (let x = 16; x < 40; x++) out[(y << 8) | (x << 2)] = 0xff;
    }
    return out;
  }

  function skinToRaw(img) {
    try {
      const px = imageToPixels(img);
      if (!px) return null;
      return pixelsToBytes(img.height === 32 ? convertLegacy(px) : px);
    } catch (e) {
      return null;
    }
  }

  /* ---------- capes ---------- */

  /**
   * A cape is not a PNG in the profile: the client keeps it as 23x17 RGB,
   * 1173 bytes, cut out of the top left of the cape image. This is a direct
   * port of SkinConverter.convertCape32x32RGBAto23x17RGB from EaglercraftX
   * (x 0..21 of rows 0..16, then column 22 from rows 11..21), so the client
   * accepts what we write. Transparent pixels become black, as there.
   */
  function capeBytesFromRgba(d, width) {
    const out = new Uint8Array(23 * 17 * 3);
    for (let y = 0; y < 17; y++) {
      for (let x = 0; x < 22; x++) {
        const s = (y * width + x) << 2, o = (y * 23 + x) * 3;
        if (d[s + 3]) { out[o] = d[s]; out[o + 1] = d[s + 1]; out[o + 2] = d[s + 2]; }
      }
    }
    for (let y = 0; y < 11; y++) {
      const s = ((y + 11) * width + 22) << 2, o = ((y + 6) * 23 + 22) * 3;
      if (d[s + 3]) { out[o] = d[s]; out[o + 1] = d[s + 1]; out[o + 2] = d[s + 2]; }
    }
    return out;
  }

  /** cape image (already loaded, CORS-clean) -> base64 of the 1173 bytes */
  function capeFromImage(img) {
    try {
      if (!img || !img.width || !img.height) return null;
      const cv = document.createElement('canvas');
      cv.width = img.width; cv.height = img.height;
      const ctx = cv.getContext('2d');
      if (!ctx) return null;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, 0, 0);
      const px = ctx.getImageData(0, 0, cv.width, cv.height).data;
      return toBase64(capeBytesFromRgba(px, cv.width));
    } catch (e) {
      return null;
    }
  }

  function capeFromBase64(b64) {
    try {
      const bin = atob(String(b64 || ''));
      if (bin.length !== 1173) return null;
      const out = new Uint8Array(1173);
      for (let i = 0; i < 1173; i++) out[i] = bin.charCodeAt(i) & 0xff;
      return out;
    } catch (e) {
      return null;
    }
  }

  /**
   * The cape the launcher will hand to the client, or null. A custom cape
   * wins; otherwise a preset id (DefaultCapes: 1 = Minecon 2011 ... 25 =
   * Cherry Blossom) needs no texture data at all, the client has the art.
   */
  function currentCape() {
    const data = capeFromBase64(lsGet('capeData'));
    if (data) return { name: String(lsGet('capeName') || 'Launcher Cape').slice(0, 48), data: data };
    const preset = parseInt(lsGet('capePreset') || '0', 10);
    if (preset > 0 && preset <= 25) return { preset: preset, name: 'Preset ' + preset };
    return null;
  }

  /* ---------- prepared profile cache ---------- */

  /**
   * Cheap fingerprint of everything a profile is built from: name, model
   * and the skin source. If it still matches, the cached base64 is valid.
   */
  function profileSignature() {
    return [currentName(), isSlim() ? 'slim' : 'steve', customSkinUrl() || '',
            lsGet('capeName') || '', lsGet('capeData') || '', lsGet('capePreset') || ''].join('|');
  }

  function readPrepared() {
    try {
      const raw = lsGet(PREPARED_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed.b64 !== 'string') return null;
      return parsed.sig === profileSignature() ? parsed.b64 : null;
    } catch (e) {
      return null;
    }
  }

  function writePrepared(b64) {
    try { lsSet(PREPARED_KEY, JSON.stringify({ sig: profileSignature(), b64: b64 })); } catch (e) {}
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

    return toBase64(gzipStored(buildNbt(name, raw, isSlim() ? 1 : 0, currentCape())));
  }

  function hasCustomProfile() {
    const name = currentName();
    return !!(customSkinUrl() || currentCape() || (name && name !== 'Player'));
  }

  /**
   * Builds the profile ahead of time and keeps it in localStorage, so the
   * launch path never has to decode the skin while the user is waiting.
   */
  async function prepare() {
    try {
      if (!hasCustomProfile()) return null;
      const cached = readPrepared();
      if (cached) return cached;
      const b64 = await buildProfileBase64();
      if (b64) writePrepared(b64);
      return b64;
    } catch (e) {
      return null;
    }
  }

  /** The prepared base64 for the current launcher profile, or null. */
  function preparedProfile() {
    return readPrepared();
  }

  /**
   * Writes the launcher profile into every place the build we are about to
   * open might read it. Called right before a launch.
   * @param {string} [versionId] catalogue id of the build being launched
   * @returns {Promise<'written'|'unchanged'|'empty'|'error'>}
   */
  async function syncForLaunch(versionId) {
    try {
      if (!hasCustomProfile()) return 'empty';

      const b64 = (await prepare()) || null;
      if (!b64) return 'error';

      let written = false;
      for (const key of profileKeys(versionId)) {
        const stored = lsGet(key);
        // already exactly ours: leave it (in-game edits stay untouched)
        if (stored === b64) continue;
        const slot = BACKUP_KEY + '.' + key;
        if (stored && !lsGet(slot)) lsSet(slot, stored);
        if (lsSet(key, b64)) written = true;
      }

      lsSet(SIG_KEY, b64);
      return written ? 'written' : 'unchanged';
    } catch (e) {
      return 'error';
    }
  }

  /** Puts one backed up namespace (or the legacy single backup) back. */
  function restoreBackup(namespace) {
    if (namespace) {
      const key = namespace + '.p';
      const backup = lsGet(BACKUP_KEY + '.' + key);
      if (!backup) return false;
      if (!lsSet(key, backup)) return false;
      try { localStorage.removeItem(BACKUP_KEY + '.' + key); } catch (e) {}
      return true;
    }
    const backup = lsGet(BACKUP_KEY);
    if (!backup) return false;
    if (!lsSet(NAMESPACE_FALLBACK + '.p', backup)) return false;
    try { localStorage.removeItem(BACKUP_KEY); } catch (e) {}
    try { localStorage.removeItem(SIG_KEY); } catch (e) {}
    return true;
  }

  return {
    syncForLaunch,
    prepare,
    preparedProfile,
    buildProfileBase64,
    hasCustomProfile,
    restoreBackup,
    profileKeys,
    namespacesFor,
    namespaceFor,
    currentCape,
    capeFromImage,
    capeFromBase64,
    // internals kept for tests
    _capeBytesFromRgba: capeBytesFromRgba,
    _buildNbt: buildNbt,
    _gzipStored: gzipStored,
    _toBase64: toBase64,
    _convertLegacy: convertLegacy,
    _pixelsToBytes: pixelsToBytes,
    _rgbaToPixels: rgbaToPixels
  };
})();

/* expose on window too, so other scripts (and the console) can reach it */
try { window.EaglerProfileBridge = EaglerProfileBridge; } catch (e) {}
