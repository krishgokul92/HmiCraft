# v1 acceptance status

Status of each item of the v1 acceptance checklist ([10 § 10.3](../spec/10-roadmap.md#103-v1-acceptance-checklist)),
with the evidence that checks it. Updated on 2026-12-11, after the P0 editor pass, on the
development machine (Windows 11; Intel Core i5-10300H, Intel UHD via ANGLE), which the
product owner accepted as the v1 reference laptop on 2026-12-13 (09 § 9.6).

Status: **done** (checked by the evidence), **partial** (checked in part; the rest is listed),
**needs hardware**, **needs user** (a person, an account or a certificate), **open** (not done).

## Release 1.2.0 (3 January 2027)

The client demo ([CHANGELOG.md](../../CHANGELOG.md), [07 § 7.25](../spec/07-editor-ux.md#725-client-demo)).
No item of the tables below changed its status. Checks run for it on the reference laptop:

| Check | Result |
|---|---|
| `corepack pnpm test` | 4,303 tests pass (1.1.0: 4,206) |
| `format:check`, `lint`, `typecheck` | pass, also in a fresh checkout |
| `cargo fmt --check`, `cargo clippy -D warnings`, `cargo test` | pass, 65 Rust tests |
| The engine's own tests (`native/tests`) | 93 test cases with 606,789 checks pass, also under the address checker |
| Behavior tests with the native engine (`native/tools/conformance.ts`) | 486 of 486 pass, also under the address checker |
| `pnpm golden --strict` | 58 of 58 pictures pass |
| Outside check (`native/tools/outside-check.mts`) | all 6 parts agree with their references |
| Kit check (`native/tools/kit-check.mts`) | 29 of 29 checks pass for a QNX, an Android and an other kit |
| `licenses:check`, `licenses:check:rust`, `notices:check` | 271 npm packages and 500 crates allowed; notices up to date |
| Desktop smoke test, from the unpacked download | 10 of 10 steps pass |
| The demo, from the unpacked download | on a copy of a real project: saved as one file, opened in Chrome from the disk, a use case played, all marked, one comment, the result saved and opened in the editor; the page asked the network for nothing |
| The demo in browsers | Chrome and Edge 159 on Windows; **not tried:** Firefox, Safari, a phone or a tablet |
| Between 1.1.0 and 1.2.0 | 1.1.0 opens a project with a demo, lists its buttons under Problems as unknown and keeps them when it saves; unsaved work left by a crash of 1.1.0 is offered by 1.2.0, *Restore* brings it back and it saves |

The windows that ask for a folder, a logo and a result were answered by the test, as no test can use
a file dialog. The Claude panel was checked with a stand-in for the API only.

## Release 1.1.0 (30 December 2026)

The in-vehicle view ([CHANGELOG.md](../../CHANGELOG.md), [07 § 7.15](../spec/07-editor-ux.md#715-play-mode)).
No item of the tables below changed its status. Checks run for it on the reference laptop:

| Check | Result |
|---|---|
| `corepack pnpm test` | 4,206 tests pass (1.0.1: 3,993) |
| `format:check`, `lint`, `typecheck` | pass, also in a fresh checkout |
| `cargo fmt --check`, `cargo clippy -D warnings`, `cargo test` | pass, 65 Rust tests |
| The engine's own tests (`native/tests`) | 93 test cases with 606,789 checks pass, also under the address checker |
| Behavior tests with the native engine (`native/tools/conformance.ts`) | 486 of 486 pass, also under the address checker |
| `pnpm golden --strict` | 58 of 58 pictures pass |
| Outside check (`native/tools/outside-check.mts`) | all 6 parts agree with their references |
| Kit check (`native/tools/kit-check.mts`) | 29 of 29 checks pass for a QNX, an Android and an other kit |
| `licenses:check`, `licenses:check:rust`, `notices:check` | 271 npm packages and 500 crates allowed; notices up to date |
| Desktop smoke test, from the unpacked download | 10 of 10 steps pass |
| The view in the built app | the six vehicles, own numbers, an own model and two projects in one car, on copies of real projects: save, restart, open again; about 130 frames per second |
| Between 1.0.1 and 1.1.0 | 1.0.1 opens a project with an own model, own numbers and another project, lists the vehicle's settings under Problems as unknown and keeps them when it saves; unsaved work left by a crash of 1.0.1 is offered by 1.1.0, *Restore* brings it back and it saves |

The windows that ask for a cabin model and for the folder of another project were not tried: no test
can use a file dialog. The Claude panel was checked with a stand-in for the API only.

## Release 1.0.1 (23 December 2026)

A release of repairs: what a review of 1.0.0 found ([CHANGELOG.md](../../CHANGELOG.md)). No item of
the tables below changed its status. Checks run for it on the reference laptop:

| Check | Result |
|---|---|
| `corepack pnpm -r test` | 3,993 tests pass in 12 packages (1.0.0: 3,242) |
| `format:check`, `lint`, `typecheck` | pass, also in a fresh checkout |
| `cargo fmt --check`, `cargo clippy -D warnings`, `cargo test` | pass, 65 Rust tests |
| The engine's own tests (`native/tests`) | 93 test cases with 606,789 checks pass, also under the address checker |
| Behavior tests with the native engine (`native/tools/conformance.ts`) | 486 of 486 pass, also under the address checker |
| `pnpm golden --strict` | 58 of 58 pictures pass |
| Outside check (`native/tools/outside-check.mts`) | all 6 parts agree with their references |
| Kit check (`native/tools/kit-check.mts`) | 29 of 29 checks pass for a QNX, an Android and an other kit |
| `licenses:check`, `licenses:check:rust`, `notices:check` | 271 npm packages and 500 crates allowed; notices up to date |
| Desktop smoke test, from the unpacked download | 10 of 10 steps pass |
| From 1.0.0 to 1.0.1 | a project with unsaved work, left by a crash of 1.0.0, opens in 1.0.1 with its tabs; *Restore* brings the work back and it saves |

The Claude panel was checked with a stand-in for the API only, not with the real one.

## Release 1.0.0 (19 December 2026)

Version 1 was released as **HmiCraft 1.0.0** ([CHANGELOG.md](../../CHANGELOG.md)). The tables
below were written on 2026-12-11. Since then the editor's engine was replaced by Artz, HmiCraft's
own C++ engine ([native-engine.md](../plans/native-engine.md)), and the State map, CAN signals,
the integration kits, the starter templates and lessons, and the Claude panel's modes and
permissions were added. Checks run for the release on the reference laptop, 2026-12-19:

| Check | Result |
|---|---|
| `corepack pnpm -r test` | 3,242 tests pass in 12 packages, the behavior tests with Artz's logic among them |
| `format:check`, `lint`, `typecheck` | pass |
| `cargo fmt --check`, `cargo clippy -D warnings`, `cargo test` | pass, 65 Rust tests |
| `pnpm golden --strict` | 58 of 58 pictures pass |
| Outside check (`native/tools/outside-check.mts`) | all 6 parts agree with their references |
| Kit check (`native/tools/kit-check.mts`) | 27 of 27 checks pass for a QNX, an Android and an other kit |
| `licenses:check`, `licenses:check:rust`, `notices:check` | 271 npm packages and 500 crates allowed; notices up to date |
| Desktop smoke test of the release app | 10 of 10 steps pass |

**Still open for version 1**, as in the tables below: the study with three designers, the packet
capture of the installed app, signed installers, macOS and Linux, a device that runs a kit, a real
CAN adapter, `cargo audit`, and the manual performance items.

**No CI.** The repository has no CI workflow (removed after the release at the product owner's
request); the checks above run on the reference laptop before each release. "CI runs …" entries
below describe the old configuration, not a result.

Commands run from the repository root with `corepack pnpm …` (pnpm through Corepack). Counts
marked *(this pass)* come from commands run for this update; the others name the report or run
they come from.

## Product

| Item | Status | Evidence |
|---|---|---|
| Golden demo built by a designer from the tutorial in ≤ 1 working day (3 test users) | needs user | **Ready for the study:** the tutorial `Docs/tutorial/drive-demo.md` (nine parts, 430 min by its own estimates) and the in-app **Learn** panel (`apps/editor/src/learn/`: ten steps that build a mini demo in about 30 min, ticked as the project shows them; `learn/steps.test.ts` and `learn/LearnPanel.test.tsx`, 5 tests each, *(this pass)*). The tutorial's eight *Gaps* are all done, and its steps and labels were checked against the editor's code and tests ([p0-traceability.md](p0-traceability.md#gaps-reported-by-the-tutorial)). **Not done:** (1) nobody has built the demo from the tutorial end to end in the editor; the sample is still generated by `samples/tools/build-drive-demo.ts`. A dry run by one person would catch wrong steps before the study. (2) **The study needs the user:** three designers new to HmiCraft, each building the demo from the tutorial, timed against one working day. |
| All P0 features in 01 § 1.6 implemented | done | Traced item by item in [p0-traceability.md](p0-traceability.md), re-verified on 2026-12-11 after the P0 editor pass: **all 31 rows of 01 § 1.6 complete** (before: 15 complete, 16 partial), and **all 103 P0 items in 01, 02, 03, 07 and 08 complete** (before: 74 complete, 29 partial), none missing. Complete means the item can be authored in the editor without editing JSON, and is tested. Minor gaps remain (Alt-click transition preview, JSON text for some param defaults, a few tests at another level); they are ranked in the traceability. KTX2 environments in the desktop app are a documented exception (10 § 10.5 question 10). |
| Project templates and standard library included | done | `packages/std-library/src/templates.test.ts` (16 tests *(this pass)*: five templates load with no problems), `components.test.ts`, `runtime.test.ts`; templates and the library are also in the save round trip below. |

## Correctness

| Item | Status | Evidence |
|---|---|---|
| Conformance suite ≥ 300 fixtures, 100 % passing; every subsection of 05 and 06 covered | done | **492 fixtures, all passing** *(this pass)*: `packages/runtime-core/src/conformance.test.ts`, 495 tests (the fixtures and 3 suite checks). Coverage is machine-checked by `packages/runtime-core/src/conformance-coverage.test.ts`: each fixture's `fixture.json` → `sections` is the map; the test fails when a numbered section of 05 or 06 has no fixture, when the suite has fewer than 300, or when the P1 exemption list holds anything but P1 headings without fixtures (it is empty). These three pass *(this pass)*. `HMC_COVERAGE_OUT=<file>` writes the map. The file's fourth test, "every easing form of 03 § 3.5 is played by a fixture tagged 03.5", passes too (it failed briefly after a spec edit put non-easing names in the *Easing* section; the spring timing rules now have their own heading). |
| Golden-image suite passing on the pinned software-GL Chromium | done (local) | `corepack pnpm golden --strict` (`tools/golden`, SwiftShader): **50 of 50 pass** in the last run (2026-12-13; `gradient-alpha` was added with the fix for round gradients with translucent stops, `opacity-text-live` with the fix for fast-changing texts inside groups with reduced opacity), with the pinned reference browser, Chrome for Testing 159.0.8154.59 (win32-x64; `conformance/golden/reference-browser.json`). The CI job (`windows-2025`) runs the same build with `--strict`; it has never run. |
| Save → reopen → save is byte-identical for all samples, templates and fixtures | done | `packages/std-library/src/save-roundtrip.test.ts` (10 tests *(this pass)*): the Drive Demo, all 5 templates, the standard library, every conformance fixture and golden-image fixture (each as a project) and every schema fixture (valid and invalid). Serializer-written sources must also save unchanged. Plus `packages/model/src/serialize.test.ts` (spec examples, 300 random documents). |
| Every migration test passes (format version 1; the framework exists) | done | `packages/model/src/migrate.test.ts` (18 tests *(this pass)*): v1 is current for every kind, newer versions are reported and make the project read-only, the chain runner with a fake v0 → v1 step (in memory, input untouched, dirty, saved at v1), multi-step chains, gaps (`format.noMigration`), bad steps. `apps/editor/src/project/robustness.test.ts`: the originals of a migrated project are copied to `.hmicraft/backup/<timestamp>/` before the first save, once (04 § 4.5). |

## Performance (reference laptop)

| Item | Status | Evidence |
|---|---|---|
| All targets in 09 § 9.6 met and recorded in a perf report | partial: every judged target met on the reference laptop; manual items left | **[perf-report.md](perf-report.md), run of 2026-12-13** (`tools/perf`, `corepack pnpm perf --build`): 31 GPU-path, desktop and Node measurements pass, 0 fail, 1 without a verdict. Play holds 144 fps on all six demo pages at 1924×1082 (p95 frame 7.2 ms, target ≤ 16.7 ms); the release desktop app cold-starts in 1.08 s, saves in 40 ms and uses 773 MB while playing. Desktop and Node numbers come from a first run, browser numbers from a second one minutes later (the first could not start Edge 159); the second run's load check read 28 % before it started and 5 % after. With software GL (no GPU; the CI condition) 8 measurements miss their target, which 09 § 9.6 does not count. **Hardware:** the product owner accepted this laptop (i5-10300H, 2020; measured on its Intel UHD graphics) as the v1 reference laptop on 2026-12-13 (10 § 10.5 question 12). **Left:** six items need manual measurement: cold start after a reboot, edit → device over a real LAN, Raspberry Pi 5, crash reliability (covered by tests), installer size, macOS and Linux. The CI `bench` job has never run. |

## Robustness

| Item | Status | Evidence |
|---|---|---|
| Killing the editor mid-edit loses ≤ 30 s of work; recovery offered on next open | done (browser/memory platform) | `apps/editor/src/project/robustness.test.ts` (18 tests *(this pass)*) with the in-memory platform and fake timers: autosave runs every 30 s; an edit at any point of a period is in the autosave at the next tick; after a kill (no save) the next open offers the autosaved documents and restores them; a save clears the autosave; a file changed on disk after the autosave wins. **Compare** shows the autosave against the file (`shell/recovery-compare.test.tsx`, 4 tests *(this pass)*). A kill of the desktop process is a manual release check. |
| Corrupt, missing and newer-version documents load without crashing and are reported correctly | done | `apps/editor/src/project/robustness.test.ts` on the real Drive Demo: truncated, empty, binary, trailing-comma and 100,000-deep JSON → `parse.invalidJson` with line and column; a non-object → `format.missing`; a schema break → `schema.required`; a missing component or screen → `ref.unknownDoc`; no `project.hmc.json` → no crash; a newer `formatVersion` → read-only and `format.unsupportedVersion`; a corrupt autosave → ignored. In each case the rest opens, Play runs headless and the broken file is never overwritten. Model level: `packages/model/src/store.test.ts`, `migrate.test.ts`. |
| Context loss in Play mode recovers automatically | done | `tools/acceptance/editor-session.ts` in headless Edge (InPrivate, software GL), last run 2026-12-11 (`tools/acceptance/dist/editor-session.json`): on the Play canvas, `WEBGL_lose_context.loseContext()` then `restoreContext()`, on Home (2D) and on Vehicle (3D). While the context is lost the Play view is blank; after the restore it shows the same frame again: **0.52 %** (Home) and **0.03 %** (Vehicle) of pixels differ from the frame before the loss. Play keeps running (not restarted) and there are no console errors. Recovery is shown by this screenshot comparison, not by draw calls: the draw-call counter reads the same before, during and after the loss (10 on Home, 5 on Vehicle). |

## Security and privacy

| Item | Status | Evidence |
|---|---|---|
| No network traffic in a default session (verified with a packet capture) | partial / needs user | `tools/acceptance/editor-session.ts` (same run): every request of the editor page, the Play iframe and their workers is recorded over the DevTools Network domain while the session opens the Drive Demo and plays Home and Vehicle: **804 requests** (438 from the page, 366 from the Play iframe), **0 external**: only the app origin (including the dev server's WebSocket), `blob:` and `data:`; Edge's own component extensions made 0 requests. This is the browser build on the dev server. **Open:** the packet capture of the installed desktop app (a manual release step; no installer has been built yet, see Platforms). |
| Preview server rejects requests without the token and is off by default | done | Rust tests, `cargo test` in `apps/editor/src-tauri`: **39 passed** *(this pass)*. Token: `preview.rs` `every_route_requires_the_token`, `checks_the_token_parameter`, `tokens_are_128_bit_url_safe_and_fresh`, `binds_the_next_free_port_and_rotates_the_token`. Off by default: `preview_cmd.rs` `the_server_is_off_until_preview_start` (the state managed at launch starts nothing, and only the `preview_start` command calls `preview::start`). The desktop smoke test checks both in the running app: at launch the process listens on no TCP port, and a started server answers 403 without the token (`tools/acceptance/dist/desktop-smoke.json`, debug build, 2026-12-11). |
| Claude link (11, added after M6): off by default, this computer only, token needed, closed to web pages | done | Rust tests in `apps/editor/src-tauri/src/agent.rs` (8 tests) and the `claude link` step of `tools/acceptance/desktop-smoke.ts` in the running app (2026-12-13): 401 without or with a wrong token, 403 for a web page or another host name, loopback only, port closed after Stop, *Look only* refuses edits. `apps/editor/src/agent/edits.test.ts`: an edit cannot turn on a data feed. Connected with the real Claude Code 2.1.345 in both setup ways; no conversation with it has been run yet. |
| Claude panel (11 § 11.7, added after M6): key in the system's credential store, one fixed address, spending limit | done, not yet used with the real API | Rust tests in `apps/editor/src-tauri/src/chat.rs` (7 tests); `apps/editor/src/agent/chat/` (24 tests with a scripted API: tool calls, undo, stop, spending limit, declined and cut-off replies, errors); the `claude panel` step of `tools/acceptance/desktop-smoke.ts` (the page cannot reach the API itself). Tried in the desktop app against a fake API on this computer (2026-12-13): key check, Windows Credential Manager and removal, streaming, pictures, edit, undo, stop. **Open:** a first conversation with a real key. |
| Design from pictures, memory, knowledge, harness (11 § 11.8–11.11, added after M6) | done, not yet used with the real API | `apps/editor/src/agent/`: `pixels`, `design`, `recipes` (every building block is applied to two new projects and used), `chat/engine` tests. Trial on 2026-12-13: a separate Claude, with only the panel's instructions and tools, rebuilt a 1920×1080 center display from one picture with live data, states and a day theme; `compare_reference` gives 99.8 of 100. The panel was tried in the desktop app against a fake API: picture, plan, question, check before the end, brief, saved chats. **Open:** the same with a real key. |
| License allowlist check and audits green; `THIRD_PARTY_NOTICES.md` complete | partial | *(this pass)* `corepack pnpm licenses:check`: 264 packages, 33 of them production, all allowed (every workspace package; production dependencies get no exceptions). `corepack pnpm licenses:check:rust`: **459 crates** allowed, with the five **MPL-2.0** crates Tauri requires (`cssparser`, `cssparser-macros`, `dtoa-short`, `option-ext`, `selectors`) as exceptions the user allowed on 2026-12-11 (01 § 1.8, 10 § 10.5 question 11). `corepack pnpm notices:check`: `THIRD_PARTY_NOTICES.md` is up to date (33 npm packages, 459 crates; it also lists the Inter font, the Draco and Basis decoders and the demo assets). Earlier run: `pnpm audit`, no known vulnerabilities (not re-run; it queries the registry). **Open:** `cargo audit` is not installed locally and runs only in CI, which has never run. |

## Platforms

| Item | Status | Evidence |
|---|---|---|
| Signed installers for Windows, macOS and Linux; smoke tests pass on each | needs user | **Configured, never run:** the CI `installers` job (pushes to main) builds **unsigned** installers: NSIS on Windows, `.app` and `.dmg` (universal) on macOS, `.deb` and AppImage on Ubuntu 22.04; it uploads them and runs `tools/acceptance/desktop-smoke.ts` on Windows (launch, About and licenses, open sample, Play, deterministic save, preview on and off). No installer has been built locally. The smoke script passed locally against the debug build (`tools/acceptance/dist/desktop-smoke.json`, 2026-12-11, all six steps). macOS is a manual smoke check per release and Linux uses tauri-driver, as the script describes. **Needs the user:** code-signing certificates (Windows), an Apple Developer ID with notarization (macOS), and a pushed repository so CI can run. |

## Test runs

**Run of record (2026-12-11, after the audit fixes, the P0 editor pass and the performance
fixes).** `corepack pnpm exec vitest run`: 182 test files, 2,761 tests, all passing (492
conformance fixtures; the coverage check, including 03.5 easings, passes). Golden images: 48 of 48
with `--strict` on Chrome for Testing 159. Rust: `cargo fmt --check`, `cargo clippy --all-targets
-D warnings` and 40 tests pass. `licenses:check` (264 packages, 33 production),
`licenses:check:rust` (459 crates, 5 MPL-2.0 exceptions) and `notices:check` pass. Format, lint and
typecheck (all workspaces and tools) are clean; the production editor build succeeds. The flaky
App-level editor tests were fixed by waiting up to 15 s for a project to open
(`apps/editor/src/test-setup.ts`).

**Earlier run of record (2026-12-11, after M6 wave 2, before the P0 editor pass).**
`corepack pnpm exec vitest run`: 144 test files, 2,464 tests, all passing. Golden images: 46 of 46
with `--strict` on Chrome for Testing 159. `tools/acceptance/editor-session.ts` (dev server,
headless Edge): 804 requests, none external; context loss recovers on Home and Vehicle; no console
errors. Rust: fmt, clippy and 26 tests passed. The Vitest projects now hold 177 test files: the
full suite needs a new run of record.

## How to re-run

| Check | Command |
|---|---|
| Unit, conformance, coverage, round trip, migration, robustness | `corepack pnpm exec vitest run --maxWorkers=2` |
| One test file | `corepack pnpm --filter <package> exec vitest run <file>` |
| Coverage map (section → fixtures) | `HMC_COVERAGE_OUT=coverage.json corepack pnpm exec vitest run --project @hmicraft/runtime-core conformance-coverage` |
| Golden images | `corepack pnpm golden --strict` |
| Network and context loss (needs the editor served, e.g. `corepack pnpm --filter @hmicraft/editor run dev`) | `node --experimental-strip-types tools/acceptance/editor-session.ts` |
| Desktop smoke test (after `npx tauri build --debug --no-bundle` in `apps/editor`, or a release build) | `node --experimental-strip-types tools/acceptance/desktop-smoke.ts` |
| Rust tests (in `apps/editor/src-tauri`) | `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test` |
| Performance report (quiet reference laptop) | `corepack pnpm perf --build` |
| Licenses, audit, notices | `corepack pnpm licenses:check`, `corepack pnpm licenses:check:rust`, `corepack pnpm audit --audit-level high`, `corepack pnpm notices:check` (CI also runs `cargo audit`) |
