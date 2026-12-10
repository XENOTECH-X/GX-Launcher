/* The bundled mods, executed in a vm against a client-shaped fake.
 *
 * The fake copies the things that actually decide whether these mods work:
 *   1. ModAPI proxies read target["$" + name]  (Fullbright/WayPoint depend on it)
 *   2. ModAPI.hooks.methods is keyed by the client's mangled method names
 *   3. keys arrive as DOM events, and ModAPI.mcinstance.$currentScreen is the
 *      "a GUI is open" flag (Jetpack / JumpBoost use exactly these)
 *
 * Nothing here is read off the mod source: the mods are loaded and driven.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let ok = true;
const check = (label, cond, extra) => {
  if (!cond) ok = false;
  console.log((cond ? 'PASS ' : 'FAIL ') + label + (extra !== undefined ? '  [' + extra + ']' : ''));
};

const ROOT = path.join(__dirname, '..');

/* ---------------- a client-shaped fake ---------------- */

/* the client's own mangling, from ModAPI.util.getMethodFromPackage */
function methodKey(classId, methodName) {
  const parts = classId.split('.');
  let name = '';
  parts.forEach((c, i) => { name += i === parts.length - 1 ? '_' + c : c[0].toLowerCase(); });
  return name + '_' + methodName;
}
const SET_KEY = methodKey('net.minecraft.client.settings.KeyBinding', 'setKeyBindState');

/* a proxy whose properties live in the target as "$name" */
function proxify(target) {
  const proxy = { getRef: () => target, $target: target };
  Object.keys(target).forEach(k => {
    if (k.charAt(0) !== '$') return;
    Object.defineProperty(proxy, k.slice(1), {
      get() { return target[k]; },
      set(v) { target[k] = v; },
      enumerable: true
    });
  });
  return proxy;
}

function makeClient(opts = {}) {
  const log = [];
  const chat = [];
  const listeners = {};
  const onUpdateCalls = { n: 0 };

  const keyBindTarget = { $keyCode: 34, $pressed: false };  /* smooth camera */
  let settingsTarget = {
    $fovSetting: 70,
    $gammaSetting: 1,
    $mouseSensitivity: 0.5,
    $renderDistance: 8,
    $hideGUI: false,
    $keyBindSmoothCamera: proxify(keyBindTarget),
    $keyBindAttack: proxify({ $keyCode: 0, $pressed: false })
  };

  /* the player: empty until the fake world loads */
  let playerTarget = null;
  const playerProxy = () => (playerTarget ? proxify(playerTarget) : { getRef: () => null });

  /* the client's Minecraft instance, as JumpBoost reads it */
  const mc = { $currentScreen: null };

  /* the DOM: where a browser actually delivers the keyboard */
  const domListeners = {};
  const fakeDoc = {
    addEventListener(name, fn) { (domListeners[name] = domListeners[name] || []).push(fn); },
    removeEventListener(name, fn) { domListeners[name] = (domListeners[name] || []).filter(f => f !== fn); },
    activeElement: { tagName: 'CANVAS' },
    body: { appendChild() { } },
    createElement() { return {}; },
    querySelector() { return null; }
  };

  const hooks = { methods: {} };
  let originalHookCalls = 0;
  if (opts.withKeyHook !== false) {
    hooks.methods[SET_KEY] = function (code, down) { originalHookCalls++; };
    hooks.methods[methodKey('net.minecraft.client.Minecraft', 'runTick')] = function () { };
  }

  const ModAPI = {
    meta: {},
    mcinstance: mc,
    required: new Set(),
    require(m) { ModAPI.required.add(m); return true; },
    displayToChat(e) { chat.push(e && e.msg); },
    getFPS() { return 28; },
    onUpdate() { onUpdateCalls.n++; throw new Error('onUpdate must not be called from a mod'); },
    util: { getMethodFromPackage: methodKey },
    hooks,
    reflect: {
      getClassById(id) {
        const known = {
          'net.minecraft.client.settings.GameSettings': 19,
          'net.minecraft.client.settings.KeyBinding': 7,
          'net.minecraft.util.FoodStats': 6,
          'net.minecraft.client.Minecraft': 57,
          'net.minecraft.item.ItemStack': 57
        };
        if (!(id in known)) return undefined;
        const methods = {};
        for (let i = 0; i < known[id]; i++) methods['m' + i] = () => { };
        return { methods };
      }
    },
    /* rebuilt per access, like the client's proxy over its own object */
    get settings() { return proxify(settingsTarget); },
    get player() { return playerProxy(); },
    get world() { return { getRef: () => (playerTarget ? { $provider: null } : null) }; },
    addEventListener(name, fn) { (listeners[name] = listeners[name] || []).push(fn); },
    removeEventListener(name, fn) {
      listeners[name] = (listeners[name] || []).filter(f => f !== fn);
    }
  };

  const sandbox = {
    console: {
      log: m => log.push(String(m)),
      warn: m => log.push('WARN ' + m),
      error: m => log.push('ERR ' + m)
    },
    ModAPI,
    setTimeout: () => { throw new Error('a mod must not schedule work'); },
    clearTimeout: () => { },
    setInterval: () => { throw new Error('a mod must not schedule work'); },
    Date, Math, JSON, Object, Array, String, Number, Boolean, isNaN, parseInt, parseFloat
  };
  if (opts.withDom !== false) sandbox.document = fakeDoc;
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  return {
    ModAPI, log, chat, listeners, keyBindTarget, hooks, mc, fakeDoc,
    get settings() { return proxify(settingsTarget); },
    get settingsTarget() { return settingsTarget; },
    setSettingsTarget(t) { settingsTarget = t; },
    get originalHookCalls() { return originalHookCalls; },
    get onUpdateCalls() { return onUpdateCalls.n; },
    get keyHook() { return hooks.methods[SET_KEY]; },
    loadWorld() {
      playerTarget = {
        $posX: 12.5, $posY: 64, $posZ: -3.25,
        $rotationYaw: 90, $rotationPitch: 0, $health: 20,
        $foodStats: proxify({ $foodLevel: 17, $foodSaturationLevel: 3.5, $foodExhaustionLevel: 0.25 })
      };
    },
    fire(name, ev) {
      (listeners[name] || []).forEach(fn => {
        /* listeners run exactly as the client runs them: no try/catch, so a
           throw would surface here and fail the test */
        fn(Object.assign({ type: name }, ev || {}));
      });
    },
    /* a key press the way a browser delivers it */
    key(code, extra) {
      const ev = Object.assign({
        type: 'keydown',
        code,
        key: code === 'KeyV' ? 'v' : '?',
        keyCode: code === 'KeyV' ? 86 : 0,
        repeat: false,
        target: { tagName: 'CANVAS' }
      }, extra || {});
      (domListeners[ev.type] || []).forEach(fn => fn(ev));
      return ev;
    },
    run(file) {
      const src = fs.readFileSync(path.join(ROOT, 'mods', file, 'mod.js'), 'utf8');
      const ctx = vm.createContext(sandbox);
      vm.runInContext(src, ctx, { filename: file + '/mod.js' });
      return ctx;
    }
  };
}

const press = (c, code) => {
  c.keyHook(code, true);
  c.keyHook(code, false);
};

/* ================= Zoom: the DOM path ================= */

console.log('--- Zoom: V toggles fov (DOM) ---');
{
  const c = makeClient();
  const before = c.keyHook;
  c.run('Zoom');
  c.fire('load');

  check('zoom: listens on the DOM, which is where keys are',
    c.log.some(l => /listening on document keydown for V/.test(l)),
    c.log.find(l => /listening/.test(l)));
  check('zoom: says which path it armed', c.log.some(l => /key path: dom/.test(l)),
    c.log.find(l => /key path/.test(l)));
  check('zoom: does not also arm the hook (that would toggle twice)',
    c.keyHook === before);
  check('zoom: leaves the player keybindings alone',
    c.keyBindTarget.$keyCode === 34, c.keyBindTarget.$keyCode);

  check('zoom: fov untouched until V', c.settings.fovSetting === 70, c.settings.fovSetting);
  c.fire('update');
  check('zoom: idle ticks change nothing', c.settings.fovSetting === 70, c.settings.fovSetting);

  c.key('KeyV');
  check('zoom: V zooms', c.settings.fovSetting === 25, c.settings.fovSetting);

  c.key('KeyV', { repeat: true });
  check('zoom: autorepeat does not unzoom', c.settings.fovSetting === 25, c.settings.fovSetting);

  c.key('KeyV');
  check('zoom: second press restores the old fov exactly', c.settings.fovSetting === 70, c.settings.fovSetting);

  c.key('KeyA');
  c.key('Space');
  check('zoom: other keys are ignored', c.settings.fovSetting === 70, c.settings.fovSetting);

  /* the guard JumpBoost uses: chat, inventory, any screen */
  c.key('KeyV');
  check('zoom: (setup) zoomed again', c.settings.fovSetting === 25, c.settings.fovSetting);
  c.mc.$currentScreen = { $chatField: {} };
  c.key('KeyV');
  check('zoom: typing v in chat does not unzoom', c.settings.fovSetting === 25, c.settings.fovSetting);
  c.mc.$currentScreen = null;

  /* typing into a real DOM field (Music / Recipe add inputs) */
  c.fakeDoc.activeElement = { tagName: 'INPUT', isContentEditable: false };
  c.key('KeyV');
  check('zoom: typing v in a DOM input does not unzoom', c.settings.fovSetting === 25, c.settings.fovSetting);
  c.fakeDoc.activeElement = { tagName: 'CANVAS', isContentEditable: false };

  /* fov changed by someone else while zoomed */
  c.settings.fovSetting = 90;
  c.fire('update');
  check('zoom: external fov change drops the zoom', c.settings.fovSetting === 90, c.settings.fovSetting);
  c.key('KeyV');
  check('zoom: after dropping, V zooms from the new fov', c.settings.fovSetting === 25, c.settings.fovSetting);

  check('zoom: never drives the client tick', c.onUpdateCalls === 0, c.onUpdateCalls);
}

console.log('--- Zoom: V by keyCode / key, not just code ---');
{
  const c = makeClient();
  c.run('Zoom');
  c.fire('load');
  c.key('DigitX', { key: 'v', keyCode: 86 });   /* no .code, but key+keyCode */
  check('zoom: key === "v" also zooms', c.settings.fovSetting === 25, c.settings.fovSetting);
  c.key('DigitX', { key: 'V', keyCode: 0 });
  check('zoom: uppercase V too', c.settings.fovSetting === 70, c.settings.fovSetting);
  c.key('DigitX', { key: '?', keyCode: 86 });
  check('zoom: bare keyCode 86 works', c.settings.fovSetting === 25, c.settings.fovSetting);
}

/* ================= Zoom: fallbacks ================= */

console.log('--- Zoom: no DOM, hook fallback ---');
{
  const c = makeClient({ withDom: false });
  c.run('Zoom');
  c.fire('load');
  check('zoom: falls back to the hook', c.log.some(l => /hooked nmcs_KeyBinding_setKeyBindState/.test(l)),
    c.log.find(l => /hooked|no keybinding/.test(l)));
  check('zoom: reports the hook path', c.log.some(l => /key path: hook/.test(l)));

  const before = c.originalHookCalls;
  press(c, 47);
  check('zoom: V (LWJGL 47) zooms', c.settings.fovSetting === 25, c.settings.fovSetting);
  press(c, 47);
  check('zoom: second press unzooms', c.settings.fovSetting === 70, c.settings.fovSetting);
  check('zoom: the client original still runs', c.originalHookCalls > before);
  press(c, 30);
  check('zoom: other keys ignored', c.settings.fovSetting === 70, c.settings.fovSetting);
}

console.log('--- Zoom: no DOM, no hook, borrows a keybinding ---');
{
  const c = makeClient({ withDom: false, withKeyHook: false });
  c.run('Zoom');
  c.fire('load');
  check('zoom: rebinds the borrowed keybind to V', c.keyBindTarget.$keyCode === 47, c.keyBindTarget.$keyCode);
  check('zoom: reports the poll path', c.log.some(l => /key path: poll/.test(l)));

  c.keyBindTarget.$pressed = true;
  c.fire('update');
  check('zoom: held keybind zooms', c.settings.fovSetting === 25, c.settings.fovSetting);
  c.fire('update');
  check('zoom: still held, one toggle only', c.settings.fovSetting === 25, c.settings.fovSetting);
  c.keyBindTarget.$pressed = false;
  c.fire('update');
  c.keyBindTarget.$pressed = true;
  c.fire('update');
  check('zoom: release + press unzooms', c.settings.fovSetting === 70, c.settings.fovSetting);
}

console.log('--- Zoom: nothing reachable at all ---');
{
  const c = makeClient({ withDom: false, withKeyHook: false });
  c.settingsTarget.$keyBindSmoothCamera = null;
  c.run('Zoom');
  c.fire('load');
  c.fire('update');
  check('zoom: inert mod does not throw', true);
  check('zoom: says /zoom still works', c.log.some(l => /\/zoom still works/.test(l)),
    c.log.find(l => /still works/.test(l)));
}

console.log('--- Zoom: /zoom command ---');
{
  const c = makeClient();
  c.run('Zoom');
  c.fire('load');
  c.fire('sendchatmessage', { message: '/zoom' });
  check('zoom: /zoom toggles', c.settings.fovSetting === 25, c.settings.fovSetting);
  c.fire('sendchatmessage', { message: '/zoom' });
  check('zoom: /zoom toggles back', c.settings.fovSetting === 70, c.settings.fovSetting);
  c.fire('sendchatmessage', { message: 'hello' });
  check('zoom: ordinary chat is not a command', c.settings.fovSetting === 70, c.settings.fovSetting);
}

/* ================= Probe ================= */

console.log('--- Probe: settings before a world, player after ---');
{
  const c = makeClient();
  c.run('Probe');

  c.fire('load');
  const atLoad = c.log.join('\n');
  check('probe: reports settings as soon as they exist', /mod2efi probe: settings/.test(atLoad));
  check('probe: fovSetting is read, not assumed',
    /settings\.fovSetting = 70\s+\(\$fovSetting on the object: YES\)/.test(atLoad),
    (atLoad.match(/settings\.fovSetting.*/) || [])[0]);
  check('probe: says whether the DOM is reachable', /document in mod scope: YES/.test(atLoad),
    (atLoad.match(/document in mod scope.*/) || [])[0]);
  check('probe: reports the GUI flag V-guards need', /\$currentScreen/.test(atLoad),
    (atLoad.match(/.*\$currentScreen.*/) || [])[0]);
  check('probe: lists key hooks too', /KeyBinding_setKeyBindState/.test(atLoad),
    (atLoad.match(/KeyBinding_setKeyBindState.*/) || [])[0]);

  check('probe: no player fields before a player exists', !/mod2efi probe: player/.test(atLoad));
  c.fire('update');
  check('probe: an empty world still has no player report', !/mod2efi probe: player/.test(c.log.join('\n')));

  c.loadWorld();
  c.fire('update');
  const joined = c.log.join('\n');
  check('probe: player report once the world is up', /mod2efi probe: player/.test(joined));
  check('probe: player position read for real', /player\.posX = 12\.5/.test(joined),
    (joined.match(/player\.posX.*/) || [])[0]);
  check('probe: hunger fields read for real', /foodStats\.foodLevel = 17/.test(joined),
    (joined.match(/foodStats\.foodLevel.*/) || [])[0]);
  check('probe: reports once, not every tick', (joined.match(/mod2efi probe: player/g) || []).length === 1);
  check('probe: never drives the client tick', c.onUpdateCalls === 0, c.onUpdateCalls);
  check('probe: nothing in the log says the mod crashed', !/ERR|threw/.test(joined),
    (joined.match(/.*(ERR|threw).*/) || [])[0]);
}

console.log('--- Probe: settings arrive late ---');
{
  const c = makeClient();
  const emptyTarget = {};
  c.setSettingsTarget(emptyTarget);
  c.run('Probe');
  c.fire('load');
  check('probe: empty settings at load are not "reported"', !/mod2efi probe: settings/.test(c.log.join('\n')));
  check('probe: says it will report on the first tick',
    c.log.some(l => /not filled at load/.test(l)), c.log.filter(l => /not filled/.test(l))[0]);
  c.fire('update');
  check('probe: still quiet while settings stay empty', !/mod2efi probe: settings/.test(c.log.join('\n')));
  emptyTarget.$fovSetting = 70;
  emptyTarget.$gammaSetting = 1;
  c.fire('update');
  check('probe: reports once settings fill in', /mod2efi probe: settings/.test(c.log.join('\n')));
  check('probe: late settings are still read', /settings\.fovSetting = 70/.test(c.log.join('\n')));
}

console.log(ok ? '\nMODS OK' : '\nMODS FAILED');
process.exit(ok ? 0 : 1);
