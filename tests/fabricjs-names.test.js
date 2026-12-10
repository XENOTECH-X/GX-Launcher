/* The name table: TeaVM's TSV -> names.json -> "is this the bundle it describes?"
 *
 * Runs both tools on a table shaped like a real one (repeats, a disagreement, a member TeaVM
 * did not emit) and on a bundle that is only the aliases. No compiler involved: the point here
 * is the handover, not the recording.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

let ok = true;
const check = (label, cond, extra) => {
  if (!cond) ok = false;
  console.log((cond ? 'PASS ' : 'FAIL ') + label + (extra !== undefined ? '  [' + extra + ']' : ''));
};

const ROOT = path.join(__dirname, '..');
const TSV = path.join(ROOT, 'tools/fabricjs/names/tsv-to-json.py');
const VERIFY = path.join(ROOT, 'tools/fabricjs/names/verify.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fabricjs-names-'));
const tsvPath = path.join(dir, 'names.tsv');
const jsonPath = path.join(dir, 'names.json');
const bundlePath = path.join(dir, 'client.html');

/* two compiler runs and both alias providers, as a build produces */
const rows = [
  ['class', 'net.minecraft.client.Minecraft', 'nmc_Minecraft'],
  ['class', 'net.minecraft.client.Minecraft', 'nmc_Minecraft'],
  ['class', 'net.minecraft.item.ItemStack', 'nmi_ItemStack'],
  ['class', 'net.minecraft.client.gui.hud.InGameHud', 'nmcgh_InGameHud'],
  ['classInit', 'net.minecraft.client.Minecraft', 'a0'],
  ['instanceMethod', 'method_1551()V', 'a'],
  ['instanceMethod', 'method_1551()V', 'a'],
  ['instanceMethod', 'method_7000()Lnet/minecraft/item/ItemStack;', 'b'],
  ['staticMethod', 'net.minecraft.client.Minecraft#getInstance()Lnet/minecraft/client/Minecraft;', 'c'],
  ['instanceField', 'method_5837', 'd'],
  ['staticField', 'net.minecraft.client.Minecraft#field_1759', 'e'],
  ['somethingElse', 'ignored', 'ignored'],
];
fs.writeFileSync(tsvPath, rows.map(r => r.join('\t')).join('\n') + '\n');

/* ------------- TSV -> names.json ------------- */
const out = execFileSync('python3', [TSV, tsvPath, '-o', jsonPath, '--mc', '1.21.11'], { encoding: 'utf8' });
const names = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));

check('converter writes a table', fs.existsSync(jsonPath));
check('classes are keyed by Java name', names.classes['net.minecraft.client.Minecraft'] === 'nmc_Minecraft');
check('repeated lines collapse to one entry', Object.keys(names.classes).length === 3, Object.keys(names.classes).length);
check('instance methods are keyed by descriptor', names.instanceMethods['method_1551()V'] === 'a');
check('static methods keep their owner', names.staticMethods['net.minecraft.client.Minecraft#getInstance()Lnet/minecraft/client/Minecraft;'] === 'c');
check('fields are recorded both ways', names.instanceFields['method_5837'] === 'd' && names.staticFields['net.minecraft.client.Minecraft#field_1759'] === 'e');
check('class initialisers have their own section', names.classInit['net.minecraft.client.Minecraft'] === 'a0');
check('unknown kinds are ignored', !JSON.stringify(names).includes('ignored'));
check('metadata is kept', names.mc === '1.21.11' && names.format === 1);
check('summary is printed', /names: \d+ lines/.test(out), out.trim().split('\n')[0]);

/* a table with no classes is a patch that did not run: refuse it */
fs.writeFileSync(path.join(dir, 'empty.tsv'), 'instanceMethod\tx()V\ta\n');
const empty = spawnSync('python3', [TSV, path.join(dir, 'empty.tsv'), '-o', path.join(dir, 'empty.json')], { encoding: 'utf8' });
check('a table without classes is an error', empty.status !== 0 && /no classes/.test(empty.stderr), empty.status);

/* ------------- names.json vs the bundle ------------- */
const bundle = aliases => `<html><script>var ${aliases.join(',')};</script></html>`;
fs.writeFileSync(bundlePath, bundle(['nmc_Minecraft', 'nmi_ItemStack', 'nmcgh_InGameHud']));

const good = spawnSync('node', [VERIFY, jsonPath, bundlePath], { encoding: 'utf8' });
check('verifier accepts the build the table came from', good.status === 0, good.stdout.split('\n')[0]);
check('verifier counts what is present', /classes: 3\/3 present/.test(good.stdout), good.stdout.trim().split('\n')[0]);
check('a member TeaVM did not emit is reported, not fatal', /instanceFields: 0\/1 present/.test(good.stdout), good.stdout.match(/instanceFields: [0-9]+\/[0-9]+/));

fs.writeFileSync(bundlePath, bundle(['nmi_ItemStack', 'nmcgh_InGameHud']));
const bad = spawnSync('node', [VERIFY, jsonPath, bundlePath], { encoding: 'utf8' });
check('verifier rejects a bundle without a class', bad.status === 1 && /1 class aliases are not/.test(bad.stderr), bad.status);

fs.writeFileSync(bundlePath, bundle([]));
const none = spawnSync('node', [VERIFY, jsonPath, bundlePath], { encoding: 'utf8' });
check('verifier rejects a bundle with none of them', none.status === 1 && /3 class aliases/.test(none.stderr), none.status);

/* the bundle is big and aliases are substrings of other identifiers: only whole tokens count */
const tinyJson = path.join(dir, 'tiny.json');
fs.writeFileSync(tinyJson, JSON.stringify({ format: 1, classes: { 'net.minecraft.client.Minecraft': 'nmc_Minecraft' } }));
fs.writeFileSync(bundlePath, '<script>nmc_MinecraftX = 1;</script>');
const prefix = spawnSync('node', [VERIFY, tinyJson, bundlePath], { encoding: 'utf8' });
check('a token that only shares a prefix does not count', prefix.status === 1, prefix.status);

fs.writeFileSync(bundlePath, '<script>var nmc_Minecraft = 1;</script>');
const exact = spawnSync('node', [VERIFY, tinyJson, bundlePath], { encoding: 'utf8' });
check('the exact token counts', exact.status === 0, exact.stderr.trim().slice(0, 60));

fs.rmSync(dir, { recursive: true, force: true });

console.log(ok ? '\nALL PASS' : '\nFAILURES');
process.exit(ok ? 0 : 1);
