/* What the EFI clients in this repo actually give a mod.
 *
 * Read straight out of the clients: every `ModAPI.events.newEvent("…")` call in
 * game/efi-1.12.2/index.html and game/efi-1.8.8/index.html, plus the
 * `globalThis.modapi_specialevents` list in the `modapi_patchesreg_events` block.
 *
 * This matters because ModAPI.addEventListener() is strict:
 *
 *     if (types.includes(name) || name.startsWith("custom:")) { …register… }
 *     else { throw new Error("[ModAPI] This event does not exist!"); }
 *
 * So one invented event name kills the rest of a mod at load. The scaffold must
 * only ever register names from this list, and say plainly when a port needs a
 * hook that has no event at all. */

const CLIENT_EVENTS = [
  'bootstrap',           // inside net.minecraft.init.Bootstrap.register — items/blocks are up
  'frame',               // before Minecraft.runTick, i.e. once per frame
  'load',                // after every mod script has run
  'processcommand',      // a chat line was submitted
  'receivechatmessage',  // a chat line arrived
  'sendchatmessage',     // the local player is about to send chat
  'serverstart',         // integrated server started (server side)
  'serverstop',          // integrated server stopped (server side)
  'tick',                // integrated server tick (server side)
  'update'               // ModAPI.onUpdate — once per client tick
];

/* Registered through `modapi_specialevents`, but nothing in the client
   dispatches them: only a "patcher" plugin does. Listening is legal; whether it
   ever fires depends on the client build. */
const PATCHER_EVENTS = ['render'];

/* Events a Fabric/Forge mod expects that simply do not exist here. Each becomes
   a hook instruction instead of a listener. */
const HOOKS = {
  drawhud: {
    title: 'HUD drawing',
    lines: [
      'this client has no drawhud event. A DOM overlay is the way: create one',
      'element once and update its text/position from "update" or "frame".',
      'raw GL from "frame" is erased by the frame that follows it, so GL only',
      'works inside a "render" listener — and only if a patcher dispatches it.'
    ]
  },
  key: {
    title: 'key input',
    lines: [
      'there is no key event. Hook the key yourself:',
      '  ModAPI.hooks.methods[...Keyboard.getEventKey...] — or poll the key state',
      'in an "update" handler (Keyboard.isKeyDown), which is what the mods in',
      'mods/ end up doing.'
    ]
  },
  packet: {
    title: 'packets',
    lines: [
      'there is no packet event. A pure client can watch chat through',
      '"sendchatmessage" / "receivechatmessage", and send with ModAPI.network;',
      'anything on a custom channel needs a server that speaks it.'
    ]
  },
  settings: {
    title: 'settings',
    lines: ['ModAPI.require("settings") gives you GameSettings; call settings.reload() after a change.']
  },
  player: {
    title: 'player',
    lines: ['ModAPI.require("player") gives you ModAPI.player (EntityPlayerSP).']
  }
};

/** Is this a name addEventListener() will accept? */
function isEvent(name) {
  return CLIENT_EVENTS.indexOf(name) !== -1 || PATCHER_EVENTS.indexOf(name) !== -1;
}

function isPatcherEvent(name) {
  return PATCHER_EVENTS.indexOf(name) !== -1;
}

/** How to port an event that has no ModAPI listener. */
function hook(event) {
  return HOOKS[event] || {
    title: event,
    lines: ['this client registers no event called "' + event + '" — attach the behaviour',
      'to the nearest of update / frame, or drop it.']
  };
}

module.exports = { CLIENT_EVENTS, PATCHER_EVENTS, HOOKS, isEvent, isPatcherEvent, hook };
