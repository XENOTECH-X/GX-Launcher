/* Writes the three things a port needs:
     mod.js        — an EFI ModAPI scaffold wired to the events the jar implies
     report.md     — what the jar is, what it patches, what blocks a straight port
     port-brief.md — the same, phrased as a task list for a person (or a model)
   The scaffold is deliberately conservative: it never invents game logic, it
   leaves a TODO where the Java did something. */

const EVENT_HINTS = {
  bootstrap: 'runs once when the client finishes loading — the place for Forge preInit/init work',
  update: 'runs once per client tick — the EFI equivalent of tick()/onUpdate()/ClientTickEvent',
  frame: 'runs once per rendered frame — closest thing to RenderWorldLastEvent',
  drawhud: 'runs while the HUD draws — the equivalent of RenderGameOverlayEvent',
  key: 'ev.key is the key code (e.g. 45 = X)',
  sendchatmessage: 'fires when the player sends chat — good for commands',
  packet: 'packet observation; the ModAPI exposes network helpers through ModAPI.network',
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

/** The mod.js itself. */
function modJs(a, sourceName) {
  const name = titleOf(a);
  const out = [];

  out.push('/* ' + name + ' — EFI/ModAPI port scaffold');
  out.push('   source: ' + (sourceName || a.metadata.id || 'unknown jar'));
  out.push('   generated by tools/mod2efi (verdict: ' + a.verdict + ')');
  a.notes.forEach(n => out.push('   note: ' + n));
  a.blockers.forEach(b => out.push('   blocker: ' + b.kind + ' — ' + b.detail));
  (a.cautions || []).forEach(c => out.push('   caution: ' + c.kind + ' — ' + c.detail));
  out.push('   Nothing below is translated Java: every TODO is a place the port has to be');
  out.push('   written by hand against the ModAPI. report.md has the full patch list. */');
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
  if (a.glRefs.length) out.push('ModAPI.require("reflect");  // the old drawing code went through org.lwjgl');
  out.push('');

  const { byEvent, unmapped } = splitPatches(a);

  /* Forge preInit/init/postInit become one bootstrap handler, in order */
  const inits = ((a.forge && a.forge.inits) || []).slice();
  if (inits.length) {
    out.push('ModAPI.addEventListener("bootstrap", function (ev) {');
    out.push('    /* ' + EVENT_HINTS.bootstrap + ' */');
    inits.forEach(i => out.push('    // ' + i.phase + ' — ' + i.cls + '#' + i.method + ' (was @Mod.EventHandler)'));
    out.push('    // TODO');
    out.push('});');
    out.push('');
  }

  const events = a.events.filter(e => e !== 'player' && e !== 'settings' && !(e === 'bootstrap' && inits.length));
  Object.keys(byEvent).forEach(ev => { if (events.indexOf(ev) === -1) events.push(ev); });
  if (!events.length && !inits.length) events.push('update');

  events.forEach(ev => {
    out.push('ModAPI.addEventListener(' + js(ev) + ', function (ev) {');
    out.push('    /* ' + (EVENT_HINTS[ev] || '') + ' */');
    (byEvent[ev] || []).forEach(item => patchLines(item).forEach(l => out.push(l)));
    if (KEY_EVENTS.indexOf(ev) !== -1) out.push('    // if (ev.key === 0) { … }');
    out.push('    // TODO');
    out.push('});');
    out.push('');
  });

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
  a.events.forEach(e => out.push('- `' + e + '` — ' + (EVENT_HINTS[e] || '')));
  out.push('');

  out.push('## Minecraft surface (top 25)');
  out.push('');
  a.mcClasses.slice(0, 25).forEach(c => out.push('- `' + c + '`'));
  if (a.mcClasses.length > 25) out.push('- … and ' + (a.mcClasses.length - 25) + ' more');
  out.push('');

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
  out.push('ModAPI.addEventListener("update" | "frame" | "drawhud" | "key" | "sendchatmessage" | "processcommand" | "packetsoundeffect", fn);');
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
  out.push('## Rules for the port');
  out.push('');
  out.push('- Never assume the game state is where the Java assumed it was: guard everything.');
  out.push('- A mixin that patched a method by name becomes an event handler that runs at the nearest of');
  out.push('  `update` (per tick), `frame` (per rendered frame), `drawhud` (HUD pass), `key` (input).');
  out.push('- Fields the Java read directly (`shadow`) become the matching `ModAPI.player.*` / `ModAPI.mc.*` access.');
  out.push('- A Forge `@SubscribeEvent` method is already an event handler: keep its name and body shape,');
  out.push('  swap the event object for the ModAPI `ev`, and replace `event.player`/`Minecraft.getMinecraft()`');
  out.push('  with `ModAPI.player` / `ModAPI.mcinstance`.');
  out.push('- If the original used raw OpenGL, it does not port as GL: redraw it as a DOM/canvas overlay instead.');
  out.push('');
  return out.join('\n');
}

module.exports = { modJs, reportMd, briefMd };
