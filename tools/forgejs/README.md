# forgejs — running real Forge jars, dynamically, in the page

The goal, stated so it can be checked: **pick Forge jars in the launcher, and
they run — the jar's own code, not a reimplementation of what the jar does.**
No baked client per modpack, no per-mod hand-writing.

## Why this shape

Three routes were on the table:

| route | what it is | why not |
|---|---|---|
| JVM in the browser (CheerpJ-style) | run real Java Forge | a JVM draws nothing: LWJGL2 is native code over OpenGL, so this needs LWJGL → WebGL, which is the largest single thing Eaglercraft already did. You would rebuild the renderer bridge to run the game you already have running. |
| Forge + TeaVM, built ahead of time | compile Forge-patched MC to JS | real Forge, real ASM — but it produces a *fixed* client build per modpack. Mods cannot be chosen at runtime. That is the thing being ruled out. |
| Forge-in-JS with stubs | translate jars, stub what is missing | this is the failure mode to avoid: a stub returns `undefined`, the mod "loads", behaves wrong, and nobody knows why. |

What this does instead: **bind, don't pretend.** Every symbol a jar references
must resolve to something real — either a class of the live client (through
`ModAPI.reflect`, which exposes real constructors, methods, static fields and
subclassing; `mods/Duck` already subclasses `EntityAnimal` and registers a
renderer with it) or an implementation of the Forge API whose semantics are
ported from Forge's own source. Anything unresolved is a **hard failure for that
jar, with the symbol named**. Nothing is silently skipped, because a silently
skipped symbol is how a port becomes a lie.

The one genuine boundary: **coremods**. A jar whose `FMLCorePlugin` / mixin
config patches Minecraft's own bytecode cannot be supported by binding — there
is no bytecode to rewrite at the point we run. Those jars are detected and
refused **by name**, before anything else happens.

## Status

| # | milestone | state |
|---|---|---|
| 1 | jar → contract: parse every class in the page, list `@Mod`, phases, handlers, every Forge and Minecraft symbol, assets, coremod markers | **done** (30 checks, `test/run.js`) |
| 2 | Forge core in JS: `EventBus` (priorities, cancelable, `receiveCanceled`), loader phases, `@Mod`/`@Instance`/`@SidedProxy`, `Configuration`, `Loader` | next |
| 3 | binding layer: symbol → real client class or Forge implementation, hard fail otherwise; wired to `ModAPI.reflect` in the page | |
| 4 | emitter: the jar's own bytecode → JS classes (a class loader, not a `mod.js` scaffold — this is the part `tools/mod2efi` does not do) | |
| 5 | **AppleSkin runs**: 9 handlers, HUD overlay + tooltip, hunger read from the client's real `FoodStats` | |
| 6 | content mods: `GameRegistry`/`ForgeRegistries` + the jar's own `assets/` models and textures into the client's model loader | |
| 7 | site: choose jars in the launcher, see the contract, mount the loader | |

Out of scope by nature, not by laziness: coremods/ASM/mixins, shaders and
OptiFine-style renderers, anything that needs Forge's patched-binary Minecraft
where the client has a different compiled shape (reported per symbol, never
guessed).

## What milestone 1 already says about a real jar

`node tools/forgejs/inspect.js AppleSkin-mc1.12-1.0.14.jar`:

```
mod: appleskin "" 1.0.14  @ squeek.appleskin.AppleSkin
classes: 22
phases: preInit(preInit), init(init)
@SubscribeEvent handlers: 9
  HUDOverlayHandler#onClientTick  <- TickEvent$ClientTickEvent
  HUDOverlayHandler#onPreRender   <- RenderGameOverlayEvent$Pre  priority LOW
  TooltipOverlayHandler#onRenderTooltip <- RenderTooltipEvent$PostText
  ...
Forge API symbols: 29      Minecraft symbols: 20
coremod: no
verdict: needs-forge-runtime — 29 Forge API symbols to provide, 20 Minecraft symbols to bind
```

That list is the work order for milestones 2 and 3 — not a guess about what
AppleSkin needs, but what its bytecode names.

## Files

- `bytes.js` — Buffer-shaped reads over a `Uint8Array`, so `mod2efi/lib/classfile.js`
  is reused unchanged in the page (no forked parser; the `subarray`-must-stay-
  adapted bug is covered by a test).
- `contract.js` — jar files (`Map<name, Uint8Array>`, exactly what `packs.js`
  produces from `DecompressionStream`) → the contract. Optional `resolve(name)`
  callback turns it into pass/fail against the live client.
- `inspect.js` — Node CLI wrapper.
- `test/run.js` — runs the whole thing in a sandbox with **no Buffer, no process,
  no require**, on the real AppleSkin jar. That is the page constraint, enforced.
