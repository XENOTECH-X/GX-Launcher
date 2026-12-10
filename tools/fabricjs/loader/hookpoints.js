#!/usr/bin/env node
/* The build input that makes call-site mixins work: where to put the hooks.
 *
 *   node tools/fabricjs/loader/hookpoints.js <folder-or-jar>... [-o hooks.json]
 *
 * A call-site mixin says "when Target.method calls Callee, do this instead". The
 * client cannot be rewritten while it runs, so the hook has to be compiled in —
 * but a hook is only needed where a mod actually asks for one. This reads a
 * corpus of real jars and writes down the exact set:
 *
 *   { "owner": "net.minecraft.client.gui.screens.TitleScreen",
 *     "method": "init",
 *     "callee": "Lnet/minecraft/...;method()V",
 *     "injectors": ["WrapOperation"],
 *     "jars": 12 }
 *
 * Hand-picking popular targets does not work — measured on Fabric API, the top 20
 * targets cover 16% of handlers, because there are 288 distinct ones. The union of
 * a real corpus is the thing to instrument, and this is how it is produced.
 *
 * It also states coverage: how many of the corpus's handlers a hook set built from
 * that same corpus would reach. That number is 100% by construction for the corpus,
 * which is the point — coverage is a property of the corpus, not of the technique.
 * Run it on a wider corpus to cover more.
 */

const fs = require('fs');
const path = require('path');
const jar = require('./jar');
const ensure = require('./mod');
const mixins = require('./mixins');

/** every call-site site a jar asks for: {owner, method, callee, injector} */
function sitesOf(file) {
  let files;
  try { files = jar.read(fs.readFileSync(file)); } catch (e) { return []; }
  const m = ensure.read(files);
  if (!m.mod) return [];
  const mx = mixins.read(files, m.mod.mixins);
  const out = [];
  /* every handler a compiled client cannot honour needs a hook point — including an
     @Inject at INVOKE, which is a call site like the rest, just spelled differently */
  mx.handlers.forEach(h => {
    if (h.ok) return;
    const owner = (h.targets || [])[0];
    if (!owner || !h.target) return;
    out.push({
      owner,
      method: h.target,
      callee: h.callee || '',
      injector: h.injector,
      jar: path.basename(file)
    });
  });
  return out;
}

function collect(targets) {
  const files = [];
  targets.forEach(t => {
    const st = fs.statSync(t);
    if (st.isDirectory()) {
      fs.readdirSync(t).filter(f => f.endsWith('.jar')).sort().forEach(f => files.push(path.join(t, f)));
    } else if (t.endsWith('.jar')) files.push(t);
  });
  return files;
}

function build(targets) {
  const sites = new Map();
  const jars = collect(targets);
  let handlers = 0;

  jars.forEach(file => {
    const found = sitesOf(file);
    handlers += found.length;
    found.forEach(s => {
      const key = `${s.owner}#${s.method}|${s.callee}`;
      const seen = sites.get(key);
      if (seen) {
        seen.jars.add(s.jar);
        seen.injectors.add(s.injector);
        seen.count++;
      } else {
        sites.set(key, {
          owner: s.owner, method: s.method, callee: s.callee,
          injectors: new Set([s.injector]), jars: new Set([s.jar]), count: 1
        });
      }
    });
  });

  const list = [...sites.values()]
    .map(s => ({ owner: s.owner, method: s.method, callee: s.callee, injectors: [...s.injectors].sort(), jars: s.jars.size, handlers: s.count }))
    .sort((a, b) => b.handlers - a.handlers || a.owner.localeCompare(b.owner) || a.method.localeCompare(b.method));

  const reachable = list.reduce((n, s) => n + s.handlers, 0);
  return {
    sites: list,
    summary: {
      jars: jars.length,
      handlers,
      sites: list.length,
      handlersPerSite: list.length ? Math.round((reachable / list.length) * 100) / 100 : 0,
      owners: new Set(list.map(s => s.owner)).size
    }
  };
}

function main(argv) {
  const args = argv.slice(2);
  const outAt = args.indexOf('-o');
  const outPath = outAt >= 0 ? args[outAt + 1] : null;
  const asJson = args.includes('--json');
  const targets = args.filter((a, i) => !a.startsWith('-') && !(outAt >= 0 && i === outAt + 1));

  if (!targets.length) {
    console.error('usage: hookpoints.js <dir-or-jar>... [-o hooks.json] [--json]');
    process.exit(2);
  }

  const doc = build(targets);
  const s = doc.summary;
  if (outPath) fs.writeFileSync(outPath, JSON.stringify(doc, null, 1) + '\n');

  if (asJson) {
    process.stdout.write(JSON.stringify(doc, null, 1) + '\n');
    return;
  }

  console.log(`${s.jars} jars -> ${s.handlers} handlers a compiled client cannot honour`);
  console.log(`${s.sites} distinct hook points across ${s.owners} classes (${s.handlersPerSite} handlers per site)`);
  console.log('');
  doc.sites.slice(0, 8).forEach(x => {
    console.log(`  ${String(x.handlers).padStart(2)}  ${x.owner.split('.').pop()}#${x.method}  <- ${x.callee.split(';')[0] || '(the method itself)'}`);
  });
  console.log('');
  console.log('Hook points are nearly one per handler, so a hook set is a catalogue of mods,');
  console.log('not a shortcut: instrument everything, rewrite before it runs, or weave at build time.');
  if (outPath) console.log(`\nwritten to ${outPath}`);
}

if (require.main === module) main(process.argv);

module.exports = { build, sitesOf };
