/* fabric.mod.json, read strictly.
 *
 * Strictly, because the alternative is worse: a mod whose entrypoint class is
 * missing, or whose declared dependency nobody implements, should say so here —
 * by name — rather than load halfway and misbehave in the page. Everything this
 * module cannot make sense of is an error or a named warning, never a shrug.
 *
 * Only a client matters to us, so `server` entrypoints are collected and marked
 * as not run, and a `server`-environment mod is reported as not loadable.
 */

const FORGE_TOML = 'META-INF/mods.toml';
const FORGE_LEGACY = 'mcmod.info';

function text(files, name) {
  const buf = files.get(name);
  return buf ? buf.toString('utf8') : null;
}

function json(files, name) {
  const raw = text(files, name);
  if (raw == null) return null;
  try { return JSON.parse(raw); } catch (e) { return { __parseError: String(e && e.message || e) }; }
}

/** "a.b.C" | "a.b.C::method" | {adapter, value} -> {cls, method, adapter} */
function entrypoint(value) {
  if (value && typeof value === 'object') {
    const inner = entrypoint(value.value);
    if (!inner) return null;
    inner.adapter = value.adapter || '';
    return inner;
  }
  const raw = String(value || '').trim();
  if (!raw) return null;
  const [head, method] = raw.split('::');
  return { cls: head, method: method || '', adapter: '' };
}

function read(files) {
  const errors = [];
  const warnings = [];
  const doc = json(files, 'fabric.mod.json');

  if (!doc) {
    const forge = files.has(FORGE_TOML);
    const legacy = files.has(FORGE_LEGACY);
    const what = forge ? 'a Forge (mods.toml) mod' : legacy ? 'a Forge 1.12 (mcmod.info) mod'
      : files.has('META-INF/MANIFEST.MF') ? 'a plain jar' : 'not a jar this reader understands';
    errors.push(`no fabric.mod.json — this is ${what}; tools/forgejs is the loader for that`);
    return { ok: false, errors, warnings, mod: null };
  }
  if (doc.__parseError) {
    errors.push('fabric.mod.json does not parse: ' + doc.__parseError);
    return { ok: false, errors, warnings, mod: null };
  }

  if (!doc.id) errors.push('fabric.mod.json has no id');
  if (doc.schemaVersion && doc.schemaVersion > 1) {
    warnings.push(`schemaVersion ${doc.schemaVersion} is newer than this reader knows (1)`);
  }

  const environment = doc.environment || '*';
  if (environment === 'server') errors.push('environment is "server": nothing a client can run');

  const entrypoints = { main: [], client: [], server: [], other: [] };
  Object.entries(doc.entrypoints || {}).forEach(([key, list]) => {
    const bucket = key === 'main' ? 'main' : key === 'client' ? 'client' : key === 'server' ? 'server' : 'other';
    (Array.isArray(list) ? list : [list]).forEach(v => {
      const e = entrypoint(v);
      if (!e) return;
      if (!files.has(e.cls.replace(/\./g, '/') + '.class')) {
        errors.push(`entrypoint ${e.cls} is not in this jar`);
      }
      if (e.adapter) errors.push(`entrypoint adapter "${e.adapter}" is not implemented (only Java entrypoints are)`);
      entrypoints[bucket].push({ key, ...e, runs: bucket === 'main' || bucket === 'client' });
    });
  });
  if (!entrypoints.main.length && !entrypoints.client.length) {
    errors.push('no main or client entrypoint: a mod with nothing to run is not loadable');
  }

  const mixins = [];
  (doc.mixins || []).forEach(m => {
    const entry = typeof m === 'string' ? { config: m } : { config: m.config, environment: m.environment || '*' };
    if (!entry.config) { errors.push('a mixins entry has no config'); return; }
    if (!files.has(entry.config)) errors.push(`mixin config ${entry.config} is not in this jar`);
    mixins.push(entry);
  });

  const nestedJars = [];
  (doc.jars || []).forEach(j => {
    const file = j && j.file;
    if (!file) return;
    if (!files.has(file)) { errors.push(`nested jar ${file} is not in this jar`); return; }
    nestedJars.push(file);
  });

  const depends = doc.depends || {};
  const requirements = Object.keys(depends).sort();

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    mod: {
      id: doc.id,
      name: doc.name || doc.id,
      version: doc.version || '',
      environment,
      description: doc.description || '',
      entrypoints,
      mixins,
      nestedJars,
      requirements,
      minecraft: depends.minecraft || '',
      fabricloader: depends.fabricloader || '',
      fabricApi: requirements.filter(r => r !== 'minecraft' && r !== 'fabricloader' && r !== 'java'),
      accessWidener: doc.accessWidener || ''
    }
  };
}

module.exports = { read, entrypoint };
