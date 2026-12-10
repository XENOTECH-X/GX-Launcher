#!/usr/bin/env node
/* Reads a jar and reports how well it decodes and translates — without trying
 * to make a mod out of it.
 *
 *   node tools/mod2efi/audit.js <jar>
 *
 * Two different questions, deliberately kept apart:
 *
 *   decode     did the class files parse, and did every instruction walk end
 *              where it should? Anything else is a bug in this tool.
 *   translate  of the methods that decoded, how many turn into JavaScript, and
 *              for the rest, which features are missing.
 *
 * The point is to be able to run the same measurement over any jar instead of
 * guessing which one is representative. `vnu.jar` (npm: vnu-jar, 9,552 classes,
 * 2.08M instructions) is the corpus the decoder is checked against; see
 * README.md.
 */

const fs = require('fs');
const path = require('path');
const zip = require('./lib/zip');
const cf = require('./lib/classfile');
const { translate, argCount } = require('./lib/translate');

function audit(files) {
  const report = {
    classes: 0, parsed: 0, parseFailures: [], methods: 0, instructions: 0,
    decodeProblems: [], translated: 0, skipped: 0, threw: [], reasons: []
  };
  const reasons = new Map();

  for (const [name, buf] of files) {
    if (!name.endsWith('.class')) continue;
    report.classes++;
    let cls;
    try {
      cls = cf.parse(buf);
    } catch (e) {
      report.parseFailures.push({ name, message: e.message });
      continue;
    }
    report.parsed++;
    for (const m of cls.methods) {
      if (!m.insns || !m.insns.length) continue;
      report.methods++;
      report.instructions += m.insns.length;
      if (m.insns.problems) {
        m.insns.problems.forEach(p => report.decodeProblems.push({
          cls: cls.name, method: m.name, pc: p.pc, what: p.what, near: p.near
        }));
      }
      const isStatic = (m.access & 0x0008) !== 0;
      const args = [];
      for (let i = 0; i < argCount(m.desc); i++) args.push('arguments[' + i + ']');
      let t;
      try {
        t = translate(m, { isStatic, args, selfParam: 'self' });
      } catch (e) {
        report.threw.push({ cls: cls.name, method: m.name, message: e.message });
        report.skipped++;
        continue;
      }
      if (t.ok) { report.translated++; continue; }
      report.skipped++;
      t.unsupported.forEach(u => reasons.set(u, (reasons.get(u) || 0) + 1));
    }
  }

  report.reasons = [...reasons.entries()].sort((a, b) => b[1] - a[1]);
  return report;
}

function main(argv) {
  const jar = argv[2];
  if (!jar) {
    console.error('usage: node tools/mod2efi/audit.js <jar>');
    process.exit(2);
  }
  const files = zip.readAll(fs.readFileSync(jar));
  const r = audit(files);
  const pct = n => (100 * n / (r.methods || 1)).toFixed(1) + '%';

  console.log('');
  console.log('  ' + path.basename(jar));
  console.log('  ' + r.classes + ' classes, ' + r.parsed + ' parsed, '
    + r.methods + ' methods, ' + r.instructions + ' instructions');
  console.log('');

  const clean = r.parseFailures.length === 0 && r.decodeProblems.length === 0 && r.threw.length === 0;
  console.log('  decode: ' + (clean ? 'clean' : 'PROBLEMS — these are bugs in mod2efi'));
  r.parseFailures.slice(0, 10).forEach(f => console.log('    class failed to parse: ' + f.name + ' — ' + f.message));
  r.decodeProblems.slice(0, 10).forEach(p =>
    console.log('    desync: ' + p.cls + '#' + p.method + ' @' + p.pc + ' — ' + p.what + ' [' + p.near + ']'));
  r.threw.slice(0, 10).forEach(t => console.log('    translator crashed: ' + t.cls + '#' + t.method + ' — ' + t.message));
  console.log('');

  console.log('  translate: ' + r.translated + ' of ' + r.methods + ' methods (' + pct(r.translated) + ')');
  r.reasons.slice(0, 12).forEach(([why, n]) =>
    console.log('    ' + String(n).padStart(6) + '  ' + pct(n).padStart(6) + '  ' + why));
  console.log('');

  /* a nonzero exit means the tool has a bug, not that the jar has features */
  process.exit(clean ? 0 : 1);
}

if (require.main === module) main(process.argv);

module.exports = { audit };
