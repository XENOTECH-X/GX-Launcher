/* The JDK members a mod's own Java uses, answered by the runtime.
 *
 * None of this is in the client in a form a mod can call. TeaVM compiles the JDK into the game as
 * it goes: a method exists in the output only if the *game* called it, under a name that is decided
 * per descriptor for the whole program. So `Math.ceil` is missing from a build that never called
 * `Math.ceil`, `String.format` from one that never formatted, and `Objects.requireNonNull` from
 * one that never needed it — while every Fabric mod is made of exactly those calls.
 *
 * These are pure functions, so the runtime can simply have them. Two rules keep that honest:
 *
 *   - an entry exists only where the semantics are fixed by the Java language: arithmetic,
 *     comparison, string handling. No entry guesses at a client's state;
 *   - longs are BigInt here, because that is how the emitter carries them, and every entry that
 *     takes or returns a long uses BigInt so a value never silently becomes a double.
 *
 * Keys are `<owner with dots>.<name><descriptor>`, the same spelling the binder looks up. A value
 * is `(self, ...args) => result` for an instance member and `(self, ...args) => result` for a
 * static one, called with the receiver first either way — the emitter passes `undefined` as the
 * receiver of a static, which is what `self` is then.
 */

const bigAbs = v => (BigInt(v) < 0n ? -BigInt(v) : BigInt(v));

/** a Java-ish String.format: enough of it that a mod's log line and a tooltip come out right */
function javaFormat(format, args) {
  const list = Array.isArray(args) ? args : [];
  let index = 0;
  return String(format).replace(/%(\d+\$)?([-#+ 0,(]*)(\d+)?(?:\.(\d+))?([a-zA-Z%])/g, (whole, at, flags, width, precision, conv) => {
    if (conv === '%') return '%';
    const pick = at ? list[Number(at.replace('$', '')) - 1] : list[index++];
    let text;
    switch (conv) {
      case 's': case 'S': text = pick == null ? 'null' : String(pick); break;
      case 'd': case 'D': text = String(pick == null ? 0 : Math.trunc(Number(pick))); break;
      case 'f': case 'F': text = Number(pick == null ? 0 : pick).toFixed(precision == null ? 6 : Number(precision)); break;
      case 'e': case 'E': text = Number(pick == null ? 0 : pick).toExponential(precision == null ? 6 : Number(precision)); break;
      case 'x': text = (Number(pick) >>> 0).toString(16); break;
      case 'X': text = (Number(pick) >>> 0).toString(16).toUpperCase(); break;
      case 'c': text = String.fromCharCode(Number(pick)); break;
      case 'b': case 'B': text = pick == null ? 'false' : String(Boolean(pick)); break;
      default: return whole;
    }
    if (conv === 'S' || conv === 'X' || conv === 'B' || conv === 'E') text = text.toUpperCase();
    if (precision != null && (conv === 's' || conv === 'S')) text = text.slice(0, Number(precision));
    if (flags && flags.includes('-')) {
      while (width && text.length < Number(width)) text += ' ';
      return text;
    }
    if (flags && flags.includes('0') && /^[dfe]$/i.test(conv)) {
      const sign = text.startsWith('-') ? '-' : '';
      const body = sign ? text.slice(1) : text;
      while (width && sign.length + body.length < Number(width)) return sign + '0'.repeat(Number(width) - body.length) + body;
    }
    while (width && text.length < Number(width)) text = ' ' + text;
    return text;
  });
}

/** what a Java `charAt` returns: a number, because the emitter carries a char as one */
const charCode = value => (typeof value === 'string' ? value.charCodeAt(0) : Number(value));

/** `Object[]` as the emitter hands it over: a JS array */
const asArray = value => (Array.isArray(value) ? value : Array.from(value || []));

const JAVA = {
  /* ---------------- Object ---------------- */
  'java.lang.Object.<init>()V': () => undefined,
  'java.lang.Object.equals(Ljava/lang/Object;)Z': (self, other) => self === other,
  'java.lang.Object.hashCode()I': self => (self && self.__hash) || 0,
  'java.lang.Object.toString()Ljava/lang/String;': self => (self == null ? 'null' : String(self)),
  'java.lang.Object.getClass()Ljava/lang/Class;': self => self && self.$class,

  /* ---------------- String ---------------- */
  'java.lang.String.length()I': self => String(self).length,
  'java.lang.String.isEmpty()Z': self => String(self).length === 0,
  'java.lang.String.isBlank()Z': self => String(self).trim().length === 0,
  'java.lang.String.charAt(I)C': (self, i) => String(self).charCodeAt(i),
  'java.lang.String.codePointAt(I)I': (self, i) => String(self).codePointAt(i),
  'java.lang.String.equals(Ljava/lang/Object;)Z': (self, other) => String(self) === String(other),
  'java.lang.String.equalsIgnoreCase(Ljava/lang/String;)Z': (self, other) => String(self).toLowerCase() === String(other).toLowerCase(),
  'java.lang.String.hashCode()I': self => {
    let h = 0;
    const t = String(self);
    for (let i = 0; i < t.length; i++) h = (31 * h + t.charCodeAt(i)) | 0;
    return h;
  },
  'java.lang.String.toString()Ljava/lang/String;': self => String(self),
  'java.lang.String.substring(I)Ljava/lang/String;': (self, from) => String(self).slice(from),
  'java.lang.String.substring(II)Ljava/lang/String;': (self, from, to) => String(self).slice(from, to),
  'java.lang.String.indexOf(Ljava/lang/String;)I': (self, part) => String(self).indexOf(String(part)),
  'java.lang.String.indexOf(I)I': (self, ch) => String(self).indexOf(String.fromCharCode(ch)),
  'java.lang.String.indexOf(Ljava/lang/String;I)I': (self, part, from) => String(self).indexOf(String(part), from),
  'java.lang.String.indexOf(II)I': (self, ch, from) => String(self).indexOf(String.fromCharCode(ch), from),
  'java.lang.String.lastIndexOf(Ljava/lang/String;)I': (self, part) => String(self).lastIndexOf(String(part)),
  'java.lang.String.lastIndexOf(I)I': (self, ch) => String(self).lastIndexOf(String.fromCharCode(ch)),
  'java.lang.String.startsWith(Ljava/lang/String;)Z': (self, part) => String(self).startsWith(String(part)),
  'java.lang.String.startsWith(Ljava/lang/String;I)Z': (self, part, at) => String(self).startsWith(String(part), at),
  'java.lang.String.endsWith(Ljava/lang/String;)Z': (self, part) => String(self).endsWith(String(part)),
  'java.lang.String.contains(Ljava/lang/CharSequence;)Z': (self, part) => String(self).includes(String(part)),
  'java.lang.String.toLowerCase()Ljava/lang/String;': self => String(self).toLowerCase(),
  'java.lang.String.toUpperCase()Ljava/lang/String;': self => String(self).toUpperCase(),
  'java.lang.String.toUpperCase(Ljava/util/Locale;)Ljava/lang/String;': self => String(self).toUpperCase(),
  'java.lang.String.toLowerCase(Ljava/util/Locale;)Ljava/lang/String;': self => String(self).toLowerCase(),
  'java.lang.String.trim()Ljava/lang/String;': self => String(self).trim(),
  'java.lang.String.strip()Ljava/lang/String;': self => String(self).trim(),
  'java.lang.String.stripLeading()Ljava/lang/String;': self => String(self).replace(/^\s+/, ''),
  'java.lang.String.stripTrailing()Ljava/lang/String;': self => String(self).replace(/\s+$/, ''),
  'java.lang.String.replace(CC)Ljava/lang/String;': (self, from, to) =>
    String(self).split(String.fromCharCode(from)).join(String.fromCharCode(to)),
  'java.lang.String.replace(Ljava/lang/CharSequence;Ljava/lang/CharSequence;)Ljava/lang/String;': (self, from, to) =>
    String(self).split(String(from)).join(String(to)),
  'java.lang.String.replaceAll(Ljava/lang/String;Ljava/lang/String;)Ljava/lang/String;': (self, pattern, to) => {
    try { return String(self).replace(new RegExp(String(pattern), 'g'), String(to)); } catch { return String(self); }
  },
  'java.lang.String.split(Ljava/lang/String;)[Ljava/lang/String;': (self, pattern) => {
    try { return String(self).split(new RegExp(String(pattern))); } catch { return [String(self)]; }
  },
  'java.lang.String.concat(Ljava/lang/String;)Ljava/lang/String;': (self, other) => String(self) + String(other),
  'java.lang.String.repeat(I)Ljava/lang/String;': (self, n) => String(self).repeat(Math.max(0, n | 0)),
  'java.lang.String.compareTo(Ljava/lang/String;)I': (self, other) => {
    const a = String(self);
    const b = String(other);
    return a < b ? -1 : a > b ? 1 : 0;
  },
  'java.lang.String.compareToIgnoreCase(Ljava/lang/String;)I': (self, other) => {
    const a = String(self).toLowerCase();
    const b = String(other).toLowerCase();
    return a < b ? -1 : a > b ? 1 : 0;
  },
  'java.lang.String.intern()Ljava/lang/String;': self => String(self),
  'java.lang.String.toCharArray()[C': self => String(self).split('').map(c => c.charCodeAt(0)),

  /* statics on String */
  'java.lang.String.valueOf(I)Ljava/lang/String;': (self, n) => String(n),
  'java.lang.String.valueOf(J)Ljava/lang/String;': (self, n) => String(n),
  'java.lang.String.valueOf(F)Ljava/lang/String;': (self, n) => String(n),
  'java.lang.String.valueOf(D)Ljava/lang/String;': (self, n) => String(n),
  'java.lang.String.valueOf(Z)Ljava/lang/String;': (self, n) => String(n),
  'java.lang.String.valueOf(C)Ljava/lang/String;': (self, n) => String.fromCharCode(n),
  'java.lang.String.valueOf(Ljava/lang/Object;)Ljava/lang/String;': (self, o) => (o == null ? 'null' : String(o)),
  'java.lang.String.valueof(Ljava/lang/Object;)Ljava/lang/String;': (self, o) => (o == null ? 'null' : String(o)),
  'java.lang.String.format(Ljava/lang/String;[Ljava/lang/Object;)Ljava/lang/String;': (self, format, args) => javaFormat(format, asArray(args)),
  'java.lang.String.format(Ljava/util/Locale;Ljava/lang/String;[Ljava/lang/Object;)Ljava/lang/String;': (self, locale, format, args) => javaFormat(format, asArray(args)),
  'java.lang.String.join(Ljava/lang/CharSequence;[Ljava/lang/CharSequence;)Ljava/lang/String;': (self, glue, parts) =>
    asArray(parts).join(String(glue)),
  'java.lang.String.join(Ljava/lang/CharSequence;Ljava/lang/Iterable;)Ljava/lang/String;': (self, glue, parts) =>
    asArray(parts).join(String(glue)),

  /* ---------------- CharSequence ---------------- */
  'java.lang.CharSequence.length()I': self => String(self).length,
  'java.lang.CharSequence.charAt(I)C': (self, i) => String(self).charCodeAt(i),
  'java.lang.CharSequence.toString()Ljava/lang/String;': self => String(self),

  /* ---------------- boxes ---------------- */
  'java.lang.Integer.valueOf(I)Ljava/lang/Integer;': (self, n) => n | 0,
  'java.lang.Integer.valueOf(Ljava/lang/String;)Ljava/lang/Integer;': (self, s) => Number.parseInt(String(s), 10) | 0,
  'java.lang.Integer.intValue()I': self => self | 0,
  'java.lang.Integer.toString()Ljava/lang/String;': self => String(self | 0),
  'java.lang.Integer.toString(I)Ljava/lang/String;': (self, n) => String(n | 0),
  'java.lang.Integer.parseInt(Ljava/lang/String;)I': (self, s) => {
    const n = Number.parseInt(String(s).trim(), 10);
    if (Number.isNaN(n)) throw new Error(`fabricjs: Integer.parseInt("${s}") is not a number`);
    return n | 0;
  },
  'java.lang.Integer.parseInt(Ljava/lang/String;I)I': (self, s, radix) => {
    const n = Number.parseInt(String(s).trim(), radix | 0);
    if (Number.isNaN(n)) throw new Error(`fabricjs: Integer.parseInt("${s}", ${radix}) is not a number`);
    return n | 0;
  },
  'java.lang.Integer.compare(II)I': (self, a, b) => (a < b ? -1 : a > b ? 1 : 0),
  'java.lang.Integer.compareTo(Ljava/lang/Integer;)I': (self, other) => (self < other ? -1 : self > other ? 1 : 0),
  'java.lang.Integer.hashCode(I)I': (self, n) => n | 0,
  'java.lang.Integer.toHexString(I)Ljava/lang/String;': (self, n) => (n >>> 0).toString(16),
  'java.lang.Integer.bitCount(I)I': (self, n) => {
    let x = n >>> 0;
    let count = 0;
    while (x) { x &= x - 1; count++; }
    return count;
  },

  'java.lang.Long.valueOf(J)Ljava/lang/Long;': (self, v) => BigInt(v),
  'java.lang.Long.longValue()J': self => BigInt(self),
  'java.lang.Long.toString()Ljava/lang/String;': self => String(BigInt(self)),
  'java.lang.Long.toString(J)Ljava/lang/String;': (self, v) => String(BigInt(v)),
  'java.lang.Long.hashCode()I': self => Number(BigInt.asIntN(32, BigInt(self) ^ (BigInt(self) >> 32n))),
  'java.lang.Long.compare(JJ)I': (self, a, b) => (BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0),
  'java.lang.Long.parseLong(Ljava/lang/String;)J': (self, s) => BigInt(String(s).trim()),

  'java.lang.Double.valueOf(D)Ljava/lang/Double;': (self, d) => d,
  'java.lang.Double.valueOf(Ljava/lang/String;)Ljava/lang/Double;': (self, s) => Number(String(s).trim()),
  'java.lang.Double.intValue()I': self => self | 0,
  'java.lang.Double.doubleValue()D': self => Number(self),
  'java.lang.Double.floatValue()F': self => Number(self),
  'java.lang.Double.toString()Ljava/lang/String;': self => String(self),
  'java.lang.Double.toString(D)Ljava/lang/String;': (self, d) => String(d),
  'java.lang.Double.parseDouble(Ljava/lang/String;)D': (self, s) => {
    const n = Number(String(s).trim());
    if (Number.isNaN(n)) throw new Error(`fabricjs: Double.parseDouble("${s}") is not a number`);
    return n;
  },
  'java.lang.Double.isNaN(D)Z': (self, d) => Number.isNaN(Number(d)),
  'java.lang.Double.isInfinite(D)Z': (self, d) => !Number.isFinite(Number(d)),
  'java.lang.Double.compare(DD)I': (self, a, b) => (a < b ? -1 : a > b ? 1 : 0),
  'java.lang.Double.hashCode(D)I': (self, d) => {
    const view = new DataView(new ArrayBuffer(8));
    view.setFloat64(0, Number(d));
    return (view.getInt32(0) ^ view.getInt32(4)) | 0;
  },

  'java.lang.Float.valueOf(F)Ljava/lang/Float;': (self, f) => f,
  'java.lang.Float.valueOf(Ljava/lang/String;)Ljava/lang/Float;': (self, s) => Number(String(s).trim()),
  'java.lang.Float.floatValue()F': self => Number(self),
  'java.lang.Float.intValue()I': self => Number(self) | 0,
  'java.lang.Float.doubleValue()D': self => Number(self),
  'java.lang.Float.parseFloat(Ljava/lang/String;)F': (self, s) => {
    const n = Number(String(s).trim());
    if (Number.isNaN(n)) throw new Error(`fabricjs: Float.parseFloat("${s}") is not a number`);
    return n;
  },
  'java.lang.Float.isNaN(F)Z': (self, f) => Number.isNaN(Number(f)),
  'java.lang.Float.toString(F)Ljava/lang/String;': (self, f) => String(f),
  'java.lang.Float.toString()Ljava/lang/String;': self => String(self),
  'java.lang.Float.compare(FF)I': (self, a, b) => (a < b ? -1 : a > b ? 1 : 0),
  'java.lang.Float.hashCode(F)I': (self, f) => {
    const view = new DataView(new ArrayBuffer(4));
    view.setFloat32(0, Number(f));
    return view.getInt32(0) | 0;
  },

  'java.lang.Boolean.valueOf(Z)Ljava/lang/Boolean;': (self, b) => Boolean(b),
  'java.lang.Boolean.booleanValue()Z': self => Boolean(self),
  'java.lang.Boolean.parseBoolean(Ljava/lang/String;)Z': (self, s) => String(s).toLowerCase() === 'true',
  'java.lang.Boolean.toString(Z)Ljava/lang/String;': (self, b) => String(Boolean(b)),

  'java.lang.Character.isDigit(C)Z': (self, c) => /[0-9]/.test(String.fromCharCode(c)),
  'java.lang.Character.isLetter(C)Z': (self, c) => /[A-Za-z]/.test(String.fromCharCode(c)),
  'java.lang.Character.isLetterOrDigit(C)Z': (self, c) => /[A-Za-z0-9]/.test(String.fromCharCode(c)),
  'java.lang.Character.isWhitespace(C)Z': (self, c) => /\s/.test(String.fromCharCode(c)),
  'java.lang.Character.isUpperCase(C)Z': (self, c) => /[A-Z]/.test(String.fromCharCode(c)),
  'java.lang.Character.toLowerCase(C)C': (self, c) => charCode(String.fromCharCode(c).toLowerCase()),
  'java.lang.Character.toUpperCase(C)C': (self, c) => charCode(String.fromCharCode(c).toUpperCase()),
  'java.lang.Character.valueOf(C)Ljava/lang/Character;': (self, c) => c,
  'java.lang.Character.charValue()C': self => self,

  'java.lang.Character.isDigit(I)Z': (self, c) => /[0-9]/.test(String.fromCharCode(c)),
  'java.lang.Character.isLetter(I)Z': (self, c) => /[A-Za-z]/.test(String.fromCharCode(c)),
  'java.lang.Character.isLetterOrDigit(I)Z': (self, c) => /[A-Za-z0-9]/.test(String.fromCharCode(c)),
  'java.lang.Character.isWhitespace(I)Z': (self, c) => /\s/.test(String.fromCharCode(c)),
  'java.lang.Character.isUpperCase(I)Z': (self, c) => /[A-Z]/.test(String.fromCharCode(c)),
  'java.lang.Character.toLowerCase(I)I': (self, c) => charCode(String.fromCharCode(c).toLowerCase()),
  'java.lang.Character.toUpperCase(I)I': (self, c) => charCode(String.fromCharCode(c).toUpperCase()),

  'java.lang.Short.valueOf(S)Ljava/lang/Short;': (self, v) => v,
  'java.lang.Short.shortValue()S': self => self,
  'java.lang.Byte.valueOf(B)Ljava/lang/Byte;': (self, v) => v,
  'java.lang.Byte.byteValue()B': self => self,
  'java.lang.Float.isFinite(F)Z': (self, f) => Number.isFinite(Number(f)),
  'java.lang.Double.isFinite(D)Z': (self, f) => Number.isFinite(Number(f)),
  'java.lang.Long.parseUnsignedLong(Ljava/lang/String;I)J': (self, s, radix) => {
    let value = 0n;
    const base = BigInt(radix | 0);
    for (const ch of String(s).trim()) value = value * base + BigInt(Number.parseInt(ch, radix));
    return value;
  },
  'java.nio.charset.Charset.forName(Ljava/lang/String;)Ljava/nio/charset/Charset;': (self, name) =>
    ({ $charset: String(name).toUpperCase() }),
  'java.nio.charset.Charset.defaultCharset()Ljava/nio/charset/Charset;': () => ({ $charset: 'UTF-8' }),
  'java.nio.charset.Charset.name()Ljava/lang/String;': self => (self && self.$charset) || 'UTF-8',

  /* ---------------- reflection's Modifier: a mask of the class file's flags ---------------- */
  'java.lang.reflect.Modifier.isPublic(I)Z': (self, m) => (m & 0x0001) !== 0,
  'java.lang.reflect.Modifier.isPrivate(I)Z': (self, m) => (m & 0x0002) !== 0,
  'java.lang.reflect.Modifier.isProtected(I)Z': (self, m) => (m & 0x0004) !== 0,
  'java.lang.reflect.Modifier.isStatic(I)Z': (self, m) => (m & 0x0008) !== 0,
  'java.lang.reflect.Modifier.isFinal(I)Z': (self, m) => (m & 0x0010) !== 0,
  'java.lang.reflect.Modifier.isSynchronized(I)Z': (self, m) => (m & 0x0020) !== 0,
  'java.lang.reflect.Modifier.isVolatile(I)Z': (self, m) => (m & 0x0040) !== 0,
  'java.lang.reflect.Modifier.isTransient(I)Z': (self, m) => (m & 0x0080) !== 0,
  'java.lang.reflect.Modifier.isNative(I)Z': (self, m) => (m & 0x0100) !== 0,
  'java.lang.reflect.Modifier.isInterface(I)Z': (self, m) => (m & 0x0200) !== 0,
  'java.lang.reflect.Modifier.isAbstract(I)Z': (self, m) => (m & 0x0400) !== 0,

  /* ---------------- Math ---------------- */
  'java.lang.Math.abs(I)I': (self, a) => Math.abs(a | 0),
  'java.lang.Math.abs(J)J': (self, a) => bigAbs(a),
  'java.lang.Math.abs(F)F': (self, a) => Math.abs(a),
  'java.lang.Math.abs(D)D': (self, a) => Math.abs(a),
  'java.lang.Math.max(II)I': (self, a, b) => Math.max(a | 0, b | 0),
  'java.lang.Math.max(JJ)J': (self, a, b) => (BigInt(a) > BigInt(b) ? BigInt(a) : BigInt(b)),
  'java.lang.Math.max(FF)F': (self, a, b) => Math.max(a, b),
  'java.lang.Math.max(DD)D': (self, a, b) => Math.max(a, b),
  'java.lang.Math.min(II)I': (self, a, b) => Math.min(a | 0, b | 0),
  'java.lang.Math.min(JJ)J': (self, a, b) => (BigInt(a) < BigInt(b) ? BigInt(a) : BigInt(b)),
  'java.lang.Math.min(FF)F': (self, a, b) => Math.min(a, b),
  'java.lang.Math.min(DD)D': (self, a, b) => Math.min(a, b),
  'java.lang.Math.ceil(D)D': (self, a) => Math.ceil(a),
  'java.lang.Math.floor(D)D': (self, a) => Math.floor(a),
  'java.lang.Math.round(F)I': (self, a) => Math.round(a),
  'java.lang.Math.round(D)J': (self, a) => BigInt(Math.round(a)),
  'java.lang.Math.sqrt(D)D': (self, a) => Math.sqrt(a),
  'java.lang.Math.cbrt(D)D': (self, a) => Math.cbrt(a),
  'java.lang.Math.pow(DD)D': (self, a, b) => Math.pow(a, b),
  'java.lang.Math.exp(D)D': (self, a) => Math.exp(a),
  'java.lang.Math.log(D)D': (self, a) => Math.log(a),
  'java.lang.Math.log10(D)D': (self, a) => Math.log10(a),
  'java.lang.Math.sin(D)D': (self, a) => Math.sin(a),
  'java.lang.Math.cos(D)D': (self, a) => Math.cos(a),
  'java.lang.Math.tan(D)D': (self, a) => Math.tan(a),
  'java.lang.Math.asin(D)D': (self, a) => Math.asin(a),
  'java.lang.Math.acos(D)D': (self, a) => Math.acos(a),
  'java.lang.Math.atan(D)D': (self, a) => Math.atan(a),
  'java.lang.Math.atan2(DD)D': (self, a, b) => Math.atan2(a, b),
  'java.lang.Math.toRadians(D)D': (self, a) => (a * Math.PI) / 180,
  'java.lang.Math.toDegrees(D)D': (self, a) => (a * 180) / Math.PI,
  'java.lang.Math.signum(D)D': (self, a) => Math.sign(a),
  'java.lang.Math.signum(F)F': (self, a) => Math.sign(a),
  'java.lang.Math.random()D': () => Math.random(),
  'java.lang.Math.floorDiv(II)I': (self, a, b) => Math.floor(a / b),
  'java.lang.Math.floorMod(II)I': (self, a, b) => ((a % b) + b) % b,
  'java.lang.Math.hypot(DD)D': (self, a, b) => Math.hypot(a, b),
  'java.lang.Math.nextUp(F)F': (self, a) => {
    const view = new DataView(new ArrayBuffer(4));
    view.setFloat32(0, a);
    view.setInt32(0, view.getInt32(0) + 1);
    return view.getFloat32(0);
  },
  'java.lang.Math.copySign(DD)D': (self, magnitude, sign) => (sign < 0 ? -Math.abs(magnitude) : Math.abs(magnitude)),

  /* ---------------- Objects ---------------- */
  'java.util.Objects.requireNonNull(Ljava/lang/Object;)Ljava/lang/Object;': (self, value) => {
    if (value == null) throw new Error('fabricjs: a mod required a value that is null');
    return value;
  },
  'java.util.Objects.requireNonNull(Ljava/lang/Object;Ljava/lang/String;)Ljava/lang/Object;': (self, value, message) => {
    if (value == null) throw new Error(`fabricjs: ${message}`);
    return value;
  },
  'java.util.Objects.requireNonNullElse(Ljava/lang/Object;Ljava/lang/Object;)Ljava/lang/Object;': (self, value, other) =>
    (value == null ? other : value),
  'java.util.Objects.isNull(Ljava/lang/Object;)Z': (self, value) => value == null,
  'java.util.Objects.nonNull(Ljava/lang/Object;)Z': (self, value) => value != null,
  'java.util.Objects.equals(Ljava/lang/Object;Ljava/lang/Object;)Z': (self, a, b) => a === b || (a != null && b != null && String(a) === String(b)),
  'java.util.Objects.hashCode(Ljava/lang/Object;)I': (self, value) => (value == null ? 0 : (value.__hash || 0)),
  'java.util.Objects.toString(Ljava/lang/Object;)Ljava/lang/String;': (self, value) => (value == null ? 'null' : String(value)),
  'java.util.Objects.toString(Ljava/lang/Object;Ljava/lang/String;)Ljava/lang/String;': (self, value, empty) =>
    (value == null ? String(empty) : String(value)),
  'java.util.Objects.hash([Ljava/lang/Object;)I': (self, values) => {
    let h = 1;
    for (const value of asArray(values)) {
      const one = value == null ? 0 : (typeof value === 'string' ? JAVA['java.lang.String.hashCode()I'](value) : (value.__hash || 0));
      h = (31 * h + one) | 0;
    }
    return h;
  },

  /* ---------------- System ---------------- */
  'java.lang.System.currentTimeMillis()J': () => BigInt(Date.now()),
  'java.lang.System.nanoTime()J': () => BigInt(Math.round(performance.now() * 1e6)),
  'java.lang.System.identityHashCode(Ljava/lang/Object;)I': (self, value) => (value && value.__hash) || 0,
  'java.lang.System.lineSeparator()Ljava/lang/String;': () => '\n',
  'java.lang.System.getProperty(Ljava/lang/String;)Ljava/lang/String;': (self, key) => ({
    'java.version': '21', 'os.name': 'Eaglercraft', 'line.separator': '\n', 'file.separator': '/'
  })[String(key)] ?? null,
  'java.lang.System.getenv(Ljava/lang/String;)Ljava/lang/String;': () => null,
  'java.lang.System.arraycopy(Ljava/lang/Object;ILjava/lang/Object;II)V': (self, from, fromAt, to, toAt, length) => {
    const source = from;
    const target = to;
    if (!source || !target) throw new Error('fabricjs: System.arraycopy with a null array');
    const slice = Array.prototype.slice.call(source, fromAt, fromAt + length);
    for (let i = 0; i < slice.length; i++) target[toAt + i] = slice[i];
  },
  'java.lang.System.exit(I)V': () => undefined,
  'java.lang.System.gc()V': () => undefined,

  /* ---------------- the containers below, as members ---------------- */
  /* a constructor of an object the runtime made has nothing to do: `$c.alloc` already built it */
  'java.util.Vector.<init>()V': () => undefined,
  'java.util.Vector.<init>(I)V': () => undefined,
  'java.util.Vector.<init>(IC)V': () => undefined,
  'java.util.Stack.<init>()V': () => undefined,
  'java.util.ArrayList.<init>()V': () => undefined,
  'java.util.ArrayList.<init>(I)V': () => undefined,
  /* `setSize` has no name in the table (nothing compiled resizes a Vector), so it is written here:
   * truncate, or grow with nulls — what `Vector.setSize` means */
  'java.util.Vector.setSize(I)V': (self, size) => {
    const values = self && self.$values;
    if (!values) return;
    const want = size | 0;
    if (want < 0) throw new Error('fabricjs: Vector.setSize with a negative size');
    values.length = want;
  },
  'java.util.Vector.capacity()I': self => (self && self.$values ? self.$values.length : 0),
  'java.util.Vector.trimToSize()V': () => undefined,
  'java.util.Vector.ensureCapacity(I)V': () => undefined
};

/**
 * A List the runtime made, carrying the client's own names for the interface methods.
 *
 * A mod calls `size()`, `get(i)`, `iterator()` through sites bound to whatever names the build gave
 * those descriptors, so an object the runtime hands back has to answer *those* names — a plain JS
 * array would bind and then fail at the first call. That is the whole trick: the names are in the
 * table, the values are ours.
 */
function runtimeList(names, values = []) {
  const table = names.instanceMethods || {};
  const put = (object, descriptor, fn) => {
    const jsName = table[descriptor];
    if (jsName) object[jsName] = fn;
  };
  const list = { $runtimeList: true, $values: values };
  put(list, 'size()I', () => values.length);
  put(list, 'isEmpty()Z', () => values.length === 0);
  put(list, 'get(I)Ljava/lang/Object;', i => values[i | 0]);
  put(list, 'contains(Ljava/lang/Object;)Z', v => values.includes(v));
  put(list, 'indexOf(Ljava/lang/Object;)I', v => values.indexOf(v));
  put(list, 'lastIndexOf(Ljava/lang/Object;)I', v => values.length - 1 - values.slice().reverse().indexOf(v));
  put(list, 'toArray()[Ljava/lang/Object;', () => values.slice());
  put(list, 'iterator()Ljava/util/Iterator;', () => runtimeIterator(names, values));
  put(list, 'stream()Ljava/util/stream/Stream;', undefined);
  put(list, 'forEach(Ljava/util/function/Consumer;)V', consumer => {
    const accept = table['accept(Ljava/lang/Object;)V'];
    if (!accept) throw new Error('fabricjs: a List the runtime made cannot call forEach — the client has no name for Consumer.accept');
    values.forEach(value => consumer[accept](value));
  });
  return list;
}

/** the Iterator half of the same object */
function runtimeIterator(names, values) {
  const table = names.instanceMethods || {};
  let at = 0;
  const iterator = { $runtimeIterator: true };
  const put = (descriptor, fn) => {
    const jsName = table[descriptor];
    if (jsName) iterator[jsName] = fn;
  };
  put('hasNext()Z', () => at < values.length);
  put('next()Ljava/lang/Object;', () => {
    if (at >= values.length) throw new Error('fabricjs: NoSuchElementException — next() past the end of a list the runtime made');
    return values[at++];
  });
  put('remove()V', () => { throw new Error('fabricjs: a list the runtime made does not support remove()'); });
  return iterator;
}

/**
 * A growable array, for the JDK containers a mod allocates and the client never did.
 *
 * `new Vector<>()` is a *class* the compiled game has no name for, so `$c.alloc` cannot make one —
 * and AppleSkin's second field is two of them (`OffsetsCache.foodBarOffsets`, `healthBarOffsets`),
 * which is why its HUD initialiser threw after the config directory was fixed. The answer is the
 * same as `runtimeList`'s: the values are ours, the names the client gave `size()`, `get()` and
 * the rest are the ones the call sites ask for.
 *
 * `setSize` is the one member with no name in the table (nothing in a compiled game resizes a
 * Vector), so it comes back through the table below as a JDK entry.
 */
function runtimeVector(names, values = []) {
  const table = names.instanceMethods || {};
  const vector = { $runtimeVector: true, $values: values };
  const put = (descriptor, fn) => {
    const jsName = table[descriptor];
    if (jsName) vector[jsName] = fn;
  };
  put('size()I', () => values.length);
  put('isEmpty()Z', () => values.length === 0);
  put('get(I)Ljava/lang/Object;', i => values[i | 0]);
  put('elementAt(I)Ljava/lang/Object;', i => values[i | 0]);
  put('firstElement()Ljava/lang/Object;', () => values[0]);
  put('lastElement()Ljava/lang/Object;', () => values[values.length - 1]);
  put('add(Ljava/lang/Object;)Z', v => { values.push(v); return true; });
  put('addElement(Ljava/lang/Object;)V', v => { values.push(v); });
  put('set(ILjava/lang/Object;)Ljava/lang/Object;', (i, v) => {
    const was = values[i | 0];
    values[i | 0] = v;
    return was;
  });
  put('setElementAt(Ljava/lang/Object;I)V', (v, i) => { values[i | 0] = v; });
  put('remove(Ljava/lang/Object;)Z', v => {
    const at = values.indexOf(v);
    if (at < 0) return false;
    values.splice(at, 1);
    return true;
  });
  put('remove(I)Ljava/lang/Object;', i => values.splice(i | 0, 1)[0]);
  put('clear()V', () => { values.length = 0; });
  put('removeAllElements()V', () => { values.length = 0; });
  put('contains(Ljava/lang/Object;)Z', v => values.includes(v));
  put('indexOf(Ljava/lang/Object;)I', v => values.indexOf(v));
  put('toArray()[Ljava/lang/Object;', () => values.slice());
  put('iterator()Ljava/util/Iterator;', () => runtimeIterator(names, values));
  put('equals(Ljava/lang/Object;)Z', other => {
    const theirs = other && (other.$values || other);
    return Array.isArray(theirs) && theirs.length === values.length && theirs.every((v, i) => v === values[i]);
  });
  put('hashCode()I', () => values.reduce((h, v) => (31 * h + (v == null ? 0 : String(v).length)) | 0, 1));
  put('toString()Ljava/lang/String;', () => `[${values.map(v => (v == null ? 'null' : String(v))).join(', ')}]`);
  return vector;
}

/**
 * The JDK classes `$c.alloc` can make without the client. A key here is a class name the game
 * never compiled; anything not listed still asks the name table, and still refuses by name if the
 * client cannot make one.
 */
const NEW = {
  'java.util.Vector': names => runtimeVector(names, []),
  'java.util.Stack': names => runtimeVector(names, []),
  'java.util.ArrayList': names => runtimeVector(names, [])
};

/** `List.of(...)` and `Set.of(...)`: an immutable collection, as a List the runtime makes */
const COLLECTIONS = {};
for (const [owner, iface] of [['java/util/List', 'Ljava/util/List;'], ['java/util/Set', 'Ljava/util/Set;']]) {
  const types = ['', 'Ljava/lang/Object;', 'Ljava/lang/Object;Ljava/lang/Object;',
    'Ljava/lang/Object;Ljava/lang/Object;Ljava/lang/Object;',
    'Ljava/lang/Object;Ljava/lang/Object;Ljava/lang/Object;Ljava/lang/Object;'];
  types.forEach((params, count) => {
    COLLECTIONS[`${owner.replace(/\//g, '.')}.of(${params})${iface}`] =
      (self, args, context) => runtimeList(context.names || {}, args.slice(0, count));
  });
  /* the nine-object overload a mod's enum table uses */
  COLLECTIONS[`${owner.replace(/\//g, '.')}.of(${'Ljava/lang/Object;'.repeat(9)})${iface}`] =
    (self, args, context) => runtimeList(context.names || {}, args.slice(0, 9));
  COLLECTIONS[`${owner.replace(/\//g, '.')}.copyOf(Ljava/util/Collection;)${iface}`] =
    (self, args, context) => runtimeList(context.names || {}, asArray(args[0]));
}

/** entries that need the name table to build their answer: `(self, args, { names })` */
const ARRAYS = {
  'java.util.Arrays.asList([Ljava/lang/Object;)Ljava/util/List;': (self, args, context) =>
    runtimeList(context.names || {}, asArray(args[0])),
  'java.util.Arrays.toString([Ljava/lang/Object;)Ljava/lang/String;': (self, args) =>
    `[${asArray(args[0]).map(v => (v == null ? 'null' : String(v))).join(', ')}]`,
  'java.util.Arrays.equals([Ljava/lang/Object;[Ljava/lang/Object;)Z': (self, args) => {
    const one = asArray(args[0]);
    const two = asArray(args[1]);
    return one.length === two.length && one.every((v, i) => v === two[i]);
  }
};

/** the entries as a function `(self, args)` takes, which is how the binder calls a site */
const callOf = entry => entry;

module.exports = { JAVA, ARRAYS, COLLECTIONS, NEW, runtimeList, runtimeVector, runtimeIterator, javaFormat, callOf, charCode, asArray };
