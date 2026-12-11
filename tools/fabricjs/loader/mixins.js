/* What a mod's mixins ask for, and whether a compiled client can honour it.
 *
 * A mixin config is a list of classes; each class names its target and carries
 * annotations saying where to cut in. Once the game is JavaScript there is no
 * bytecode to rewrite, so the answer depends entirely on which annotation it is:
 *
 *   HEAD / RETURN / TAIL @Inject, @Overwrite     the target is a JavaScript
 *                                                function — wrap it
 *   @Shadow, @Accessor, @Invoker                 a member lookup through names.json
 *   @Redirect, @ModifyArg, @ModifyVariable,
 *   @ModifyConstant, @WrapOperation, locals=true a call site *inside* a compiled
 *                                                method — out of reach
 *
 * This module only reports; it never decides to "try anyway". A mixin that lands
 * in the second group is refused by name, because a mod that loads and silently
 * does nothing is the failure this whole project exists to avoid.
 */

const { parse } = require('../../mod2efi/lib/classfile');

const WRAPPING = new Set(['Inject', 'Overwrite', 'ModifyReturnValue']);
const MEMBER = new Set(['Shadow', 'Accessor', 'Invoker', 'Final', 'Mutable']);
/* @Shadow asks for a member of the target that the mixin's own code uses, and the binder answers
 * that by name. @Accessor and @Invoker are different: they *add* a method to the target class, and
 * other code reaches it by casting the target to the accessor interface. That cast is a call the
 * compiler happened to resolve; on this side nothing yet maps it to the field or method behind it,
 * so counting it as honoured would be a claim the runtime cannot keep. */
const ADDS_METHOD = new Set(['Accessor', 'Invoker']);
const CALLSITE = new Set(['Redirect', 'ModifyArg', 'ModifyVariable', 'ModifyConstant', 'WrapOperation',
  'ModifyExpressionValue', 'ModifyReceiver']);
const OK_POINTS = new Set(['HEAD', 'RETURN', 'TAIL']);

/* the parser hands back dotted names; a fixture or a hand-made annotation may use the
 * internal slashed form, and both mean the same annotation */
const simple = type => String(type || '').split(/[./]/).pop();

/** the first annotation of a given simple name, from a class's or method's list */
function ann(list, name) {
  return (list || []).find(a => simple(a.type) === name) || null;
}

/** the target method as the annotation writes it: `"render"`, or `"render(F)V"` with a descriptor */
function methodRef(annotation) {
  const v = annotation.values && annotation.values.method;
  const first = Array.isArray(v) ? v[0] : v;
  return first ? String(first).trim() : '';
}

/** which method of the target class the handler patches, without its descriptor */
function methodName(annotation) {
  return methodRef(annotation).split('(')[0].split(';')[0].trim();
}

/** the callee an @At points at: `target = "Lfoo;bar()V"`, or '' for HEAD/RETURN */
function calleeOf(annotation) {
  const at = annotation.values && annotation.values.at;
  const list = Array.isArray(at) ? at : at ? [at] : [];
  for (const entry of list) {
    const v = (entry && entry.annotation && entry.annotation.values) || {};
    if (v.target) return String(v.target);
  }
  return '';
}

/** `@At` sits in an array (a mixin may declare several), each an {annotation:{values}} wrapper. */
function pointOf(inject) {
  const at = inject.values && inject.values.at;
  const list = Array.isArray(at) ? at : at ? [at] : [];
  for (const entry of list) {
    const inner = entry && entry.annotation;
    const v = (inner && inner.values) || {};
    const point = String(v.value || v.point || '');
    if (point) return point.toUpperCase();
  }
  return '';
}

function classifyMethod(method) {
  const found = [];
  (method.annotations || []).forEach(a => {
    const name = simple(a.type);
    if (WRAPPING.has(name)) {
      const at = (name === 'Inject' || name === 'ModifyReturnValue') ? pointOf(a) : '';
      const locals = !!(a.values && (a.values.locals === true || a.values.locals === 'true'));
      const printable = !!(a.values && a.values.print === true);
      /* @ModifyReturnValue is MixinExtras' "at RETURN, value as a parameter": it reaches the
       * method, so it is method-level like an @Inject at RETURN rather than a call site */
      const returnValue = name === 'ModifyReturnValue';
      const ok = name === 'Overwrite' ||
        (returnValue ? (at === 'RETURN' || at === '*') : (OK_POINTS.has(at) && !locals && !printable));
      found.push({
        injector: name, at: at || '*', ok,
        /* an @Overwrite has no `method =`: it replaces the method whose signature it copies */
        target: name === 'Overwrite' ? method.name : methodName(a),
        /* an overwrite is named after the method it replaces and copies its signature */
        methodRef: name === 'Overwrite' ? method.name : methodRef(a),
        callee: calleeOf(a),
        why: ok ? (name === 'Overwrite' ? 'body is replaced'
          : returnValue ? 'the value at RETURN is rewritten' : `wraps at ${at}`)
          : locals ? 'asks for the target method\'s locals, which do not exist once compiled'
            : printable ? 'asks to print the target method\'s bytecode'
              : at ? `injects at ${at}, which is a call site inside a compiled method`
                : 'no injection point could be read'
      });
    } else if (ADDS_METHOD.has(name)) {
      found.push({
        injector: name, at: '', ok: false,
        target: methodName(a) || method.name,
        member: a.values && a.values.value !== undefined ? String(a.values.value) : '',
        /* the binder can map this kind now, but only to a member the name table carries: the
         * sentence says what it takes rather than claiming the thing is impossible */
        why: `adds ${method.name} to the target class; the binder maps it through the accessor ` +
          'table, which needs the member it names in the name table'
      });
    } else if (MEMBER.has(name)) {
      found.push({ injector: name, at: '', ok: true, why: 'member lookup through the name table' });
    } else if (CALLSITE.has(name)) {
      found.push({
        injector: name, at: '', ok: false,
        target: methodName(a), callee: calleeOf(a),
        /* @ModifyArg names the argument it rewrites; the rest of the family does not */
        index: a.values && a.values.index !== undefined ? Number(a.values.index) : undefined,
        /* the page can splice this, but only where the build marked that call in the client
         * and the handler takes the receiver and the arguments — a report without the sidecar
         * can say that much and no more */
        why: 'rewrites a call site inside a compiled method: spliceable where the build marked ' +
          'that call and the handler takes the receiver and its arguments, otherwise refused'
      });
    }
  });
  return found;
}

/**
 * @param files Map<string, Buffer> the jar
 * @param configs from fabric.mod.json (strings or {config, environment})
 */
/* An @Accessor or @Invoker is a method the mixin adds to the target class. What the binder needs
 * is the mapping: which interface method, which target, which member, and whether it reads,
 * writes or calls. The member's own name is `value`, defaulting to the interface method's name
 * with its get/set/is prefix taken off, which is how Mixin itself resolves it. */
function accessorOf(mixin, targets, method) {
  const out = [];
  const target = (targets && targets[0]) || null;
  (method.annotations || []).forEach(a => {
    const name = simple(a.type);
    if (name !== 'Accessor' && name !== 'Invoker') return;
    const values = a.values || {};
    const named = values.value !== undefined ? String(values.value) : '';
    /* Mixin's own default: an accessor drops get/set/is, an invoker drops `call` */
    const bare = method.name.replace(name === 'Invoker' ? /^call/ : /^(get|set|is)/, '');
    const member = named || (bare ? bare[0].toLowerCase() + bare.slice(1) : method.name);
    const isStatic = values.static === true || values.static === 'true';
    const setter = name === 'Accessor' && values.value === undefined &&
      /^set/.test(method.name) && method.desc && method.desc.endsWith(')V');
    out.push({
      mixin, target, method: method.name, desc: method.desc || '',
      kind: name === 'Invoker' ? 'invoke' : setter ? 'set' : 'get',
      member, memberDesc: name === 'Invoker' ? (method.desc || '') : '',
      static: isStatic
    });
  });
  return out;
}

function read(files, configs) {
  const report = {
    configs: [], handlers: [], problems: [], wrappable: 0, blocked: 0,
    /* accessors are collected apart from handlers: an @Accessor adds a method to the target
     * class, so what it needs is a mapping, not a wrapper */
    accessors: []
  };

  (configs || []).forEach(entry => {
    const name = typeof entry === 'string' ? entry : entry.config;
    const buf = files.get(name);
    if (!buf) { report.problems.push(`mixin config ${name} is missing`); return; }
    let doc;
    try { doc = JSON.parse(buf.toString('utf8')); } catch (e) {
      report.problems.push(`mixin config ${name} does not parse`); return;
    }

    const pkg = doc.package ? String(doc.package).replace(/\./g, '/') : '';
    const groups = [
      ['common', doc.mixins || []],
      ['client', doc.client || []],
      ['server', doc.server || []]
    ];

    const config = { name, package: doc.package || '', environment: entry.environment || '*', classes: [] };

    groups.forEach(([side, classes]) => {
      classes.forEach(cls => {
        const path = (pkg ? pkg + '/' : '') + String(cls).replace(/\./g, '/') + '.class';
        if (!files.has(path)) {
          report.problems.push(`${name}: mixin ${cls} is declared but ${path} is not in the jar`);
          return;
        }
        let parsed;
        try { parsed = parse(files.get(path), { invisibleAnnotations: true }); } catch (e) {
          report.problems.push(`${name}: ${cls} could not be read (${e && e.message})`);
          return;
        }
        const mixinAnn = ann(parsed.annotations, 'Mixin');
        const targets = [];
        if (mixinAnn && mixinAnn.values) {
          ['value', 'targets'].forEach(k => {
            const v = mixinAnn.values[k];
            (Array.isArray(v) ? v : v ? [v] : []).forEach(t => {
              if (typeof t === 'string') targets.push(t.replace(/^L/, '').replace(/;$/, '').replace(/\//g, '.'));
            });
          });
        }
        config.classes.push({ cls, side, targets: [...new Set(targets)] });

        (parsed.methods || []).forEach(method => {
          classifyMethod(method).forEach(f => {
            report.handlers.push({
              config: name, side, mixin: cls, targets: [...new Set(targets)],
              method: method.name, desc: method.desc, ...f
            });
            if (f.ok) report.wrappable++;
            else report.blocked++;
          });
          accessorOf(cls, targets, method).forEach(a => report.accessors.push(a));
        });
      });
    });

    report.configs.push(config);
  });

  return report;
}

module.exports = {
  read, classifyMethod, accessorOf, OK_POINTS, methodName, methodRef, calleeOf };
