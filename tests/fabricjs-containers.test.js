/* Containers the runtime allocates.
 *
 * `new Vector<>()` is a class the compiled game has no name for, so `$c.alloc` used to throw on it.
 * AppleSkin's HUD state is two Vectors and a Random, allocated in `HUDOverlayHandler$OffsetsCache`'s
 * constructor, which its initialiser calls — so the food bar could not be reached until this
 * answered. The names are the client's (`size()`, `get()`, `add()`), the values are a JS array; the
 * members with no name in the table (`setSize`) are written by hand in the JDK table.
 */
const { bind } = require('../tools/fabricjs/runtime/bind');
const { NEW, JAVA, runtimeVector } = require('../tools/fabricjs/runtime/jdk');

let ok = true;
const check = (label, cond, extra) => {
  if (!cond) ok = false;
  console.log((cond ? 'PASS ' : 'FAIL ') + label + (extra !== undefined ? '  [' + extra + ']' : ''));
};

/* a name table the way a build writes one: one JS name per descriptor */
const names = {
  classes: {},
  instanceMethods: {
    'size()I': 'a1', 'isEmpty()Z': 'a2', 'get(I)Ljava/lang/Object;': 'a3', 'add(Ljava/lang/Object;)Z': 'a4',
    'set(ILjava/lang/Object;)Ljava/lang/Object;': 'a5', 'remove(Ljava/lang/Object;)Z': 'a6',
    'clear()V': 'a7', 'iterator()Ljava/util/Iterator;': 'a8', 'contains(Ljava/lang/Object;)Z': 'a9',
    'toArray()[Ljava/lang/Object;': 'aa', 'indexOf(Ljava/lang/Object;)I': 'ab',
    'hasNext()Z': 'b1', 'next()Ljava/lang/Object;': 'b2'
  },
  staticMethods: {}, instanceFields: {}, staticFields: {}
};

/* ---------------- $c.alloc makes a Vector without the client ---------------- */

{
  const bound = bind({ classes: [] }, { names, client: {}, strict: true });
  const vector = bound.$c.alloc('java/util/Vector');
  check('$c.alloc can make a Vector', vector && vector.$runtimeVector === true, String(vector));
  check('it starts empty', vector.a1() === 0 && vector.a2() === true);

  vector.a4('a');
  vector.a4('b');
  check('add appends and answers true', vector.a1() === 2 && vector.a3(1) === 'b');
  check('it answers the client names, and is not a JS array', Array.isArray(vector) === false);

  check('set replaces and returns the old value', vector.a5(0, 'z') === 'a' && vector.a3(0) === 'z');
  check('contains/indexOf work on the values', vector.a9('z') === true && vector.ab('b') === 1);
  check('toArray copies', JSON.stringify(vector.aa()) === '["z","b"]', JSON.stringify(vector.aa()));

  const iterator = vector.a8();
  const seen = [];
  while (iterator.b1()) seen.push(iterator.b2());
  check('an iterator walks it in order', JSON.stringify(seen) === '["z","b"]', JSON.stringify(seen));

  check('clear empties it', (vector.a7(), vector.a1() === 0 && vector.a2() === true));
  check('remove takes the first match', (vector.a4('q'), vector.a4('q'), vector.a6('q') === true && vector.a1() === 1));

  /* a class the runtime does not make is still a refusal, named */
  let refused = null;
  try { bound.$c.alloc('java/util/concurrent/ConcurrentHashMap'); } catch (e) { refused = e.message; }
  check('a container the runtime cannot make is refused by name',
    /cannot allocate java\/util\/concurrent\/ConcurrentHashMap/.test(refused || ''), refused);
}

/* ---------------- setSize, the member with no name ---------------- */

{
  const vector = runtimeVector(names, [1, 2, 3]);
  JAVA['java.util.Vector.setSize(I)V'](vector, 5);
  check('setSize grows with nulls', vector.a1() === 5 && vector.a3(4) === undefined, vector.a1());
  JAVA['java.util.Vector.setSize(I)V'](vector, 2);
  check('setSize truncates', vector.a1() === 2 && vector.a3(2) === undefined, vector.a1());
  check('a negative setSize is refused, not silently ignored', (() => {
    try { JAVA['java.util.Vector.setSize(I)V'](vector, -1); return false; } catch { return true; }
  })());

  /* the constructors a jar emits after `new` */
  check('the constructor of a made Vector is a no-op', JAVA['java.util.Vector.<init>()V']() === undefined &&
    JAVA['java.util.Vector.<init>(I)V'](vector, 16) === undefined);
}

/* ---------------- what the table offers ---------------- */

{
  check('Vector, Stack and ArrayList can be made',
    ['java.util.Vector', 'java.util.Stack', 'java.util.ArrayList'].every(k => typeof NEW[k] === 'function'));
  check('each one starts empty', ['java.util.Vector', 'java.util.Stack', 'java.util.ArrayList']
    .every(k => NEW[k](names).a1() === 0));
  check('and an object that is not one of them is not in the table', NEW['java.util.HashMap'] === undefined);
}

if (!ok) process.exitCode = 1;
console.log(ok ? '\nALL PASS' : '\nFAILURES');
