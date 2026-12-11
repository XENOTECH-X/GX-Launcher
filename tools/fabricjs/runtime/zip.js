/* A jar, opened in a page instead of in Node.
 *
 * `loader/jar.js` is honest about its one dependency: `mod2efi/lib/zip.js` inflates with zlib,
 * which a browser does not have. Everything above it — the class reader, the mixin reader, the
 * binder — works on a Map<name, Uint8Array> and does not care where the inflation happened.
 *
 * So this is that one function, done the way a page does it: the central directory is read by
 * hand (it is a few fixed offsets), and the bytes are inflated by `DecompressionStream('deflate-
 * raw')`, the same thing the pack reader already uses. A page cannot block on a promise, so the
 * whole read is async — which is why the browser entry point is `await openJar(bytes)` rather
 * than `jar.read(bytes)`.
 *
 * Entries stored without compression are copied; an entry compressed some other way is refused
 * with the method number, because handing back half a class file would only move the failure.
 */

const { Buffer } = require('./buffer');

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;

const view = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const u16 = (dv, at) => dv.getUint16(at, true);
const u32 = (dv, at) => dv.getUint32(at, true);

function findEocd(dv, length) {
  /* the end record is 22 bytes plus a comment of up to 64 KiB, and it is the last thing in file */
  const stop = Math.max(0, length - 66000);
  for (let at = length - 22; at >= stop; at--) {
    if (u32(dv, at) === SIG_EOCD) return at;
  }
  return -1;
}

/** Every entry in the archive: [{ name, method, compressed, size, dataAt }] */
function entries(bytes) {
  const dv = view(bytes);
  const eocd = findEocd(dv, bytes.length);
  if (eocd < 0) throw new Error('not a zip/jar: no end-of-central-directory record');
  const count = u16(dv, eocd + 10);
  let at = u32(dv, eocd + 16);
  const decoder = new TextDecoder();
  const out = [];
  for (let i = 0; i < count; i++) {
    if (at + 46 > bytes.length || u32(dv, at) !== SIG_CENTRAL) break;
    const flags = u16(dv, at + 8);
    const method = u16(dv, at + 10);
    const compressed = u32(dv, at + 20);
    const size = u32(dv, at + 24);
    const nameLen = u16(dv, at + 28);
    const extraLen = u16(dv, at + 30);
    const commentLen = u16(dv, at + 32);
    const local = u32(dv, at + 42);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLen));
    /* the local header repeats the name and the extra field, and its lengths can differ from
     * the central copy, so the data offset comes from the local header itself */
    if (local + 30 > bytes.length || u32(dv, local) !== SIG_LOCAL) {
      throw new Error(`zip entry ${name} has no local header at ${local}`);
    }
    const dataAt = local + 30 + u16(dv, local + 26) + u16(dv, local + 28);
    out.push({ name, method, compressed, size, dataAt, flags });
    at += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

async function inflateRaw(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** One entry's bytes, inflated if it was deflated. */
async function entryBytes(bytes, entry) {
  if (entry.flags & 0x1) throw new Error(`zip entry ${entry.name} is encrypted`);
  const raw = bytes.subarray(entry.dataAt, entry.dataAt + entry.compressed);
  if (entry.method === 0) return Buffer.from(raw);
  if (entry.method === 8) {
    const out = Buffer.from(await inflateRaw(raw));
    if (entry.size && out.length !== entry.size) {
      throw new Error(`zip entry ${entry.name} inflated to ${out.length} bytes, the directory says ${entry.size}`);
    }
    return out;
  }
  throw new Error(`zip entry ${entry.name} uses compression method ${entry.method}, which this reader does not have`);
}

/**
 * The whole archive as Map<name, Uint8Array> — the shape every reader above this file expects.
 * Directories are skipped: they have no bytes and nothing reads them.
 */
async function openJar(bytes) {
  const all = entries(bytes);
  const out = new Map();
  for (const entry of all) {
    if (entry.name.endsWith('/')) continue;
    out.set(entry.name, await entryBytes(bytes, entry));
  }
  return out;
}

module.exports = { openJar, entries, entryBytes };
