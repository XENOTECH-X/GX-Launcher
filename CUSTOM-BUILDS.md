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
