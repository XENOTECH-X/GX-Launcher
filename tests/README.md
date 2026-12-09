# tests

Not much, but it catches the things that broke before.

```sh
cd tests
npm install

node packs.test.js     # packs.js in a vm: a real zip, a real IndexedDB
node ui.test.js        # the real page in jsdom (needs the server below)
node regress.js        # every tab still boots, no page reloads
```

`ui.test.js` and `regress.js` expect the launcher on `http://localhost:8000`:

```sh
node tests/serve.js
```
