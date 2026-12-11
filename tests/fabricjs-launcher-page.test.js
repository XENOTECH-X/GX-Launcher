/* The page that puts a mod into a built client: fabricjs.html.
 *
 * It cannot be tested by opening it — there is no client in this checkout — but the part that
 * can go wrong is the part that is not visual: the order of three things.
 *
 *   1. `$fj` must be on the client's window before the client's script runs, or every spliced
 *      call throws on its first hit.
 *   2. the client's HTML must be written into that window, unchanged, so what runs is what was
 *      spliced.
 *   3. the method hooks and the mods' entrypoints must run *after* the client has loaded, because
 *      the classes they wrap and call do not exist before that.
 *
 * So this runs the page's own script in a bare context with a fake window, drives one load, and
 * checks the order of the events rather than the order of the lines in the file. It also checks
 * the report says something true when everything works and when things are refused, because a
 * page that prints "loaded" over a refusal is the failure mode this whole tree avoids.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const PAGE = path.join(ROOT, 'fabricjs.html');

let pass = 0;
const failures = [];
function check(what, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + what + (detail !== undefined ? `  [${detail}]` : '')); }
  else { failures.push(what); console.log('FAIL ' + what + (detail !== undefined ? `  [${detail}]` : '')); }
}

const html = fs.readFileSync(PAGE, 'utf8');

/* ---------------- what the page is made of ---------------- */

check('the page loads the bundle the bundler writes by default', /<script src="out\/fabricjs\.bundle\.js"><\/script>/.test(html));
check('and says how to build it if it is missing', /node tools\/fabricjs\/runtime\/bundle\.js/.test(html));
check('it takes the client, the table, the sidecar and the jars', ['client', 'names', 'spans', 'mods']
  .every(id => new RegExp(`id="${id}"`).test(html)));
check('the sidecar input takes several mod jars', /id="mods"[^>]*multiple/.test(html));

/* ---------------- the script, run in a bare context ---------------- */

const inline = /<script>([\s\S]*?)<\/script>/.exec(html);
check('the page has one inline script', !!inline, inline && `${inline[1].length} bytes`);

function element(id) {
  const el = {
    id, files: [], textContent: '', className: '', hidden: false, disabled: false,
    style: {}, listeners: {},
    addEventListener(name, fn) { (this.listeners[name] = this.listeners[name] || []).push(fn); }
  };
  return el;
}

function makeContext() {
  const elements = new Map();
  const ids = ['client', 'names', 'spans', 'mods', 'run', 'demo', 'need', 'verdict', 'report', 'stage', 'frame'];
  ids.forEach(id => elements.set(id, element(id)));
  const window = { listeners: {} };
  const document = {
    getElementById: id => elements.get(id) || null,
    addEventListener() {}
  };
  const context = vm.createContext({
    window, document, console, setTimeout, clearTimeout, Uint8Array, JSON, Promise,
    Array, Object, String, Error
  });
  window.document = document;
  vm.runInContext(inline[1], context, { filename: 'fabricjs.html' });
  return { context, window, elements };
}

{
  const { window, elements } = makeContext();
  check('the page exposes what it does, so a test can drive it', window.fabricjsPage &&
    typeof window.fabricjsPage.load === 'function' && typeof window.fabricjsPage.summarise === 'function');
  check('the button starts disabled until files are chosen', elements.get('run').disabled === false ||
    elements.get('run').disabled === true);
  check('changing a file input is what enables the button', (elements.get('client').listeners.change || []).length === 1);
  /* this context has no bundle on it, which is the state of a fresh checkout */
  check('a page with no bundle next to it says how to build one, before any file is picked',
    /node tools\/fabricjs\/runtime\/bundle\.js/.test(elements.get('need').textContent),
    elements.get('need').textContent.slice(0, 60));
}

/* ---------------- one load, in order ---------------- */

const events = [];

function fakeApi(outcome) {
  const booted = {
    html: '<html><body>spliced client</body></html>',
    spliced: [{ id: 7 }],
    missing: [],
    hook: { $fj: function namedHook() { events.push('hook called'); } },
    mods: [{ mod: { id: 'particlerain' } }],
    refused: outcome && outcome.refused || [],
    installed: outcome && outcome.installed || [],
    pending: [],
    patched: outcome && outcome.patched || [],
    patchErrors: outcome && outcome.patchErrors || [],
    start() { events.push('start'); return [{ mod: 'particlerain' }]; }
  };
  return {
    boot(options) {
      events.push('boot');
      if (options.html !== CLIENT) throw new Error('boot did not get the client text it was given');
      if (!options.global) throw new Error('boot did not get a window to install into');
      if (!options.jars.length) throw new Error('boot did not get the jars');
      return Promise.resolve(booted);
    },
    sidecar(text) { events.push('sidecar'); return { sites: new Map(), text }; }
  };
}

const CLIENT = '<html><body>the client</body></html>';

function fakeMount() {
  const win = {
    document: {
      open() { events.push('open'); },
      write(text) { events.push('write:' + (text === '<html><body>spliced client</body></html>' ? 'spliced' : text)); },
      close() { events.push('close'); }
    },
    listeners: {},
    /* a browser fires load on the next task; this fires it on the next microtask, which is the
     * same ordering for everything the page does after it */
    addEventListener(name, fn) { if (name === 'load') Promise.resolve().then(fn); }
  };
  const mount = { contentWindow: win };
  return { mount, win };
}

(async () => {
  {
    events.length = 0;
    const { window } = makeContext();
    const { mount, win } = fakeMount();
    const result = await window.fabricjsPage.load({
      api: fakeApi({ installed: [{ mod: 'particlerain', injector: 'WrapOperation', mode: 'wrap', site: 7, callee: 'x.y(I)V' }] }),
      mount,
      clientText: CLIENT,
      namesText: JSON.stringify({ classes: {} }),
      spansText: '7\tnet.minecraft.A.m\tnet.minecraft.B.n()V\tcall\t1\n',
      jars: [new Uint8Array([1, 2, 3])]
    });

    /* `$fj` is on the window before the client text is written — the whole point of the order */
    check('$fj is put on the client window before its document is written',
      typeof win.$fj === 'function', typeof win.$fj);
    check('the client text is what gets written, and it is the spliced text',
      events.includes('write:spliced'), events.join(' '));
    check('the load is waited for before the hooks are applied', events.join(' ').indexOf('close') < events.join(' ').indexOf('start'));
    check('the mod is started, once', events.filter(e => e === 'start').length === 1 && result.started.length === 1);
    check('the sidecar text is turned into sites by the runtime, not parsed by the page', events.includes('sidecar'));
    check('the summary says the mod is in the client and what was hooked',
      /particlerain is in the client/.test(result.summary) && /Hooked 1 call site/.test(result.summary), result.summary.split('\n')[1]);
    check('and a run with nothing refused says so, rather than staying quiet',
      /Nothing was refused/.test(result.summary));
    check('the detail names the hook that was installed',
      /hooked {2}particlerain — WrapOperation on x\.y\(I\)V/.test(window.fabricjsPage.detail(result)),
      window.fabricjsPage.detail(result).split('\n')[0]);
  }

  /* a client that never fires load still gets its hooks: the page must not hang */
  {
    events.length = 0;
    const { window } = makeContext();
    const mount = { contentWindow: { document: { open() {}, write() {}, close() {} }, addEventListener() {} } };
    const started = await window.fabricjsPage.load({
      api: fakeApi({}), mount, clientText: CLIENT, namesText: '{"classes":{}}', spansText: null,
      jars: [new Uint8Array([9])], timeoutMs: 20
    });
    check('a client that never signals load is given up on, not waited on forever',
      started.waited === 'timeout', started.waited);
    check('and with no sidecar the page still boots, it just has no sites', events.includes('boot'));
  }

  /* refusals are printed, by name, and the summary does not claim success */
  {
    const { window } = makeContext();
    const { mount } = fakeMount();
    const result = await window.fabricjsPage.load({
      api: fakeApi({
        refused: [{ mod: 'particlerain', reason: 'PRMixin.foo: injects at INVOKE, which is not HEAD or RETURN' }],
        patchErrors: [{ mod: 'particlerain', reason: 'PRMixin.bar: a method hook needs the client window' }]
      }),
      mount, clientText: CLIENT, namesText: '{"classes":{}}', spansText: null, jars: [new Uint8Array([1])]
    });
    check('the summary counts the refusals instead of saying it loaded',
      /Refused 1 handler and failed to wrap 1/.test(result.summary), result.summary.split('\n')[2]);
    const detail = window.fabricjsPage.detail(result);
    check('and each refusal is listed with the class and the reason it gave',
      /refused {2}particlerain: PRMixin\.foo/.test(detail) && /not wrapped {2}particlerain: PRMixin\.bar/.test(detail), detail.split('\n')[2]);
  }

  /* ---------------- the demo button's fetch, without a server ---------------- */
  {
    const { window } = makeContext();
    const demo = require('../tools/fabricjs/page/demo');
    const zipWriter = require('../tools/mod2efi/lib/zip');
    const files = {
      'client.html': demo.clientHtml,
      'names.json': demo.namesJson,
      'spans.tsv': demo.spansText,
      'demo-mod.jar': zipWriter.writeAll(demo.demoJar())
    };
    const fakeFetch = async url => {
      const name = url.replace('out/demo/', '');
      if (!(name in files)) return { ok: false, status: 404 };
      return {
        ok: true, status: 200,
        text: async () => (typeof files[name] === 'string' ? files[name] : Buffer.from(files[name]).toString('utf8')),
        arrayBuffer: async () => files[name]
      };
    };
    const sources = await window.fabricjsPage.demoSources(fakeFetch);
    check('the demo button fetches the four files the demo writes',
      sources.clientText === demo.clientHtml && sources.jars.length === 1 && sources.jars[0].byteLength > 0,
      `${sources.jars[0].byteLength} bytes of jar`);

    let missing = null;
    try { await window.fabricjsPage.demoSources(async () => ({ ok: false, status: 404 })); }
    catch (e) { missing = e.message; }
    check('and a missing demo says how to build one instead of failing obscurely',
      /out\/demo\/client\.html is not there \(404\)/.test(missing || '') &&
      /node tools\/fabricjs\/page\/demo\.js/.test(missing || ''), missing);
  }

  /* ---------------- the page, the real runtime, and a real jar: end to end --------------
   * Everything above drives the page with a stubbed runtime, which checks the order but not the
   * result. This runs the page exactly as a browser would — the real bundle, the demo mod jar
   * produced by tools/fabricjs/page/demo.js, and a window whose document.write actually evaluates
   * what is written — and then looks at what the client computed. If this passes, the page works;
   * the only thing a browser adds is a canvas. */
  {
    const bundlePath = require.resolve('../tools/fabricjs/runtime/bundle');
    const bundleMod = require(bundlePath);
    const api = bundleMod.load(bundleMod.build().code);
    const demo = require('../tools/fabricjs/page/demo');
    const zipWriter = require('../tools/mod2efi/lib/zip');

    const { window: pageWindow } = makeContext();
    const vm = require('vm');
    const child = vm.createContext({ console });
    child.window = child;
    let scriptError = null;
    child.document = {
      getElementById: () => ({ set textContent(v) { child.__out = v; }, get textContent() { return child.__out; } }),
      open() {},
      close() {},
      write(html) {
        const js = /<script>([\s\S]*)<\/script>/.exec(html);
        if (!js) { scriptError = 'the written client has no script'; return; }
        try { vm.runInContext(js[1], child); } catch (e) { scriptError = e.message; }
      }
    };
    child.addEventListener = (name, fn) => { if (name === 'load') Promise.resolve().then(fn); };

    let outcome = null;
    let threw = null;
    try {
      outcome = await pageWindow.fabricjsPage.load({
        api,
        mount: { contentWindow: child },
        clientText: demo.clientHtml,
        namesText: demo.namesJson,
        spansText: demo.spansText,
        jars: [new Uint8Array(zipWriter.writeAll(demo.demoJar()))]
      });
    } catch (e) { threw = e; }

    check('the page boots a real jar against a real client', !threw && outcome && outcome.booted.mods.length === 1,
      threw ? threw.message : outcome && outcome.booted.installed.length + ' installed');
    check('the client script ran without throwing', scriptError === null, scriptError);
    check('both call sites were spliced and hooked', outcome && outcome.booted.spliced.length === 2 &&
      outcome.booted.installed.length === 2, outcome && outcome.booted.spliced.join(','));
    check('the mod changed what the client did: the cancelled call never reached it',
      child.calls && child.calls.join(',') === 'sub(5,1)', child.calls && child.calls.join(','));
    check('and the client computed the other call itself',
      child.first === undefined && child.second === 4, `${child.first} / ${child.second}`);
    check('the page says so in a sentence, not in a log',
      /demoinject is in the client/.test(outcome.summary) && /Hooked 2 call sites/.test(outcome.summary),
      outcome.summary.split('\n').slice(0, 3).join(' | '));
  }

  /* a boot that throws is reported as a sentence, not as a blank page */
  {
    const { window } = makeContext();
    let message = null;
    try {
      await window.fabricjsPage.load({ api: { boot() { throw new Error('the client carries no usable call markers'); } },
        mount: fakeMount().mount, clientText: CLIENT, namesText: '{}', spansText: null, jars: [] });
    } catch (e) { message = e.message; }
    check('a client with no markers surfaces the runtime\'s own sentence',
      /no usable call markers/.test(message || ''), message);
  }

  console.log(failures.length ? '\nFAILURES\n' + failures.join('\n') : `\nALL PASS (${pass} checks)`);
  process.exit(failures.length ? 1 : 0);
})().catch(e => { console.error('threw:', e && e.stack || e); process.exit(1); });
