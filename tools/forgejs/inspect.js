#!/usr/bin/env node
/* node tools/forgejs/inspect.js <jar> [--json]
 *
 * Prints the contract of a Forge jar: what it is, what it registers, and every
 * symbol it needs. Node-only wrapper — the reading itself is browser-safe
 * (tools/forgejs/contract.js). */
const fs = require('fs');
const path = require('path');
const zip = require('../mod2efi/lib/zip');
const { contract, render } = require('./contract');

const args = process.argv.slice(2);
const jar = args.find(a => !a.startsWith('--'));
if (!jar) {
  console.error('usage: node tools/forgejs/inspect.js <jar> [--json]');
  process.exit(2);
}

(async () => {
  const bytes = fs.readFileSync(jar);
  const files = zip.readAll(bytes);
  /* simulate the page: hand the contract Uint8Arrays, not the Node Buffers the
     zip reader produced */
  const plain = new Map();
  [...files.keys()].forEach(n => {
    const b = files.get(n);
    plain.set(n, new Uint8Array(b.buffer, b.byteOffset, b.byteLength));
  });
  const c = contract(plain);
  if (args.includes('--json')) console.log(JSON.stringify(c, null, 2));
  else console.log(render(c, path.basename(jar)));
})().catch(e => {
  console.error('failed: ' + e.message);
  process.exit(1);
});
