# S4 · Dynamic text cost

**Decision: GO for glyph-atlas text, isolated in its own render group.** Goal ([09 § 9.4](../../Docs/spec/09-architecture.md#94-rendering-architecture)): a 4-digit readout update costs ≤ 0.2 ms per frame. Met at **0.18 ms**, but only when the changing text is in its own Pixi render group. In a realistic scene without that isolation, it costs **2.5 ms**.

Code: [`src/s4-text.ts`](../src/s4-text.ts). Raw results: [`results/2026-12-10-win11-uhd630/`](results/2026-12-10-win11-uhd630/README.md).

## Setup

20 readouts of 4-digit numbers at 96 px, 1280×720. Every update shows a new value, so no cache can help.

- `Text`: Pixi draws the text onto a 2D canvas and uploads it as a texture.
- `BitmapText`: glyphs come from an atlas built once (`BitmapFont.install`), so an update only rebuilds quads.

Times are CPU + GPU per frame (GPU-synced), p50, in ms. Two runs; ranges show run-to-run spread.

## Results

| Case                                                        | Canvas `Text` | Glyph-atlas `BitmapText` |
| ----------------------------------------------------------- | ------------- | ------------------------ |
| Cost when 1 of 20 readouts changes                          | 0.52–0.63     | 0.24–0.53                |
| Cost per readout when all 20 change                         | 0.17–0.20     | **0.03–0.06**            |
| Main-thread cost per readout, all 20 changing (no GPU sync) | 0.07–0.10     | 0.014–0.03               |
| `measureText` per call                                      | 8.6 µs        | 5.6 µs                   |
| Atlas build for digits + units at 96 px (once)              | —             | 21 ms                    |

**One readout in a scene with 1,000 static shapes:**

| Where the readout lives                      | Cost per update |
| -------------------------------------------- | --------------- |
| Same render group as the static shapes       | **2.50 ms**     |
| Its own render group (`isRenderGroup: true`) | **0.18 ms**     |

## Why

PixiJS 8 caches each render group's batched draw instructions. Moving, rotating, fading or tinting a node only updates data. A change that alters **geometry** (new text, redrawn `Graphics`) makes Pixi rebuild the instructions for the _whole render group_. Without isolation, one changing readout re-batches every static shape on the screen, every frame. [S5](S5-webview.md) shows the same effect for animated gauge arcs.

## Requirements for `renderer-web`

1. **Choose the text path by change rate** (09 § 9.4):
   - text that changes often (bound to data, more than a few times per second) uses `BitmapText` from an atlas per (font, weight, size);
   - other text uses canvas `Text` (full Unicode and shaping, better quality, cached).
2. **Isolate geometry that changes often** — dynamic text, and arcs or paths with animated geometry — in its own render group. Alternatively, make large static subtrees render groups. Either way, a change must not re-batch static content.
3. **Pre-build atlases at load** for the fonts and sizes that bindings use, so the 21 ms build doesn't land mid-animation. Missing glyphs are added on demand.
4. A `BitmapText` atlas has a fixed resolution and blurs when scaled up. Build atlases at the size actually rendered (times the device pixel ratio), or move to MSDF fonts later (P1).
5. **Cache `measureText` results** by (text, style, max width) for layout ([S2](S2-yoga.md) condition 4).

## Environment

Same as [S1](S1-shared-context.md): Intel UHD (Comet Lake) via ANGLE/D3D11, Chromium 156, PixiJS 8.23.0.
