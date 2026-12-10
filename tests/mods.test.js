/* The bundled mods, executed in a vm against a client-shaped fake.
 *
 * The fake copies the two things that actually decide whether these mods work:
 *   1. ModAPI proxies read target["$" + name]  (Fullbright/WayPoint depend on it)
 *   2. ModAPI.hooks.methods is keyed by the client's compiled name, i.e.
 *      net_minecraft_client_settings_KeyBinding_setKeyBindState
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

/* the client's own name mangling, from ModAPI.util.getMethodFromPackage */
function methodKey(classId, methodName) {
  const parts = classId.split('.');
  let name = '';
  parts.forEach((c, i) => { name += i === parts.length - 1 ? '_' + c : c[0].toLowerCase(); });
  return name + '_' + methodName;
}

/* a proxy whose properties live in the target as "$name" */
function proxify(target) {
  const proxy = { getRef: () => target, $target: target };
  Object.keys(target).forEach(k => {
    if (k.charAt(0) !== '$') return;
    const name = k.slice(1);
    Object.defineProperty(proxy, name, {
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

  /* a real player, empty until the fake "world loads" */
  let playerTarget = null;
  /* the client's player proxy maps name -> target["$" + name]; build it on each
     access so it reflects a world that loads later */
  const playerProxy = () => (playerTarget ? proxify(playerTarget) : { getRef: () => null });

  const hooks = { methods: {} };
  let originalHookCalls = 0;
  if (opts.withKeyHook !== false) {
    hooks.methods[methodKey('net.minecraft.client.settings.KeyBinding', 'setKeyBindState')] =
      function (code, down) { originalHookCalls++; };
    hooks.methods[methodKey('net.minecraft.client.Minecraft', 'runTick')] = function () { };
    hooks.methods[methodKey('net.minecraft.client.gui.GuiIngame', 'renderGameOverlay')] = function () { };
  }

  const ModAPI = {
    meta: {},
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
    setTimeout: (fn) => { throw new Error('a mod must not schedule work: ' + String(fn).slice(0, 40)); },
    clearTimeout: () => { },
    setInterval: () => { throw new Error('a mod must not schedule work'); },
    Date, Math, JSON, Object, Array, String, Number, Boolean, isNaN, parseInt, parseFloat
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  return {
    ModAPI, log, chat, listeners, keyBindTarget, hooks,
    get settings() { return proxify(settingsTarget); },
    get settingsTarget() { return settingsTarget; },
    setSettingsTarget(t) { settingsTarget = t; },
    get originalHookCalls() { return originalHookCalls; },
    get onUpdateCalls() { return onUpdateCalls.n; },
    loadWorld() {
      playerTarget = {
        $posX: 12.5, $posY: 64, $posZ: -3.25,
        $rotationYaw: 90, $rotationPitch: 0, $health: 20,
        $foodStats: proxify({ $foodLevel: 17, $foodSaturationLevel: 3.5, $foodExhaustionLevel: 0.25 })
      };
    },
    fire(name, ev) {
      (listeners[name] || []).forEach(fn => {
        /* the fake runs listeners exactly as the client does: no try/catch, so a
           throw would surface here and fail the test */
        fn(Object.assign({ type: name }, ev || {}));
      });
    },
    run(file) {
      const src = fs.readFileSync(path.join(ROOT, 'mods', file, 'mod.js'), 'utf8');
      const ctx = vm.createContext(sandbox);
      vm.runInContext(src, ctx, { filename: file + '/mod.js' });
      return ctx;
    }
  };
}

const keyHookOf = c =>
  c.hooks.methods[methodKey('net.minecraft.client.settings.KeyBinding', 'setKeyBindState')];

const press = (c, code) => {
  const hook = keyHookOf(c);
  hook(code, true);
  hook(code, false);
};

/* ================= Zoom ================= */

console.log('--- Zoom: V toggles fov ---');
{
  const c = makeClient();
  c.run('Zoom');
  c.fire('load');

  check('zoom: fov untouched until a key is pressed', c.settings.fovSetting === 70, c.settings.fovSetting);
  c.fire('update');
  c.fire('update');
  check('zoom: idle ticks change nothing', c.settings.fovSetting === 70, c.settings.fovSetting);

  const hook = keyHookOf(c);
  const before = c.originalHookCalls;
  hook(47, true);
  check('zoom: V (LWJGL 47) zooms', c.settings.fovSetting === 25, c.settings.fovSetting);

  hook(47, true);  /* key repeat: OS autorepeat, must not toggle */
  check('zoom: autorepeat does not unzoom', c.settings.fovSetting === 25, c.settings.fovSetting);

  hook(47, false);
  check('zoom: releasing V keeps the zoom (it is a toggle)', c.settings.fovSetting === 25, c.settings.fovSetting);

  hook(47, true);
  check('zoom: second press restores the old fov exactly', c.settings.fovSetting === 70, c.settings.fovSetting);
  hook(47, false);

  check('zoom: the client original still runs', c.originalHookCalls > before, c.originalHookCalls - before);

  press(c, 86);  /* DOM-style V */
  check('zoom: V as keyCode 86 also zooms', c.settings.fovSetting === 25, c.settings.fovSetting);
  press(c, 86);
  check('zoom: and unzooms', c.settings.fovSetting === 70, c.settings.fovSetting);

  press(c, 30);  /* A */
  press(c, 57);  /* space */
  check('zoom: other keys are ignored', c.settings.fovSetting === 70, c.settings.fovSetting);

  /* fov changed by someone else while zoomed */
  press(c, 47);
  c.settings.fovSetting = 90;
  c.fire('update');
  check('zoom: external fov change drops the zoom', c.settings.fovSetting === 90, c.settings.fovSetting);
  press(c, 47);
  check('zoom: after dropping, V zooms from the new fov', c.settings.fovSetting === 25, c.settings.fovSetting);

  check('zoom: never drives the client tick', c.onUpdateCalls === 0, c.onUpdateCalls);
  check('zoom: logged the hook it used',
    c.log.some(l => l.indexOf('hooked ' + methodKey('net.minecraft.client.settings.KeyBinding', 'setKeyBindState')) !== -1),
    c.log.find(l => /hooked/.test(l)));
}

console.log('--- Zoom: no key hook, borrows a keybinding (fallback) ---');
{
  const c = makeClient({ withKeyHook: false });
  c.run('Zoom');
  c.fire('load');

  const kb = c.settings.keyBindSmoothCamera;
  check('zoom: fallback rebinds the borrowed keybind to V', kb.keyCode === 47, kb.keyCode);
  check('zoom: fallback logged that it borrowed a keybind',
    c.log.some(l => /borrowed keyBindSmoothCamera/.test(l)));

  c.fire('update');
  check('zoom: idle ticks do not zoom', c.settings.fovSetting === 70, c.settings.fovSetting);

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
  check('zoom: fallback never drives the client tick', c.onUpdateCalls === 0, c.onUpdateCalls);
}

console.log('--- Zoom: nothing reachable at all ---');
{
  const c = makeClient({ withKeyHook: false });
  c.settingsTarget.$keyBindSmoothCamera = null;
  c.run('Zoom');
  c.fire('load');
  c.fire('update');
  check('zoom: inert mod does not throw', true);
  check('zoom: says why it is inert',
    c.log.some(l => /not reachable/.test(l)), c.log.filter(l => /reachable/.test(l))[0]);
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
  check('probe: lists the key hooks a V-key zoom needs',
    /KeyBinding_setKeyBindState/.test(atLoad), (atLoad.match(/KeyBinding_setKeyBindState.*/) || [])[0]);
  check('probe: reports KeyBinding as reachable', /settings\.KeyBinding : FOUND/.test(atLoad));

  check('probe: no player fields before a player exists', !/mod2efi probe: player/.test(atLoad));
  check('probe: no "undefined" player lines before a world', !/player\.posX/.test(atLoad));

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
  /* the settings object exists but is empty, as it is during load */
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
  check('probe: late path also never drives the tick', c.onUpdateCalls === 0, c.onUpdateCalls);
}

console.log(ok ? '\nMODS OK' : '\nMODS FAILED');
process.exit(ok ? 0 : 1);
