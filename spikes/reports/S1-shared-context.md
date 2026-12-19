# S1 · PixiJS + three.js on one WebGL2 context

**Decision: GO.** The planned architecture in [09 § 9.4](../../Docs/spec/09-architecture.md#94-rendering-architecture) works: one WebGL2 context, PixiJS owns the canvas, and three.js renders each `viewport3d` into a render target whose GL texture Pixi draws directly. Fallbacks A and B are not needed.

Code: [`src/s1-shared-context.ts`](../src/s1-shared-context.ts), [`src/common/viewport3d.ts`](../src/common/viewport3d.ts). Raw results: [`results/2026-12-10-win11-uhd630/`](results/2026-12-10-win11-uhd630/README.md).

## Questions and answers

| Question                                              | Test                                                                                                                  | Result                                                                                                                               |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Is a 3D viewport drawn in normal 2D paint order?      | Red rect below the viewport, white rect above it, flat-colored 3D scene; 6 pixel probes                               | **Pass, 6/6.** The viewport covers the rect below it, the rect above covers the viewport, and a top-left marker confirms orientation |
| Does three.js leave state that changes Pixi's output? | 2D frame rendered with and without a preceding three.js pass; full-frame comparison                                   | **0 pixels differ** (1280×720)                                                                                                       |
| Does Pixi leave state that changes three.js's output? | Heavy 2D frame (300 shapes, additive blending), then the viewport; compared with the same scene on a separate context | **0 pixels differ** (320×240)                                                                                                        |
| Overhead per viewport ≤ 1 ms?                         | 500-shape 2D layer plus 1, 2 or 4 lit 480×270 viewports (PBR torus knot, MSAA 4×)                                     | **≈ 0 ms** (see below)                                                                                                               |

## Cost

CPU + GPU time per frame, p50 in ms. Each frame ends with a one-pixel `readPixels`, so GPU work is included. The sync alone costs 0.37 ms.

| Viewports | 2D only | 3D only | 2D + 3D shared | Overhead per viewport* |
| --------- | ------- | ------- | -------------- | ---------------------- |
| 1         | 2.25    | 2.19    | 3.83           | −0.24                  |
| 2         | 2.25    | 2.97    | 4.70           | −0.08                  |
| 4         | 2.25    | 3.82    | 5.12           | −0.14                  |

\* (composite − 2D frame − (3D frame − sync)) / viewports. Negative values mean the GPU overlapped the work: there is no measurable integration cost. Each extra viewport adds 0.43 ms to the combined frame, against 0.54 ms when rendered alone.

Fallback A (own canvas per viewport, uploaded each frame) was also timed. Its numbers are lower than the 3D work itself, which means the sync on Pixi's context does not wait for the other context. They are not comparable and are not used.

## Requirements for `renderer-web`

1. Create the three.js `WebGLRenderer` with `{ canvas, context: pixi.gl }`. Call `three.resetState()` before the 3D pass and `pixi.resetState()` after it, once per frame for all viewports.
2. Allocate each render target with `three.initRenderTarget()`. Then replace the `GlTexture.texture` that Pixi created for an empty `TextureSource` with three.js's texture (`renderer.properties.get(rt.texture).__webglTexture`). This relies on **Pixi and three.js internals**, so:
   - pin both versions;
   - cover it with a golden-image test;
   - rerun this spike on every upgrade of either library.
3. Create that `TextureSource` with `autoGarbageCollect: false`, or Pixi's texture GC may delete three.js's texture. When disposing, detach the texture before destroying the sprite.
4. Render targets are bottom-up. Flip the sprite (`anchor (0, 1)`, `scale.y = −1`), which keeps `position` at the top-left corner.
5. Treat the render-target content as premultiplied alpha. A transparent scene background (`background: "transparent"`) then composites correctly.
6. On context loss, recreate both renderers and all render targets, and redo step 2 (09 § 9.4 "Context loss").

**Under load ([S5](S5-webview.md)):** inside a golden-demo-sized frame, the car viewport through this path cost 6.2 ms, against 5.8 ms for the same render target in a standalone renderer. There is no hidden cost with heavy scenes.

## Environment

Windows 11 · Intel Core i5-10300H (4C/8T, 2020) · Intel UHD Graphics (Comet Lake GT2) via ANGLE/D3D11 · Chromium 156 (the Claude desktop app's browser pane) · PixiJS 8.23.0 · three.js r187. This GPU is weaker than the reference laptop's (Iris Xe class), so these numbers are conservative.
