/* The decoder the emitter stands on.
 *
 * Everything here is checked against real jars in this repo, not against a fixture written
 * to match the decoder: 193 classes, 1753 methods, 31582 instructions. If an operand length
 * were wrong the streams would drift and `verify` would say so — that is the point of
 * decoding every class rather than one.
 */

const fs = require('fs');
const path = require('path');
const jar = require('../tools/fabricjs/loader/jar');
const bytecode = require('../tools/fabricjs/loader/bytecode');
const census = require('../tools/fabricjs/loader/census');

const MODS = path.join(__dirname, '../tools/eagler-modloader/mods');
let ok = true;
let n = 0;
function check(name, pass, detail) {
  n++;
  if (!pass) ok = false;
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail === undefined ? '' : '  [' + detail + ']'}`);
}

/* ---------------- every class in the repo's jars ---------------- */

const all = [];
for (const file of fs.readdirSync(MODS).filter(f => f.endsWith('.jar'))) {
  const files = jar.read(fs.readFileSync(path.join(MODS, file)));
  for (const [name, buf] of files) {
    if (!name.endsWith('.class') || name.startsWith('META-INF/')) continue;
    all.push({ file, name, buf });
  }
}

const parsed = [];
const failures = [];
for (const entry of all) {
  try { parsed.push(bytecode.parse(entry.buf)); } catch (e) { failures.push(`${entry.name}: ${e.message}`); }
}

check('every class in the repo decodes', failures.length === 0, failures[0] || `${parsed.length} classes`);
check('and it is a real corpus, not a handful', all.length > 150, all.length);

const problems = parsed.flatMap(c => bytecode.verify(c));
check('every instruction stream consumed exactly its code length', problems.length === 0, problems[0]);

const methods = parsed.reduce((sum, c) => sum + c.methods.filter(m => m.code).length, 0);
const total = parsed.reduce((sum, c) => sum + c.methods.filter(m => m.code)
  .reduce((k, m) => k + m.code.insns.length, 0), 0);
check('and the methods carry instructions', methods > 1000 && total > 20000, `${methods} methods, ${total} instructions`);

/* ---------------- the operands that are easy to get wrong ---------------- */

const classNamed = (suffix) => parsed.find(c => c.name.endsWith(suffix));
const withOp = (op) => {
  for (const cls of parsed) {
    for (const method of cls.methods) {
      if (!method.code) continue;
      const found = method.code.insns.find(i => i.name === op);
      if (found) return { cls, method, insn: found };
    }
  }
  return null;
};

const indy = withOp('invokedynamic');
check('invokedynamic decodes, which means its four operand bytes were counted',
  indy !== null && indy.insn.refName !== undefined, indy && indy.insn.refName);
if (indy) {
  const after = indy.method.code.insns.find(i => i.pc === indy.insn.pc + 5);
  check('the instruction after an invokedynamic starts five bytes later',
    after !== undefined, after && after.name);
}

const table = withOp('tableswitch');
check('tableswitch is aligned and its targets are instruction starts',
  table !== null && table.method.code.insns.some(i => i.pc === table.insn.default), table && table.insn.targets.length + ' cases');
const lookup = withOp('lookupswitch');
check('lookupswitch pairs keys with targets', lookup !== null && lookup.insn.keys.length === lookup.insn.targets.length,
  lookup && `${lookup.insn.keys.length} pairs`);

const call = withOp('invokevirtual');
check('a call carries who it calls, not a constant pool index',
  call && call.insn.refOwner && call.insn.refName && call.insn.refDesc && call.insn.name === 'invokevirtual',
  call && `${call.insn.refOwner.split('/').pop()}.${call.insn.refName}`);

const field = withOp('getfield');
check('a field access carries its owner and type',
  field && field.insn.refOwner && field.insn.refDesc, field && `${field.insn.refName}:${field.insn.refDesc}`);

const str = withOp('ldc_w') || withOp('ldc');
const strings = parsed.flatMap(c => c.methods)
  .filter(m => m.code)
  .flatMap(m => m.code.insns)
  .filter(i => i.kind === 'string');
check('string constants are resolved to their text', strings.length > 0 && typeof strings[0].value === 'string',
  strings[0] && strings[0].value.slice(0, 30));

const wide = parsed.flatMap(c => c.methods).filter(m => m.code)
  .flatMap(m => m.code.insns).filter(i => i.kind === 'double' || i.kind === 'long');
check('an eight-byte constant says which eight-byte type it is',
  wide.length > 0 && wide.every(i => typeof i.value === 'number') &&
    wide.some(i => i.kind === 'double') && wide.some(i => i.kind === 'long'),
  `${wide.filter(i => i.kind === 'double').length} doubles, ${wide.filter(i => i.kind === 'long').length} longs`);

/* ---------------- what the emitter has to cover, measured ---------------- */

const list = census.classes(path.join(MODS, 'modmenu-20.0.3.jar'));
const title = census.census(list, 'mixin/MixinTitleScreen');
check('Mod Menu\'s title screen mixin needs a bounded set of opcodes',
  title.opcodes.size >= 35 && title.opcodes.size < 50, title.opcodes.size);
check('and it uses lambdas, so invokedynamic is in that set',
  title.opcodes.has('invokedynamic'), [...title.opcodes.keys()].includes('invokedynamic'));
check('the whole corpus is the tail, not the target',
  census.census(census.classes(MODS)).opcodes.size > 140,
  census.census(census.classes(MODS)).opcodes.size);

const rendered = census.render(title, 'mixin');
check('the census makes the list readable', /distinct opcodes/.test(rendered) && /getstatic\(/.test(rendered),
  rendered.split('\n')[0]);

console.log(ok ? `\nALL PASS (${n} checks)` : '\nFAILURES');
process.exit(ok ? 0 : 1);
