/* Buffer-shaped bytes without Buffer.
 *
 * mod2efi's class-file parser is written against Node's Buffer: it calls
 * readUInt16BE / readInt32BE / toString('utf8') and indexes bytes. In a browser
 * none of that exists, but every one of those reads is a plain big-endian view,
 * so a Uint8Array can answer all of them. Adapting here means the parser stays
 * the single source of truth instead of being forked for the page.
 *
 * Reads are on the DataView; numeric indexing (buf[at + 3]) falls through the
 * proxy to the Uint8Array itself, which is why this is a Proxy and not a wrapper.
 */

const encoder = typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8') : null;

function decode(u8, start, end) {
  const s = start === undefined ? 0 : start;
  const e = end === undefined ? u8.length : end;
  return encoder.decode(u8.subarray(s, e));
}

/**
 * Accepts a Node Buffer (returned untouched) or any ArrayBufferView and returns
 * something the class parser can read either way.
 */
function compat(input) {
  if (!input) return input;
  if (typeof input.readUInt16BE === 'function') return input;          // Node Buffer
  const u8 = input instanceof Uint8Array ? input : new Uint8Array(input);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);

  const readers = {
    readUInt8: i => dv.getUint8(i),
    readInt8: i => dv.getInt8(i),
    readUInt16BE: i => dv.getUint16(i, false),
    readInt16BE: i => dv.getInt16(i, false),
    readUInt32BE: i => dv.getUint32(i, false),
    readInt32BE: i => dv.getInt32(i, false),
    readFloatBE: i => dv.getFloat32(i, false),
    readDoubleBE: i => dv.getFloat64(i, false),
    toString: (enc, s, e) => decode(u8, s, e),
    /* a slice must stay adapted: the parser slices a range and then decodes it
       with toString('utf8'), and a raw Uint8Array would answer that with its
       default comma-joined byte list */
    subarray: (s, e) => compat(u8.subarray(s, e)),
    slice: (s, e) => compat(u8.slice(s, e)),
    length: u8.length
  };

  return new Proxy(u8, {
    get(target, prop) {
      if (typeof prop === 'string' && Object.prototype.hasOwnProperty.call(readers, prop)) {
        return readers[prop];
      }
      const value = target[prop];
      return typeof value === 'function' ? value.bind(target) : value;
    },
    has(target, prop) {
      return typeof prop === 'string' && prop in readers ? true : prop in target;
    }
  });
}

module.exports = { compat };
