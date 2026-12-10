/* ============================================================
   CUSTOM BUILDS — storage for imported clients
   ------------------------------------------------------------
   A build from the client builder is one standalone HTML file
   and it is big: the 26.2 + Appleskin build is 120,390,428
   bytes. It cannot live in localStorage (about 5 MB, and one
   oversized value used to throw and lose every instance at
   once), and it should not be held as a JS string either —
   reading 120 MB of text costs 240 MB once decoded.

   So the file itself is stored as a Blob in IndexedDB, and
   only its metadata is kept where the rest of the launcher
   reads versions from.

   This file is loaded twice: once as a normal <script> in the
   launcher, and once by custom-build-sw.js through
   importScripts() inside the service worker, which serves the
   stored file back at a same-origin URL:

       <site>/custom-build/<id>/

   A blob: URL would be simpler, but a document loaded from a
   blob is treated as an opaque origin by Chrome and gets no
   localStorage, which breaks a game that keeps its settings and
   worlds there. A service-worker URL keeps the real origin.
   ============================================================ */
(function (global) {
  'use strict';

  var DB_NAME    = 'potato-custom-builds';
  var DB_VERSION = 1;
  var STORE      = 'builds';

  // Files at or below this size are still safe to hold as text, which is what
  // the older upload path did (and what WISP / server injection needs).
  var TEXT_LIMIT = 1 * 1024 * 1024;

  var ROUTE_PREFIX = 'custom-build/';

  var _dbPromise = null;

  function supported() {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  }

  function openDb() {
    if (!supported()) return Promise.reject(new Error('This browser has no IndexedDB, so a build cannot be stored.'));
    if (_dbPromise) return _dbPromise;
    _dbPromise = new Promise(function (resolve, reject) {
      var req;
      try {
        req = indexedDB.open(DB_NAME, DB_VERSION);
      } catch (e) {
        reject(e);
        return;
      }
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror   = function () { reject(req.error || new Error('IndexedDB refused to open.')); };
      req.onblocked = function () { reject(new Error('IndexedDB is blocked by another tab.')); };
    });
    return _dbPromise;
  }

  function tx(mode, run) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var t = db.transaction(STORE, mode);
        var store = t.objectStore(STORE);
        var out;
        try {
          out = run(store);
        } catch (e) {
          reject(e);
          return;
        }
        t.oncomplete = function () { resolve(out && out.__boxed ? out.__result : out); };
        t.onerror    = function () { reject(t.error || new Error('IndexedDB transaction failed.')); };
        t.onabort    = function () { reject(t.error || new Error('IndexedDB transaction aborted.')); };
      });
    });
  }

  // A request's result can legitimately be undefined (no such key, a delete), so
  // the box has to say "this carried a result" — otherwise get() of a missing
  // build would resolve to the wrapper instead of null.
  function boxed(req) {
    var box = { __boxed: true, __result: undefined };
    req.onsuccess = function () { box.__result = req.result; };
    return box;
  }

  function newId() {
    return 'build-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  }

  /**
   * Store a build. `file` is a File or Blob — it is written to IndexedDB as-is,
   * never converted to text first.
   */
  function save(name, blob, id) {
    if (!blob || typeof blob.size !== 'number') {
      return Promise.reject(new Error('Nothing to store.'));
    }
    var record = {
      id:    id || newId(),
      name:  String(name || 'build').replace(/\.html?$/i, ''),
      size:  blob.size,
      addedAt: Date.now(),
      blob:  blob
    };
    return tx('readwrite', function (store) {
      return boxed(store.put(record));
    }).then(function () { return record; });
  }

  function get(id) {
    if (!id) return Promise.resolve(null);
    return tx('readonly', function (store) {
      return boxed(store.get(id));
    }).then(function (rec) { return rec || null; });
  }

  function all() {
    return tx('readonly', function (store) {
      return boxed(store.getAll());
    }).then(function (list) { return Array.isArray(list) ? list : []; });
  }

  function remove(id) {
    if (!id) return Promise.resolve(false);
    return tx('readwrite', function (store) {
      return boxed(store.delete(id));
    }).then(function () { return true; });
  }

  /**
   * How much of the browser's storage quota this origin has, and how much is
   * left. Null when the browser will not say (Safari, older Firefox) — callers
   * must treat that as "unknown", never as "plenty".
   */
  function estimate() {
    if (typeof navigator === 'undefined' || !navigator.storage || !navigator.storage.estimate) {
      return Promise.resolve(null);
    }
    return navigator.storage.estimate().then(function (e) {
      var usage = e && typeof e.usage === 'number' ? e.usage : 0;
      var quota = e && typeof e.quota === 'number' ? e.quota : 0;
      return { usage: usage, quota: quota, free: Math.max(0, quota - usage) };
    }).catch(function () { return null; });
  }

  /* ---------- routes ---------- */

  function routeFor(id) {
    return ROUTE_PREFIX + encodeURIComponent(id) + '/';
  }

  /**
   * Turn a URL path back into a build id, or null when the path is not a build.
   * `basePath` is the service worker's scope ('/' or '/potato-Launcher/').
   */
  function idFromPath(pathname, basePath) {
    if (!pathname) return null;
    var base = String(basePath || '/');
    if (base.charAt(base.length - 1) !== '/') base += '/';
    var p = pathname;
    if (p.indexOf(base) === 0) p = p.slice(base.length - 1);
    if (p.charAt(0) !== '/') p = '/' + p;
    p = p.slice(1);
    if (p.indexOf(ROUTE_PREFIX) !== 0) return null;
    var rest = p.slice(ROUTE_PREFIX.length);
    var slash = rest.indexOf('/');
    var id = slash === -1 ? rest : rest.slice(0, slash);
    var tail = slash === -1 ? '' : rest.slice(slash + 1);
    if (!id) return null;
    if (tail !== '' && tail !== 'index.html') return null;
    var out;
    try { out = decodeURIComponent(id); } catch (e) { return null; }
    return out || null;
  }

  /* ---------- metadata for the version list ---------- */

  /**
   * What the version list is allowed to keep in localStorage. The html of a
   * large instance is dropped: one oversized value throws, and the old code
   * then lost the whole list.
   */
  function metadata(item) {
    if (!item) return null;
    var out = {
      id:      item.id,
      name:    item.name,
      group:   'custom',
      addedAt: item.addedAt || Date.now()
    };
    if (typeof item.size === 'number') out.size = item.size;
    if (item.stored) out.stored = true;
    // A build made on the site can carry the banner picked in the build modal.
    // It is already downscaled to ~480px, so it is tens of KB, not megabytes.
    if (typeof item.banner === 'string' && item.banner.length < 400000) out.banner = item.banner;
    if (typeof item.html === 'string' && item.html.length * 2 <= TEXT_LIMIT) {
      out.html = item.html;
    } else if (typeof item.html === 'string') {
      out.notKept = true;
    }
    return out;
  }

  function isTextSafe(size) {
    return typeof size === 'number' && size >= 0 && size <= TEXT_LIMIT;
  }

  function formatSize(bytes) {
    if (typeof bytes !== 'number' || !isFinite(bytes) || bytes < 0) return '';
    if (bytes < 1024) return bytes + ' B';
    var units = ['KB', 'MB', 'GB'];
    var n = bytes / 1024;
    var u = 0;
    while (n >= 1024 && u < units.length - 1) { n /= 1024; u++; }
    return (n >= 10 ? Math.round(n) : Math.round(n * 10) / 10) + ' ' + units[u];
  }

  global.CustomBuilds = {
    TEXT_LIMIT: TEXT_LIMIT,
    newId: newId,
    supported: supported,
    save: save,
    get: get,
    all: all,
    remove: remove,
    routeFor: routeFor,
    idFromPath: idFromPath,
    metadata: metadata,
    isTextSafe: isTextSafe,
    formatSize: formatSize,
    estimate: estimate
  };
})(typeof self !== 'undefined' ? self : this);
