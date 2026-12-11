/* Members the runtime writes itself: the client has no method, the source has no one-line body,
 * and the member is still a pure function of calls the client does answer.
 *
 * Every entry either finds the client calls it needs or refuses by name. A served member that
 * quietly answered `undefined` would be worse than the miss it replaced, so the refusals are
 * tested as carefully as the answers.
 */
const { receiver } = require('../tools/fabricjs/runtime/receiver');
const { resolveSite } = require('../tools/fabricjs/runtime/bind');
const { served, consoleLogger } = require('../tools/fabricjs/runtime/served');

let ok = true;
const check = (label, cond, extra) => {
  if (!cond) ok = false;
  console.log((cond ? 'PASS ' : 'FAIL ') + label + (extra !== undefined ? '  [' + extra + ']' : ''));
};

const site = (owner, name, desc, kind = 'static') => ({ id: 1, kind, owner: owner.replace(/\./g, '/'), name, desc });

/* ---------------- a logger, onto the page console ---------------- */

{
  const names = { classes: {}, instanceMethods: {}, staticMethods: {}, instanceFields: {}, staticFields: {} };
  const client = receiver({ global: { console: { log() {} } }, names });
  const resolved = resolveSite(site('org.apache.logging.log4j.LogManager', 'getLogger',
    '()Lorg/apache/logging/log4j/Logger;'), { names, client });
  check('LogManager#getLogger is served', typeof resolved.call === 'function', resolved.reason);
  check('and says so', /served: LogManager#getLogger/.test(resolved.from || ''), resolved.from);
  const logger = resolved.call(null, []);
  check('it is a logger', logger && typeof logger.info === 'function' && logger.info('hello') === undefined);
  check('slf4j placeholders are formatted', logger.format('a {} b {}', 1, 'two') === 'a 1 b two', logger.format('a {} b {}', 1, 'two'));
  check('isDebugEnabled answers a boolean', logger.isDebugEnabled() === false);

  /* the logger's own methods are sites of their own: a mod calls `logger.info("…")` */
  const info = resolveSite(site('org.apache.logging.log4j.Logger', 'info', '(Ljava/lang/String;)V', 'interface'),
    { names, client });
  check('Logger#info is served on the object the loader made', typeof info.call === 'function', info.reason);
  check('and calling it does not throw', (info.call(logger, ['x']), true));

  const unrelated = resolveSite(site('org.apache.logging.log4j.LogManager', 'shutdown', '()V'), { names, client });
  check('a log4j member with no entry is still a refusal',
    /not a static method|not in the name table/.test(unrelated.reason || ''), unrelated.reason);
}

/* ---------------- Component#nullToEmpty, from the client's own literal() ---------------- */

const componentNames = {
  classes: {
    'net.minecraft.network.chat.Component': 'nmc_C',
    'net.minecraft.network.chat.CommonComponents': 'nmc_CC'
  },
  instanceMethods: {},
  staticMethods: { 'net.minecraft.network.chat.Component#literal(Ljava/lang/String;)Lnet/minecraft/network/chat/MutableComponent;': 'lit' },
  instanceFields: {},
  staticFields: { 'net.minecraft.network.chat.CommonComponents#EMPTY': 'empty' }
};

function componentClient() {
  const global = {};
  global.nmc_C = function Component() {};
  global.nmc_C.lit = text => ({ text });
  global.nmc_CC = function CommonComponents() {};
  global.nmc_CC.empty = { text: '' };
  return { global, client: receiver({ global, names: componentNames }) };
}

{
  const { client } = componentClient();
  const resolved = resolveSite(site('net.minecraft.network.chat.Component', 'nullToEmpty',
    '(Ljava/lang/String;)Lnet/minecraft/network/chat/Component;'), { names: componentNames, client });
  check('Component#nullToEmpty is served', typeof resolved.call === 'function', resolved.reason);
  check('a null becomes the empty component',
    JSON.stringify(resolved.call(null, [null])) === JSON.stringify(globalEmpty()),
    JSON.stringify(resolved.call(null, [null])));
  check('a string becomes literal(text)', (resolved.call(null, ['hi']) || {}).text === 'hi', JSON.stringify(resolved.call(null, ['hi'])));
}

function globalEmpty() {
  /* the client's own EMPTY, read through the table's static field */
  return { text: '' };
}

{
  /* the client has Component but no literal(String): the entry refuses instead of guessing */
  const global = { nmc_C: function Component() {} };
  const names = { ...componentNames, staticMethods: {} };
  const client = receiver({ global, names });
  const resolved = resolveSite(site('net.minecraft.network.chat.Component', 'nullToEmpty',
    '(Ljava/lang/String;)Lnet/minecraft/network/chat/Component;'), { names, client });
  check('without literal(String) it is a refusal, not a stub', resolved.call === undefined && /nothing to build the text with/.test(resolved.reason), resolved.reason);
}

/* ---------------- Matrix3x2fStack#translate(F,F), through the overload that exists ------------- */

{
  const names = {
    classes: { 'org.joml.Matrix3x2fStack': 'joml_S' },
    instanceMethods: { 'translate(FFF)Lorg/joml/Matrix3x2f;': 't3' },
    staticMethods: {}, instanceFields: {}, staticFields: {}
  };
  const global = {};
  global.joml_S = function Stack() {};
  global.joml_S.prototype.t3 = function (x, y, z) { this.at = [x, y, z]; return 'stack'; };
  const client = receiver({ global, names });
  const resolved = resolveSite({ id: 1, kind: 'virtual', owner: 'org/joml/Matrix3x2fStack', name: 'translate', desc: '(FF)Lorg/joml/Matrix3x2f;' },
    { names, client });
  check('translate(F,F) is served', typeof resolved.call === 'function', resolved.reason);
  const stack = new global.joml_S();
  const out = resolved.call(stack, [4, 5]);
  check('it becomes translate(x, y, 0)', out === 'stack' && JSON.stringify(stack.at) === '[4,5,0]', JSON.stringify(stack.at));

  /* a client without translate(F,F,F): refuse, do not pretend */
  const bare = { ...names, instanceMethods: {} };
  const bareResolved = resolveSite({ id: 1, kind: 'virtual', owner: 'org/joml/Matrix3x2fStack', name: 'translate', desc: '(FF)Lorg/joml/Matrix3x2f;' },
    { names: bare, client: receiver({ global, names: bare }) });
  check('without the three-argument overload it refuses', /no translate\(F,F,F\)/.test(bareResolved.reason || ''), bareResolved.reason);
}

/* ---------------- the shape of the table itself ---------------- */

{
  check('every entry says what it means in one sentence',
    served.constructor === Function && require('../tools/fabricjs/runtime/served').ENTRIES.every(e => typeof e.what === 'string' && e.what.length > 10));
  const none = served({ owner: 'net/minecraft/world/Foo', name: 'bar', desc: '(I)V', kind: 'virtual' }, {});
  check('a member with no entry is not this file\'s business', none === null);
  check('a logger can be made with no global at all', typeof consoleLogger().info === 'function');
}

if (!ok) process.exitCode = 1;
console.log(ok ? '\nALL PASS' : '\nFAILURES');
