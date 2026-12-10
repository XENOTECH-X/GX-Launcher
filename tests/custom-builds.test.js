#!/usr/bin/env node
/* Tests for the imported-build storage: custom-builds.js, the service worker's
   route parsing, and the launcher wiring that has to exist for any of it to run.

   The 120 MB build is the reason this file exists: it cannot be a string, it
   cannot go in localStorage, and it must still survive a reload. */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
const failures = [];

function check(name, cond, detail) {
  if (cond) { pass++; }
  else { fail++; failures.push(name + (detail ? ' — ' + detail : '')); }
}

/* ---------- a small enough IndexedDB to run the real code ---------- */

function fakeIndexedDB() {
  const data = new Map();
  const openers = [];

  function request() {
    const req = { onsuccess: null, onerror: null, result: undefined };
    req.__fire = () => { if (req.onsuccess) req.onsuccess({ target: req }); };
    return req;
  }

  function makeStore() {
    return {
      put(rec) {
        const r = request();
        data.set(rec.id, rec);
        r.result = rec.id;
        process.nextTick(r.__fire);
        return r;
      },
      get(id) {
        const r = request();
        r.result = data.get(id);
        process.nextTick(r.__fire);
        return r;
      },
      getAll() {
        const r = request();
        r.result = Array.from(data.values());
        process.nextTick(r.__fire);
        return r;
      },
      delete(id) {
        const r = request();
        data.delete(id);
        r.result = undefined;
        process.nextTick(r.__fire);
        return r;
      }
    };
  }

  const db = {
    objectStoreNames: { contains: () => true },
    createObjectStore: () => makeStore(),
    transaction() {
      const t = {
        oncomplete: null, onerror: null, onabort: null,
        objectStore: () => makeStore()
      };
      // Complete after the request callbacks, the way a real transaction does.
      setTimeout(() => { if (t.oncomplete) t.oncomplete(); }, 0);
      return t;
    }
  };

  const indexedDB = {
    open() {
      const req = { onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null, result: db };
      openers.push(req);
      process.nextTick(() => {
        if (req.onupgradeneeded) req.onupgradeneeded({ target: req });
        if (req.onsuccess) req.onsuccess({ target: req });
      });
      return req;
    }
  };

  return { indexedDB, data };
}

function loadModule(withDb, withStorage) {
  const code = fs.readFileSync(path.join(ROOT, 'custom-builds.js'), 'utf8');
  const sandbox = { console, Promise, setTimeout, process };
  if (withDb) sandbox.indexedDB = fakeIndexedDB().indexedDB;
  if (withDb && withStorage) sandbox.navigator = withStorage;
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  return sandbox.CustomBuilds;
}

function blob(size) {
  // A Blob stand-in: all the module needs is a size and identity.
  return { size, type: 'text/html', __blob: true };
}

(async function main() {
  /* ---------- no IndexedDB: say so instead of pretending ---------- */
  {
    const CB = loadModule(false);
    check('unsupported browser is detected', CB.supported() === false);
    let err = null;
    try { await CB.save('x', blob(10)); } catch (e) { err = e; }
    check('save rejects without IndexedDB', !!err && /IndexedDB/.test(err.message));
    let allErr = null;
    try { await CB.all(); } catch (e) { allErr = e; }
    check('all() rejects without IndexedDB', !!allErr);
    check('get(null) is null, not a rejection', await CB.get(null) === null);
  }

  /* ---------- storage round trip ---------- */
  {
    const CB = loadModule(true);
    check('IndexedDB is detected', CB.supported() === true);

    const big = blob(120390428);
    const rec = await CB.save('eaglercraft-26.2-modded.html', big);
    check('save returns an id', typeof rec.id === 'string' && rec.id.length > 5);
    check('name loses the .html suffix', rec.name === 'eaglercraft-26.2-modded');
    check('size is recorded', rec.size === 120390428);
    check('the blob is stored, not a copy of it', rec.blob === big);

    const back = await CB.get(rec.id);
    check('the build comes back', !!back && back.blob === big);
    check('get() of an unknown id is null', await CB.get('nope') === null);

    const second = await CB.save('other.html', blob(1000));
    const list = await CB.all();
    check('both builds are listed', list.length === 2, 'got ' + list.length);
    check('ids are distinct', second.id !== rec.id);

    await CB.remove(rec.id);
    check('remove deletes the record', await CB.get(rec.id) === null);
    check('the other build survives', (await CB.all()).length === 1);
    check('removing nothing is harmless', await CB.remove(null) === false);
  }

  /* ---------- ids ---------- */
  {
    const CB = loadModule(true);
    const ids = new Set();
    for (let i = 0; i < 500; i++) ids.add(CB.newId());
    check('500 ids are all distinct', ids.size === 500, 'got ' + ids.size);
    const id = CB.newId();
    check('an id is URL-safe', /^[A-Za-z0-9_-]+$/.test(id), id);
  }

  /* ---------- service worker routes ---------- */
  {
    const CB = loadModule(false);
    const id = 'build-abc123';

    check('route for an id', CB.routeFor(id) === 'custom-build/build-abc123/');
    check('route escapes odd ids', CB.routeFor('a b/c') === 'custom-build/a%20b%2Fc/');

    check('parse at site root', CB.idFromPath('/custom-build/' + id + '/', '/') === id);
    check('parse without the trailing slash', CB.idFromPath('/custom-build/' + id, '/') === id);
    check('parse with index.html', CB.idFromPath('/custom-build/' + id + '/index.html', '/') === id);
    check('parse under a project path',
      CB.idFromPath('/potato-Launcher/custom-build/' + id + '/', '/potato-Launcher') === id);
    check('parse under a project path with slash',
      CB.idFromPath('/potato-Launcher/custom-build/' + id + '/', '/potato-Launcher/') === id);
    check('parse an escaped id',
      CB.idFromPath('/custom-build/' + encodeURIComponent('a b') + '/', '/') === 'a b');

    check('the home page is not a build', CB.idFromPath('/', '/') === null);
    check('another folder is not a build', CB.idFromPath('/game/1.8.8/index.html', '/') === null);
    check('a nested asset inside a build is not served',
      CB.idFromPath('/custom-build/' + id + '/classes.js', '/') === null);
    check('a build on the wrong base is not claimed',
      CB.idFromPath('/elsewhere/custom-build/' + id + '/', '/potato-Launcher') === null);
    check('an empty id is rejected', CB.idFromPath('/custom-build//', '/') === null);
    check('bad percent-encoding is rejected, not thrown',
      CB.idFromPath('/custom-build/%E0%A4%A/', '/') === null);
  }

  /* ---------- what may go in localStorage ---------- */
  {
    const CB = loadModule(false);
    const small = CB.metadata({ id: 'b1', name: 'small', group: 'custom', html: '<html>hi</html>' });
    check('small html is kept for the text path', typeof small.html === 'string');
    check('metadata keeps the name', small.name === 'small');
    check('metadata marks it custom', small.group === 'custom');

    const bigHtml = 'x'.repeat(5 * 1024 * 1024);
    const big = CB.metadata({ id: 'b2', name: 'big', group: 'custom', html: bigHtml });
    check('big html is dropped', big.html === undefined);
    check('big html is flagged', big.notKept === true);
    check('a dropped html still leaves a usable entry', big.id === 'b2' && big.name === 'big');

    // The real failure: localStorage throws on one oversized value, and the old
    // code then lost every instance. Prove the slim list stays small.
    const list = [];
    for (let i = 0; i < 20; i++) {
      list.push(CB.metadata({ id: 'b' + i, name: 'build ' + i, group: 'custom', size: 120390428, html: bigHtml }));
    }
    const json = JSON.stringify(list);
    check('20 dropped builds serialise small', json.length < 4096, json.length + ' bytes');
  }

  /* ---------- sizes ---------- */
  {
    const CB = loadModule(false);
    check('text limit is 1 MiB', CB.TEXT_LIMIT === 1048576);
    check('a small file may be text', CB.isTextSafe(1048576) === true);
    check('one byte over is not', CB.isTextSafe(1048577) === false);
    check('the real build is not text-safe', CB.isTextSafe(120390428) === false);
    check('junk sizes are not text-safe', CB.isTextSafe(undefined) === false);
    check('format 0', CB.formatSize(0) === '0 B');
    check('format bytes', CB.formatSize(999) === '999 B');
    check('format KB', CB.formatSize(2048) === '2 KB');
    check('format the real build size', CB.formatSize(120390428) === '115 MB', CB.formatSize(120390428));
    check('format GB', CB.formatSize(5 * 1024 * 1024 * 1024) === '5 GB');
  }

  /* ---------- how much room is left ---------- */
  {
    const blind = loadModule(true);
    check('a browser that will not say gives null', await blind.estimate() === null);

    const roomy = loadModule(true, { storage: { estimate: async () => ({ usage: 240e6, quota: 2e9 }) } });
    const room = await roomy.estimate();
    check('the numbers come through', room.usage === 240e6 && room.quota === 2e9);
    check('free space is the difference', room.free === 1760e6, room.free);
    check('free space never goes negative',
      (await loadModule(true, { storage: { estimate: async () => ({ usage: 3e9, quota: 2e9 }) } }).estimate()).free === 0);

    const broken = loadModule(true, { storage: { estimate: async () => { throw new Error('nope'); } } });
    check('a failing estimate is null, not a crash', await broken.estimate() === null);

    const empty = loadModule(true, { storage: { estimate: async () => ({}) } });
    check('an estimate with nothing in it is zeroes',
      JSON.stringify(await empty.estimate()) === JSON.stringify({ usage: 0, quota: 0, free: 0 }));
  }

  /* ---------- the wiring has to exist ---------- */
  {
    const index = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const script = fs.readFileSync(path.join(ROOT, 'script.js'), 'utf8');
    const versions = fs.readFileSync(path.join(ROOT, 'versions.js'), 'utf8');
    const sw = fs.readFileSync(path.join(ROOT, 'custom-build-sw.js'), 'utf8');

    const before = (page, a, b) => page.indexOf(a) !== -1 && page.indexOf(a) < page.indexOf(b);
    check('index.html loads the storage module before versions.js',
      before(index, 'custom-builds.js', 'versions.js'));
    check('index.html loads the storage module before script.js',
      before(index, 'custom-builds.js', 'script.js'));
    const settings = fs.readFileSync(path.join(ROOT, 'settings.js'), 'utf8');
    check('settings offers a storage readout', index.includes('id="storage-desc"') && /refreshStorageRow/.test(settings));
    check('an import asks before it writes', /CustomBuilds\.estimate\(\)/.test(versions) && /Not enough browser storage/.test(versions));
    check('a quota refusal is explained in words', /out of space/.test(versions) && /function describeStoreError/.test(versions));

    check('the import path stores big files instead of decoding them',
      /addCustomBuild\(f\)/.test(script) && /isTextSafe\(f\.size\)/.test(script));
    check('launching accepts a stored build with no html string',
      /window\._customBuildId/.test(script) && /playImportedBuild/.test(script));
    check('the service worker is registered', script.includes('navigator.serviceWorker.register'));
    check('the worker imports the same storage module', /importScripts\('custom-builds.js'\)/.test(sw));
    check('the worker answers only build routes', sw.includes('idFromPath'));
    check('the worker sends a 404 it can explain', sw.includes('404'));

    check('versions.js drops oversized html when persisting',
      /CustomBuilds\.metadata/.test(versions));
    check('removing an instance also deletes the stored file',
      /CustomBuilds\.remove\(id\)/.test(versions));
    check('the list reconciles with storage on load', /refreshCustomBuilds\(\)/.test(versions));
    check('there is a one-click test import', /function importTestBuild/.test(script) && index.includes('importTestBuild()'));
    check('the test build ships with the site',
      fs.existsSync(path.join(ROOT, 'tests/fixtures/tiny-build.html')));
    check('picking a catalog version clears a staged imported build',
      /_customBuildId = null/.test(script));
  }

  console.log('\n' + pass + ' checks passed, ' + fail + ' failed');
  if (fail) {
    console.log('\nFAILURES:');
    failures.forEach(f => console.log('  ✗ ' + f));
    process.exit(1);
  }
  console.log('CUSTOM BUILDS OK');
})();
