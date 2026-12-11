#!/usr/bin/env node
/* Packs a JavaScript Eaglercraft client into one offline HTML file.
 *
 * The workspace's own packaging script (wasm-toolchain/build-single-html.js) links and packages
 * the wasm-gc targets. This one is for :target_teavm, the JavaScript target, whose web template
 * (target_teavm/src/web/index.html) loads four files by URL:
 *
 *   classes.js  the TeaVM output — the game
 *   assets.epk  block textures and models
 *   sounds.epk  }
 *   music.epk   } packed by the workspace's own EPK packager
 *
 * A single HTML file has no URLs to load, so the game is inlined as a script and each EPK
 * becomes a data: URI. Nothing is rewritten beyond those references: the template is the
 * workspace's, and whatever it does after loading is its business.
 *
 * The payloads are not one string. A real client is 66 MB of JavaScript and a few hundred
 * megabytes of packs; base64 makes each of those larger by a third, and V8 refuses to build any
 * string past about 512 million characters — the first attempt at this build failed with
 * "Invalid string length" for exactly that reason, after forty minutes of compiling. So the
 * document is planned as a list of parts (small text, or one base64 payload each) and written
 * to disk one part at a time: nothing is ever concatenated into a string the size of the file.
 *
 * Usage:
 *   node pack-single-html.js --template T --classes C --web DIR --output OUT [--music]
 *      --web      directory holding assets.epk / sounds.epk (and music.epk with --music)
 *      --music    include music.epk when it exists (it is large and optional in the catalog)
 */
'use strict';

const fs = require('fs');
const path = require('path');

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--music') out.music = true;
    else if (a.startsWith('--')) out[a.slice(2)] = argv[++i];
    else throw new Error(`unexpected argument ${a}`);
  }
  return out;
}

/* A string inside a <script> ends the script if it spells the end tag, whatever the quotes say.
 * That is how a game file breaks an inliner, so it is escaped the only way that is safe. */
function scriptSafe(text) {
  return text.replace(/<\/(script)/gi, '<\\/$1');
}

const EPK_SOUNDS = ['assets.epk', 'sounds.epk'];
const EPK_OPTIONAL = ['music.epk'];

function dataUri(buf) {
  return 'data:application/octet-stream;base64,' + buf.toString('base64');
}

/* Everything a payload is replaced by while the template is still one (small) string: a token
 * that cannot occur in the template, holding the name of the part that will be written there. */
const TOKEN_OPEN = '\u0000fabricjs:';
const TOKEN_SHUT = '\u0000';

function token(name) {
  return TOKEN_OPEN + name + TOKEN_SHUT;
}

const TOKEN_PATTERN = /\u0000fabricjs:([A-Za-z0-9_.:\-]+)\u0000/g;

/* Replace `name.epk` wherever the template names it — with or without a cache-busting query —
 * by a data URI. The URL is inside a JS object literal, so it is quoted as a string. */
function inlineEpk(html, name, uri) {
  const pattern = new RegExp(`(["'])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\?[^"']*)?\\1`, 'g');
  let hits = 0;
  const result = html.replace(pattern, () => { hits++; return JSON.stringify(uri); });
  return { html: result, hits };
}

/* A pack that is not there has to leave the template too: the client would otherwise fetch a
 * file that is not in the single HTML and log a 404 for every start. The entry is an object
 * literal in a list, so it is removed with its comma; a trailing comma in an array is legal. */
function dropEpkEntry(html, name) {
  const quoted = name.replace(/\./g, '\\.');
  const pattern = new RegExp(
    '\\{\\s*url:\\s*(["\'])' + quoted + '(\\?[^"\']*)?\\1\\s*,\\s*path:\\s*(["\'])[^"\']*\\3\\s*\\}\\s*,?',
    'g');
  let hits = 0;
  const result = html.replace(pattern, () => { hits++; return ''; });
  return { html: result, hits };
}

/* The template names classes.js twice, and the two uses are different:
 *
 *   <script>window.eaglercraftXClientScriptURL = "classes.js"</script>   the URL the game spawns
 *                                                                       mesh workers from
 *   <script src="classes.js"></script>                                  the game itself
 *
 * A single-file client has no URL, so an earlier version turned both into data: URIs and inlined
 * the game as well — three copies of 66 MB of JavaScript in one file, and the game executed
 * twice. The build that shipped that way was 337 MB.
 *
 * Instead: the script tag *becomes* the inline game, once; and a small script after it turns the
 * game's own text into a blob: URL, which is what the worker needs and what a data: URI cannot
 * always be. That is one copy of the game, executed once, with workers still working. */
function planClasses(html, code) {
  let hits = 0;
  let out = html;

  const tag = /<script\b[^>]*\bsrc\s*=\s*(["'])classes\.js(\?[^"']*)?\1[^>]*>\s*<\/script>/i;
  if (tag.test(out)) {
    out = out.replace(tag, () => {
      hits++;
      return `<script id="fabricjs-game" type="text/javascript">\n${token('game')}\n</script>` +
        '<script type="text/javascript">window.eaglercraftXClientScriptURL = ' +
        'URL.createObjectURL(new Blob([document.getElementById("fabricjs-game").textContent], ' +
        '{type: "text/javascript"}));</script>';
    });
  } else {
    /* a template that only names the file as a URL still gets the game, before its own script */
    out = out.replace(/<script\b/i, () => {
      hits++;
      return `<script id="fabricjs-game" type="text/javascript">\n${token('game')}\n</script>\n<script`;
    });
  }

  /* whatever is left is the URL the game reads for its workers; the blob script sets it */
  out = out.replace(/(["'])classes\.js(\?[^"']*)?\1/g, () => { hits++; return '""'; });

  return { html: out, hits, uri: null };
}

function inlineClasses(html, code) {
  const planned = planClasses(html, code);
  const pieces = planned.html.split(TOKEN_PATTERN);
  const expanded = pieces.map(piece => (piece === 'game' ? scriptSafe(code) : piece)).join('');
  return { html: expanded, hits: planned.hits, uri: null };
}

/* The document as ordered parts. Each part is a string; the big ones are the base64 of one
 * payload, so no part is near the engine's string limit and no two are ever joined. */
function plan({ template, classes, web, music = false }) {
  const text = fs.readFileSync(template, 'utf8');
  const code = fs.readFileSync(classes, 'utf8');

  const payloads = new Map();
  let html = text;

  const take = (name) => {
    const file = path.join(web, name);
    if (fs.existsSync(file)) {
      const key = `epk:${name}`;
      const uri = 'data:application/octet-stream;base64,' + token(key);
      const step = html.replace(
        new RegExp(`(["'])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\?[^"']*)?\\1`, 'g'),
        (_m, quote) => quote + uri + quote);
      if (step !== html) {
        const bytes = fs.readFileSync(file);
        payloads.set(key, bytes.toString('base64'));
        html = step;
        written.push(`${name} (${bytes.length} bytes)`);
      }
    } else {
      const dropped = dropEpkEntry(html, name);
      if (dropped.hits) skipped.push(name);
      html = dropped.html;
    }
  };

  const written = [];
  const skipped = [];

  EPK_SOUNDS.forEach(take);

  /* music is optional on purpose: it is the largest pack in the build and a client without it is
   * a client without background music, not a broken client. When it is not wanted, its entry has
   * to leave the template — leaving it there would make the client fetch a file that the single
   * HTML does not contain. */
  EPK_OPTIONAL.forEach(name => {
    if (music) { take(name); return; }
    const dropped = dropEpkEntry(html, name);
    if (dropped.hits) skipped.push(name);
    html = dropped.html;
  });

  const planned = planClasses(html, code);
  html = planned.html;

  payloads.set('game', scriptSafe(code));

  const parts = [];
  let last = 0;
  TOKEN_PATTERN.lastIndex = 0;
  let m;
  while ((m = TOKEN_PATTERN.exec(html)) !== null) {
    if (m.index > last) parts.push(html.slice(last, m.index));
    const value = payloads.get(m[1]);
    if (value === undefined) throw new Error(`the template refers to a part that was not planned: ${m[1]}`);
    parts.push(value);
    last = m.index + m[0].length;
  }
  if (last < html.length) parts.push(html.slice(last));

  return {
    parts,
    epks: written,
    skipped,
    classes: { bytes: code.length, references: planned.hits }
  };
}

function pack(args) {
  const planned = plan(args);
  return {
    html: planned.parts.join(''),
    epks: planned.epks,
    skipped: planned.skipped,
    classes: planned.classes
  };
}

function write(planned, output) {
  fs.mkdirSync(path.dirname(path.resolve(output)), { recursive: true });
  const fd = fs.openSync(output, 'w');
  let bytes = 0;
  try {
    for (const part of planned.parts) {
      const buf = Buffer.from(part, 'utf8');
      fs.writeSync(fd, buf);
      bytes += buf.length;
    }
  } finally {
    fs.closeSync(fd);
  }
  return bytes;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  for (const required of ['template', 'classes', 'web', 'output']) {
    if (!args[required]) throw new Error(`--${required} is required`);
  }
  const planned = plan(args);
  const bytes = write(planned, args.output);
  console.log(`packed ${args.output}: ${bytes} bytes in ${planned.parts.length} parts`);
  console.log(`  classes.js: ${planned.classes.bytes} bytes, ${planned.classes.references} references replaced`);
  planned.epks.forEach(e => console.log(`  inlined: ${e}`));
  if (planned.skipped.length) console.log(`  left out (not built): ${planned.skipped.join(', ')}`);
  if (!planned.epks.some(e => e.startsWith('assets.epk'))) {
    console.log('  warning: no assets.epk — the client will start without its textures');
  }
}

if (require.main === module) {
  try {
    main();
  } catch (e) {
    console.error(`pack-single-html: ${e.message}`);
    process.exit(1);
  }
}

module.exports = { pack, plan, write, scriptSafe, inlineEpk, inlineClasses, dropEpkEntry };
