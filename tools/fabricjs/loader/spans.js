/* Call-site mixins, done by editing the client's JavaScript before it runs.
 *
 * A call-site mixin says "when TitleScreen.init calls createPauseMenu, do this
 * instead". A compiled function cannot be edited while it runs, so the loader edits
 * the *text* of the client instead: the build wraps every call expression it emits in
 * a pair of markers,
 *
 *     /*@s123*\/a3.c4(b,c)/*@e123*\/
 *
 * and this module turns that span into a call the loader can intercept:
 *
 *     $ops[3](3, a3, [b, c], $f_3)
 *
 * where `$f_3` is the original call, hoisted once into a header so a hot call site
 * does not allocate a closure per invocation, and the receiver and arguments are
 * evaluated exactly once — the same contract @WrapOperation asks for.
 *
 * Nothing here needs a JVM, a class file, or the game: it is text in, text out, and
 * it is tested against real JavaScript (`tests/fabricjs-spans.test.js`).
 */

const OPEN = /\/\*@s(\d+)\*\//g;

/** every marker pair in a client, with the text between them: id -> {start, end, body} */
function read(src) {
  const stack = [];
  const spans = new Map();
  const re = /\/\*@([se])(\d+)\*\//g;
  let m;
  while ((m = re.exec(src)) !== null) {
    const [marker, kind, idText] = m;
    const id = Number(idText);
    if (kind === 's') {
      stack.push({ id, start: m.index + marker.length, open: m.index });
      continue;
    }
    const open = stack.pop();
    if (!open || open.id !== id) {
      const inside = open ? `span ${open.id} is still open` : 'nothing was open';
      throw new Error(`span ${id} closes while ${inside} (at ${m.index})`);
    }
    if (spans.has(id)) throw new Error(`span ${id} appears twice`);
    spans.set(id, { id, start: open.start, end: m.index, body: src.slice(open.start, m.index) });
  }
  if (stack.length) throw new Error(`span ${stack[stack.length - 1].id} never closes`);
  return spans;
}

/** does this client carry spans at all (and are they well formed)? */
function check(src) {
  try {
    const spans = read(src);
    return { ok: spans.size > 0, spans: spans.size };
  } catch (e) {
    return { ok: false, spans: 0, error: e.message };
  }
}

/* ---------- JavaScript text, read just far enough to find a call's parts ---------- */

const isQuote = c => c === "'" || c === '"' || c === '`';

/** index of the `(` that matches the `)` at `close`, walking backwards over text */
function openParen(text, close) {
  let depth = 0;
  for (let i = close; i >= 0; i--) {
    const c = text[i];
    if (isQuote(c)) {
      // walk back to the matching quote; template literals are left alone
      for (let j = i - 1; j >= 0; j--) {
        if (text[j] === c && text[j - 1] !== '\\') { i = j; break; }
      }
      continue;
    }
    if (c === ')') depth++;
    else if (c === '(') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** split `a, b, f(g, h)` into ['a', 'b', 'f(g, h)'] at top-level commas */
function splitArgs(text) {
  const out = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (isQuote(c)) {
      for (let j = i + 1; j < text.length; j++) {
        if (text[j] === c && text[j - 1] !== '\\') { i = j; break; }
      }
      continue;
    }
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (c === ',' && depth === 0) {
      out.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  const last = text.slice(start).trim();
  if (last !== '' || out.length) out.push(last);
  return out;
}

/** last `.` outside of brackets and strings: the receiver/member split */
function lastDot(text) {
  let depth = 0;
  let at = -1;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (isQuote(c)) {
      for (let j = i + 1; j < text.length; j++) {
        if (text[j] === c && text[j - 1] !== '\\') { i = j; break; }
      }
      continue;
    }
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (c === '.' && depth === 0) at = i;
  }
  return at;
}

/**
 * What a call expression is made of: `a3.c4(b,c)` -> {receiver:'a3', name:'c4',
 * args:['b','c']}. `Class_method(a)` -> {receiver:null, name:'Class_method', args:['a']}.
 */
function splitCall(text) {
  const close = text.length - 1;
  if (text[close] !== ')') throw new Error(`not a call expression: ${text.slice(0, 60)}`);
  const open = openParen(text, close);
  if (open < 0) throw new Error(`unbalanced call expression: ${text.slice(0, 60)}`);
  const callee = text.slice(0, open).trim();
  const dot = lastDot(callee);
  const receiver = dot < 0 ? null : callee.slice(0, dot).trim();
  const name = dot < 0 ? callee : callee.slice(dot + 1).trim();
  if (!name) throw new Error(`call expression with no callee: ${text.slice(0, 60)}`);
  return { receiver, name, args: splitArgs(text.slice(open + 1, close)) };
}

/* ---------- turning a span into an interceptable call ---------- */

/**
 * The shape the runtime wants:
 *
 *   ops[id] = function (receiver, a, b) { return receiver.name(a, b); }
 *   ... ops[id](id, receiver, [a, b])
 *
 * The receiver and the arguments are passed once, as values, and the closure body
 * re-uses them — so a mixin may call `call()`, not call it, or call it twice, and the
 * game's own side effects still happen exactly as often as the mixin chooses.
 */
function operation(text) {
  const call = splitCall(text);
  const params = ['$r'];
  const forwarded = [];
  call.args.forEach((_, i) => { params.push('$f' + i); forwarded.push('$f' + i); });
  const target = call.receiver === null ? call.name : '$r.' + call.name;
  return {
    ...call,
    params,
    source: `function(${params.join(',')}){return ${target}(${forwarded.join(',')});}`
  };
}

/** the offsets of every span in `src`, and the call each one should become */
function plan(src, ids, hook) {
  const spans = read(src);
  const ops = [];
  for (const id of ids) {
    const span = spans.get(id);
    if (!span) continue;
    ops.push({ id, ...operation(span.body), call: null });
  }
  for (const op of ops) {
    const recv = op.receiver === null ? 'null' : op.receiver;
    op.call = `${hook}(${op.id},${recv},[${op.args.join(',')}],$f_${op.id})`;
  }
  return { spans, ops };
}

/** put the hoisted call closures at the top of the script that contains them, so the
 *  client's own code still closes over them and no closure is allocated per call */
function installHeader(src, ops) {
  if (!ops.length) return src;
  const decl = ops.map(o => `$f_${o.id}=${o.source}`).join(',');
  const at = src.search(/<script[^>]*>/i);
  if (at < 0) return `var ${decl};` + src;
  const tag = /<script[^>]*>/i.exec(src.slice(at))[0];
  const insertAt = at + tag.length;
  return src.slice(0, insertAt) + `var ${decl};` + src.slice(insertAt);
}

/** Rewrite the spans whose ids are in `ids`; everything else is left byte for byte. */
function rewrite(src, ids, { hook = '$fj' } = {}) {
  const { spans, ops } = plan(src, ids, hook);
  if (!ops.length) return { source: src, rewritten: [], missing: ids.slice() };

  let out = src;
  const ordered = ops.slice().sort((a, b) => spans.get(b.id).end - spans.get(a.id).end);
  for (const op of ordered) {
    const span = spans.get(op.id);
    const open = span.start - `/*@s${op.id}*/`.length;
    const close = out.indexOf(`/*@e${op.id}*/`, span.start);
    out = out.slice(0, open) + op.call + out.slice(close + `/*@e${op.id}*/`.length);
  }
  out = installHeader(out, ops);

  return {
    source: out,
    rewritten: ops.map(o => o.id),
    missing: ids.filter(id => !spans.has(id))
  };
}

/**
 * Rewrite whatever a set of handlers asks for.
 *
 * `handlers` are the loader's mixin handlers (from mixins.js). Each must already carry
 * `span`, the id the build wrote into the client for the call it patches — resolving a
 * handler to a span is the build's job (it knows the callee) and the loader's assertion
 * is that every handler has one. A handler without a span is not silently skipped: it
 * is returned in `unmatched` so the caller can refuse the jar by name.
 */
function rewriteHandlers(src, handlers, opts = {}) {
  const ids = [...new Set(handlers.map(h => h.span).filter(id => id !== undefined && id !== null))];
  const done = ids.length ? rewrite(src, ids, opts) : { source: src, rewritten: [], missing: [] };
  const missing = new Set(done.missing);
  const spanless = h => h.span === undefined || h.span === null || missing.has(h.span);
  const unmatched = handlers.filter(spanless);
  return {
    source: done.source,
    rewritten: done.rewritten,
    unmatched,
    verified: unmatched.length === 0
  };
}

/**
 * The build's sidecar, as TeaVM's Spans wrote it:
 *
 *   # fabricjs spans 1: id, method, callee, call type, ordinal
 *   123  net.minecraft...TitleScreen.init()V  net.minecraft...PauseScreen.createPauseMenu()V  DYNAMIC  1
 *
 * Both sides are `owner.name(descriptor)`, owner dotted, descriptor in JVM form — the
 * same shape a mixin's `@At(target = "Lnet/minecraft/...;createPauseMenu()V")` has once
 * its leading L and trailing ; are taken off, which is what `targetOf` does.
 */
function fromTsv(text) {
  const sites = new Map();
  const problems = [];
  for (const line of String(text).split('\n')) {
    const row = line.trim();
    if (!row || row.startsWith('#')) continue;
    const [id, method, callee, type, ordinal] = row.split('\t');
    if (!id || !method || !callee) { problems.push(row); continue; }
    sites.set(Number(id), { id: Number(id), method, callee, type, ordinal: Number(ordinal) || 1 });
  }
  return { sites, problems };
}

/** `Lnet/minecraft/world/item/Item;getName()Ljava/lang/String;` -> `net.minecraft.world.item.Item.getName()Ljava/lang/String;` */
function targetOf(at) {
  const text = String(at || '').trim();
  const m = /^L([^;]+);(.+)$/.exec(text);
  return m ? `${m[1].replace(/\//g, '.')}.${m[2]}` : text;
}

/** every span a handler could mean: same method, same callee; ordinal picks one */
function findSites(sites, handler) {
  const callee = targetOf(handler.callee);
  if (!callee) return [];
  const method = String(handler.target || '');
  return [...sites.values()]
    .filter(s => s.callee === callee && (!method || s.method.includes('.' + method + '(')))
    .sort((a, b) => a.ordinal - b.ordinal);
}

module.exports = {
  read, check, splitCall, splitArgs, operation, plan, rewrite, rewriteHandlers,
  fromTsv, targetOf, findSites
};
