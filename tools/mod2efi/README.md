# mod2efi

Turns a **Fabric or Forge mod jar** into an **EFI (EaglerForge ModAPI) port
scaffold**: it reads the jar, works out what the mod patches or listens to, and
writes the three files a port needs. Forge 1.12.2 (`mcmod.info` + `@Mod`) and
1.13+ (`mods.toml`) both go through the same path.

```sh
node tools/mod2efi/cli.js ~/Downloads/AppleSkin-mc1.12.2-1.0.4.jar
```

```
  AppleSkin
  forge mod, 41 classes, 0 mixin classes
  verdict: ASSISTED
  events: drawhud, update, bootstrap, player
  cautions: raw-opengl, textures

  wrote mod2efi-appleskin/mod.js
        mod2efi-appleskin/report.md
        mod2efi-appleskin/port-brief.md
```

| flag | what it does |
|---|---|
| `--out DIR` | where to write (default `mod2efi-<mod id>`) |
| `--json` | machine-readable analysis on stdout, no files |
| `--quiet` | no console summary |

## How much is translated

The translator is a stack machine in JS — one `switch (pc)` case per bytecode
instruction, which is what the JVM executes anyway — so control flow survives
exactly. It covers: constants, locals, field and static access, int/float
arithmetic and conversions, comparisons and branches, `pop`/`dup`, and every
`invoke*`.

`new` and `tableswitch`/`lookupswitch` are in too: a `new X()` becomes a marker
that the constructor call fills in, so `new StringBuilder().append(…).toString()`
works as written.

`ifnull`/`ifnonnull` are branch targets like any other now (they used to fall
through to `default`, which silently ended the handler — the reason converted
mods "did nothing").

It refuses, per method, rather than emitting half-right code: arrays,
`invokedynamic` (lambdas, string templates), exceptions/`athrow`,
`monitorenter`, long/double constants. A method using any of them keeps its TODO
and the report says which instruction stopped it. Nothing is invented to fill a
gap.

The report tells you the score — `handler bodies | 4 of 9 translated` — and lists
exactly which calls are left to wire.

## What runs, and where

A converted mod is not a scaffold with TODOs in it any more:

- **the mod's own methods are translated too**, not just the entry points, and
  calls between them stay inside the mod (`OWN["class#method"]`). Config,
  helpers and drawing code are the same translated JS as the handlers.
- **`<clinit>` runs at bootstrap**, so static config flags and formatters are
  initialised before the first handler.
- **drawing events get a real listener.** There is no `drawhud` event, so the
  HUD bodies are driven from `frame` and paint on an overlay canvas
  (`Overlay.fill` / `.text`). Forge's `drawTexturedModalRect`, `drawString`,
  `GlStateManager.color` and the rest are routed there by name.
- **a Java standard library ships in the bridge**: `StringBuilder`,
  `ArrayList`, `HashMap`, `Math`, `Float`, `Integer`, `String`, `Random`,
  `System`, `DecimalFormat`. No reflect needed for pure-Java code.
- **compiled names are mapped.** A 1.12.2 jar calls `func_73729_b`, not
  `drawTexturedModalRect`; `ALIAS` turns the srg name into the readable one
  before any lookup, so both spellings land on the same draw call.
- **arrays work**: `newarray`/`anewarray`, `*aload`/`*astore`, `arraylength` —
  and `iinc` targets the local slot it names (it used to decode as one packed
  number, so `iinc 13, 36` became `l3364`, which is an infinite loop in any
  loop that counts).
- **Forge event shims**: `getType()`, `getPhase()`, `getResolution()`,
  `getEntity()`, `isCanceled()`, and the `ElementType`/`Phase`/`Side` enums
  compare the way the bytecode expects.

## The decoder is checked against real jars, not just fixtures

Fixtures only cover bytecode someone thought to write. The instruction walker is
also run over a corpus of real javac output — 9,552 classes, 73,354 methods,
2,081,385 instructions (`vnu.jar`, shipped on npm) — and that corpus found a bug
fixtures could never have found:

**The length table was a `Uint8Array`.** Its variable-length markers were `-1`
(tableswitch, lookupswitch) and `-2` (wide). A `Uint8Array` stores those as
`255` and `254`, so every switch and every wide local was decoded as a
255-byte "instruction", the walk skipped past the real code, and the garbage it
resumed on produced symbol operands pointing at random constant pool entries.
The symptom was a `TypeError` deep in the translator — and, in a mod, silently
missing behaviour. It is an `Int16Array` now. On the same corpus: **3,741
desyncs and 125 unresolvable symbols before, zero of both after.**

Two more things came out of that corpus: `lushr` and `goto_w` were missing, and
`ldc2_w` (which carries longs and doubles) had its value thrown away at the
constant pool. Methods that only failed on those now translate.

Current corpus coverage: **86.8% of methods translate**; what is left is
`athrow`/try-catch (10.6%), `invokedynamic` (1.8%, lambdas and string concat),
and `jsr` (39 methods, pre-Java-6 subroutines).

On the WorldEdit jar in this repo (`worldedit-forge-mc1.12.2-6.1.10-dist.jar`):
975 classes, 5,482 methods, decode clean, **92.4% of methods translated**, and
the only reason left is `athrow`. Run the same measurement on any jar with:

```
node tools/mod2efi/audit.js <jar>
```

It exits non-zero when the *tool* has a bug (a class that will not parse, a walk
that desyncs, a translator crash) as opposed to a feature the jar uses that is
not implemented yet. Those are two different problems and the audit keeps them
apart: the first is something to fix here, the second is on the roadmap below.

### When something does desync

The decoder now checks its own invariants — every branch and switch target has
to land on an instruction boundary, no reserved opcodes, the walk has to end
exactly at the end of the code array. `report.md` gets a
"Bytecode that did not decode cleanly" section with the class, method, pc and the
eight bytes at that point, and `report.md` also lists converter errors
separately from missing features: one is a bug to report, the other is a
roadmap item.

## Also covered now

- `tableswitch` / `lookupswitch`, `wide` loads, stores and `iinc` (16-bit slots)
- `ldc2_w`, the whole `dup*` family, `lushr`, `goto_w`
- multi-dimensional `new int[a][b]` — nested arrays, built by `MULTINEWARRAY`
- `monitorenter` / `monitorexit` are no-ops: every body runs on the client's one
  game thread, so a monitor can never be contended.

## Why a converted HUD can load, join a world, and draw nothing

AppleSkin's HUD bodies all start the same way:

```java
if (event.getType() == ElementType.FOOD) { ...draw the bars... }
```

`ElementType` lives in `RenderGameOverlayEvent$ElementType`, so the compiled
constant is the static `...RenderGameOverlayEvent$ElementType.FOOD`. The runtime
resolved enum owners by taking the segment before the last dot — which is
`RenderGameOverlayEvent$ElementType`, not `ElementType` — so the static was
`undefined`, `undefined !== "FOOD"` was always true, and **every drawing body
returned before drawing**. No exception, no console output, nothing on screen.
The owner is now reduced to its simple name first, so the enum constants match
the same string `getType()` returns.

The same kind of silence comes out of a call that resolves to nothing: an
unmapped `getStringWidth` returns `undefined`, the caller computes `NaN`, and
`fillRect(NaN, …)` draws nothing. Two things now prevent that:

- `HOST` — probes the client host provides but no Java class owns
  (`Keyboard.isKeyDown`, `Mouse.isButtonDown`) answer the safe value instead of
  `undefined`.
- unmapped `GlStateManager` / `RenderHelper` / `RenderSystem` / `OpenGlHelper`
  calls are silent no-ops: the overlay canvas does not share GL state, so there
  is nothing for them to do, and a body that brackets its drawing with
  push/pop should not fail on the ones nobody has had reason to name.

Sprite-based drawing still becomes a flat rectangle: a texture blit is mapped to
`Overlay.fill` in the colour the body last set, so a converted HUD shows bars
where the original showed icons. Positions come from the overlay canvas in
pixels, not from the game's scaled GUI resolution.

## What this client can and cannot provide

The 1.12.2 client in this repo is a single 20 MB `index.html` compiled and
obfuscated: almost every class and field name is gone. Two consequences, both
measured rather than assumed:

**Event listeners run inside the client's tick.** `ModAPI.events.callEvent` has
no try/catch of its own and is called from the wrapped `Minecraft.runTick`, so
anything that throws out of a `frame` listener aborts the tick — the game stops
advancing and the loading screen never finishes. The emitted listener is
therefore enclosed end to end, and stops drawing for the rest of a frame that
has already cost 8 ms.

**Do not conclude anything from grepping the bundle.** An earlier version of
this file claimed hunger was unreachable because `FoodStats`, `foodLevel`,
`hunger`, `saturation` and `exhaustion` occur zero times in `index.html`. That
was wrong. Run inside the client, `mods/Probe` reports:

    class net.minecraft.util.FoodStats : FOUND (6 methods)
    class net.minecraft.client.settings.KeyBinding : FOUND (7 methods)

The compiled names live in a metadata block that the runtime decodes, so a
symbol that appears zero times as text can still resolve — `ItemStack` and
`stackTagCompound` show zero occurrences too, and both work. Only a bad
*class id* makes a lookup miss (the pre-world probe failed on
`net.minecraft.entity.player.EntityPlayerSP`, which is genuinely absent).

Consequence: part of the AppleSkin port is open again, not closed — the work
is to map onto `FoodStats`'s six methods, not to prove hunger impossible. What
the runtime can do when a lookup really does miss is say so plainly:

    [mod] unresolved: net.minecraft.util.FoodStats#func_75116_a
          — this client exposes no class net.minecraft.util.FoodStats

Three distinct reasons are now reported separately, because they need different
answers: *no such class* (the client cannot supply it), *no such method* (the
class exists, the name is wrong — fix the mapping), and *null receiver* (a field
was never set — the mod's own state is incomplete).

## A bad body cannot take the client down

Each body runs inside the client's frame loop, so a body that never terminates
does not fail — it freezes the game, and a frozen frame loop is what makes this
client report a stuck `WORLD_LOADING` server state. Two guards now:

- every translated loop counts its steps and throws
  (`a loop in this body did not terminate`) instead of spinning.
- every listener body and every init handler is wrapped: one throwing body is
  reported once and skipped, and the rest of the mod keeps running.

The generated file is stamped (`build 2026-12-09-3`). If the stamp is older
than the converter you ran, the file is stale — regenerate it before reporting
a bug against the output.

## Where it is going

The target is that a converted mod is functional, not a scaffold. Still missing:

- `invokedynamic` — lambdas and string templates
- exceptions: `athrow` and the `try`/`catch` table
- `long`/`double` constants (`ldc2_w`), `monitorenter`, `jsr`

Each of those currently costs one method, not the whole mod, and the report says
which one.

## What it does *not* do

**It does not run the jar, and it cannot.** A mod jar is Java bytecode, plus
mixin patches (Fabric, or Forge with Sponge Mixin) or Forge event handlers. EFI clients are TeaVM-compiled
*JavaScript*, so there is no JVM and no `.class` loading at runtime. Any tool
that claims to "load" a jar into the browser client is either running a JVM or
lying.

What actually works is a **port**: the mod's behaviour rewritten against the
ModAPI. mod2efi does as much of that as can be done mechanically — including
translating the handlers' actual bytecode into JavaScript:


- reads `fabric.mod.json`, `mcmod.info`, `META-INF/mods.toml`, the jar manifest,
  or the `@Mod` annotation itself (name, version, authors, MC version, deps)
- finds Forge `@SubscribeEvent` handlers, their event classes and priorities, and
  `@Mod.EventHandler` init phases (preInit / init / postInit)
- parses every class file: `@Mixin` targets, `@Inject` / `@Redirect` /
  `@ModifyArg` / `@ModifyVariable` / `@ModifyConstant` / `@Overwrite`, and each
  `@At` with its `method` / `target`
- walks the bytecode for every `net.minecraft…` / `com.mojang…` member the mod
  touches, so you can see its real surface
- decides which EFI events the patches line up with (`update`, `drawhud`, `key`,
  `sendchatmessage`, `packet`) and writes a handler for each
- **translates handler bodies** from bytecode into JS (arithmetic, locals,
  fields, if/goto/loops, calls), so the mod's own logic is already there
- puts every call the Java made into Minecraft in one `WIRING` table, so the
  port has one obvious place to fill in instead of guesses scattered around
- flags what has no equivalent: ASM coremods (`IFMLLoadingPlugin`,
  `IClassTransformer`, manifest `FMLCorePlugin`), access transformers and access
  wideners, `@Overwrite`, server-only code
- lists the things that are work but not dead ends as **cautions**: raw
  `org.lwjgl` GL, custom textures, custom packet channels, Forge config GUIs

## What the client actually has

The EFI builds in this repo (`game/efi-1.12.2`, `game/efi-1.8.8`) register
exactly these names:

```
bootstrap  frame  load  processcommand  receivechatmessage  sendchatmessage
serverstart  serverstop  tick  update          (+ render, dispatched by patchers)
```

`ModAPI.addEventListener()` throws `[ModAPI] This event does not exist!` for
anything else, and that kills the rest of the mod at load — so the scaffold only
ever registers names from that list. Anything a Fabric/Forge mod wanted that has
no event here (`drawhud`, `key`, `packet`) is written out as a hook instruction
instead of a listener. In practice that means **HUD overlays are DOM**, not GL —
see [HUD-DRAWING.md](HUD-DRAWING.md).

## Event mapping

| Java | EFI event |
|---|---|
| `TickEvent.ClientTickEvent`, `@Inject tick/onUpdate` | `update` |
| `RenderGameOverlayEvent.*` | **no event** — draw a DOM overlay |
| `InputEvent.KeyInputEvent` | **no event** — hook or poll the keyboard |
| `RenderWorldLastEvent` | `frame` |
| `ClientChatEvent` | `sendchatmessage` |
| `PacketEvent.*` | **no event** — `ModAPI.network` sends, chat events observe |
| `@Mod.EventHandler` preInit/init/postInit | `bootstrap` |
| `RenderTooltipEvent`, GUI/screen hooks, registry events | no direct match — kept as a TODO block with a note |

Mixin injections are mapped the same way, from the method they patch
(`tick` → `update`, `render`/`draw` → `drawhud`, `key`/`input` → `key`, …).

## Keys: there is no key event — listen to the DOM

`InputEvent.KeyInputEvent` has no EFI event behind it, so `addEventListener("key", …)`
registers a listener that is never called. Keys arrive where a browser delivers
them, and mods run in the page:

```js
document.addEventListener("keydown", function (e) {
    if (e.code !== "KeyV" || e.repeat) return;
    if (ModAPI.mcinstance.$currentScreen !== null) return;   // chat / inventory / menu
    toggle();
}, true);                                                   // capture: run first
```

`mods/Jetpack` (`event.key.toLowerCase() === "h"`) and `mods/JumpBoost`
(`event.code == "Space"` + the `$currentScreen` guard) already work this way on
this client. Two guards matter:

* `ModAPI.mcinstance.$currentScreen === null` in the world, non-null whenever a
  GUI is up. Without it, typing a "v" in chat zooms the world.
* a DOM `<input>` may have focus (mods/Music, mods/Recipe add fields) — skip when
  `document.activeElement` is one.

`mods/Zoom/mod.js` is the worked example: V toggles `GameSettings#fovSetting`
(70 → 25), the previous value is restored exactly, and the key lives in one
constant so a settings layer can rebind it later.

**The method-hook route was tried first and does not deliver keys here.** The
client does export `nmcs_KeyBinding_setKeyBindState` — `ModAPI.hooks.methods`
is keyed by the client's own mangling (every package component cut to its first
letter), and `mods/NoParticles` replaces entries that way successfully — but on
a real V press the replacement was never called, and the console said nothing at
all. It survives in `mods/Zoom` as a fallback for other builds, and the probe
lists the hook table so the question is cheap to re-ask.

Three rules that came out of getting this wrong:

* never drive the client tick from a timer (`setTimeout` → `ModAPI.onUpdate()`
  kills singleplayer world load — measured, not guessed);
* arm exactly **one** key path: two live paths toggle twice per press;
* a keybinding's own `pressed` flag can be *polled* from `update`, but only as a
  last resort: it requires borrowing a real binding, so the mod steals that key.

## Verdicts

| verdict | meaning |
|---|---|
| `scaffold` | events + state only — the generated `mod.js` is most of the job |
| `assisted` | mixins or Forge handlers exist; each body has to be written in JS, but nothing blocks it |
| `manual` | a blocker is present (coremod, access transformer, `@Overwrite`, server-only); the port needs a different design |

A **blocker** means "this cannot be ported as written". A **caution** means
"this is where the work is" — GL drawing, textures and packet channels are
normal in a 1.12.2 mod and do not by themselves make a port hopeless.

## The workflow

1. `node tools/mod2efi/cli.js pack.jar`
2. Open `mod.js`. The bodies under `translated from …` are the mod's real code,
   and they reach the game through the runtime bridge — `CALL` / `GET` / `SET` /
   `NEWINST` resolve against `ModAPI.reflect` by class name and short member
   name, so a port often runs without editing anything.
3. If a call resolves to the wrong thing (or the client's reflect cannot see
   it), pin it in `WIRING`. `report.md` lists every call with its signature.
4. Anything still marked `TODO` is a body the translator refused; `report.md`
   says which instruction stopped it.
5. Install it: `mods/<id>/mod.js`, then enable it in the EFI mod menu.

## Limits worth knowing

- Fields are read as names only; the JVM's `field_XXXXX` / `func_XXXXX` names in
  obfuscated builds are reported, not resolved to readable names (1.12.2 jars are
  usually MCP-named, so in practice they read `foodStats`, `tickCounter`, …).
- Forge handlers are found by annotation. A listener registered by hand through
  `MinecraftForge.EVENT_BUS.register(...)` is reported as a caution, but its
  handler bodies are only visible if they carry `@SubscribeEvent`.
- Kotlin/Scala/etc. mods decompile to the same bytecode, so the analysis is fine;
  only the port gets harder.
- Anything that needs reflection, ASM-generated classes, or a custom renderer
  ends up `manual`, which is the honest answer rather than a broken import.
- `@ObjectHolder`, `@Config` values and FML inter-mod communication are read for
  metadata only; the behaviour behind them still has to be written by hand.
- 1.7.10-style `cpw.mods.fml` jars are not covered — the analyzer looks for
  `net.minecraftforge.fml`. They still parse as generic jars (classes + surface).

## Tests

```sh
node tools/mod2efi/test/run.js      # builds real class files + jars (Fabric and Forge), then ports them
```
