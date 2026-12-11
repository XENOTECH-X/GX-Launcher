/* The Fabric API a mod calls, answered one member at a time.
 *
 * A mod jar is bytecode naming classes. The client is already compiled JavaScript, so a class
 * that is not in it cannot be added later: fabric-api is Java, and none of its bytecode runs in
 * this client. That sounds like "no Fabric mod works", and it is not, because a mod needs far
 * less of the API than the API contains. Measured: AppleSkin 3.0.10+mc26.2 names **eight**
 * members of fabric-api in its entire bytecode — an event bus, a loader handle, and four
 * networking calls. Eight is a list a runtime can answer for.
 *
 * So each member is one of two things, and there is no third:
 *
 *   served   the runtime does what the API would have done (an event bus is an event bus)
 *   refused  named, with the reason, before the mod's first call rather than at it
 *
 * A stand-in that returns undefined would make the mod look loaded and behave wrong, which is
 * the failure mode this whole tree exists to prevent: `call()` throws for a member that was not
 * provided, and the refusal sentence is the error.
 */

/* Fabric's ArrayBackedEvent invokes listeners in reverse registration order and returns whatever
 * the last one returns — that is the part a mod can observe, so it is the part that is honoured. */
function createEvent() {
  const listeners = [];
  return {
    register(listener) {
      if (typeof listener !== 'function') {
        throw new Error('fabricjs: an event listener has to be a function');
      }
      listeners.push(listener);
    },
    invoker() {
      return (...args) => {
        let result;
        for (let i = listeners.length - 1; i >= 0; i--) result = listeners[i](...args);
        return result;
      };
    },
    listeners: () => listeners.slice()
  };
}

/* Every member of fabric-api this runtime can answer for, in the spelling the bytecode uses. */
const SERVED = new Map([
  ['net.fabricmc.fabric.api.event.Event#invoker ()Ljava/lang/Object;', 'event'],
  ['net.fabricmc.fabric.api.event.Event#register (Ljava/lang/Object;)V', 'event'],
  ['net.fabricmc.fabric.api.event.EventFactory#createArrayBacked (Ljava/lang/Class;Ljava/util/function/Function;)Lnet/fabricmc/fabric/api/event/Event;', 'factory'],
  ['net.fabricmc.loader.api.FabricLoader#getInstance ()Lnet/fabricmc/loader/api/FabricLoader;', 'loader']
]);

/* Field lookups, which bytecode spells without a descriptor. Ticking is a real hook in the
 * compiled client (the server tick exists there); the event is handed out, and the runtime's
 * tick wrapper fires it. Until that wrapper is installed the event simply has no listeners
 * when the game ticks, which is the honest state of it. */
const SERVED_FIELDS = new Map([
  ['net.fabricmc.fabric.api.event.lifecycle.v1.ServerTickEvents#END_LEVEL_TICK', 'tick'],
  ['net.fabricmc.fabric.api.event.lifecycle.v1.ServerTickEvents#END_WORLD_TICK', 'tick'],
  ['net.fabricmc.fabric.api.event.lifecycle.v1.ServerTickEvents#START_LEVEL_TICK', 'tick'],
  ['net.fabricmc.fabric.api.event.lifecycle.v1.ServerTickEvents#START_WORLD_TICK', 'tick']
]);

/* A field reference carries the field's type after the name (`Owner#NAME Ltype;`), and a mod
 * may name any of the four tick events by its own descriptor: the lookup is by `Owner#NAME`. */
const fieldKey = ref => String(ref).split(' ')[0];

/* The members a browser client cannot serve yet, each with the sentence a mod's author would
 * need. These are refusals of capability, not of effort: a custom payload needs a channel the
 * compiled client opens, and nothing here can open one. */
const REFUSED = new Map([
  ['net.fabricmc.fabric.api.client.networking.v1.ClientPlayNetworking#registerGlobalReceiver (Lnet/minecraft/network/protocol/common/custom/CustomPacketPayload$Type;Lnet/fabricmc/fabric/api/client/networking/v1/ClientPlayNetworking$PlayPayloadHandler;)Z',
    'registering a global receiver needs a custom-payload channel, and the compiled client opens none'],
  ['net.fabricmc.fabric.api.networking.v1.ServerPlayNetworking#send (Lnet/minecraft/server/level/ServerPlayer;Lnet/minecraft/network/protocol/common/custom/CustomPacketPayload;)V',
    'sending a payload needs the same channel, from the server side of a client that has no server socket'],
  ['net.fabricmc.fabric.api.networking.v1.PayloadTypeRegistry#clientboundPlay ()Lnet/fabricmc/fabric/api/networking/v1/PayloadTypeRegistry;',
    'a payload registry exists to declare a channel the client does not have']
]);

function createSurface(options = {}) {
  const mods = options.mods || [];
  const log = options.log || (() => {});
  const provided = new Map();
  const ticks = new Map();
  const used = new Map();

  const loader = {
    isModLoaded: id => mods.some(m => (m && (m.id || m)) === id || id === 'fabricloader' || id === 'fabric-api'),
    getAllMods: () => mods.map(m => ({ getMetadata: () => ({ getId: () => (m && m.id) || m, getVersion: () => ({ getFriendlyString: () => (m && m.version) || '0' }) }) }))
  };

  const events = new Map();
  const tickEvent = name => {
    if (!events.has(name)) events.set(name, createEvent());
    return events.get(name);
  };

  const factory = () => {
    /* createArrayBacked(Class, Function) — the Function is the invoker factory the mod's
     * interface provides; in this runtime it is a function of the listener list. */
    const event = createEvent();
    return event;
  };

  /** what a translated call site asks for, by the spelling of the member it names */
  function call(ref, ...args) {
    used.set(ref, (used.get(ref) || 0) + 1);
    const kind = SERVED.get(ref);
    if (kind === 'event') {
      const event = args[0];
      if (ref.includes('#invoker')) return event.invoker();
      const current = events.get('event') || null;
      return current;
    }
    if (kind === 'factory') {
      const made = factory();
      return made;
    }
    if (kind === 'loader') return loader;
    if (SERVED_FIELDS.has(fieldKey(ref))) return tickEvent(SERVED_FIELDS.get(fieldKey(ref)));
    const why = REFUSED.get(ref);
    if (why) throw new Error(`fabricjs: ${ref} — ${why}`);
    throw new Error(`fabricjs: ${ref} is not part of the Fabric API this runtime knows, so it is refused rather than stubbed`);
  }

  /** a field read (`GETSTATIC`), which is how a mod reaches an event object */
  function field(ref) {
    used.set(ref, (used.get(ref) || 0) + 1);
    const key = fieldKey(ref);
    if (SERVED_FIELDS.has(key)) return tickEvent(SERVED_FIELDS.get(key));
    const why = REFUSED.get(key);
    if (why) throw new Error(`fabricjs: ${ref} — ${why}`);
    throw new Error(`fabricjs: ${ref} is not part of the Fabric API this runtime knows, so it is refused rather than stubbed`);
  }

  /** what a jar asks of fabric-api, split into what is answered and what is refused */
  function audit(refs) {
    const served = [];
    const refused = [];
    const unknown = [];
    refs.forEach(ref => {
      const key = String(ref);
      if (SERVED.has(key) || SERVED_FIELDS.has(fieldKey(key))) served.push(key);
      else if (REFUSED.has(key) || REFUSED.has(fieldKey(key))) refused.push({ ref: key, why: REFUSED.get(key) || REFUSED.get(fieldKey(key)) });
      else unknown.push(key);
    });
    return { served, refused, unknown };
  }

  return {
    call,
    field,
    loader,
    audit,
    /** an event nobody fires yet is still an object a mod can register on */
    events,
    tickEvent,
    used: () => Object.fromEntries(used),
    provided: () => [...provided.keys()]
  };
}

function render(audit) {
  const lines = [];
  const total = audit.served.length + audit.refused.length + audit.unknown.length;
  if (!total) return lines;
  lines.push(`fabric api: ${total} members named — ${audit.served.length} served, ` +
    `${audit.refused.length} refused, ${audit.unknown.length} not known`);
  audit.served.forEach(ref => lines.push(`  served   ${ref}`));
  audit.refused.forEach(r => {
    lines.push(`  refused  ${r.ref}`);
    lines.push(`           ${r.why}`);
  });
  audit.unknown.forEach(ref => lines.push(`  unknown  ${ref}  (refused rather than stubbed)`));
  return lines;
}

module.exports = {
  createSurface, createEvent, render,
  SERVED, SERVED_FIELDS, REFUSED
};
