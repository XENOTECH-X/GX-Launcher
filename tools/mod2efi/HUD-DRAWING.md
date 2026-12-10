# Drawing on the HUD without breaking it

Most ported overlay mods fail the same way: they draw, and then **the food bar,
the health bar and the inventory icons turn black**. That is not a rendering
bug in the client — it is the port leaving the GL state changed.

## Why

Minecraft does not query GL. It keeps a copy of the state in
`net.minecraft.client.renderer.GlStateManager` and only issues a driver call
when its copy changes. So:

```js
GL11.glColor4f(0.0, 0.0, 0.0, 1.0);   // driver now draws black
```

…leaves `GlStateManager` still believing the colour is white. The next thing the
client draws — hunger icons, hearts, the hotbar, the inventory — goes through
that stale copy, gets tinted black, and you see black rectangles in exactly the
places the vanilla HUD is.

It gets worse if blending is left on: black + alpha means the sprite is drawn
invisible-then-black, so items look like solid blocks.

Same story for `glEnable(GL_BLEND)`, `glDisable(GL_TEXTURE_2D)`,
`glBindTexture`, and `glColorMask`.

## The fix

Two rules:

1. Put the state back yourself, around every draw.
2. Tell `GlStateManager` what the state is now, because its copy is now wrong.

The scaffold emits a `Draw` helper that does both:

```js
Draw.overlay(function () {
    GS.enableBlend.method();
    GL.glColor4f.method(0.0, 0.0, 0.0, 0.5);   // a saturation bar, say
    // … draw …
});
// from here on the colour is white, blending is off and texture is on again,
// and GlStateManager has been told the same thing.
```

`glPushAttrib(GL_ALL_ATTRIB_BITS)` / `glPopAttrib()` restores the driver state;
`GlStateManager.color(1,1,1,1)` + `enableTexture2D()` + `disableBlend()` puts
the cache back in step. The `finally` in the helper means a throw inside the
draw cannot poison the frame.

### Before any textured sprite

```js
Draw.white();                        // colour must be white or the sprite is black
GL.glBindTexture.method(GL_TEXTURE_2D, textureId);
```

A texture drawn with the colour still black is drawn black. That is the second
most common cause of "my icons are solid blocks".

### Check the shape of the API for your build

The helper assumes what the mods in this repo use:

```js
ModAPI.reflect.getClassById("org.lwjgl.opengl.GL11").staticMethods.glEnable.method(3042);
```

If a build exposes them differently you will get a `TypeError` at load. Dump it
once instead of guessing:

```js
console.log(Object.keys(ModAPI.reflect.getClassById("org.lwjgl.opengl.GL11").staticMethods));
```

`Draw.overlay()` already tolerates a missing class (it no-ops), but a wrong
*method shape* it cannot guess.

## The alternative that cannot break anything

If the overlay is text or a rectangle, do not use GL at all — draw DOM:

```js
ModAPI.addEventListener("drawhud", function () {
    var scale = ModAPI.reflect.getClassById("net.minecraft.client.gui.ScaledResolution")
        .constructors.find(c => c.length === 1) /* …or just use a fixed position */;
    if (!window.__skinHud) {
        window.__skinHud = Object.assign(document.createElement("div"), {
            style: "position:fixed;right:8px;bottom:8px;font:bold 12px monospace;"
                 + "color:#fff;text-shadow:1px 1px 0 #000;pointer-events:none;z-index:10"
        });
        document.body.appendChild(window.__skinHud);
    }
    window.__skinHud.textContent = "SAT " + saturation;
});
```

A `div` cannot corrupt GL state, cannot be black-tinted, and survives
resolution changes. For a mod whose whole job is "show me a number", this is the
port.

## Checklist when the HUD goes black

| what you see | what it is |
|---|---|
| everything after the overlay draws black | colour left at black → `GlStateManager.color(1,1,1,1)` in a `finally` |
| sprites invisible, then solid black | blending left enabled → `GlStateManager.disableBlend()` |
| sprites render as flat colour blocks | texture unbound or colour not white → `Draw.white()` + `glBindTexture` |
| only the overlay area is black | the port is drawing a background rect there — the HUD already has one, drop it |
| black after a crash inside the handler | the draw is not inside `try/finally` → use `Draw.overlay()` |

## For AppleSkin specifically

Its 1.12.2 HUD overlay does four things, and only one of them needs GL:

- **hunger/saturation numbers** — text; DOM or `FontRenderer`, no state issues
- **flashing hunger bar when saturation is 0** — draws the hunger icons again
  with a tint; must reset colour afterwards
- **tooltip additions** (`RenderTooltipEvent$PostText`) — no EFI event; draw it
  in `drawhud` at the cursor position instead
- **saturation sync over the network** — needs a server that speaks the same
  channel; drop it in a browser client and read saturation from
  `ModAPI.player.foodStats` locally
