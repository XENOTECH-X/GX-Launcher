#!/usr/bin/env node
/* A demo a person can click: a fake "client", its name table, its sidecar, and a mod jar.
 *
 *   node tools/fabricjs/page/demo.js                 # -> out/demo/{client.html,names.json,spans.tsv,demo-mod.jar}
 *   node tools/fabricjs/page/demo.js -o somewhere
 *
 * The page at the repository root takes four files. Pointing it at a 160 MB Eaglercraft build and
 * a real mod is the point of it, but it is also the slowest way to find out whether the page
 * itself works. So this writes the smallest honest set: a client that adds and subtracts two
 * numbers at two marked call sites, a mod whose mixin cancels the first call, and the sidecar
 * that says where they are. Open the page, pick these four, and the sentence it prints is the
 * same sentence it would print for Particle Rain — just with a smaller number in it.
 *
 * The fixtures are the ones `tests/fabricjs-inject.test.js` runs, imported rather than copied, so
 * the demo cannot drift from the thing that is checked.
 */

const fs = require('fs');
const path = require('path');
const { Assembler, classFile, ACCESS } = require('../loader/assemble');
const spans = require('../loader/spans');
const zip = require('../../mod2efi/lib/zip');

const CALLBACK = 'Lorg/spongepowered/asm/mixin/injection/callback/CallbackInfo;';
const MIXIN = 'org/spongepowered/asm/mixin/Mixin';
const INJECT = 'org/spongepowered/asm/mixin/injection/Inject';
const AT = 'org/spongepowered/asm/mixin/injection/At';

const inject = (method, target) => ({
  type: INJECT,
  values: {
    method,
    at: { annotation: { type: AT, values: { value: 'INVOKE', target } } },
    cancellable: true
  }
});

/**
 *   @Mixin(demo.Counter.class)
 *   class DemoMixin {
 *     @Inject(at = @At(value = "INVOKE", target = "Ldemo/Counter;add(II)V")) void onAdd(CallbackInfo ci) { ci.cancel(); }
 *     @Inject(at = @At(value = "INVOKE", target = "Ldemo/Counter;sub(II)V")) void onSub(CallbackInfo ci) { }
 *   }
 */
function demoMixin() {
  const cancels = new Assembler({ maxLocals: 1, maxStack: 1 });
  cancels.aload(0);
  cancels.op('invokeinterface', {
    owner: 'org/spongepowered/asm/mixin/injection/callback/CallbackInfo', name: 'cancel', desc: '()V'
  });
  cancels.returnVoid();

  const ignores = new Assembler({ maxLocals: 1, maxStack: 1 });
  ignores.returnVoid();

  return classFile({
    name: 'demo/mixin/DemoMixin',
    annotations: [{ type: MIXIN, values: { value: [{ class: 'Ldemo/Counter;' }] } }],
    methods: [
      { name: 'onAdd', desc: `(${CALLBACK})V`, code: cancels, access: ACCESS.PUBLIC,
        annotations: [inject('tick', 'Ldemo/Counter;add(II)V')] },
      { name: 'onSub', desc: `(${CALLBACK})V`, code: ignores, access: ACCESS.PUBLIC,
        annotations: [inject('tick', 'Ldemo/Counter;sub(II)V')] }
    ]
  });
}

/** the rest of a mod: an initialiser that does nothing, a config that names the mixin */
function demoJar() {
  const ctor = new Assembler({ maxLocals: 1, maxStack: 1 });
  ctor.aload(0);
  ctor.op('invokespecial', { owner: 'java/lang/Object', name: '<init>', desc: '()V' });
  ctor.returnVoid();
  const init = new Assembler({ maxLocals: 1, maxStack: 1 });
  init.returnVoid();
  const main = classFile({
    name: 'demo/DemoMod',
    methods: [
      { name: '<init>', desc: '()V', code: ctor, access: ACCESS.PUBLIC },
      { name: 'onInitializeClient', desc: '()V', code: init, access: ACCESS.PUBLIC }
    ]
  });

  return new Map([
    ['fabric.mod.json', Buffer.from(JSON.stringify({
      schemaVersion: 1, id: 'demoinject', name: 'Demo Inject', version: '1.0.0', environment: 'client',
      entrypoints: { client: ['demo.DemoMod'] }, mixins: ['demo.mixins.json']
    }))],
    ['demo.mixins.json', Buffer.from(JSON.stringify({ package: 'demo.mixin', mixins: ['DemoMixin'] }))],
    ['demo/mixin/DemoMixin.class', Buffer.from(demoMixin())],
    ['demo/DemoMod.class', Buffer.from(main)]
  ]);
}

/* A page, because the launcher writes one into a window. Two marked calls, and a box that shows
 * what each of them answered — so a cancelled call is visible as text, not as a log line. */
const clientHtml = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>demo client</title></head>
<body style="font:14px system-ui;background:#111;color:#ddd;padding:16px">
<h3 style="margin:0 0 8px">demo client</h3>
<pre id="out">running…</pre>
<script>
var calls = [];
var counter = { add: function (a, b) { calls.push('add(' + a + ',' + b + ')'); return a + b; },
                sub: function (a, b) { calls.push('sub(' + a + ',' + b + ')'); return a - b; } };
window.calls = calls;
window.first = /*@s1*/counter.add(1, 2)/*@e1*/;
window.second = /*@s2*/counter.sub(5, 1)/*@e2*/;
document.getElementById('out').textContent =
  'calls that reached the client: ' + (calls.join(', ') || '(none)') + '\\n' +
  'add(1,2) answered: ' + window.first + '\\n' +
  'sub(5,1) answered: ' + window.second;
</script>
</body></html>`;

const spansText = [
  '# fabricjs spans 1: id, method, callee, call type, ordinal',
  '1\tdemo.Counter.tick()V\tdemo.Counter.add(II)V\tDYNAMIC\t1',
  '2\tdemo.Counter.tick()V\tdemo.Counter.sub(II)V\tDYNAMIC\t1'
].join('\n');

const namesJson = JSON.stringify({
  mc: 'demo', source: 'tools/fabricjs/page/demo.js',
  classes: {}, instanceMethods: {}, staticMethods: {}, instanceFields: {}, staticFields: {}
}, null, 1);

function write(dir) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'client.html'), clientHtml);
  fs.writeFileSync(path.join(dir, 'names.json'), namesJson);
  fs.writeFileSync(path.join(dir, 'spans.tsv'), spansText + '\n');
  fs.writeFileSync(path.join(dir, 'demo-mod.jar'), Buffer.from(zip.writeAll(demoJar())));
  return ['client.html', 'names.json', 'spans.tsv', 'demo-mod.jar'].map(f => path.join(dir, f));
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const at = args.indexOf('-o');
  const dir = path.resolve(at >= 0 ? args[at + 1] : path.join(__dirname, '../../../out/demo'));
  const files = write(dir);
  console.log('demo files:');
  files.forEach(f => console.log('  ' + path.relative(process.cwd(), f)));
  console.log('open fabricjs.html and pick those four.');
}

module.exports = { demoJar, demoMixin, clientHtml, spansText, namesJson, write, sidecar: () => spans.fromTsv(spansText) };
