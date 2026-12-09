/* Reads a Fabric mod jar and works out what porting it to the EaglerForge /
   EFI ModAPI actually involves.

   This is deliberately honest: it does not pretend a jar can be run. It reads
   the classes, the mixin annotations and the Minecraft surface the mod touches,
   then says whether the port is a scaffold job (events + state), an assisted
   job (mixins that need hand-written JS), or a manual one (raw GL, @Overwrite,
   access wideners, server-side mixins). */

const { parse } = require('./classfile');

const MC_PREFIXES = ['net.minecraft', 'com.mojang', 'net.minecraftforge', 'net/minecraft'];
const GL_PREFIXES = ['org.lwjgl', 'org/lwjgl'];

const MAX_CLASSES = 600;
const MAX_CLASS_BYTES = 6 * 1024 * 1024;

function isMc(name) {
  const dot = String(name || '').replace(/\//g, '.');
  return dot.startsWith('net.minecraft') || dot.startsWith('com.mojang') || dot.startsWith('net.minecraftforge');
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

function metadata(files) {
  const fabric = json(files, 'fabric.mod.json');
  if (fabric) {
    const authors = [].concat(fabric.authors || [], fabric.contributors || [])
      .map(a => (typeof a === 'string' ? a : (a && a.name) || ''))
      .filter(Boolean);
    return {
      loader: 'fabric',
      id: fabric.id || '',
      name: fabric.name || fabric.id || '',
      version: String(fabric.version || ''),
      description: fabric.description || '',
      authors,
      entrypoints: fabric.entrypoints || {},
      mixinConfigs: [].concat(fabric.mixins || []).map(m => (typeof m === 'string' ? m : m && m.config))
        .filter(Boolean),
      accessWidener: fabric.accessWidener || ''
    };
  }

  const toml = text(files, 'META-INF/mods.toml') || text(files, 'META-INF/neoforge.mods.toml');
  const info = json(files, 'mcmod.info');
  if (toml || info) {
    const list = Array.isArray(info) ? info[0] : info;
    const get = (key, re) => {
      if (list && list[key]) return String(list[key]);
      const m = toml ? new RegExp(re, 'im').exec(toml) : null;
      return m ? m[1] : '';
    };
    return {
      loader: 'forge',
      id: get('modid', 'modId\\s*=\\s*"([^"]+)"'),
      name: get('name', 'displayName\\s*=\\s*"([^"]+)"'),
      version: get('version', '^version\\s*=\\s*"([^"]+)"'),
      description: get('description', 'description\\s*=\\s*"([^"]*)"'),
      authors: (get('authorList', 'authors\\s*=\\s*"([^"]*)"') || '').split(/[,;]/).map(s => s.trim()).filter(Boolean),
      entrypoints: {},
      mixinConfigs: [],
      accessWidener: ''
    };
  }

  return { loader: 'unknown', id: '', name: '', version: '', description: '', authors: [], entrypoints: {}, mixinConfigs: [], accessWidener: '' };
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
  'org.spongepowered.asm.mixin.Unique': 'unique'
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
      if (!kind || kind === 'mixin' || kind === 'shadow' || kind === 'unique') return;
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

function guessEvents(refs, mixins, metadataInfo) {
  const joined = refs.methods.concat(refs.classes).join('\n');
  const events = new Set();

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
  const notes = [];

  if (analysis.metadata.accessWidener) {
    blockers.push({ kind: 'access-widener', detail: analysis.metadata.accessWidener });
  }
  const overwrites = analysis.mixins.filter(m => m.injections.some(i => i.kind === 'overwrite'));
  if (overwrites.length) {
    blockers.push({
      kind: 'overwrite',
      detail: overwrites.map(m => m.targets.join(',')).join(', ') + ' — an @Overwrite replaces a method outright; that has to be reimplemented in JS'
    });
  }
  const gl = analysis.refs.classes.filter(isGl).length + analysis.refs.methods.filter(isGl).length;
  if (gl) {
    blockers.push({ kind: 'raw-opengl', detail: gl + ' reference(s) to org.lwjgl — direct GL drawing has no ModAPI equivalent' });
  }
  if (analysis.mixinCount > 8) {
    notes.push(analysis.mixinCount + ' mixin classes — expect to port them one at a time');
  }
  if (analysis.serverMixins.length) {
    blockers.push({ kind: 'server-mixin', detail: analysis.serverMixins.join(', ') + ' — server side only, the client never runs it' });
  }

  let verdict = 'scaffold';
  if (blockers.length) verdict = 'manual';
  else if (analysis.mixinCount > 0 || analysis.refs.classes.filter(isMc).length > 12) verdict = 'assisted';
  return { verdict, blockers, notes };
}

/* ---------------- the whole job ---------------- */

function analyze(files, opts) {
  const options = opts || {};
  const metadataInfo = metadata(files);
  const classes = [];
  const skipped = [];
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

  const mixins = [];
  const serverMixins = [];
  classes.forEach(cls => {
    const m = mixinOf(cls);
    if (!m) return;
    mixins.push({
      cls: cls.name.replace(/\//g, '.'),
      targets: m.targets,
      injections: m.injections,
      /* what this one class actually calls into Minecraft, for the port notes */
      calls: cls.refs.methods.filter(r => isMc(r)).slice(0, 12),
      shadowFields: cls.fields.filter(f => /^f_/.test(f.name) || /^field_/.test(f.name)).map(f => f.name).slice(0, 8)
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

  const events = guessEvents(refObj, mixins, metadataInfo);
  const analysis = {
    metadata: metadataInfo,
    mixinConfigs: configs,
    mixinCount: mixins.length,
    mixins,
    serverMixins,
    refs: refObj,
    mcClasses: refObj.classes.filter(isMc),
    glRefs: refObj.classes.filter(isGl).concat(refObj.methods.filter(isGl)),
    events,
    classCount: classes.length,
    skipped,
    totalClasses: names.length,
    entrypoints: metadataInfo.entrypoints
  };
  const v = verdictOf(analysis);
  analysis.verdict = v.verdict;
  analysis.blockers = v.blockers;
  analysis.notes = v.notes;
  return analysis;
}

module.exports = { analyze, isMc, isGl, metadata };
