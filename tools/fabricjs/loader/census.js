#!/usr/bin/env node
/* What would the emitter have to support, measured instead of guessed.
 *
 *   node tools/fabricjs/loader/census.js <jar> [class-name-filter...]
 *
 * A jar is only runnable if its bytecode can be translated, and the size of that job is
 * a fact about the instructions that actually appear. This prints them, and — with a
 * filter — the ones a particular class needs, which is how the emitter's next milestone
 * was chosen: Mod Menu's two mixin classes need 38 opcodes, the corpus in this repo needs
 * 152, and the difference is the tail nobody should implement on spec.
 */

const fs = require('fs');
const path = require('path');
const jar = require('./jar');
const bytecode = require('./bytecode');

function classes(target) {
  const out = [];
  const stat = fs.statSync(target);
  const files = stat.isDirectory()
    ? (() => {
        const all = new Map();
        fs.readdirSync(target).filter(f => f.endsWith('.jar')).sort()
          .forEach(f => jar.read(fs.readFileSync(path.join(target, f))).forEach((v, k) => all.set(f + '!' + k, v)));
        return all;
      })()
    : jar.read(fs.readFileSync(target));
  for (const [name, buf] of files) {
    if (!name.endsWith('.class') || name.startsWith('META-INF/')) continue;
    try { out.push(bytecode.parse(buf)); } catch (e) { out.push({ name, error: e.message }); }
  }
  return out;
}

function census(list, filter) {
  const opcodes = new Map();
  const calls = new Map();
  const refused = [];
  let methods = 0;
  let insns = 0;

  for (const cls of list) {
    if (cls.error) { refused.push(cls); continue; }
    const match = !filter || cls.name.includes(filter);
    if (!match) continue;
    for (const method of cls.methods) {
      if (!method.code) continue;
      methods++;
      for (const insn of method.code.insns) {
        insns++;
        opcodes.set(insn.name, (opcodes.get(insn.name) || 0) + 1);
        if (/^invoke/.test(insn.name) && insn.refOwner) {
          const key = `${insn.refOwner.split('/').pop()}.${insn.refName}`;
          calls.set(key, (calls.get(key) || 0) + 1);
        }
      }
    }
  }

  return {
    methods,
    insns,
    opcodes,
    calls,
    refused,
    sorted: [...opcodes.entries()].sort((a, b) => b[1] - a[1])
  };
}

function render(result, label) {
  const lines = [];
  lines.push(`${label}: ${result.methods} methods, ${result.insns} instructions, ${result.opcodes.size} distinct opcodes`);
  lines.push(`  ${result.sorted.map(([op, n]) => `${op}(${n})`).join(' ')}`);
  if (result.calls.size) {
    const top = [...result.calls.entries()].sort((a, b) => b[1] - a[1]);
    lines.push(`  calls into ${result.calls.size} methods, most used: ${top.slice(0, 12).map(([k, n]) => `${k}(${n})`).join(' ')}`);
  }
  if (result.refused.length) {
    lines.push(`  could not be decoded: ${result.refused.map(c => c.name).join(', ')}`);
  }
  return lines.join('\n');
}

function main(argv) {
  const args = argv.slice(2);
  if (!args.length) {
    console.error('usage: census.js <jar-or-folder> [class-name-filter]');
    process.exit(2);
  }
  const list = classes(args[0]);
  const filter = args[1] || null;
  const result = census(list, filter);
  console.log(render(result, filter ? `${args[0]} [${filter}]` : args[0]));
  if (result.refused.length) process.exit(1);
}

if (require.main === module) main(process.argv);

module.exports = { classes, census, render };
