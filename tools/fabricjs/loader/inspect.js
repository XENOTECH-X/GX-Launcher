#!/usr/bin/env node
/* What does this Fabric jar need?
 *
 *   node tools/fabricjs/loader/inspect.js mods/modmenu-20.0.3.jar
 *   node tools/fabricjs/loader/inspect.js mod.jar --names names.json
 *   node tools/fabricjs/loader/inspect.js mod.jar --spans spans.tsv [--client client.html]
 *   node tools/fabricjs/loader/inspect.js mod.jar --json > contract.json
 *
 * Without --names it states the contract (entrypoints, mixins, every symbol the
 * bytecode names). With --names it also says which of those exist in that client,
 * so "will this load" is a fact about a file rather than an opinion. With --spans it
 * also counts the call-site handlers that a marked client can be spliced at, which is
 * the difference between "out of reach" and "needs the client we just built".
 */

const fs = require('fs');
const path = require('path');
const jar = require('./jar');
const { contract, render } = require('./contract');
const { read: readMod } = require('./mod');
const spans = require('./spans');

function main(argv) {
  const args = argv.slice(2);
  const file = args.find(a => !a.startsWith('--'));
  const namesAt = args.indexOf('--names');
  const namesPath = namesAt >= 0 ? args[namesAt + 1] : null;
  const asJson = args.includes('--json');
  const spansAt = args.indexOf('--spans');
  const spansPath = spansAt >= 0 ? args[spansAt + 1] : null;
  const clientAt = args.indexOf('--client');
  const clientPath = clientAt >= 0 ? args[clientAt + 1] : null;

  if (!file) {
    console.error('usage: inspect.js <mod.jar> [--names names.json] [--spans spans.tsv] [--client client.html] [--json]');
    process.exit(2);
  }

  const files = jar.read(fs.readFileSync(file));
  const names = namesPath ? JSON.parse(fs.readFileSync(namesPath, 'utf8')) : null;
  const sites = spansPath ? spans.fromTsv(fs.readFileSync(spansPath, 'utf8')) : null;

  /* a sidecar that names calls the client does not carry is a warning, not a verdict:
   * it means the client was rebuilt after the table was written */
  if (sites && clientPath) {
    const checked = spans.check(fs.readFileSync(clientPath, 'utf8'));
    if (!checked.ok) {
      console.error(`the client carries no usable markers: ${checked.error || 'none found'}`);
      process.exit(1);
    }
  }
  const report = contract(files, { names, spans: sites });

  if (asJson) {
    console.log(JSON.stringify(report, (k, v) => (v instanceof Set ? [...v] : v), 1));
  } else {
    console.log(render(report));
  }

  /* Nothing here runs a mod, so "refused" is the only failing verdict: the others
   * are statements about work still to do, and a report is not a gate. */
  if (report.verdict === 'refused') process.exit(1);

  /* Nested jars: Fabric API ships its modules inside one jar, so say what is in
   * there rather than pretending the outer jar is all there is. */
  if (!asJson) {
    const inner = jar.nested(files);
    if (inner.length) {
      console.log(`\nnested jars (${inner.length}):`);
      inner.forEach(n => {
        if (n.error) { console.log(`  ${n.name}: unreadable (${n.error})`); return; }
        const m = readMod(n.files);
        console.log(`  ${n.name}: ${m.mod ? m.mod.id + ' ' + m.mod.version : 'no fabric.mod.json'}`);
      });
    }
  }
}

if (require.main === module) main(process.argv);

module.exports = { main, contract };
