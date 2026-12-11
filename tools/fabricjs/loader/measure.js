#!/usr/bin/env node
/* What the jars in this repository can actually do against a build's own table and sidecar.
 *
 *   node tools/fabricjs/loader/measure.js --names out/names.json --spans out/spans.tsv *.jar
 *
 * This is the same reading `contract.js` does, run against the artifacts a real build produced
 * rather than against an empty table: which of a jar's mixin handlers can be wrapped, which have a
 * marked call site in the client that a splice can reach, which accessors the table answers, and
 * which fabric-api members are served. Every number here is measured, and a jar that cannot run
 * says so with the reason rather than being left out.
 *
 * It is meant to be run where the artifacts are — inside the workflow that downloads them — so
 * the report is a file somebody can read, not a log line that scrolls past.
 */

const fs = require('fs');
const path = require('path');
const jar = require('./jar');
const contract = require('./contract');
const survey = require('./survey');
const spans = require('./spans');
const accessors = require('../runtime/accessors');
const derived = require('../runtime/derived');
const served = require('../runtime/served');
const runtime = require('../runtime/index');

function main(argv) {
  const args = argv.slice(2);
  const value = flag => {
    const at = args.indexOf(flag);
    return at >= 0 ? args[at + 1] : null;
  };
  const namesPath = value('--names');
  const spansPath = value('--spans');
  const out = value('--out');
  const jars = args.filter((a, i) => !a.startsWith('--') &&
    a !== namesPath && a !== spansPath && a !== out);

  if (!jars.length) {
    console.error('usage: measure.js --names <names.json> [--spans <spans.tsv>] [--out report.txt] <jar>...');
    process.exit(2);
  }

  const names = namesPath && fs.existsSync(namesPath) ? JSON.parse(fs.readFileSync(namesPath, 'utf8')) : null;
  /* the source-derived layer, so a member the table lost can be asked about too: the answer is
   * either a body the runtime can run, or nothing decidable — both are measurements */
  const sourceLayer = names ? derived.createDerived({
    table: require('../runtime/derived-data'), names, client: null
  }) : null;
  const sidecar = spansPath && fs.existsSync(spansPath) ? spans.fromTsv(fs.readFileSync(spansPath, 'utf8')) : null;

  const lines = [];
  lines.push('# measured against this build');
  lines.push('');
  lines.push(`names table: ${names ? `${Object.keys(names.classes || {}).length} classes, ` +
    `${Object.keys(names.instanceMethods || {}).length} instance methods, ` +
    `${Object.keys(names.staticMethods || {}).length} static methods` : 'none'}`);
  lines.push(`sidecar: ${sidecar ? `${sidecar.sites.size} marked call sites` : 'none — a call-site handler cannot be located without it'}`);
  if (names && names.mc) lines.push(`build: ${names.mc}${names.source ? ` (${names.source})` : ''}`);
  lines.push('');

  const rows = [];
  for (const file of jars) {
    const name = path.basename(file);
    let files;
    try { files = jar.read(fs.readFileSync(file)); } catch (e) {
      lines.push(`## ${name}`);
      lines.push(`not a jar this reader understands: ${e.message}`);
      lines.push('');
      continue;
    }

    const report = contract.contract(files, { file: name, names, spans: sidecar });
    lines.push(`## ${name}`);
    String(contract.render(report)).split('\n').forEach(line => lines.push(line));

    /* The unresolved list says what the table does not have. The question after it is whether the
     * client has that member under another spelling: a mod built against a slightly different
     * snapshot calls `blit(a,b,c,...)` and the client has an overload with one more int. So for
     * every unresolved member of the client, the table's own keys that share its name are printed.
     * Either there are some, or the client has no method of that name at all — both are answers. */
    if (names && report.unresolved) {
      const near = [];
      const look = (list, bucket, kind) => (list || []).forEach(entry => {
        const m = /^([^#]+)#([^(\s]+)\s*(\(.*)?$/.exec(entry);
        if (!m) return;
        const owner = m[1];
        const name = m[2];
        if (!/^net\.minecraft\.|^com\.mojang\./.test(owner)) return;
        const keys = Object.keys(names[bucket] || {}).filter(k => k.startsWith(name + '('));
        if (keys.length) {
          near.push(`${kind} ${owner}#${name}: the table has ${keys.slice(0, 3).join(', ')}${keys.length > 3 ? `, +${keys.length - 3}` : ''}`);
          return;
        }
        /* a getter or a setter the client never calls is inlined away by TeaVM, so there is no
         * method to call — but the field it reads or writes may still be in the table, and a shim
         * that reads that field is the difference between "impossible" and "a table entry". */
        const bare = name.replace(/^(get|set|is)/, '');
        const field = Object.keys(names.instanceFields || {})
          .filter(k => k.split(':')[0].toLowerCase() === bare.toLowerCase());
        near.push(field.length
          ? `${kind} ${owner}#${name}: no method, but the table has the field ${field.slice(0, 2).join(', ')} — a shim could ${/^set/.test(name) ? 'write' : 'read'} it`
          : `${kind} ${owner}#${name}: the table has no method or field of that name at all`);
      });
      look(report.unresolved.methods, 'instanceMethods', 'method');
      look(report.unresolved.methods, 'staticMethods', 'static');
      const unique = [...new Set(near)];
      if (unique.length) {
        lines.push('near misses (what the table has under the same name):');
        unique.forEach(line => lines.push(`  ${line}`));
      }
    }

    /* What the source says about the members the table lost. This is the difference between a
     * member the client cannot answer and a member nobody named: `Hud.getGuiTicks()` is
     * `return this.tickCount;`, which the runtime can run without the client having a method. */
    if (sourceLayer && report.unresolved) {
      const answered = [];
      const nothing = [];
      for (const entry of report.unresolved.methods || []) {
        const m = /^([^#]+)#([^(\s]+)\s*(\(.*)?$/.exec(entry);
        if (!m) continue;
        const owner = m[1].replace(/\./g, '/');
        const name = m[2];
        const arity = derived.descriptorArity(m[3] || '');
        const found = sourceLayer.bodyFor(owner, name, arity == null ? 0 : arity);
        const line = `${m[1]}#${name}${m[3] || ''}`;
        /* a member the runtime writes itself does not need a body anywhere: log4j is served */
        const hand = served.ENTRIES.find(e => e.owner.replace(/\//g, '.') === m[1] && e.name === name &&
          (arity == null || e.arity === arity));
        if (!found && hand) {
          answered.push(`${m[1]}#${name}${m[3] || ''} — served by hand: ${hand.what}`);
          continue;
        }
        if (found) {
          const shape = found.body.op === 'get' ? `read ${found.owner.split('/').pop()}#${found.body.field}`
            : found.body.op === 'set' ? `write ${found.body.field}`
              : `call ${found.body.name}/${found.body.args.length}`;
          answered.push(`${line} — ${shape}`);
        } else {
          nothing.push(line);
        }
      }
      if (answered.length || nothing.length) {
        lines.push('');
        lines.push(`answered: ${answered.length} of ${answered.length + nothing.length} unresolved client ` +
          'methods — a body the source decides outright, or a member the runtime writes itself');
        answered.forEach(line => lines.push(`  answered  ${line}`));
        nothing.forEach(line => lines.push(`  no body   ${line}`));
      }
    }

    /* What actually happens when the loader is handed this jar. Not a verdict and not a dry run
     * in the abstract: the runtime runs, every site is bound, and the failures are the sites it
     * could not bind — which is exactly what a person sees when they pick the jar. */
    if (names) {
      /* The loader needs a window to look classes up on. There is no client in this workflow, so
       * hand it one that answers every alias with an empty class: what binds here is what binds
       * in the page against the same table. Without this, `client.instanceMethod` is undefined and
       * every JDK member is "not an instance method" — a number that measures nothing. */
      const stub = new Proxy({}, {
        get(target, key) {
          if (typeof key !== 'string') return undefined;
          if (!(key in target)) target[key] = function () {};
          return target[key];
        },
        has: () => true
      });
      let attempt;
      try {
        attempt = runtime.load(files, { names, global: stub, log: () => {} });
      } catch (e) {
        attempt = { ok: false, errors: [`the loader threw: ${e.message}`], count: {} };
      }
      const errs = attempt.errors || [];
      lines.push('');
      lines.push(`load: ${attempt.ok ? 'prepared' : 'refused'} — ${(attempt.count || {}).sites || 0} site(s) unbound, ` +
        `${errs.length} error line(s)`);
      /* which members the unbound sites are actually about. A count of 1172 says nothing on its
       * own; "1172, and 900 of them are java.util" says where the work is. */
      const byOwner = new Map();
      const byFamily = new Map();
      const byMember = new Map();
      for (const line of errs) {
        const m = /^cannot (?:bind|translate) ([^\s]+?)\.([A-Za-z_$][\w$]*)(?:\(|\/|<)/.exec(line);
        if (!m) continue;
        const owner = m[1];
        byOwner.set(owner, (byOwner.get(owner) || 0) + 1);
        const family = owner.split(/[./]/).slice(0, 2).join('/').replace(/^net\/minecraft$/, 'net.minecraft')
          .replace(/^net\/fabricmc$/, 'net.fabricmc');
        byFamily.set(family, (byFamily.get(family) || 0) + 1);
      }
      for (const line of errs) {
        const m = /^cannot bind ([^:\s]+)/.exec(line);
        if (!m) continue;
        byMember.set(m[1], (byMember.get(m[1]) || 0) + 1);
      }
      const top = [...byFamily].sort((a, b) => b[1] - a[1]).slice(0, 6);
      if (top.length) lines.push('  by family: ' + top.map(([k, n]) => `${k} ${n}`).join(', '));
      /* the exact members, so the next shim is chosen from data and not from a hunch */
      const members = [...byMember].sort((a, b) => b[1] - a[1]).slice(0, 12);
      if (members.length) lines.push('  busiest members: ' + members.map(([k, n]) => `${k} ×${n}`).join(', '));
      /* For the twelve busiest, does the table have that member under *any* descriptor? A miss here
       * is not a binding bug to fix: it is a member the runtime has to carry itself. */
      const shape = [...byMember].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([member, n]) => {
        const dot = member.lastIndexOf('.');
        const name = member.slice(dot + 1).replace(/\(.*$/, '');
        const bucket = /^[a-z]+\./.test(member) || member.includes('/')
          ? (name === name.toUpperCase() ? 'staticMethods' : null) : null;
        const keys = Object.keys(names.instanceMethods || {}).filter(k => k.startsWith(`${name}(`));
        const statics = Object.keys(names.staticMethods || {}).filter(k => k.endsWith(`#${name}(`) || k.startsWith(`${name}(`));
        const all = [...keys, ...statics].slice(0, 3);
        void bucket;
        /* why the busiest one specifically failed: the sentence the binder gave */
        const why = (errs.find(line => line.startsWith(`cannot bind ${member}`)) || '')
          .replace(/^cannot bind [^:]*: /, '').slice(0, 150);
        /* the raw evidence: is the descriptor's name in the table, and is the class? A "yes" and a
         * refusal in the same line means the lookup key is spelled differently than assumed. */
        const md = /[.#]([A-Za-z_$][\w$]*)(\(.*)$/.exec(member);
        const dotOwner = member.slice(0, member.search(/[A-Za-z_$][\w$]*\(/)).replace(/\/$/, '');
        const raw = md ? `raw instanceMethods['${md[1]}${md[2]}'] = ${JSON.stringify((names.instanceMethods || {})[`${md[1]}${md[2]}`])}` : '';
        const cls = dotOwner ? `classes['${dotOwner.replace(/\//g, '.')}'] = ${JSON.stringify((names.classes || {})[dotOwner.replace(/\//g, '.')])}` : '';
        return `${name} ×${n}: ${all.length ? `table has ${all.join(', ')}` : `the table has no ${name}(…) at all`}` +
          (why ? ` | ${why}` : '') + (raw ? ` | ${raw}` : '') + (cls ? ` | ${cls}` : '');
      });
      if (shape.length) shape.forEach(line => lines.push(`  ${line}`));
      /* every distinct unbound member, so the next fix is chosen from the whole list */
      const all = [...byMember].sort((a, b) => b[1] - a[1]);
      if (all.length > 12) {
        lines.push('  all unbound members:');
        all.slice(0, 140).forEach(([k, n]) => lines.push(`    ${k}  ×${n}`));
        if (all.length > 140) lines.push(`    … ${all.length - 140} more`);
      }
      const owners = [...byOwner].sort((a, b) => b[1] - a[1]).slice(0, 8);
      if (owners.length) lines.push('  busiest: ' + owners.map(([k, n]) => `${k.split('/').pop()} ${n}`).join(', '));
      errs.slice(0, 6).forEach(line => lines.push(`  ${line}`));
      if (errs.length > 6) lines.push(`  … ${errs.length - 6} more, listed above`);
    }

    /* the accessor plan is stated on its own, because "mapped" is the number that decides whether
     * a mod's custom content can reach its own members */
    if (names && report.accessors && report.accessors.length) {
      const plan = accessors.plan(report.accessors, names);
      accessors.render(plan).forEach(line => lines.push(line));
    }
    lines.push('');

    rows.push({ file, name, report });
  }

  /* the summary a person reads first */
  const summary = ['## summary', ''];
  rows.forEach(({ name, report }) => {
    const handlers = report.mixins ? report.mixins.handlers.length : 0;
    const spliced = report.spliced ? report.spliced.length : 0;
    const ok = handlers - (report.mixins ? report.mixins.blocked : 0) + spliced;
    const fab = report.fabric || null;
    summary.push(`${name}: ${handlers} handlers — ${Math.min(ok, handlers)} honourable` +
      (spliced ? ` (${spliced} by splicing a marked call)` : '') +
      (fab ? `; fabric-api ${fab.served}/${fab.members} served` : ''));
  });

  const text = lines.concat(summary).join('\n') + '\n';
  if (out) {
    fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    fs.writeFileSync(out, text);
    console.log(`measured ${rows.length} jars -> ${out}`);
  } else {
    console.log(text);
  }

  /* the survey is the other half: it says how the repo as a whole looks, with the table in hand */
  if (names) {
    const surveyed = survey.render(survey.collect(jars, names));
    if (out) fs.appendFileSync(out, '\n' + surveyed + '\n');
  }
}

if (require.main === module) main(process.argv);

module.exports = { main };
