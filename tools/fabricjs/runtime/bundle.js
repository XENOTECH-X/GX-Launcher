#!/usr/bin/env node
/* Turn the page-side runtime into one script a browser can load.
 *
 *   node tools/fabricjs/runtime/bundle.js                      # -> out/fabricjs.bundle.js
 *   node tools/fabricjs/runtime/bundle.js -o path/to/fabricjs.bundle.js
 *   node tools/fabricjs/runtime/bundle.js --check              # build in memory, load it, say ok
 *
 * The tree is CommonJS and has no dependencies, so this is not a bundler in the webpack sense:
 * it walks the `require()` calls from one entry file, writes each module as a function, and
 * resolves every specifier at build time. A specifier that does not resolve is a build error
 * here rather than a missing module at runtime in someone's browser.
 *
 * The result sets `global.fabricjs` (and `module.exports` when it is loaded in Node, so the
 * bundle can be tested without a browser — which is how it is tested).
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '../../..');
const ENTRY = path.join(__dirname, 'browser.js');
const key = file => path.relative(ROOT, file).replace(/\\/g, '/');

function resolveSpec(from, spec) {
  if (!spec.startsWith('.')) {
    throw new Error(`${key(from)} requires '${spec}', which is not a relative path: a page-side ` +
      'build cannot carry a Node built-in or a package');
  }
  const base = path.resolve(path.dirname(from), spec);
  const tries = [base, base + '.js', path.join(base, 'index.js')];
  for (const candidate of tries) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  throw new Error(`${key(from)} requires '${spec}', which does not resolve (tried ${tries.map(key).join(', ')})`);
}

/**
 * Where the comments are, so a `require()` written in a comment is not a dependency.
 * The tree is documented heavily and its examples name files, so this is not hypothetical:
 * the first version of this walker tried to bundle `'.../runtime/browser'` from a doc block.
 */
function comments(src) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '"' || ch === "'" || ch === '`') {
      const quote = ch;
      i++;
      while (i < src.length && src[i] !== quote) { if (src[i] === '\\') i++; i++; }
      i++;
      continue;
    }
    if (ch === '/' && src[i + 1] === '/') {
      const start = i;
      while (i < src.length && src[i] !== '\n') i++;
      out.push([start, i]);
      continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      const start = i;
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++;
      i += 2;
      out.push([start, i]);
      continue;
    }
    i++;
  }
  return out;
}

const inRanges = (ranges, at) => ranges.some(([from, to]) => at >= from && at < to);

/** every module reachable from the entry: [{ file, source, requires: {spec: key} }] */
function graph(entry) {
  const seen = new Map();
  const order = [];
  const visit = file => {
    if (seen.has(file)) return;
    const source = fs.readFileSync(file, 'utf8');
    const node = { file, source, requires: {} };
    seen.set(file, node);
    order.push(node);
    const range = comments(source);
    const re = /require\(\s*['"]([^'"]+)['"]\s*\)/g;
    let m;
    while ((m = re.exec(source))) {
      if (inRanges(range, m.index)) continue;
      const target = resolveSpec(file, m[1]);
      node.requires[m[1]] = key(target);
      visit(target);
    }
  };
  visit(entry);
  return order;
}

function build(entry = ENTRY) {
  const modules = graph(entry);
  const parts = [];
  parts.push('/* fabricjs page runtime — built by tools/fabricjs/runtime/bundle.js, do not edit */');
  parts.push('(function (root, factory) {');
  parts.push('  var api = factory();');
  parts.push('  if (typeof module === "object" && module.exports) module.exports = api;');
  parts.push('  if (root) root.fabricjs = api;');
  parts.push('})(typeof globalThis !== "undefined" ? globalThis : this, function () {');
  parts.push('  var modules = {};');
  for (const node of modules) {
    parts.push(`  modules[${JSON.stringify(key(node.file))}] = {`);
    parts.push(`    requires: ${JSON.stringify(node.requires)},`);
    parts.push('    fn: function (module, exports, require) {');
    parts.push(node.source);
    parts.push('    }');
    parts.push('  };');
  }
  parts.push('  var cache = {};');
  parts.push('  function load(id) {');
  parts.push('    if (cache[id]) return cache[id].exports;');
  parts.push('    var entry = modules[id];');
  parts.push('    if (!entry) throw new Error("fabricjs bundle: no module " + id);');
  parts.push('    var module = cache[id] = { exports: {} };');
  parts.push('    entry.fn(module, module.exports, function (spec) {');
  parts.push('      var target = entry.requires[spec];');
  parts.push('      if (!target) throw new Error("fabricjs bundle: " + id + " cannot require " + spec);');
  parts.push('      return load(target);');
  parts.push('    });');
  parts.push('    return module.exports;');
  parts.push('  }');
  parts.push(`  return load(${JSON.stringify(key(entry))});`);
  parts.push('});');
  parts.push('');
  return { code: parts.join('\n'), modules: modules.map(n => key(n.file)) };
}

/** Load the bundle in a bare context — no Buffer, no globals — and hand back what it exported. */
function load(code) {
  const context = vm.createContext({
    Blob, Response, DecompressionStream, TextDecoder, TextEncoder, console,
    setTimeout, clearTimeout
  });
  vm.runInContext(code, context, { filename: 'fabricjs.bundle.js' });
  const api = context.fabricjs;
  if (!api) throw new Error('the bundle did not set globalThis.fabricjs');
  return api;
}

function main(argv) {
  const args = argv.slice(2);
  const at = args.indexOf('-o');
  const out = at >= 0 ? path.resolve(args[at + 1]) : path.join(ROOT, 'out/fabricjs.bundle.js');
  const built = build();
  if (args.includes('--check')) {
    const api = load(built.code);
    const names = Object.keys(api).sort().join(', ');
    console.log(`bundle: ${built.modules.length} modules, ${built.code.length} bytes, exports ${names}`);
    return;
  }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, built.code);
  console.log(`bundle: ${built.modules.length} modules, ${built.code.length} bytes -> ${key(out)}`);
}

if (require.main === module) main(process.argv);

module.exports = { build, load, graph };
