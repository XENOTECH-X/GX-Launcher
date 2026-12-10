/* Forge-shaped jars: 1.12.2 `@Mod` + `@SubscribeEvent`, 1.13+ `mods.toml`,
   NeoForge, and the 1.12 coremod path (IFMLLoadingPlugin / IClassTransformer /
   access transformers). Nothing here runs Java: it is all annotation and
   bytecode-reference reading, same as the Fabric side. */

/* ---------------- MANIFEST.MF ---------------- */

/** Parses META-INF/MANIFEST.MF, including the 72-byte line continuations. */
function readManifest(files) {
  const buf = files.get('META-INF/MANIFEST.MF') || files.get('meta-inf/manifest.mf');
  if (!buf) return {};
  const text = buf.toString('utf8').replace(/\r\n?/g, '\n');
  const attrs = {};
  let key = null;
  text.split('\n').forEach(line => {
    if (!line) return;
    if (line[0] === ' ' || line[0] === '\t') {          // continuation of the last value
      if (key) attrs[key] += line.slice(1);
      return;
    }
    const i = line.indexOf(':');
    if (i === -1) return;
    key = line.slice(0, i).trim();
    attrs[key] = line.slice(i + 1).trim();
  });
  return attrs;
}

/* ---------------- names ---------------- */

const MOD_ANN = [
  'net.minecraftforge.fml.common.Mod',        // 1.12 and 1.13+
  'net.neoforged.fml.common.Mod'              // NeoForge
];
const SUBSCRIBE_ANN = [
  'net.minecraftforge.fml.common.eventhandler.SubscribeEvent', // 1.12
  'net.minecraftforge.eventbus.api.SubscribeEvent',            // 1.13+
  'net.neoforged.bus.api.SubscribeEvent'
];
const INIT_ANN = [
  'net.minecraftforge.fml.common.Mod$EventHandler',
  'net.neoforged.fml.common.Mod$EventHandler'
];
const SIDE_ONLY_ANN = ['net.minecraftforge.fml.relauncher.SideOnly', 'net.neoforged.api.distmarker.OnlyIn'];

const ASM_INTERFACES = [
  'net.minecraftforge.fml.relauncher.IFMLLoadingPlugin',
  'net.minecraftforge.fml.relauncher.IClassTransformer',
  'net.minecraftforge.fml.common.asm.transformers.deobf.FMLDeobfuscatingRemapper',
  'net.minecraft.launchwrapper.IClassTransformer'
];

const dotted = s => String(s || '').replace(/\//g, '.');

/* ---------------- event → EFI event ---------------- */

const FORGE_EVENTS = [
  [/TickEvent\$(ClientTickEvent|RenderTickEvent)$/, 'update'],
  [/RenderGameOverlayEvent/, 'drawhud'],
  [/RenderWorldLastEvent/, 'frame'],
  [/InputEvent\$/, 'key'],
  [/(Client|Server)ChatEvent$/, 'sendchatmessage'],
  [/ClientChatReceivedEvent/, 'sendchatmessage'],
  [/PacketEvent/, 'packet'],
  [/PlayerLoggedInEvent|PlayerLoggedOutEvent/, 'update'],
  [/LivingUpdateEvent|EntityJoinWorldEvent|ClientConnectedToServerEvent/, 'update']
];

/** Events that have no EFI equivalent but do have an obvious home. */
const FORGE_HINTS = [
  [/RenderTooltipEvent|ItemTooltipEvent/, 'tooltip/hover rendering — no event for it, draw it in the HUD overlay'],
  [/GuiScreenEvent/, 'GUI screen hooks — nearest is drawhud, or replace the screen'],
  [/ConfigChangedEvent|IMC|InterModComms/, 'mod interop — nothing to port, drop it'],
  [/Register|RegistryEvent/, 'registry events — the registry is fixed in a browser client'],
  [/PlayerInteractEvent|BlockEvent|ItemCraftedEvent/, 'server-side gameplay — the client cannot do this']
];

function hintFor(eventClass) {
  const name = dotted(eventClass);
  for (const [re, hint] of FORGE_HINTS) if (re.test(name)) return hint;
  return '';
}

/** The EFI event that stands in for a Forge event class, or null. */
function efiEventFor(eventClass) {
  const name = dotted(eventClass);
  for (const [re, ev] of FORGE_EVENTS) if (re.test(name)) return ev;
  return null;
}

/** Parameter types of a JVM method descriptor, as dotted names. */
function paramTypes(desc) {
  const out = [];
  const s = String(desc || '');
  const inner = s.slice(s.indexOf('(') + 1, s.lastIndexOf(')'));
  const re = /L([^;]+);|\[(?:L([^;]+);|[A-Z])|([ZCBSIFJD])/g;
  let m;
  while ((m = re.exec(inner))) {
    if (m[1]) out.push(dotted(m[1]) + (out.length >= 0 && s[m.index - 1] === '[' ? '[]' : ''));
    else if (m[2]) out.push(dotted(m[2]) + '[]');
    else if (m[3]) out.push(m[3]);
  }
  return out;
}

/* ---------------- detection ---------------- */

const has = (list, name) => list.some(t => t === name);

/**
 * Everything Forge about a jar, from its classes.
 * Returns { modClasses, handlers, inits, asm, clientOnly, serverOnly, annotations }.
 */
function forgeInfo(classes, files, manifest) {
  const modClasses = [];
  const handlers = [];
  const inits = [];
  const asm = [];
  let clientOnly = false;
  let serverOnly = false;

  classes.forEach(cls => {
    const clsAnn = cls.annotations || [];
    const name = dotted(cls.name);

    const modAnn = clsAnn.find(a => has(MOD_ANN, a.type));
    if (modAnn) {
      modClasses.push({
        cls: name,
        modid: String(modAnn.values.value || modAnn.values.modid || ''),
        name: String(modAnn.values.name || ''),
        version: String(modAnn.values.version || ''),
        dependencies: String(modAnn.values.dependencies || ''),
        guiFactory: String(modAnn.values.guiFactory || ''),
        clientSideOnly: modAnn.values.clientSideOnly === true,
        serverSideOnly: modAnn.values.serverSideOnly === true
      });
      if (modAnn.values.clientSideOnly === true) clientOnly = true;
      if (modAnn.values.serverSideOnly === true) serverOnly = true;
    }

    /* @SideOnly(Side.SERVER) on the mod class means the whole jar is server side */
    clsAnn.filter(a => has(SIDE_ONLY_ANN, a.type)).forEach(a => {
      const side = (a.values.value && a.values.value.name) || '';
      if (side === 'CLIENT') clientOnly = true;
      if (side === 'SERVER' && modAnn) serverOnly = true;
    });

    (cls.methods || []).forEach(m => {
      (m.annotations || []).forEach(a => {
        if (has(SUBSCRIBE_ANN, a.type)) {
          const params = paramTypes(m.desc);
          const event = params[0] || '';
          handlers.push({
            cls: name,
            method: m.name,
            event,
            efi: efiEventFor(event),
            hint: hintFor(event),
            priority: (a.values.priority && a.values.priority.name) || '',
            receiveCanceled: a.values.receiveCanceled === true
          });
        }
        if (has(INIT_ANN, a.type)) {
          inits.push({ cls: name, method: m.name, phase: phaseOf(paramTypes(m.desc)[0]) });
        }
      });
    });

    /* coremod path: ASM transformers and loading plugins */
    const ifaces = (cls.interfaces || []).map(dotted);
    const isAsm = ifaces.some(i => ASM_INTERFACES.indexOf(i) !== -1)
      || (cls.superName && /ClassTransformer/.test(dotted(cls.superName)));
    if (isAsm) {
      asm.push({
        cls: name,
        interfaces: ifaces.filter(i => ASM_INTERFACES.indexOf(i) !== -1),
        targets: (cls.strings || []).filter(s => /^net\.minecraft/.test(s)).slice(0, 30)
      });
    }
  });

  if (manifest.FMLCorePlugin) {
    asm.push({ cls: manifest.FMLCorePlugin, interfaces: ['FMLCorePlugin'], targets: [] });
  }

  return { modClasses, handlers, inits, asm, clientOnly, serverOnly };
}

function phaseOf(eventClass) {
  const n = dotted(eventClass);
  if (/PreInitialization/.test(n)) return 'preInit';
  if (/InitializationEvent/.test(n)) return 'init';
  if (/PostInitialization/.test(n)) return 'postInit';
  if (/LoadComplete/.test(n)) return 'loadComplete';
  return n ? 'init' : '';
}

/** Forge-flavoured files that mean "this jar is a Forge mod". */
function looksForge(files, manifest) {
  return Boolean(
    files.get('mcmod.info')
    || files.get('META-INF/mods.toml')
    || files.get('META-INF/neoforge.mods.toml')
    || manifest.FMLCorePlugin
    || manifest.MixinConfigs
    || manifest.TweakClass
    || manifest['FMLCorePluginContainsFMLMod']
  );
}

/** META-INF/accesstransformer.cfg — the Forge cousin of an access widener. */
function accessTransformer(files) {
  const buf = files.get('META-INF/accesstransformer.cfg');
  if (!buf) return null;
  const lines = buf.toString('utf8').split(/\r?\n/)
    .map(l => l.trim())
    .filter(l => l && l[0] !== '#');
  return { count: lines.length, sample: lines.slice(0, 5) };
}

module.exports = {
  readManifest, forgeInfo, looksForge, accessTransformer, efiEventFor, hintFor, paramTypes,
  MOD_ANN, SUBSCRIBE_ANN, INIT_ANN, ASM_INTERFACES
};
