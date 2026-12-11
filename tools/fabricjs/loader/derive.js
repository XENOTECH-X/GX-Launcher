#!/usr/bin/env node
/* What a game class's missing members *do*, read from the game's own source.
 *
 * The name table is what the client's compiler happened to name, and a compiler names only what
 * it calls: a one-line getter is inlined away, a record accessor never becomes a method, an
 * unused overload is dropped. So a jar that calls `Hud.getGuiTicks()` gets nothing, even though
 * the client has the field that getter returns and the game's source says so in one line.
 *
 * This reads the source and writes down the bodies that are decidable without running anything:
 *
 *   return this.x;                     a field read
 *   return x;                          a field read, unqualified
 *   this.x = x;                        a field write
 *   return this.m(a, b, -1);           a call to a sibling overload
 *
 * plus every record component, whose accessor is the field read by definition. Nothing else is
 * claimed: a body with a local, a branch, or a loop is left out, because inventing a body for it
 * would be guessing, and a guess that returns the wrong number is worse than a named miss.
 *
 *   node tools/fabricjs/loader/derive.js --source /path/to/game/source \
 *        --out tools/fabricjs/runtime/derived-data.js
 *
 * The output is a JavaScript module rather than JSON so the page-side bundler can carry it: the
 * bundle walks `require()` and does not read JSON. Keys are `owner#name/arity`, owners in the
 * table's slash form, so a lookup is the same spelling the loader already uses.
 */

const fs = require('fs');
const path = require('path');

/** strip comments, keeping string literals — a `//` inside a string is not a comment */
function stripComments(src) {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '"' || ch === "'") {
      const quote = ch;
      out += ch;
      i++;
      while (i < src.length && src[i] !== quote) {
        if (src[i] === '\\') { out += src[i]; i++; }
        if (i < src.length) { out += src[i]; i++; }
      }
      if (i < src.length) { out += src[i]; i++; }
      continue;
    }
    if (ch === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (ch === '/' && src[i + 1] === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

/** the index of the brace that closes the one at `open`, or -1 */
function matchBrace(src, open) {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const ch = src[i];
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      while (i < src.length && src[i] !== quote) { if (src[i] === '\\') i++; i++; }
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth === 0) return i; }
  }
  return -1;
}

/** split on commas that are not inside brackets or generics */
function splitTop(text) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if ('(<['.includes(ch)) depth++;
    else if (')>]'.includes(ch)) depth--;
    else if (ch === ',' && depth === 0) { parts.push(text.slice(start, i)); start = i + 1; }
  }
  const last = text.slice(start);
  if (last.trim()) parts.push(last);
  return parts
    .map(s => s.trim())
    .filter(Boolean);
}

/** a parameter or component's name: the last identifier, minus array markers and `final` */
function declName(text) {
  const clean = text.replace(/@\w+(\([^)]*\))?/g, ' ').replace(/\bfinal\b/g, ' ').replace(/\[\s*\]/g, ' ');
  const ids = clean.match(/[A-Za-z_$][\w$]*/g);
  return ids ? ids[ids.length - 1] : null;
}

const NORMALIZE = s => s.replace(/\s+/g, ' ').trim();

/** literals a delegation may pass: a number, a boolean, null */
function literalOf(arg, params) {
  const bare = arg.replace(/\s+/g, '');
  if (params.includes(bare)) return { param: params.indexOf(bare) };
  if (/^-?\d+[lLfFdD]?$/.test(bare)) return { value: Number(bare.replace(/[lLfFdD]$/, '')) };
  if (bare === 'true') return { value: true };
  if (bare === 'false') return { value: false };
  if (bare === 'null') return { value: null };
  if (/^-?\d+\.\d+[fFdD]?$/.test(bare)) return { value: Number(bare.replace(/[fFdD]$/, '')) };
  return null;
}

/** a method body, or null when it is not one of the shapes this tool claims */
function classify(body, fields, params, selfName, context = {}) {
  /* only a body with no locals, no branches and one statement */
  if (/[{}]/.test(body)) return null;
  const stmts = body.split(';').map(s => s.trim()).filter(Boolean);
  if (stmts.length !== 1) return null;
  const one = NORMALIZE(stmts[0]);

  let m = /^return this\.([A-Za-z_$][\w$]*)$/.exec(one);
  if (m && !selfName.has(m[1])) return { op: 'get', field: m[1] };

  m = /^return ([A-Za-z_$][\w$]*)$/.exec(one);
  if (m && fields.has(m[1])) return { op: 'get', field: m[1] };

  m = /^this\.([A-Za-z_$][\w$]*) = ([A-Za-z_$][\w$]*)$/.exec(one);
  if (m && fields.has(m[1]) && params.includes(m[2])) return { op: 'set', field: m[1], from: params.indexOf(m[2]) };

  /* a void method whose whole body is a call: the shape blit's overloads have */
  m = /^this\.([A-Za-z_$][\w$]*)\((.*)\)$/.exec(one);
  if (m) {
    const args = splitTop(m[2]).map(a => literalOf(a, params));
    if (args.every(Boolean)) return { op: 'call', on: 'this', name: m[1], args, void: true };
  }

  /* a call to another class's static method, with or without a cast in front of it:
   * `return Math.floor(v);` and `return (int)Math.floor(v);` — the cast is part of the meaning
   * (floor returns a double, this member returns an int), so it is carried rather than dropped. */
  const staticCall = /^return (?:\((int|long|short|byte|char|float|double)\))?([A-Z][\w$]*)\.([\w$]+)\((.*)\)$/.exec(one);
  if (staticCall) {
    const args = splitTop(staticCall[4]).map(a => literalOf(a, params));
    if (args.every(Boolean) && context.resolveType) {
      const owner = context.resolveType(staticCall[2]);
      if (owner) return { op: 'static', owner, name: staticCall[3], args, cast: staticCall[1] || null };
    }
  }

  m = /^return (this|super)\.([A-Za-z_$][\w$]*)\((.*)\)$/.exec(one);
  if (m) {
    const args = splitTop(m[3]).map(a => literalOf(a, params));
    if (args.every(Boolean)) return { op: 'call', on: m[1], name: m[2], args };
  }

  return null;
}

/** every type declared at `src`'s top level, with its body span.
 *  `prefix` is what a type name is appended to: `pkg/` at the file's top level, `Outer$` inside. */
function typesIn(src, prefix) {
  const found = [];
  const re = /\b(class|record|interface|enum)\s+([A-Za-z_$][\w$]*)/g;
  let m;
  while ((m = re.exec(src))) {
    const kind = m[1];
    const name = m[2];
    /* the body's opening brace: after the header, which may carry generics and a record's
     * components, so scan forward for the first `{` at paren depth 0 */
    let i = m.index + m[0].length;
    let depth = 0;
    for (; i < src.length; i++) {
      const ch = src[i];
      if (ch === '(') depth++;
      else if (ch === ')') depth--;
      else if (ch === '{' && depth === 0) break;
      else if (ch === ';' && depth === 0) break;
    }
    if (src[i] !== '{') continue;
    const close = matchBrace(src, i);
    if (close < 0) continue;
    const header = NORMALIZE(src.slice(m.index + m[0].length, i));
    const owner = `${prefix}${name}`;
    found.push({ kind, name, owner, header, bodyStart: i, bodyEnd: close });
  }
  return found;
}

/** the text of a type body with nested brace regions blanked, so only its own members match */
function blankNested(body) {
  const chars = body.split('');
  let depth = 0;
  let start = -1;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      while (i < body.length && body[i] !== quote) { if (body[i] === '\\') i++; i++; }
      continue;
    }
    if (ch === '{') {
      depth++;
      if (depth === 2) start = i;
    } else if (ch === '}') {
      if (depth === 2 && start >= 0) {
        for (let j = start; j <= i; j++) if (chars[j] !== '\n') chars[j] = ' ';
        start = -1;
      }
      depth--;
    }
  }
  return chars.join('');
}

/** the direct members of a type body: fields and methods, nested types handled separately */
function members(src, type) {
  const body = src.slice(type.bodyStart + 1, type.bodyEnd);
  const flat = blankNested(body);
  const fields = new Set();
  const methods = [];

  /* fields: `Type name;` or `Type name = …;`, at this type's depth only */
  const fieldRe = /(?:^|[;{}])\s*(?:@[\w.]+(?:\([^)]*\))?\s*)*(?:(?:public|protected|private|static|final|transient|volatile)\s+)*([A-Za-z_$][\w$.<>\[\]?, ]*?)\s+([A-Za-z_$][\w$]*)\s*(?:=|;)/g;
  let fm;
  while ((fm = fieldRe.exec(flat))) {
    const declared = fm[1].trim();
    if (!declared || /^(return|new|else|case|throw|import|package)$/.test(declared)) continue;
    fields.add(fm[2]);
  }

  /* methods: modifiers, a return type, a name, a parameter list, and a body */
  const methodRe = /(?:^|[;{}])\s*(?:@[\w.]+(?:\([^)]*\))?\s*)*(?:(?:public|protected|private|static|final|synchronized|abstract|native|default|strictfp)\s+)*([A-Za-z_$][\w$.<>\[\]?,\s]*?)\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)\s*(?:throws\s+[\w$.,\s]+)?\{/g;
  let mm;
  while ((mm = methodRe.exec(flat))) {
    const returns = mm[1].trim();
    const name = mm[2];
    if (!returns) continue;
    if (/^(if|for|while|switch|catch|try|return|new|do|else|synchronized|record|class|interface|enum)$/.test(name)) continue;
    if (/^(if|for|while|switch|catch|else|try|new|return)$/.test(returns)) continue;
    const open = mm.index + mm[0].length - 1;
    if (flat[open] !== '{') continue;
    const close = matchBrace(body, open);
    if (close < 0) continue;
    const params = splitTop(mm[3]).map(declName).filter(Boolean);
    methods.push({ name, params, body: body.slice(open + 1, close), returns, statik: /\bstatic\b/.test(mm[0].slice(0, mm[0].length - mm[3].length)) });
  }

  return { fields, methods };
}

function derive(sourceRoots) {
  const records = {};
  const bodies = {};
  const parents = {};
  const files = [];

  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const at = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(at);
      else if (entry.name.endsWith('.java')) files.push(at);
    }
  };
  sourceRoots.forEach(root => { if (fs.existsSync(root)) walk(root); });

  let parsed = 0;
  let skipped = 0;
  for (const file of files) {
    let src;
    try { src = stripComments(fs.readFileSync(file, 'utf8')); } catch { skipped++; continue; }
    const pkg = (/\bpackage\s+([\w$.]+)\s*;/.exec(src) || [, ''])[1].replace(/\./g, '/');
    /* simple name -> qualified name, so `extends Player` can be written as Player's own class */
    const imports = new Map();
    for (const im of src.matchAll(/\bimport\s+([\w$.]+)\s*;/g)) {
      const fqn = im[1];
      imports.set(fqn.split('.').pop(), fqn.replace(/\./g, '/'));
    }
    const base = path.basename(file, '.java');
    parsed++;

    /* the file's own type and any type nested in it */
    const queue = typesIn(src, pkg ? `${pkg}/` : '');
    const seen = new Set();
    while (queue.length) {
      const type = queue.shift();
      if (seen.has(type.bodyStart)) continue;
      seen.add(type.bodyStart);

      const { fields, methods } = members(src, type);

      if (type.kind === 'record') {
        /* the header is `(Type a, Type b) implements …`: split at the matching paren */
        const open = type.header.indexOf('(');
        if (open === 0) {
          let depth = 0;
          let close = -1;
          for (let i = 0; i < type.header.length; i++) {
            if (type.header[i] === '(') depth++;
            else if (type.header[i] === ')') { depth--; if (depth === 0) { close = i; break; } }
          }
          if (close > 0) {
            const comps = splitTop(type.header.slice(1, close)).map(declName).filter(Boolean);
            if (comps.length) records[type.owner] = comps;
            const explicit = new Set(methods.map(m => m.name));
            for (const comp of comps) {
              if (explicit.has(comp)) continue;
              bodies[`${type.owner}#${comp}/0`] = { op: 'get', field: comp };
            }
          }
        }
      }

      /* what this type extends and implements, by qualified name where the source says it */
      const resolveType = (simple, { javaLang = false } = {}) => {
        const clean = simple.trim().replace(/<.*$/, '').replace(/\[\]/g, '');
        if (!clean) return null;
        if (clean.includes('.')) return clean.replace(/\./g, '/');
        if (imports.has(clean)) return imports.get(clean);
        if (pkg && fs.existsSync(path.join(sourceRoots[0], pkg, `${clean}.java`))) return `${pkg}/${clean}`;
        /* Java's own rule: a name that is neither imported nor in this package is in java.lang.
         * That is what makes `return (int)Math.floor(v);` readable — Math is never imported. */
        if (javaLang) return `java/lang/${clean}`;
        return null;
      };
      const supers = [];
      const ext = /\bextends\s+([\w$.]+)/.exec(type.header);
      if (ext) { const r = resolveType(ext[1]); if (r) supers.push(r); }
      const impl = /\bimplements\s+([^{]+)/.exec(type.header);
      if (impl) for (const one of splitTop(impl[1])) { const r = resolveType(one); if (r) supers.push(r); }
      if (supers.length) parents[type.owner] = supers;

      const selfNames = new Set(methods.map(m => m.name));
      for (const method of methods) {
        const shape = classify(method.body, fields, method.params, selfNames,
        { resolveType: (simple) => resolveType(simple, { javaLang: true }) });
        if (!shape) continue;
        const key = `${type.owner}#${method.name}/${method.params.length}`;
        if (bodies[key]) continue;
        bodies[key] = method.statik ? { ...shape, static: true } : shape;
      }

      /* a type declared inside this one is `Outer$Inner` */
      const inner = typesIn(src.slice(type.bodyStart, type.bodyEnd + 1), `${type.owner}$`);
      for (const child of inner) {
        if (child.name === type.name) continue;
        queue.push({
          ...child,
          bodyStart: child.bodyStart + type.bodyStart,
          bodyEnd: child.bodyEnd + type.bodyStart
        });
      }
    }
  }

  return { records, bodies, parents, files: parsed, skipped };
}

function toModule(table, meta) {
  const header = [
    '/* generated by tools/fabricjs/loader/derive.js — do not edit by hand */',
    `/* ${meta.files} source files${meta.skipped ? `, ${meta.skipped} unreadable` : ''}, ` +
      `${Object.keys(table.bodies).length} bodies, ${Object.keys(table.records).length} records, ` +
      `${Object.keys(table.parents).length} supertypes */`,
    ''
  ].join('\n');
  return `${header}module.exports = ${JSON.stringify(table)};\n`;
}

module.exports = { derive, toModule, classify, clain: classify };

if (require.main === module) {
  const argv = process.argv.slice(2);
  const arg = (name, fallback) => {
    const at = argv.indexOf(`--${name}`);
    return at >= 0 && argv[at + 1] ? argv[at + 1] : fallback;
  };
  const roots = [];
  for (let i = 0; i < argv.length; i++) if (argv[i] === '--source') roots.push(argv[++i]);
  const out = arg('out', path.join(__dirname, '../runtime/derived-data.js'));
  if (!roots.length) {
    console.error('usage: derive.js --source <dir> [--source <dir>] [--out <file>]');
    process.exit(2);
  }
  const table = derive(roots);
  fs.writeFileSync(out, toModule(table, table));
  const bytes = fs.statSync(out).size;
  const ops = {};
  for (const body of Object.values(table.bodies)) ops[body.op] = (ops[body.op] || 0) + 1;
  console.log(`${table.files} files -> ${out} (${(bytes / 1024).toFixed(1)} KiB)`);
  console.log(`${Object.keys(table.bodies).length} bodies ${JSON.stringify(ops)}, ` +
    `${Object.keys(table.records).length} records, ${Object.keys(table.parents).length} supertypes`);
}
