/* What a page gets: open a jar, say what it declares, boot it against the client.
 *
 * Every other file in this tree is Node-shaped: it takes a file path, or a Buffer, or is run as
 * a CLI. A page has none of those — it has bytes from a file input or a fetch. So this is the
 * thin entry that turns bytes into the same Map every reader above already works on, and hands
 * the result to `page.boot`.
 *
 *   const fabricjs = require('.../runtime/browser');        // or `window.fabricjs` from the bundle
 *   const files = await fabricjs.openJar(bytes);
 *   const report = await fabricjs.inspect(bytes);           // what it declares, without booting
 *   const booted = await fabricjs.boot({
 *     html,                    // the client, as text
 *     names,                   // names.json
 *     spans,                   // spans.tsv as text, or the object runtime/index expects
 *     jars: [bytes],           // each mod's bytes
 *     global                   // the window the client defines its classes on
 *   });
 *
 * `boot` is async only because inflating a jar is; everything it then does is `page.boot`.
 */

const zip = require('./zip');
const page = require('./page');
const ensure = require('../loader/mod');
const mixins = require('../loader/mixins');
const spans = require('../loader/spans');

/** A jar's bytes as Map<name, Buffer>. */
function openJar(bytes) {
  return zip.openJar(bytes);
}

/**
 * What a jar declares and how much of it can be honoured, without a client to run it on.
 * This is the same reading the CLI does on a file; what it cannot say is whether the client
 * marks the calls the mixins ask for, which needs the sidecar and the boot.
 */
async function inspect(bytes) {
  const files = await openJar(bytes);
  const mod = ensure.read(files);
  if (!mod.mod) return { ok: false, errors: mod.errors, mod: null };
  const report = mixins.read(files, mod.mod.mixins);
  const kinds = {};
  report.handlers.forEach(h => { kinds[h.injector] = (kinds[h.injector] || 0) + 1; });
  return {
    ok: true,
    mod: mod.mod,
    errors: mod.errors,
    handlers: report.handlers.length,
    wrappable: report.wrappable,
    blocked: report.blocked,
    accessors: report.accessors.length,
    kinds
  };
}

/**
 * Boot the client with these jars. Returns what `page.boot` returns — the spliced client text,
 * what was installed, what is pending, and every refusal with its reason — plus the jars' files,
 * so a caller can look at what it loaded.
 */
async function boot(options = {}) {
  const jars = options.jars || [];
  const files = await Promise.all(jars.map(openJar));
  const result = page.boot({
    html: options.html,
    names: options.names,
    spans: options.spans,
    mods: files,
    client: options.client,
    global: options.global,
    hookName: options.hookName,
    log: options.log
  });
  return Object.assign({}, result, { files });
}

module.exports = {
  openJar, inspect, boot, page, zip, spans,
  /** the sidecar a build publishes, as text, turned into what `boot` wants */
  sidecar: text => spans.fromTsv(text),
  Buffer: require('./buffer').Buffer
};
