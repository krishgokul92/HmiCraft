# S2 · yoga-layout with 2,000 nodes

**Decision: GO, with conditions.** Incremental relayout is fast enough. A full relayout of 2,000 stack nodes is not cheap: 6–12 ms on this CPU. That is acceptable only because full relayouts are rare events (screen creation, device-profile switch), and only if `runtime-core` follows the rules below.

Code: [`src/common/yoga-bench.ts`](../src/common/yoga-bench.ts) (shared by the browser page and `pnpm --filter @hmicraft/spikes bench:yoga` in Node). Raw results: [`results/2026-12-10-win11-uhd630/`](results/2026-12-10-win11-uhd630/README.md).

## Setup

An HMI list screen as a stack-layout tree: root column → 100 rows → each row has an icon, a label (text), a spacer (fill) and a wrapping chip group of 15 chips (text). That is **2,001 yoga nodes**, 1,600 of them text. Two variants:

- **measured:** text nodes use yoga measure functions, a JavaScript callback per measurement;
- **fixed:** text sizes are precomputed.

Synthetic font metrics are used (like `NullRenderBackend`). Each variant runs 200 iterations.

## Results (ms, Node 24; the browser was within ±15 %)

| Operation                                                    | measured p50 | measured p95 | fixed p50 | fixed p95 |
| ------------------------------------------------------------ | ------------ | ------------ | --------- | --------- |
| Build tree                                                   | 5.97         | 9.37         | 5.02      | 8.37      |
| First layout                                                 | 10.78        | 15.48        | 5.61      | 8.67      |
| Layout again, nothing changed                                | 0.01         | 0.01         | 0.01      | 0.01      |
| One label changes → relayout                                 | 0.45         | 0.71         | 0.42      | 0.69      |
| Read back changed boxes (`hasNewLayout`, cached child lists) | 0.26         | 0.45         | 0.26      | 0.46      |
| Root resized → relayout                                      | 7.87         | 11.10        | 2.82      | 5.07      |
| Read back all 2,001 boxes via `getChild()`                   | 4.15         | 7.28         | 4.06      | 6.81      |
| Read back all 2,001 boxes via cached child lists             | 2.23         | 3.43         | 2.22      | 3.58      |
| Free tree                                                    | 2.97         | 5.18         | 2.72      | 4.76      |

Measure calls: 3,100 per full layout (about 2 per text node); 1 per single-label change.

Against the budgets I set for this spike: incremental layout plus readback is **0.71 ms p50 / 1.16 ms p95** (budget 1 ms). That is borderline on this 2020 CPU and should pass on the reference laptop. Full layout is **5.6–15.5 ms** (budget 4 ms) and fails.

## Why it costs what it costs

Most of the time is spent crossing between JavaScript and WebAssembly, not computing layout:

- every property read is a call into wasm;
- `getChild()` allocates a new wrapper object each time;
- every measure function is a call back from wasm into JavaScript.

The v2 native runtime uses Yoga's C++ directly and does not pay this.

## Conditions for `runtime-core` (M1–M2)

1. **Yoga only where needed.** Only `stack` containers and their children go into Yoga. Absolute layout, the default, uses the formulas in [05 § 5.4.1](../../Docs/spec/05-runtime-semantics.md#541-absolute-layout) in TypeScript. Typical screens then have a few hundred Yoga nodes, not 2,000.
2. **Keep JavaScript-side child lists.** Never call `getChild()` on hot paths.
3. **Read back only changed nodes.** After `calculateLayout`, visit nodes where `hasNewLayout()` is true and call `markLayoutSeen()`. Skip unchanged subtrees.
4. **Cache text measurements** by (text, style, max width), so full relayouts don't re-measure.
5. **Budget lint (proposed, P1):** warn when one host document has more than 1,000 stack-layout nodes.
6. **Re-measure in M2** with the real `runtime-core` on the golden demo. If the budgets still fail, the fallback is a TypeScript implementation of the stack subset (row/column, gap, padding, alignment, hug/fill, wrap), checked against Yoga with conformance fixtures.

## Environment

Intel Core i5-10300H (2020) · Windows 11 · Node 24.18 and Chromium 156 · yoga-layout 3.2.1 (wasm).
