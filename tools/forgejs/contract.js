/* What a jar needs in order to run.
 *
 * This is the anti-shortcut layer. A Forge jar does not "mostly work" by
 * guessing: it references a fixed set of Forge API symbols and a fixed set of
 * Minecraft symbols, and every one of them has to resolve to something real.
 * So before anything is translated or executed, this reads the jar and states
 * the contract:
 *
 *   - which @Mod class exists, and its modid/name/version
 *   - which loader phases it wants (preInit / init / postInit / loadComplete)
 *   - every @SubscribeEvent handler and the exact event it listens for
 *   - every Forge API symbol it references  -> the Forge layer must implement it
 *   - every Minecraft symbol it references  -> must bind to the live client
 *   - whether it is a coremod (ASM), which cannot be supported by binding
 *
 * The point is that "unresolved" is a hard error per jar, never a silent no-op.
 * A stub that returns undefined would make a mod look loaded and behave wrong,
 * which is exactly the failure mode this exists to prevent.
 *
 * Runs on Uint8Array with no Node globals; see bytes.js.
 */

const { parse } = require('../mod2efi/lib/classfile');
const forge = require('../mod2efi/lib/forge');
const { compat } = require('./bytes');

/* the jar's file map, with every buffer adapted for the Node-shaped readers */
function adaptFiles(files) {
  const out = new Map();
  const names = files.keys ? [...files.keys()] : Object.keys(files);
  names.forEach(name => {
    const raw = files.get ? files.get(name) : files[name];
    out.set(name, typeof raw === 'string' ? raw : compat(raw));
  });
  return out;
}

function ownerOf(ref) {
  if (typeof ref === 'string') return ref.split('#')[0].split('->')[0].trim();
  if (ref && typeof ref === 'object') return String(ref.owner || ref.cls || '');
  return '';
}

const isForgeSymbol = n => /^cpw\.mods\.fml\./.test(n) || /^net\.minecraftforge\./.test(n);
const isMcSymbol = n => /^net\.minecraft\./.test(n);

/**
 * @param files Map<string, Uint8Array> | {name: Uint8Array}
 * @param opts.resolve optional (className) => boolean — in the page this is
 *        ModAPI.reflect.getClassById; offline it can be omitted.
 */
function contract(files, opts = {}) {
  const smart = adaptFiles(files);
  const manifest = forge.readManifest(smart);

  const classes = [];
  const broken = [];
  [...smart.keys()].filter(n => n.endsWith('.class') && !n.startsWith('META-INF/versions/'))
    .forEach(name => {
      try {
        classes.push(parse(smart.get(name)));
      } catch (e) {
        broken.push({ file: name, error: e.message });
      }
    });

  const info = forge.forgeInfo(classes, smart, manifest);
  const isForge = Boolean(forge.looksForge(smart, manifest) || info.modClasses.length);

  /* every symbol the jar's own bytecode names */
  const forgeSyms = new Set();
  const mcSyms = new Set();
  classes.forEach(cls => {
    const refs = cls.refs || {};
    (refs.classes || []).forEach(n => {
      if (isForgeSymbol(n)) forgeSyms.add(n);
      else if (isMcSymbol(n)) mcSyms.add(n);
    });
    (refs.methods || []).forEach(r => {
      const n = ownerOf(r);
      if (isForgeSymbol(n)) forgeSyms.add(n);
      else if (isMcSymbol(n)) mcSyms.add(n);
    });
    (refs.fields || []).forEach(r => {
      const n = ownerOf(r);
      if (isForgeSymbol(n)) forgeSyms.add(n);
      else if (isMcSymbol(n)) mcSyms.add(n);
    });
  });

  /* the assets a content mod needs the client's model loader to eat */
  const assets = { models: [], textures: 0, lang: [], sounds: 0, other: 0 };
  [...smart.keys()].forEach(n => {
    if (/^assets\/.+\.json$/.test(n) && /\/models\//.test(n)) assets.models.push(n);
    else if (/^assets\/.+\.(png|jpg)$/.test(n)) assets.textures++;
    else if (/^assets\/.+\/lang\/.+\.lang$/.test(n)) assets.lang.push(n);
    else if (/^assets\/.+\/sounds\//.test(n)) assets.sounds++;
    else if (/^assets\//.test(n)) assets.other++;
  });

  /* coremods rewrite Minecraft's own classes through ASM. Binding cannot
     emulate that: there is no bytecode to rewrite at the point we run. */
  const coremodReasons = [];
  if (manifest.FMLCorePlugin) coremodReasons.push('manifest FMLCorePlugin: ' + manifest.FMLCorePlugin);
  if (manifest.TweakClass) coremodReasons.push('manifest TweakClass: ' + manifest.TweakClass);
  if (manifest.MixinConfigs) coremodReasons.push('manifest MixinConfigs: ' + manifest.MixinConfigs);
  info.asm.forEach(a => coremodReasons.push('transformer ' + a.cls
    + (a.interfaces.length ? ' (' + a.interfaces.join(', ') + ')' : '')));
  if (forge.accessTransformer(smart)) coremodReasons.push('META-INF/accesstransformer.cfg');

  const resolve = typeof opts.resolve === 'function' ? opts.resolve : null;
  const missing = resolve ? [...mcSyms].filter(n => {
    try { return !resolve(n); } catch (e) { return true; }
  }).sort() : [];

  const verdict = {
    status: 'needs-forge-runtime',
    reasons: []
  };
  if (!isForge) {
    verdict.status = 'not-forge';
    verdict.reasons.push('no @Mod class, mcmod.info or mods.toml — nothing to load');
  } else if (coremodReasons.length) {
    verdict.status = 'refused';
    verdict.reasons = coremodReasons;
  } else if (missing.length) {
    verdict.status = 'missing-bindings';
    verdict.reasons.push(missing.length + ' Minecraft symbols are not on this client');
  } else {
    verdict.reasons.push(forgeSyms.size + ' Forge API symbols to provide, '
      + mcSyms.size + ' Minecraft symbols to bind');
  }

  return {
    manifest,
    isForge,
    mods: info.modClasses,
    handlers: info.handlers,
    inits: info.inits,
    clientOnly: info.clientOnly,
    serverOnly: info.serverOnly,
    coremod: { present: coremodReasons.length > 0, reasons: coremodReasons, transformers: info.asm },
    api: { forge: [...forgeSyms].sort(), minecraft: [...mcSyms].sort(), missing },
    assets,
    classes: classes.length,
    broken,
    verdict
  };
}

/* a stable, greppable rendering of the contract */
function render(c, jarName) {
  const out = [];
  out.push('=== ' + (jarName || 'jar') + ' ===');
  out.push(c.isForge ? 'Forge jar: yes' : 'Forge jar: NO');
  c.mods.forEach(m => out.push('  mod: ' + m.modid + ' "' + m.name + '" ' + m.version
    + (m.cls ? '  @ ' + m.cls : '')));
  out.push('  classes: ' + c.classes + (c.broken.length ? ' (' + c.broken.length + ' unparsed)' : ''));
  out.push('  phases: ' + (c.inits.length ? c.inits.map(i => i.phase + '(' + i.method + ')').join(', ') : 'none'));
  out.push('  @SubscribeEvent handlers: ' + c.handlers.length);
  c.handlers.forEach(h => out.push('    ' + h.cls + '#' + h.method + '  <- ' + h.event
    + (h.priority ? '  priority ' + h.priority : '')));
  out.push('  Forge API symbols: ' + c.api.forge.length);
  c.api.forge.forEach(s => out.push('    ' + s));
  out.push('  Minecraft symbols: ' + c.api.minecraft.length
    + (c.api.missing.length ? ', ' + c.api.missing.length + ' NOT on this client' : ''));
  c.api.missing.forEach(s => out.push('    MISSING ' + s));
  out.push('  assets: ' + c.assets.models.length + ' models, ' + c.assets.textures
    + ' textures, ' + c.assets.lang.length + ' lang files');
  out.push('  coremod: ' + (c.coremod.present ? c.coremod.reasons.join('; ') : 'no'));
  out.push('  verdict: ' + c.verdict.status + ' — ' + c.verdict.reasons.join('; '));
  return out.join('\n');
}

module.exports = { contract, render, adaptFiles };
