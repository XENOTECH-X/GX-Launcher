/* Reads a Fabric *or Forge* mod jar and works out what porting it to the
   EaglerForge / EFI ModAPI actually involves.

   Deliberately honest: it does not pretend a jar can be run. It reads the
   classes, the mixin annotations / Forge event handlers, and the Minecraft
   surface the mod touches, then says whether the port is a scaffold job
   (events + state), an assisted job (patches that need hand-written JS), or a
   manual one (ASM coremods, @Overwrite, access transformers, server-only code). */

const { parse } = require('./classfile');
const forge = require('./forge');
const { translate, argCount } = require('./translate');

const GL_PREFIXES = ['org.lwjgl', 'org/lwjgl'];

const MAX_CLASSES = 600;
const MAX_CLASS_BYTES = 6 * 1024 * 1024;

function isMc(name) {
  const dot = String(name || '').replace(/\//g, '.');
  return dot.startsWith('net.minecraft') || dot.startsWith('com.mojang')
    || dot.startsWith('net.minecraftforge') || dot.startsWith('net.neoforged');
}

function isGl(name) {
  const dot = String(name || '').replace(/\//g, '.');
  return dot.startsWith('org.lwjgl');
}

function json(files, name) {
  const buf = files.get(name);
  if (!buf) return null;
  try { return JSON.parse(buf.toString('utf8')); } catch (e) { return null; }
}

function text(files, name) {
  const buf = files.get(name);
  return buf ? buf.toString('utf8') : null;
}

/* ---------------- metadata ---------------- */

const placeholder = v => /^\$\{.*\}$/.test(String(v || '').trim());

function basemeta(patch) {
  return Object.assign({
    loader: 'unknown',
    id: '', name: '', version: '', description: '', authors: [],
    entrypoints: {}, mixinConfigs: [], accessWidener: '',
    mcVersion: '', dependencies: ''
  }, patch);
}

function metadata(files) {
  const manifest = forge.readManifest(files);

  const fabric = json(files, 'fabric.mod.json');
  if (fabric) {
    const authors = [].concat(fabric.authors || [], fabric.contributors || [])
      .map(a => (typeof a === 'string' ? a : (a && a.name) || ''))
      .filter(Boolean);
    return basemeta({
      loader: 'fabric',
      id: fabric.id || '',
      name: fabric.name || fabric.id || '',
      version: String(fabric.version || ''),
      description: fabric.description || '',
      authors,
      entrypoints: fabric.entrypoints || {},
      mixinConfigs: [].concat(fabric.mixins || []).map(m => (typeof m === 'string' ? m : m && m.config))
        .filter(Boolean),
      accessWidener: fabric.accessWidener || '',
      mcVersion: String(fabric.depends && fabric.depends.minecraft ? fabric.depends.minecraft : ''),
      manifest
    });
  }

  /* mcmod.info is 1.12.2 and older: an array, or an object with modList */
  let info = json(files, 'mcmod.info');
  if (info && !Array.isArray(info)) info = info.modList || info;
  const infoList = Array.isArray(info) ? (info[0] || {}) : (info || {});

  const toml = text(files, 'META-INF/mods.toml') || text(files, 'META-INF/neoforge.mods.toml');
  const tomlGet = re => {
    const m = toml ? new RegExp(re, 'im').exec(toml) : null;
    return m ? m[1] : '';
  };
  const neo = Boolean(text(files, 'META-INF/neoforge.mods.toml'));

  if (files.get('mcmod.info') || toml || forge.looksForge(files, manifest)) {
    const pick = (infoKey, tomlRe) => {
      const fromInfo = infoList[infoKey];
      if (fromInfo !== undefined && !placeholder(fromInfo)) return String(fromInfo);
      const fromToml = tomlRe ? tomlGet(tomlRe) : '';
      return fromToml || '';
    };
    const authorList = [].concat(infoList.authorList || infoList.authors || [])
      .map(a => (typeof a === 'string' ? a : (a && a.name) || ''))
      .filter(Boolean)
      .concat(tomlGet('^\\s*authors\\s*=\\s*"([^"]*)"').split(/[,;]/).map(s => s.trim()).filter(Boolean));

    const mixinConfigs = [];
    String(manifest.MixinConfigs || '').split(/[,;]/).map(s => s.trim()).filter(Boolean)
      .forEach(c => mixinConfigs.push(c));

    return basemeta({
      loader: neo ? 'neoforge' : 'forge',
      id: pick('modid', 'modId\\s*=\\s*"([^"]+)"'),
      name: pick('name', 'displayName\\s*=\\s*"([^"]+)"'),
      version: pick('version', '^\\s*version\\s*=\\s*"([^"]+)"'),
      description: pick('description', 'description\\s*=\\s*"([^"]*)"'),
      authors: [...new Set(authorList)],
      entrypoints: {},
      mixinConfigs,
      accessWidener: '',
      mcVersion: pick('mcversion', '^\\s*mcVersionRange\\s*=\\s*"([^"]+)"'),
      dependencies: String(infoList.dependencies || '') || tomlGet('modId\\s*=\\s*"([^"]+)"'),
      manifest
    });
  }

  return basemeta({ manifest });
}

/** Fill the gaps from the @Mod annotation, which is always in the bytecode. */
function enrich(meta, forgeInfo) {
  const mod = forgeInfo.modClasses[0];
  if (mod) {
    if (!meta.id && mod.modid) meta.id = mod.modid;
    if (!meta.name && mod.name) meta.name = mod.name;
    if ((!meta.version || placeholder(meta.version)) && mod.version && !placeholder(mod.version)) {
      meta.version = mod.version;
    }
    if (!meta.dependencies && mod.dependencies) meta.dependencies = mod.dependencies;
    meta.guiFactory = mod.guiFactory || '';
  }
  if (!meta.id && meta.manifest && meta.manifest['Implementation-Title']) {
    meta.id = meta.manifest['Implementation-Title'];
  }
  return meta;
}

/* ---------------- mixins ---------------- */

const MIXIN_TYPES = {
  'org.spongepowered.asm.mixin.Mixin': 'mixin',
  'org.spongepowered.asm.mixin.injection.Inject': 'inject',
  'org.spongepowered.asm.mixin.injection.Redirect': 'redirect',
  'org.spongepowered.asm.mixin.injection.ModifyArg': 'modifyarg',
  'org.spongepowered.asm.mixin.injection.ModifyVariable': 'modifyvar',
  'org.spongepowered.asm.mixin.injection.ModifyConstant': 'modifyconst',
  'org.spongepowered.asm.mixin.Overwrite': 'overwrite',
  'org.spongepowered.asm.mixin.Shadow': 'shadow',
  'org.spongepowered.asm.mixin.Unique': 'unique',
  'org.spongepowered.asm.mixin.injection.At': 'at'
};

const listOf = v => (v === undefined || v === null ? [] : (Array.isArray(v) ? v : [v]));

function flattenAt(at) {
  if (!at) return null;
  const a = at.annotation || at;
  const values = (a && a.values) || {};
  return {
    value: values.value || '',
    target: values.target || '',
    ordinal: typeof values.ordinal === 'number' ? values.ordinal : null
  };
}

function mixinOf(cls) {
  const ann = cls.annotations.find(a => a.type === 'org.spongepowered.asm.mixin.Mixin');
  if (!ann) return null;
  const targets = listOf(ann.values.targets).concat(listOf(ann.values.value))
    .map(t => String(t).replace(/\//g, '.'))
    .filter(Boolean);
  const injections = [];
  cls.methods.forEach(m => {
    m.annotations.forEach(a => {
      const kind = MIXIN_TYPES[a.type];
      if (!kind || kind === 'mixin' || kind === 'shadow' || kind === 'unique' || kind === 'at') return;
      /* @Overwrite has no method="" — it replaces the method it sits on */
      if (kind === 'overwrite') {
        injections.push({ kind, method: m.name, at: null, handler: m.name });
        return;
      }
      listOf(a.values.method).forEach(target => {
        injections.push({
          kind,
          method: String(target || ''),
          at: flattenAt(a.values.at),
          handler: m.name
        });
      });
    });
  });
  return { targets, injections };
}

/* ---------------- events / API usage ---------------- */

function guessEvents(refs, mixins, metadataInfo, forgeInfo) {
  const joined = refs.methods.concat(refs.classes).join('\n');
  const events = new Set();

  (forgeInfo ? forgeInfo.handlers : []).forEach(h => { if (h.efi) events.add(h.efi); });
  if (forgeInfo && forgeInfo.inits.length) events.add('bootstrap');

  const touchesTick = mixins.some(m => m.injections.some(i => /^(tick|onTickLink|onUpdate|update)$/i.test(i.method))
    || m.targets.some(t => /\.Minecraft$/.test(t)));
  if (touchesTick) events.add('update');

  if (/GuiIngame|GuiScreen|RenderGameOverlayEvent|RenderGameOverlay|EntityRenderer|drawText|FontRenderer/i.test(joined)
    || mixins.some(m => m.injections.some(i => /render|draw/i.test(i.method)))) {
    events.add('drawhud');
  }
  if (/KeyBinding|Keyboard|InputEvent|KeyInputEvent|onKey|keybind/i.test(joined)) events.add('key');
  if (/sendChatMessage|ClientChatReceivedEvent|ChatComponentText|addChatMessage/i.test(joined)) events.add('sendchatmessage');
  if (/Packet|NetHandlerPlayClient|CPacket|SPacket|ChannelHandlerContext/i.test(joined)) events.add('packet');
  if (/GameSettings|Options|gammaSetting|field_74332|keyBind/i.test(joined)) events.add('settings');
  if (/EntityPlayerSP|EntityPlayer|ClientPlayerEntity/i.test(joined)) events.add('player');
  return [...events];
}

/* ---------------- verdict ---------------- */

function verdictOf(analysis) {
  const blockers = [];
  const cautions = [];
  const notes = [];

  if (analysis.metadata.accessWidener) {
    blockers.push({ kind: 'access-widener', detail: analysis.metadata.accessWidener });
  }
  if (analysis.accessTransformer) {
    blockers.push({
      kind: 'access-transformer',
      detail: analysis.accessTransformer.count + ' line(s) in META-INF/accesstransformer.cfg — the mod widens access to vanilla members, which JS cannot do'
    });
  }
  if (analysis.asm.length) {
    blockers.push({
      kind: 'coremod',
      detail: analysis.asm.map(a => a.cls).join(', ')
        + ' — ASM bytecode transformers rewrite classes at load time; there is no hook for that, the patch has to be rewritten or dropped'
    });
  }
  const overwrites = analysis.mixins.filter(m => m.injections.some(i => i.kind === 'overwrite'));
  if (overwrites.length) {
    blockers.push({
      kind: 'overwrite',
      detail: overwrites.map(m => m.targets.join(',')).join(', ') + ' — an @Overwrite replaces a method outright; that has to be reimplemented in JS'
    });
  }
  if (analysis.serverMixins.length) {
    blockers.push({ kind: 'server-mixin', detail: analysis.serverMixins.join(', ') + ' — server side only, the client never runs it' });
  }
  if (analysis.forge && analysis.forge.serverOnly) {
    blockers.push({ kind: 'server-only', detail: 'the mod is marked server-side only — nothing for a client to port' });
  }

  /* cautions: real work, but not dead ends */
  if (analysis.glRefs.length) {
    cautions.push({
      kind: 'raw-opengl',
      detail: analysis.glRefs.length + ' reference(s) to org.lwjgl — the drawing code has to be rewritten'
        + ' (a HUD can be drawn as a DOM/canvas overlay instead of GL calls)'
    });
    cautions.push({
      kind: 'gl-state',
      detail: 'a raw GL draw that does not restore the colour/blend makes everything drawn after it'
        + ' black (food bar, health bar, inventory icons) — see HUD-DRAWING.md, and wrap draws in Draw.overlay()'
    });
  }
  const textures = analysis.assets.filter(a => /\.png$/i.test(a));
  if (textures.length) {
    cautions.push({
      kind: 'textures',
      detail: textures.length + ' texture(s) in the jar — sprites like ' + textures.slice(0, 2).join(', ')
        + ' are not drawable through the ModAPI; redraw them as CSS/canvas'
    });
  }
  if (analysis.network) {
    cautions.push({
      kind: 'network-protocol',
      detail: 'the mod defines custom packets — a client cannot add a channel to a server it did not choose;'
        + ' the feature only works if the server already has it'
    });
  }
  if (analysis.metadata.guiFactory || analysis.configClasses.length) {
    cautions.push({
      kind: 'config-gui',
      detail: 'Forge config GUI (@Config / guiFactory) — replace it with ModAPI settings or a DOM panel'
    });
  }
  if (analysis.eventBus && !(analysis.forge && analysis.forge.handlers.length)) {
    cautions.push({
      kind: 'event-bus',
      detail: 'the mod registers listeners on MinecraftForge.EVENT_BUS by hand — those registrations have to be traced to find the handlers'
    });
  }

  if (analysis.mixinCount > 8) notes.push(analysis.mixinCount + ' mixin classes — expect to port them one at a time');
  if (analysis.forge && analysis.forge.handlers.length) {
    notes.push(analysis.forge.handlers.length + ' Forge event handler(s) found — each body becomes the matching ModAPI handler');
  }
  if (analysis.forge && analysis.forge.handlers.some(h => !h.efi)) {
    notes.push('handlers on events with no EFI equivalent: '
      + [...new Set(analysis.forge.handlers.filter(h => !h.efi).map(h => h.event))].join(', '));
  }

  /* all drawing and nothing to hang behaviour on: that is a rewrite, not a port */
  if (!blockers.length && analysis.glRefs.length
    && !analysis.events.some(e => e !== 'player' && e !== 'settings')) {
    blockers.push({
      kind: 'render-only',
      detail: 'the mod is pure rendering — every behaviour it has lives in GL calls with no event to attach to'
    });
  }

  const heavy = analysis.mixinCount > 0 || analysis.asm.length
    || analysis.mcClasses.length > 12 || analysis.forge.handlers.length > 0;
  let verdict = 'scaffold';
  if (blockers.length) verdict = 'manual';
  else if (heavy) verdict = 'assisted';
  return { verdict, blockers, cautions, notes };
}

/* ---------------- the whole job ---------------- */

function analyze(files, opts) {
  const options = opts || {};
  const metadataInfo = metadata(files);
  const classes = [];
  const skipped = [];
  const internalErrors = [];
  let budget = options.maxBytes || MAX_CLASS_BYTES;

  const names = [...files.keys()].filter(n => n.endsWith('.class') && !n.startsWith('META-INF/versions/'));
  for (let i = 0; i < names.length && classes.length < (options.maxClasses || MAX_CLASSES); i++) {
    const buf = files.get(names[i]);
    if (buf.length > budget) { skipped.push(names[i]); continue; }
    budget -= buf.length;
    try {
      classes.push(parse(buf));
    } catch (e) {
      skipped.push(names[i] + ' (' + e.message + ')');
    }
  }

  const forgeInfo = forge.forgeInfo(classes, files, metadataInfo.manifest || {});
  enrich(metadataInfo, forgeInfo);
  if (metadataInfo.loader === 'unknown' && (forgeInfo.modClasses.length || forgeInfo.asm.length)) {
    metadataInfo.loader = 'forge';
  }
  if (forgeInfo.clientOnly && !metadataInfo.clientOnly) metadataInfo.clientOnly = true;

  const classByName = new Map();
  classes.forEach(c => classByName.set(c.name.replace(/\//g, '.'), c));

  /* translated handler bodies + everything they still have to wire */
  const wiring = new Map();
  const unsupportedBodies = [];

  /* the mod's own methods, by "class#name desc" — calls between them are linked
     to the translated bodies instead of going out to the client */
  const ownMethods = new Map();
  const ownClassNames = new Set(classByName.keys());

  function isOwn(owner) {
    return ownClassNames.has(String(owner || '').replace(/\//g, '.'));
  }

  function record(t, clsName, methodName) {
    if (t.ok) {
      t.calls.forEach(call => {
        if (isOwn(call.id.split('#')[0])) return;      // linked internally, not wiring
        const e = wiring.get(call.id) || { id: call.id, desc: call.desc, count: 0 };
        e.count += 1;
        wiring.set(call.id, e);
      });
    } else if (t.reason !== 'no bytecode') {
      unsupportedBodies.push({ cls: clsName, method: methodName, reason: t.reason });
    }
  }

  /* A translator bug on one method must not cost the user the whole mod: catch
     it, report it as that method's reason, and keep converting. This is the
     difference between "the tool crashed on WorldEdit" and "the report says
     WorldEdit#foo was skipped because ...". */
  function safeTranslate(m, opts, clsName) {
    try {
      return translate(m, opts);
    } catch (e) {
      internalErrors.push({ cls: clsName, method: m.name, message: e && e.message ? e.message : String(e) });
      return { ok: false, reason: 'converter error: ' + (e && e.message ? e.message : e), calls: new Map() };
    }
  }

  function translateBody(clsName, methodName) {
    const c = classByName.get(clsName);
    const m = c && c.methods.find(x => x.name === methodName);
    if (!m) return { ok: false, reason: 'no such method in the jar' };
    if (!m.insns || !m.insns.length) return { ok: false, reason: 'no bytecode' };
    const isStatic = (m.access & 0x0008) !== 0;
    const n = argCount(m.desc);
    const args = [];
    for (let i = 0; i < n; i++) args.push(i === 0 ? 'ev' : 'undefined');
    const t = safeTranslate(m, { isStatic, args, selfParam: 'SELF' }, clsName);
    record(t, clsName, methodName);
    return t;
  }

  /* bytecode that did not decode cleanly, whichever method it lives in */
  const decodeProblems = [];
  classes.forEach(cls => {
    (cls.methods || []).forEach(m => {
      if (m.insns && m.insns.problems) {
        m.insns.problems.forEach(pr => decodeProblems.push({
          cls: cls.name.replace(/\//g, '.'), method: m.name, pc: pr.pc, what: pr.what, near: pr.near
        }));
      }
    });
  });

  /* every method the jar ships that has bytecode, so the handlers can call into
     the mod's own helpers, config, and drawing code */
  classes.forEach(cls => {
    const clsName = cls.name.replace(/\//g, '.');
    cls.methods.forEach(m => {
      if (!m.insns || !m.insns.length) return;
      if (m.name === '<clinit>') {
        const t = safeTranslate(m, { isStatic: true, args: [], selfParam: 'null' }, clsName);
        record(t, clsName, '<clinit>');
        ownMethods.set(clsName + '.<clinit>', {
          id: clsName + '.<clinit>', cls: clsName, name: '<clinit>', desc: '()V',
          isStatic: true, arity: 0, body: t
        });
        return;
      }
      const isStatic = (m.access & 0x0008) !== 0;
      const n = argCount(m.desc);
      const args = [];
      /* a static method's slot 0 is its first argument; an instance method's
         slot 0 is `this`, so its arguments start at slot 1 */
      for (let i = 0; i < n; i++) args.push('arguments[' + (isStatic ? i : i + 1) + ']');
      const t = safeTranslate(m, { isStatic, args, selfParam: 'self' }, clsName);
      const id = clsName + '#' + m.name;
      record(t, clsName, m.name);
      const entry = { id, cls: clsName, name: m.name, desc: m.desc, isStatic, arity: n, body: t };
      /* overloads share an id, so keep them together and match on arity */
      const list = ownMethods.get(id);
      if (list && Array.isArray(list)) list.push(entry);
      else if (list) ownMethods.set(id, [list, entry]);
      else ownMethods.set(id, entry);
    });
  });

  const own = [];
  ownMethods.forEach((v, k) => {
    (Array.isArray(v) ? v : [v]).forEach(e => own.push(e));
  });

  const mixins = [];
  const serverMixins = [];
  classes.forEach(cls => {
    const m = mixinOf(cls);
    if (!m) return;
    m.injections.forEach(inj => { inj.body = translateBody(cls.name.replace(/\//g, '.'), inj.handler); });
    mixins.push({
      cls: cls.name.replace(/\//g, '.'),
      targets: m.targets,
      injections: m.injections,
      /* what this one class actually calls into Minecraft, for the port notes */
      calls: cls.refs.methods.filter(r => isMc(r)).slice(0, 12),
      shadowFields: cls.fields.filter(f => /^f_/.test(f.name) || /^field_/.test(f.name)).map(f => f.name).slice(0, 8),
      client: cls.annotations.some(a => /SideOnly|OnlyIn/.test(a.type)
        && (a.values.value && a.values.value.name) === 'CLIENT')
    });
  });

  const refs = { classes: new Set(), methods: new Set(), fields: new Set() };
  classes.forEach(cls => {
    cls.refs.classes.forEach(c => refs.classes.add(c));
    cls.refs.methods.forEach(c => refs.methods.add(c));
    cls.refs.fields.forEach(c => refs.fields.add(c));
  });
  const refObj = {
    classes: [...refs.classes].sort(),
    methods: [...refs.methods].sort(),
    fields: [...refs.fields].sort()
  };

  (forgeInfo.handlers || []).forEach(h => { h.body = translateBody(h.cls, h.method); });
  (forgeInfo.inits || []).forEach(i => { i.body = translateBody(i.cls, i.method); });

  /* mixin config files name which classes are client-only, which are server */
  const configs = metadataInfo.mixinConfigs.slice();
  [...files.keys()].filter(n => /^mixins?[^/]*\.json$/i.test(n) || /^[\w.-]*mixins?[\w.-]*\.json$/i.test(n))
    .forEach(n => { if (configs.indexOf(n) === -1) configs.push(n); });
  configs.forEach(n => {
    const cfg = json(files, n);
    if (!cfg) return;
    (cfg.client || []).concat(cfg.mixins || []).forEach(name => {
      const full = String((cfg.package ? cfg.package + '.' : '') + name).replace(/\//g, '.');
      const hit = mixins.find(m => m.cls === full);
      if (hit) hit.client = true;
    });
    (cfg.server || []).forEach(name => {
      const full = String((cfg.package ? cfg.package + '.' : '') + name).replace(/\//g, '.');
      const hit = mixins.find(m => m.cls === full);
      if (hit) { hit.server = true; serverMixins.push(full); }
    });
  });

  const assets = [...files.keys()].filter(n => /^assets\//i.test(n) && !/\.(json|lang|mcmeta)$/i.test(n));
  const configClasses = classes.filter(c => c.annotations.some(a => /net\.minecraftforge\.fml\.common\.config\.Config/.test(a.type)))
    .map(c => c.name.replace(/\//g, '.'));
  const events = guessEvents(refObj, mixins, metadataInfo, forgeInfo);

  const analysis = {
    metadata: metadataInfo,
    forge: forgeInfo,
    asm: forgeInfo.asm,
    accessTransformer: forge.accessTransformer(files),
    mixinConfigs: configs,
    mixinCount: mixins.length,
    mixins,
    serverMixins,
    refs: refObj,
    mcClasses: refObj.classes.filter(isMc),
    glRefs: refObj.classes.filter(isGl).concat(refObj.methods.filter(isGl)),
    assets,
    configClasses,
    network: refObj.methods.some(m => /SimpleNetworkWrapper|PacketBuffer|IMessage#|MessageContext/.test(m))
      || refObj.classes.some(c => /NetworkRegistry|SimpleNetworkWrapper$/.test(c)),
    eventBus: refObj.methods.some(m => /EventBus#register|MinecraftForge#EVENT_BUS|FMLCommonHandler#instance/.test(m)),
    events,
    translation: {
      wiring: [...wiring.values()].sort((x, y) => x.id.localeCompare(y.id)),
      unsupported: unsupportedBodies,
      own,
      ownTranslated: own.filter(o => o.body && o.body.ok).length,
      ownTotal: own.length
    },
    classCount: classes.length,
    skipped,
    internalErrors,
    decodeProblems,
    totalClasses: names.length,
    entrypoints: metadataInfo.entrypoints
  };
  const v = verdictOf(analysis);
  analysis.verdict = v.verdict;
  analysis.blockers = v.blockers;
  analysis.cautions = v.cautions;
  analysis.notes = v.notes;
  return analysis;
}

module.exports = { analyze, isMc, isGl, metadata };
