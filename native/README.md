# Artz, HmiCraft's engine

Artz is our own engine in C++, made for HmiCraft alone: the same code draws in the editor (as WebAssembly with WebGL 2) and on the
target (as a program with OpenGL ES 3.0). Plan, stages and results:
[Docs/plans/native-engine.md](../Docs/plans/native-engine.md).

**State: stages 0 to 7 are built.** The engine is HmiCraft's only engine: its logic and drawing run
the editor's canvas and 3D views, Play, the pictures Claude sees, device preview and web export as
WebAssembly, and play projects in a Windows program, _HmiCraft Player_ (_Play › Play in a Windows
program_, _File › Deploy › Windows…_). All 516 behavior tests pass with it. What the engine can do so far: [native-parity.md](../Docs/plans/native-parity.md).

| Folder                     | Content                                                                                                                                                                     |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `core/`                    | Logic, without operating system and graphics: values, expressions, packages, pictures and models as data                                                                    |
| `text/`                    | Fonts, shaping, widths, line breaks                                                                                                                                         |
| `render/`                  | 2D and 3D drawing with OpenGL ES 3.0                                                                                                                                        |
| `logic/`                   | The player: documents, nodes, props, expressions, layout (Yoga), states, actions, data, feeds, input, animations, pages, overlays and 3D scenes (stage 5)                   |
| `host/`                    | The tree of render nodes that the logic keeps up to date, its assets and its pictures (`Drawing`)                                                                           |
| `engine/`                  | The engine on a target: opens a package, runs the logic, draws, fits the screen into a window (`artz::engine::Engine`), and its C interface `artz_engine.h`                 |
| `player/`                  | HmiCraft Player for Windows: plays a package in a window, through the C interface only; `player/common/` holds what it shares with the kits' app (settings, the check, PNG) |
| `kit/`                     | What every integration kit carries besides the engine: its CMake build and the template app with the four places of a system (Docs/plans/deployment-and-can.md § 3)         |
| `web/`                     | The drawing for the editor as WebAssembly (`packages/renderer-native`)                                                                                                      |
| `platform/`                | What each system needs of its own: a window with OpenGL ES on Windows                                                                                                       |
| `prepare/`                 | Runs only in the deploy tool, as WebAssembly: pictures, texture compression, environment light                                                                              |
| `proofs/`                  | The programs that prove a stage                                                                                                                                             |
| `tests/`                   | Unit tests (doctest)                                                                                                                                                        |
| `tools/`                   | Downloading the libraries, building, recording scenes, comparing pictures                                                                                                   |
| `third_party/`             | List of the libraries with versions and checksums, licenses                                                                                                                 |
| `.deps/`, `build/`, `out/` | Downloads and output, not in git                                                                                                                                            |

## Build

Needs Visual Studio 2022 with C++, CMake and Node 24.

```powershell
node native/tools/fetch-deps.mjs
```

Downloads the libraries of `third_party/deps.json` and checks them. Emscripten is the large one
(0.7 GB, 1.8 GB unpacked) and only needed for the web build.

```powershell
node native/tools/build.mjs windows --test
```

```powershell
node native/tools/build.mjs web
```

## The proofs

1. The fixtures must be packed: `native/tools/package-proof.mts`, and `browser-pack.ts` for those with
   vector pictures. For the 500 texts, `native/out/fonts/InterVariable.ttf` must exist.
2. Recordings (`.hcr`, in `native/out`) are what the drawing part of the engine was told by the logic
   of version 1 during stages 2 to 4; they were made by a tool that left with that logic. With them:
   `proof_scene <folder> <scene.hcr>…` draws them in a Windows program (`proof_scene_fast` on the
   second graphics chip of a laptop, `proof_scene --show <scene.hcr>` in a window);
   `node native/tools/web-proof.ts [--hardware | --app] <scene>…` draws them in a browser or in the
   built desktop app; `node native/tools/compare.ts <left> <right> <scene>…` compares two sets of
   pictures.
3. `proof_render_random <scene.hcr> <count>` changes random screens many times: what the 2D renderer
   keeps between frames must give the same picture as drawing from scratch. `proof_render_random3d
<changes> <scene.hcr>…` does the same with the 3D scenes of recordings.
4. `proof_text <texts.hcr>` compares the widths and line breaks of 500 texts.
5. `proof_drawing <changes> <scene.hcr>…` gives each recording to the editor's live tree node by node,
   compares its picture with the proof player's, then shakes the tree and compares again.
6. `node --experimental-strip-types tools/golden/run.ts` draws the golden fixtures with the engine in
   the editor's code (WebAssembly) and compares them with `expected.png`.
7. `native/tools/conformance.ts [--step 5c | --all]` packs the behavior tests, plays them with the
   engine's logic (`artz_conformance`) and compares the answers with `expected.json` by the rules of
   the shared runner. `native/tools/props-table.mts` writes the prop table of the logic from
   `packages/schema/props.json` (`--check` tells whether it is current).
8. `native/tools/engine-golden.mts [<text>…]` plays the golden fixtures with the whole engine as on a
   target (`proof_engine`) and compares the pictures with `expected.png`, and with the recordings
   drawn on this computer (`native/out/pictures`).
9. `proof_engine --damage <count> <package>…` changes random bytes of packages and plays what still
   opens, with random touches: nothing may crash. With `--suffix -asan --sanitize` it stops at the
   first wrong use of memory (put the ASan runtime of Visual Studio on `PATH`).
10. `native/tools/logic-speed.mts [<project folder>…]` measures one frame of the logic on your
    projects (`artz_conformance --speed`, which also counts the processor cycles of the logic itself:
    other programs do not change them).
11. `proof_engine --speed <package> [<width>x<height>] [<frames>] [--profile]` plays a package off
    the screen and times the logic, the drawing and the whole frame with the graphics chip's work.
    `proof_engine_fast` is the same program on the faster chip of a laptop with two, as HmiCraft
    Player runs; `ARTZ_SLOW=<ms>` lists the frames whose drawing took longer.
12. `proof_engine --soak <package> <minutes>` plays a package with random taps and drags as fast as
    it can and prints its memory every 30 s (a leak shows as a working set that keeps growing;
    `ARTZ_SOAK_TAPS=0` leaves the taps out). `ARTZ_SWEEP_ALWAYS=1` makes the logic free removed nodes
    at every step: with a `--sanitize` build a pointer kept after its node went shows at once.
    `native/tools/conformance.ts` runs another build when `ARTZ_CONFORMANCE_PROGRAM` names it.
13. `native/tools/feeds-check.mts` runs HmiCraft Player with `--feeds` against a WebSocket server of
    its own: values in, writes out, connecting again after the server closes, and a CAN frame in
    whose effect sends a CAN frame out (over the feed and through `artz_on_can_send`).

## Checks

The proofs above compare the engine with answers it gave before. Two checks ask someone else:

- **Outside check**, `native/tools/outside-check.mts [layout] [text] [pictures] [numbers] [colors] [png]`:
  the engine against programs other people wrote. Exit 0 when all parts agree, 1 when one differs.

  | Part       | The engine's …                                                                              | … against                                               |
  | ---------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
  | `layout`   | boxes of 240 random stacks                                                                  | a browser's flexbox, to 0.05 px                         |
  | `text`     | line widths, line breaks and where a line sits, drawn with the real fonts                   | a browser with the same font file                       |
  | `pictures` | shapes, strokes, arcs, gradients, opacity, blend modes, transforms, clips, image fits, text | a browser's drawing of the same thing in CSS and Canvas |
  | `numbers`  | `str`, `fixed`, `formatNumber`, math functions, plural forms, day and month names, cases    | JavaScript and its language data (ICU/CLDR)             |
  | `colors`   | `mix`, `lighten`, `darken`                                                                  | a browser's OKLab                                       |
  | `png`      | the player's PNG reader and writer                                                          | a second PNG library, every filter and compression      |

  Where HmiCraft's rule differs from the reference on purpose, the tool says so next to the case
  (05 § 5.4.2 for stacks). A known difference that is not decided yet is printed as `open` and does
  not fail the check; none is open now. Not covered: 3D drawing and CAN decoding, which have no second program here
  to ask.

- **Kit check**, `native/tools/kit-check.mts`: a deployed kit is complete, builds by itself and
  draws the reference frames (Docs/plans/deployment-and-can.md § 3.7).

## The editor's logic

```powershell
node native/tools/logic-wasm.mjs
```

Builds `web/logic.cpp` and copies the module to `packages/logic-native/src/generated/`, where the
behavior tests and the player tests run it (`corepack pnpm --filter @hmicraft/logic-native test`).
Run it after every change of the C++ code of the logic; a test fails until then.

For a profile, `node native/tools/build.mjs web --target artz_logic_web --symbols --suffix -prof`
keeps the names of functions in the module.

## The editor's drawing

```powershell
node native/tools/editor-wasm.mjs
```

Builds `web/editor.cpp` and copies the module to `packages/renderer-native/src/generated/`. Run it
after every change of the C++ code that draws; a test fails until then.

## HmiCraft Player

```powershell
node native/tools/player-exe.mjs
```

Builds the program (`HmiCraftPlayer.exe`) and copies it, with the licenses of what it contains, to
`apps/editor/src-tauri/native/`, which the desktop app bundles; run it before building the app.

```powershell
native/build/windows-release/HmiCraftPlayer.exe project.hcpkg --stats
```

Options: `--screen <id>`, `--device <id>`, `--locale <code>`, `--theme <name>`,
`--size <width>x<height>`, `--fullscreen` (F11 switches), `--feeds` (connect the project's data
feeds, WebSockets of [08 § 8.5](../Docs/spec/08-preview-and-protocol.md#85-external-data-feed-p1);
`engine/src/feeds_windows.cpp`, on Windows' own WinHTTP, or the engine's own client of
`feeds_sockets.cpp` with `ARTZ_FEEDS=sockets`), `--quiet` (no dialog on problems),
`--stats` (speed once a second), `--writes` (what the project writes to its data and the CAN
frames it sends, one line each as it happens), `--frames <n>` and `--picture <file.rgba>` (for
tests), `--record-check` (draws the reference frames of `check/frames.txt` next to the package, as
Deploy does for a kit) and `--check [--check-out <folder>]` (draws them again and compares; exit 0
pass, 1 a frame differs, 2 could not run). Without a package it plays `project.hcpkg` next to it, with the settings of `player.cfg`
there, as _Deploy › Windows_ writes them. A program of your own uses the engine the same way,
through `engine/include/artz_engine.h`. CAN frames reach it with `--feeds` from a bridge such as
`tools/can-bridge/`; a program of your own passes them with `artz_can_frame` and gets the project's
with `artz_on_can_send`.

## Packages

A package (`.hcpkg`) is one file with everything the engine needs to play a project
([12](../Docs/spec/12-native-package.md)). `packages/deploy` makes it:

```powershell
corepack pnpm --filter @hmicraft/schema exec tsx D:/HmiCraft/packages/deploy/node/pack.mts <folder> <out.hcpkg>
```

- `native/tools/package-proof.mts` packs every test project twice, opens the packages in C++
  (`artz_package_proof`) and compares them with the projects.
- `artz_package_proof damage <count> <package>…` changes random bytes; nothing may crash. Build it with
  `--suffix -asan --sanitize` to stop at the first wrong use of memory.
- `native/tools/browser-pack.ts` packs in a browser window: the bytes must be those from Node.
- `native/tools/prepare-proof.mts` compares prepared pictures and light in both builds. After a change
  in `native/prepare` or in the files it uses, run `node native/tools/prepare-wasm.mjs`; a test
  fails until then.
- `native/tools/parity.mts` writes the list of what is done and what is open.

## Rules

- C++17, no exceptions from our code. Warnings are errors.
- The result must not depend on the compiler or the system: no fast math, no contraction of
  `a * b + c`, no sine, cosine or power function of the C library where logic or layout uses it.
- Shaders are the same text everywhere. Edges of 2D shapes are calculated in the shader; letters and
  paths are masks calculated on the processor with whole numbers.
- Every library has its version, license and checksum in `third_party/deps.json`.
