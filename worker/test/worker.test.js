#!/usr/bin/env node
/* The build service, exercised in Node with a fake GitHub in front of fetch().
   No network, no Cloudflare: the module is plain ESM and takes (request, env). */
import { webcrypto } from 'node:crypto';

const { subtle } = webcrypto;
if (!globalThis.crypto) globalThis.crypto = webcrypto;

const worker = await import('../src/index.js');
const { default: app } = worker;

let pass = 0, fail = 0;
const failures = [];
const check = (name, cond, detail) => {
  if (cond) pass++;
  else { fail++; failures.push(name + (detail !== undefined ? ' — ' + detail : '')); }
};

/* ---------- a GitHub that answers predictably ---------- */

function fakeGitHub(opts = {}) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    calls.push({ url: u, method: (init.method || 'GET').toUpperCase(), body: init.body, headers: init.headers || {} });
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

    if (u.endsWith('/dispatches')) {
      if (opts.dispatchStatus) return new Response('nope', { status: opts.dispatchStatus });
      return new Response(null, { status: 204 });
    }
    if (u.includes('/actions/workflows/') && u.includes('/runs?')) {
      return json({ workflow_runs: [{ id: 4242, run_number: 7, status: 'queued', conclusion: null, created_at: new Date().toISOString(), html_url: 'https://gh/run/4242' }] });
    }
    const runIdMatch = u.match(/\/actions\/runs\/(\d+)$/);
    if (runIdMatch && runIdMatch[1] !== '4242') {
      return json({ message: 'Not Found' }, 404);
    }
    if (/\/actions\/runs\/\d+\/jobs$/.test(u)) {
      return json({ jobs: [{ steps: [{ status: 'completed' }, { status: 'completed' }, { status: 'in_progress' }, { status: 'queued' }] }] });
    }
    if (/\/actions\/runs\/\d+$/.test(u)) {
      const s = opts.run || { status: 'in_progress', conclusion: null };
      return json({ id: 4242, run_number: 7, status: s.status, conclusion: s.conclusion, html_url: 'https://gh/run/4242' });
    }
    if (u.includes('/releases/tags/')) {
      if (opts.noRelease) return new Response('{}', { status: 404 });
      return json({ tag_name: 'client-7', assets: [{ name: 'eaglercraft-26.2-modded.html', url: 'https://api.github.com/assets/99', size: 11 }] });
    }
    if (u === 'https://api.github.com/assets/99') {
      return new Response('<html>client</html>', {
        status: 200,
        headers: { 'content-length': '20', 'content-type': 'application/octet-stream' }
      });
    }
    return new Response('{}', { status: 404 });
  };
  return calls;
}

const env = () => ({
  REPO: 'Brahyangabi/potato-Launcher',
  WORKFLOW: 'build-client.yml',
  REF: 'main',
  ALLOWED_ORIGINS: 'https://brahyangabi.github.io',
  GITHUB_TOKEN: 'ghp_fake'
});

const req = (path, init = {}) => new Request('https://build.example.dev' + path, init);

/* ---------- health ---------- */
{
  fakeGitHub();
  const res = await app.fetch(req('/health'), env());
  const body = await res.json();
  check('/health answers', res.status === 200);
  check('/health names the repo', body.repo === 'Brahyangabi/potato-Launcher');
  check('/health says which credential', body.credential === 'token');
  check('/health says whether a key is required', body.locked === false);
}

/* ---------- CORS ---------- */
{
  const h = worker.corsHeaders(env(), 'https://brahyangabi.github.io');
  check('an allowed origin is echoed', h['access-control-allow-origin'] === 'https://brahyangabi.github.io');
  check('preflight allows the key header', /x-launcher-key/.test(h['access-control-allow-headers']));
  const no = worker.corsHeaders(env(), 'https://evil.example');
  check('a foreign origin is not echoed', no['access-control-allow-origin'] === 'null');
  const any = worker.corsHeaders({ ALLOWED_ORIGINS: '*' }, 'https://anything');
  check('a wildcard allows anything', any['access-control-allow-origin'] === '*');
  const opt = await app.fetch(req('/build', { method: 'OPTIONS' }), env());
  check('preflight is answered without work', opt.status === 204);
}

/* ---------- the key ---------- */
{
  const locked = Object.assign(env(), { LAUNCHER_KEY: 'sekret' });
  fakeGitHub();
  const no = await app.fetch(req('/build', { method: 'POST', body: '{"mods":["appleskin"]}' }), locked);
  check('without the key, /build is refused', no.status === 401);
  const wrong = await app.fetch(req('/build', { method: 'POST', headers: { 'x-launcher-key': 'nope' }, body: '{"mods":["appleskin"]}' }), locked);
  check('a wrong key is refused', wrong.status === 401);
  check('the refusal is a JSON error', /key/.test((await wrong.json()).error));
  check('auth compares whole strings', worker.authorized(locked, new Request('https://x', { headers: { 'x-launcher-key': 'sekret' } })) === true);
}

/* ---------- /build validation ---------- */
{
  fakeGitHub();
  const notJson = await app.fetch(req('/build', { method: 'POST', body: 'nonsense' }), env());
  check('a non-JSON body is refused', notJson.status === 400);

  const empty = await app.fetch(req('/build', { method: 'POST', body: '{"mods":[]}' }), env());
  check('no mods is refused', empty.status === 400);
  check('and says why', /at least one/i.test((await empty.json()).error));

  const many = await app.fetch(req('/build', {
    method: 'POST', body: JSON.stringify({ mods: Array.from({ length: 41 }, (_, i) => 'm' + i) })
  }), env());
  check('too many mods is refused', many.status === 400);

  const bad = await app.fetch(req('/build', { method: 'POST', body: JSON.stringify({ mods: ['appleskin', 'not a slug'] }) }), env());
  check('a bad slug is refused', bad.status === 400);
  const badBody = await bad.json();
  check('and the bad one is named', /not a slug/.test(badBody.error));
}

/* ---------- /build ---------- */
{
  const calls = fakeGitHub();
  const res = await app.fetch(req('/build', { method: 'POST', body: JSON.stringify({ mods: ['appleskin', 'modmenu'] }) }), env());
  const body = await res.json();
  check('/build succeeds', res.status === 200 && body.ok === true);

  const dispatch = calls.find(c => c.url.endsWith('/dispatches'));
  check('it dispatches the right workflow',
    dispatch && dispatch.url === 'https://api.github.com/repos/Brahyangabi/potato-Launcher/actions/workflows/build-client.yml/dispatches',
    dispatch && dispatch.url);
  check('with POST', dispatch && dispatch.method === 'POST');
  check('the mods go in the inputs', dispatch && JSON.parse(dispatch.body).inputs.mods === 'appleskin,modmenu');
  check('it builds from main', dispatch && JSON.parse(dispatch.body).ref === 'main');
  check('it authenticates', dispatch && /^Bearer /.test(dispatch.headers.authorization));
  check('the run id comes back', body.runId === 4242, body.runId);
  check('and its url', body.runUrl === 'https://gh/run/4242');
}

/* ---------- GitHub refusing ---------- */
{
  fakeGitHub({ dispatchStatus: 403 });
  const res = await app.fetch(req('/build', { method: 'POST', body: '{"mods":["appleskin"]}' }), env());
  check('a refused dispatch is a 502', res.status === 502);
  check('the reason names the missing permission', /Actions: write/.test((await res.json()).error));

  fakeGitHub({ dispatchStatus: 404 });
  const nf = await app.fetch(req('/build', { method: 'POST', body: '{"mods":["appleskin"]}' }), env());
  check('a missing workflow is explained', /default branch/.test((await nf.json()).error));
}

/* ---------- /status ---------- */
{
  check('state: queued', worker.stateOf({ status: 'queued' }) === 'queued');
  check('state: running', worker.stateOf({ status: 'in_progress' }) === 'running');
  check('state: success', worker.stateOf({ status: 'completed', conclusion: 'success' }) === 'success');
  check('state: failure', worker.stateOf({ status: 'completed', conclusion: 'failure' }) === 'failure');
  check('state: cancelled', worker.stateOf({ status: 'completed', conclusion: 'cancelled' }) === 'cancelled');

  fakeGitHub({ run: { status: 'in_progress', conclusion: null } });
  const running = await (await app.fetch(req('/status/4242'), env())).json();
  check('a running build reports half done', running.percent === 50, running.percent);
  check('and has no download yet', running.downloadUrl === null);
  check('and knows its run number', running.runNumber === 7);

  fakeGitHub({ run: { status: 'completed', conclusion: 'success' } });
  const done = await (await app.fetch(req('/status/4242'), env())).json();
  check('a finished build is 100%', done.percent === 100);
  check('it names the release', done.tag === 'client-7');
  check('and offers the download path', done.downloadUrl === '/download/4242');

  fakeGitHub();
  const missing = await app.fetch(req('/status/999999'), env());
  check('an unknown run is explained', (await missing.json()).error.includes('No run'));

  const notNumber = await app.fetch(req('/status/abc'), env());
  check('a bad run id is not routed', notNumber.status === 404);

  fakeGitHub();
  const latest = await (await app.fetch(req('/latest'), env())).json();
  check('/latest finds the newest dispatch run', latest.runId === 4242, JSON.stringify(latest));
}

/* ---------- /download ---------- */
{
  fakeGitHub({ run: { status: 'completed', conclusion: 'success' } });
  const res = await app.fetch(req('/download/4242', { headers: { origin: 'https://brahyangabi.github.io' } }), env());
  const text = await res.text();
  check('/download streams the file', res.status === 200 && text.includes('client'));
  check('as HTML, so the browser renders it', res.headers.get('content-type').startsWith('text/html'));
  check('with CORS, so the launcher can read it',
    res.headers.get('access-control-allow-origin') === 'https://brahyangabi.github.io');
  check('and tells the browser the size', res.headers.get('content-length') === '20');

  fakeGitHub({ run: { status: 'in_progress', conclusion: null } });
  const early = await app.fetch(req('/download/4242'), env());
  check('an unfinished build is not downloadable', early.status === 409);

  fakeGitHub({ run: { status: 'completed', conclusion: 'success' }, noRelease: true });
  const noRel = await app.fetch(req('/download/4242'), env());
  const body = await noRel.json();
  check('a missing release is a 404', noRel.status === 404);
  check('and points at the setting that fixes it', /Workflow permissions/.test(body.hint));
  check('and links the run page', body.runUrl === 'https://gh/run/4242');
}

/* ---------- the App credential path ---------- */
{
  const pair = await subtle.generateKey({
    name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256'
  }, true, ['sign', 'verify']);

  const pkcs8 = await subtle.exportKey('pkcs8', pair.privateKey);
  const b64 = Buffer.from(pkcs8).toString('base64').replace(/(.{64})/g, '$1\n');
  const pem = '-----BEGIN PRIVATE KEY-----\n' + b64 + '\n-----END PRIVATE KEY-----';

  const jwt = await worker.appJwt('123456', pem);
  const parts = jwt.split('.');
  check('an app JWT has three parts', parts.length === 3);

  const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString());
  const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
  check('it is RS256', header.alg === 'RS256');
  check('it carries the app id', payload.iss === '123456');
  check('it expires within nine minutes', payload.exp - payload.iat <= 600, payload.exp - payload.iat);

  const sigOk = await subtle.verify(
    'RSASSA-PKCS1-v1_5',
    pair.publicKey,
    Buffer.from(parts[2], 'base64url'),
    new TextEncoder().encode(parts[0] + '.' + parts[1])
  );
  check('the signature verifies against the public key', sigOk === true);
}

/* ---------- the key GitHub actually hands you ---------- */
{
  // App private keys download as PKCS#1. WebCrypto only imports PKCS#8, so the
  // worker has to convert on the way in; this proves the conversion round-trips.
  const pair = await subtle.generateKey({
    name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256'
  }, true, ['sign', 'verify']);

  const pkcs8 = new Uint8Array(await subtle.exportKey('pkcs8', pair.privateKey));
  const pkcs1 = pkcs8.slice(26); // 30 .. .. | 02 01 00 | AlgId | 04 .. .. | <pkcs1>
  check('the pkcs1 body is an RSA key sequence',
    pkcs1[0] === 0x30 && pkcs1[1] === 0x82, pkcs1.slice(0, 2).join(','));

  const pem = '-----BEGIN RSA PRIVATE KEY-----\n' +
    Buffer.from(pkcs1).toString('base64').replace(/(.{64})/g, '$1\n') +
    '\n-----END RSA PRIVATE KEY-----\n';

  const jwt = await worker.appJwt('777', pem);
  const parts = jwt.split('.');
  check('a PKCS#1 key still yields a JWT', parts.length === 3);

  const sigOk = await subtle.verify(
    'RSASSA-PKCS1-v1_5',
    pair.publicKey,
    Buffer.from(parts[2], 'base64url'),
    new TextEncoder().encode(parts[0] + '.' + parts[1])
  );
  check('and the signature is valid, so the wrapping is correct', sigOk === true);
  check('a PKCS#8 key still works too', (await worker.appJwt('777', '-----BEGIN PRIVATE KEY-----\n' +
    Buffer.from(pkcs8).toString('base64') + '\n-----END PRIVATE KEY-----')).split('.').length === 3);
}

/* ---------- no credential at all ---------- */
{
  fakeGitHub();
  const bare = { REPO: 'x/y' };
  const res = await app.fetch(req('/build', { method: 'POST', body: '{"mods":["appleskin"]}' }), bare);
  check('without any credential the worker says so', res.status === 500);
  check('and names what to set', /GITHUB_TOKEN/.test((await res.json()).error));
}

console.log('\n' + pass + ' checks passed, ' + fail + ' failed');
if (fail) {
  console.log('\nFAILURES:');
  failures.forEach(f => console.log('  ✗ ' + f));
  process.exit(1);
}
console.log('BUILD SERVICE OK');
