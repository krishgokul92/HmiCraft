# 10. Roadmap and acceptance

**Status: version 1 was released as HmiCraft 1.0.0 on 19 December 2026** (M0 to M7, the native engine, the State map, CAN and the integration kits; [CHANGELOG.md](../../CHANGELOG.md)). Where each acceptance item stands: [v1-status.md](../acceptance/v1-status.md). Items that need people, hardware or certificates are still open there.

## 10.1 Milestones

The milestones are ordered by dependency. Sizes are relative (S < M < L < XL); turn them into dates once team size is known ([§10.5](#105-open-questions)). Each milestone ends with its exit criteria met **on all three editor platforms**.

### M0 — Foundations and spikes (S)

- pnpm monorepo, CI on Windows, macOS and Ubuntu, lint and test scaffolding.
- Tauri 2 + React shell that opens a folder and lists files through `PlatformServices`.
- Draft JSON Schemas for every document kind and `props.json`.
- **Spikes**, each ending in a written go/fallback decision:
  1. PixiJS + three.js on one WebGL2 context ([09 § 9.4](09-architecture.md#94-rendering-architecture)).
  2. yoga-layout performance with 2,000 nodes.
  3. glTF + KTX2 + HDR environment PBR on the reference laptop and a Raspberry Pi 5.
  4. Dynamic-text cost (≤ 0.2 ms per update).
  5. WebGL2 performance inside each platform's webview (WebView2, WKWebView, WebKitGTK).

**Exit:** spike reports merged, the CI pipeline green on all three operating systems, and the rendering approach decided.

### M1 — Model and canvas (L)

- `model`: store, commands, undo/redo, deterministic serialization, validation layers 1–3.
- Open/save, autosave, crash recovery, external-change reload.
- `runtime-core` (design mode) + `renderer-web` for `group`, `rect`, `ellipse`, `arc`, `image` and `text`, with absolute layout and constraints.
- Canvas: select, move, resize, rotate, snapping, guides, rulers, zoom/pan. Layers, Inspector (literal values only), Project panel, image/font import.

**Exit:** a designer builds a 50-node static screen. Save → reopen → save produces byte-identical files. 100 undo/redo steps round-trip exactly. Conformance fixtures for §5.4.1 pass.

### M2 — Layout, components, tokens, i18n (M)

- Stack layout (hug/fill, `ignoreLayout`), components with params and events, instances, *Create component from selection*.
- First pass of the standard library.
- Tokens, themes and the token editor. Locales and the string table. Value-kind badges (`$token`, `$t`).
- Repeater in design mode. Problems panel with validation layers 4–5 and the P0 lint rules.

**Exit:** the golden demo's static screens (no behavior) can be built in both themes and both locales, with zero problems.

### M3 — Behavior and Play (XL)

- `expr` complete (grammar, functions, checker, autocomplete), bindings, data sources (`value`, `signal`), Data panel.
- Play mode: iframe player, protocol, hot reload, Console, performance HUD.
- Behaviors (pressable, draggable, scrollable), all P0 triggers and actions, state groups with the States panel (pinning and recording), navigation and page transitions, overlays, timers and `wait`.

**Exit:** ≥ 200 conformance fixtures pass. The Home, Media and Settings parts of the golden demo work in Play mode.

### M4 — Animation (M)

- Animation runtime, Timeline panel, auto-key, easing editor, design-mode scrubbing, and scroll-physics polish.

**Exit:** the golden demo's intro and toast animations are authored in the Timeline. Animation conformance fixtures pass.

### M5 — 3D (L)

- Scene documents and the 3D editor tab with gizmos. Models, cameras, lights, environment.
- Material and part-visibility overrides, glTF clips, `viewport3d`, tone mapping, `onDemand` rendering.
- 3D budget linting.

**Exit:** the golden demo's Vehicle page works, and 3D golden-image tests pass.

### M6 — Golden demo, P1 features, hardening (L)

- Golden demo shipped as the bundled sample. Project templates. NFRs verified on reference hardware. Golden-image suite. Installers.
- P1 features in this order, as time allows:
  1. on-device preview,
  2. web export,
  3. orbit camera,
  4. picking,
  5. live edit,
  6. sequences,
  7. external data feed,
  8. shadows,
  9. bloom,
  10. grid layout,
  11. focus navigation,
  12. remaining P1 items.

**Exit:** every item in the v1 acceptance checklist (§10.3) is checked.

### M7 — Claude in HmiCraft (M)

- The agent's tools, and the Claude link for Claude Code ([11](11-agent.md)).
- A production-style instrument cluster designed from scratch with them. It shows which tools are missing.
- The chat panel ([11 § 11.7](11-agent.md#117-chat-panel)).
- Concepts from words: glow, blur and gradient strokes in the renderer, made pictures, and the knowledge how to use them ([11 § 11.12](11-agent.md#1112-concepts-and-made-pictures)).

**Exit:** the cluster prototype is finished, and every edit the agent made in it can be undone step by step.

## 10.2 Golden demo

**"Drive Demo"**: center display 1920×1080, `embedded` class, night theme by default, en-US and de-DE. It is the v1 acceptance test, the bundled sample, and the tutorial target. All assets are original or CC0/OFL; for example, an Inter font, a CC0 HDRI from Poly Haven, and a CC0/CC-BY car model with a separate paint material and a door-open clip (commission or create one if no suitable model exists).

**Shell.** The root screen has a left tab bar (standard `TabBar`: Home, Media, Vehicle, Settings) and a `navigator` for the content; pages are designed at the host's size. A dim overlay rect's opacity is bound to `1 - data.settings.brightness / 100`.

| Page | Must demonstrate |
|---|---|
| **Home** | Clock (`formatTime(time.now, …)`). Radial gauge (track arc, value arc, speed text) bound to `data.vehicle.speed` (sine 0–180 km/h over 20 s), with units switchable to mph via an expression. Automatic state group `speedMode` (normal/warning > 120 km/h) with a 250 ms color transition. Gear indicator P/R/N/D driven by `data.vehicle.gear` (written by the shell from a simulated selector: the drive cycle's recorded lever, or P/D from speed; or by a data feed). Range text with `formatNumber`. Day/night toggle (`setTheme`, 300 ms token transition). Intro animation on `created`. |
| **Media → Now Playing** | Repeater of 30 tracks from static data in a scrollable list (inertia + bounce). A tap sets `data.media.currentIndex` and pushes Now Playing with `push` and a screen param. Now Playing: title/artist, progress bar bound to a `ramp` signal, play/pause toggle (state group), back with the reverse transition. |
| **Vehicle** | `viewport3d` with the car on an HDR environment. Camera presets (front/side/rear) as a state group on camera position with 600 ms `easeInOutCubic`. Five paint swatches setting a scene state group (`material.Paint.baseColor`, 400 ms transition). An "Open doors" toggle playing the clip forward/reverse. |
| **Settings** | Language segmented control (EN/DE, `setLocale`). Brightness slider (two-way: draggable `value` bound to data + `setData`). km/h / mph toggle. "Reset demo" opens a modal Dialog overlay; confirming resets data with `setData`. |
| **Global** | Entering `speedMode = warning` opens a Toast overlay (`autoCloseMs: 3000`) on every page (the rule lives on the root screen, because tab navigation uses `reset` and destroys the pages). The `Escape` key goes back. |

**Demo acceptance:**

- Built entirely in the editor, without editing JSON by hand.
- Zero errors in Problems; no missing de-DE strings.
- ≥ 60 fps on the reference laptop.
- Changing `color.accent` for the night theme produces a one-line diff in `themes/tokens.json`.
- (P1) Runs on a Raspberry Pi 5 and an Android phone through device preview.

## 10.3 v1 acceptance checklist

**Product**
- [ ] Golden demo built by a designer from the tutorial in ≤ 1 working day (observed with 3 test users)
- [ ] All P0 features in [01 § 1.6](01-product.md#16-scope-by-priority) implemented
- [ ] Project templates and standard library included

**Correctness**
- [ ] Conformance suite ≥ 300 fixtures, 100% passing; every subsection of 05 and 06 covered (a P1 subsection counts once it is implemented; `conformance-coverage.test.ts` enforces this)
- [ ] Golden-image suite passing on the pinned software-GL Chromium
- [ ] Save → reopen → save is byte-identical for all samples, templates and fixtures
- [ ] Every migration test passes (trivially true for format version 1; the framework exists)

**Performance** (reference laptop)
- [ ] All targets in [09 § 9.6](09-architecture.md#96-non-functional-requirements) met and recorded in a perf report

**Robustness**
- [ ] Killing the editor mid-edit loses ≤ 30 s of work; recovery offered on next open
- [ ] Corrupt, missing and newer-version documents load without crashing and are reported correctly
- [ ] Context loss in Play mode recovers automatically

**Security and privacy**
- [ ] No network traffic in a default session (verified with a packet capture)
- [ ] Preview server rejects requests without the token and is off by default
- [ ] License allowlist check and audits green; `THIRD_PARTY_NOTICES.md` complete

**Platforms**
- [ ] Signed installers for Windows, macOS and Linux; smoke tests pass on each

## 10.4 Risks

| Risk | Impact | Mitigation |
|---|---|---|
| PixiJS and three.js can't share a context cleanly | Layering glitches, GL state bugs | M0 spike; fallbacks A/B in [09 § 9.4](09-architecture.md#94-rendering-architecture) |
| WebGL2 performance in WebKitGTK (Linux editor) is too low | Linux editor can't hit 60 fps | Measure in M0. If insufficient, package the Linux editor with an alternative Chromium-based shell (the UI is shell-agnostic via `PlatformServices`), or document reduced performance. |
| Dynamic text is slow on embedded GPUs | Gauges stutter on targets | Glyph-atlas text path and M0 measurement on a Pi 5 |
| Designers find expressions hard | Adoption | Autocomplete, inline value preview, standard-library examples. P1 "binding presets" dialogs: *Map range…*, *Format number…*, *Switch on state…* |
| Floating-point differences between JS engines | Conformance flakiness across platforms | Compare results of transcendental functions with a 1e-9 relative tolerance; everything else exactly ([05 § 5.15](05-runtime-semantics.md#515-determinism)) |
| Scope creep in 3D | Schedule | The 3D list in [01](01-product.md) is closed for v1. New 3D requests go to v2. |
| Sample asset licensing | Can't ship the demo | Use only CC0/OFL or commissioned assets; record each one's license in `THIRD_PARTY_NOTICES.md` |
| Similarity to another HMI tool | Legal | Originality rules ([01](01-product.md#originality-rules)); original names, formats and assets |

## 10.5 Open questions

These need a decision from the product owner. The spec currently assumes the **recommended** option.

| # | Question | Options | Recommended / assumed |
|---|---|---|---|
| 1 | Should v1 include **web export** although v1 is "editor only"? | Keep as P1 / drop to P2 | **Keep as P1.** It is cheap (same player), and it is the easiest way to share prototypes. |
| 2 | **v2 runtime** for embedded Linux, Android and desktop | (a) Package the web player (WPE WebKit / Android WebView / desktop shell); (b) native C++ runtime (Yoga + GLES/Vulkan) | Decide after v1 measurements on a Pi 5. The conformance suite keeps both open. **Decided: (b)**, one C++ engine for the editor and the targets ([native engine plan](../plans/native-engine.md), 2026-12-14), handed to a car's software team as integration kits in source ([deployment plan](../plans/deployment-and-can.md), 2026-12-19). |
| 3 | **License / business model** | Open source (which license) / commercial / open core | Undecided. It affects the contribution policy and the standard library's license. **Decided (2026-12-19):** Business Source License 1.1 for HmiCraft and Artz, licensor "The HmiCraft authors", no additional use grant, change date 2030-12-19, then Apache License 2.0 (`LICENSE`). |
| 4 | **Team size and target date** | — | Needed to turn milestone sizes into a schedule |
| 5 | Priority of **real vehicle data** (VSS/CAN bridge) | P2 / move up | P2. The P1 WebSocket feed covers simulators. **Decided: moved up** (2026-12-18): CAN signals with DBC import, a simulated bus and replay in v1 (P1); VSS is still P2. |
| 6 | Priority of **Figma import** | P2 / move up | P2 |
| 7 | Should the **editor** run on Linux ARM64 (e.g. developer boards)? | Yes / no | No in v1 |
| 8 | Reference size of a **`fill`-sized group** (05 § 5.4.1 defines it only for numeric sizes) | (a) None: its children ignore constraints (current implementation); (b) its size when the parent is at its own reference size | **(b)**, so constraints work inside fill panels. Found in M1. **Decided: (b).** |
| 9 | **Problem-code prefix** for reference errors: the schema package uses `reference.*`, the model `ref.*` | Unify on one prefix | **`ref.*`**. Found in M1. **Decided: `ref.*`.** |
| 10 | **KTX2 in the desktop app**: three.js's Basis Universal transcoder builds functions at runtime, which the editor's CSP blocks ([09 § 9.7](09-architecture.md#97-security-and-privacy)) | (a) Unavailable in the desktop app for now, with a clear error (Play uses the same CSP in every build, so it also fails in Play in the browser build); (b) vendor a transcoder built without dynamic code; (c) allow `'unsafe-eval'` | **(a)**. Found in M5. **Decided: (a).** |
| 11 | **MPL-2.0 Rust crates** that Tauri requires (`cssparser`, `cssparser-macros`, `dtoa-short`, `option-ext`, `selectors`), outside the permissive list of [01 § 1.8](01-product.md#18-constraints) | Allow them unmodified / replace Tauri | **Allow.** Found in M6. **Decided: allow** (01 § 1.8 lists the exception). |
| 12 | **Reference laptop for v1**: the development laptop (i5-10300H, Intel UHD) has an older CPU and a weaker GPU than [09 § 9.6](09-architecture.md#96-non-functional-requirements) asks for | Accept it / measure on a laptop that matches | **Accept.** Found in M6. **Decided: accept** (2026-12-13). |
| 13 | **AI agent**: how Claude reaches the editor ([11](11-agent.md)) | (a) A local link for Claude Code, which runs on the user's Claude plan; (b) a chat panel with the user's API key; (c) both on one set of tools | **(c)**, the link first. **Decided: (c)** (2026-12-13). |

## 10.6 v2 outlook

Not in v1. Listed so the v1 design leaves room for it:

- **Ready-built runtimes:** tested engine libraries and reference apps for QNX and Android, a Yocto layer for embedded Linux, Vulkan, and functional safety. (The compiled package format, the deploy tool and the integration kits came in v1 with the native engine.)
- **Scripting** in a sandboxed engine (e.g. Lua or QuickJS) for logic beyond expressions.
- **Custom materials:** shader authoring or a node-based material editor. Particles, post-processing chains, multiple render passes.
- Multi-touch gestures, focus spatial navigation, RTL text, screen-reader support in prototypes.
- Per-instance node overrides in components; lambdas in expressions (`map`/`filter`).
- Figma/PSD import; vehicle signal catalog (VSS) import; SOME/IP, LIN and FlexRay; CAN adapter makers' own libraries (CAN itself is in v1).
- Plugin API for custom node types, actions and data sources.
- Real-time collaboration.
