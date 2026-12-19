# 1. Product

## 1.1 Vision

Designers and HMI engineers should be able to build prototypes that **look, move and react like the real product**. That means real fonts, real 3D models, data-driven gauges, state-based behavior and smooth transitions, all on a laptop, without writing code and without a heavyweight licensed toolchain.

## 1.2 Problem

| Today's option | Gap |
|---|---|
| Figma / ProtoPie / similar | No real 3D. Weak data-driven behavior (live signals, lists from data). No sense of whether the design will run on embedded hardware. |
| Full HMI production suites | Heavy, often Windows-only, licensed per seat, steep learning curve, slow iteration for early design exploration |
| Hand-coded prototypes (web, Qt, Unity) | Need engineers for every design change. Designers can't iterate alone. |

HmiCraft sits between these. It is as approachable as a design-prototyping tool, but it has a real engine underneath. Its project format is structured enough to later feed a production runtime (v2).

## 1.3 Users

| Persona | Background | Needs from HmiCraft |
|---|---|---|
| **HMI/UX designer** (primary) | Figma, ProtoPie. Does not write code. | Build screens, components, states and transitions fast. Bind to realistic fake data. Present on real screens. |
| **Technical artist / prototyper** | Blender, Substance, some scripting | Drop in glTF car models, tweak PBR materials, drive 3D from UI and data |
| **HMI engineer / product owner** | C++/Qt/Android, embedded | Check prototypes against target budgets (resolution, textures, triangles), preview on target-class hardware, read the project as an implementation spec |

## 1.4 Goals for v1

1. A designer with no coding skills can build the [golden demo](10-roadmap.md#102-golden-demo) in **one working day** after a 1-hour tutorial.
2. Play mode runs that demo at **60 fps at 1920×1080** on the reference laptop ([09-architecture.md § NFR](09-architecture.md#96-non-functional-requirements)).
3. Projects are plain text. Changing one color in a screen produces a **one-line git diff**.
4. Prototypes can be previewed on Android, embedded Linux (browser-capable) and desktop devices over the LAN (P1).
5. The behavior model is precise enough that a separate v2 runtime can reproduce it. This is proven by the conformance fixture suite ([09-architecture.md § Testing](09-architecture.md#95-testing-strategy)).

## 1.5 Non-goals for v1

- A ready-built, certified production runtime for targets, or code generation (v2). Version 1 delivers integration kits in source ([deployment plan](../plans/deployment-and-can.md) § 3).
- Scripting languages (Lua, JS). Logic is no-code plus expressions only.
- Custom shaders, material node graphs, particles, render passes, post-processing chains beyond tone mapping (and bloom, P1).
- Vehicle buses other than CAN (SOME/IP, LIN, FlexRay). CAN signals from a DBC catalog are P1 ([02 § 2.13.1](02-data-model.md#2131-can-signals-p1)): simulated in the editor, carried by the **WebSocket JSON feed** (P1) from CAN tools, and passed in raw by the car's own program.
- Multi-user collaboration, cloud accounts, licensing servers, telemetry.
- Importing files from other HMI tools, PSD or Figma (P2).
- Plugin/extension API (P2).
- Mobile/tablet editor. The editor is desktop-only. Prototypes can run on mobile through preview.

## 1.6 Scope by priority

### Authoring (2D)

| Feature | Priority |
|---|---|
| Screens, groups, rect, ellipse, arc, image, text primitives | P0 |
| Absolute layout with constraints; Stack layout (flex) | P0 |
| Grid layout | P1 |
| SVG path primitive; import of SVG drawings with their layers, gradients and texts | P1 |
| Components with typed params and custom events; instances | P0 |
| Standard component library (canonical list in [07 § 7.13](07-editor-ux.md#713-components)) | P0 |
| Repeater (list from data) | P0 |
| Repeater virtualization for long lists (>200 items) | P1 |
| Design tokens with themes (e.g. day/night) | P0 |
| Localization: string tables, locale switching, missing-key report | P0 |
| Per-locale font fallback (CJK etc.) | P1 |
| Text: wrap, ellipsis, shrink-to-fit, max lines | P0 |
| Tabular numbers for numeric text | P1 |
| Drop shadow on rect | P1 |
| Group isolation (correct group opacity and blend) | P1 |
| Light: glow in the node's own or another color, blur | P1 |
| Gradients on strokes; wide dark gradients without visible steps | P1 |

### Behavior

| Feature | Priority |
|---|---|
| Triggers (pointer, lifecycle, timer, data, key, state, animation, custom events) | P0 |
| Actions (setState, navigate, back, setData, setProperty, play/stop animation, setTheme, setLocale, overlays, wait, if, emit, log) | P0 |
| State groups with overrides, transitions and auto-rules | P0 |
| Keyframe animations with easing, loop and ping-pong | P0 |
| Animation layers: weights, override and additive blending, fades | P1 |
| Motion guides: nodes that follow a path, arc, ellipse or rectangle | P1 |
| Navigation stack with built-in page transitions; nested navigator nodes | P0 |
| Overlays (dialogs, toasts) | P0 |
| Interaction behaviors: pressable, draggable, scrollable | P0 |
| Swipe gesture, scroll snapping | P1 |
| Focus navigation for keys and rotary controllers | P1 |
| Multi-touch, pinch | P2 |

### Data

| Feature | Priority |
|---|---|
| Static data values (editable, writable at runtime) | P0 |
| Simulated signals (sine, triangle, saw, square, ramp, random walk, constant) | P0 |
| Sequences from CSV (e.g. drive-cycle recordings) | P1 |
| Live data scrubbing/overrides in Play mode | P0 |
| External WebSocket JSON feed | P1 |
| Data model import from vehicle signal catalogs (e.g. COVESA VSS) | P2 |

### 3D (basic)

| Feature | Priority |
|---|---|
| 3D scene documents: groups, glTF models, cameras, lights | P0 |
| Viewport3D node to place a scene in 2D UI | P0 |
| PBR metallic-roughness materials from glTF; per-material property overrides | P0 |
| Environment map (HDR/KTX2) for lighting and background | P0 |
| glTF animation clips driven by actions | P0 |
| Tone mapping and exposure per viewport | P0 |
| Orbit camera behavior | P1 |
| Directional light shadows | P1 |
| Picking (tap on a 3D object fires triggers) | P1 |
| Bloom | P1 |
| Custom shaders, material graphs, particles | P2 |

### Editor and preview

| Feature | Priority |
|---|---|
| Canvas with select/move/resize/rotate, snapping, guides, rulers, zoom/pan | P0 |
| Layers, Inspector, States, Triggers, Timeline, Data, Assets, Problems, Console panels | P0 |
| 3D scene editor tab with transform gizmos | P0 |
| Deep undo/redo (1,000 steps), autosave, crash recovery, external-change detection | P0 |
| Device profiles and budget linting | P0 |
| Project templates (cluster, center display, phone, industrial panel) | P0 |
| On-device preview over LAN with QR code and live sync | P1 |
| Export prototype as static web bundle | P1 |
| Live editing while Play mode runs (split view) | P1 |
| Node-rename refactoring in expressions | P1 |
| Claude link: Claude Code reads, edits and tests the open project ([11](11-agent.md)) | P1 |
| Claude panel: chat in the editor with the same tools and the user's API key ([11 § 11.7](11-agent.md#117-chat-panel)) | P1 |
| Concepts from words, with maps, covers and materials made in the editor ([11 § 11.12](11-agent.md#1112-concepts-and-made-pictures)) | P1 |

## 1.7 Success metrics

| Metric | Target |
|---|---|
| Time for a trained designer to build the golden demo | ≤ 1 working day |
| Play-mode frame rate, golden demo, reference laptop | ≥ 60 fps (p95 frame ≤ 16.7 ms) |
| Edit → on-device preview latency (LAN) | ≤ 300 ms |
| Crash-free sessions | ≥ 99.5% (measured in beta via opt-in local logs) |
| Diff size of a single property change | 1 changed line |
| Conformance fixtures passing in `runtime-core` | 100% |

## 1.8 Constraints

- Editor runs on Windows 10/11 x64, macOS 13+ (Apple Silicon and Intel), and Ubuntu 22.04+ x64.
- The player requires **WebGL2**. Devices without it are unsupported for preview.
- All third-party dependencies must have permissive licenses (MIT, BSD, Apache-2.0, ISC, Zlib, Unicode-3.0, OFL for fonts). No GPL/LGPL in the editor or player. Exception: five MPL-2.0 Rust crates that Tauri requires (`cssparser`, `cssparser-macros`, `dtoa-short`, `option-ext`, `selectors`), linked unmodified; MPL-2.0 only obliges sharing changes to those crates' own files. `pnpm licenses:check` and `pnpm licenses:check:rust` enforce this.
- Bundled sample content (fonts, models, images, HDRs) must be original or under licenses that allow redistribution (e.g. CC0, OFL). Keep a `THIRD_PARTY_NOTICES.md`.

## Originality rules

HmiCraft is its own design. Other HMI tools showed what a tool of this kind should offer; nothing of theirs is in it. To keep HmiCraft legally and technically independent:

1. Share only **generic industry concepts** with other HMI tools (e.g. "HMI tools have state groups and page transitions").
2. File formats, package layouts, property and type names, protocol messages and code structure are HmiCraft's own, defined in this spec. Do **not** take any of them from another product.
3. Do **not** use another product's shipped assets: sample projects, shaders, icons, fonts, textures, models, HDRs.
4. Do **not** decompile, disassemble or debug another product for HmiCraft development. If an interoperability importer is ever wanted (P2+), get legal advice first.
5. Do **not** name other HMI products in the code, the documents or the marketing of HmiCraft, and keep private notes about them out of the repository.
