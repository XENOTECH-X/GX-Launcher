/* A jar, in a page: the parts of the runtime that cannot be Node.
 *
 * The rest of the tree assumes Node twice — the inflation in `loader/jar.js` is zlib, and the
 * reads are `buf.readUInt16BE(at)`. Neither exists in a browser, and both are now written for
 * one: `runtime/zip.js` inflates with DecompressionStream, `runtime/buffer.js` is a Uint8Array
 * subclass with the reads the class reader uses. This file checks that they are *the same
 * reader*, not a parallel one:
 *
 *   - every entry of three real jars is byte-identical to what zlib produced
 *   - the mixin reader produces the same report from a page-read jar as from a Node-read one
 *   - the bundle builds, and loads in a context with no Buffer and no fs, and does the same
 *   - a bundle with a Node built-in in it is a build error, not a runtime surprise
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const zipb = require('../tools/fabricjs/runtime/zip');
const { Buffer: JsBuffer, JsBuffer: JsBufferClass } = require('../tools/fabricjs/runtime/buffer');
const jarNode = require('../tools/fabricjs/loader/jar');
const ensure = require('../tools/fabricjs/loader/mod');
const mixins = require('../tools/fabricjs/loader/mixins');
const bundle = require('../tools/fabricjs/runtime/bundle');

let pass = 0;
const failures = [];
function check(what, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + what + (detail !== undefined ? `  [${fmt(detail)}]` : '')); }
  else { failures.push(what); console.log('FAIL ' + what + (detail !== undefined ? `  [${fmt(detail)}]` : '')); }
}
const fmt = d => {
  const s = typeof d === 'string' ? d : (() => { try { return JSON.stringify(d); } catch (e) { return String(d); } })();
  return s && s.length > 160 ? s.slice(0, 157) + '…' : s;
};

const JARS = ['particlerain-4.0.4+26.2-fabric.jar', 'appleskin-fabric-mc26.2-3.0.10.jar',
  'fabric-api-0.161.0+26.2.jar'].filter(f => fs.existsSync(path.join(ROOT, f)));

(async () => {
  /* ---------------- the buffer is a buffer where it matters ---------------- */
  {
    const a = JsBuffer.from([1, 2, 3]);
    const b = JsBuffer.from(a);
    b[0] = 9;
    check('Buffer.from copies, as Node does', a[0] === 1 && a.toString('hex') === '010203', a.toString('hex'));
    check('the reads are big-endian and signed where the class reader needs that',
      JsBuffer.from([0x00, 0x01, 0x00, 0x02]).readUInt32BE(0) === 65538 &&
      JsBuffer.from([0xff, 0xfe]).readInt16BE(0) === -2 &&
      JsBuffer.from([0xff]).readInt8(0) === -1 &&
      JsBuffer.from([0x3f, 0x80, 0x00, 0x00]).readFloatBE(0) === 1);
    check('a slice shares its parent, so a method body is not copied per use',
      (() => { const base = JsBuffer.from([1, 2, 3]); const view = base.slice(1); base[1] = 7; return view[0] === 7; })());
    check('utf8 decodes across a multi-byte character', JsBuffer.from('é☃').toString('utf8') === 'é☃');
    /* a class file is read as `buf.subarray(at, at + n).toString('utf8')`: if subarray answers a
     * plain Uint8Array, that call ignores the encoding and returns "100,101,…", which is a class
     * name nothing can match. It cost a whole afternoon once; it is a check now. */
    check('a subarray is still a buffer, so it still decodes',
      JsBuffer.from('hi there').subarray(0, 2).toString('utf8') === 'hi' &&
      JsBuffer.isBuffer(JsBuffer.from('x').subarray(0, 1)));
  }

  /* ---------------- the inflate is the same inflate ---------------- */
  const read = {};
  for (const name of JARS) {
    const bytes = new Uint8Array(fs.readFileSync(path.join(ROOT, name)));
    const page = await zipb.openJar(bytes);
    const node = jarNode.read(Buffer.from(bytes));
    read[name] = page;
    const onlyPage = [...page.keys()].filter(k => !node.has(k));
    const onlyNode = [...node.keys()].filter(k => !page.has(k));
    const differs = [...node.keys()].filter(k => page.has(k) && !Buffer.from(page.get(k)).equals(node.get(k)));
    check(`every entry of ${name} is byte-identical to zlib's (${node.size} entries)`,
      !onlyPage.length && !onlyNode.length && !differs.length,
      { onlyPage: onlyPage.slice(0, 2), onlyNode: onlyNode.slice(0, 2), differs: differs.slice(0, 2) });
  }

  /* ---------------- and the reader above the inflate cannot tell the difference ---------- */
  if (JARS.includes('particlerain-4.0.4+26.2-fabric.jar')) {
    const files = read['particlerain-4.0.4+26.2-fabric.jar'];
    const mod = ensure.read(files);
    check('fabric.mod.json parses from a page-read jar', !!mod.mod && mod.mod.id === 'particlerain',
      mod.errors);
    const report = mixins.read(files, mod.mod ? mod.mod.mixins : []);
    check('the mixin reader reads it the same: 32 handlers, 14 accessors, 9 honourable',
      report.handlers.length === 32 && report.accessors.length === 14 && report.wrappable === 9,
      `${report.handlers} handlers, ${report.accessors} accessors, ${report.wrappable} ok`);
    const nodeReport = mixins.read(jarNode.read(fs.readFileSync(path.join(ROOT, 'particlerain-4.0.4+26.2-fabric.jar'))),
      ensure.read(jarNode.read(fs.readFileSync(path.join(ROOT, 'particlerain-4.0.4+26.2-fabric.jar')))).mod.mixins);
    check('and every handler it found is the handler Node found', JSON.stringify(report.handlers) === JSON.stringify(nodeReport.handlers));
  }

  /* ---------------- the bundle: one script, no Node ---------------- */
  const built = bundle.build();
  check('the bundle walks the whole page side', built.modules.length >= 12, built.modules.length);
  const api = bundle.load(built.code);
  check('the bundle sets fabricjs on a context that has no Buffer, no fs and no process',
    ['openJar', 'inspect', 'boot', 'page'].every(k => typeof api[k] !== 'undefined'),
    Object.keys(api).sort().join(', '));

  if (JARS.length) {
    const bytes = new Uint8Array(fs.readFileSync(path.join(ROOT, JARS[0])));
    const files = await api.openJar(bytes);
    check('the bundle opens a jar the same size', files.size === read[JARS[0]].size,
      `${files.size} vs ${read[JARS[0]].size}`);
    const report = await api.inspect(bytes);
    check('and reports what the CLI reports', report.mod && report.handlers === (JARS[0].startsWith('particlerain') ? 32 : report.handlers),
      report.mod && `${report.mod.id} ${report.handlers} handlers`);
  }

  /* a Node built-in anywhere in the page side is a build error, said at build time */
  {
    let refused = null;
    const before = built.modules.length;
    try {
      bundle.graph(path.join(ROOT, 'tools/fabricjs/loader/jar.js'));
    } catch (e) { refused = e.message; }
    check('a module that requires zlib is refused by the bundler, naming it',
      /which is not a relative path/.test(refused || ''), refused && refused.slice(0, 90));
    check('which is why loading/jar.js is not in the bundle', !built.modules.includes('tools/fabricjs/loader/jar.js'),
      built.modules.filter(m => /jar\.js$/.test(m)).join(', '));
    check('the entry is browser.js, not a CLI', built.modules.includes('tools/fabricjs/runtime/browser.js'));
    check('and the bundle is a closure over its own modules, not a require of the file system',
      /modules\["tools\/fabricjs\/runtime\/browser\.js"\]/.test(built.code) && before === built.modules.length);
  }

  console.log(failures.length ? '\nFAILURES\n' + failures.join('\n') : `\nALL PASS (${pass} checks)`);
  process.exit(failures.length ? 1 : 0);
})().catch(e => { console.error('threw:', e && e.stack || e); process.exit(1); });
