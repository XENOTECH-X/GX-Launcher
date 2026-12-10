/* Writes the three things a port needs:
     mod.js        — an EFI ModAPI scaffold wired to the events the jar implies
     report.md     — what the jar is, what it patches, what blocks a straight port
     port-brief.md — the same, phrased as a task list for a person (or a model)
   The scaffold is deliberately conservative: it never invents game logic, it
   leaves a TODO where the Java did something. */

const client = require('./client');
const { runtime } = require('./runtime');

const EVENT_HINTS = {
  bootstrap: 'fires inside Bootstrap.register — ModAPI.items / .blocks / .materials are up',
  update: 'once per client tick — the EFI equivalent of tick()/onUpdate()/ClientTickEvent',
  frame: 'once per frame, before runTick — the nearest thing to RenderWorldLastEvent',
  drawhud: 'no drawhud event in this client — draw a DOM overlay instead',
  key: 'no key event in this client — hook or poll the keyboard',
  sendchatmessage: 'the local player is about to send chat — good for commands',
  receivechatmessage: 'a chat line arrived',
  processcommand: 'a chat line was submitted (commands)',
  packet: 'no packet event in this client — ModAPI.network sends, chat events observe',
  load: 'fires after every mod script has run',
  render: 'only fires if a patcher dispatches it',
  settings: 'ModAPI.settings holds GameSettings; call ModAPI.settings.reload() after changing it',
  player: 'ModAPI.player is EntityPlayerSP'
};

const KEY_EVENTS = ['key', 'sendchatmessage', 'packet'];

function js(str) {
  return JSON.stringify(String(str == null ? '' : str));
}

function titleOf(a) {
  return a.metadata.name || a.metadata.id || 'Ported mod';
}

function todoBlock(mixin) {
  const lines = [];
  lines.push('    /* ' + mixin.cls + ' → ' + (mixin.targets.join(', ') || 'mixin target unknown'));
  if (mixin.injections.length) {
    mixin.injections.forEach(i => {
      const at = i.at ? (i.at.value || '') + (i.at.target ? ' ' + i.at.target : '') : '';
      lines.push('       ' + i.kind.toUpperCase() + ' ' + i.method + (at ? ' @ ' + at : '') + '  (was ' + i.handler + ')');
    });
  }
  (mixin.calls || []).slice(0, 6).forEach(c => lines.push('       calls ' + c));
  (mixin.shadowFields || []).slice(0, 4).forEach(f => lines.push('       shadows field ' + f));
  lines.push('       TODO: port the body — the Java is not translated automatically */');
  return lines.join('\n');
}

/** Which EFI event a patch belongs to, if any. */
function eventFor(kind, method) {
  if (kind === 'overwrite') return null;
  const m = String(method || '').toLowerCase();
  if (/^(tick|onupdate|update|onclienttick)/.test(m)) return 'update';
  if (/(render|draw)/.test(m)) return 'drawhud';
  if (/(key|input)/.test(m)) return 'key';
  if (/chat/.test(m)) return 'sendchatmessage';
  if (/(packet|read|handle)/.test(m)) return 'packet';
  return null;
}

/** The comment block that stands in for a patch the tool cannot translate. */
function patchComment(mixin, indent) {
  const pad = ' '.repeat(indent);
  const lines = [];
  lines.push(pad + '/* ' + mixin.cls + ' → ' + (mixin.targets.join(', ') || 'unknown target'));
  mixin.injections.forEach(i => {
    const at = i.at ? (i.at.value || '') + (i.at.target ? ' ' + i.at.target : '') : '';
    lines.push(pad + '   ' + i.kind.toUpperCase() + ' ' + i.method + (at ? ' @ ' + at : '') + '  (was ' + i.handler + ')');
  });
  (mixin.calls || []).slice(0, 6).forEach(c => lines.push(pad + '   calls ' + c));
  (mixin.shadowFields || []).slice(0, 4).forEach(f => lines.push(pad + '   shadows field ' + f));
  lines.push(pad + '   TODO: port the body — the Java is not translated automatically */');
  return lines.join('\n');
}

/** The drawing helper. Only emitted when the original touched org.lwjgl. */
function drawHelper() {
  return [
    '/* --- drawing helper ------------------------------------------------------',
    '   Minecraft keeps its own copy of the GL state inside GlStateManager. A raw',
    '   GL draw that does not put the colour and blending back leaves the client',
    '   believing the state is white-and-unblended while the driver has it',
    '   black-and-blended — and then the vanilla HUD (food bar, health bar,',
    '   inventory icons) draws black. Every draw goes through Draw.overlay(). */',
    'var Draw = (function () {',
    '    function statics(name) {',
    '        try { return ModAPI.reflect.getClassById(name).staticMethods; } catch (e) { return null; }',
    '    }',
    '    var GL = statics("org.lwjgl.opengl.GL11");',
    '    var GS = statics("net.minecraft.client.renderer.GlStateManager");',
    '    var ALL_ATTRIB_BITS = 0xfffff;',
    '',
    '    function reset() {',
    '        if (!GS) return;',
    '        GS.color.method(1.0, 1.0, 1.0, 1.0);',
    '        GS.enableTexture2D.method();',
    '        GS.disableBlend.method();',
    '    }',
    '',
    '    return {',
    '        /* wrap every GL draw in this */',
    '        overlay: function (fn) {',
    '            if (GL) GL.glPushAttrib.method(ALL_ATTRIB_BITS);',
    '            try { fn(); } finally {',
    '                if (GL) GL.glPopAttrib.method();',
    '                reset();',
    '            }',
    '        },',
    '        /* white before any textured draw, or the sprite comes out black */',
    '        white: function () {',
    '            if (GS) GS.color.method(1.0, 1.0, 1.0, 1.0);',
    '        }',
    '    };',
    '})();',
    ''
  ].join('\n');
}

/** Splits mixins and Forge handlers into "which EFI event" buckets. */
function splitPatches(a) {
  const byEvent = {};
  const unmapped = [];

  a.mixins.forEach(m => {
    if (!m.injections.length) { unmapped.push({ mixin: m }); return; }
    let placed = false;
    m.injections.forEach(inj => {
      const ev = eventFor(inj.kind, inj.method);
      if (!ev) return;
      placed = true;
      (byEvent[ev] = byEvent[ev] || []).push({ mixin: m, injection: inj });
    });
    if (!placed) unmapped.push({ mixin: m });
  });

  ((a.forge && a.forge.handlers) || []).forEach(h => {
    if (!h.efi) { unmapped.push({ forge: h }); return; }
    (byEvent[h.efi] = byEvent[h.efi] || []).push({ forge: h });
  });

  return { byEvent, unmapped };
}

/** One comment line per patch, inside the handler it belongs to. */
function patchLines(item) {
  if (item.forge) {
    const h = item.forge;
    const extra = [];
    if (h.priority) extra.push('priority ' + h.priority);
    if (h.receiveCanceled) extra.push('receiveCanceled');
    return ['    // from ' + h.cls + '#' + h.method + ' — @SubscribeEvent on ' + (h.event || '?')
      + (extra.length ? ' (' + extra.join(', ') + ')' : '')];
  }
  const inj = item.injection;
  const at = inj.at ? (inj.at.value || '') + (inj.at.target ? ' ' + inj.at.target : '') : '';
  return [
    '    // from ' + item.mixin.cls + ' → ' + (item.mixin.targets.join(', ') || '?'),
    '    //   ' + inj.kind + ' ' + inj.method + (at ? ' @ ' + at : '') + ' (was ' + inj.handler + ')'
  ];
}

/** The comment block for a patch that has no single event to live in. */
function unmappedBlock(item, indent) {
  const pad = ' '.repeat(indent);
  if (item.forge) {
    const h = item.forge;
    return [
      pad + '/* ' + h.cls + '#' + h.method + ' — @SubscribeEvent on ' + (h.event || '?'),
      h.hint ? pad + '   ' + h.hint : pad + '   no EFI event lines up with this one: attach the behaviour to the nearest',
      h.hint ? pad + '   TODO: port the body */' : pad + '   of update / frame / drawhud, or drop it.',
      h.hint ? null : pad + '   TODO: port the body */'
    ].filter(l => l !== null).join('\n');
  }
  const m = item.mixin;
  const lines = [pad + '/* ' + m.cls + ' → ' + (m.targets.join(', ') || 'unknown target')];
  m.injections.forEach(i => {
    const at = i.at ? (i.at.value || '') + (i.at.target ? ' ' + i.at.target : '') : '';
    lines.push(pad + '   ' + i.kind.toUpperCase() + ' ' + i.method + (at ? ' @ ' + at : '') + '  (was ' + i.handler + ')');
  });
  (m.calls || []).slice(0, 6).forEach(c => lines.push(pad + '   calls ' + c));
  (m.shadowFields || []).slice(0, 4).forEach(f => lines.push(pad + '   shadows field ' + f));
  lines.push(pad + '   TODO: port the body — the Java is not translated automatically */');
  return lines.join('\n');
}

/** The translated body a patch item carries, if any. */
function bodyOf(item) {
  if (item.injection) return item.injection.body;
  if (item.forge) return item.forge.body;
  if (item.init) return item.init.body;
  return null;
}

/** The mod.js itself. */
/** Which converter built this file. Bumped by hand at each behaviour change so a
    stale mod.js is obvious instead of being debugged as a converter bug. */
const BUILD = 'build 2026-12-09-5';

function modJs(a, sourceName) {
  const name = titleOf(a);
  const out = [];

  out.push('/* ' + name + ' — EFI/ModAPI port scaffold');
  out.push('   source: ' + (sourceName || a.metadata.id || 'unknown jar'));
  out.push('   generated by tools/mod2efi ' + BUILD + ' (verdict: ' + a.verdict + ')');
  out.push('   if this stamp is older than the converter you ran, this file is stale — regenerate it');
  a.notes.forEach(n => out.push('   note: ' + n));
  a.blockers.forEach(b => out.push('   blocker: ' + b.kind + ' — ' + b.detail));
  (a.cautions || []).forEach(c => out.push('   caution: ' + c.kind + ' — ' + c.detail));
  out.push('   Bodies marked "translated from" are the original bytecode turned into JS, and');
  out.push('   they reach the game through the runtime bridge below (ModAPI.reflect). If a');
  out.push('   call resolves to the wrong thing, pin it in WIRING. Anything still marked');
  out.push('   TODO is a body the translator refused — report.md says why. */');
  out.push('');

  out.push('ModAPI.meta.title(' + js(name) + ');');
  out.push('ModAPI.meta.version(' + js(a.metadata.version || '1.0') + ');');
  out.push('ModAPI.meta.description(' + js(a.metadata.description || 'Ported to EaglerForge.') + ');');
  out.push('ModAPI.meta.credits(' + js('Ported from ' + (sourceName || a.metadata.id || 'a Fabric mod')
    + (a.metadata.authors.length ? ' by ' + a.metadata.authors.join(', ') : '')) + ');');
  out.push('');

  const wantsPlayer = a.events.indexOf('player') !== -1
    || a.mcClasses.some(c => /Minecraft|EntityPlayer|EntityClientPlayerMP/.test(c));
  if (wantsPlayer) out.push('ModAPI.require("player");');
  if (a.events.indexOf('settings') !== -1) out.push('ModAPI.require("settings");');
  if (a.events.indexOf('packet') !== -1) out.push('ModAPI.require("network");');
  if (a.glRefs.length) {
    out.push('ModAPI.require("reflect");  // the old drawing code went through org.lwjgl');
    out.push('');
    out.push(drawHelper().replace(/\n$/, ''));
  }
  out.push('');

  const { byEvent, unmapped } = splitPatches(a);

  /* one function per translated body, shared by every patch that points at it */
  const bodyDefs = [];
  const ids = new Map();
  const bodyCall = body => {
    if (!body || !body.ok) return null;
    if (!ids.has(body)) {
      const id = 'M' + bodyDefs.length;
      ids.set(body, id);
      bodyDefs.push({ id, body });
    }
    return ids.get(body);
  };

  Object.keys(byEvent).forEach(ev => byEvent[ev].forEach(item => bodyCall(bodyOf(item))));
  ((a.forge && a.forge.inits) || []).forEach(i => bodyCall(i.body));
  a.mixins.forEach(m => m.injections.forEach(inj => bodyCall(inj.body)));

  /* the runtime, then the mod's own methods, then everything that calls them */
  const own = ((a.translation && a.translation.own) || []);
  const ownFn = new Map();
  own.forEach((e, i) => { if (e.body && e.body.ok) ownFn.set(e, 'F' + i); });

  out.push(runtime(a));
  if (ownFn.size) {
    out.push('/* --- the mod\'s own methods, translated -------------------------------- */');
    out.push('');
    ownFn.forEach((fn, e) => {
      out.push('/* translated from ' + e.id + (e.desc && e.desc !== '()V' ? ' ' + e.desc : '') + ' */');
      out.push('var ' + fn + ' = function (self) {');
      e.body.js.split('\n').forEach(l => out.push('    ' + l));
      out.push('};');
      out.push('');
    });
    out.push('/* calls between these stay inside the mod */');
    ownFn.forEach((fn, e) => {
      if (e.name === '<clinit>') { out.push('CLINIT.push(' + fn + ');'); return; }
      out.push('(OWN[' + js(e.id) + '] = OWN[' + js(e.id) + '] || []).push({ arity: ' + e.arity
        + ', isStatic: ' + JSON.stringify(!!e.isStatic) + ', fn: ' + fn + ' });');
    });
    out.push('');
  }

  if (bodyDefs.length) {
    const named = new Map();
    a.mixins.forEach(m => m.injections.forEach(inj => inj.body && named.set(inj.body, m.cls + '#' + inj.handler)));
    ((a.forge && a.forge.handlers) || []).forEach(h => h.body && named.set(h.body, h.cls + '#' + h.method));
    ((a.forge && a.forge.inits) || []).forEach(i => i.body && named.set(i.body, i.cls + '#' + i.method));
    bodyDefs.forEach(d => {
      out.push('/* translated from ' + (named.get(d.body) || 'the original method') + ' */');
      out.push('var ' + d.id + ' = function (ev) {');
      d.body.js.split('\n').forEach(l => out.push('    ' + l));
      out.push('};');
      out.push('');
    });
  }

  /* Forge preInit/init/postInit become one bootstrap handler, in order */
  const inits = ((a.forge && a.forge.inits) || []).slice();
  if (inits.length) {
    out.push('ModAPI.addEventListener("bootstrap", function (ev) {');
    out.push('    /* ' + EVENT_HINTS.bootstrap + ' */');
    out.push('    // static initialisers first — config flags and helper tables live there');
    out.push('    CLINIT.forEach(function (f) { try { f(null); } catch (e) { console.warn("[mod] static init failed", e); } });');
    inits.forEach(i => {
      out.push('    // ' + i.phase + ' — ' + i.cls + '#' + i.method + ' (was @Mod.EventHandler)');
      const b = i.body;
      if (b && b.ok) out.push('    try { ' + bodyCall(b) + '(ev); } catch (e) { failed("' + i.cls + '#' + i.method + '", e); }');
      else if (b) out.push('    // not translated: ' + b.reason);
    });
    if (!inits.some(i => i.body && i.body.ok)) out.push('    // TODO');
    out.push('});');
    out.push('');
  }

  let events = a.events.filter(e => e !== 'player' && e !== 'settings' && !(e === 'bootstrap' && inits.length));
  Object.keys(byEvent).forEach(ev => { if (events.indexOf(ev) === -1) events.push(ev); });
  if (!events.length && !inits.length) events.push('update');

  /* addEventListener() throws on a name the client does not register, and that
     kills the rest of the mod — so only real events become listeners */
  const listeners = events.filter(e => client.isEvent(e));
  const hooked = events.filter(e => !client.isEvent(e));
  if (!listeners.length && !inits.length) hooked.forEach(() => {});
  if (!listeners.length && !inits.length && !hooked.length) listeners.push('update');

  listeners.forEach(ev => {
    out.push('ModAPI.addEventListener(' + js(ev) + ', function (ev) {');
    out.push('    /* ' + (EVENT_HINTS[ev] || '') + ' */');
    let anyBody = false;
    (byEvent[ev] || []).forEach(item => {
      patchLines(item).forEach(l => out.push(l));
      const body = bodyOf(item);
      if (body && body.ok) {
        const id = bodyCall(body);
        /* the same event shim the draw bodies get, so getEntity()/getPhase()
           exist here too — a handler that reads them off a bare {} throws */
        out.push('    try { ' + id + '(ForgeEvent(ev)); } catch (e) { failed("' + (item.key || id) + '", e); }');
        anyBody = true;
      } else if (body) {
        out.push('    // not translated: ' + body.reason);
      }
    });
    if (ev === 'frame' && a.glRefs.length) out.push('    // Draw.overlay(function () { … in-world drawing … });');
    if (!anyBody) out.push('    // TODO');
    out.push('});');
    out.push('');
  });

  if (hooked.length) {
    out.push('/* --- things this client has no event for --------------------------------');
    out.push('   EFI registers exactly: ' + client.CLIENT_EVENTS.join(', ') + '.');
    out.push('   (plus "render", which only a patcher dispatches). addEventListener()');
    out.push('   throws on any other name, so these are hooks, not listeners. */');
    hooked.forEach(ev => {
      const info = client.hook(ev);
      out.push('');
      out.push('/* ' + info.title + ' — no "' + ev + '" event in this client');
      (byEvent[ev] || []).forEach(item => patchLines(item).forEach(l => out.push(' ' + l.trim())));
      info.lines.forEach(l => out.push('   ' + l));
      (byEvent[ev] || []).forEach(item => {
        const b = bodyOf(item);
        if (b && b.ok) out.push('   // translated body: ' + bodyCall(b) + '(ev) — driven from the "frame" listener below');
        else if (b) out.push('   // not translated: ' + b.reason);
      });
      if (ev === 'drawhud' && a.glRefs.length) {
        out.push('   if it does have to draw in GL, do it through the Draw helper above,');
        out.push('   inside a "render" listener: Draw.overlay(function () { … }). A draw');
        out.push('   that skips the reset leaves the vanilla HUD black.');
      }
      if (ev === 'drawhud') out.push('   (driven from "frame" — see the listener below) */');
      else out.push('   TODO: port the body */');
    });
    out.push('');

    /* Drawing events have no EFI event, but they do not need one: the frame
       event fires every time the client draws, and the overlay canvas is the
       thing the translated draw calls paint on. So instead of a comment
       telling the porter to write it by hand, the bodies run. */
    const drawItems = (byEvent.drawhud || []).filter(item => {
      const b = bodyOf(item);
      return b && b.ok;
    });
    if (drawItems.length) {
      out.push('ModAPI.addEventListener("frame", function (ev) {');
      out.push('    /* fires every client frame — there is no drawhud event, so the HUD');
      out.push('       bodies draw onto the overlay canvas instead of into the GL frame.');
      out.push('       The client dispatches this from inside runTick with no try/catch of');
      out.push('       its own: a throw here stops the tick and the game freezes, so the');
      out.push('       whole listener is enclosed, not just the bodies. */');
      out.push('    var $t0 = nowMs();');
      out.push('    try {');
      out.push('    Overlay.begin();');
      out.push('    try {');
      drawItems.forEach(item => {
        const b = bodyOf(item);
        const js2 = String(b.js || '');
        const type = /ElementType\.TEXT/.test(js2) ? 'TEXT' : 'FOOD';
        const label = item.key || 'handler';
        out.push('        // ' + label + ' — drawn as ' + type.toLowerCase());
        out.push('        if (!Overdue($t0)) try { ' + bodyCall(b) + '(ForgeEvent(ev, "' + type + '")); } catch (e) { failed("'
          + (item.key || 'drawhud') + '", e); }');
      });
      out.push('    } finally { Overlay.end(); }');
      out.push('    } catch (e) { frameFailed(e, "drawhud"); }');
      out.push('});');
      out.push('');
    }
  }

  if (unmapped.length) {
    out.push('/* Patches that do not line up with a single event — each of these still');
    out.push('   needs a decision in the port. */');
    unmapped.forEach(item => {
      out.push('');
      out.push(unmappedBlock(item, 0));
    });
    out.push('');
  }

  return out.join('\n');
}

/** Every handler body the analysis carries: { ok, reason } or null. */
function allBodies(a) {
  const out = [];
  a.mixins.forEach(m => m.injections.forEach(inj => out.push(inj.body)));
  ((a.forge && a.forge.handlers) || []).forEach(h => out.push(h.body));
  ((a.forge && a.forge.inits) || []).forEach(i => out.push(i.body));
  return out;
}

/** report.md — the facts. */
function reportMd(a, sourceName) {
  const out = [];
  const name = titleOf(a);
  out.push('# ' + name + ' — port report');
  out.push('');
  out.push('| | |');
  out.push('|---|---|');
  out.push('| source | `' + (sourceName || '') + '` |');
  out.push('| loader | ' + a.metadata.loader + ' |');
  out.push('| id | `' + (a.metadata.id || '—') + '` |');
  out.push('| version | ' + (a.metadata.version || '—') + ' |');
  out.push('| authors | ' + (a.metadata.authors.join(', ') || '—') + ' |');
  out.push('| classes read | ' + a.classCount + ' of ' + a.totalClasses + ' |');
  out.push('| mixin classes | ' + a.mixinCount + ' |');
  if (a.forge && a.forge.handlers.length) out.push('| Forge event handlers | ' + a.forge.handlers.length + ' |');
  if (a.metadata.mcVersion) out.push('| MC version | ' + a.metadata.mcVersion + ' |');
  if (a.metadata.dependencies) out.push('| dependencies | ' + a.metadata.dependencies + ' |');
  if (a.asm.length) out.push('| ASM transformers | ' + a.asm.length + ' |');
  out.push('| Minecraft symbols touched | ' + a.mcClasses.length + ' |');
  if (a.translation) {
    const all = allBodies(a);
    out.push('| handler bodies | ' + all.filter(b => b && b.ok).length + ' of ' + all.length + ' translated |');
    if (a.translation.ownTotal) {
      out.push('| the mod\'s own methods | ' + a.translation.ownTranslated + ' of '
        + a.translation.ownTotal + ' translated and linked |');
    }
    if (a.translation.wiring.length) out.push('| client calls | ' + a.translation.wiring.length + ' (resolved at runtime) |');
  }
  out.push('| **verdict** | **' + a.verdict + '** |');
  out.push('');

  out.push('## What the verdict means');
  out.push('');
  out.push('- `scaffold` — the mod is mostly events + state; the generated `mod.js` is close to the whole job.');
  out.push('- `assisted` — there are mixins or Forge handlers to port; each body is written by hand in JS, but nothing blocks it.');
  out.push('- `manual` — something below has no ModAPI equivalent and needs a different design.');
  out.push('');

  if (a.blockers.length) {
    out.push('## Blockers');
    out.push('');
    a.blockers.forEach(b => out.push('- **' + b.kind + '** — ' + b.detail));
    out.push('');
  }
  if (a.translation && a.translation.wiring.length) {
    out.push('## Calls into the game');
    out.push('');
    out.push('Every one of these is a `CALL(…)` in the translated bodies. Resolution order at');
    out.push('runtime is: the mod\'s own translated methods, the Java standard library shipped');
    out.push('in the bridge (`StringBuilder`, `ArrayList`, `HashMap`, `Math`, `DecimalFormat`,');
    out.push('`String`, …), the overlay for draw calls, then `ModAPI.reflect`. `WIRING` in');
    out.push('`mod.js` is the override table for anything the bridge gets wrong.');
    out.push('');
    out.push('| call | signature | uses |');
    out.push('|---|---|---|');
    a.translation.wiring.forEach(w => {
      out.push('| `' + w.id + '` | `' + w.desc + '` | ' + w.count + ' |');
    });
    out.push('');
  }
  if (a.translation && a.translation.unsupported.length) {
    out.push('## Bodies that could not be translated');
    out.push('');
    a.translation.unsupported.forEach(u => {
      out.push('- `' + u.cls + '#' + u.method + '` — ' + u.reason);
    });
    out.push('');
  }

  if ((a.cautions || []).length) {
    out.push('## Cautions (work, but not a dead end)');
    out.push('');
    a.cautions.forEach(c => out.push('- **' + c.kind + '** — ' + c.detail));
    out.push('');
  }
  if (a.notes.length) {
    out.push('## Notes');
    out.push('');
    a.notes.forEach(n => out.push('- ' + n));
    out.push('');
  }

  if (a.forge && a.forge.handlers.length) {
    out.push('## Forge event handlers');
    out.push('');
    out.push('| class | method | event | EFI event |');
    out.push('|---|---|---|---|');
    a.forge.handlers.forEach(h => {
      out.push('| `' + h.cls + '` | `' + h.method + '` | `' + (h.event || '?') + '` | '
        + (h.efi ? '`' + h.efi + '`' : '_none — ' + (h.hint || 'pick the nearest') + '_') + ' |');
    });
    out.push('');
    if (a.forge.inits.length) {
      out.push('Init handlers: ' + a.forge.inits.map(i => i.phase + ' (`' + i.cls + '#' + i.method + '`)').join(', ')
        + ' → all go in the `bootstrap` handler.');
      out.push('');
    }
  }

  if (a.asm.length) {
    out.push('## ASM transformers');
    out.push('');
    a.asm.forEach(x => {
      out.push('- `' + x.cls + '` (' + (x.interfaces.join(', ') || 'coremod') + ')'
        + (x.targets.length ? ' — patches: ' + x.targets.map(t => '`' + t + '`').join(', ') : ''));
    });
    out.push('');
  }

  out.push('## Mixins');
  out.push('');
  if (!a.mixins.length) {
    out.push('_none — the jar does not patch Minecraft classes_');
  } else {
    out.push('| class | target | injection | method | at |');
    out.push('|---|---|---|---|---|');
    a.mixins.forEach(m => {
      if (!m.injections.length) {
        out.push('| `' + m.cls + '` | `' + m.targets.join('`, `') + '` | — | — | — |');
        return;
      }
      m.injections.forEach(i => {
        out.push('| `' + m.cls + '` | `' + m.targets.join('`, `') + '` | ' + i.kind + ' | `' + i.method + '` | '
          + (i.at ? (i.at.value || '') + (i.at.target ? ' → `' + i.at.target + '`' : '') : '—') + ' |');
      });
    });
  }
  out.push('');

  out.push('## Suggested EFI events');
  out.push('');
  if (!a.events.length) out.push('_none detected_');
  else {
    out.push('| event | how |');
    out.push('|---|---|');
    a.events.forEach(e => {
      if (e === 'player' || e === 'settings') {
        out.push('| `ModAPI.require("' + e + '")` | proxy — ' + (EVENT_HINTS[e] || '') + ' |');
      } else if (client.isEvent(e)) {
        out.push('| `addEventListener("' + e + '")` | ' + (EVENT_HINTS[e] || '') + ' |');
      } else {
        out.push('| `' + e + '` | **no such event in this client** — ' + client.hook(e).lines[0].trim() + ' |');
      }
    });
  }
  out.push('');
  out.push('The EFI clients in this repo register exactly: '
    + client.CLIENT_EVENTS.map(e => '`' + e + '`').join(', ')
    + ', plus `render` (patcher-dispatched). Anything else throws in `addEventListener`.');
  out.push('');

  out.push('## Minecraft surface (top 25)');
  out.push('');
  a.mcClasses.slice(0, 25).forEach(c => out.push('- `' + c + '`'));
  if (a.mcClasses.length > 25) out.push('- … and ' + (a.mcClasses.length - 25) + ' more');
  out.push('');

  if (a.decodeProblems && a.decodeProblems.length) {
    out.push('## Bytecode that did not decode cleanly');
    out.push('');
    out.push('A desync in the instruction walk: everything after the flagged pc in that method is suspect.');
    out.push('Send this list with the jar name — it is what a converter fix needs.');
    out.push('');
    a.decodeProblems.slice(0, 20).forEach(p =>
      out.push('- `' + p.cls + '#' + p.method + '` at pc ' + p.pc + ' — ' + p.what + '  \n  `' + p.near + '`'));
    out.push('');
  }
  if (a.internalErrors && a.internalErrors.length) {
    out.push('## Methods the converter choked on');
    out.push('');
    out.push('These are bugs in the converter, not missing features. Send this list with the jar name.');
    out.push('');
    a.internalErrors.slice(0, 20).forEach(e => out.push('- `' + e.cls + '#' + e.method + '` — ' + e.message));
    out.push('');
  }
  if (a.skipped.length) {
    out.push('## Classes that were skipped');
    out.push('');
    a.skipped.slice(0, 20).forEach(s => out.push('- `' + s + '`'));
    out.push('');
  }
  return out.join('\n');
}

/** port-brief.md — the same facts as a work order. */
function briefMd(a, sourceName) {
  const out = [];
  out.push('# Port brief: ' + titleOf(a));
  out.push('');
  out.push('Source jar: `' + (sourceName || '') + '`  ');
  out.push('Verdict: **' + a.verdict + '**');
  out.push('');
  out.push('## Task');
  out.push('');
  out.push('Rewrite this ' + a.metadata.loader + ' mod as an EaglerForge/EFI `mod.js` against the ModAPI.');
  out.push('The scaffold in `mod.js` already has the metadata and one handler per event; fill in the bodies.');
  out.push('');
  out.push('## ModAPI cheatsheet (as used by the mods in this repo)');
  out.push('');
  out.push('```js');
  out.push('ModAPI.require("player" | "settings" | "network" | "items" | "blocks" | "util" | "reflect");');
  out.push('ModAPI.meta.title("…"); ModAPI.meta.version("…"); ModAPI.meta.description("…"); ModAPI.meta.credits("…");');
  out.push('// real events only — anything else throws "[ModAPI] This event does not exist!"');
  out.push('ModAPI.addEventListener("update" | "frame" | "bootstrap" | "sendchatmessage" | "receivechatmessage"');
  out.push('    | "processcommand" | "load" | "serverstart" | "serverstop" | "tick", fn);');
  out.push('ModAPI.player            // EntityPlayerSP-ish proxy');
  out.push('ModAPI.mc / ModAPI.mcinstance');
  out.push('ModAPI.settings          // GameSettings; ModAPI.settings.reload() after a change');
  out.push('ModAPI.util, ModAPI.reflect, ModAPI.items, ModAPI.blocks, ModAPI.network');
  out.push('ModAPI.displayToChat({ msg: "…" });');
  out.push('```');
  out.push('');
  out.push('## What to port, in order');
  out.push('');
  const forgeHandlers = (a.forge && a.forge.handlers) || [];
  const forgeInits = (a.forge && a.forge.inits) || [];
  if (!a.mixins.length && !forgeHandlers.length && !forgeInits.length) {
    out.push('1. Nothing to unpick: the scaffold is the port. Wire the behaviour to the events above.');
  } else {
    let n = 0;
    ((a.forge && a.forge.handlers) || []).forEach(h => {
      n += 1;
      out.push(n + '. **`' + h.cls + '#' + h.method + '`** — `@SubscribeEvent` on `' + (h.event || '?') + '`'
        + (h.efi ? ' → `' + h.efi + '`' : ' → no direct EFI event, choose the nearest'));
    });
    ((a.forge && a.forge.inits) || []).forEach(i => {
      n += 1;
      out.push(n + '. **`' + i.cls + '#' + i.method + '`** — `@Mod.EventHandler` ' + i.phase + ' → run it in `bootstrap`');
    });
    a.mixins.forEach(m => {
      n += 1;
      out.push(n + '. **`' + m.cls + '`** → `' + (m.targets.join(', ') || '?') + '`');
      m.injections.forEach(inj => {
        const at = inj.at ? (inj.at.value || '') + (inj.at.target ? ' → ' + inj.at.target : '') : '';
        out.push('   - ' + inj.kind + ' `' + inj.method + '`' + (at ? ' at ' + at : '') + ' (`' + inj.handler + '`)');
      });
      (m.calls || []).forEach(c => out.push('   - uses `' + c + '`'));
    });
  }
  out.push('');
  if (a.translation && a.translation.wiring.length) {
    out.push('## Wiring');
    out.push('');
    out.push('The translated bodies call into Minecraft through `CALL("owner#name", args)`;');
    out.push('each of these needs a function in `WIRING` in `mod.js`:');
    out.push('');
    a.translation.wiring.forEach(w => out.push('- `' + w.id + '` `' + w.desc + '`'));
    out.push('');
  }
  out.push('## Rules for the port');
  out.push('');
  out.push('- Never assume the game state is where the Java assumed it was: guard everything.');
  out.push('- A mixin that patched a method by name becomes an event handler that runs at the nearest of');
  out.push('  `update` (per tick) or `frame` (per rendered frame). There is no HUD-draw and no key event');
  out.push('  in this client: HUD overlays are DOM, and keys are hooked or polled.');
  out.push('- Fields the Java read directly (`shadow`) become the matching `ModAPI.player.*` / `ModAPI.mc.*` access.');
  out.push('- A Forge `@SubscribeEvent` method is already an event handler: keep its name and body shape,');
  out.push('  swap the event object for the ModAPI `ev`, and replace `event.player`/`Minecraft.getMinecraft()`');
  out.push('  with `ModAPI.player` / `ModAPI.mcinstance`.');
  out.push('- If the original used raw OpenGL, it does not port as GL: redraw it as a DOM/canvas overlay instead.');
  out.push('- If it does have to draw in GL, everything goes through `Draw.overlay(...)`: push/pop attrib plus a');
  out.push('  GlStateManager reset. Skip that and the vanilla HUD renders black — that is the single most');
  out.push('  common way a ported overlay mod breaks the game.');
  out.push('');
  return out.join('\n');
}

module.exports = { modJs, reportMd, briefMd };
