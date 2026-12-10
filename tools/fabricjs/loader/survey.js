#!/usr/bin/env node
/* How much of a jar folder can FabricJS honour?
 *
 *   node tools/fabricjs/loader/survey.js mods/            # a folder of jars
 *   node tools/fabricjs/loader/survey.js a.jar b.jar
 *   node tools/fabricjs/loader/survey.js mods/ --json
 *
 * Per jar: what it declares, and how many of its mixin handlers can be honoured on
 * a compiled client (wrapping a function, or a member lookup) versus how many ask
 * for a call site inside one, which no wrapper can reach.
 *
 * The four buckets:
 *   additive      no mixins at all — entrypoints, events, registries
 *   wrappable     mixins, and every handler is HEAD/RETURN/TAIL/Overwrite/Shadow…
 *   blocked       at least one handler asks for a call site
 *   library       no entrypoints: Fabric API, placeholder-api and friends. It is
 *                 not loadable and not meant to be — it only matters to whatever
 *                 depends on it, and a library's mixins are woven at build time
 *   refused       not a Fabric jar at all
 *
 * A single jar is not a catalogue: this counts what is in front of it and says so.
 */

const fs = require('fs');
const path = require('path');
const jar = require('./jar');
const ensure = require('./mod');
const mixins = require('./mixins');

function surveyJar(file) {
  let files;
  try {
    files = jar.read(fs.readFileSync(file));
  } catch (e) {
    return { file: path.basename(file), bucket: 'refused', why: 'not a zip/jar', handlers: 0, ok: 0, blocked: 0 };
  }
  const m = ensure.read(files);
  if (!m.mod) {
    return {
      file: path.basename(file), bucket: 'refused', why: (m.errors[0] || 'nothing to run'),
      handlers: 0, ok: 0, blocked: 0
    };
  }

  /* a jar with no entrypoints is a library, not a broken mod: its mixins are the
     API's own, and those get woven into the client at build time, not at runtime */
  const runs = m.mod.entrypoints.main.length + m.mod.entrypoints.client.length;
  if (!runs) {
    return {
      file: path.basename(file), id: m.mod.id, bucket: 'library',
      why: m.mod.nestedJars.length ? `${m.mod.nestedJars.length} nested modules` : 'no entrypoints',
      handlers: 0, ok: 0, blocked: 0, classes: [...files.keys()].filter(n => n.endsWith('.class')).length
    };
  }
  const mx = mixins.read(files, m.mod.mixins);
  const bucket = !mx.handlers.length ? 'additive' : mx.blocked ? 'blocked' : 'wrappable';
  return {
    file: path.basename(file),
    id: m.mod.id,
    bucket,
    handlers: mx.handlers.length,
    ok: mx.wrappable,
    blocked: mx.blocked,
    classes: [...files.keys()].filter(n => n.endsWith('.class')).length,
    why: bucket === 'blocked' ? mx.handlers.filter(h => !h.ok).slice(0, 2).map(h => h.injector).join(', ') : ''
  };
}

function collect(targets) {
  const out = [];
  targets.forEach(t => {
    const st = fs.statSync(t);
    if (st.isDirectory()) {
      fs.readdirSync(t).filter(f => f.endsWith('.jar')).sort()
        .forEach(f => out.push(surveyJar(path.join(t, f))));
    } else if (t.endsWith('.jar')) {
      out.push(surveyJar(t));
    }
  });
  return out;
}

function summary(rows) {
  const count = b => rows.filter(r => r.bucket === b).length;
  const handlers = rows.reduce((n, r) => n + r.handlers, 0);
  const ok = rows.reduce((n, r) => n + r.ok, 0);
  const blocked = rows.reduce((n, r) => n + r.blocked, 0);
  return {
    jars: rows.length,
    additive: count('additive'),
    wrappable: count('wrappable'),
    blocked: count('blocked'),
    library: count('library'),
    refused: count('refused'),
    handlers,
    honourable: ok,
    outOfReach: blocked,
    shareHonourable: handlers ? Math.round((ok / handlers) * 100) : 0,
    loadableJars: count('additive') + count('wrappable')
  };
}

function render(rows) {
  const width = Math.max(4, ...rows.map(r => r.file.length));
  const lines = rows.map(r => {
    const tally = r.handlers ? `${r.ok}/${r.handlers} ok` : '-';
    return `${r.file.padEnd(width)}  ${r.bucket.padEnd(9)}  ${tally.padEnd(10)}` +
      (r.why ? `  ${r.why}` : '');
  });
  const s = summary(rows);
  lines.push('');
  lines.push(`${s.jars} jars: ${s.loadableJars} loadable (${s.additive} additive, ${s.wrappable} wrappable), ` +
    `${s.blocked} blocked, ${s.library} libraries, ${s.refused} refused`);
  if (s.handlers) {
    lines.push(`${s.handlers} mixin handlers: ${s.honourable} honourable (${s.shareHonourable}%), ${s.outOfReach} out of reach`);
  }
  return lines.join('\n');
}

function main(argv) {
  const args = argv.slice(2);
  const asJson = args.includes('--json');
  const targets = args.filter(a => !a.startsWith('--'));
  if (!targets.length) {
    console.error('usage: survey.js <dir-or-jar>... [--json]');
    process.exit(2);
  }
  const rows = collect(targets);
  if (asJson) console.log(JSON.stringify({ rows, summary: summary(rows) }, null, 1));
  else console.log(render(rows));
}

if (require.main === module) main(process.argv);

module.exports = { surveyJar, collect, summary, render };
