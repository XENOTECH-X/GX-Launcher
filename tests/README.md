# tests

Not much, but it catches the things that broke before.

```sh
cd tests
npm install

node mods.test.js      # mods/Zoom + mods/Probe driven in a vm (no deps)
node packs.test.js     # packs.js in a vm: a real zip, a real IndexedDB
node ui.test.js        # the real page in jsdom (needs the server below)
node regress.js        # every tab still boots, no page reloads
```

`mods.test.js` needs nothing installed: it fakes the client's two quirks that
decide whether a mod works — proxies that read `target["$" + name]`, and
`ModAPI.hooks.methods` keyed by the client's own mangled method names — then
presses V and asserts the fov actually moved.

`ui.test.js` and `regress.js` expect the launcher on `http://localhost:8000`:

```sh
node tests/serve.js
```
