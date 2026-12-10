# potato build service (Cloudflare Worker)

A small Worker between the launcher and GitHub. It exists because of two things a
static page cannot do:

1. **Hold a credential.** Clicking "build" means dispatching a workflow, which
   needs `Actions: write`. A browser page would have to keep that token, where any
   script on the page could read it.
2. **Read the finished file.** GitHub serves release assets from a redirect that
   carries no CORS headers, so `fetch()` in a page cannot read them. The Worker
   streams the file through with CORS, which is what makes **Add to Custom builds**
   actually one click.

## Deploy

```bash
cd worker
npx wrangler login
npx wrangler secret put GITHUB_TOKEN      # fine-grained: Actions + Contents, read/write
npx wrangler secret put LAUNCHER_KEY      # optional; stops strangers spending your CI minutes
npx wrangler deploy
```

Prefer a GitHub App over a stored PAT? Skip `GITHUB_TOKEN` and set:

```bash
npx wrangler secret put GITHUB_APP_ID
npx wrangler secret put GITHUB_APP_PRIVATE_KEY   # the whole .pem, newlines included
npx wrangler secret put GITHUB_INSTALLATION_ID   # optional; found automatically
```

The Worker then signs an RS256 JWT and mints **one-hour installation tokens**, so
nothing long-lived is stored anywhere. `GET /health` reports which credential mode
is active.

Set `ALLOWED_ORIGINS` in `wrangler.toml` to your launcher's origin — that is the
only place a browser can call it from.

## Wire it into the launcher

Browse → Mods → **Make a modded Instance** → paste the Worker URL into **Build
service**. If you set `LAUNCHER_KEY`, paste it into **Service key** too. Both stay
in that browser's `localStorage`.

## Endpoints

| method | path | what it does |
|---|---|---|
| GET | `/health` | repo, workflow, credential mode, whether a key is required |
| POST | `/build` | `{"mods":["appleskin", …]}` → dispatches, returns `{runId, runUrl}` |
| GET | `/latest` | newest dispatch run, if a `/build` answer was missed |
| GET | `/status/:runId` | `{state, percent, runNumber, downloadUrl}` |
| GET | `/download/:runId` | the finished HTML, streamed with CORS (range requests pass through) |

## Notes

* The download is **streamed**, not buffered — the build is ~115 MB and a Worker
  has no room to hold it twice.
* If the workflow could not publish a `client-<run>` release, `/download` says so
  and points at the repository setting that fixes it (Actions → General → Workflow
  permissions → Read and write).
* `LAUNCHER_KEY` is compared in constant time; without it, anyone who finds the
  URL can start builds.

## Tests

```bash
node worker/test/worker.test.js
```

Runs the real module against a fake GitHub: routing, CORS, the key, validation,
dispatch, status maths, the download stream, and a genuine RS256 signature check
over a freshly generated key.
