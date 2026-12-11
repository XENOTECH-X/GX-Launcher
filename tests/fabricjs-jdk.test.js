/* The JDK surface a mod's own Java is made of, and the two library surfaces that come next.
 *
 * A compiled game carries only the JDK methods the *game* called, under names decided per
 * descriptor. So `Math.ceil` is missing from a build that never called it, `String.format` from
 * one that never formatted — while every Fabric mod uses exactly those. They are pure functions,
 * so `runtime/jdk.js` has them, and this is the check that they are actually right.
 *
 * The last two sections are the buckets after that: `Identifier`'s factories (a constructor call,
 * through the client's own `<init>`) and Fabric's loader (an object the runtime makes, so a
 * `isModLoaded` guard answers "not here" instead of throwing).
 */
const { receiver } = require('../tools/fabricjs/runtime/receiver');
const { resolveSite } = require('../tools/fabricjs/runtime/bind');
const { runtimeList, runtimeIterator, javaFormat } = require('../tools/fabricjs/runtime/jdk');

let ok = true;
let n = 0;
const check = (label, cond, extra) => {
  n++;
  if (!cond) ok = false;
  console.log((cond ? 'PASS ' : 'FAIL ') + label + (extra !== undefined ? '  [' + extra + ']' : ''));
};

/* a table with the names a client would give the collection interface, and nothing else */
const names = {
  classes: {},
  instanceMethods: {
    'size()I': 'sz',
    'get(I)Ljava/lang/Object;': 'gt',
    'iterator()Ljava/util/Iterator;': 'it',
    'hasNext()Z': 'hn',
    'next()Ljava/lang/Object;': 'nx'
  },
  staticMethods: {},
  instanceFields: {},
  staticFields: {}
};
const client = receiver({ global: {}, names });

const site = (owner, name, desc, kind) => ({ id: 1, kind, owner: owner.replace(/\./g, '/'), name, desc });
const call = (owner, name, desc, kind, args, self) => {
  const resolved = resolveSite(site(owner, name, desc, kind), { names, client });
  if (!resolved.call) throw new Error(`${owner}.${name}: ${resolved.reason}`);
  return resolved.call(self, args);
};

/* ---------------- Math, with longs kept as BigInt ---------------- */

check('Math.ceil(D)D', call('java.lang.Math', 'ceil', '(D)D', 'static', [2.1]) === 3, call('java.lang.Math', 'ceil', '(D)D', 'static', [2.1]));
check('Math.floor(D)D', call('java.lang.Math', 'floor', '(D)D', 'static', [-2.1]) === -3);
check('Math.max(II)I takes both arguments', call('java.lang.Math', 'max', '(II)I', 'static', [3, 7]) === 7,
  call('java.lang.Math', 'max', '(II)I', 'static', [3, 7]));
check('Math.min(DD)D', call('java.lang.Math', 'min', '(DD)D', 'static', [1.5, 0.5]) === 0.5);
check('Math.abs(I)I', call('java.lang.Math', 'abs', '(I)I', 'static', [-9]) === 9);
check('Math.round(D)J answers a long', call('java.lang.Math', 'round', '(D)J', 'static', [2.6]) === 3n,
  String(call('java.lang.Math', 'round', '(D)J', 'static', [2.6])));
check('Math.abs(J)J stays a long', call('java.lang.Math', 'abs', '(J)J', 'static', [-5n]) === 5n);
check('Math.pow(DD)D', call('java.lang.Math', 'pow', '(DD)D', 'static', [2, 10]) === 1024);
check('Math.toRadians(D)D', Math.abs(call('java.lang.Math', 'toRadians', '(D)D', 'static', [180]) - Math.PI) < 1e-12);

/* ---------------- String ---------------- */

check('String.substring(I)', call('java.lang.String', 'substring', '(I)Ljava/lang/String;', 'virtual', [2], 'abcdef') === 'cdef');
check('String.substring(I,I)', call('java.lang.String', 'substring', '(II)Ljava/lang/String;', 'virtual', [1, 3], 'abcdef') === 'bc');
check('String.indexOf(String)', call('java.lang.String', 'indexOf', '(Ljava/lang/String;)I', 'virtual', ['cd'], 'abcdef') === 2);
check('String.startsWith(String)', call('java.lang.String', 'startsWith', '(Ljava/lang/String;)Z', 'virtual', ['ab'], 'abcdef') === true);
check('String.replace(CC)', call('java.lang.String', 'replace', '(CC)Ljava/lang/String;', 'virtual', [97, 120], 'banana') === 'bxnxnx',
  call('java.lang.String', 'replace', '(CC)Ljava/lang/String;', 'virtual', [97, 120], 'banana'));
check('String.toLowerCase()', call('java.lang.String', 'toLowerCase', '()Ljava/lang/String;', 'virtual', [], 'AbC') === 'abc');
check('String.valueOf(I)', call('java.lang.String', 'valueOf', '(I)Ljava/lang/String;', 'static', [42]) === '42');
check('String.valueOf(Object) answers null as the word', call('java.lang.String', 'valueOf', '(Ljava/lang/Object;)Ljava/lang/String;', 'static', [null]) === 'null');
check('String.join(CharSequence, CharSequence[])', call('java.lang.String', 'join',
  '(Ljava/lang/CharSequence;[Ljava/lang/CharSequence;)Ljava/lang/String;', 'static', [', ', ['a', 'b', 'c']]) === 'a, b, c');

/* the formatter is the one a mod's tooltip and log lines go through */
check('String.format %s and %d', call('java.lang.String', 'format',
  '(Ljava/lang/String;[Ljava/lang/Object;)Ljava/lang/String;', 'static', ['%s has %d', ['Alex', 3]]) === 'Alex has 3');
check('String.format pads with %02d', javaFormat('%02d', [7]) === '07', javaFormat('%02d', [7]));
check('String.format keeps a literal %%', javaFormat('100%%', []) === '100%');
check('String.format trims a float to %1.2f', javaFormat('%.2f', [1.2345]) === '1.23', javaFormat('%.2f', [1.2345]));

/* ---------------- the boxes, and Objects ---------------- */

check('Integer.parseInt(String)', call('java.lang.Integer', 'parseInt', '(Ljava/lang/String;)I', 'static', ['17']) === 17);
check('Integer.parseInt of a non-number is a named failure', (() => {
  try { call('java.lang.Integer', 'parseInt', '(Ljava/lang/String;)I', 'static', ['x']); return false; } catch (e) { return /is not a number/.test(e.message); }
})());
check('Integer.toHexString(I)', call('java.lang.Integer', 'toHexString', '(I)Ljava/lang/String;', 'static', [255]) === 'ff');
check('Float.valueOf(F) with a table that lacks the class', call('java.lang.Float', 'valueOf', '(F)Ljava/lang/Float;', 'static', [1.5]) === 1.5,
  call('java.lang.Float', 'valueOf', '(F)Ljava/lang/Float;', 'static', [1.5]));
check('Float.floatValue() on the box', call('java.lang.Float', 'floatValue', '()F', 'virtual', [], 2.5) === 2.5);
check('Double.isNaN(D)', call('java.lang.Double', 'isNaN', '(D)Z', 'static', [NaN]) === true);
check('Long.parseLong stays a BigInt', call('java.lang.Long', 'parseLong', '(Ljava/lang/String;)J', 'static', ['9007199254740993']) === 9007199254740993n);
check('Character.isDigit(C)', call('java.lang.Character', 'isDigit', '(C)Z', 'static', [55]) === true);
check('Objects.requireNonNull passes a value through', call('java.util.Objects', 'requireNonNull',
  '(Ljava/lang/Object;)Ljava/lang/Object;', 'static', ['x']) === 'x');
check('Objects.requireNonNull(null) is a named failure', (() => {
  try { call('java.util.Objects', 'requireNonNull', '(Ljava/lang/Object;)Ljava/lang/Object;', 'static', [null]); return false; }
  catch (e) { return /required a value that is null/.test(e.message); }
})());
check('Objects.equals with two nulls', call('java.util.Objects', 'equals', '(Ljava/lang/Object;Ljava/lang/Object;)Z', 'static', [null, null]) === true);

/* ---------------- System ---------------- */

check('System.currentTimeMillis()J answers a long', typeof call('java.lang.System', 'currentTimeMillis', '()J', 'static', []) === 'bigint');
check('System.arraycopy copies', (() => {
  const to = [0, 0, 0, 0];
  call('java.lang.System', 'arraycopy', '(Ljava/lang/Object;ILjava/lang/Object;II)V', 'static', [['a', 'b'], 0, to, 1, 2]);
  return JSON.stringify(to) === '[0,"a","b",0]';
})(), 'see above');

/* ---------------- a List the runtime made answers the client's names ---------------- */

{
  const list = runtimeList(names, ['x', 'y']);
  check('the runtime list is keyed by the client\'s names', typeof list.sz === 'function' && list.sz() === 2);
  check('get(I) works', list.gt(1) === 'y');
  check('its iterator walks it', (() => {
    const it = list.it();
    return it.hn() === true && it.nx() === 'x' && it.nx() === 'y' && it.hn() === false;
  })());
  check('next() past the end names the exception', (() => {
    const it = runtimeIterator(names, []);
    try { it.nx(); return false; } catch (e) { return /NoSuchElementException/.test(e.message); }
  })());
  check('a list made with no name table is still an object, not a crash',
    runtimeList({}, [1]).$runtimeList === true);

  const asList = resolveSite(site('java.util.Arrays', 'asList', '([Ljava/lang/Object;)Ljava/util/List;', 'static'), { names, client });
  const made = asList.call(undefined, [['p', 'q']]);
  check('Arrays.asList answers a List the client can call', made.sz() === 2 && made.gt(0) === 'p', asList.from);
}

/* ---------------- Identifier: a constructor call through the client ---------------- */

{
  const idNames = {
    classes: { 'net.minecraft.resources.Identifier': 'nmc_Id' },
    instanceMethods: { '<init>(Ljava/lang/String;Ljava/lang/String;)V': 'init' },
    staticMethods: {}, instanceFields: {}, staticFields: {}
  };
  const global = { nmc_Id: function Identifier() {} };
  global.nmc_Id.prototype.init = function (namespace, path) { this.namespace = namespace; this.path = path; };
  const idClient = receiver({ global, names: idNames });

  const withDefault = resolveSite(site('net.minecraft.resources.Identifier', 'withDefaultNamespace',
    '(Ljava/lang/String;)Lnet/minecraft/resources/Identifier;', 'static'), { names: idNames, client: idClient });
  const made = withDefault.call(undefined, ['textures/gui/icons.png']);
  check('withDefaultNamespace builds one through the client', made.namespace === 'minecraft' && made.path === 'textures/gui/icons.png',
    JSON.stringify({ namespace: made.namespace, path: made.path }));
  check('and says it served it', /served: Identifier#withDefaultNamespace/.test(withDefault.from || ''), withDefault.from);

  const fromNs = resolveSite(site('net.minecraft.resources.Identifier', 'fromNamespaceAndPath',
    '(Ljava/lang/String;Ljava/lang/String;)Lnet/minecraft/resources/Identifier;', 'static'), { names: idNames, client: idClient });
  const other = fromNs.call(undefined, ['appleskin', 'textures/x.png']);
  check('fromNamespaceAndPath uses the namespace it was given', other.namespace === 'appleskin');

  /* a client without the constructor refuses rather than making an object with no fields */
  const noInit = { ...idNames, instanceMethods: {} };
  const refused = resolveSite(site('net.minecraft.resources.Identifier', 'withDefaultNamespace',
    '(Ljava/lang/String;)Lnet/minecraft/resources/Identifier;', 'static'), { names: noInit, client: receiver({ global, names: noInit }) });
  check('without the constructor it refuses, by name', /no Identifier\(String, String\) constructor/.test(refused.reason || ''), refused.reason);
}

/* ---------------- FabricLoader: the guards answer "not here" ---------------- */

{
  const getInstance = resolveSite(site('net.fabricmc.loader.api.FabricLoader', 'getInstance',
    '()Lnet/fabricmc/loader/api/FabricLoader;', 'static'), { names, client });
  const loader = getInstance.call(undefined, []);
  check('FabricLoader.getInstance answers an object', loader && getInstance.call(undefined, []) === loader);

  const isModLoaded = resolveSite(site('net.fabricmc.loader.api.FabricLoader', 'isModLoaded',
    '(Ljava/lang/String;)Z', 'interface'), { names, client });
  check('an optional mod is not loaded', isModLoaded.call(loader, ['configured']) === false);
  check('but the game is', isModLoaded.call(loader, ['minecraft']) === true);

  const containers = resolveSite(site('net.fabricmc.loader.api.FabricLoader', 'getEntrypointContainers',
    '(Ljava/lang/String;Ljava/lang/Class;)Ljava/util/List;', 'interface'), { names, client });
  const list = containers.call(loader, ['modmenu', null]);
  check('entrypoint lookup answers an empty List the client can call', list.sz() === 0, list.sz());

  const all = resolveSite(site('net.fabricmc.loader.api.FabricLoader', 'getAllMods',
    '()Ljava/util/Collection;', 'interface'), { names, client });
  check('getAllMods is empty, not a crash', all.call(loader, []).sz() === 0);
}

console.log(`\n${ok ? 'ALL PASS' : 'FAILURES'} (${n} checks)`);
process.exit(ok ? 0 : 1);
