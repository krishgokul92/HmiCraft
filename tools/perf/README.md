# Performance runner

Measures the non-functional targets of [09 § 9.6](../../Docs/spec/09-architecture.md#96-non-functional-requirements)
and writes the perf report the v1 checklist asks for
([10 § 10.3](../../Docs/spec/10-roadmap.md) "Performance"), plus the CI benchmarks of
[09 § 9.5](../../Docs/spec/09-architecture.md#95-testing-strategy) ("relative thresholds, > 10 %
regression fails").

No new dependencies and no test hooks in the app: the runner drives the **built** editor through
its UI over the Chrome DevTools Protocol (clicks, keys, wheel), like a user, in

- the **browser build** (`apps/editor/dist` served on 127.0.0.1) in a headless Edge/Chrome, once
  with software GL (SwiftShader, as CI and the golden images use) and once with the machine's GPU;
- the **desktop app** (Tauri + WebView2, Windows), through WebView2's DevTools port;
- **Node** for micro benchmarks (Vitest, one worker).

## Running

```sh
corepack pnpm perf --build            # build the editor, measure everything, write the report
corepack pnpm perf                    # same with the existing apps/editor/dist
corepack pnpm perf --quick --dry-run  # tooling check: short samples, report marked as dry run
corepack pnpm perf --only micro,sizes # just the Node benchmarks and artifact sizes
corepack pnpm perf --help             # every option
```

Output:

- `tools/perf/dist/perf.json`: every measurement with its details, the machine, the environments
  (git-ignored like every `dist/`);
- `Docs/acceptance/perf-report.md`: each 09 § 9.6 target with the measured value, pass/fail and the
  method; the machine's CPU, cores, RAM, GPUs, display and OS (read from the OS) next to the spec's
  reference laptop; the machine's load before and after; what was not measured and why.

**Run it on a quiet machine.** The targets are for the reference laptop (4-core/8-thread CPU from
2021 or newer, 16 GB, integrated GPU, 1920×1080). Other work on the machine (builds, test runs,
other agents) makes every number worse; the report records the CPU load before and after the run
and the busiest processes. `--dry-run` marks a report as a tooling check.

The desktop part opens the app's window on screen (it is maximized, like on a 1920×1080 display)
for a few minutes; don't type into it meanwhile.

### Options

| Option                                                    | Meaning                                                                                                          |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `--gpu both\|hardware\|swiftshader\|none`                 | GL paths of the browser build (default `both`)                                                                   |
| `--desktop auto\|<exe>\|none`                             | Desktop executable; `auto` takes `target/release`, else `target/debug` (also under `CARGO_TARGET_DIR`)           |
| `--only micro,sizes,browser,desktop`                      | Parts to run                                                                                                     |
| `--parts startup,play,memory,hotreload,save,undo,editing` | Editor scenarios                                                                                                 |
| `--no-scaling`                                            | Skip the synthetic large projects (desktop)                                                                      |
| `--launches <n>`                                          | Desktop launches for the cold-start numbers (default 3)                                                          |
| `--build`                                                 | Build the editor first (`pnpm --filter @hmicraft/editor run build`)                                              |
| `--url <url>`                                             | Measure an editor that is already served (e.g. the dev server)                                                   |
| `--quick`                                                 | Shorter samples                                                                                                  |
| `--dry-run`                                               | Mark the report as a dry run                                                                                     |
| `--report <path\|none>`                                   | Report path                                                                                                      |
| `--from <perf.json>`                                      | Only render the report from an earlier run's `perf.json`                                                         |
| `--merge <perf.json>`                                     | Keep an earlier run's numbers for the environments this run does not measure (e.g. re-run only `--only desktop`) |
| `--ci`, `--update-baseline`                               | CI benchmarks (below)                                                                                            |

| Environment           | Meaning                                                                                                   |
| --------------------- | --------------------------------------------------------------------------------------------------------- |
| `GOLDEN_BROWSER`      | Browser executable (default: Edge, then Chrome; see `tools/golden`)                                       |
| `GOLDEN_PROFILE_ROOT` | Where scratch browser profiles are created (deleted afterwards)                                           |
| `PERF_WORK_DIR`       | Scratch folder of the desktop run: executable copy, project copies, WebView2 profile (deleted afterwards) |

The browser always runs `--headless=new --inprivate --disable-sync` with a scratch profile
(`tools/golden/lib/browser.ts`). The desktop app runs from a copy of the executable with its own
WebView2 profile (`WEBVIEW2_USER_DATA_FOLDER`) and DevTools port
(`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`). It reopens only project folders listed in its app-data
`picked-folders.json`, so the run adds its scratch copies at the front of that list and removes
exactly those entries afterwards; the recent-projects list it uses lives in the scratch profile.
Nothing is built for the desktop (build it yourself, e.g. `npx tauri build --debug --no-bundle`, or
a release build for the numbers of record), and no installer is built.

## What is measured, and how

Times come from hooks injected into every frame at document start (`lib/instrument.ts`): the
moment an input event reaches the page, DOM conditions (checked on every mutation and frame) and
the animation frame after them; in the Play iframe, the protocol messages the player receives and
its `ready`. Cross-frame times use each document's `performance.timeOrigin`.

| 09 § 9.6                                | Measurement               | How                                                                                                                                                                                                                                                                                                                                                                      |
| --------------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Startup: cold start ≤ 3 s               | `startup.coldStart`       | Browser: fresh profile, HTTP cache off, navigation → frame after the start page is in the DOM. Desktop: process start → the start page's first contentful paint; first launch with a fresh WebView2 profile, later launches in the details                                                                                                                               |
| Startup: open golden demo ≤ 2 s         | `startup.openDemo`        | "Open sample" (browser, in-memory files) or the recent-list entry (desktop, from disk) → frame after the workbench shows the canvas                                                                                                                                                                                                                                      |
| Startup: start Play ≤ 1.5 s             | `startup.playStart`       | ▶ Play → first frame of the Play iframe after the player reported `ready`                                                                                                                                                                                                                                                                                                |
| Editing: pan/zoom ≥ 60 fps, 2,000 nodes | `editing.panZoom`         | A 2,048-node screen is built through the UI (`editing.document`: shapes, Select all, Duplicate 9× in a grid); wheel pan and Ctrl+wheel zoom every ~8 ms while the editor's frames are recorded                                                                                                                                                                           |
| Editing: selection feedback ≤ 50 ms     | `editing.selection`       | Click a node → frame after the selection outline changed (p95)                                                                                                                                                                                                                                                                                                           |
| Editing: Inspector edit next frame      | `editing.inspectorFrame`  | Type x + Enter in the Inspector; a pixel hash of the node's box, read each frame after the editor drew it, shows the first changed frame (1 = next)                                                                                                                                                                                                                      |
| Save ≤ 200 ms                           | `save.demo`               | Nudge, Ctrl+S → frame after the toolbar shows no unsaved changes (desktop: disk; browser: in-memory)                                                                                                                                                                                                                                                                     |
| Play 60 fps, p95 ≤ 16.7 ms, 1920×1080   | `play.<screen>`           | Every screen of the golden demo (start screen with ▶ Play, the others with "Play from here"): Play iframe frame intervals and the player's CPU time per frame (Perf HUD). In the browser the editor viewport grows until the Play canvas is 1920×1080 device px (emulated pixel ratios don't reach the out-of-process iframe); the desktop measures the maximized window |
| Expressions: 5,000 bindings ≤ 2 ms      | `micro.expr.bindings5000` | Node, best of 60 rounds of 5,000 evaluations of 10 typical bindings                                                                                                                                                                                                                                                                                                      |
| Device preview: edit → device ≤ 300 ms  | `preview.hotReload`       | Stand-in: Live edit (Play beside the design), nudge → Play frame after the `docPatch` arrived: the same patch path as device preview, without the LAN                                                                                                                                                                                                                    |
| Memory ≤ 1.5 GB                         | `memory.demoPlaying`      | Private bytes of the whole process tree (browser or app + WebView2) while the 3D page plays                                                                                                                                                                                                                                                                              |
| Install size ≤ 80 MB                    | `install.*`               | Installers under `target/release/bundle` if built; else the release executable as a stand-in                                                                                                                                                                                                                                                                             |

Related numbers: undo depth (1,000 steps, 01 § 1.6) and time per undo step, large-project scaling
on the desktop (golden demo + 5,000 / 20,000 / 100,000 generated nodes: open, save, memory), the
web bundle and executable sizes, and the micro benchmarks (2,000-node stack layout, golden-demo
runtime step without rendering, `setProps` on a 2,000-node screen).

**Frame rates follow the display.** Headless Edge and WebView2 with a GPU draw at the display's
refresh rate (144 Hz on a 144 Hz panel); SwiftShader draws at 60 Hz. The 60 fps targets pass when
the p95 frame interval is ≤ 16.7 ms (+ 0.3 ms for timestamp jitter) and the rate is ≥ 59 fps.

**Not measured automatically** (listed in the report): edit → device over a real LAN and the
Raspberry Pi 5 frame rate (need the devices), reliability (functional; covered by tests and
`Docs/acceptance/v1-status.md`), installer sizes (no installer is built), macOS/Linux (run the tool
there; the desktop part is Windows-only), and a cold start after a reboot.

## CI benchmarks

`pnpm perf:ci` (the `bench` job in `.github/workflows/ci.yml`) runs the micro benchmarks and the
Play CPU times per screen in SwiftShader and compares them with `tools/perf/baseline.json`:

- Every benchmark is divided by a fixed pure-JS **calibration** workload measured in the same run,
  so a faster or slower runner moves both; the baseline stores these ratios.
- A metric **regresses** when its ratio grows by more than its tolerance: 10 % for the micro
  benchmarks (09 § 9.5), 25 % and not gated for the browser numbers (SwiftShader on shared runners
  is noisy; they are reported in the job summary).
- Against noise: each benchmark is the best of many rounds, and the micro benchmarks run up to
  two more times when one regressed; the best run counts.
- Ratios still differ between CPU models, so the baseline only **gates** when it was recorded on
  a CI runner (`"source": "ci"`). A baseline recorded elsewhere (`"local"`) only reports.

Refreshing the baseline (after an intended change, or to make CI gate): every `bench` run uploads
a `perf-results` artifact with `baseline.candidate.json` (this run's ratios, `"source": "ci"`);
commit it as `tools/perf/baseline.json`, with the change that caused it. Locally,
`pnpm perf:ci --update-baseline` writes the file directly (`"source": "local"`, reports only).

## Files

| File                                           | Purpose                                                                                |
| ---------------------------------------------- | -------------------------------------------------------------------------------------- |
| `run.ts`                                       | Command line, orchestration, `perf.json`, report, CI comparison                        |
| `lib/instrument.ts`                            | Hooks injected into every frame (input times, DOM watches, frames, Play messages, HUD) |
| `lib/targets-cdp.ts`                           | Attaching to every target (incl. the out-of-process Play iframe), input events         |
| `lib/editor.ts`                                | Editor UI helpers (start page, palette, quick open, Play controls, geometry)           |
| `lib/scenarios.ts`                             | The measurements (startup, Play, hot reload, save, undo, 2,000-node editing)           |
| `lib/browser-suite.ts`, `lib/desktop-suite.ts` | The two editor environments                                                            |
| `lib/desktop.ts`                               | Desktop app launch (WebView2 DevTools port, scratch profile, picked folders)           |
| `lib/projects.ts`                              | Synthetic large projects                                                               |
| `lib/system.ts`, `lib/processes.ts`            | Machine info and load; process-tree memory                                             |
| `lib/sizes.ts`                                 | Installer, executable and web bundle sizes                                             |
| `lib/report.ts`                                | `Docs/acceptance/perf-report.md`                                                       |
| `lib/ci.ts`, `baseline.json`                   | CI ratios, baseline and comparison                                                     |
| `micro/micro.perf.ts`, `vitest.config.ts`      | Micro benchmarks                                                                       |
