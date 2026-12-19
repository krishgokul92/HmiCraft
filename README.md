# HmiCraft

**Version 1.0.0**, the first release (19 December 2026). What is in it: [CHANGELOG.md](CHANGELOG.md).
Source and problem reports: [github.com/krishgokul92/HmiCraft](https://github.com/krishgokul92/HmiCraft).

An editor for prototyping car and embedded HMIs: instrument clusters and center displays in 2D
with 3D scenes, states, animations, live data and CAN signals, a Play mode, preview on a device
over the LAN, and a deploy step that makes an integration kit for a car's own program.

HmiCraft draws and runs everything with one engine of its own, **Artz**, written in C++ for
HmiCraft alone. The same code runs in the editor (as WebAssembly on WebGL 2) and on a target (as
source to build, on OpenGL ES 3.0), so what you design is what the target shows.

The specification is in [Docs/spec](Docs/spec/README.md). The bundled sample is the "Drive Demo";
[Docs/tutorial/drive-demo.md](Docs/tutorial/drive-demo.md) builds it step by step in the editor,
and the in-app Learn panel (command palette › _Help: Learn panel_) builds a short version.

To start a project, the start page offers ten designed starter templates that work in Play from the
first minute (two clusters, a center display, a head-up display, a motorcycle dash, an e-bike
display, a phone app, a machine panel, a round thermostat and a charging station) and six short
lessons, each teaching one idea in a small project of its own.

## What it is, and what it is not

HmiCraft is a tool to design, try and hand over an HMI concept. Read these limits before you plan
with it:

- **It has run on Windows only.** The editor is built and tested on Windows 10/11. The code for
  macOS and Linux is there, but nobody has built or tested it.
- **No target has run it yet.** _File › Deploy_ makes a kit for QNX (cluster), Android (center
  display) or another platform: the data package, the data contract, Artz in source with a CMake
  build, a template app with four places to fill in, reference frames and a brief for a coding
  agent. Our own check builds each kind of kit on Windows and runs it against the reference
  frames. A QNX or Android build of a kit has not been made by us: the kit's own `--check` is how
  a team proves it on their device.
- **Not for safety functions.** HmiCraft has no functional-safety process and no separately
  monitored path for warning lamps. Use it for content without a safety rating (QM).
- **One engine, one tool.** Artz serves HmiCraft and nothing else: it is not a general engine, has
  no public roadmap of its own and reads only HmiCraft's packages.
- **A first release.** Version 1.0.0. Expect faults; the checks below say what is proven and how,
  and [issues](https://github.com/krishgokul92/HmiCraft/issues) is the place to report one.
- **No signed installer yet.** The download on the
  [release page](https://github.com/krishgokul92/HmiCraft/releases) is an unsigned zip of the app,
  so Windows warns before it starts it the first time. Or build it from source (below).

## How it is checked

| Check                          | What it proves                                                                                                                                                                                                                     |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm test`                    | Unit tests of the packages and the editor                                                                                                                                                                                          |
| Behavior tests (`conformance`) | The engine's logic gives the answers the specification asks for                                                                                                                                                                    |
| `pnpm golden`                  | The engine's pictures have not changed                                                                                                                                                                                             |
| Outside check                  | The engine agrees with programs other people wrote: a browser's flexbox, text widths, drawing and OKLab colors, JavaScript's number, plural and date rules, and a second PNG library ([native/README.md](native/README.md#checks)) |
| Kit check                      | A deployed kit is complete, builds by itself and draws the reference frames                                                                                                                                                        |
| Desktop smoke test             | The built app starts, opens, plays, saves, previews and deploys                                                                                                                                                                    |

The first three compare the engine with answers it once gave itself. The outside check is the one
that can show the engine is wrong, and it prints the differences that are still open.

## Get HmiCraft

There is no signed installer yet; build it from the source:

```powershell
git clone https://github.com/krishgokul92/HmiCraft.git
cd HmiCraft
corepack pnpm install
corepack pnpm dev
```

`pnpm dev` runs the editor in a browser at http://localhost:1420. For the desktop app (Windows),
with the prerequisites below:

```powershell
node native/tools/fetch-deps.mjs
node native/tools/player-exe.mjs
cd apps/editor
corepack pnpm exec tauri build --no-bundle
```

The first two lines build HmiCraft Player and gather the kit sources that _Play in a Windows
program_ and _Deploy_ use (they need Visual Studio 2022 with C++ and CMake,
[native/README.md](native/README.md#build)); without them the app runs, but those two commands
are missing. The app is `apps/editor/src-tauri/target/release/hmicraft-editor.exe`.

## Prerequisites

- Node.js 22.12 or newer (tested with 24).
- pnpm 12, pinned in `package.json`. Either run `corepack enable` once (it may need an
  administrator shell on Windows), or prefix every command with `corepack`, e.g.
  `corepack pnpm install`.
- For the desktop app: Rust (stable, via [rustup](https://rustup.rs)) and the
  [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS (WebView2 and
  the MSVC build tools on Windows; Xcode command line tools on macOS; `libwebkit2gtk-4.1-dev`
  and friends on Linux).

## Commands

| Command                                    | What it does                                                                             |
| ------------------------------------------ | ---------------------------------------------------------------------------------------- |
| `pnpm install`                             | Install dependencies                                                                     |
| `pnpm dev`                                 | Editor in a browser at http://localhost:1420 (files live in memory; Open sample works)   |
| `pnpm --filter @hmicraft/editor tauri dev` | Editor as a desktop app (needs Rust)                                                     |
| `pnpm check`                               | Format check, lint, typecheck, tests (run it before every commit)                        |
| `pnpm test`                                | Unit, conformance and round-trip tests (Vitest)                                          |
| `pnpm golden`                              | Golden-image tests in a pinned headless browser ([tools/golden](tools/golden/README.md)) |
| `pnpm perf`                                | Performance report for 09 § 9.6 ([tools/perf](tools/perf/README.md))                     |
| `pnpm codegen`                             | Regenerate schema types and validators after editing `packages/schema`                   |
| `pnpm licenses:check`                      | Fail on npm licenses outside the allowlist (`licenses:check:rust` for the crates)        |
| `pnpm notices`                             | Regenerate `THIRD_PARTY_NOTICES.md` after a dependency change                            |
| `pnpm assets:demo`                         | Regenerate the demo's procedural assets (car model, studio HDR)                          |
| `pnpm spikes`                              | M0 spike pages at http://localhost:5174                                                  |

Regenerate the golden demo with
`pnpm --filter @hmicraft/schema exec tsx ../../samples/tools/build-drive-demo.ts`.

Desktop builds: `pnpm --filter @hmicraft/editor tauri build` makes unsigned installers in
`apps/editor/src-tauri/target/release/bundle/` (the first run downloads the NSIS and WiX tools).
`node --experimental-strip-types tools/acceptance/desktop-smoke.ts` smoke-tests a built app on
Windows: launch, About, open sample, play, save, preview on and off, the Claude link and panel,
and the recent projects with their pictures.
`node --experimental-strip-types tools/acceptance/editor-session.ts` checks a served editor for
network traffic and Play context-loss recovery.

## Claude in HmiCraft

Claude can look at, edit and test the project you have open in the desktop app
([11](Docs/spec/11-agent.md)). Each edit is one Undo step, and nothing is saved until you save or
ask Claude to. What Claude reads, pictures included, is sent to Anthropic.

**In the editor:** choose **Ask Claude** in the toolbar, enter a Claude API key
([console](https://platform.claude.com/settings/keys)) and describe what you want. Anthropic charges
your account; the panel shows the cost and pauses at a limit you set ($2 per message at first). The
key is kept in the system's credential store.

- Ask for a new design in words, such as "a premium concept for a hybrid SUV, cluster and center
  display": Claude designs it live, with light, gradients, maps, covers, 3D cars and a driver
  assistance view, and working controls.
- Add a picture of a finished design and ask for the working screen: Claude measures the picture,
  builds the screen with live data and compares the two.
- Larger jobs show a plan and ask questions with buttons; HmiCraft checks the result before Claude
  says it is done.
- `design/brief.md` in the project keeps what was decided, `design/references/` the pictures. Earlier
  chats can be opened again.

**From Claude Code**, with your Claude plan:

1. Open a project and choose **Tools › Connect Claude Code…**, then **Start**.
2. The first time, choose **Set up this project folder**, or **Copy command** for every folder.
3. Start a Claude Code session in that folder, allow the server `hmicraft`, and ask, for example:
   _"Look at the open project in HmiCraft and add a battery gauge to the Home screen."_

The connection is off until you start it and works only on this computer.

## Layout

```
apps/editor/            React UI (Vite). Runs in Tauri or a plain browser.
apps/editor/src-tauri/  Rust shell: scoped file access, watching, dialogs, the device-preview
                        server, the Claude link's server, the Play page's own URI scheme and CSP, windows.
apps/player/            Player pages: the in-editor Play iframe, the device page and web export.
packages/schema/        JSON Schemas, props.json, generated types and precompiled validators.
packages/expr/          Expression language: parser, evaluator, built-ins, plurals, static checker.
packages/model/         Project store, commands, undo/redo, deterministic serialization, validation and lint.
packages/runtime-core/  What players share: the Player and RenderBackend interfaces, a stand-in drawing
                        for tests, data/easing/path/3D helpers, the behavior-test runner.
packages/logic-native/  The engine's logic as WebAssembly, behind the Player interface.
packages/renderer-native/ The engine's drawing as WebAssembly, behind RenderBackend.
packages/vector/        Pure vector helpers: path geometry, SVG images, gradients, colors.
packages/protocol/      Editor ↔ player protocol (MessageChannel and WebSocket).
packages/std-library/   Standard components, new-project templates, and the 3D library (cars, road, scenes).
packages/deploy/        Packages for the engine, and the preparation of pictures, models, light and fonts.
native/                 Artz, the engine, in C++: its logic and drawing, the Windows player, the kit, their tests (native/README.md).
conformance/            Behavior tests (the contract for the engine's logic) and golden images.
samples/drive-demo/     The golden demo; its generator and asset tools are in samples/tools.
tools/golden/           Golden-image runner.
tools/acceptance/       Browser and desktop acceptance checks.
tools/perf/             Performance report and benchmarks.
tools/models/           Makes the 3D library's cars, road users and road by rule (`pnpm models`).
spikes/                 M0 spikes (throwaway code) and their reports.
Docs/spec/              The specification.
Docs/acceptance/        v1 acceptance status, P0 traceability, performance report.
Docs/tutorial/          The Drive Demo tutorial.
```

Core packages must not use DOM, React, Pixi, three.js or Tauri; ESLint enforces this
([09 § 9.2](Docs/spec/09-architecture.md#92-repository-layout)).

## M0 spikes

See [spikes/reports/README.md](spikes/reports/README.md) for results and decisions, and for
how to run the spikes on other machines and inside each platform's webview.

## License

HmiCraft and Artz are under the [Business Source License 1.1](LICENSE): you may read, copy, change
and share the source and use it for anything that is not production use. On the change date in the
license each version becomes available under the Apache License 2.0. The Business Source License
is a source-available license, not an open-source one.

The libraries HmiCraft is built on keep their own licenses:
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Copyright 2026 The HmiCraft authors.
