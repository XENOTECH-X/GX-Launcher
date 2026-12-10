# potato build service (Cloudflare Worker)

A small Worker between the launcher and GitHub, because a static page cannot do
two things:

1. **Hold a credential.** "Build" means dispatching a workflow, which needs
   `Actions: write`. In a browser that token is readable by any script on the page.
2. **Read the finished file.** GitHub serves release assets from a redirect with no
   CORS headers, so `fetch()` in a page cannot read them. The Worker streams the
   file through with CORS — that is what makes **Add to Custom builds** one click.

Deployed from the **web dashboard**. No wrangler, no CLI, no build step.

---

## Deploy it

### 1. Create the worker

Cloudflare dashboard → **Workers & Pages** → **Create** → **Worker** → give it a
name (e.g. `potato-build-service`) → **Deploy**. Ignore the "Hello World" starter
it gives you; the next step replaces it.

### 2. Paste the code

On the worker's page → **Edit code** → click into the editor, select everything
(<kbd>Ctrl</kbd>+<kbd>A</kbd>), delete it, then paste the whole of
[`src/index.js`](src/index.js) → **Deploy**.

It is one self-contained module: no imports, no npm packages, no transpiling,
~14 KB. That is the entire worker — nothing else in this folder goes to Cloudflare
(`package.json` and `test/` are only for running it locally).

### 3. Add the settings

Worker → **Settings** → **Variables and Secrets** → **Add**. Do this after the
first deploy; the values are picked up without redeploying.

| Name | Type | Value |
|---|---|---|
| `GITHUB_TOKEN` | **Secret** | fine-grained PAT, *Actions: read and write* + *Contents: read and write* — see [the credential](#the-credential) |
| `ALLOWED_ORIGINS` | Text | `https://brahyangabi.github.io` (your launcher's origin) |
| `LAUNCHER_KEY` | **Secret** *(optional)* | a long random string; without it, anyone with the URL can spend your CI minutes |

These are optional — the defaults are already right for this repo:

| Name | Default | Meaning |
|---|---|---|
| `REPO` | `Brahyangabi/potato-Launcher` | only change if you forked |
| `WORKFLOW` | `build-client.yml` | the workflow that builds the client |
| `REF` | `main` | the branch to build from |

> **Set `ALLOWED_ORIGINS` explicitly.** If it is unset the worker falls back to
> `*`, meaning every website gets CORS on the finished client. Builds stay gated by
> `LAUNCHER_KEY`, but the download would not be.

**Compatibility date** — Settings → Runtime. Any recent date works; the worker uses
`crypto.subtle` for App tokens and streamed response bodies. A worker created today
is already fine.

### 4. Check it

Open `https://<your-worker>.workers.dev/health`:

```json
{ "ok": true, "repo": "Brahyangabi/potato-Launcher", "workflow": "build-client.yml",
  "credential": "token", "locked": true }
```

* `"credential": "none"` — the secret did not save, or you named it something else.
* `"locked": false` — no `LAUNCHER_KEY` set, so the endpoint is open to anyone.

### 5. Point the launcher at it

Browse → **Mods** → **Make a modded Instance** → paste the worker URL into
**Build service**, and the key into **Service key** if you set one. Both stay in
that browser's `localStorage`. From then on the page sends no GitHub token at all;
the token field is only used if no service URL is configured.

---

## The credential

### A token (simplest)

GitHub → Settings → Developer settings → **Personal access tokens** → *Fine-grained
tokens* → **Generate new token**:

* Repository access: **only** `potato-Launcher`
* Permissions: **Actions: Read and write**, **Contents: Read and write**

Repository → Settings → Secrets and variables → *not needed*; this goes into the
Cloudflare secret from step 3. A classic token with `repo` + `workflow` also works.

### A GitHub App (nothing long-lived stored)

The worker signs an RS256 JWT and mints **one-hour installation tokens**, so the
only secret is the App's private key.

1. GitHub → Settings → Developer settings → **GitHub Apps** → **New GitHub App**.
   Any name; homepage can be your repo; **Webhook → uncheck Active**.
2. **Repository permissions**: `Actions: Read and write`, `Contents: Read and write`.
3. Create it, then **Install App** → install on `potato-Launcher`.
4. **Generate a private key** — a `.pem` downloads.
5. In Cloudflare, add these **secrets** instead of `GITHUB_TOKEN`:
   * `GITHUB_APP_ID` — the number at the top of the App page
   * `GITHUB_APP_PRIVATE_KEY` — paste the **entire file**, `BEGIN`/`END` lines included
   * `GITHUB_INSTALLATION_ID` *(optional)* — only if the App is installed in more than one place

The `.pem` is PKCS#1 (`BEGIN RSA PRIVATE KEY`) and WebCrypto only speaks PKCS#8, so
the worker converts it on the way in — no `openssl` step. Newlines survive a paste
into the dashboard, and even if they get mangled the worker strips whitespace before
decoding, so either way it imports.

`/health` then reports `"credential": "app"`.

---

## Endpoints

| method | path | what it does |
|---|---|---|
| GET | `/health` | repo, workflow, credential mode, whether a key is required |
| POST | `/build` | `{"mods":["appleskin", …]}` → dispatches, returns `{runId, runUrl}` |
| GET | `/latest` | newest dispatch run, for when a `/build` answer was missed |
| GET | `/status/:runId` | `{state, percent, runNumber, downloadUrl}` |
| GET | `/download/:runId` | the finished HTML, streamed with CORS (range requests pass through) |

`/build` rejects an empty list, more than 40 mods, or a slug that is not
`^[a-z0-9][a-z0-9._-]{0,63}$`, and answers 502 with the reason if GitHub refuses the
dispatch. The download is **streamed**, not buffered — the client is ~115 MB and a
Worker has no room to hold it twice.

---

## When something is wrong

| what you see | what it means |
|---|---|
| `/health` says `credential: none` | the secret is named differently or was never saved |
| launcher: "The build service said 401" | `x-launcher-key` does not match `LAUNCHER_KEY` |
| launcher: "…403… Actions: write" | the token lacks workflow permission |
| `/build` → 502 "Workflow not found" | the workflow is not on the default branch |
| `/download` → 404 with a hint | the release was never published: repo → Settings → Actions → General → **Workflow permissions → Read and write** |
| `/download` → 409 | the build is still running |
| browser console: CORS error | the launcher's origin is not in `ALLOWED_ORIGINS` (it must match exactly — scheme, host, no trailing slash) |

---

## Changing it later

Edit the code in the dashboard and **Deploy** again; secrets survive redeploys. Keep
the canonical copy here in the repo, because that is what the tests exercise:

```bash
node worker/test/worker.test.js
```

63 checks against a fake GitHub: routing, CORS, the key, validation, dispatch,
status maths, the download stream, and genuine RS256 signature checks over both PEM
flavours.

<details>
<summary>Prefer the CLI?</summary>

`npx wrangler deploy` works if you write your own `wrangler.toml`
(`name`, `main = "src/index.js"`, `compatibility_date`) and set the same values with
`npx wrangler secret put`. There is deliberately no `wrangler.toml` in the repo: a
`[vars]` block in it is ignored by dashboard deploys, and a file that silently does
nothing is worse than no file.
</details>
