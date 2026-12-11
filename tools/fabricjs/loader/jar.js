/* A jar is a zip. This reads one into a Map<name, Buffer>, the same file map
 * tools/forgejs/contract.js works on, so both loaders read a jar the same way.
 *
 * Node-only, because the inflate is zlib. In the page the inflate becomes
 * DecompressionStream("deflate-raw") — the same thing packs.js already does for
 * resource packs — and everything above this file is unchanged: nothing here
 * knows about Buffer beyond the read itself.
 */

const zip = require('../../mod2efi/lib/zip');

/** @param {Uint8Array|Buffer} bytes whole jar */
function read(bytes) {
  return zip.readAll(Buffer.from(bytes));
}

/** Nested jars (`jars` in fabric.mod.json): Fabric API ships its modules this way. */
function nested(files) {
  const out = [];
  for (const [name, data] of files) {
    if (!name.endsWith('.jar') || data.length < 5) continue;
    try {
      out.push({ name, files: read(data) });
    } catch (e) {
      out.push({ name, error: String(e && e.message || e) });
    }
  }
  return out;
}

module.exports = { read, nested };
