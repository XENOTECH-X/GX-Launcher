#!/usr/bin/env node
/* mod2efi — turn a Fabric/Forge mod jar into an EFI (EaglerForge) port scaffold.

   Usage:
     node tools/mod2efi/cli.js path/to/mod.jar [--out DIR] [--json]

   Writes, into DIR (default: ./mod2efi-<id>):
     mod.js          the ModAPI scaffold, ready to drop into mods/<id>/mod.js
     report.md       what the jar patches, what it would take, what blocks it
     port-brief.md   the same as a work order (feed it to whoever writes the port)
*/

const fs = require('fs');
const path = require('path');
const zip = require('./lib/zip');
const { analyze } = require('./lib/analyze');
const emit = require('./lib/emit');

function arg(argv, name, fallback) {
  const i = argv.indexOf('--' + name);
  return i !== -1 && argv[i + 1] ? argv[i + 1] : fallback;
}

function main(argv) {
  const jarPath = argv.find(a => !a.startsWith('--') && !a.endsWith('.json'));
  if (!jarPath) {
    console.error('usage: node tools/mod2efi/cli.js <mod.jar> [--out DIR] [--json] [--quiet]');
    return 2;
  }
  if (!fs.existsSync(jarPath)) {
    console.error('no such file: ' + jarPath);
    return 2;
  }

  const files = zip.readAll(fs.readFileSync(jarPath));
  const analysis = analyze(files);
  const sourceName = path.basename(jarPath);
  const outDir = arg(argv, 'out', path.join('mod2efi-' + (analysis.metadata.id || 'mod')));

  if (argv.indexOf('--json') !== -1) {
    process.stdout.write(JSON.stringify({ source: sourceName, analysis }, null, 2) + '\n');
    return 0;
  }

  fs.mkdirSync(outDir, { recursive: true });
  const modJs = emit.modJs(analysis, sourceName);
  fs.writeFileSync(path.join(outDir, 'mod.js'), modJs);
  fs.writeFileSync(path.join(outDir, 'report.md'), emit.reportMd(analysis, sourceName));
  fs.writeFileSync(path.join(outDir, 'port-brief.md'), emit.briefMd(analysis, sourceName));

  if (argv.indexOf('--quiet') === -1) {
    const a = analysis;
    console.log('');
    console.log('  ' + (a.metadata.name || a.metadata.id || sourceName));
    console.log('  ' + (a.metadata.loader || 'unknown') + ' mod, ' + a.classCount + ' classes, '
      + a.mixinCount + ' mixin class' + (a.mixinCount === 1 ? '' : 'es'));
    console.log('  verdict: ' + a.verdict.toUpperCase()
      + (a.blockers.length ? '  (' + a.blockers.map(b => b.kind).join(', ') + ')' : ''));
    if (a.events.length) console.log('  events: ' + a.events.join(', '));
    const missed = a.translation.unsupported.filter(u => !/no bytecode/.test(u.reason));
    if (missed.length) console.log('  bodies not translated: ' + missed.length + ' (see report.md)');
    if (a.decodeProblems && a.decodeProblems.length) {
      console.log('  decode problems: ' + a.decodeProblems.length + ' (see report.md)');
      a.decodeProblems.slice(0, 6).forEach(p =>
        console.log('    ' + p.cls + '#' + p.method + ' @pc ' + p.pc + ' — ' + p.what + ' [' + p.near + ']'));
    }
    if (a.internalErrors && a.internalErrors.length) {
      console.log('  converter errors: ' + a.internalErrors.length + ' — these are converter bugs:');
      a.internalErrors.slice(0, 10).forEach(e => console.log('    ' + e.cls + '#' + e.method + ' — ' + e.message));
    }
    if (a.cautions && a.cautions.length) {
      console.log('  cautions: ' + a.cautions.map(c => c.kind).join(', '));
    }
    console.log('');
    console.log('  wrote ' + path.join(outDir, 'mod.js'));
    console.log('        ' + path.join(outDir, 'report.md'));
    console.log('        ' + path.join(outDir, 'port-brief.md'));
    console.log('');
    console.log('  Next: read report.md, then fill in the TODOs in mod.js.');
    console.log('  Drop it in as mods/<id>/mod.js and enable it in the EFI mod menu.');
    console.log('');
  }
  return 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { main };
