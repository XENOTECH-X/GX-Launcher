#!/usr/bin/env node
/* Tests for the Mods tab's build request: mod-instances.js (pure rules),
   and the wiring in index.html / instance-builder-ui.js / the workflow.

   A build costs an hour of someone's time, so the rules around it — what is
   asked for, what a token has to look like, how progress is reported, when a
   notification appears — are worth pinning down in Node. */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
const failures = [];

function check(name, cond, detail) {
  if (cond) pass++;
  else { fail++; failures.push(name + (detail ? ' — ' + detail : '')); }
}

function load() {
  const code = fs.readFileSync(path.join(ROOT, 'mod-instances.js'), 'utf8');
  const sandbox = { console };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  return sandbox.ModInstances;
}

const M = load();

/* ---------- the catalog is pinned to what can actually be built ---------- */
{
  const facets = JSON.parse(M.facets());
  const flat = facets.map(f => f[0]);
  check('mods only', flat.includes('project_type:mod'));
  check('fabric only', flat.includes('categories:fabric'));
  check('26.2 only', flat.includes('versions:26.2'));
  check('nothing else is offered', facets.length === 3);

  const url = M.searchUrl('sodium and 1.8.8', 40, 'downloads');
  check('search url is the Modrinth v2 search', url.startsWith('https://api.modrinth.com/v2/search?'));
  check('search url carries the facets', url.includes(encodeURIComponent(M.facets())));
  check('search url carries the query', url.includes('query=sodium%20and%201.8.8'));
  check('search url carries the offset', url.includes('offset=40'));
  check('search url carries the sort', url.includes('index=downloads'));
  check('search url asks for a page', url.includes('limit=20'));
  check('no query still works', M.searchUrl('', 0).includes('query='));
}

/* ---------- selection ---------- */
{
  let sel = [];
  sel = M.toggle(sel, 'appleskin');
  check('selecting adds', JSON.stringify(sel) === '["appleskin"]');
  sel = M.toggle(sel, 'modmenu');
  check('a second mod is added', sel.length === 2);
  check('selection is sorted', JSON.stringify(sel) === '["appleskin","modmenu"]');
  sel = M.toggle(sel, 'appleskin');
  check('clicking again removes', JSON.stringify(sel) === '["modmenu"]');
  check('has() sees a member', M.has(sel, 'modmenu') === true);
  check('has() rejects a non-member', M.has(sel, 'appleskin') === false);
  check('the same slug twice does not duplicate', M.toggle(M.toggle([], 'x'), 'x').length === 0);
  check('toggle does not mutate the input', (() => { const a = ['x']; M.toggle(a, 'y'); return a.length === 1; })());
  check('empty slug is ignored', M.toggle(['x'], '').length === 1);
}

/* ---------- the request ---------- */
{
  check('mods become a comma list', M.modsInput(['a', 'b']) === 'a,b');
  check('empty entries are dropped', M.modsInput(['a', '', null, 'b']) === 'a,b');
  check('no mods is an empty string', M.modsInput([]) === '');

  check('dispatch url targets the workflow', M.dispatchUrl() ===
    'https://api.github.com/repos/Brahyangabi/potato-Launcher/actions/workflows/build-client.yml/dispatches');
  check('a different repo can be targeted',
    M.dispatchUrl('me/mine').includes('/repos/me/mine/actions/workflows/'));

  const body = M.dispatchBody(['appleskin', 'modmenu']);
  check('dispatch ref is main', body.ref === 'main');
  check('dispatch carries the mods', body.inputs.mods === 'appleskin,modmenu');
  check('dispatch has nothing else in it', Object.keys(body.inputs).length === 1);

  check('auth header is a bearer token', M.headers('t')['Authorization'] === 'Bearer t');
  check('the API version header is set', M.headers('t')['Accept'] === 'application/vnd.github+json');
}

/* ---------- tokens ---------- */
{
  const ok = [
    'ghp_' + 'a'.repeat(36),
    'gho_' + 'b'.repeat(36),
    'github_pat_' + 'c'.repeat(30)
  ];
  ok.forEach(t => check('valid token shape accepted: ' + t.slice(0, 10), M.looksLikeToken(t) === true));

  check('empty token rejected', M.looksLikeToken('') === false);
  check('spaces rejected', M.looksLikeToken('ghp_' + 'a'.repeat(30) + ' trailing') === false);
  check('a password is not a token', M.looksLikeToken('hunter2') === false);
  check('a truncated token is rejected', M.looksLikeToken('ghp_abc') === false);
  check('token check trims', M.looksLikeToken('  ghp_' + 'a'.repeat(36) + '  ') === true);
}

/* ---------- progress ---------- */
{
  check('no steps is 0%', M.progressPercent([]) === 0);
  check('missing steps is 0%', M.progressPercent(undefined) === 0);
  const steps = [
    { status: 'completed' }, { status: 'completed' },
    { status: 'in_progress' }, { status: 'pending' }
  ];
  check('half the steps done is 50%', M.progressPercent(steps) === 50);
  check('all done is 100%',
    M.progressPercent([{ status: 'completed' }, { status: 'completed' }]) === 100);
  check('none done is 0%', M.progressPercent([{ status: 'queued' }, { status: 'queued' }]) === 0);
  check('garbage steps do not throw', M.progressPercent([null, {}, { status: 'completed' }]) === 33);
}

/* ---------- run state ---------- */
{
  check('queued', M.stateOf({ status: 'queued' }) === 'queued');
  check('waiting counts as queued', M.stateOf({ status: 'waiting' }) === 'queued');
  check('in_progress is running', M.stateOf({ status: 'in_progress' }) === 'running');
  check('success', M.stateOf({ status: 'completed', conclusion: 'success' }) === 'success');
  check('failure', M.stateOf({ status: 'completed', conclusion: 'failure' }) === 'failure');
  check('cancelled', M.stateOf({ status: 'completed', conclusion: 'cancelled' }) === 'cancelled');
  check('unknown run', M.stateOf(null) === 'unknown');

  check('running label carries the percentage', M.labelOf('running', 34).includes('34%'));
  check('success label is the one asked for',
    M.labelOf('success') === 'Your instance finished building!');
  check('queued label is about waiting', /build machine/i.test(M.labelOf('queued')));
}

/* ---------- the result ---------- */
{
  check('tag for a run', M.releaseTag(42) === 'client-42');
  check('no run number is no tag', M.releaseTag(null) === '');
  const url = M.assetUrl(M.REPO, 42);
  check('asset url is a release download', url ===
    'https://github.com/Brahyangabi/potato-Launcher/releases/download/client-42/eaglercraft-26.2-modded.html');
  check('asset url without a run is empty', M.assetUrl(M.REPO, null) === '');
  check('run url points at the run', M.runUrl(M.REPO, 7).endsWith('/actions/runs/7'));
}

/* ---------- names ---------- */
{
  check('empty name is refused', M.nameProblem('') !== '');
  check('whitespace name is refused', M.nameProblem('   ') !== '');
  check('one character is refused', M.nameProblem('a') !== '');
  check('a normal name passes', M.nameProblem('Potato Client') === '');
  check('names are trimmed', M.cleanName('  Potato  Client  ') === 'Potato Client');
  check('names are capped', M.cleanName('x'.repeat(120)).length === 48);
  check('default name for one mod', M.defaultName(['appleskin']) === 'appleskin build');
  check('default name for several', M.defaultName(['a', 'b', 'c']) === 'a + 2 more');
  check('default name with no mods', M.defaultName([]) === 'My 26.2 build');
}

/* ---------- notifications ---------- */
{
  let list = [];
  list = M.upsertNotification(list, { id: 'n1', title: 'Build queued', kind: 'info' });
  check('a notification is added', list.length === 1);
  check('unread count follows', M.unreadCount(list) === 1);

  list = M.upsertNotification(list, { id: 'n1', title: 'Building — 40%', kind: 'progress' });
  check('the same id updates in place', list.length === 1, 'got ' + list.length);
  check('the update wins', list[0].title === 'Building — 40%');

  list = M.upsertNotification(list, { id: 'n2', title: 'Another', kind: 'info' });
  check('a new id goes on top', list[0].id === 'n2');
  check('two notifications now', list.length === 2);

  for (let i = 0; i < 60; i++) {
    list = M.upsertNotification(list, { id: 'bulk' + i, title: 't' + i });
  }
  check('the list is capped at 30', list.length === 30, 'got ' + list.length);

  check('read notifications are not counted',
    M.unreadCount([{ id: 'a', read: true }, { id: 'b', read: false }]) === 1);

  const build = { id: 'x1', name: 'Potato Client', state: 'running' };
  const running = M.notificationFor(build, 'queued', 61);
  check('running notification is titled with the percentage', running.title.includes('61%'));
  check('running notification says to keep the tab open', /tab/i.test(running.body));

  const success = M.notificationFor(
    { id: 'x1', name: 'Potato Client', state: 'success', assetUrl: 'https://example/a.html' },
    'running', 100);
  check('finished notification uses the asked-for wording',
    success.title === 'Your instance finished building!');
  check('finished notification links to the download', success.actionUrl === 'https://example/a.html');

  check('an unchanged state makes no notification',
    M.notificationFor({ id: 'x1', name: 'n', state: 'success' }, 'success', 100) === null);
  check('a running state always refreshes',
    M.notificationFor({ id: 'x1', name: 'n', state: 'running' }, 'running', 50) !== null);

  const dl = M.downloadNotificationFor({ id: 'x1', name: 'Potato Client' }, 42);
  check('the download notification shows a percentage', dl.title.includes('42%'), dl.title);
  check('the download notification is per build', dl.id === 'download-x1');
  const dlDone = M.downloadNotificationFor({ id: 'x1', name: 'Potato Client' }, 100);
  check('the finished download says so',
    dlDone.title === 'Your instance finished downloading!', dlDone.title);
  check('the finished download points at Custom builds',
    /Custom builds/.test(dlDone.body));
  const over = M.downloadNotificationFor({ id: 'x', name: 'n' }, 250);
  check('download progress is clamped, not absurd',
    !/250/.test(over.title) && over.title === 'Your instance finished downloading!', over.title);
  const under = M.downloadNotificationFor({ id: 'x', name: 'n' }, -20);
  check('negative progress is clamped', /0%/.test(under.title), under.title);

  const failed = M.notificationFor({ id: 'x1', name: 'n', state: 'failure', runUrl: 'https://r/1' }, 'running', 100);
  check('failure links to the run', failed.actionUrl === 'https://r/1');
  check('failure is an error kind', failed.kind === 'error');
}

/* ---------- the warnings before an hour of someone's time ---------- */
{
  check('three warnings', M.WARNINGS.length === 3);
  const all = M.WARNINGS.join(' ');
  check('says it is experimental', /experimental/i.test(all));
  check('says how long it takes', /hour/i.test(all));
  check('warns against closing the tab', /close this tab/i.test(all));
  check('warns that a bad mod costs the whole wait', /mod/i.test(all));
}

/* ---------- the wiring has to exist ---------- */
{
  const index = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const ui = fs.readFileSync(path.join(ROOT, 'instance-builder-ui.js'), 'utf8');
  const wf = fs.readFileSync(path.join(ROOT, '.github/workflows/build-client.yml'), 'utf8');

  const idx = (needle) => index.indexOf(needle);

  check('Mods is the first browse tab',
    idx('data-tab="mod"') !== -1 && idx('data-tab="mod"') < idx('data-tab="resourcepack"'));
  check('Mods is the tab that opens',
    /<button class="browse-tab is-active"[^>]*data-tab="mod"/.test(index));
  check('the heading is Browse Mods', index.includes('Browse Mods'));
  check('the version dropdown is replaced by the build button',
    index.includes('id="bf-version-wrap"') && index.includes('id="make-instance-btn"'));
  check('the build button bar is hidden until the Mods tab',
    /id="bf-build-bar" hidden/.test(index));
  check('mod cards offer Select, not Install',
    /TABS\[tab\]\.type === "mod"/.test(index) && index.includes('bf-select'));
  check('the mods tab search uses the pinned facets',
    index.includes('ModInstances.facets()'));

  check('the bell opens notifications instead of the news page',
    index.includes('InstanceBuilder.toggleNotifications(event)') &&
    !/<button class="icon-btn" type="button" title="Update Log"/.test(index));
  check('the notifications panel looks like the reference',
    index.includes('id="notif-panel"') && index.includes('id="notif-list"') &&
    index.includes('id="notif-empty"') && index.includes('Clear all'));

  check('the build modal has a name field', index.includes('id="build-name"'));
  check('the build modal has a banner picker', index.includes('id="build-banner"'));
  check('the build modal has Proceed and Cancel',
    index.includes('id="build-proceed"') && /build-modal[\s\S]*?Cancel/.test(index));
  check('the warnings list is rendered from the rules', index.includes('id="build-warnings"'));
  check('the finished modal is titled as asked',
    index.includes('Your Instance finished building!'));
  check('the finished modal has a Download button', index.includes('id="built-download"'));

  check('the rules load before the UI', idx('mod-instances.js') !== -1 &&
    idx('mod-instances.js') < idx('instance-builder-ui.js'));
  check('the UI loads before script.js', idx('instance-builder-ui.js') < idx('script.js?v='));

  check('the UI dispatches the workflow', ui.includes('M.dispatchUrl(M.REPO)'));
  check('the UI polls for progress', ui.includes('setInterval') && ui.includes('progressPercent'));
  check('the UI resumes pending builds after a reload', /function resume/.test(ui));
  check('the UI keeps the token in this browser only', ui.includes('localStorage.setItem(M.TOKEN_KEY'));
  check('the UI offers the download as a link', ui.includes('link.href = build.assetUrl'));
  check('the UI imports into Custom builds when it can', ui.includes('addCustomBuild'));

  // the build service is the preferred transport: no credential in the page
  check('a service endpoint is recognised', M.looksLikeEndpoint('https://x.workers.dev') === true);
  check('a token is not a service endpoint', M.looksLikeEndpoint(M.TOKEN_KEY ? 'ghp_' + 'a'.repeat(36) : '') === false);
  check('a bare host is not accepted', M.looksLikeEndpoint('x.workers.dev') === false);
  check('service urls are joined without double slashes',
    M.serviceUrl('https://x.workers.dev/', '/build') === 'https://x.workers.dev/build');
  check('the UI talks to the worker for builds', /function startOnService/.test(ui) && /\/build'/.test(ui));
  check('the UI reads progress from the worker', /\/status\//.test(ui));
  check('the UI sends the service key when there is one', /x-launcher-key/.test(ui));
  check('the modal offers both transports', index.includes('id="build-service"') && index.includes('id="build-token"'));
  check('the modal explains which one is in use', index.includes('id="build-connect-what"'));
  check('the worker lives in the repo, not in a gist',
    fs.existsSync(path.join(ROOT, 'worker/src/index.js')) &&
    fs.existsSync(path.join(ROOT, 'worker/README.md')));
  // Deployed by pasting into the Cloudflare dashboard: the docs must open with
  // that, and there must be no wrangler config that silently does nothing.
  var workerDoc = fs.readFileSync(path.join(ROOT, 'worker/README.md'), 'utf8');
  check('the docs open with the dashboard path',
    /dashboard/i.test(workerDoc.slice(0, 600)) && !/npx wrangler/.test(workerDoc.slice(0, 3000)));
  check('there is no wrangler config to be ignored',
    !fs.existsSync(path.join(ROOT, 'worker/wrangler.toml')));
  check('the docs name the secrets to paste',
    /GITHUB_TOKEN/.test(workerDoc) && /ALLOWED_ORIGINS/.test(workerDoc) && /LAUNCHER_KEY/.test(workerDoc));

  check('the workflow accepts a mods input', /^\s+mods:$/m.test(wf));
  check('the workflow writes the requested list', wf.includes('mods/modrinth.txt') && wf.includes('$MODS'));
  check('an empty input keeps the committed list', /no mods input/.test(wf));

  // Every element the UI reaches for has to exist, or the tab quietly does
  // nothing when someone presses Proceed.
  const wanted = Array.from(ui.matchAll(/\$\('([^']+)'\)/g)).map(m => m[1]);
  const missing = Array.from(new Set(wanted)).filter(id => !index.includes('id="' + id + '"'));
  check('every element the UI uses exists in the page', missing.length === 0, missing.join(', '));

  const uiMethods = Array.from(index.matchAll(/InstanceBuilder\.(\w+)/g)).map(m => m[1]);
  const uiSrc = fs.readFileSync(path.join(ROOT, 'instance-builder-ui.js'), 'utf8');
  const notExported = Array.from(new Set(uiMethods)).filter(m => !new RegExp('\\b' + m + ':').test(uiSrc));
  check('every InstanceBuilder method the page calls is exported',
    notExported.length === 0, notExported.join(', '));
}

console.log('\n' + pass + ' checks passed, ' + fail + ' failed');
if (fail) {
  console.log('\nFAILURES:');
  failures.forEach(f => console.log('  ✗ ' + f));
  process.exit(1);
}
console.log('MOD INSTANCES OK');
