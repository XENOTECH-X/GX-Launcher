/* Accessor mixins: a method the jar added to a class it does not own.
 *
 *     @Mixin(ParticleEngine.class)
 *     public interface ParticleEngineAccessor {
 *         @Accessor("particles") Map<?, ?> getParticles();
 *     }
 *
 * The mod casts the engine to that interface and calls the method. In Java the mixin generator
 * wrote a real method into the target class; on this side the target class was compiled long ago
 * and cannot gain one. What it *can* gain is a mapping: the interface method is a property read
 * on the object, a field write, or a call to a method that does exist.
 *
 * That is all this module does — turn each accessor into the property or call it stands for,
 * resolved through the same names.json everything else uses. Anything it cannot resolve is
 * refused with the class and member named, because an accessor that quietly answers undefined is
 * a mod that runs and behaves wrong.
 */

const dot = name => String(name || '').replace(/\//g, '.');

function plan(accessors, names) {
  const calls = new Map();
  const refused = [];
  const instanceMethods = (names && names.instanceMethods) || {};
  const instanceFields = (names && names.instanceFields) || {};
  const classes = (names && names.classes) || {};

  (accessors || []).forEach(a => {
    /* the emitter names owners the way bytecode does (`a/B`), the binder the way Java does
     * (`a.B`): the map is keyed the way the binder asks */
    const key = `${dot(a.mixin)}#${a.method}${a.desc || ''}`;
    const refuse = why => refused.push({
      mixin: a.mixin, method: a.method, desc: a.desc || '', kind: a.kind, why
    });

    if (a.static) {
      refuse('a static accessor names a member on the class object, and the binder does not map those yet');
      return;
    }
    if (!a.target) {
      refuse('the mixin does not name a target class, so there is nothing to map onto');
      return;
    }
    const alias = classes[a.target];
    if (!alias) {
      refuse(`the name table has no ${a.target}`);
      return;
    }

    if (a.kind === 'invoke') {
      const desc = a.memberDesc || '';
      const member = instanceMethods[`${a.member}${desc}`] || instanceMethods[a.member];
      if (!member) {
        refuse(`the name table has no ${a.target}#${a.member}${desc}, so the invoker has nothing to call`);
        return;
      }
      calls.set(key, { kind: 'invoke', owner: a.target, alias, member: a.member, memberDesc: desc, key: member });
      return;
    }

    const field = instanceFields[a.member];
    if (!field) {
      refuse(`the name table has no field ${a.target}#${a.member}, so the accessor has nothing to read`);
      return;
    }
    calls.set(key, { kind: a.kind, owner: a.target, alias, member: a.member, key: field });
  });

  return { calls, refused };
}

function render(plan_) {
  const lines = [];
  if (!plan_) return lines;
  const mapped = (plan_.calls && plan_.calls.size) || 0;
  const refused = (plan_ && plan_.refused) || [];
  if (!mapped && !refused.length) return lines;
  lines.push(`accessors: ${mapped} mapped, ${refused.length} refused`);
  refused.forEach(r => lines.push(`  refused  ${r.mixin}#${r.method}${r.desc} — ${r.why}`));
  return lines;
}

module.exports = { plan, render };
