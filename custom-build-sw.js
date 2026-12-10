/* ============================================================
   CUSTOM BUILDS — service worker
   ------------------------------------------------------------
   Serves an imported build from IndexedDB at

       <site>/custom-build/<id>/

   The point is the URL: it is a normal same-origin page, so the
   game gets localStorage, IndexedDB, WASM and workers exactly
   as it would on any other launcher version. A blob: URL would
   hand it an opaque origin and no storage at all.

   Everything else the site requests is left alone — this
   handler returns early unless the path is a build of ours.
   ============================================================ */

importScripts('custom-builds.js');

var SCOPE = '/';
try { SCOPE = new URL(self.registration.scope).pathname; } catch (e) { /* older worker */ }

self.addEventListener('install', function () {
  self.skipWaiting();
});

self.addEventListener('activate', function (event) {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', function (event) {
  var url;
  try { url = new URL(event.request.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return;

  var id = self.CustomBuilds.idFromPath(url.pathname, SCOPE);
  if (!id) return;

  // Only navigation and plain GETs; never answer a POST with an HTML file.
  if (event.request.method !== 'GET' && event.request.method !== 'HEAD') return;

  event.respondWith(respondWithBuild(id, event.request));
});

function plain(status, message) {
  return new Response(message, {
    status: status,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store'
    }
  });
}

async function respondWithBuild(id, request) {
  var record;
  try {
    record = await self.CustomBuilds.get(id);
  } catch (e) {
    return plain(500, 'Could not read the imported build from this browser: ' + (e && e.message ? e.message : e));
  }

  if (!record || !record.blob) {
    return plain(404,
      'This build is not stored in this browser any more.\n\n' +
      'Builds live in IndexedDB, which browsers clear when site data is cleared, ' +
      'in private windows, and when the storage is under pressure. Import the ' +
      'build again from the launcher.\n');
  }

  // HEAD gets the headers without the body, so a 120 MB file is not read twice.
  if (request.method === 'HEAD') {
    return new Response(null, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': String(record.size || record.blob.size || 0),
        'Cache-Control': 'no-store'
      }
    });
  }

  return new Response(record.blob, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      // The stored copy is the source of truth; the HTTP cache must not hold a
      // second 120 MB copy of it.
      'Cache-Control': 'no-store'
    }
  });
}
