#!/usr/bin/env node
/* Does names.json describe this bundle?
 *
 *     node tools/fabricjs/names/verify.js out/names.json out/client.html
 *
 * A name table is only useful if it is the table of the file it ships next to: the loader will
 * call nmc_Minecraft, and if the build named that class something else the call goes nowhere.
 * So every alias is looked for in the bundle as a whole identifier — one pass, one Set, no
 * per-alias search over 45 MB.
 *
 * Exits 1 when a class alias is missing (the table is wrong, do not ship it), 0 otherwise.
 * Missing method and field aliases are reported but allowed: TeaVM drops members it inlines or
 * proves unreachable, and the client is the authority on what exists.
 */
'use strict';

const fs = require('fs');

function readJson(path) {
  return JSON.parse(fs.readFileSync(path, 'utf8'));
}

/** Every identifier in the bundle, as a Set: [A-Za-z_$][A-Za-z0-9_$]* */
function identifiers(source) {
  const found = new Set();
  const re = /[A-Za-z_$][A-Za-z0-9_$]*/g;
  let m;
  while ((m = re.exec(source)) !== null) found.add(m[0]);
  return found;
}

function main(argv) {
  const [namesPath, bundlePath] = argv.slice(2);
  if (!namesPath || !bundlePath) {
    console.error('usage: verify.js names.json client.html');
    process.exit(2);
  }

  const names = readJson(namesPath);
  const source = fs.readFileSync(bundlePath, 'utf8');
  const present = identifiers(source);

  const report = [];
  let missingClasses = 0;

  const check = (section, fatal) => {
    const table = names[section] || {};
    let missing = 0;
    const examples = [];
    for (const [symbol, alias] of Object.entries(table)) {
      if (present.has(alias)) continue;
      missing++;
      if (examples.length < 5) examples.push(`${symbol} -> ${alias}`);
    }
    if (fatal) missingClasses = missing;
    report.push(`${section}: ${Object.keys(table).length - missing}/${Object.keys(table).length} present`);
    if (missing) report.push(`  missing ${missing}${examples.length ? ` (e.g. ${examples.join(', ')})` : ''}`);
    return missing;
  };

  const classes = check('classes', true);
  for (const section of ['classInit', 'functions', 'instanceMethods', 'staticMethods', 'instanceFields', 'staticFields']) {
    check(section, false);
  }

  console.log(report.join('\n'));

  if (!Object.keys(names.classes || {}).length) {
    console.error('names.json has no classes — nothing was recorded');
    process.exit(1);
  }
  if (classes) {
    console.error(`\n${classes} class aliases are not in ${bundlePath}: this table belongs to a different build`);
    process.exit(1);
  }
  console.log(`\nok: ${bundlePath} is the build ${namesPath} describes`);
}

if (require.main === module) main(process.argv);

module.exports = { identifiers };
