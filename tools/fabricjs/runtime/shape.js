/* What a handler's signature means.
 *
 * A mixin handler is a method with a shape, and what it can do follows from that shape rather
 * than from the annotation that named it: a trailing `Operation` means "replace the call", a
 * trailing `CallbackInfo` means "run before it and possibly cancel". The same numbering is
 * used for a call site (page.js) and for a whole method (patches.js), so it lives here, once.
 */

/** `(Ldemo/Target;ILcom/.../Operation;)I` -> the parameter types, for matching a handler */
function paramsOf(desc) {
  const out = [];
  let i = 1;
  while (desc[i] !== ')') {
    const start = i;
    while (desc[i] === '[') i++;
    if (desc[i] === 'L') i = desc.indexOf(';', i);
    i++;
    out.push(desc.slice(start, i));
  }
  return out;
}

const OPERATION = 'Lcom/llamalad7/mixinextras/injector/wrapoperation/Operation;';
const CALLBACK_INFO = 'Lorg/spongepowered/asm/mixin/injection/callback/CallbackInfo;';
const CALLBACK_RETURNABLE = 'Lorg/spongepowered/asm/mixin/injection/callback/CallbackInfoReturnable;';

const PRIMITIVES = new Set(['B', 'C', 'D', 'F', 'I', 'J', 'S', 'Z']);
const isRef = type => Boolean(type) && (type[0] === 'L' || type[0] === '[');

/* The injectors a marked call can carry. `@WrapOperation` and `@Redirect` replace the call;
 * `@Inject` at an INVOKE runs before it. Everything else in the family rewrites a different
 * part of the expression — an argument, a constant, the value a following instruction gets —
 * and a splice has no slot for that, so those are refused rather than mistranslated. */
/**
 * Can this handler parameter be filled from this value?
 *
 * Primitives must match exactly. So do references — with two exceptions the loader can defend:
 * position 0 is the instance the call is made on, so the handler's declared target class is
 * the same object whatever the callee's declaring class says; and `Object` holds anything
 * reference-shaped. Being strict everywhere else matters, because Mixin fills a handler's
 * parameters by type from the *target method's locals*, and a reference it cannot name is a
 * local this mechanism does not have: `(CallbackInfo, RowHelper)` looks satisfiable against
 * `(LayoutElement, int, LayoutSettings)` until the types are compared, and then it plainly is
 * not. A false refusal is reported by name; a wrong value is not.
 */
function fills(paramType, valueType, position) {
  if (!valueType) return false;
  if (PRIMITIVES.has(paramType[0])) return paramType === valueType;
  if (!isRef(valueType)) return false;
  if (position === 0) return true;
  return paramType === valueType || paramType === 'Ljava/lang/Object;';
}

/**
 * How a mixin handler's parameters line up with a call site.
 *
 * Two contracts reach the same marked call, and they differ in who runs it:
 *
 *   @WrapOperation / @Redirect   (self, the call's arguments..., Operation) — the handler
 *                                *replaces* the call; it gets an object that runs the original,
 *                                and its return value is the call's value.
 *   @Inject at an INVOKE         (self, the call's arguments..., CallbackInfo) — the handler
 *                                runs *before* the call, and may cancel it. Cancelling a call
 *                                that returns something needs a CallbackInfoReturnable, which
 *                                carries the value to return instead.
 *
 * Mixin also lets a handler ask for *fewer* values than the call offers — it fills parameters by
 * type from the target's locals, which is why `(CallbackInfo ci)` alone is a legal cancellable
 * inject. The same rule is applied here, restricted to the leading values the call site has
 * (the instance, then the arguments, in order): a handler that asks for a value the call does
 * not lead with is refused by name, because Mixin would have found it further down the locals
 * and this mechanism cannot.
 *
 * `types` is `{ self, args }` when the call site's types are known; without it only the two
 * exact shapes are accepted.
 */
function callShape(desc, argCount, types) {
  const params = paramsOf(desc);
  const last = params[params.length - 1];
  const wantsOperation = last === OPERATION;
  const wantsCallback = last === CALLBACK_INFO ? 'void' : last === CALLBACK_RETURNABLE ? 'returnable' : null;
  const values = (wantsOperation || wantsCallback) ? params.slice(0, -1) : params;

  const finish = (shape) => {
    shape.wantsOperation = wantsOperation;
    if (wantsCallback) {
      shape.wantsCallback = wantsCallback;
      shape.mode = 'inject';
    } else {
      shape.mode = 'wrap';
    }
    return shape;
  };

  if (!types || !types.args) {
    const takesSelf = values.length === argCount + 1;
    const takesArgsOnly = values.length === argCount;
    if (!takesArgsOnly && !takesSelf) {
      return { reason: `handler takes ${values.length} values and the call has ${argCount} (plus the instance)` };
    }
    return finish({
      takesSelf,
      picks: takesSelf ? values.map((_, i) => i) : values.map((_, i) => i + 1)
    });
  }

  /* the values a call site can offer, in the order Mixin would fill them: the instance first */
  const offered = (types.self ? [types.self] : []).concat(types.args);
  if (values.length > offered.length) {
    return {
      reason: `handler asks for ${values.length} values and the call offers ${offered.length}` +
        ` (${types.self ? 'the instance plus ' : ''}${types.args.length} argument${types.args.length === 1 ? '' : 's'})`
    };
  }
  /* the instance is optional: a handler may start at the first argument instead */
  for (const shift of types.self ? [0, 1] : [0]) {
    const picks = [];
    let ok = true;
    for (let i = 0; i < values.length; i++) {
      const at = shift + i;
      if (at >= offered.length || !fills(values[i], offered[at], i)) { ok = false; break; }
      picks.push(at);
    }
    if (ok) return finish({ takesSelf: Boolean(types.self) && picks[0] === 0, picks });
  }
  return { reason: `handler asks for (${values.join(' ')}) and the call offers (${offered.join(' ')})` };
}

/**
 * `@ModifyArg`: the handler rewrites one argument of the marked call, and nothing else.
 *
 * This is the first of the family that a splice *can* honour, because the thing it rewrites is
 * the call expression itself — the argument is in the text. The handler takes the argument and
 * returns its replacement, optionally with the instance in front of it; it cannot cancel, so a
 * `CallbackInfo` in its signature is a contradiction and is refused rather than ignored.
 */
function modifyArgShape(desc, index, types) {
  const params = paramsOf(desc);
  const ret = desc.slice(desc.lastIndexOf(')') + 1);
  const values = params.filter(p => p !== CALLBACK_RETURNABLE && p !== CALLBACK_INFO);
  if (values.length !== params.length) {
    return { reason: 'a @ModifyArg handler returns the argument it rewrites, so it cannot take a CallbackInfo' };
  }
  if (values.length !== 1 && values.length !== 2) {
    return {
      reason: `@ModifyArg handler takes ${values.length} values; it needs the argument it rewrites,` +
        ' and at most the instance in front of it'
    };
  }
  if (!types || !types.args) return { reason: 'the call site does not say what its arguments are' };
  const at = types.args[index];
  if (!at) {
    return {
      reason: `index ${index} is past the ${types.args.length} argument${types.args.length === 1 ? '' : 's'} of the call`
    };
  }
  const takesSelf = values.length === 2;
  const argType = takesSelf ? values[1] : values[0];
  if (argType !== at) return { reason: `handler takes ${argType} and the argument at index ${index} is ${at}` };
  if (ret !== at) return { reason: `handler returns ${ret} and the argument at index ${index} is ${at}` };
  return { ok: true, mode: 'modifyArg', index, takesSelf };
}

/**
 * `@ModifyExpressionValue` (MixinExtras): the handler is handed what the marked *call* returned
 * and answers what it should return instead.
 *
 * The call is already spliced, and the splice already sees its value, so this is the call-site
 * twin of `@ModifyReturnValue` — the value goes in as a parameter and comes back as the result.
 * A call that returns nothing has no value to modify, which is a refusal rather than a no-op.
 */
function modifyValueShape(desc, returnType) {
  const params = paramsOf(desc);
  const ret = desc.slice(desc.lastIndexOf(')') + 1);
  if (!returnType || returnType === 'V') {
    return { reason: 'the call returns nothing, so there is no value to modify' };
  }
  if (params.length !== 1) {
    return {
      reason: `@ModifyExpressionValue handler takes ${params.length} values; it needs the value the call returned`
    };
  }
  if (params[0] !== returnType) {
    return { reason: `handler takes ${params[0]} and the call returns ${returnType}` };
  }
  if (ret !== returnType) {
    return { reason: `handler returns ${ret} and the call returns ${returnType}` };
  }
  return { ok: true, mode: 'modifyValue' };
}

/**
 * `@ModifyReturnValue`: the handler is handed what the method computed and returns what to
 * return instead.
 *
 * This is MixinExtras' spelling of "at RETURN, but the value is a parameter": no
 * CallbackInfoReturnable, no cancel, just a value in and a value out. It reaches the method, not
 * a call inside it, so a wrapper can honour it — and unlike the CallbackInfo form it cannot
 * decline to change anything by accident, because whatever it returns is the result.
 */
function modifyReturnShape(desc, returnType) {
  const params = paramsOf(desc);
  const ret = desc.slice(desc.lastIndexOf(')') + 1);
  if (!returnType || returnType === 'V') {
    return { reason: 'the method returns nothing, so there is no return value to modify' };
  }
  if (params.length !== 1 && params.length !== 2) {
    return {
      reason: `@ModifyReturnValue handler takes ${params.length} values; it needs the return value,` +
        ' and at most the instance in front of it'
    };
  }
  const takesSelf = params.length === 2;
  const valueType = takesSelf ? params[1] : params[0];
  if (valueType !== returnType) {
    return { reason: `handler takes ${valueType} and the method returns ${returnType}` };
  }
  if (ret !== returnType) {
    return { reason: `handler returns ${ret} and the method returns ${returnType}` };
  }
  return { ok: true, mode: 'modifyReturn', takesSelf };
}

/**
 * The values a call site's descriptor says it takes: `(I, Lnet/minecraft/ItemStack;)V` ->
 * `{ self, args: ['I', 'Lnet/minecraft/ItemStack;'] }`. The instance is the call's owner, and a
 * static call has none — the sidecar's call type says which, and the callee carries the owner.
 */
function typesOf(site) {
  const text = String((site && site.callee) || '');
  const open = text.indexOf('(');
  const close = text.lastIndexOf(')');
  if (open < 0 || close < open) return null;
  const args = paramsOf(text.slice(open, close + 1));
  const type = String((site && site.type) || '');
  const statik = /static/i.test(type) || /\bstatic\b/i.test(text);
  let owner = site && site.owner ? `L${String(site.owner).replace(/\./g, '/')};` : null;
  if (!owner) {
    const dot = text.indexOf('.');
    if (dot > 0) owner = `L${text.slice(0, dot).trim().replace(/\./g, '/')};`;
  }
  return { self: statik ? null : owner, args };
}

/**
 * The `CallbackInfo` a mixin's handler is handed.
 *
 * It is a plain object on purpose: the mod's bytecode calls `cancel()` / `isCancelled()` /
 * `setReturnValue(v)` through the binder's shim branch, so anything with those methods answers
 * for the interface — no class needs to exist on the client side.
 */
function callbackInfo(returnable) {
  const ci = {
    cancelled: false,
    cancel() { ci.cancelled = true; },
    isCancelled() { return ci.cancelled; },
    $shim: 'org/spongepowered/asm/mixin/injection/callback/CallbackInfo'
  };
  if (returnable) {
    ci.value = undefined;
    ci.getReturnValue = () => ci.value;
    ci.setReturnValue = value => { ci.value = value; ci.cancelled = true; };
    ci.$shim = 'org/spongepowered/asm/mixin/injection/callback/CallbackInfoReturnable';
  }
  return ci;
}

/** the value a cancelled call answers with, when the mixin did not choose one */
function defaultOf(returnType) {
  const type = String(returnType || 'V');
  if (type === 'V') return undefined;
  if (type === 'Z') return false;
  if (type === 'J' || type === 'D' || type === 'F' || type === 'I' || type === 'S' || type === 'B' || type === 'C') return 0;
  return null;
}

/**
 * The call's return type, read from the callee the sidecar wrote —
 * `net.minecraft.Widget.add(L…;I)V` ends with `V`, `ItemStack.getCount()I` with `I`.
 * Cancellation needs this: a void call can be skipped, a call that returns something has to be
 * given the value to return instead.
 */
function returnOf(site) {
  const text = String((site && site.callee) || '');
  const open = text.indexOf('(');
  if (open < 0) return '';
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')') {
      depth--;
      if (!depth) return text.slice(i + 1).trim();
    }
  }
  return '';
}

module.exports = {
  paramsOf, OPERATION, CALLBACK_INFO, CALLBACK_RETURNABLE, PRIMITIVES, isRef, fills,
  callShape, modifyArgShape, modifyReturnShape, modifyValueShape, typesOf, callbackInfo, defaultOf, returnOf
};
