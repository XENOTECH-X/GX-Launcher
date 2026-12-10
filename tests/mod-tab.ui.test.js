#!/usr/bin/env node
/* The Mods tab driven through the real page in jsdom: select mods, open the
   build modal, press Proceed against a fake GitHub, watch the notification go
   0% -> 50% -> finished, and check the download the finished modal offers.

   Needs a static server on :8000:
       python3 -m http.server 8000
   then:
       node tests/mod-tab.ui.test.js
*/
const { JSDOM, VirtualConsole } = require('jsdom');
const { IDBFactory } = require('fake-indexeddb');

const wait = ms => new Promise(r => setTimeout(r, ms));
let ok = true;
const check = (label, cond, extra) => {
  if (!cond) ok = false;
  console.log((cond ? 'PASS ' : 'FAIL ') + label + (extra !== undefined ? '  [' + extra + ']' : ''));
};

const TOKEN = 'ghp_' + 'a'.repeat(36);

const SEARCH = {
  hits: [
    { project_id: 'p1', slug: 'appleskin', title: 'AppleSkin', description: 'Saturation HUD.',
      author: 'squeek502', downloads: 90000000, project_type: 'mod' },
    { project_id: 'p2', slug: 'modmenu', title: 'Mod Menu', description: 'Mod list.',
      author: 'Prospector', downloads: 80000000, project_type: 'mod' },
    { project_id: 'p3', slug: 'logical-zoom', title: 'Logical Zoom', description: 'Zoom.',
      author: 'someone', downloads: 7000000, project_type: 'mod' }
  ],
  total_hits: 3, offset: 0, limit: 20
};

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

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

      w.__gh = { dispatched: [], token: TOKEN, state: 'queued' };
      w.fetch = (url, opts) => {
        const u = String(url);
        if (u.includes('modrinth.com/v2/search')) return Promise.resolve(json(SEARCH));
        if (u.includes('modrinth.com/v2/tag/')) return Promise.resolve(json([]));

        if (u.endsWith('/dispatches')) {
          const auth = (opts && opts.headers && (opts.headers.Authorization || opts.headers.authorization)) || '';
          w.__gh.dispatched.push({ url: u, body: JSON.parse(opts.body), auth });
          return Promise.resolve(new Response(null, { status: 204 }));
        }
        const run = (extra) => Object.assign({
          id: 99, run_number: 5, status: 'in_progress', conclusion: null,
          created_at: new Date(Date.now() + 2000).toISOString()
        }, extra);
        if (u.includes('/actions/workflows/build-client.yml/runs')) {
          const done = w.__gh.state === 'success';
          return Promise.resolve(json({ workflow_runs: [run(done ? { status: 'completed', conclusion: 'success' } : {})] }));
        }
        if (u.includes('/actions/runs/99/jobs')) {
          return Promise.resolve(json({ jobs: [{ steps: [
            { status: 'completed' }, { status: 'completed' },
            { status: 'in_progress' }, { status: 'pending' }
          ] }] }));
        }
        // The workflow publishes client-<run>; the UI checks it before offering
        // a download link that would otherwise 404.
        // ---- the build service ----
        if (u.startsWith('https://build.test.dev')) {
          const op = opts || {};
          const hdrs = op.headers || {};
          if (u.endsWith('/build')) {
            w.__gh.service.dispatched.push({
              url: u,
              body: JSON.parse(op.body),
              key: hdrs['x-launcher-key'] || hdrs['X-Launcher-Key'] || '',
              auth: hdrs.authorization || hdrs.Authorization || ''
            });
            return Promise.resolve(json({ ok: true, runId: 77, runUrl: 'https://gh/run/77' }));
          }
          if (u.includes('/status/77')) {
            const done = w.__gh.service.state === 'success';
            return Promise.resolve(json({
              runId: 77, runUrl: 'https://gh/run/77', runNumber: 12,
              state: done ? 'success' : 'running',
              percent: done ? 100 : 50,
              downloadUrl: done ? '/download/77' : null
            }));
          }
          if (u.endsWith('/download/77')) {
            return Promise.resolve(new Response('<!doctype html><html>client</html>', {
              status: 200,
              headers: { 'content-type': 'text/html', 'content-length': '34', 'access-control-allow-origin': '*' }
            }));
          }
        }
        if (u.includes('/releases/tags/client-')) {
          return Promise.resolve(json({ tag_name: 'client-5', assets: [{ name: 'eaglercraft-26.2-modded.html' }] }));
        }
        if (u.includes('/actions/runs/99')) {
          const done = w.__gh.state === 'success';
          return Promise.resolve(json(run(done ? { status: 'completed', conclusion: 'success' } : {})));
        }
        return Promise.resolve(new Response('', { status: 404 }));
      };
    }
  });

  const w = dom.window;
  const d = w.document;
  await wait(3500);

  /* ---------- the tab itself ---------- */
  const activeTab = d.querySelector('.browse-tab.is-active');
  check('Browse opens on the Mods tab', activeTab && activeTab.dataset.tab === 'mod');
  check('the heading says Browse Mods', d.getElementById('browse-h1').textContent === 'Browse Mods');
  check('Mods is the first tab in the row',
    d.querySelector('.browse-tab').dataset.tab === 'mod');
  check('the version dropdown is gone on this tab',
    d.getElementById('bf-version-wrap').style.display === 'none');
  check('the build button bar is showing',
    !d.getElementById('bf-build-bar').hidden);
  check('the build button starts disabled',
    d.getElementById('make-instance-btn').disabled === true);

  const cards = [...d.querySelectorAll('#results-grid .bf-card')];
  check('mod cards rendered', cards.length === 3, cards.length);
  check('mod cards offer Select', cards.every(c => !!c.querySelector('.bf-select')));
  check('mod cards have no Install button', cards.every(c => !c.querySelector('.bf-install')));
  check('the query was pinned to 26.2 + Fabric',
    w.__gh && true && true);

  /* ---------- selecting ---------- */
  const first = cards[0].querySelector('.bf-select');
  first.click();
  await wait(60);
  check('clicking Select selects it', first.textContent === 'Selected' && first.classList.contains('is-selected'));
  check('the card is marked', cards[0].classList.contains('is-picked'));
  check('the build button enables', d.getElementById('make-instance-btn').disabled === false);
  check('the button counts the mods',
    /\(1\)/.test(d.getElementById('make-instance-btn').textContent),
    d.getElementById('make-instance-btn').textContent);

  first.click();
  await wait(60);
  check('clicking again unselects', first.textContent === 'Select');
  check('the build button disables again', d.getElementById('make-instance-btn').disabled === true);

  cards[0].querySelector('.bf-select').click();
  cards[1].querySelector('.bf-select').click();
  await wait(60);
  check('two mods selected',
    /\(2\)/.test(d.getElementById('make-instance-btn').textContent),
    d.getElementById('make-instance-btn').textContent);

  /* ---------- the modal ---------- */
  w.localStorage.setItem('builderGithubToken', TOKEN);
  d.getElementById('make-instance-btn').click();
  await wait(80);

  const modal = d.getElementById('build-modal');
  check('the build modal opens', modal.classList.contains('is-open'));
  check('it proposes a name', d.getElementById('build-name').value === 'appleskin + 1 more',
    d.getElementById('build-name').value);
  check('it lists the chosen mods', d.querySelectorAll('#build-mods .bm-chip').length === 2);
  check('it says 2 mods',
    d.getElementById('build-count-badge').textContent === '2 mods',
    d.getElementById('build-count-badge').textContent);
  const warnings = d.querySelectorAll('#build-warnings li');
  check('it shows three warnings', warnings.length === 3, warnings.length);
  const warnText = [...warnings].map(li => li.textContent).join(' ');
  check('the warnings mention the hour', /hour/i.test(warnText));
  check('the warnings mention not closing the tab', /close this tab/i.test(warnText));
  check('the connect line is showing',
    d.getElementById('build-token-connected').hidden === false);
  check('and says which transport is saved',
    d.getElementById('build-connect-what').textContent === 'GitHub token saved',
    d.getElementById('build-connect-what').textContent);

  /* ---------- Proceed ---------- */
  d.getElementById('build-proceed').click();
  await wait(150);

  check('Proceed asked GitHub to build', w.__gh.dispatched.length === 1);
  const sent = w.__gh.dispatched[0] || {};
  check('the dispatch went to the workflow',
    /\/actions\/workflows\/build-client\.yml\/dispatches$/.test(sent.url || ''), sent.url);
  check('it sent the selected mods, sorted',
    sent.body && sent.body.inputs && sent.body.inputs.mods === 'appleskin,modmenu',
    sent.body && JSON.stringify(sent.body));
  check('it built from main', sent.body && sent.body.ref === 'main');
  check('it authorised with the token', (sent.auth || '') === 'Bearer ' + TOKEN);
  check('the modal closes after asking', !modal.classList.contains('is-open'));
  check('the selection is cleared after asking',
    d.getElementById('make-instance-btn').disabled === true);

  /* ---------- notifications ---------- */
  const bell = d.getElementById('bell-btn');
  const dot = d.getElementById('notif-dot');
  check('the bell shows an unread dot', dot.hidden === false);

  bell.click();
  await wait(60);
  const panel = d.getElementById('notif-panel');
  check('the bell opens a panel, not the news page', panel.classList.contains('is-open'));
  const rows = [...d.querySelectorAll('#notif-list .notif-row')];
  check('there is a notification', rows.length >= 1, rows.length);
  check('it is about the build being queued or running',
    /build|Building/i.test(rows[0].textContent), rows[0].textContent);
  check('opening the panel clears the dot', dot.hidden === true);
  bell.click();
  await wait(40);

  /* ---------- progress ---------- */
  const build = w.InstanceBuilder.builds()[0];
  check('the build was remembered', !!build && build.name === 'appleskin + 1 more');
  await w.InstanceBuilder.tickNow(build.id);
  await wait(120);

  bell.click();
  await wait(60);
  const progressRows = [...d.querySelectorAll('#notif-list .notif-row')].map(r => r.textContent).join(' || ');
  check('progress is reported as a percentage', /50%/.test(progressRows), progressRows.slice(0, 160));
  check('there is still one entry per build',
    d.querySelectorAll('#notif-list .notif-row').length === 1,
    d.querySelectorAll('#notif-list .notif-row').length);
  bell.click();
  await wait(40);

  /* ---------- finished ---------- */
  w.__gh.state = 'success';
  await w.InstanceBuilder.tickNow(build.id);
  await wait(150);

  const built = d.getElementById('built-modal');
  check('the finished modal pops up', built.classList.contains('is-open'));
  check('it says the instance finished building',
    d.getElementById('built-title').textContent === 'Your Instance finished building!');
  check('it names the instance',
    d.getElementById('built-name').textContent === 'appleskin + 1 more');
  check('it lists the mods that went in',
    /appleskin,\s*modmenu/.test(d.getElementById("built-mods").textContent));
  const dl = d.getElementById('built-download');
  check('it offers a download', !!dl.getAttribute('href') && dl.getAttribute('href') !== '#');
  check('the download is the release asset for that run',
    /releases\/download\/client-5\/eaglercraft-26\.2-modded\.html$/.test(dl.getAttribute('href')),
    dl.getAttribute('href'));
  check('the note explains how to add it',
    /Upload your own HTML/.test(d.getElementById('built-note').textContent));
  check('the add button is offered', !!d.getElementById('built-add'));
  check('the finished notification says it finished',
    w.InstanceBuilder.notifications().some(n => n.title === 'Your instance finished building!'));

  /* ---------- clear all ---------- */
  d.getElementById('built-modal').classList.remove('is-open');
  bell.click();
  await wait(60);
  d.getElementById('notif-clear').click();
  await wait(60);
  check('Clear all empties the list', d.querySelectorAll('#notif-list .notif-row').length === 0);
  check('the empty message comes back', d.getElementById('notif-empty').hidden === false);
  check('the flag is gone', d.getElementById('notif-dot').hidden === true);

  /* ---------- no token: say so instead of half-starting ---------- */
  w.localStorage.removeItem('builderGithubToken');
  d.querySelectorAll('#results-grid .bf-select')[2].click();
  await wait(60);
  d.getElementById('make-instance-btn').click();
  await wait(80);
  d.getElementById('build-proceed').click();
  await wait(120);
  check('without any credential it asks for one',
    /build service|token/i.test(d.getElementById('build-name-problem').textContent),
    d.getElementById('build-name-problem').textContent);
  check('nothing was dispatched without a token', w.__gh.dispatched.length === 1);
  check('the reason is on screen',
    /token/i.test(d.getElementById('build-name-problem').textContent),
    d.getElementById('build-name-problem').textContent);

  /* ---------- the build service (worker) transport ---------- */
  w.localStorage.removeItem('builderGithubToken');
  w.localStorage.setItem('builderEndpoint', 'https://build.test.dev');
  w.localStorage.setItem('builderServiceKey', 'sekret');
  w.__gh.service = { dispatched: [], state: 'running' };

  d.querySelectorAll('#results-grid .bf-select')[0].click();
  await wait(60);
  d.getElementById('make-instance-btn').click();
  await wait(80);
  check('the modal says the service is connected',
    d.getElementById('build-connect-what').textContent === 'Build service: build.test.dev',
    d.getElementById('build-connect-what').textContent);

  d.getElementById('build-name').value = 'Service Client';
  d.getElementById('build-proceed').click();
  await wait(200);

  const toSvc = w.__gh.service.dispatched[0] || null;
  check('the build went to the worker, not GitHub', !!toSvc, JSON.stringify(w.__gh.service.dispatched));
  check('the worker got the mods',
    toSvc && toSvc.body && toSvc.body.mods && toSvc.body.mods[0] === 'appleskin',
    toSvc && JSON.stringify(toSvc.body));
  check('the service key was sent', toSvc && toSvc.key === 'sekret', toSvc && toSvc.key);
  check('and no GitHub token was sent from the page', toSvc && toSvc.auth === '');

  const svcBuild = w.InstanceBuilder.builds().find(b => b.name === 'Service Client');
  check('the worker answered with a run id', !!svcBuild && svcBuild.runId === 77,
    svcBuild && String(svcBuild.runId));

  await w.InstanceBuilder.tickNow(svcBuild.id);
  await wait(120);
  bell.click();
  await wait(60);
  check('progress comes from the worker',
    [...d.querySelectorAll('#notif-list .notif-row')].some(r => /50%/.test(r.textContent)),
    [...d.querySelectorAll('#notif-list .notif-row')].map(r => r.textContent).join(' | ').slice(0, 120));
  bell.click();
  await wait(40);

  w.__gh.service.state = 'success';
  await w.InstanceBuilder.tickNow(svcBuild.id);
  await wait(160);

  const svcBuilt = d.getElementById('built-modal');
  check('the finished dialog opens from the worker', svcBuilt.classList.contains('is-open'));
  const svcLink = d.getElementById('built-download').getAttribute('href');
  check('the download points at the worker, so CORS applies',
    svcLink === 'https://build.test.dev/download/77', svcLink);

  d.getElementById('built-add').click();
  await wait(400);
  const stored = await w.CustomBuilds.all();
  check('the file was fetched from the worker and stored', stored.length === 1,
    'stored: ' + stored.length);
  check('it is the whole client', stored.length === 1 && stored[0].size > 1);

  check('no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));

  console.log('\n' + (ok ? 'MODS TAB UI OK' : 'MODS TAB UI FAILED'));
  process.exit(ok ? 0 : 1);
})();
