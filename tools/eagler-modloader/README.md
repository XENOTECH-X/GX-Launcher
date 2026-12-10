# Eagler mod loader — the build service

This is the worker that turns **mod jars into a client**. You put Fabric mods in
`mods/`, a build runs, and what comes out is one standalone HTML file with those
mods compiled into it.

## Why it works this way

A browser cannot load a mod `.jar` while the game runs: by then the game is no
longer Java, it is WebAssembly. So the mods have to be applied **once, at build
time** — Fabric Loader weaves its mixins and access wideners into the game classes,
and TeaVM compiles the modulated result. That is what Chromium Client does, and it
is the only way "my mods, built into the client" can be true instead of simulated.

## How to build

1. Add the mod jars to `mods/` — or list their Modrinth slugs in `mods/modrinth.txt`
   (dependencies are fetched too).
2. Commit and push. The `build-client` workflow starts by itself.
3. After roughly 40–60 minutes, download the HTML from the run's artifacts, or from
   the `client-<n>` pre-release the run publishes.

Removing a mod = delete its jar and push again.

## Where it came from

Vendored from [`omigabeta/eagler-modloader-26.2`](https://github.com/omigabeta/eagler-modloader-26.2)
(Apache-2.0, see `LICENSE`), which credits `maz_35`'s Chromium Client for first
showing that Fabric mods can be compiled into Eaglercraft 26.2. Locally changed
files: `mods/modrinth.txt` (what gets built in) and the workflow at
`.github/workflows/build-client.yml` (paths and publishing). Everything under
`loader/`, `weaver/`, `teavm-compat/`, `tools/`, `addons/` is upstream, unmodified.

`UPSTREAM-README.md` is the upstream readme, kept for reference — it documents the
mod compatibility table and what generally cannot work in a browser.

## What is not in this repository

No Minecraft code and no game assets. The `Eaglercraft 26.2 Workspace` is downloaded
at build time and pinned to a commit; the Minecraft jar is decompiled and patched on
the build machine; sounds are fetched from Mojang during the build.

Not an official Minecraft product. Not approved by or associated with Mojang or
Microsoft.
