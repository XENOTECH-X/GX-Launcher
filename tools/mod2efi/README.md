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

## What it does *not* do

**It does not run the jar, and it cannot.** A mod jar is Java bytecode, plus
mixin patches (Fabric, or Forge with Sponge Mixin) or Forge event handlers. EFI clients are TeaVM-compiled
*JavaScript*, so there is no JVM and no `.class` loading at runtime. Any tool
that claims to "load" a jar into the browser client is either running a JVM or
lying.

What actually works is a **port**: the mod's behaviour rewritten against the
ModAPI. mod2efi does the mechanical half of that:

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
2. Read `report.md` — the mixin table is the actual work list.
3. Fill the TODOs in `mod.js` (or hand `port-brief.md` to whoever/whatever writes
   the port; it carries the ModAPI cheatsheet and the rules).
4. Install it: `mods/<id>/mod.js`, then enable it in the EFI mod menu.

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
