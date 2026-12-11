#!/usr/bin/env node
/* How much of a jar folder can FabricJS honour?
 *
 *   node tools/fabricjs/loader/survey.js mods/            # a folder of jars
 *   node tools/fabricjs/loader/survey.js a.jar b.jar
 *   node tools/fabricjs/loader/survey.js mods/ --json
 *   node tools/fabricjs/loader/survey.js mods/ --names names.json   # with @Accessor mapping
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
const { parse } = require('../../mod2efi/lib/classfile');
const fabricApi = require('../runtime/fabric');
const accessors = require('../runtime/accessors');

/* the binder asks for owners the way Java writes them, and the mixin reader gives them that way */
const dot = name => String(name || '').replace(/\//g, '.');

/* What the jar asks of fabric-api, counted the way everything else here is counted: a member
 * is either answered by the runtime or refused by it, and the survey says which. A jar that
 * never touches fabric-api gets nothing here, because a zero would read as a measurement. */
function fabricUse(files) {
  const own = new Set([...files.keys()].filter(n => n.endsWith('.class'))
    .map(n => n.slice(0, -6).replace(/\//g, '.')));
  const members = new Set();
  const mine = ref => own.has(String(ref).split('#')[0]);
  for (const [name, buf] of files) {
    if (!name.endsWith('.class') || name.startsWith('META-INF/versions/')) continue;
    let parsed;
    try { parsed = parse(buf); } catch (e) { continue; }
    /* a jar that contains the API calls its own classes, and that is not a mod reaching into
     * fabric-api: the question is what a jar needs from something it does not ship */
    parsed.refs.methods.forEach(ref => { if (/^net\.fabricmc\./.test(ref) && !mine(ref)) members.add(ref); });
    parsed.refs.fields.forEach(ref => { if (/^net\.fabricmc\./.test(ref) && !mine(ref)) members.add(ref); });
  }
  if (!members.size) return null;
  const audit = fabricApi.createSurface().audit([...members].sort());
  return {
    members: members.size,
    served: audit.served.length,
    pending: audit.pending.length,
    refused: audit.refused.length,
    unknown: audit.unknown.length
  };
}

function surveyJar(file, names) {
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
      handlers: 0, ok: 0, blocked: 0, classes: [...files.keys()].filter(n => n.endsWith('.class')).length,
      fabric: fabricUse(files)
    };
  }
  const mx = mixins.read(files, m.mod.mixins);
  /* with a name table in hand, an @Accessor or @Invoker is no longer out of reach: it is a
   * member the table either carries or does not. Without one, those stay blocked, which is the
   * resting state of a fresh checkout and is reported as such rather than assumed away. */
  const plan = names ? accessors.plan(mx.accessors, names) : null;
  const mapped = plan ? plan.calls : null;
  const stillBlocked = mx.handlers.filter(h => {
    if (h.ok) return false;
    if (!mapped) return true;
    return !mapped.has(`${dot(h.mixin)}#${h.method}${h.desc}`);
  });
  const bucket = !mx.handlers.length ? 'additive' : stillBlocked.length ? 'blocked' : 'wrappable';
  return {
    file: path.basename(file),
    id: m.mod.id,
    bucket,
    handlers: mx.handlers.length,
    ok: mx.handlers.length - stillBlocked.length,
    blocked: stillBlocked.length,
    accessors: mx.accessors.length
      ? { declared: mx.accessors.length, mapped: plan ? plan.calls.size : 0,
          refused: plan ? plan.refused.length : mx.accessors.length }
      : null,
    classes: [...files.keys()].filter(n => n.endsWith('.class')).length,
    fabric: fabricUse(files),
    why: bucket === 'blocked' ? stillBlocked.slice(0, 2).map(h => h.injector).join(', ') : ''
  };
}

function collect(targets, names) {
  const out = [];
  targets.forEach(t => {
    const st = fs.statSync(t);
    if (st.isDirectory()) {
      fs.readdirSync(t).filter(f => f.endsWith('.jar')).sort()
        .forEach(f => out.push(surveyJar(path.join(t, f), names)));
    } else if (t.endsWith('.jar')) {
      out.push(surveyJar(t, names));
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
    fabricMembers: rows.reduce((n, r) => n + (r.fabric ? r.fabric.members : 0), 0),
    fabricServed: rows.reduce((n, r) => n + (r.fabric ? r.fabric.served : 0), 0),
    fabricPending: rows.reduce((n, r) => n + (r.fabric ? r.fabric.pending : 0), 0),
    fabricRefused: rows.reduce((n, r) => n + (r.fabric ? r.fabric.refused + r.fabric.unknown : 0), 0),
    accessorsDeclared: rows.reduce((n, r) => n + (r.accessors ? r.accessors.declared : 0), 0),
    accessorsMapped: rows.reduce((n, r) => n + (r.accessors ? r.accessors.mapped : 0), 0),
    honourable: ok,
    outOfReach: blocked,
    shareHonourable: handlers ? Math.round((ok / handlers) * 100) : 0,
    loadableJars: count('additive') + count('wrappable')
  };
}

function render(rows) {
  const width = Math.max(4, ...rows.map(r => r.file.length));
  const lines = rows.map(r => {
    const tally = (r.handlers ? `${r.ok}/${r.handlers} ok` : '-') +
      (r.accessors ? ` (${r.accessors.mapped}/${r.accessors.declared} accessors)` : '');
    const parts = [
      r.fabric && r.fabric.pending ? `${r.fabric.pending} pending` : '',
      r.fabric && r.fabric.refused ? `${r.fabric.refused} refused` : '',
      r.fabric && r.fabric.unknown ? `${r.fabric.unknown} not known` : ''
    ].filter(Boolean);
    const fabric = r.fabric ? `  fabric api ${r.fabric.served}/${r.fabric.members}` +
      (parts.length ? ` (${parts.join(', ')})` : '') : '';
    return `${r.file.padEnd(width)}  ${r.bucket.padEnd(9)}  ${tally.padEnd(10)}${fabric}` +
      (r.why ? `  ${r.why}` : '');
  });
  const s = summary(rows);
  lines.push('');
  lines.push(`${s.jars} jars: ${s.loadableJars} loadable (${s.additive} additive, ${s.wrappable} wrappable), ` +
    `${s.blocked} blocked, ${s.library} libraries, ${s.refused} refused`);
  if (s.handlers) {
    lines.push(`${s.handlers} mixin handlers: ${s.honourable} honourable (${s.shareHonourable}%), ${s.outOfReach} out of reach`);
  }
  if (s.accessorsDeclared) {
    lines.push(`${s.accessorsDeclared} accessors: ${s.accessorsMapped} mapped against this table` +
      (s.accessorsMapped < s.accessorsDeclared ? `, ${s.accessorsDeclared - s.accessorsMapped} refused` : ''));
  }
  if (s.fabricMembers) {
    lines.push(`${s.fabricMembers} fabric-api members named: ${s.fabricServed} served, ` +
      `${s.fabricPending} pending, ${s.fabricRefused} refused or not known`);
  }
  return lines.join('\n');
}

function main(argv) {
  const args = argv.slice(2);
  const asJson = args.includes('--json');
  const at = args.indexOf('--names');
  const namesPath = at >= 0 ? args[at + 1] : null;
  const targets = args.filter((a, i) => !a.startsWith('--') && (at < 0 || i !== at + 1));
  if (!targets.length) {
    console.error('usage: survey.js <dir-or-jar>... [--json] [--names names.json]');
    process.exit(2);
  }
  const names = namesPath ? JSON.parse(fs.readFileSync(namesPath, 'utf8')) : null;
  const rows = collect(targets, names);
  if (asJson) console.log(JSON.stringify({ rows, summary: summary(rows) }, null, 1));
  else console.log(render(rows));
}

if (require.main === module) main(process.argv);

module.exports = { surveyJar, collect, summary, render };
