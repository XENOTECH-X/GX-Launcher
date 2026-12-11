/* What a Fabric jar needs, and what of that exists.
 *
 * The same rule as tools/forgejs: bind, don't pretend. Before anything is
 * translated or run, this reads every class in the jar and states the contract:
 *
 *   - the mod id, and which entrypoints a client would run
 *   - which mixins it declares, and whether each can be honoured on a compiled
 *     client (see mixins.js)
 *   - every Minecraft, Fabric API and third-party symbol its bytecode names
 *   - with a names.json: which of those resolve to something in that client
 *
 * Unresolved is a hard failure for the jar, with the symbol named. A stub that
 * returns undefined would make the mod look loaded and behave wrong, which is
 * exactly what this exists to prevent.
 */

const { parse } = require('../../mod2efi/lib/classfile');
const modjs = require('./mod');
const mixins = require('./mixins');
const spans = require('./spans');
const page = require('../runtime/page');
const fabricApi = require('../runtime/fabric');
const accessors = require('../runtime/accessors');
const patches = require('../runtime/patches');

const isMc = n => /^net\.minecraft\./.test(n) || /^com\.mojang\./.test(n);
const isFabric = n => /^net\.fabricmc\./.test(n);
const isMixinLib = n => /^org\.spongepowered\./.test(n);
const isLwjgl = n => /^org\.lwjgl/.test(n);
const isJdk = n => /^(java|javax|jdk|sun)\./.test(n);
/* the classes the loader hands to mixin code itself: a CallbackInfo is an object this runtime
 * makes, and an Operation is the one the splice passes, so neither is a symbol to resolve */
const isShim = n => /^org\.spongepowered\.asm\.mixin\./.test(n) || /^com\.llamalad7\.mixinextras\./.test(n);

/* classfile.js writes a member reference as "owner#name (desc)" */
function splitRef(ref) {
  const at = String(ref).indexOf('#');
  if (at < 0) return null;
  const owner = String(ref).slice(0, at);
  const rest = String(ref).slice(at + 1);
  const space = rest.indexOf(' ');
  const name = space < 0 ? rest : rest.slice(0, space);
  const desc = space < 0 ? '' : rest.slice(space + 1);
  return { owner, name, desc };
}

const EMPTY_NAMES = { classes: {}, instanceMethods: {}, staticMethods: {}, instanceFields: {}, staticFields: {} };

/**
 * @param files Map<string, Buffer>
 * @param opts.names a names.json, or null to only state the contract
 * @param opts.remap (className) => className — intermediary → the workspace's naming
 */
function contract(files, opts = {}) {
  const names = opts.names || null;
  const table = names || EMPTY_NAMES;
  const remap = opts.remap || (n => n);
  const spanSites = opts.spans && opts.spans.sites ? opts.spans.sites : null;

  const modRead = modjs.read(files);
  const mixinReport = mixins.read(files, modRead.mod ? modRead.mod.mixins : []);

  const own = new Set();
  [...files.keys()].filter(n => n.endsWith('.class') && !n.startsWith('META-INF/versions/'))
    .forEach(n => own.add(n.slice(0, -6).replace(/\//g, '.')));

  const classes = [];
  const symbols = { mc: new Set(), fabric: new Set(), mixin: new Set(), lwjgl: new Set(), jdk: new Set(), other: new Set() };
  const unresolved = { classes: [], methods: [], fields: [] };
  /* the members of fabric-api this jar calls, in the spelling the bytecode uses — a class name
   * alone says nothing about whether a call can be answered */
  const fabricMembers = new Set();
  const broken = [];
  let refsTotal = 0;

  own.forEach(name => {
    const buf = files.get(name.replace(/\./g, '/') + '.class');
    let parsed;
    try { parsed = parse(buf); } catch (e) {
      broken.push(`${name}: ${e && e.message}`);
      return;
    }
    classes.push({
      name,
      superName: parsed.superName,
      interfaces: parsed.interfaces || [],
      methods: (parsed.methods || []).length
    });

    parsed.refs.methods.forEach(ref => { if (isFabric(String(ref))) fabricMembers.add(ref); });
    parsed.refs.fields.forEach(ref => { if (isFabric(String(ref))) fabricMembers.add(ref); });

    parsed.refs.classes.forEach(ref => {
      const cls = ref;
      if (own.has(cls) || cls.startsWith('[')) return;
      refsTotal++;
      if (isMc(cls)) symbols.mc.add(cls);
      else if (isFabric(cls)) symbols.fabric.add(cls);
      else if (isMixinLib(cls)) symbols.mixin.add(cls);
      else if (isLwjgl(cls)) symbols.lwjgl.add(cls);
      else if (isJdk(cls)) symbols.jdk.add(cls);
      else symbols.other.add(cls);

      /* fabric-api is audited member by member below, and answered by the runtime's surface:
       * counting its classes as "unresolved" made a report say a mod's fabric-api use was served
       * and, in the same breath, that the jar could not resolve it */
      if (names && !isJdk(cls) && !own.has(cls) && !isFabric(cls) && !isShim(cls)) {
        const mapped = remap(cls);
        const hit = table.classes[mapped];
        if (!hit) unresolved.classes.push(cls);
      }
    });

    const note = (refs, kind) => refs.forEach(ref => {
      const r = splitRef(ref);
      if (!r || own.has(r.owner) || r.owner.startsWith('[')) return;
      refsTotal++;
      if (names && !isJdk(r.owner) && !isFabric(r.owner) && !isShim(r.owner)) {
        const owner = remap(r.owner);
        const hit = kind === 'method'
          ? (table.staticMethods[`${owner}#${r.name}${r.desc}`] || table.instanceMethods[`${r.name}${r.desc}`])
          : (table.staticFields[`${owner}#${r.name}`] || table.instanceFields[r.name]);
        if (!hit) (kind === 'method' ? unresolved.methods : unresolved.fields).push(ref);
      }
    });
    note(parsed.refs.methods || [], 'method');
    note(parsed.refs.fields || [], 'field');
  });

  const counts = Object.fromEntries(Object.entries(symbols).map(([k, v]) => [k, v.size]));
  const dedupe = list => [...new Set(list)].sort();

  /* A call-site handler stops being out of reach when the client has a marked call that
   * matches its @At target. That is the whole point of the span sidecar: the handler is
   * spliced into the source instead of intercepting a call that is already compiled.
   *
   * A marked call is necessary but not enough, so the verdict comes from the page's own
   * decision procedure (spliceVerdict) rather than from "a site matched". The difference is a
   * handler Mixin would feed a local this mechanism does not have — counting it as honourable
   * would make this report promise something the page refuses by name. */
  const spliced = [];
  if (spanSites) {
    for (const handler of mixinReport.handlers) {
      if (handler.ok) continue;
      const sites = spans.findSites(spanSites, handler);
      if (!sites.length) continue;
      const wanted = Number(handler.ordinal) || 1;
      const site = sites[wanted - 1] || sites[0];
      handler.span = site.id;
      const verdict = page.spliceVerdict(handler, site);
      handler.splice = { ok: verdict.ok, why: verdict.why, mode: verdict.mode || null };
      if (!verdict.ok) {
        /* the page's reason, not "it matches a call site": a marked call is necessary, and the
         * difference between the two sentences is the whole point of asking the page */
        handler.why = verdict.why;
        continue;
      }
      handler.ok = true;
      handler.mode = verdict.mode;
      handler.why = verdict.why;
      spliced.push(handler.span);
    }
  }
  /* A method-level handler (@Inject at HEAD/RETURN, @Overwrite) needs no marked call: it is
   * wrapped around the method itself once the client is up, so what it needs is a name table
   * row for that method. Counting it as out of reach when a table can resolve it would make
   * this report understate what the page does. */
  const methodHooks = [];
  if (names) {
    for (const handler of mixinReport.handlers) {
      if (handler.ok) continue;
      const hook = patches.verdict(handler, names);
      handler.hook = { ok: hook.ok, why: hook.why, mode: hook.mode || null };
      if (!hook.ok) continue;
      handler.ok = true;
      handler.mode = hook.mode;
      handler.why = hook.why;
      methodHooks.push(`${handler.mixin}#${handler.method}`);
    }
  }

  mixinReport.wrappable = mixinReport.handlers.filter(h => h.ok).length;
  mixinReport.blocked = mixinReport.handlers.length - mixinReport.wrappable;
  mixinReport.spliced = spliced.length;
  mixinReport.methodHooks = methodHooks;

  /* an accessor maps onto a member, so what it needs is a name table; without one the count of
   * declared accessors is still worth printing, because it is what a mod would need mapped */
  const accessorPlan = names ? accessors.plan(mixinReport.accessors, names) : null;

  const fabric = fabricApi.createSurface();
  const fabricAudit = fabric.audit([...fabricMembers].sort());

  const blocked = mixinReport.handlers.filter(h => !h.ok);
  const refused = !modRead.ok;
  const missing = dedupe(unresolved.classes).length + dedupe(unresolved.methods).length + dedupe(unresolved.fields).length;

  /* The verdict is about whether this jar can run, so it needs a table to say
   * anything: without one this is a statement of the contract, not a judgement. */
  const verdict = refused ? 'refused'
    : !names ? 'states-only'
      : missing ? 'unresolved'
        : blocked.length ? 'partial'
          : 'bindable';

  return {
    verdict,
    mod: modRead.mod,
    errors: modRead.errors,
    warnings: modRead.warnings,
    refusals: broken,
    classes,
    mixins: mixinReport,
    accessors: mixinReport.accessors,
    accessorPlan,
    spliced: spliced.length,
    blocked: blocked.map(h => `${h.mixin}#${h.method} ${h.injector}: ${h.why}`),
    symbols: Object.fromEntries(Object.entries(symbols).map(([k, v]) => [k, dedupe([...v])])),
    counts,
    fabricMembers: [...fabricMembers].sort(),
    fabricAudit,
    refsTotal,
    unresolved: {
      classes: dedupe(unresolved.classes),
      methods: dedupe(unresolved.methods),
      fields: dedupe(unresolved.fields)
    },
    resolved: names ? {
      classes: counts.mc + counts.fabric + counts.other - dedupe(unresolved.classes).length,
      total: counts.mc + counts.fabric + counts.other
    } : null
  };
}

function render(report) {
  const out = [];
  const m = report.mod;

  if (!m) {
    out.push('refused: ' + report.errors.join('; '));
    return out.join('\n');
  }

  out.push(`${m.id} "${m.name}" ${m.version}  [${m.environment}]`);
  const eps = [...m.entrypoints.main, ...m.entrypoints.client];
  out.push(`entrypoints: ${eps.length ? eps.map(e => e.cls + (e.method ? '::' + e.method : '')).join(', ') : '(none)'}`);
  if (m.entrypoints.other.length) {
    out.push(`  not run on a client: ${m.entrypoints.other.map(e => e.key + '=' + e.cls).join(', ')}`);
  }
  if (m.nestedJars.length) out.push(`nested jars: ${m.nestedJars.length}`);
  if (m.fabricApi.length) out.push(`fabric api: ${m.fabricApi.join(', ')}`);
  if (m.minecraft) out.push(`minecraft: ${m.minecraft}`);

  const c = report.counts;
  out.push(`classes: ${report.classes.length}`);
  out.push(`symbols: minecraft ${c.mc}, fabric ${c.fabric}, mixin ${c.mixin}, lwjgl ${c.lwjgl}, ` +
    `jdk ${c.jdk}, other ${c.other}  (${report.refsTotal} references)`);

  if (report.fabricAudit && report.fabricAudit.served.concat(report.fabricAudit.refused, report.fabricAudit.unknown).length) {
    fabricApi.render(report.fabricAudit).forEach(line => out.push(line));
    /* the refusals above are reached from this jar's own classes — that is how they were found —
     * so a mod that needs them does not run past its first call, whatever its mixins can do */
    const refusedTotal = report.fabricAudit.refused.length + report.fabricAudit.unknown.length;
    if (refusedTotal) {
      out.push(`  this mod's own code calls ${refusedTotal} of those, so it stops at the first of ` +
        'them however many of its mixins are honourable');
    }
  }

  if (report.mixins.handlers.length) {
    /* An @Accessor or @Invoker handler stops being out of reach when the table carries the member
     * it names — the binder maps it (runtime/accessors.js). Counting those as blocked while the
     * accessor line below says "11 mapped" is the same fact told two ways, and the smaller number
     * is the one a reader believes first. So they are counted here, and `ways` says how. */
    const mapped = report.accessorPlan ? report.accessorPlan.calls.size : 0;
    const honourable = report.mixins.wrappable + mapped;
    const reachable = report.mixins.handlers.length - honourable;
    const ways = [
      report.mixins.spliced ? `${report.mixins.spliced} by splicing a marked call` : '',
      mapped ? `${mapped} by mapping an @Accessor/@Invoker onto its member` : '',
      report.mixins.methodHooks && report.mixins.methodHooks.length
        ? `${report.mixins.methodHooks.length} by wrapping the method` : ''
    ].filter(Boolean).join(', ');
    out.push(`mixins: ${honourable} of ${report.mixins.handlers.length} honourable, ${reachable} out of reach` +
      (ways ? `  (${ways})` : ''));
    report.mixins.handlers.forEach(h => {
      /* a handler the accessor plan maps is honoured by the binder, so it reads as ok — with the
       * member it maps to, because that is what a reader wants to check */
      const key = `${String(h.mixin).replace(/\//g, '.')}#${h.method}${h.desc || ''}`;
      const accessor = report.accessorPlan && report.accessorPlan.calls.get(key);
      const ok = h.ok || Boolean(accessor);
      const why = accessor
        ? (accessor.kind === 'invoke'
          ? `calls ${accessor.owner}#${accessor.member} through the accessor table`
          : `${accessor.kind === 'set' ? 'writes' : 'reads'} ${accessor.owner}#${accessor.member} through the accessor table`)
        : h.why;
      out.push(`  ${ok ? 'ok  ' : 'NO  '} ${h.mixin}#${h.method} ${h.injector}${h.at && h.at !== '*' ? ' @' + h.at : ''}` +
        ` -> ${h.targets.join(',') || '(target not declared in class)'}  [${why}]`);
    });
  }

  if (report.accessors && report.accessors.length) {
    if (report.accessorPlan) accessors.render(report.accessorPlan).forEach(line => out.push(line));
    else out.push(`accessors: ${report.accessors.length} declared (a name table is needed to map them)`);
  }

  report.errors.forEach(e => out.push('error: ' + e));
  report.warnings.forEach(w => out.push('warning: ' + w));
  report.mixins.problems.forEach(p => out.push('mixin problem: ' + p));
  report.refusals.forEach(r => out.push('unreadable class: ' + r));

  if (report.verdict === 'unresolved') {
    const u = report.unresolved;
    out.push(`unresolved: ${u.classes.length} classes, ${u.methods.length} methods, ${u.fields.length} fields`);
    /* every one of them: a truncated list reads as a complete one, and the difference between
     * "eight members missing" and "twenty-three" is the difference between a fix and a rewrite */
    [...u.classes.map(x => 'class ' + x),
      ...u.methods.map(x => 'method ' + x),
      ...u.fields.map(x => 'field ' + x)].forEach(x => out.push('  ' + x));
  }

  out.push(`verdict: ${report.verdict}`);
  return out.join('\n');
}

module.exports = { contract, render, splitRef, isMc, isFabric };
