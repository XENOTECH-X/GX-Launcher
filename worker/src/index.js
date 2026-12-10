/* ============================================================
   potato build service — a Cloudflare Worker in front of GitHub
   ------------------------------------------------------------
   Why this exists: a static launcher cannot hold a credential,
   and GitHub's release/artifact downloads do not send CORS
   headers, so a browser cannot even read the finished file.
   Both problems are the same problem — something has to sit in
   the middle — and this is that something.

   Endpoints
     GET  /health              what the worker is configured to build
     POST /build   {mods[]}    ask GitHub for a build, returns the run id
     GET  /latest              the newest dispatch run (if /build missed the id)
     GET  /status/:runId       state, percentage, run number, download url
     GET  /download/:runId     the finished HTML, streamed, with CORS

   Credential, two ways
     GITHUB_TOKEN              a fine-grained PAT in a Worker secret
     GITHUB_APP_ID +           a GitHub App; the worker signs a JWT and
     GITHUB_APP_PRIVATE_KEY     mints a one-hour installation token,
                                so nothing long-lived is stored anywhere

   Access
     LAUNCHER_KEY              if set, callers must send it in
                               x-launcher-key. Without it, anyone who
                               finds the URL can spend your CI minutes.
     ALLOWED_ORIGINS           comma separated; the only origins that
                               may call this from a browser.
   ============================================================ */

const DEFAULT_REPO = 'Brahyangabi/potato-Launcher';
const DEFAULT_WORKFLOW = 'build-client.yml';
const RESULT_FILE = 'eaglercraft-26.2-modded.html';
const MAX_MODS = 40;
const SLUG = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/* ---------------- small helpers ---------------- */

function repoName(env) { return env.REPO || DEFAULT_REPO; }
function workflow(env) { return env.WORKFLOW || DEFAULT_WORKFLOW; }

function corsHeaders(env, origin) {
  const allowed = String(env.ALLOWED_ORIGINS || '*')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  const allowAny = allowed.includes('*');
  const ok = allowAny || (origin && allowed.includes(origin));
  if (!ok) return { 'access-control-allow-origin': 'null' };
  return {
    'access-control-allow-origin': allowAny ? '*' : origin,
    'access-control-allow-headers': 'content-type, x-launcher-key',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-max-age': '86400',
    'vary': 'origin'
  };
}

function json(body, status, cors) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: Object.assign({ 'content-type': 'application/json; charset=utf-8' }, cors || {})
  });
}

function badRequest(message, cors, status) {
  return json({ error: message }, status || 400, cors);
}

function authorized(env, request) {
  const key = env.LAUNCHER_KEY;
  if (!key) return true;
  const sent = request.headers.get('x-launcher-key') || '';
  // constant-time-ish: same length and same content
  if (sent.length !== key.length) return false;
  let diff = 0;
  for (let i = 0; i < key.length; i++) diff |= sent.charCodeAt(i) ^ key.charCodeAt(i);
  return diff === 0;
}

/* ---------------- GitHub credentials ---------------- */

const base64url = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const b64ToBytes = (b64) => {
  const clean = b64.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

/** DER length bytes for a given content length. */
function derLength(n) {
  if (n < 0x80) return [n];
  const bytes = [];
  while (n > 0) { bytes.unshift(n & 0xff); n >>= 8; }
  return [0x80 | bytes.length, ...bytes];
}

/**
 * GitHub hands App keys out as PKCS#1 ("BEGIN RSA PRIVATE KEY"), and WebCrypto
 * only imports PKCS#8. The difference is a fixed 22-byte header, so wrap it here
 * instead of telling people to run openssl before they can deploy.
 */
function pkcs8FromPkcs1(pkcs1) {
  const algorithm = [0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00];
  const octet = [0x04, ...derLength(pkcs1.length)];
  const body = [0x02, 0x01, 0x00, ...algorithm, ...octet, ...pkcs1];
  return new Uint8Array([0x30, ...derLength(body.length), ...body]);
}

/** App JWT: RS256 over {iat, exp, iss}. Accepts either PEM flavour. */
async function appJwt(appId, privateKeyPem) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(new TextEncoder().encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const payload = base64url(new TextEncoder().encode(JSON.stringify({
    iat: now - 60, exp: now + 540, iss: String(appId)
  })));
  const unsigned = header + '.' + payload;

  const raw = b64ToBytes(privateKeyPem);
  const keyData = /BEGIN RSA PRIVATE KEY/.test(privateKeyPem) ? pkcs8FromPkcs1(raw) : raw;
  const key = await crypto.subtle.importKey(
    'pkcs8',
    keyData,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned));
  return unsigned + '.' + base64url(sig);
}

/** One installation token per isolate, reused for its lifetime. */
let cachedToken = null;

async function githubToken(env) {
  if (env.GITHUB_TOKEN) return env.GITHUB_TOKEN;

  const appId = env.GITHUB_APP_ID;
  const key = env.GITHUB_APP_PRIVATE_KEY;
  if (!appId || !key) throw new Error('The worker has no GitHub credential (GITHUB_TOKEN or GITHUB_APP_ID + GITHUB_APP_PRIVATE_KEY).');

  if (cachedToken && cachedToken.expiresAt > Date.now() + 60000) return cachedToken.token;

  const jwt = await appJwt(appId, key);
  let installationId = env.GITHUB_INSTALLATION_ID;
  if (!installationId) {
    const res = await fetch('https://api.github.com/app/installations', {
      headers: { authorization: 'Bearer ' + jwt, accept: 'application/vnd.github+json', 'user-agent': 'potato-build-service' }
    });
    if (!res.ok) throw new Error('Could not list app installations (' + res.status + ').');
    const list = await res.json();
    if (!list.length) throw new Error('The GitHub App is not installed on the repository.');
    installationId = list[0].id;
  }

  const res = await fetch('https://api.github.com/app/installations/' + installationId + '/access_tokens', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + jwt, accept: 'application/vnd.github+json', 'user-agent': 'potato-build-service' }
  });
  if (!res.ok) throw new Error('Could not mint an installation token (' + res.status + ').');
  const data = await res.json();
  cachedToken = { token: data.token, expiresAt: new Date(data.expires_at).getTime() };
  return cachedToken.token;
}

async function gh(env, path, init, tokenOverride) {
  const token = tokenOverride || await githubToken(env);
  const res = await fetch('https://api.github.com' + path, Object.assign({}, init, {
    headers: Object.assign({
      authorization: 'Bearer ' + token,
      accept: 'application/vnd.github+json',
      'user-agent': 'potato-build-service',
      'content-type': 'application/json'
    }, (init && init.headers) || {})
  }));
  return res;
}

/* ---------------- endpoints ---------------- */

async function handleBuild(env, request, cors) {
  let body;
  try { body = await request.json(); }
  catch (e) { return badRequest('Expected a JSON body: {"mods":["slug", …]}', cors); }

  const mods = Array.isArray(body && body.mods) ? body.mods : [];
  if (!mods.length) return badRequest('Pick at least one mod.', cors);
  if (mods.length > MAX_MODS) return badRequest('Too many mods (max ' + MAX_MODS + ').', cors);
  const bad = mods.find(m => typeof m !== 'string' || !SLUG.test(m));
  if (bad !== undefined) return badRequest('Not a Modrinth slug: ' + JSON.stringify(bad), cors);

  const requestedAt = Date.now();
  const dispatch = await gh(env, '/repos/' + repoName(env) + '/actions/workflows/' + workflow(env) + '/dispatches', {
    method: 'POST',
    body: JSON.stringify({ ref: body.ref || env.REF || 'main', inputs: { mods: mods.join(',') } })
  });

  if (dispatch.status === 401 || dispatch.status === 403) {
    return json({ error: 'GitHub refused the request (' + dispatch.status + '). The credential needs Actions: write on ' + repoName(env) + '.' }, 502, cors);
  }
  if (dispatch.status === 404) {
    return json({ error: 'No workflow called ' + workflow(env) + ' on ' + repoName(env) + '. It has to exist on the default branch.' }, 502, cors);
  }
  if (dispatch.status !== 204) {
    const text = await dispatch.text().catch(() => '');
    return json({ error: 'GitHub said ' + dispatch.status + '. ' + text.slice(0, 200) }, 502, cors);
  }

  // The dispatch API returns no run id, so find the run it just made. A few
  // short tries: the run usually appears within a second or two.
  const run = await waitForRun(env, requestedAt);
  return json({
    ok: true,
    requestedAt,
    mods,
    runId: run ? run.id : null,
    runUrl: run ? run.html_url : null
  }, 200, cors);
}

async function waitForRun(env, sinceMs) {
  for (let i = 0; i < 6; i++) {
    const res = await gh(env, '/repos/' + repoName(env) + '/actions/workflows/' + workflow(env) + '/runs?event=workflow_dispatch&per_page=5');
    if (res.ok) {
      const data = await res.json();
      const mine = (data.workflow_runs || []).find(r => new Date(r.created_at).getTime() >= sinceMs - 60000);
      if (mine) return mine;
    }
    await new Promise(r => setTimeout(r, 1200));
  }
  return null;
}

function stateOf(run) {
  if (run.status !== 'completed') {
    return (run.status === 'queued' || run.status === 'waiting' || run.status === 'requested') ? 'queued' : 'running';
  }
  if (run.conclusion === 'success') return 'success';
  if (run.conclusion === 'cancelled') return 'cancelled';
  return 'failure';
}

async function handleStatus(env, runId, cors) {
  const res = await gh(env, '/repos/' + repoName(env) + '/actions/runs/' + runId);
  if (!res.ok) return json({ error: 'No run ' + runId + ' (' + res.status + ').' }, res.status === 404 ? 404 : 502, cors);
  const run = await res.json();
  const state = stateOf(run);

  let percent = 0;
  if (state === 'running' || state === 'success') {
    const jobsRes = await gh(env, '/repos/' + repoName(env) + '/actions/runs/' + run.id + '/jobs');
    if (jobsRes.ok) {
      const data = await jobsRes.json();
      const steps = [];
      (data.jobs || []).forEach(j => (j.steps || []).forEach(s => steps.push(s)));
      if (steps.length) {
        percent = Math.round(steps.filter(s => s.status === 'completed').length / steps.length * 100);
      }
    }
  }
  if (state === 'success') percent = 100;

  const out = {
    runId: run.id,
    runUrl: run.html_url,
    runNumber: run.run_number,
    state,
    percent,
    conclusion: run.conclusion,
    tag: state === 'success' ? 'client-' + run.run_number : null,
    downloadUrl: state === 'success' ? '/download/' + run.id : null
  };
  return json(out, 200, cors);
}

async function handleDownload(env, runId, request, cors) {
  const runRes = await gh(env, '/repos/' + repoName(env) + '/actions/runs/' + runId);
  if (!runRes.ok) return json({ error: 'No run ' + runId + '.' }, 404, cors);
  const run = await runRes.json();
  if (stateOf(run) !== 'success') return json({ error: 'That run has not finished successfully.' }, 409, cors);

  const tag = 'client-' + run.run_number;
  const relRes = await gh(env, '/repos/' + repoName(env) + '/releases/tags/' + tag);
  if (!relRes.ok) {
    return json({
      error: 'The release ' + tag + ' was not published, so there is no single file to stream.',
      hint: 'Allow the workflow to write: repository Settings → Actions → General → Workflow permissions → Read and write.',
      runUrl: run.html_url
    }, 404, cors);
  }
  const release = await relRes.json();
  const asset = (release.assets || []).find(a => a.name === RESULT_FILE) || (release.assets || [])[0];
  if (!asset) return json({ error: 'The release has no file in it.' }, 404, cors);

  // The token is needed to read a private asset; for a public repo this still
  // works and causes no side effects.
  const token = await githubToken(env);
  const range = request.headers.get('range');
  const upstream = await fetch(asset.url, {
    headers: Object.assign(
      { authorization: 'Bearer ' + token, accept: 'application/octet-stream', 'user-agent': 'potato-build-service' },
      range ? { range } : {}
    ),
    redirect: 'follow'
  });

  const headers = Object.assign({
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'content-disposition': 'inline; filename="' + RESULT_FILE + '"'
  }, cors);
  const len = upstream.headers.get('content-length');
  if (len) headers['content-length'] = len;
  const contentRange = upstream.headers.get('content-range');
  if (contentRange) headers['content-range'] = contentRange;
  if (upstream.status === 206) headers['accept-ranges'] = 'bytes';

  // Streamed, not buffered: the file is ~115 MB and a Worker does not have room
  // to hold it twice.
  return new Response(upstream.body, { status: upstream.status, headers });
}

/* ---------------- router ---------------- */

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('origin');
    const cors = corsHeaders(env, origin);

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    if (url.pathname === '/health' || url.pathname === '/') {
      return json({
        ok: true,
        repo: repoName(env),
        workflow: workflow(env),
        credential: env.GITHUB_TOKEN ? 'token' : (env.GITHUB_APP_ID ? 'app' : 'none'),
        locked: !!env.LAUNCHER_KEY
      }, 200, cors);
    }

    const needsKey = url.pathname === '/build';
    if (needsKey && !authorized(env, request)) {
      return json({ error: 'Missing or wrong x-launcher-key.' }, 401, cors);
    }

    try {
      if (url.pathname === '/build') {
        if (request.method !== 'POST') return badRequest('POST only.', cors, 405);
        return await handleBuild(env, request, cors);
      }
      if (url.pathname === '/latest') {
        const res = await gh(env, '/repos/' + repoName(env) + '/actions/workflows/' + workflow(env) + '/runs?event=workflow_dispatch&per_page=1');
        if (!res.ok) return json({ error: 'GitHub said ' + res.status }, 502, cors);
        const data = await res.json();
        const run = (data.workflow_runs || [])[0];
        if (!run) return json({ error: 'No dispatch run yet.' }, 404, cors);
        return json({ runId: run.id, runUrl: run.html_url, createdAt: run.created_at }, 200, cors);
      }

      const status = url.pathname.match(/^\/status\/(\d+)$/);
      if (status) return await handleStatus(env, status[1], cors);

      const download = url.pathname.match(/^\/download\/(\d+)$/);
      if (download) return await handleDownload(env, download[1], request, cors);

      return json({ error: 'Unknown endpoint.' }, 404, cors);
    } catch (err) {
      return json({ error: String((err && err.message) || err) }, 500, cors);
    }
  }
};

export { appJwt, stateOf, corsHeaders, authorized, pkcs8FromPkcs1 };
