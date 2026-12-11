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

function inlineClasses(html, code) {
  /* the template names classes.js twice: once as the worker script URL and once as the script
   * src. A worker cannot be a blob in every browser, so both become the same data URI. */
  const uri = 'data:text/javascript;base64,' + Buffer.from(code, 'utf8').toString('base64');
  const pattern = /(["'])classes\.js(\?[^"']*)?\1/g;
  let hits = 0;
  const withUri = html.replace(pattern, () => { hits++; return JSON.stringify(uri); });

  /* and the game itself goes in as its own script, before the template's boot script, so that a
   * data: URI is not required to load it at all — some browsers refuse workers from data: URIs */
  const script = `<script type="text/javascript">\n${scriptSafe(code)}\n</script>\n`;
  return { html: withUri.replace(/<script\b/i, script + '<script'), hits, uri };
}

function pack({ template, classes, web, music = false }) {
  const html = fs.readFileSync(template, 'utf8');
  const code = fs.readFileSync(classes, 'utf8');

  const written = [];
  const skipped = [];
  let out = html;

  const take = (name) => {
    const file = path.join(web, name);
    if (fs.existsSync(file)) {
      const uri = dataUri(fs.readFileSync(file));
      const step = inlineEpk(out, name, uri);
      if (step.hits) written.push(`${name} (${step.hits} references, ${fs.statSync(file).size} bytes)`);
      out = step.html;
    } else {
      const dropped = dropEpkEntry(out, name);
      if (dropped.hits) skipped.push(name);
      out = dropped.html;
    }
  };

  EPK_SOUNDS.forEach(take);
  /* music is optional on purpose: it is the largest pack in the build and a client without it is
   * a client without background music, not a broken client. When it is not wanted, its entry has
   * to leave the template — leaving it there would make the client fetch a file that the single
   * HTML does not contain. */
  EPK_OPTIONAL.forEach(name => {
    if (music) { take(name); return; }
    const dropped = dropEpkEntry(out, name);
    if (dropped.hits) skipped.push(name);
    out = dropped.html;
  });

  const inlined = inlineClasses(out, code);
  out = inlined.html;

  return { html: out, epks: written, skipped, classes: { bytes: code.length, references: inlined.hits } };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  for (const required of ['template', 'classes', 'web', 'output']) {
    if (!args[required]) throw new Error(`--${required} is required`);
  }
  const packed = pack(args);
  fs.mkdirSync(path.dirname(path.resolve(args.output)), { recursive: true });
  fs.writeFileSync(args.output, packed.html);
  console.log(`packed ${args.output}: ${packed.html.length} bytes`);
  console.log(`  classes.js: ${packed.classes.bytes} bytes, ${packed.classes.references} references replaced`);
  packed.epks.forEach(e => console.log(`  ${e}`));
  if (packed.skipped.length) console.log(`  left out (not built): ${packed.skipped.join(', ')}`);
  if (!packed.epks.some(e => e.startsWith('assets.epk'))) {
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

module.exports = { pack, scriptSafe, inlineEpk, dropEpkEntry, inlineClasses };
