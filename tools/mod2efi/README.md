# mod2efi

Turns a **Fabric/Forge mod jar** into an **EFI (EaglerForge ModAPI) port scaffold**:
it reads the jar, works out what the mod patches, and writes the three files a
port needs.

```sh
node tools/mod2efi/cli.js ~/Downloads/zoom-2.1.jar
```

```
  Zoom Mod
  fabric mod, 14 classes, 2 mixin classes
  verdict: ASSISTED
  events: update, drawhud, key

  wrote mod2efi-zoom/mod.js
        mod2efi-zoom/report.md
        mod2efi-zoom/port-brief.md
```

| flag | what it does |
|---|---|
| `--out DIR` | where to write (default `mod2efi-<mod id>`) |
| `--json` | machine-readable analysis on stdout, no files |
| `--quiet` | no console summary |

## What it does *not* do

**It does not run the jar, and it cannot.** A Fabric mod is Java bytecode plus
mixin patches against Minecraft classes. EFI clients are TeaVM-compiled
*JavaScript*, so there is no JVM and no `.class` loading at runtime. Any tool
that claims to "load" a jar into the browser client is either running a JVM or
lying.

What actually works is a **port**: the mod's behaviour rewritten against the
ModAPI. mod2efi does the mechanical half of that:

- reads `fabric.mod.json` / `mcmod.info` (name, version, authors, mixin configs)
- parses every class file: `@Mixin` targets, `@Inject` / `@Redirect` /
  `@ModifyArg` / `@ModifyVariable` / `@ModifyConstant` / `@Overwrite`, and each
  `@At` with its `method` / `target`
- walks the bytecode for every `net.minecraft…` / `com.mojang…` member the mod
  touches, so you can see its real surface
- decides which EFI events the patches line up with (`update`, `drawhud`, `key`,
  `sendchatmessage`, `packet`) and writes a handler for each
- flags what has no equivalent: `@Overwrite`, raw `org.lwjgl` GL calls, access
  wideners, server-only mixins

## Verdicts

| verdict | meaning |
|---|---|
| `scaffold` | events + state only — the generated `mod.js` is most of the job |
| `assisted` | mixins exist; each body has to be written in JS, but nothing blocks it |
| `manual` | a blocker is present; the port needs a different design |

## The workflow

1. `node tools/mod2efi/cli.js pack.jar`
2. Read `report.md` — the mixin table is the actual work list.
3. Fill the TODOs in `mod.js` (or hand `port-brief.md` to whoever/whatever writes
   the port; it carries the ModAPI cheatsheet and the rules).
4. Install it: `mods/<id>/mod.js`, then enable it in the EFI mod menu.

## Limits worth knowing

- Fields are read as names only; the JVM's `field_XXXXX` / `func_XXXXX` names in
  obfuscated builds are reported, not resolved to readable names.
- Kotlin/Scala/etc. mods decompile to the same bytecode, so the analysis is fine;
  only the port gets harder.
- Anything that needs reflection, ASM-generated classes, or a custom renderer
  ends up `manual`, which is the honest answer rather than a broken import.
- Forge mods (`mcmod.info`, `META-INF/mods.toml`) are read for metadata; Forge
  event handlers are not detected yet — they show up as `scaffold` or `assisted`
  and the report lists the events to pick.

## Tests

```sh
node tools/mod2efi/test/run.js      # builds real class files + a jar, then ports them
```
