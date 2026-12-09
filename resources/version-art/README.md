# Version artwork

Backdrops for the home screen: the big hero image behind the version title,
and the thumbnails in the bottom version row. Both use the same file.

## Naming convention

```
resources/version-art/<version-id>.jpg
```

`<version-id>` is the **exact folder name inside `game/`** — the same id used
in `versions-data.js` (the first argument of the old `selectVersion(...)` calls).

Examples:

| Version | File |
| --- | --- |
| 26.3 (WASM) | `26.3-wasm.jpg` |
| 26.2 (WASM) | `26.2-wasm.jpg` |
| 1.21.11 | `1.21.11.jpg` |
| 1.8.8 (WASM) | `1.8.8-wasm.jpg` |
| Beta 1.9 | `beta-1.9.jpg` |
| Classic 0.0.11a | `classic-0.0.11a-wasm.jpg` |

Rules:

- lowercase, exactly as the folder name — no spaces, no extra words.
- **`.jpg` only** (the loader asks for `.jpg`; `.png` will not be picked up).
- one file per version; wasm and non-wasm builds are separate ids.

## Fallback

`_default.jpg` (the dirt-block texture) is shown behind the hero title when a
version has no artwork yet — replace it with any other 16:9 image if you want a
different placeholder. Tiles without artwork fall back to the plain gradient
tile, so the row still looks intentional while you fill the folder in.

## Recommended specs

- 1920×1080 or wider, 16:9 (hero is `object-fit: cover`, so keep the subject
  right of centre — the left third is covered by the title and the dark scrim).
- export as JPEG, quality ~82, aim for **under 400 KB** per image.
- no text or logos baked into the image.
