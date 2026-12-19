# M0 spike reports

M0 exit criteria ([10 § 10.1](../../Docs/spec/10-roadmap.md#m0--foundations-and-spikes-s)): every spike ends in a written go/fallback decision, and the rendering approach is decided.

**Rendering approach: decided.** PixiJS 8 owns one WebGL2 canvas. three.js r187 renders each `viewport3d` into a render target on the same context, and Pixi draws that texture directly. Text that changes often uses glyph atlases, and anything whose geometry changes often goes in its own render group. Fallbacks A and B in 09 § 9.4 are not needed.

| #   | Spike                                                    | Decision                                        | Headline                                                                                                                                                     | Still open                                                |
| --- | -------------------------------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| 1   | [PixiJS + three.js on one context](S1-shared-context.md) | **GO**                                          | Correct layering, 0 px state leakage both ways, ≈ 0 ms overhead per viewport                                                                                 | Uses library internals: retest on upgrades                |
| 2   | [yoga-layout, 2,000 nodes](S2-yoga.md)                   | **GO, with conditions**                         | Incremental relayout + readback 0.7 ms p50. Full relayout 6–12 ms, OK only because it is rare                                                                | Re-measure in M2 with the real `runtime-core`             |
| 3   | [glTF + KTX2 + HDR PBR](S3-pbr.md)                       | **GO (laptop)**                                 | 226k-triangle car with 4 materials and KTX2 textures loads in ~1 s and renders 1080p in 9.7 ms                                                               | **Raspberry Pi 5 run**                                    |
| 4   | [Dynamic text](S4-text.md)                               | **GO**                                          | 0.18 ms per update, with glyph atlas + own render group (2.5 ms without isolation)                                                                           | —                                                         |
| 5   | [WebGL2 in webviews](S5-webview.md)                      | **GO for WebView2** (measured in the Tauri app) | Golden-demo-sized frame in WebView2: 75 fps average, p95 frame interval 20.8 ms on this below-reference GPU; main thread 6.7 ms after render-group isolation | **Reference-class GPU run; WKWebView and WebKitGTK runs** |

All numbers are from one machine, which is **below the reference laptop**: Intel UHD (Comet Lake) integrated GPU, i5-10300H, Windows 11, Chromium 156 and Edge WebView2 158. Raw results: [`results/2026-12-10-win11-uhd630/`](results/2026-12-10-win11-uhd630/README.md).

## What changes for later milestones

- **`renderer-web` (M1):**
  - implement the shared-context recipe from S1;
  - choose the text path by change rate;
  - automatically put nodes whose geometry changes often (dynamic text, animated arcs and paths) in their own Pixi render group, as in S4 and S5. 09 § 9.4 now says this.
- **`runtime-core` (M1–M2):**
  - Yoga only for stack subtrees;
  - JavaScript-side child lists;
  - read back only changed nodes (`hasNewLayout`);
  - cache text measurements (S2).
- **Lint (P1, proposed):** warn above 1,000 stack-layout nodes per host document.

## Running the spikes

```
pnpm install
pnpm --filter @hmicraft/spikes assets   # generates the S3/S5 test assets (~10 s)
pnpm spikes                             # http://localhost:5174
pnpm --filter @hmicraft/spikes bench:yoga   # S2 in Node
```

- Each page runs on load, shows its result as JSON, and saves it to `spikes/results-local/` (git-ignored). Copy runs worth keeping into `reports/results/<date>-<machine>/`.
- The dev server sends cross-origin-isolation headers, so `performance.now()` has microsecond resolution on `localhost`.
- Keep the window **visible** while a spike runs. S1–S4 use GPU-synced timing and tolerate a background window. S5's frame-rate part does not.
- For other machines and webviews, see the to-do sections in [S3](S3-pbr.md#to-do-raspberry-pi-5) and [S5](S5-webview.md#to-do-run-in-each-webview).
