# 9. Architecture

## 9.1 Tech stack

| Area | Choice | Notes |
|---|---|---|
| Language | TypeScript 5.x, `strict` | Rust only inside `src-tauri` |
| Monorepo | pnpm workspaces | |
| Desktop shell | Tauri 2.x | Windows, macOS, Linux |
| UI | React 19 + Vite | |
| UI state | Zustand for editor UI state; the project model lives in `packages/model` | |
| Docking panels | dockview | Or an equivalent MIT docking library |
| Expression editor | CodeMirror 6 | Custom language mode and autocomplete |
| Engine | C++ (`native/`, [Docs/plans/native-engine.md](../plans/native-engine.md)): its logic and its drawing (2D and 3D on OpenGL ES 3.0 / WebGL 2) | The same code runs on a target and, as WebAssembly, in the editor, Play, device preview and web export. FreeType and HarfBuzz for text, Yoga 3.2.1 (C++) for layout |
| 3D math in the editor | three.js | The scene editor's handles, camera and selection; the deploy tool's EXR reading |
| Schemas | JSON Schema 2020-12, Ajv 8, json-schema-to-typescript | |
| Immutable updates | Immer (with patches) | Patches feed undo, Play hot-reload and device sync |
| Tests | Vitest, Playwright, pixelmatch, fast-check; WebdriverIO + tauri-driver for app smoke tests | |
| Rust crates | tokio, axum (HTTP + WebSocket), notify (file watching), image (thumbnails), trash, serde/serde_json, reqwest with the system's TLS and keyring (the Claude panel) | |

Pin exact versions in the lockfile. Upgrade dependencies deliberately, one at a time, with the conformance and golden-image suites green. Only permissive licenses are allowed ([01 § 1.8](01-product.md#18-constraints)); `pnpm licenses:check` checks this.

## 9.2 Repository layout

```
hmicraft/
├─ apps/
│  ├─ editor/              React UI. Runs inside Tauri, or in a plain browser for tests.
│  │  └─ src-tauri/        Rust: file system, watcher, preview server, OS integration
│  └─ player/              player-web shells: Play iframe page, device page, export template
├─ packages/
│  ├─ schema/              JSON Schemas, props.json, generated TS types, migrations
│  ├─ expr/                Expression parser, type checker, compiler/evaluator
│  ├─ model/               Project store, commands, undo/redo, validation, deterministic serialization
│  ├─ runtime-core/        What players share: the Player and RenderBackend interfaces (§9.3), a
│  │                       stand-in drawing for tests, data/easing/path/3D helpers, the
│  │                       behavior-test runner
│  ├─ logic-native/        The engine's logic as WebAssembly, behind the Player interface (§9.4)
│  ├─ renderer-native/     The engine's drawing as WebAssembly, behind RenderBackend (§9.4)
│  ├─ vector/              Pure vector helpers: path geometry, SVG images, gradients, colors
│  ├─ deploy/              Packages for the native engine (12), and the preparation of assets
│  ├─ protocol/            Message types, codecs, patch batching
│  ├─ std-library/         Standard components and project templates (as HmiCraft documents), 3D library
│  └─ ui-kit/              Shared React controls: color picker, number scrubber, tree, etc.
├─ native/                 The engine in C++: logic, drawing, the Windows player, its tests
├─ conformance/            Fixture projects, input scripts, expected values and traces, golden images
├─ samples/drive-demo/     The golden demo project
└─ docs/spec/              This specification
```

### Dependency rules

```mermaid
flowchart LR
  schema --> expr
  schema --> model
  expr --> model
  schema --> runtime
  expr --> runtime[runtime-core]
  runtime --> logic[logic-native]
  runtime --> renderer[renderer-native]
  logic --> player[apps/player]
  renderer --> player
  protocol --> player
  model --> editor[apps/editor]
  protocol --> editor
  logic --> editor
  renderer --> editor
  uikit[ui-kit] --> editor
  std[std-library] --> editor
```

- `schema`, `expr`, `model` and `runtime-core` must **not** import DOM APIs, the engine's drawing, three.js, React or Tauri. Their `tsconfig` uses `lib: ["ES2022"]` (no DOM), and lint rules forbid those imports. This keeps the core portable and testable headless.
- The engine's logic reaches the drawing only through `RenderBackend` (§9.3) and time only through `step(dt)` and an injected clock.
- The editor's design canvas uses the **same** engine as Play, a device and a target (`logic-native` with `renderer-native`, in design mode). The canvas and Play are WYSIWYG by construction.

## 9.3 Key interfaces

These signatures are normative in shape. Names may be refined during implementation, but the responsibilities must stay where they are. The implemented contracts are `packages/model/src/types.ts`, `packages/runtime-core/src/player.ts`, `packages/runtime-core/src/backend.ts` and `apps/editor/src/platform/types.ts`.

```ts
// packages/model
interface ProjectStore {
  readonly projectId: string;
  getDoc(id: DocId): Doc | undefined;
  listDocs(kind?: DocKind): readonly Doc[];
  apply(cmd: Command): StoreChange;              // pure document change; produces patches + inverse
  undo(): StoreChange | null;
  redo(): StoreChange | null;
  subscribe(fn: (change: StoreChange) => void): Unsubscribe;
  validate(docIds?: readonly DocId[]): readonly Problem[];
  serialize(docId: DocId): string;               // deterministic text (04 § 4.4)
  dirtyDocs(): readonly DocId[];
}
interface Command {
  label: string;
  coalesceKey?: string;                          // merges continuous gestures into one undo entry
  run(draft: DraftProject): void;
}
interface StoreChange {
  label: string;
  docIds: readonly DocId[];
  patches: readonly JsonPatchOp[];               // RFC 6902, per document
  inverse: readonly JsonPatchOp[];
}

// packages/runtime-core
interface Player {
  load(bundle: Bundle, options: PlayerOptions): void;
  step(dtMs: number): FrameStats;
  dispatch(input: InputEvent): void;             // pointer, wheel, key (queued for phase 2)
  applyDocChange(change: DocChange): ApplyResult;// docPatch / docSet / docRemove (08 § 8.3)
  setDataOverride(path: string, value: unknown | null): void;
  control(cmd: ControlCommand): void;            // pause, resume, step, restart, timeScale
  pinState(instancePath: string, group: string, state: string | null): void; // design mode
  previewStateTransition(instancePath: string, group: string, to: string): number; // design mode: ms until it ends
  scrubAnimation(instancePath: string, name: string, tMs: number | null): void; // design mode
  getDisplayedValue(nodePath: string, prop: string): { value: unknown; layer: Layer };
  getLayoutBox(nodePath: string): LayoutBox | null; // parent space, untransformed
  getWorldBox(nodePath: string): Quad | null;    // for editor overlays and picking
  pick(x: number, y: number): readonly string[]; // design mode: node paths, top-most first
  rootInstancePath(): string | null;
  snapshot(options?: { includeValues?: readonly string[] }): PlayerSnapshot; // navigators, states, overlays
  onTrace(fn: (entry: TraceEntry) => void): Unsubscribe;
  onLog(fn: (entry: LogEntry) => void): Unsubscribe; // Console: runtime errors/warnings and `log`
  setTheme(theme: string): void;                 // same as the setTheme / setLocale actions
  setLocale(locale: string): void;
  getData(path: string): unknown;                // live data value, for the Data panel
  resetRoot(screenId: string): void;             // reset the root navigator ("Play from here")
  stats(): PlayerStats;                          // nodes, bindings, instances (perf HUD)
  setClock(nowMs: () => number): void;           // source of time.now
  dispose(): void;
}
interface PlayerOptions {
  mode: 'design' | 'play';
  deviceProfile: DeviceProfile;
  locale: string;
  theme: string;
  seed: number;
  backend: RenderBackend;
  rootDocId?: string;                            // design: host document at the root; play: start screen
}

interface RenderBackend {
  createNode(id: RenderId, type: RenderNodeType): void;
  updateNode(id: RenderId, update: RenderNodeUpdate): void;  // resolved props, box, world transform, clip
  setChildren(id: RenderId, children: readonly RenderId[]): void;
  removeNode(id: RenderId): void;
  setRoot(id: RenderId | null): void;
  measureText(style: TextStyle, text: string, maxWidth: number | null): TextMetrics;
  loadAsset(asset: BundleAsset): Promise<AssetInfo>;
  pick3d?(viewport: RenderId, x: number, y: number): PickResult | null;   // P1
  render(): RenderStats;
  dispose(): void;
}

// apps/editor — platform abstraction
interface PlatformServices {
  fs: {
    readText(path: string): Promise<string>;
    readBinary(path: string): Promise<Uint8Array>;
    writeTextAtomic(path: string, text: string): Promise<void>;
    copyFile(from: string, to: string): Promise<void>;
    list(dir: string, opts: { recursive: boolean }): Promise<FileEntry[]>;
    rename(from: string, to: string): Promise<void>;
    trash(path: string): Promise<void>;
    watch(dir: string, fn: (e: FsEvent) => void): Unsubscribe;
  };
  dialogs: {
    pickFolder(): Promise<string | null>;
    pickFiles(f: FileFilter[]): Promise<string[]>;
    pickExportFolder?(): Promise<string | null>; // P1 web export: grants writes to that folder only
    reopenFolder(path: string): Promise<string | null>; // recent projects: only folders picked before
  };
  recents: RecentProjects;                       // list, opened, forget, pin (07 § 7.2)
  newProjects: NewProjects;                      // folder, pickFolder, create(name)
  frame?: WindowFrame;                           // the window, for the title bar the page draws (07 § 7.1)
  assetUrl(projectRoot: string, relPath: string): string;
  previewServer?: PreviewServer;                 // P1: interfaces, start, stop, putFile, setAssets, send, disconnect
  shell: { reveal(path: string): void; openExternal(url: string): void };
}
```

Implementations of `PlatformServices`:

- `TauriPlatform`: production.
- `MemoryPlatform`: in-memory files, for unit and e2e tests in a plain browser.
- `BrowserPlatform` (optional): File System Access API, Chromium only; a development convenience.

A `NullRenderBackend` with fixed, synthetic font metrics makes `runtime-core` fully testable without a GPU.

## 9.4 Rendering architecture

- **One engine.** Artz, the C++ engine ([Docs/plans/native-engine.md](../plans/native-engine.md)) runs the logic and draws, natively on a target (OpenGL ES 3.0; the Windows player) and as WebAssembly on WebGL 2 in the editor's canvas and 3D scene views, Play, the pictures Claude sees, device preview and web export. The logic of version 1 (TypeScript) and its drawing (PixiJS and three.js) were removed in stage 7; they stay in git.
- **The drawing** (`packages/renderer-native`) implements `RenderBackend` with the engine's drawing (`native/web/editor.cpp`, one module instance and one WebGL 2 context per canvas). The changes of a frame go to the engine as one message; assets are prepared by the deploy tool's own steps (`packages/deploy` `prepareAsset`), so the editor and a package start from the same pictures, models, light and fonts. 2D and 3D share the context; text is shaped by HarfBuzz and drawn from FreeType outlines.
- **The logic** (`packages/logic-native`) runs the engine's logic (`native/logic`, compiled by `native/web/logic.cpp`) behind the `Player` interface. The editor's bundle becomes a package of documents only (`packages/deploy` `DocumentPacker`); pictures, fonts and models reach the drawing as above. A change while it runs is a new package from the same packer: texts and expressions keep their numbers, and documents whose bytes did not change keep their values, so the running logic updates in place. One module instance per window serves every player.
- **Pages that cannot fetch the editor's files.** The sandboxed Play page gets the engine's two modules and its built-in font as bytes in `init.engine` ([08 § 8.1](08-preview-and-protocol.md)). The page of device preview and web export carries them as files next to it (`player/`).
- **Retained mode.** The logic only calls `updateNode` for nodes whose resolved values changed during the step. The drawing keeps its tree and never rebuilds it each frame; it draws again only what changed.
- **Context loss.** On `webglcontextlost`, the drawing recreates its GPU resources from the bundle, re-syncs all nodes and logs a warning.
- **Few contexts.** A page has room for 16 WebGL contexts (Chromium); for the next one the browser takes the oldest away, and a canvas on screen turns white. A context counts until it is lost on purpose or garbage collected, so a drawing that ends gives its own back at once (`NativeBackend.dispose`). In the editor a document tab has a drawing while it is in front or holds the active document, and behind other tabs only the six seen last keep theirs (`canvas/live-tabs.ts`); a tab that is seen again gets a new one and looks as before, because its zoom, selection, pins, playhead and camera live in the stores. Pictures (the minimap, project thumbnails, what Claude sees) are drawn three at a time.
- **Editor overlays** (selection, handles, guides, snapping lines, layout bounds) are drawn in an HTML/SVG layer above the canvas, positioned by `getWorldBox()`. They stay crisp at any zoom without re-rendering the scene.

## 9.5 Testing strategy

There is no CI service (removed after 1.0.0): these checks run on the reference laptop before each release, `pnpm check` the first of them.

| Layer | What | How |
|---|---|---|
| Unit | `expr` (every operator and function, edge cases), `model` (commands, undo/redo, serialization determinism, migrations), the engine's logic through the `Player` interface (`packages/logic-native`), the engine in C++ (`native/tests`, doctest) | Vitest, doctest |
| **Conformance** | Every rule in [05](05-runtime-semantics.md) and [06](06-expressions.md) | `conformance/<name>/`: a mini project + `script.json` (dt steps and timestamped inputs) + `expected.json` (displayed values at checkpoints, plus the trace log). Runs headless on `NullRenderBackend`. Each fixture is tagged with the spec sections it covers; a test fails if any 05/06 subsection has no fixture. Target ≥ 300 fixtures by v1. |
| Golden images | Rendering of every node type, paint, text option, clip, blend, and 3D materials/lights | `pnpm golden` (`tools/golden`) drives a pinned browser (Chrome for Testing, version in `conformance/golden/reference-browser.json`; a release runs it with `--strict`) over the DevTools Protocol, headless with software GL (SwiftShader), and renders each fixture in `conformance/golden/` with the player. Every capture is taken twice and must be identical. Compared with pixelmatch: threshold 0.1, at most 0.1% of pixels differing. References belong to one browser build and OS; CI pins its browser (`GOLDEN_BROWSER`). |
| Schema | All samples, templates and fixtures validate; invalid fixtures produce the expected problem codes | Vitest + Ajv |
| Editor | Component tests; end-to-end flows (create project, draw, bind, add states, play, save and compare files) | React Testing Library; Playwright on the browser build with `MemoryPlatform` |
| App smoke | Launch, open sample, play, save, preview server on/off | `tools/acceptance/desktop-smoke.ts` drives the release build's WebView2 over CDP on Windows; tauri-driver (WebKitWebDriver under Xvfb) is planned for Linux; macOS is manual per release (WKWebView has no CDP) |
| Performance | Binding throughput, layout of 2,000 nodes, golden demo frame times | Benchmarks (`pnpm perf:ci`) with relative thresholds (>10% regression fails), plus a manual run on reference hardware per milestone |
| Robustness (P1) | Expression parser, JSON loading, malformed assets never crash | fast-check property tests; corrupted-file fixtures |

The conformance suite is the **contract** for the engine: its logic passes the same fixtures in the editor (`packages/logic-native`, WebAssembly) and natively (`native/tools/conformance.ts`).

## 9.6 Non-functional requirements

**Reference laptop:** 4-core/8-thread CPU (2021 or newer), 16 GB RAM, integrated GPU (Intel Iris Xe, AMD Radeon 680M or Apple M1), 1920×1080 display.

**Accepted for v1:** the development laptop (Intel Core i5-10300H from 2020, 4 cores/8 threads, 24 GB RAM, measured on its integrated Intel UHD Graphics, 1920×1080 display) counts as the reference laptop. Its CPU and GPU are below the specification above; it has more RAM ([10 § 10.5](10-roadmap.md#105-open-questions) question 12).

| Area | Requirement |
|---|---|
| Startup | Cold start to start page ≤ 3 s; open the golden demo ≤ 2 s; start Play ≤ 1.5 s |
| Editing | Pan/zoom ≥ 60 fps with 2,000 nodes in a document; selection feedback ≤ 50 ms; Inspector edit visible on canvas the next frame |
| Save | ≤ 200 ms for the golden demo |
| Play | Golden demo at 60 fps, p95 frame ≤ 16.7 ms, at 1920×1080 |
| Expressions | 5,000 binding evaluations ≤ 2 ms |
| Device preview (P1) | Edit → device ≤ 300 ms on LAN; golden demo on Raspberry Pi 5 ≥ 30 fps at 1920×1080 (goal: 60) |
| Memory | Editor ≤ 1.5 GB with the golden demo open and playing |
| Long runs | Memory and time per frame stay flat while a display runs for hours. The engine gives back the light effects of screens that were left, the fonts of texts whose size is animated, and the runs of animations that start again and again (`native/tests/long_run_test.cpp`; `proof_engine --soak` plays any package for as long as wanted) |
| Reliability | Lose no more than 30 s of work on a crash; a corrupt document never prevents opening the project |
| Install size | ≤ 80 MB per platform |
| Platforms | Windows 10/11 x64, macOS 13+ (arm64, x64), Ubuntu 22.04+ x64 |

## 9.7 Security and privacy

- **Tauri capabilities.** Expose only the commands the editor needs. File access is scoped to opened project folders, the app-data folder (which holds the sample copy, `samples/DriveDemo`) and folders picked for an export. A folder opens without the folder dialog only when it is on the list of recent projects ([07 § 7.2](07-editor-ux.md#72-project-lifecycle)), which the shell alone writes: folders the user picked, and ones the shell created for a new project. For the start page the shell also reads the `project.hmc.json` of the listed projects and serves their one thumbnail file. The page may move, minimize, maximize, close and name its own window, because it draws the title bar. A web-export folder must be empty or hold an earlier web export, or it is refused before access is granted. A single-file export (e.g. the string table's CSV) gets list and create/replace access only, not read, rename or trash. No arbitrary process execution; only "reveal in file manager" and opening URLs in the default browser.
- **Content Security Policy.** The editor webview loads no remote scripts or styles. Its `connect-src` is limited to `'self'` (the editor's own bundled files, such as fonts and the engine's WebAssembly modules) and Tauri IPC. The editor never connects to its own preview server: device messages are relayed through IPC. Its `connect-src` also allows `blob:` and `data:` (asset bytes turned into object URLs), and its `frame-src` allows the Play scheme below.
- **Play CSP.** The desktop app serves `play.html` from its own `hmicraft-play:` scheme (`http://hmicraft-play.localhost/play.html`) with its own CSP: `default-src 'none'`; `script-src` with the page's inline-script hashes and `'wasm-unsafe-eval'`; `style-src 'unsafe-inline'`; `img-src`/`font-src` `blob: data:`; `media-src blob:`; `connect-src` `blob: data:` plus the URLs of data feeds that are **enabled** in the project and that the user **allowed** ([08 § 8.5](08-preview-and-protocol.md#85-external-data-feed-p1)), and nothing else; `worker-src blob:`; `base-uri 'none'`; `form-action 'none'`; `sandbox allow-scripts`. The editor sets the feed list through a Tauri command before loading the page, so the page can't widen its own list by reloading. The dev server serves the same CSP.
- **Drag and drop.** The desktop app turns off Tauri's own drag-and-drop handler, so OS files dropped on the editor arrive as HTML5 drops (WebView2 on Windows doesn't deliver them otherwise).
- **Player isolation.** The in-editor player runs in `<iframe sandbox="allow-scripts">` (no same-origin) and talks only through its `MessageChannel`.
- **No eval.** Expressions are interpreted ([06](06-expressions.md)). The CSP has `'wasm-unsafe-eval'` (the engine's modules) but not `'unsafe-eval'`; the modules are built without dynamic code (Emscripten `-sDYNAMIC_EXECUTION=0`). Models compressed with Draco and KTX2 textures are not read by the engine yet: such an asset fails with an error naming the extension.
- **Projects from someone else.** Opening, editing and playing one runs no program and calls no computer: a data feed in it waits until the user allows its address ([08 § 8.5](08-preview-and-protocol.md#85-external-data-feed-p1)). Its texts stay texts in what Deploy writes: names, units and CAN names go into a kit's CMake file, C headers, settings and Markdown on one line, as a comment, a string or plain text that they cannot end, without characters nobody sees (`packages/deploy/src/plain.ts`), and the brief tells a coding agent that they are data.
- **Untrusted input.** Imported files are treated as untrusted. Limits:
  - images ≤ 16,384 px per side,
  - models ≤ 200 MB,
  - CSV ≤ 50 MB.
  Decoding happens in the player or a worker; failures are contained and reported.
- **Claude link.** Off by default; loopback-only, token-protected, closed to web pages ([11 § 11.2](11-agent.md#112-the-claude-link)). The agent works through the model commands and the project folder's scoped file access; it gets no other file access and runs no programs. `.mcp.json`, which holds the token, is kept out of Git.
- **Claude panel.** The API key is in the system's credential store and is read only by the shell, which sends the requests to one fixed address; the webview cannot read the key back and its CSP stays closed ([11 § 11.7.1](11-agent.md#1171-the-key-and-the-network)). Replies are shown without markup, links or remote pictures. The agent has the same tools and limits as over the link.
- **Preview server.** Off by default; LAN-bound, token-protected and read-only ([08 § 8.4](08-preview-and-protocol.md#84-on-device-preview-p1)).
- **Privacy.** No telemetry. No network traffic unless the user enables device preview, allows a data feed, or (P1, opt-in) turns on update checks, or sends a message in the Claude panel. The Claude link only listens on this computer; what Claude Code reads through it goes to Anthropic under the user's own account, and the dialog says so. Crash reports are P2, opt-in, and the user can review them before sending.
- **Supply chain.** Lockfiles committed; `pnpm audit` and `cargo audit` before a release; license allowlist check; signed release builds (code-signing certificates per platform, when available).

## 9.8 Packaging and distribution

- Windows: NSIS installer. macOS: universal app and DMG (notarized when an Apple developer account is available). Linux: AppImage and `.deb`. `tauri build` makes them. Until signing certificates exist, a release ships an unsigned zip of the Windows app on its GitHub release page.
- Signed auto-updates via the Tauri updater: P1, opt-in.
- Every build includes `THIRD_PARTY_NOTICES.md`, generated from the dependency tree, plus licenses of bundled fonts and sample assets, installed under `licenses/` in the resource folder and shown by **About HmiCraft and licenses** (start page and command palette).

## 9.9 Conventions

- TypeScript `strict`, no `any` in `schema`, `expr`, `model` or `runtime-core`. ESLint + Prettier; `cargo clippy -D warnings` for Rust.
- Public functions in core packages have doc comments.
- **Prop defaults** come only from `props.json`. Never hard-code a default elsewhere.
- **Test naming.** Tests that implement a spec rule are named with the section, e.g. `05.5 visible true→false switches at end of transition`.
- Spec changes go through a pull request that updates both this folder and the affected conformance fixtures.
