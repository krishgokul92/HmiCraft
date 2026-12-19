# S5 · WebGL2 inside each platform's webview

**Decision: GO for WebView2, measured inside the real Tauri app, with render-group isolation as a hard requirement.**

- On this below-reference GPU, the golden-demo-sized frame averages **75 fps**. Frame intervals are **13.8 ms p50 and 20.8 ms p95**, which narrowly misses the p95 ≤ 16.7 ms target. The GPU is the limit, not the main thread.
- Recheck on reference-class hardware.
- WKWebView (macOS) and WebKitGTK (Linux) are not yet measured; they need those machines (procedure below).

Code: [`src/s5-webview.ts`](../src/s5-webview.ts). Raw results: [`results/2026-12-10-win11-uhd630/`](results/2026-12-10-win11-uhd630/README.md).

## Setup: a golden-demo-sized frame at 1920×1080

| Part                                                   | Count | Changes every frame |
| ------------------------------------------------------ | ----- | ------------------- |
| Static shapes (rounded rects with stroke, circles)     | 1,500 | —                   |
| Animated shapes (rotation, alpha)                      | 200   | transform only      |
| Arc gauges (`Graphics` redrawn)                        | 2     | geometry            |
| Readouts (glyph atlas, own render group)               | 20    | text                |
| 3D viewport, 960×540, MSAA 4×, the [S3](S3-pbr.md) car | 1     | camera orbit        |

The canvas uses MSAA. The page reports:

- GPU-synced frame cost;
- main-thread (CPU-only) cost;
- ablations: the frame cost with each part switched off;
- the real frame rate over 10 s, counted only if `requestAnimationFrame` runs at display rate.

## Results in Chromium 156 (Claude app browser pane, three runs)

GPU-synced frame cost, p50 in ms. Ranges span the three runs: this integrated GPU's clocks vary a lot between runs.

| Configuration                                                       | ms            |
| ------------------------------------------------------------------- | ------------- |
| Everything, one render group for the static chrome and gauges       | 21–34         |
| …without the 3D viewport                                            | 16–19         |
| …without the gauge redraw                                           | 21–22         |
| Nothing changing, no viewport (static chrome only)                  | 9.1–9.2       |
| 3D viewport alone, through the shared-context path                  | 6.2           |
| 3D viewport alone, no state resets                                  | 8.0           |
| **Everything, static chrome and gauges in their own render groups** | **16.5–18.6** |

| Main thread, per frame                | p50            | p95          |
| ------------------------------------- | -------------- | ------------ |
| One render group                      | 15.3–18.8 ms   | 19.0–26.5 ms |
| **Static chrome and gauges isolated** | **7.9–8.3 ms** | 17.6–19.6 ms |

The pane was not on screen, so `requestAnimationFrame` was throttled to about 1 fps and the real frame rate could not be measured there. The page detects this and flags the result `throttled`. GPU-synced cost adds CPU and GPU time together; in a normal pipelined frame the cost is closer to the larger of the two.

## Results in WebView2 (inside the Tauri app)

Edge WebView2 158 on the same Intel UHD GPU (ANGLE/D3D11). Window on screen, 144 Hz display (`requestAnimationFrame` idle interval 6.94 ms, not throttled). One run.

| GPU-synced frame cost, p50                                          | ms       |
| ------------------------------------------------------------------- | -------- |
| Everything, one render group for the static chrome and gauges       | 20.5     |
| …without the 3D viewport                                            | 15.1     |
| Nothing changing, no viewport (static chrome only)                  | 8.3      |
| 3D viewport alone, through the shared-context path                  | 5.9      |
| **Everything, static chrome and gauges in their own render groups** | **15.6** |

| Main thread, per frame                | p50        | p95     |
| ------------------------------------- | ---------- | ------- |
| One render group                      | 17.9 ms    | 25.6 ms |
| **Static chrome and gauges isolated** | **6.7 ms** | 15.8 ms |

**Real frame rate (render groups isolated, 10 s):** 75 fps on average. Frame intervals were 13.8 ms p50 and 20.8 ms p95; 8.5 % of frames took over 20 ms. At 144 Hz, intervals come in steps of 6.94 ms, so most frames took 2 display refreshes and the slow ones took 3.

WebView2 behaves like Chromium within run-to-run noise, as expected from the same engine.

## Findings

1. **Render-group isolation is the biggest lever.**
   - Redrawing two gauge arcs inside the same render group as 1,500 static shapes re-batched the whole group every frame.
   - Isolating the static chrome and the gauges cut the main-thread cost in half (≈ 16 → 8 ms) and the synced frame cost by up to 45 %.
   - This confirms [S4](S4-text.md); `renderer-web` must do it automatically (see the requirements there).
2. **The shared-context viewport costs the same as rendering alone.** 6.2 ms in the full frame, against 5.8 ms for the same render target in a standalone renderer ([S3](S3-pbr.md)). This confirms [S1](S1-shared-context.md) under a heavy scene.
3. **This GPU is near the limit.**
   - Static chrome at 1080p with MSAA already costs about 9 ms GPU-synced on an Intel UHD (Comet Lake), which is below the reference laptop.
   - In WebView2 the main thread needs only 6.7 ms (p50), so the GPU is the bottleneck. The reference-laptop GPUs (Iris Xe, Radeon 680M, Apple M1) are roughly 2–3× faster, so p95 ≤ 16.7 ms there is likely; **confirm it on one**.
   - If a target misses, the cheapest savings are: no MSAA on the main canvas (use the analytic antialiasing of shapes and text instead), and caching static subtrees as textures (`cacheAsTexture`).

## To do: run in each webview

The page needs the spikes server (`pnpm spikes`) and a **visible, focused window** for the whole run (about 2 minutes). Results are saved to `spikes/results-local/`.

| Platform                                                    | How                                                                                                                                                                                                                                                                    |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Chromium or Edge (Windows reference)                        | Open `http://localhost:5174/s5-webview.html` and keep the window in front                                                                                                                                                                                              |
| WebView2 ✓ (done here), WKWebView, WebKitGTK (inside Tauri) | Install Rust (see the root README), start `pnpm spikes`, then from `apps/editor` run: `pnpm tauri dev --config ../../spikes/tauri.s5.conf.json`. On Windows, add `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222` to inspect the page from outside |
| Safari (approximates WKWebView)                             | Open the same URL in Safari                                                                                                                                                                                                                                            |
| Raspberry Pi 5                                              | See the [S3](S3-pbr.md) procedure                                                                                                                                                                                                                                      |

**GO criterion per webview:** `raf.throttled` is false and `raf.p95` ≤ 17.5 ms (`pass60: true`) on reference-class hardware. If WebKitGTK falls short, follow the mitigation in [10 § 10.4](../../Docs/spec/10-roadmap.md#104-risks): ship the Linux editor in a Chromium-based shell, or document reduced performance.
