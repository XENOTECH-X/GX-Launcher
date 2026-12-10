/* The pipeline, on a mod that is assembled rather than downloaded.
 *
 * A bundle of bytes goes in — fabric.mod.json plus a real class file — and the question is
 * whether anything comes out: the mod read, its bytecode translated, its symbols bound, its
 * initialiser called, and its own fields and calls working while its calls into the client
 * go through names.json.
 *
 * The mod below is small on purpose, but nothing about it is faked: the class is assembled
 * as a real class file, decoded by the real decoder, emitted by the real emitter, bound by
 * the real binder, and then actually executed.
 */

const path = require('path');
const jar = require('../tools/fabricjs/loader/jar');
const runtime = require('../tools/fabricjs/runtime');
const { Assembler, classFile, ACCESS } = require('../tools/fabricjs/loader/assemble');

let ok = true;
let n = 0;
function check(name, pass, detail) {
  n++;
  if (!pass) ok = false;
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail === undefined ? '' : '  [' + detail + ']'}`);
}

/* ---------------- a mod: a counter, a super call, and one call out ---------------- */

function myMod({ callOut = true } = {}) {
  const ctor = new Assembler({ maxLocals: 1, maxStack: 2 });
  ctor.aload(0);
  ctor.op('invokespecial', { owner: 'java/lang/Object', name: '<init>', desc: '()V' });
  ctor.aload(0);
  ctor.iconst(0);
  ctor.op('putfield', { owner: 'demo/MyMod', name: 'count', desc: 'I' });
  ctor.returnVoid();

  // count = count + 1; Client.log("started " + count)
  const init = new Assembler({ maxLocals: 1, maxStack: 3 });
  init.aload(0);
  init.aload(0);
  init.op('getfield', { owner: 'demo/MyMod', name: 'count', desc: 'I' });
  init.iconst(1);
  init.iadd();
  init.op('putfield', { owner: 'demo/MyMod', name: 'count', desc: 'I' });
  if (callOut) {
    init.aload(0);
    init.op('getfield', { owner: 'demo/MyMod', name: 'count', desc: 'I' });
    init.invokestatic('demo/Bridge', 'report', '(I)V');
  }
  init.returnVoid();

  const cls = classFile({
    name: 'demo/MyMod',
    fields: [{ name: 'count', desc: 'I', access: ACCESS.PRIVATE }],
    methods: [
      { name: '<init>', desc: '()V', code: ctor, access: ACCESS.PUBLIC },
      { name: 'onInitializeClient', desc: '()V', code: init, access: ACCESS.PUBLIC }
    ]
  });

  const json = JSON.stringify({
    schemaVersion: 1,
    id: 'mymod',
    name: 'My Mod',
    version: '1.2.3',
    environment: 'client',
    entrypoints: { client: ['demo.MyMod'] }
  });

  return new Map([
    ['fabric.mod.json', Buffer.from(json, 'utf8')],
    ['demo/MyMod.class', cls]
  ]);
}

/* ---------------- the client it talks to ---------------- */

function fakeClient() {
  const reported = [];
  return {
    reported,
    names: { classes: { 'demo.Bridge': 'b1' }, staticMethods: { 'b1#report(I)V': 'r2' }, instanceMethods: {}, instanceFields: {}, staticFields: {} },
    client: {
      staticMethod: (alias, name) => (alias === 'b1' && name === 'report' ? (v) => reported.push(v) : null),
      instanceMethod: () => null,
      newObject: () => ({}),
      isInstance: () => false,
      classRef: a => a
    }
  };
}

/* ---------------- loading and running ---------------- */

{
  const fake = fakeClient();
  const loaded = runtime.load(myMod(), { client: fake.client, names: fake.names, log: () => {} });
  check('the mod is read from its own metadata', loaded.mod.id === 'mymod' && loaded.mod.version === '1.2.3',
    `${loaded.mod.id} ${loaded.mod.version}`);
  check('and its class is translated', loaded.classes.length === 1 && loaded.errors.length === 0, loaded.errors[0] || 'no errors');

  const result = loaded.run();
  check('the entrypoint is found and called', result.started.length === 1 && result.started[0] === 'demo/MyMod',
    JSON.stringify(result.started));
  check('the mod\'s own field is used, and its own constructor ran',
    fake.reported.length === 1 && fake.reported[0] === 1, JSON.stringify(fake.reported));
  check('and its call into the client went through the name table', fake.reported[0] === 1);
  check('nothing failed while starting', result.failures.length === 0, result.failures[0]);
}

/* ---------------- a mod that cannot be prepared says why ---------------- */

{
  const fake = fakeClient();
  fake.names = { classes: {}, staticMethods: {}, instanceMethods: {}, instanceFields: {}, staticFields: {} };
  const loaded = runtime.load(myMod(), { client: fake.client, names: fake.names, log: () => {} });
  check('a missing client symbol is reported, by name',
    loaded.errors.some(e => /demo\/Bridge|demo\.Bridge/.test(e) && /not in the name table/.test(e)),
    loaded.errors.find(e => /Bridge/.test(e)));

  const strict = runtime.load(myMod(), { client: fake.client, names: fake.names, strict: true });
  check('and strict preparation refuses the jar outright', strict.ok === false, strict.ok);
}

/* ---------------- the API a mod is handed ---------------- */

{
  const fake = fakeClient();
  const said = [];
  const loaded = runtime.load(myMod(), { client: fake.client, names: fake.names, log: m => said.push(m) });
  const api = loaded.run().api;
  api.log('hello');
  check('the API carries the mod\'s own metadata', api.mod.id === 'mymod' && api.mod.name === 'My Mod');
  check('and its log tags the mod', said[0] === '[mymod] hello', said[0]);

  const heard = [];
  api.events.on('tick', () => heard.push('tick'));
  check('events can be subscribed to', typeof api.events.on('tick', () => {}) === 'function');

  const withSuper = runtime.load(myMod(), { client: fake.client, names: fake.names });
  check('a constructor can call super.<init>, because java.lang.Object is mapped',
    withSuper.errors.length === 0, withSuper.errors[0]);
}

/* ---------------- a real jar through the same door ---------------- */

{
  const fs = require('fs');
  const files = jar.read(fs.readFileSync(path.join(__dirname, '../tools/eagler-modloader/mods/modmenu-20.0.3.jar')));
  const loaded = runtime.load(files, { client: {}, names: { classes: {}, staticMethods: {}, instanceMethods: {}, instanceFields: {}, staticFields: {} } });
  check('a real jar loads far enough to list what it needs',
    loaded.mod.id === 'modmenu' && loaded.errors.length > 0,
    `${loaded.errors.length} unresolved`);
  check('and every one of them names a symbol',
    loaded.errors.every(e => /cannot (bind|translate) /.test(e)), loaded.errors[0]);
}

console.log(ok ? `\nALL PASS (${n} checks)` : '\nFAILURES');
process.exit(ok ? 0 : 1);
