# Custom builds — importing a client the builder made

A build from the client builder is **one HTML file, and it is big**: the 26.2 +
Appleskin build is 120,390,428 bytes (115 MB). The launcher imports it into the
**Custom** section, where it plays like any other version.

## Why an import at all

GitHub refuses files over 100 MB, so a 115 MB build cannot be committed to the
site. It also cannot live in `localStorage` (about 5 MB). So:

* the file is stored **as a Blob in IndexedDB** — never decoded into a JS string,
  which would cost 230 MB in memory for a 115 MB build;
* the version list keeps only metadata in `localStorage`;
* the service worker serves the stored file back at
  `<site>/custom-build/<id>/` — a normal **same-origin** URL, so the game has
  `localStorage`, IndexedDB, WebAssembly and workers, exactly like the catalog
  versions.

A `blob:` URL would have been less code, but Chrome gives a blob document an
opaque origin and no `localStorage`, which breaks a game that keeps its settings
and worlds there. That is the whole reason for the service worker.

## Building from the site (the Mods tab)

Browse → **Mods** is the first tab now, and it lists only **Minecraft 26.2 +
Fabric** — the exact combination the build pipeline can compile. There is no
version dropdown on that tab, because the version is not a choice: it is the build
target.

1. **Select** the mods you want (the button toggles; the count is on the build
   button).
2. Press **Make a modded Instance**. Give it a name, optionally a banner, read the
   warnings, press **Proceed**.
3. The launcher asks GitHub to build it (`workflow_dispatch`), then polls the run
   and reports progress on the **bell** — `Building <name> — 34%`.
4. When it finishes, a **Your Instance finished building!** dialog offers
   **Download** and **Add to Custom builds**.

### The build service (recommended)

`worker/` is a Cloudflare Worker that sits between the launcher and GitHub. Paste
its URL into the dialog's **Build service** field and the page never sees a
credential at all — the Worker holds it (a PAT in a secret, or a GitHub App that
mints one-hour tokens) and streams the finished file back with CORS, which is what
makes **Add to Custom builds** one click instead of download-then-import.

Deploying it means pasting one file into the Cloudflare dashboard — no CLI, no build
step; `worker/README.md` walks through it. If you protect it with `LAUNCHER_KEY`,
paste that into **Service key** as well.

### The GitHub token (fallback)

If there is no build service configured, the dialog asks for a token instead.

Starting a workflow from a web page needs a credential, and a static site has
none — so the first build asks for a token, kept in this browser only
(`localStorage`). Either:

* a **fine-grained** token with **Actions: read and write** + **Contents: read and
  write** on this repository, or
* a **classic** token with **repo** + **workflow** scopes.

Make one at <https://github.com/settings/tokens>. It is a real credential: treat
it like a password, and revoke it when you are done with it.

### What happens to the tab

The build runs on GitHub, so closing the tab does not cancel it — but the launcher
is what reports progress and shows the finished dialog. If the tab goes away, the
build still finishes; refresh the launcher later and the notification comes back
(pending builds are remembered for six hours).

### If the download is missing

The workflow publishes each build as a pre-release `client-<run>`, which is what
the Download button points at. If that publish was refused (a read-only token, for
example) the launcher notices, disables **Add to Custom builds**, and sends you to
the run page, where the file is under **Artifacts**.

## Test it in 30 seconds (no download, no build)

1. Open the launcher over **https://…github.io/…** or `http://localhost` — service
   workers refuse `file://`.
2. **New instance** (home screen) or the **Upload your own HTML…** row in the
   version dropdown.
3. Pick `tests/fixtures/tiny-build.html` from the repository.
4. Press **Play**.

A new tab opens at `…/custom-build/build-xxxxxxxx/` and should show, in green:

```
IMPORT WORKS — stored, served same-origin, with real storage.
served by the launcher      yes — /custom-build/<id>/
service worker controls     yes
localStorage                read and write
IndexedDB                   read and write
WASM                        available
```

5. Go back to the launcher and **reload the page**. The instance is still listed
   in Custom with its size — that is IndexedDB surviving a reload, which the old
   import path could not do past 5 MB.
6. Press **×** on the instance: the stored copy is deleted too.

If any row is red, that row is the answer — no service worker means the site is
not on https/localhost, `localStorage` failing means the page was not served from
the build URL.

## Test it with the real build

1. Open **Actions → build-client →** the newest green run and download
   `eaglercraft-26.2-modded.zip` (**Artifacts** at the bottom of the run page; a
   GitHub login is required for artifacts).
2. Unzip it: `out/eaglercraft-26.2-modded.html`.
3. Import that file the same way. The import reads it as a Blob, so expect a few
   seconds of pause and a toast naming the size.
4. **Play.** It opens at the same-origin build URL and boots 26.2.
5. Prove the mod is inside the build: **Mod Menu** lists *AppleSkin*, and the
   saturation bar appears over the hotbar. If AppleSkin is there, the mod was
   compiled into the client, not injected afterwards.

## Known limits, stated plainly

* **A downloaded artifact is the only delivery path today.** The workflow also
  tries to publish a `client-<n>` release so there is a plain public URL; that is
  still unverified — run `48480080237` was the first one to try it.
* **Storage can be taken away.** Browsers evict IndexedDB under pressure, and
  clearing site data removes builds. The stored file is the only copy, so keep the
  downloaded HTML if the build matters.
* **WISP injection is skipped** for imported builds, because it needs the page
  source as text. Regular launches skip it for the same reason.
* **One build ≈ 115 MB of browser storage.** Two or three fit comfortably; a dozen
  will not.
