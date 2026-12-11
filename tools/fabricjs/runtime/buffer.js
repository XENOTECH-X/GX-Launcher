/* A Buffer, for the page.
 *
 * The loader and the runtime read a jar the way Node reads one: `buf.readUInt16BE(at)`,
 * `buf.toString('utf8')`, `buf.slice(a, b)`. Those are the only Buffer methods the tree uses —
 * everything else is plain indexing, which a Uint8Array already does. So this is a Uint8Array
 * subclass that adds the handful of reads and the one decode, and nothing else.
 *
 * It is not a Node Buffer and does not pretend to be: `Buffer.from(uint8Array)` copies, as Node
 * does, but `Buffer.alloc` is zeroed and `Buffer.isBuffer` is `instanceof` on this class, so a
 * module that asks "is this a buffer?" gets a true answer for what this produced and a false one
 * for a Node Buffer it was handed. That is the honest arrangement: the browser build never holds
 * a Node Buffer, and handing it one would mean the two paths had been confused.
 *
 * Verified by reading three real jars with both readers and comparing every entry byte for byte
 * (tests/fabricjs-browser.test.js), not by reading this comment.
 */

const decoder = new TextDecoder('utf-8');

/* A subclass, not a wrapper, so `subarray` keeps working — and it has to keep returning one of
 * these. `code.js` reads a class file as `buf.subarray(at, at + n).toString('utf8')`: a plain
 * Uint8Array ignores that argument and answers "100,101,109,…", which is a class name that
 * matches nothing. That is how the first version of this file broke binding, and the demo in
 * tests/fabricjs-launcher-page.test.js is what caught it. */
class JsBuffer extends Uint8Array {

  toString(encoding = 'utf8') {
    const enc = String(encoding).toLowerCase();
    if (enc === 'utf8' || enc === 'utf-8') return decoder.decode(this);
    if (enc === 'hex') {
      let out = '';
      for (let i = 0; i < this.length; i++) out += (this[i] < 16 ? '0' : '') + this[i].toString(16);
      return out;
    }
    if (enc === 'latin1' || enc === 'binary' || enc === 'ascii') {
      let out = '';
      for (let i = 0; i < this.length; i++) out += String.fromCharCode(this[i]);
      return out;
    }
    throw new Error(`this buffer cannot decode ${encoding}; it knows utf8, hex and latin1`);
  }

  /* Node's Buffer.slice shares memory with its parent, and the class reader relies on that when
   * it hands out a method's code bytes, so this is `subarray` with the parent's offset added. */
  slice(start = 0, end = this.length) {
    const len = this.length;
    const s = start < 0 ? Math.max(len + start, 0) : Math.min(start, len);
    const e = end < 0 ? Math.max(len + end, 0) : Math.min(end, len);
    return new JsBuffer(this.buffer, this.byteOffset + s, Math.max(e - s, 0));
  }

  equals(other) {
    if (!other || other.length !== this.length) return false;
    for (let i = 0; i < this.length; i++) if (this[i] !== other[i]) return false;
    return true;
  }

  _view() {
    if (!this.$dv) this.$dv = new DataView(this.buffer, this.byteOffset, this.byteLength);
    return this.$dv;
  }

  readUInt16BE(at = 0) { return this._view().getUint16(at, false); }
  readInt16BE(at = 0) { return this._view().getInt16(at, false); }
  readUInt32BE(at = 0) { return this._view().getUint32(at, false); }
  readInt32BE(at = 0) { return this._view().getInt32(at, false); }
  readFloatBE(at = 0) { return this._view().getFloat32(at, false); }
  readDoubleBE(at = 0) { return this._view().getFloat64(at, false); }
  readBigInt64BE(at = 0) { return this._view().getBigInt64(at, false); }
  readInt8(at = 0) { return this._view().getInt8(at); }
  readUInt8(at = 0) { return this._view().getUint8(at); }

  writeUInt8(value, at = 0) { this._view().setUint8(at, value); return at + 1; }
  writeUInt16BE(value, at = 0) { this._view().setUint16(at, value, false); return at + 2; }
  writeUInt32BE(value, at = 0) { this._view().setUint32(at, value, false); return at + 4; }
}

const Buffer = {
  from(input, encoding) {
    if (typeof input === 'string') {
      if (encoding && String(encoding).toLowerCase() !== 'utf8') {
        throw new Error(`this buffer cannot encode ${encoding}; it writes utf8 only`);
      }
      return new JsBuffer(new TextEncoder().encode(input));
    }
    /* ArrayBuffer.isView, not `instanceof Uint8Array`: a page can hand this a view made in
     * another realm (an iframe, a worker), and instanceof across realms is false */
    if (ArrayBuffer.isView(input)) return new JsBuffer(input);
    if (input instanceof ArrayBuffer) return new JsBuffer(new Uint8Array(input));
    if (Array.isArray(input)) return new JsBuffer(Uint8Array.from(input));
    throw new Error('this buffer cannot take ' + Object.prototype.toString.call(input));
  },
  alloc(size) { return new JsBuffer(size); },
  isBuffer(x) { return x instanceof JsBuffer; },
  byteLength(x) {
    if (typeof x === 'string') return new TextEncoder().encode(x).length;
    return x.byteLength;
  }
};

module.exports = { Buffer, JsBuffer };
