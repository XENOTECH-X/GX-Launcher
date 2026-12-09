/* Minimal zip/jar reader + writer. No dependencies: a jar is a zip, and the
   only entries this tool cares about are small ones (class files, json). */

const zlib = require('zlib');

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;

/** Every entry in a zip: [{ name, method, compressed, size, offset }] */
function entries(buf) {
  const eocd = findEocd(buf);
  if (eocd < 0) throw new Error('not a zip/jar');
  const count = buf.readUInt16LE(eocd + 10);
  let at = buf.readUInt32LE(eocd + 16);
  const out = [];
  for (let i = 0; i < count; i++) {
    if (at + 46 > buf.length || buf.readUInt32LE(at) !== SIG_CENTRAL) break;
    const flags = buf.readUInt16LE(at + 8);
    const method = buf.readUInt16LE(at + 10);
    const compressed = buf.readUInt32LE(at + 20);
    const size = buf.readUInt32LE(at + 24);
    const nameLen = buf.readUInt16LE(at + 28);
    const extraLen = buf.readUInt16LE(at + 30);
    const commentLen = buf.readUInt16LE(at + 32);
    const offset = buf.readUInt32LE(at + 42);
    const name = buf.slice(at + 46, at + 46 + nameLen).toString('utf8');
    out.push({ name, method, compressed, size, offset, flags });
    at += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

function findEocd(buf) {
  const stop = Math.max(0, buf.length - 66000);
  for (let i = buf.length - 22; i >= stop; i--) {
    if (buf.readUInt32LE(i) === SIG_EOCD) return i;
  }
  return -1;
}

/** The raw bytes of one entry, inflated if it was deflated. */
function read(buf, entry) {
  if (entry.flags & 0x1) throw new Error('encrypted zip entry: ' + entry.name);
  if (typeof entry.offset !== 'number' || entry.offset + 4 > buf.length
    || buf.readUInt32LE(entry.offset) !== SIG_LOCAL) {
    throw new Error('bad local header for ' + entry.name);
  }
  const nameLen = buf.readUInt16LE(entry.offset + 26);
  const extraLen = buf.readUInt16LE(entry.offset + 28);
  const start = entry.offset + 30 + nameLen + extraLen;
  const raw = buf.slice(start, start + entry.compressed);
  if (entry.method === 0) return raw;
  if (entry.method === 8) return zlib.inflateRawSync(raw);
  throw new Error('unsupported compression method ' + entry.method + ' in ' + entry.name);
}

/** The whole jar as a Map(name → Buffer). Small jars only, which is what mods are. */
function readAll(buf) {
  const out = new Map();
  entries(buf).forEach(e => {
    if (e.name.endsWith('/')) return;
    out.set(e.name, read(buf, e));
  });
  return out;
}

/* ---------------- writer (used by the tests, and by --repack) ---------------- */

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** files: Map or array of [name, Buffer] → zip Buffer (deflate when smaller). */
function writeAll(files) {
  const list = files instanceof Map ? [...files.entries()] : files;
  const locals = [];
  const central = [];
  let offset = 0;
  list.forEach(([name, data]) => {
    const nameBuf = Buffer.from(name, 'utf8');
    const raw = Buffer.from(data);
    const deflated = zlib.deflateRawSync(raw);
    const body = deflated.length < raw.length ? deflated : raw;
    const method = body === raw ? 0 : 8;
    const crc = crc32(raw);

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(SIG_LOCAL, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x800, 6);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(body.length, 18);
    lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    locals.push(lh, nameBuf, body);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(SIG_CENTRAL, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x800, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(body.length, 20);
    cd.writeUInt32LE(raw.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, nameBuf);

    offset += lh.length + nameBuf.length + body.length;
  });
  const cdBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(SIG_EOCD, 0);
  eocd.writeUInt16LE(list.length, 8);
  eocd.writeUInt16LE(list.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cdBuf, eocd]);
}

module.exports = { entries, read, readAll, writeAll, crc32 };
