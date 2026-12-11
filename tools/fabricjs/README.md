# fabricjs — a Fabric jar, in the page, against a compiled client

The goal, stated so it can be checked: **pick a Fabric mod jar in the launcher, and the jar's own
classes run inside the client that is already open.** Not a re-implementation of what the mod
does, not a baked client per modpack: the jar's own bytecode, translated to JavaScript, calling
into the real game.

This is the same bet as `tools/forgejs`, for Fabric instead of Forge, and it runs into the same
wall first — but the wall has a different shape, so it is worth saying exactly what it is.

## The wall: the client has no names

A compiled Eaglercraft client is TeaVM output. TeaVM does not ship Java names:

```
$ grep -c 'net\.minecraft' game/1.21.11/index.html
0
$ grep -c 'class_\|method_' game/1.21.11/index.html
0
```

**Which client.** Two kinds ship in `game/`, and only one of them can host a jar:

- `game/1.21.11` (and the other entries without `-wasm`) are TeaVM **JavaScript**: the game is
  JavaScript objects with short names, and an object property can be replaced at run time.
- `game/*-wasm` are TeaVM **WebAssembly GC**. The game is a wasm module; there are no aliases to
  look up and no object to wrap, so nothing here applies to them at all. Their mods are compiled
  in, which is what `tools/eagler-modloader` does.

This distinction cost a full build to learn: the `build-fabricjs` workflow first compiled the
workspace's standalone, which is wasm-gc, and the recorders — patched into
`org/teavm/backend/javascript/{codegen,rendering}` — were never loaded. A client compiled and
packaged in 45 minutes and recorded nothing. It compiles `:target_teavm:teavm` (the JavaScript
target, `classes.js`, obfuscated) now.

A Fabric jar is compiled against intermediary names — `net/minecraft/class_332`,
`method_1551()` — and every call it makes is one of those. In the browser that class is called
`a3f` and the method is `b`. Nothing in the HTML relates the two, and it cannot be recovered
after the build: TeaVM picks the names while it compiles, and the choice depends on the order
things were first asked for.

That is why `EFI` builds can carry real jars and stock builds cannot — an EFI build patched a
reflection surface back into the game, so a jar has something to bind to. That is also why the
Fabric mods in `tools/eagler-modloader` work: they are woven in *before* TeaVM, when everything
is still Java with its names intact. Two different answers to the same problem; this is the
third — keep the names, but write them down.

## What this does

`names/` makes TeaVM say what it named everything, then ships the answer next to the client.

1. `Names.java` — a recorder. No dependencies beyond the toolchain's own jar.
2. `PatchTeaVMNames.java` — hooks TeaVM's two alias providers
   (`DefaultAliasProvider`, `MinifyingAliasProvider`) so each accessor hands its result to the
   recorder before returning it. One hook per accessor, no new branches, the returned value
   untouched: a patched build behaves exactly like an unpatched one and produces the same
   client, plus a table.
3. `tsv-to-json.py` — compiler output → `names.json`.
4. `verify.js` — checks that `names.json` describes the HTML it ships with. A table from a
   different build is worse than no table: the loader would call into whatever happens to share
   the alias.

`.github/workflows/build-fabricjs.yml` runs the whole thing against a pinned workspace: it
compiles the JavaScript target (`:target_teavm:teavm`), packs the result into one HTML with
`names/pack-single-html.js`, and publishes the client and its `names.json` together.

## What names.json is

```json
{
  "format": 1,
  "mc": "26.2",
  "source": "https://github.com/…/Eaglercraft-26.2-Workspace@f73bff9…",
  "classes":         { "net.minecraft.client.Minecraft": "nmc_Minecraft" },
  "instanceMethods": { "method_1551()V": "a" },
  "staticMethods":   { "net.minecraft.client.Minecraft#getInstance()L…;": "b" },
  "instanceFields":  { "method_5837": "c" },
  "staticFields":    { "net.minecraft.client.Minecraft#field_1759": "d" },
  "classInit":       { "net.minecraft.client.Minecraft": "e0" }
}
```

Class names are dotted, the way TeaVM names them; the descriptors are JVM descriptors, the
way a class file carries them. Instance methods are keyed by descriptor alone because TeaVM
gives one JavaScript name per descriptor, shared by every class that has it — `method_1551()` is
`a` wherever it appears. Static members and fields keep their owner.

## The rules the loader will hold to

Same as `forgejs`, and for the same reason: **bind, don't pretend.**

- Every class, method and field a jar references must resolve through `names.json` into
  something that exists in the open client. Anything unresolved is a hard failure for that jar,
  with the symbol named — never a stub returning `undefined`.
- A jar whose `fabric.mod.json` asks for anything but a client entrypoint and the game is
  reported before it runs, not after it half-works.
- **Mixins are split, not refused.** There is no bytecode left to patch, so what a mixin asks
  for decides whether it can be honoured:
  - `@WrapOperation` and `@Redirect` — the handler replaces *this call*. The build marked every
    call it emitted, so the page splices the handler into that call's text before the client
    runs; the receiver and the arguments are handed over as values, evaluated once.
  - `@Inject` at an `INVOKE` with a `CallbackInfo` (or `CallbackInfoReturnable` when the call
    returns something) — the handler runs *before* the call and `cancel()` skips it.
  - `@Shadow`, `@Accessor`, `@Invoker` — a field or method lookup through `names.json`. Nothing
    to patch, and nothing to install.
  - `@Inject` at `HEAD`/`RETURN`/`TAIL` and `@Overwrite` — the method itself. Nothing to splice,
    and no need to: a TeaVM bundle calls a method by looking its alias up on the object, so
    replacing that property replaces every call to it. The wrapper is installed once the client
    is up, keeps the original, and has the same shape as the method it replaced.
  - `@ModifyArg` — the argument *is* part of the marked call expression, so the splice rewrites
    it there: the handler returns the replacement, and the receiver, the other arguments and the
    value the call returns are untouched. `index` says which argument; an index the call does not
    have, or a handler that does not take that argument's type, is refused by name.
  - `@ModifyExpressionValue` (MixinExtras) — the value of the marked *call*. The call is already
    spliced and the splice already sees what it returned, so the handler takes that value and
    answers the replacement. A call that returns nothing has no value and is refused.
  - `@ModifyReturnValue` (MixinExtras) — the method's return value. This is "at RETURN, but the
    value is a parameter": the wrapper runs the body, hands the handler what it computed, and
    answers with whatever the handler returns.
  - `@ModifyVariable`, `@ModifyConstant`, `@ModifyReceiver`, `@ModifyArgs`, and a MixinExtras
    expression point that names no callee — refused by name: each addresses something a call
    expression does not contain — a local, a constant, a receiver *expression* — and a splice
    has no text of that to rewrite.

  Measured on the jar that ships today, `appleskin-fabric-mc26.2-3.0.10.jar`: **every one of its
  ten mixin handlers is `@Inject` at HEAD, RETURN or TAIL** — three on `Hud`, one on `Minecraft`,
  one on `ItemStack`, one on `ClientTooltipComponent` twice, and the rest server-side or JEI. No
  `@Redirect`, no `locals`, no call-site target anywhere, so they are method hooks: they need
  nothing from the span sidecar, only their methods in the name table.

## In a page

Node reads a jar with zlib and `Buffer`; a browser has neither, and that was the reason nothing
could actually be run yet — the loaders were Node-only. Those two things are now written for a
page, and checked against the Node ones rather than assumed:

| file | what it is |
|---|---|
| `runtime/zip.js` | the zip reader, with `DecompressionStream('deflate-raw')` where zlib was |
| `runtime/buffer.js` | a Uint8Array subclass with the reads the class reader uses (`readUInt16BE`, `readInt32BE`, `toString('utf8'\|'hex')`, `slice` sharing memory) |
| `runtime/browser.js` | the entry a page uses: `await openJar(bytes)`, `inspect(bytes)`, `boot({html, names, spans, jars, global})` |
| `runtime/bundle.js` | turns that into one script, `fabricjs.bundle.js`, which sets `globalThis.fabricjs` |

`tests/fabricjs-browser.test.js` opens Particle Rain, AppleSkin and Fabric API both ways and
compares **every entry byte for byte** (159, 129 and 50 entries), then runs the mixin reader on
the page-read jar and gets the same 32 handlers, 14 accessors and 9 honourable ones. The bundle is
then loaded in a context with no `Buffer`, no `fs` and no `process`, and does the same again — and
a module that requires `zlib` is refused by the bundler at build time, by name.

What is still Node-only is the *launcher*: a page that takes the client, `names.json`, `spans.tsv`
and a jar, and boots the pair in a window. The pieces it needs are all in the table above.

### `fabricjs.html` — the page that runs one

At the repository root: pick the built client, `names.json`, `spans.tsv` and one or more jars, and
it loads the mod into the client in an iframe and prints what happened — how many call sites were
spliced, how many methods wrapped, and every refusal by name.

Three things happen in a fixed order, and the order is the whole design:

1. `$fj` is put on the client's window **before** its document is written — a spliced call is
   `$fj(site, receiver, args, original)`, and one that runs without it throws.
2. the spliced client text is written into that window, unchanged.
3. the method hooks are applied and the mods' entrypoints started **after** the client loads,
   because the classes they wrap and call do not exist before that.

`tests/fabricjs-launcher-page.test.js` runs the page's own script in a bare context with a fake
window and checks that order (22 checks), including that a client which never fires `load` is
given up on rather than waited on forever, and that a refusal makes the summary say "Refused 1
handler" instead of "loaded".

The page needs `out/fabricjs.bundle.js`, which is generated (`node tools/fabricjs/runtime/bundle.js`)
and published with each build as a release asset; it is not committed.

To try it without a 160 MB client, `node tools/fabricjs/page/demo.js` writes four small files to
`out/demo`: a client that adds and subtracts two numbers at two marked call sites, the name table,
the sidecar, and a jar whose mixin cancels the first call. Pick those four and the page prints
`demoinject is in the client. Hooked 2 call sites, wrapped 0 methods. Nothing was refused.` — and
the client in the frame shows `calls that reached the client: sub(5,1)`, which is the mod's effect
and not a log line. `tests/fabricjs-launcher-page.test.js` runs exactly that, in Node, with the
real bundle and the real jar, so the demo is a check rather than a screenshot.

## Measured against a real build

`fabricjs-15` (client 161,753,735 B — down from 337 MB, because the packer inlined `classes.js`
once instead of three times) published a table of 52,522 classes / 27,353 instance methods /
122,477 static methods and a sidecar of 409,257 marked call sites. `tools/fabricjs/measured/latest.md`
is the report the workflow writes against those files; it is regenerated by a two-minute run of
`measure-fabricjs.yml`, not by rebuilding.

| jar | mixin handlers honoured | of which spliced | accessors mapped | fabric-api |
|---|---|---|---|---|
| AppleSkin `3.0.10+mc26.2` | 10 of 10 | — | — | 7 served, 1 pending |
| Particle Rain `4.0.4+26.2` | **23 of 32** | 3 (real call sites in the client) | **11 of 14** | 4 served, 3 pending |
| Mod Menu `20.0.3` | 2 of 8 | 1 | — | 7 served, 2 pending, 2 refused |

Particle Rain was 9 of 32 when the only thing that could be said was structural. The 14 that came
back are 11 accessors the table carries (e.g. `Particle#xd` is read and written through it), 3
`@WrapOperation`s whose call the build marked (sites 138267 and 334804), and the accounting now
says which is which.

The 9 that are still out of reach, on this build:

- **3** `@Invoker`s on `Display` (`setTransformation`, `setTransformationInterpolationDuration`,
  `setTransformationInterpolationDelay`) — the table has no such members, so there is nothing to
  call. This is a gap in the table, not in the technique.
- **4** call-site handlers whose call the sidecar does not carry: `alterHeightmapPos`,
  `adjustRainVolume`, `tickRainParticles`, `registerWeatherParticleSprites`.
- **1** `@Inject` at `FIELD`, which is neither a method nor a call.
- **1** `@Inject` at `INVOKE` whose handler asks for two values where the call offers one.

And what the client's own code would still hit, from the same report — four client methods and two
library members the table does not carry:

```
method net.minecraft.client.Camera#isInitialized ()Z
method net.minecraft.client.Camera#rotation ()Lorg/joml/Quaternionf;
method net.minecraft.client.CameraType#isFirstPerson ()Z
method net.minecraft.client.Options#fov ()Lnet/minecraft/client/OptionInstance;
method com.google.gson.Gson#toJson (Ljava/lang/Object;Ljava/lang/Appendable;)V
method com.mojang.blaze3d.pipeline.RenderPipeline$Builder#withLocation (Lnet/minecraft/resources/Identifier;)Lcom/mojang/blaze3d/pipeline/RenderPipeline$Builder;
```

Those are what "it does not run yet" means, precisely: not an opinion about difficulty, a list.

### AppleSkin, which is the closest

All ten of AppleSkin's mixin handlers can be wrapped on `fabricjs-15`, and seven of its eight
fabric-api members are served (the eighth is a server tick event, which `page.boot` installs). By
the handler count it looks ready. It is not, and the report says why: **23 methods its own code
calls are not in the table**, of which 18 are client or library members and 5 are optional
integrations (Configured, Cloth Config, REI) that a mod normally guards with `isModLoaded`.

```
method net.minecraft.client.gui.Hud#getGuiTicks ()I                      nothing under that name
method net.minecraft.client.gui.GuiGraphicsExtractor#blit (…IIFFIIIII)V   the table has …IIFFIIII, …IIFFIIIIII, …IIFFIIIIIII
method net.minecraft.world.food.FoodData#setSaturation (F)V              no method, but the field `saturation` is there
method net.minecraft.world.food.FoodProperties#nutrition ()I             only the builder overload
method net.minecraft.client.player.LocalPlayer#getFoodData ()…           no method, but the field `foodData` is there
…
```

Two different problems are in that list, and they are worth keeping apart:

- **Inlined away.** TeaVM inlines small getters and setters, so the client has no method to call —
  `getFoodData`, `setSaturation`, `FoodProperties#saturation/canAlwaysEat`, `Consumable#onConsumeEffects`,
  `TooltipDisplay#hideTooltip`, `ApplyStatusEffectsConsumeEffect#effects`. The *fields* are still in
  the table (`foodData`, `saturation`, …), so a shim that reads or writes the field answers the
  call. That is a mechanism to write, not a wall.
- **Never given a name — and now answered without one.** Everything else, and the first
  explanation of those — "the mod was compiled against a different snapshot" — is **wrong**,
  checked against the workspace source at `f73bff9`:
  - `source/net/minecraft/client/gui/Hud.java:1268` is `public int getGuiTicks() { return this.tickCount; }`
  - `source/net/minecraft/client/gui/GuiGraphicsExtractor.java:301` is the `blit(…, int color)`
    overload AppleSkin calls.

  Both exist in the game. Neither was in the table, because TeaVM only gives a JavaScript name to a
  method the *compiled program* calls: the trivial getter is inlined into its caller, and vanilla
  never calls the colour overload of `blit`, so nothing names it.

  That is a fact about the build, not the end of the question. The client's method is gone, but
  what it *does* is written in the source, and for a whole class of members the source decides it
  outright. `loader/derive.js` reads the pinned source and writes those bodies down as data, and
  `runtime/derived.js` runs them against the live object. From 7,055 source files it finds
  **8,721 decidable bodies** (7,316 field reads, 742 field writes, 663 delegations), **1,444
  record** component sets and **5,476** supertype links. So, on the same table:

  | AppleSkin calls | what answers it now |
  |---|---|
  | `Hud#getGuiTicks()` | reads `tickCount` — the body the source gives |
  | `FoodProperties#nutrition/saturation/canAlwaysEat()` | record components, read off the object |
  | `FoodData#setSaturation(F)` | writes `saturationLevel` |
  | `LocalPlayer#getFoodData()`, `ServerPlayer#getFoodData()` | found on `Player` by walking supertypes |
  | `GuiGraphicsExtractor#blit(…, color)` | delegates to the overload vanilla calls, with `-1` filled in |

  The three shapes it will run, and nothing else: `return this.field;`, `this.field = arg;`, and a
  body that is one call to a sibling overload. A body with a local, a branch or a loop is left
  out, because a guessed number is worse than a named miss — and a delegation is only followed
  when exactly one overload of that arity exists, so an ambiguity is a refusal that names both.

  A fourth, narrower step runs when the source has nothing to say — a class outside the pinned
  tree, or a member whose body is not one line: a `getX`/`isX`/`setX` name is narrowed through a
  field the table *already* carries, and the report says so (`by name: read count`) rather than
  claiming the source said it.

  This does not summon the client's code. It re-implements one-line members against the fields the
  client does hold, which is why the remaining unanswered members are the ones whose *field* is
  gone too, or whose body the source does not decide (`Component#nullToEmpty`,
  `Matrix3x2fStack#translate(FF)`, the `@Invoker`s into `Display`).

  It is also why `tools/eagler-modloader` runs AppleSkin: there the mod's classes are woven into
  the game and compiled with it, so every call the mod makes is seen by the compiler, named, and
  kept. Two systems, two questions — and the runtime one now closes a good part of its own gap
  without a rebuild.

The overlays are drawn from `HUDOverlayHandler`, which calls both `getGuiTicks` and `blit` — so
this is not a corner of AppleSkin: it is the first food or health draw.

### What that leaves, measured on `fabricjs-15`

`tools/fabricjs/measured/latest.md` now prints the source layer's answer for every unresolved
member. Against the same build, **12 of AppleSkin's 23** are answered:

```
answered  Hud#getGuiTicks()I — read Hud#tickCount
answered  GuiGraphicsExtractor#blit(…IIFFIIIII)V — call blit/13
answered  LocalPlayer#getFoodData()…, ServerPlayer#getFoodData()… — read Player#foodData
answered  FoodData#setSaturation(F)V — write saturationLevel
answered  FoodProperties#nutrition/saturation/canAlwaysEat — read the record component
answered  Consumable#onConsumeEffects, TooltipDisplay#hideTooltip, ApplyStatusEffectsConsumeEffect#effects
answered  MobEffectInstance#getEffect()Lnet/minecraft/core/Holder; — read effect
```

Three more are served by the runtime itself (`runtime/served.js`): members whose meaning is a pure
function of calls the client *does* answer, so the runtime writes the function.

| member | what the runtime does |
|---|---|
| `Component#nullToEmpty(String)` | `s == null ? EMPTY : literal(s)` — through the client's own `literal` and `CommonComponents.EMPTY` |
| `LogManager#getLogger()` / `Logger#info(…)` … | a logger onto the page console, with slf4j's `{}` placeholders |
| `Matrix3x2fStack#translate(F,F)` | `translate(x, y, 0)` — the overload the client has |

Every entry says what it means in one sentence, and either finds the client calls it needs or
refuses by name: `nullToEmpty` without a `Component.literal` in the table is a refusal, not a stub
returning `undefined`.

That is **15 of 23**. Two client members are left, and both need a real body:

| member | why |
|---|---|
| `StringDecomposer#iterateFormatted(FormattedText, Style, FormattedCharSink)` | a loop over the text, calling back into a Java functional interface |
| `DebugScreenEntries#register(Identifier, DebugScreenEntry)` | not a one-liner; the table has other overloads |

The other five are optional integrations (Configured, Cloth Config, REI). AppleSkin guards every
one of them with `isModLoaded`, so they are bound to a throwing stub and never called — the
loader's `strict: false` reports them rather than refusing the mod.

## What happens if you pick AppleSkin today

Measured on `fabricjs-15` with the loader running against the real table (`load:` in
`measured/latest.md`): **`prepared`, 64 of ~1,400 call sites unbound.** Not a guess about a
rebuild — the loader runs and every site is either bound or named.

What the 66 are, by family: `java/lang` 21, `me/shedaniel` 11 (AutoConfig, guarded), `net.minecraft`
10, `com/mrcrayfish` 9 (Configured, guarded), `net.fabricmc` 7, `java/util` 3. Half of what is left
is optional integrations that AppleSkin itself guards with `isModLoaded`.

The path there, measured on every step:

| unbound sites | what changed |
|---|---|
| 1,172 | the number as first measured — `bind` refused a site at its *class* before asking whether the *method* had a name, and the loader was given no window, so every lookup failed |
| 223 | TeaVM names a method per descriptor, so the name is used when the class is absent; a recorded name is trusted even off the interface's prototype; the load measurement got a stub window |
| 142 | `runtime/jdk.js`: Math, String, the boxes, `Objects`, `System` — pure JDK members a compiled game never carries |
| 81 | `derive.js` reads `(int)Math.floor(v)` (a static call with a cast), `Identifier`'s factories through the client's `<init>`, `FabricLoader`'s guards, `Writer.append` as `write`, and Fabric's event/networking surfaces as inert registries |
| 70 | `Writer.append` as `write`, `List.of`/`Set.of` as runtime lists, `Modifier`'s masks, `Character`'s int overloads |
| 66 | `runtime/vfs.js`: a config directory — `FabricLoader.getConfigDir()`, `Path`, `File`, `Files`, a `BufferedWriter` over a `Map` |
| 64 | `NEW`: `new Vector<>()` / `Stack` / `ArrayList` as runtime lists, with `setSize` written by hand |

So the honest answer to "would it run": it loads, and its initialiser is four calls long —
`ClientSyncHandler.init`, `ModConfig.init`, `HUDOverlayHandler.init`, `TooltipOverlayHandler.init`.
The site count alone does not say whether those four return, because a single unbound site inside
one of them ends that call and everything after it; so the question was asked of the jar's own
bytecode, one call at a time:

| the call | what it asks for | state |
|---|---|---|
| `ClientSyncHandler.init` | three `ClientPlayNetworking.registerGlobalReceiver` | served (inert registry) |
| `ModConfig.init` | `FabricLoader.getConfigDir().resolve(…)`, then `load()` → `exists()` = no → `save()` | **served in the 64**: the virtual config directory |
| `HUDOverlayHandler.init` | `new Vector<>()` twice and a `Random` | **served in the 64**: `NEW` makes Vector/Stack/ArrayList as runtime lists, `setSize` written by hand |
| `TooltipOverlayHandler.init` | event registration only | served |
| then `DebugScreenEntries.register` | the one site left in the initialiser | refused at the call; the initialiser's throw is caught by `run()` and reported, not fatal |

That is the first time the whole initialiser has a path, and it is worth being exact about what it
does *not* mean: the food bar's own render path (`HudMixin` → `onRenderFood` → `drawSaturationOverlay`)
has not been executed here either. The two sites on it that are still unbound are
`StringDecomposer.iterateFormatted` (the first food tooltip) and `ClientPlayNetworking$Context.client()`
(the first sync packet). Both throw *at the call*, with the symbol in the message.

What is still not claimed: this has not been run against a live client from this sandbox — the
161 MB build is not reachable here, and the honest place to find out is the page.

The next three things, in order of how many sites they free:

Ordered by what a first run touches, not by count:

| what | sites | how |
|---|---|---|
| `StringDecomposer.iterateFormatted(FormattedText, Style, FormattedCharSink)` | 1 | the first food tooltip: a loop over the text, calling back into a Java functional interface |
| `ClientPlayNetworking$Context.client()` | 3 | the first sync packet: the context object the surface hands a handler has to carry the client |
| `Component.translatable(String)` | 2 | needs `MutableComponent.create(TranslatableContents…)` — a real body, not a one-liner |
| `CustomPacketPayload.codec(…)` | 3 | delegates to `StreamCodec.ofMember`, which the client does not carry |
| `Enum.valueOf(Class, String)` / `Class.forName` | 3 + 2 | the class registry: also Mod Menu's 400 |

## Status

| # | piece | state |
|---|---|---|
| 1 | TeaVM records every name it assigns | done — `names/`, 18 checks in `tests/fabricjs-names.test.js` |
| 2 | table → `names.json`, verified against the built HTML | done |
| 3 | a client built with a table | JavaScript target of the pinned workspace, in the workflow; wasm-gc clients are out of scope |
| 4 | loader: jar → `fabric.mod.json` → entrypoints → mixins → symbol resolve | **done** — `loader/`, 33 checks in `tests/fabricjs-loader.test.js` |
| 5 | emitter: the jar's classes → JS, calling through the table | **done** — 532 of 532 methods of Mod Menu, longs included |
| 8 | `@Accessor` / `@Invoker`: a method *added* to the target class | **done for the mapping, pending a table** — `runtime/accessors.js` turns an accessor interface into calls on the member behind it (`get`→read the field, `set`→write it, `Invoker`→call the method); a member the name table does not carry is refused by name |
| 6 | a real Fabric mod running in the page | method hooks done (`@Inject` HEAD/RETURN, `@Overwrite`); call-site splicing waits on the span sidecar |
| 10 | members the client and the source both lack | **done for three** — `runtime/served.js`: `nullToEmpty`, log4j's logger, joml's `translate(F,F)`; each refuses by name when the client cannot back it (`tests/fabricjs-served.test.js`) |
| 9 | a member the table lost, answered from the game's source | **done** — `loader/derive.js` → `runtime/derived-data.js` (8,721 bodies, 1,444 records, 5,476 supertypes, pinned at `f73bff9`), `runtime/derived.js` runs them; 21 checks in `tests/fabricjs-derived.test.js` |
| 7 | fabric-api, as far as a mod actually reaches into it | **measured** — `runtime/fabric.js`, 16 checks in `tests/fabricjs-fabric.test.js`; AppleSkin's 8 members: 4 served, 1 pending, 3 refused by name |

## Reading a real jar

```
$ node tools/fabricjs/loader/inspect.js tools/eagler-modloader/mods/modmenu-20.0.3.jar
modmenu "Mod Menu" 20.0.3  [client]
entrypoints: com.terraformersmc.modmenu.ModMenu
  not run on a client: modmenu=com.terraformersmc.modmenu.ModMenuModMenuCompat
nested jars: 5
minecraft: >=26.2 <26.3-alpha.3
classes: 71
symbols: minecraft 68, fabric 13, mixin 0, lwjgl 0, jdk 69, other 39  (1357 references)
mixins: 1 honourable, 7 out of reach
  NO   MixinPauseScreen#insertModMenuIconButton Inject @MIXINEXTRAS:EXPRESSION -> …PauseScreen  [call site]
  ok   MixinTitleScreen#getHorizontalPosition Shadow -> …TitleScreen  [member lookup]
  NO   MixinTitleScreen#replaceInlinedConstant WrapOperation -> …TitleScreen  [rewrites a call site]
  …
verdict: partial
```

That is the honest answer for Mod Menu, and it came out of the jar rather than
out of an opinion: one mixin can be honoured, seven cannot, so the mod is not
loadable until its call-site mixins are reworked. Add `--names names.json` and
the report also says which of the 68 Minecraft symbols exist in that client.

Two things the jar reader had to learn that the Forge side did not need:

- **`@Mixin` is `@Retention(CLASS)`**, so it lives in `RuntimeInvisibleAnnotations`.
  `mod2efi/lib/classfile.js` now takes `{ invisibleAnnotations: true }` — off by
  default, so every existing caller is byte-for-byte unchanged (`refs` identical,
  annotations still 0 on the old path), and only this loader asks for them.
- **`@At` is an array**, because a mixin may declare several injection points in
  one handler. Reading it as a single object silently classified every handler as
  "no injection point could be read", which is worse than a wrong verdict: it is
  a verdict that looks like a parse bug.

## How much of a catalogue can it carry?

`loader/survey.js` answers that per jar folder, in seconds, with no build:

```
$ node tools/fabricjs/loader/survey.js <folder-of-jars>
modmenu-20.0.3.jar   blocked    1/8 ok   Inject, Inject
...
3 jars: 0 loadable (0 additive, 0 wrappable), 1 blocked, 2 libraries, 0 refused
8 mixin handlers: 1 honourable (13%), 7 out of reach
```

Four buckets: **additive** (no mixins — entrypoints, events, registries), **wrappable**
(mixins, all of them HEAD/RETURN/Overwrite/Shadow), **blocked** (at least one handler
wants a call site), **library** (no entrypoints; its mixins are woven at build time,
not at runtime).

Measured so far, and not extrapolated beyond what was measured:

| corpus | handlers | honourable |
|---|---|---|
| Fabric API, 44 modules | 467 | 244 (52%) |
| Mod Menu 20.0.3 | 8 | 2 (25%) |
| AppleSkin `3.0.10+mc26.2`, all mixins | 10 | 10 (all `@Inject` HEAD/RETURN/TAIL) |
| Particle Rain `4.0.4+26.2`, all mixins | 32 | 9, plus 14 accessors now mappable — 7 call sites and 2 INVOKE points still refused by name |

Roughly half of modern Fabric mixin handlers ask for a call site — `@WrapOperation` and
MixinExtras expressions are the idiomatic choice now, which is worse for us than the old
`@Inject(at = @At("HEAD"))` style. That is a fact about handlers, not about mods: one
`@ModifyConstant` can sink a jar that is otherwise fully wrappable, which is why the per-jar
verdict is the number that matters and a percentage of the catalogue is not.

Particle Rain is the useful contrast to AppleSkin, because it is exactly the mod someone would
expect to be easy: client-only, particles, no networking, no registries. Measured from its jar:
32 mixin handlers, 9 honourable. The other 23 are not rendering complexity — they are 8
`@Accessor` and 6 `@Invoker` methods, 6 `@WrapOperation` and 1 `@ModifyExpressionValue` (call sites,
which the built client can now support: 409,257 span markers survive into it), and 2 `@Inject` at
`INVOKE`.

Those nine are not out of reach in principle. `runtime/page.js` splices a marked call and hands the
handler the receiver and the arguments, so an `@WrapOperation` whose parameters are exactly those
is installed — Mod Menu's is, and `tests/fabricjs-page.test.js` runs the spliced client to show it
still returns what it did. What a jar needs there is the sidecar of the build it will run on, and
whether its handler's parameters fit the call; the report can say neither without those two, so it
refuses instead of promising.

The 14 accessors are no longer refused blind. `runtime/accessors.js` plans them: a `get` becomes a
read of the field the annotation names, a `set` a write, an `Invoker` a call of the method, each
through the same alias the name table gives that member. So the useful question is now per member —
does the table carry `ParticleEngine#particles`, `Particle#xd` and the rest — and the answer comes
from the table of the build that shipped, not from an opinion. A static accessor (one that names a
member on the class object) is still refused, with its own sentence.

`survey.js <jars> --names out/names.json` asks that question of every jar given to it, and the
build runs it on the jars in this checkout once it has written the table. Against a table built
from Particle Rain's own members the count moves from 9 of 32 to 23 of 32, and the row changes
from "blocked" to "blocked by nine call sites"; against a table missing one field, the getter and
setter of that field are refused by name. What the shipped table carries is the remaining
question, and it is answered per member rather than by a percentage.

Its fabric-api use is seven members, and all seven are now accounted for: **four served, three
pending, none unknown** — it was two served, one pending and four unknown.

| member | state |
|---|---|
| `FabricLoader#getInstance` | served |
| `Event#register` | served |
| `FabricParticleTypes#simple(Z)` | served — the type is made by the runtime, marked `$fabricjs`, and reached on the way back through the wrapped engine call |
| `ParticleProviderRegistry#getInstance` | served — providers are stored here and called from the wrapper |
| `ClientCommandRegistrationCallback#EVENT` | pending — the client builds and dispatches its own command tree; the event is handed out and never fired |
| `ClientTickEvents#END_CLIENT_TICK` | pending — the wrapper that would fire it is not installed |
| `ResourceManagerHelper#get(PackType)` | pending — a helper a listener can be registered on; nothing calls the listener, so a mod's own resource files are not loaded |

`simple()` and the registry are answered rather than imitated: a registered provider is called from
a wrapper around `ParticleEngine.createParticle` (`installParticles`), which finds the method
through the name table by name and by its first parameter. A provider that throws is caught, the
call falls through to the engine, and the failure is recorded — a broken mod does not take the
client's own particles with it.

The seam that made these matter: none of fabric-api was compiled into the client, so a call site
naming it had no class to bind to, and every Fabric mod was unbound at load whatever the runtime
could answer. `bind()` now takes the surface and routes `net.fabricmc.*` sites to it — served and
pending members bind, unknown ones fail at load with the sentence, and `page.boot` installs the
tick and particle wrappers before the mods' entrypoints run. Without that wiring these members
were a table, not a capability.

The Mod Menu row is 2 of 8 now, not 1: `@ModifyArg` on a marked call is honoured by rewriting the
argument in the call expression, and the other six ask for a local, a MixinExtras expression, or
more values than the call offers.

## Fabric API, member by member

Most mods declare `fabric-api` and call into it, and the honest question is not whether the
API can be loaded — it cannot: the client is compiled JavaScript, and fabric-api is Java, so
none of its bytecode will ever run here. The question that can be answered is which *members*
a mod actually names, because a mod needs far less of the API than the API contains.

AppleSkin `3.0.10+mc26.2`, measured over every class in its jar: **eight** members of
fabric-api, in total.

| member | state |
|---|---|
| `Event#register`, `Event#invoker` | served — a listener list, invoked back to front as Fabric's array-backed event does |
| `EventFactory#createArrayBacked` | served — makes one of those |
| `ServerTickEvents#END_LEVEL_TICK` | served once installed — `installTicks` wraps `ServerLevel.tick()` through the name table and fires it; pending until then, with the wrapper named |
| `FabricLoader#getInstance` | served — `isModLoaded`, `getAllMods` against the mods that were loaded |
| `ClientPlayNetworking#registerGlobalReceiver` | served — the receiver table of a loopback channel |
| `ServerPlayNetworking#send` | served — same page in singleplayer, so the payload is handed to the receiver |
| `PayloadTypeRegistry#clientboundPlay` | served — records the type; no socket to register it with |

Every one of the eight is accounted for: **7 served, 1 pending, 0 refused**.

The channel is worth being precise about, because it is the difference between "AppleSkin runs"
and "AppleSkin crashes on its first sync".

In singleplayer the integrated server and the client are the same page and the same objects, so
`ServerPlayNetworking.send(player, payload)` and `ClientPlayNetworking.registerGlobalReceiver(type, handler)`
are two ends of one call: the payload is handed to the receiver on the same tick, without being
serialised. That is enough for AppleSkin, whose sync is a loopback by nature — `SyncHandler` walks
the level's players on `END_LEVEL_TICK` and sends each one a payload, `ClientSyncHandler` sets the
local player's saturation from what arrives.

Three rules keep the loopback from being a lie about a network:

- **A copy, not the object.** A packet would be deserialised into a new object, so the receiver
  gets a copy: a mod that mutates its payload after sending cannot watch the receiver's copy change.
- **An unregistered type is refused**, the way the server refuses a payload whose type was never
  registered with `PayloadTypeRegistry`.
- **No receiver is a drop, not an error.** A registered type that nothing listens for is counted
  (`channel.dropped()`) and the send returns false, which is what a network does with an unknown
  payload. A receiver registered twice is refused, because the second would never be called.

And the mode is explicit. `createSurface({ mode: 'remote' })` is a page that is only a client: its
inbound path is `channel.receive(payload)`, and a *server-side* send is refused because the server
is not in this page and nothing here can encode for it:

```
fabricjs: appleskin:saturation was sent from a server that is not in this page —
this runtime has no connection to carry it, and no codec to encode it with
```

That distinction is the whole point of the two modes. Singleplayer: both sides, direct handoff.
Multiplayer: one side, and a payload from a real Eaglercraft server would need the codec decoded
here before it can reach a receiver — which is not written, and is named rather than assumed.

The clock is `ServerTickEvents#END_LEVEL_TICK`, and it is wired rather than asserted:
`installTicks({ patches, names, global })` looks up `net.minecraft.server.level.ServerLevel` and
`tick()V` in the name table, wraps the method the table names, fires the event with the level after
the original runs, and marks the member served. A table without the class, or without the method, is
refused by name — an event nothing fires is exactly the silence this is meant to end. With that
installed, AppleSkin's own loop runs: its `SyncHandler` walks the level's players, its
`ClientSyncHandler` receives, and the HUD's numbers are the game's numbers.

Across the jars in this checkout — Mod Menu, placeholder-api, AppleSkin — 21 members of fabric-api
are named in total: 15 served, 3 pending, 3 refused or not known. Mod Menu alone accounts for eleven:
seven served (`SemanticVersion#parse`, `ModEnvironment#CLIENT`, `ModOrigin$Kind#PATH`,
`CustomValue$CvType#OBJECT` and `#STRING`, the event bus, `FabricLoader`), two pending
(`ClientTickEvents#END_CLIENT_TICK`, `ScreenEvents#AFTER_INIT` — the hook that fires them is named)
and two refused (`Screens#getWidgets`, `KeyMappingHelper#registerKeyMapping` — they hook the game
rather than read a value).

Two consequences worth stating plainly. A mod whose fabric-api use is all init-time
(`FabricLoader`, `EventFactory`, `*Events`) needs no additional work at all. A mod that
registers content (`Registry.register`, `ItemGroupEvents`, `ClientTickEvents` with real
objects) needs those members served *and* the game-side hook they act on; the member table
is what makes the gap countable instead of mysterious.

## Three ways around a call site

A call-site mixin asks for something a wrapper cannot reach: *this* invocation, inside
a method that is already compiled. There is no clever shortcut, and it is worth having
the numbers that say so, because the obvious idea — pre-hook the targets mods use —
does not survive measurement:

- **The tail dominates.** 345 handlers name 288 distinct targets; the top 20 cover 16%.
- **A hook point is one handler.** Across 45 jars: 393 call-site handlers, 372 distinct
  hook points, 1.06 handlers per site. A hook set is a catalogue of mods, not a shortcut.

So the routes are:

| route | how | cost |
|---|---|---|
| **blanket trampolines** | compile every invocation in the game through a dispatcher that can be patched | a dispatch on hot paths — measurable in FPS, likely too much |
| **rewrite before it runs** | build emits instruction spans (`/*@1234*/`); the page splices the handler into the JavaScript text, then evaluates it | bundle size + about a second of parse; no runtime cost, and it is exact |
| **weave at build time** | `tools/eagler-modloader`: real Fabric Loader, real ASM, one client per mod set | 40-60 minutes, and the client is fixed |

The second is the one worth building: it is the only route that is both general and
free at runtime, it reuses the same compiler-patching machinery `names/` already proved
works, and what it covers is decided by the handler's signature rather than by wishful
reading: a wrapper replaces the call, a `CallbackInfo` handler runs before it, and anything
that addresses a different part of the expression is refused by name. The third already exists and is the honest
answer for anything that must have real class transformation.

`loader/hookpoints.js` produces the site list all three routes need:

```
$ node tools/fabricjs/loader/hookpoints.js <folder-of-jars> -o hooks.json
45 jars -> 393 handlers a compiled client cannot honour
372 distinct hook points across 172 classes (1.06 handlers per site)
```

## Call sites, by splicing instead of intercepting

The loader cannot edit a function while it runs, so it edits the client's *text before it
runs*. The build wraps every call expression it emits in a marker pair, and writes down
what each one is:

```
a3.c4(/*@s123*&#47;b,c/*@e123*&#47;)          // the client
123  net.minecraft...TitleScreen.init()V  net.minecraft...PauseScreen.createPauseMenu()V  DYNAMIC  1
```

`loader/spans.js` reads that, finds the call a mixin asked for by `@At(target=...)` and
ordinal, and replaces the marked text with:

```js
$fj(123, a3, [b, c], $f_123)        // $f_123 = function($r,$f0,$f1){return $r.c4($f0,$f1);}
```

which is `@WrapOperation`'s contract exactly: the receiver and the arguments are handed
over as values, evaluated **once**, and the mixin decides whether to call the original.
The closure is hoisted to the top of the script so a hot call site allocates nothing.

The same splice carries the other contract. A handler whose last parameter is a
`CallbackInfo` is an `@Inject` at that call: it runs first, and `cancel()` skips the call
(answering the type's default, or the value a `CallbackInfoReturnable` was given). Handlers
may ask for fewer values than the call offers — `(CallbackInfo ci)` alone is the commonest
cancellable inject there is — so parameters are filled from the instance and then the
arguments, in order, which is Mixin's by-type rule restricted to the values a call site
actually has. References are compared by name except at position 0, where the handler's
declared target class is the instance whatever the callee's declaring class says; that
strictness is what stops `(CallbackInfo, RowHelper)` from being quietly fed a
`LayoutElement`, and what makes the refusal say which types did not line up.

### The other half: wrapping the method

`runtime/patches.js` covers what a splice cannot: `@Inject` at `HEAD`/`RETURN` and `@Overwrite`
address the method, not a call inside it. There is no text to edit, and there does not need to
be — a TeaVM bundle calls a method by looking its alias up on the object, so replacing that
property replaces every call to it, with no dispatcher and no per-call cost beyond the wrapper
a mixin asked for.

```
HEAD     handler runs first; cancelling skips the body
RETURN   the body runs, then the handler, which sees the value in a CallbackInfoReturnable
@Overwrite  the handler is the body
```

The wrapper keeps the original function (never in module scope, so two hooks on one method or a
rebuilt page cannot capture each other's copy), has the same `this`, arguments and return as the
method it replaced, and can be removed — `install()` returns `remove()`. Hooks are applied by
`page.start()`, after the client is up and before any mod entrypoint runs, because the class they
wrap is a property of a bundle that does not exist while `boot()` is deciding.

`runtime/page.js` has one decision procedure per kind — `spliceVerdict()` for calls,
`patches.verdict()` for methods — and both the page and the report use them: `boot()` installs by
them, `loader/contract.js` counts by them. A report that
promises a site the page would refuse is the same failure as a mod that loads and does
nothing, one step earlier. On Mod Menu with a covering sidecar that is **1 spliced of 8**
handlers — the other call-site ones ask for a local (`GridLayout$RowHelper`,
`LocalIntRef`), for the value a following instruction gets (a MixinExtras expression point),
or replace an argument rather than the call.

Two build hooks make this possible, both in TeaVM 0.13.1's AST backend:
`StatementRenderer.visit(InvocationExpr)` says where a call's text begins and ends, and
`MethodBodyRenderer.render(MethodNode, boolean)` says which method it belongs to
(`names/PatchTeaVMSpans.java` + `names/Spans.java`, enabled by `-Dfabricjs.spans`). With
the property absent neither hook does anything.

The build refuses to publish a tabled client with no markers, because the only way that
happens is a later minifier stripping the comments — which would silently break every
call-site mixin. `tests/fabricjs-spans.test.js` proves the splice on real JavaScript:
`this` intact, arguments evaluated once, mixin free to skip or repeat the call, and a
handler with no matching span reported rather than skipped.

## Emitting the code

`loader/emit.js` translates a method into JavaScript, and it is deliberately
client-agnostic: emitted code never names a Minecraft symbol. It calls site functions and
the class carries a table saying what each site is (`{kind, owner, name, desc}`), so a jar
is compiled once and bound to the client it loads against through `names.json`.

```
function () { var L = …, S = []; for (;;) switch (p) {
  case 0: S.push(L[0]); S.push(L[1]); { var b = S.pop(), a = S.pop(); S.push(a + b); } return S.pop();
} }
```

A value stack in an array is not the fastest translation and is not meant to be — it is
the one that is provably the same program. Anything untranslatable throws `EmitRefused`
with the opcode and pc; there are no silent fallbacks.

Site ids are the *jar's*, not the class's, because `bind()` collects every class of a jar
into one `$c`: two classes numbering from zero would both write `$c.s0` and one class's call
would run the other's method. That bug lived here for a while, and only a jar with a second
class that calls out could show it.

Measured on Mod Menu 20.0.3: **526 of 532 methods (99%) translate**, and both mixin classes
translate **completely** — 8 of 8 and 7 of 7. The 6 refusals are all 64-bit arithmetic
(`lsub`, `i2l`, a `long` parameter), which is left out rather than truncated to 32 bits.
Records translate too: `toString`/`hashCode`/`equals` come from the `ObjectMethods` bootstrap
the compiler emits for them, and the printer is byte-identical to the JDK's.

Two things in that 93% are worth naming, because they are not obvious:

- **`invokedynamic` is handled.** A lambda is a captured-argument call to a named method
  and `LambdaMetafactory` says which, so it becomes a site like any other call.
- **String concatenation is handled.** javac does not concatenate; it calls
  `StringConcatFactory` with a recipe. The emitter rebuilds the expression from the recipe,
  which is why `"a" + x` in a mod is not an instant refusal.

Fixtures for the tests are assembled rather than compiled (`loader/assemble.js` builds real
class files), so every emit test also round-trips the decoder.

## Reading the code the jar runs

`loader/bytecode.js` decodes a class file down to instructions with their operands
resolved — a call carries `{ owner, name, desc }`, not a constant pool index — and
`verify()` re-walks every stream to check it consumed exactly `code_length` and that every
branch lands on an instruction start. Measured on the jars in this repo: **193 classes,
1753 methods, 31,582 instructions, no failures, no problems.**

`loader/census.js` says what translating them would cost, which is the only honest way to
pick the emitter's next milestone:

| corpus | opcodes |
|---|---|
| Mod Menu's title-screen mixin | **41** |
| Mod Menu's pause-screen mixin | 24 |
| every jar in `mods/` | **152** |

The gap is the tail — long/double arithmetic, switch tables, string/array juggling — and
none of it is needed to run the thing we actually want to run first. `invokedynamic` *is*
in the 41, because Mod Menu uses lambdas, so lambda metafactory has to be in the first cut
rather than a later one.

## The pipeline: a jar in, something that runs

`runtime/index.js` is the spine — three jobs kept separate, in this order:

```
load(files, { client, names, global })   mod.js reads the mod, emit.js translates it, bind.js joins it
run()                            the entrypoints are called, each handed an API object
```

`bind.js` is where the mod's Java meets the page's JavaScript, and the only place that
knows about both. It takes `{kind, owner, name, desc}` from the emitter, the aliases from
`names.json`, and a client adapter, and produces callables. Three rules hold it together:

- **the jar's own classes bind to itself** — a mod's own methods and fields are JavaScript
  properties on its own objects, not client symbols;
- **`java.lang` is mapped, not stubbed** — `Object.<init>`, `equals`, `hashCode`,
  `String.length`, `Integer.valueOf` and friends go to their JavaScript equivalents, because
  otherwise no constructor could ever run;
- **anything else that cannot be bound is a named refusal** — never an `undefined` a mod
  would call. `strict` turns the first one into a thrown error naming the symbol.

### What a TeaVM object actually is

The adapter that hands `bind.js` a client lives in `runtime/receiver.js`, and it is the file
to correct when a real build disagrees with it. Two facts it is built on, both recorded by
the build rather than assumed:

- **methods are named per descriptor, program-wide.** TeaVM gives `method_1551()V` one
  JavaScript name for the whole bundle, because a call is resolved by looking that name up on
  the receiver. So one table entry serves every owner, an inherited method is found by the
  prototype chain, and an *interface* call cannot be checked against a class object at all —
  nothing is emitted for an interface, so it is checked at the call instead.
- **fields live on the instance, not on the prototype.** Reading `Owner.prototype[a]` answers
  `undefined` and looks like a working call until a mod multiplies by it. Statics live on the
  class object, keyed by owner and name.

Everything that cannot be resolved is recorded as a named miss and answered with `null`; a
call on `null`, or on an object without the property, throws with the symbol in the message.
`load(files, { global, names })` builds this adapter itself when a caller has a window and a
table but no adapter, so `page.boot` can be handed what the launcher actually has.

The API a mod is handed is deliberately small, and ours: `api.mod` (its own metadata),
`api.log`, `api.events.on`, `api.client`. That is what a Fabric initialiser gets, minus the
object model we cannot honestly provide yet.

Tested end to end on an assembled mod — matching jar bytes, `fabric.mod.json` and all:
read, translated, bound, constructed, initialised, its own field incremented, and its one
call into the client arriving through the name table.

## Running it

Dispatch **build-fabricjs** with the workspace repo and commit. `client_id` and `mc_version`
label the result; `publish` puts the HTML and `names.json` on a release, which is the only form
the launcher can read without a token. Adding the result to `versions-data.js` is a one-line
catalogue entry once there is a build to point at.

TeaVM 0.13.1 is the version both `build-client.yml` builds use; the patcher refuses a class it
does not recognise rather than guessing, so a toolchain bump stops the build in the first
minute instead of an hour in.
