# Golden-image tests

Pixel tests of the engine ([09 § 9.5](../../Docs/spec/09-architecture.md#95-testing-strategy)):
every fixture in [`conformance/golden/`](../../conformance/golden) is played by the engine's logic
(`@hmicraft/logic-native`) on its drawing (`@hmicraft/renderer-native`), both as WebAssembly,
captured in a headless Chromium-family browser on software GL (SwiftShader), and compared with its
`expected.png` by pixelmatch: **threshold 0.1, at most 0.1 % of the pixels may differ**.

No Playwright and no browser download: the runner drives an installed Edge or Chrome over the Chrome
DevTools Protocol with Node's built-in WebSocket.

## Running

```sh
corepack pnpm golden                 # build the page, run every fixture, compare
corepack pnpm golden:update          # also (re)write expected.png where the render changed
node --experimental-strip-types tools/golden/run.ts --filter text- --no-build
```

| Flag             | Meaning                                                                                 |
| ---------------- | --------------------------------------------------------------------------------------- |
| `--update`, `-u` | Write `expected.png` for fixtures that are stable and render without errors             |
| `--strict`       | Fail when the browser is not the [reference browser](#reference-browser) (CI, once set) |
| `--filter`, `-f` | Only fixtures whose name contains the text (repeatable)                                 |
| `--no-build`     | Reuse the page built by the previous run                                                |
| `--runs <n>`     | Captures per fixture (default 2); all must be byte-identical                            |
| `--pending`      | Also run fixtures marked `pending` in `fixture.json` (normally listed and skipped)      |

| Environment           | Meaning                                                                                     |
| --------------------- | ------------------------------------------------------------------------------------------- |
| `GOLDEN_BROWSER`      | Browser executable. Default: Edge, then Chrome, at their usual install paths                |
| `GOLDEN_PROFILE_ROOT` | Where the scratch browser profile is created (and deleted afterwards). Default: the OS temp |

The exit code is non-zero if any fixture fails, is unstable, errors or has no reference. With
another browser than the reference browser the comparisons are skipped instead of failing, unless
`--strict` (see [Reference browser](#reference-browser)).

Output goes to `tools/golden/dist/` (git-ignored like every `dist/`): `page/` (the built page),
`report.json` (browser, reference browser, status, timings, diff ratios per fixture) and
`results/<fixture>/` for every fixture that did not pass: `actual.png`, `diff.png` (pixelmatch's
diff), `run2.png`… for unstable fixtures, and `console.txt` (runtime log and browser console).

**Updating references.** Look at `results/<fixture>/actual.png` and `diff.png` first; run
`--update` (with `--filter`) only for changes you intend, and commit the new `expected.png` with
the change that caused it.

## How it works

1. `vite.config.ts` builds `page/` with a Vite binary borrowed from `apps/editor`
   (`tools/golden` is not a workspace package; the HmiCraft packages are aliased to their sources).
2. `lib/server.ts` serves the page and the fixtures on 127.0.0.1. `/fixtures/<name>/__manifest`
   returns `fixture.json` and the project documents; asset files are served from the fixture, or
   from the repository files `fixture.json` → `links` points to.
3. `lib/browser.ts` launches the browser (`--headless=new --inprivate --disable-sync --no-first-run`
   and a scratch `--user-data-dir`, always), plus software GL and pixel-stability flags:
   `--use-angle=swiftshader --enable-unsafe-swiftshader`, `--disable-gpu-rasterization`,
   `--disable-gpu-compositing`, `--force-device-scale-factor=1`, `--force-color-profile=srgb`,
   `--disable-lcd-text`, `--disable-font-subpixel-positioning`, no background throttling.
4. For each capture, `run.ts` opens a fresh tab at the device size (DPR 1), loads
   `index.html?fixture=<name>` and waits for `window.__goldenDone`.
5. `page/main.ts` loads the project with `loadProject`, validates every document (layers 1–2),
   builds the bundle with `buildBundle`, creates the backend at the device size and the player,
   waits until every asset load (images, fonts, models, environments) and `document.fonts` have
   settled, steps virtual time as the fixture says, renders one frame and reports errors.
6. The tab is captured with `Page.captureScreenshot`; the captures of one fixture must be
   identical, then the first is compared with `expected.png`.

**Determinism.** Time only moves through `player.step(dt)` (no animation loop); `time.now` is
fixed (2026-01-15 09:41 UTC) and `formatTime` uses UTC; the seed comes from the fixture; the
renderer's change-rate heuristic runs on virtual time; every capture is a fresh tab. References
are canonical PNGs (re-encoded by pngjs), so the same pixels always give the same file.

## Reference browser

SwiftShader and font rasterization differ between browser builds and operating systems, so the
references belong to one browser build on one OS, recorded in
[`conformance/golden/reference-browser.json`](../../conformance/golden/reference-browser.json):
`product` is what the browser reports over CDP (`Browser.getVersion`), `platform` is Node's
`<process.platform>-<process.arch>`. The current references were made with Edge 158.0.4370.61 on
Windows 11 x64 (`Edg/158.0.4370.61`, `win32-x64`).

- **The reference browser**: every fixture is compared as described above.
- **Another browser or OS**: every fixture still runs and must still be stable (byte-identical
  captures) and error-free, and a missing `expected.png` still fails; but the comparisons are
  reported as `skipped` (`Comparisons skipped: browser <x> ≠ reference <y>` in the log,
  `"comparisons": "skipped: …"` in `report.json`), with the diff ratio for information and
  `actual.png`/`diff.png` for fixtures outside the tolerance, and the run passes. With
  `--strict` the comparisons are made as usual and the run fails (also when
  `reference-browser.json` is missing).
- **`--update` with the reference browser**: writes the changed references, as usual.
- **`--update` with another browser** (or without `reference-browser.json`): switches the whole
  set to the running browser. It refuses `--filter` and writes nothing unless every fixture is
  stable and error-free; then it writes every changed reference and `reference-browser.json`
  together, so the set never mixes two browsers.

### CI

The repository has no CI workflow since 1.0.0; a release runs `pnpm golden --strict` on Windows
instead. This is how the removed `golden` job in `ci.yml` ran, for when CI returns. It installed a pinned
[Chrome for Testing](https://googlechromelabs.github.io/chrome-for-testing/) build
(`CHROME_FOR_TESTING`, **159.0.8154.59**) with a pinned `@puppeteer/browsers`, pointed
`GOLDEN_BROWSER` at it and ran `pnpm golden`; on failure it uploaded `tools/golden/dist` (results,
`report.json`, the built page) as the `golden-results` artifact. It ran on `windows-2025`
because the references are made on Windows: text is rasterized by DirectWrite on Windows and
FreeType on Linux, so CI has to run the OS that writes the references.

The references are made with that build (`conformance/golden/reference-browser.json`), so the job
runs `pnpm golden --strict`: every fixture is compared, and a different browser fails the run.

### Running locally with the reference browser

Install the same Chrome for Testing build once (the win64 archive is about 218 MB), outside the
repository. The runner then finds it on its own: without `GOLDEN_BROWSER`, it uses the build named
in `reference-browser.json` if it is installed under `~/.cache/hmicraft-browsers`, else Edge, then
Chrome (whose comparisons are skipped). In PowerShell:

```powershell
$v = '159.0.8154.59'   # CHROME_FOR_TESTING in ci.yml
npx --yes @puppeteer/browsers@3.3.2 install "chrome@$v" --path "$HOME\.cache\hmicraft-browsers"
corepack pnpm golden --strict
```

### Moving to a newer browser build

Install the new build as above, then:

```powershell
$env:GOLDEN_BROWSER = "$HOME\.cache\hmicraft-browsers\chrome\win64-$v\chrome-win64\chrome.exe"
corepack pnpm golden          # comparisons skipped: review the ratios and results/*/diff.png
corepack pnpm golden:update   # writes the changed expected.png and reference-browser.json
corepack pnpm golden --strict # every fixture passes
```

Commit `conformance/golden/*/expected.png`, `conformance/golden/reference-browser.json` and the
new `CHROME_FOR_TESTING` in `ci.yml` together. If a strict CI run differs (Windows Server against
Windows 11), the `golden-results` artifact has the CI's `actual.png` and `diff.png` for every
failing fixture.

## Fixtures

```
conformance/golden/<name>/
├─ fixture.json                 what the fixture tests and how to capture it
├─ project.hmc.json             the project (one device profile = the capture size)
├─ screens/ components/ scenes/ themes/ locales/ data/   project documents (02 § 2.1)
├─ assets/**/<file>.meta.json   asset metadata; the file next to it, or a `links` entry
└─ expected.png                 the reference
```

`fixture.json`:

| Field                       | Meaning                                                                                         |
| --------------------------- | ----------------------------------------------------------------------------------------------- |
| `sections`                  | Spec sections covered (`05.11` = 05 § 5.11); each must be a spec heading                        |
| `description`               | One line: what the image shows                                                                  |
| `tags`                      | Free-form (`2d`, `3d`, `text`, `paint`, …)                                                      |
| `mode`                      | `design` (default) or `play`                                                                    |
| `deviceProfile`             | Profile id or an inline profile. Default: the project's first. Its size is the capture size     |
| `locale`, `theme`, `seed`   | Defaults: the project's defaults, seed 0                                                        |
| `rootDocId`                 | Document shown at the root instead of `project.startScreen`                                     |
| `steps`                     | `dt` (ms) of each `player.step` after loading, before the capture                               |
| `resolution`                | Canvas px per design px (default 1), for fractional display scalings                            |
| `calls`, `inputs`           | Host calls (as in conformance `script.json`) and input events, each with `beforeStep` (1-based) |
| `background`                | Canvas clear color (default `#000000`, like the player)                                         |
| `antialias`                 | Canvas MSAA (default true)                                                                      |
| `links`                     | Project path → repository path, for large shared files (the Inter font, the demo car and HDR)   |
| `allowErrors`               | Don't fail on load/asset/runtime errors (fixtures about error rendering, e.g. a missing image)  |
| `csp`                       | Serve the page with the desktop editor's script CSP (no `'unsafe-eval'`, 09 § 9.7)              |
| `pending`                   | A reason the fixture cannot pass yet; skipped unless `--pending`                                |
| `threshold`, `maxDiffRatio` | Tighter comparison for one fixture (never looser than 0.1 / 0.001)                              |

Shared 3D test models live in `conformance/golden/_shared/models/` (no `project.hmc.json`, so not
a fixture). They are generated deterministically:

```sh
node --experimental-strip-types tools/golden/scripts/make-models.ts
```

`conformance/golden/_shared/fonts/HmcFallbackTest.ttf` is a tiny TrueType font made from scratch
(CC0 1.0) for the font-fallback fixture, since the repository has no CJK font and fonts are not
downloaded: block glyphs for 日 本 中 文, a boxed `A`, a space and `.notdef` (deterministic bytes):

```sh
node --experimental-strip-types tools/golden/scripts/make-fonts.ts
```

- `spheres.glb`: 5 × 3 spheres: `D0`–`D4` white dielectric and `M0`–`M4` gold metal at roughness
  0 … 1; `Red`, `Glass` (blend), `Emissive`, `Checker` (base-color texture), `Cutout` (alpha mask).
- `shapes.glb`: `Ground` (`Floor`), `Cube` (`Red`), `Sphere` (`White`), `Torus` (`Metal`),
  `Pillar` (`Blue`).

The demo car and studio HDR come from `samples/drive-demo/assets/` (`samples/tools/make-demo-assets.ts`).
The `3d-environment-exr` fixture's `sky.exr` (OpenEXR, ZIP-compressed half floats) and the same sky
as `sky.hdr` are generated deterministically too:

```sh
node --experimental-strip-types tools/golden/scripts/make-environments.ts
```

### Coverage

| Fixture                     | Covers                                                                             |
| --------------------------- | ---------------------------------------------------------------------------------- |
| `rect-fill`                 | rect default fill, solid and translucent fills, subpixel boxes                     |
| `rect-corners-strokes`      | corner radii (uniform, per corner, clamped), strokes inside/center, stroke only    |
| `rect-shadow`               | shadow (P1): offset, blur, spread, color                                           |
| `ellipse`                   | circles, ellipses, translucent overlap, strokes, gradient fill                     |
| `arc`                       | default gauge, track + value, counter-clockwise, full ring, caps, gradient         |
| `gradient-linear`           | angles, multi-stop, hard stops, translucent stops, group background                |
| `gradient-radial`           | centered/off-center, radius, elliptical, translucent                               |
| `gradient-conic`            | conic (P1) on rect, ellipse, arc                                                   |
| `group-clip`                | group fill/stroke/radius, clip off/on, rounded, nested, rotated clips              |
| `opacity`                   | opacity down the tree, overlapping children without isolate                        |
| `blend-modes`               | normal, add, multiply, screen; group blend mode                                    |
| `transforms`                | rotation, scale, pivots, mirroring, nested transforms                              |
| `text-style`                | sizes, weights 100–900, italic, letter spacing, line height, tabular numbers       |
| `text-align`                | alignH × alignV, centered paragraph                                                |
| `text-wrap-overflow`        | wrap none/word, overflow visible/clip/ellipsis/shrink, maxLines, long words, `\n`  |
| `text-paint`                | gradient text (linear, radial), translucent text                                   |
| `image-fit`                 | fit stretch/contain/cover/none, natural size, tint                                 |
| `image-smoothing-nineslice` | smoothing off/on, nine-slice                                                       |
| `image-missing`             | missing image asset → checkerboard (05 § 5.14)                                     |
| `instance-repeater`         | instances with params, resized instance, repeater over data                        |
| `instance-missing`          | missing component → placeholder                                                    |
| `navigator`                 | navigator node showing a screen, clipped                                           |
| `stack-layout`              | stack row/column, gap, padding, align, justify, grow, wrap, hug                    |
| `grid-layout`               | grid (P1): px/fr/auto tracks, gap, padding, spans, placement, alignSelf, hug grid  |
| `focus-ring`                | Play mode focus ring (P1): tokens, corner radius, rotation, drawn above siblings   |
| `theme-tokens`              | tokens resolved for the night theme (colors, radii, gradient stops)                |
| `play-animation-mid`        | Play mode, autoplay animation captured after 400 ms                                |
| `3d-car-studio`             | demo car, PBR + clear coat, glass, textures, HDR environment background, ACES      |
| `3d-car-overrides`          | material overrides (Paint, Chrome, Glass, HeadLight), part visibility              |
| `3d-car-part-transforms`    | part transforms (P1), relative to the glTF node: rotation, position, scale         |
| `3d-car-doors-clip`         | Play mode `playClip DoorsOpen`, clamped at the end                                 |
| `3d-car-presets`            | camera chosen by name (front, side, rear) in three viewports                       |
| `3d-pbr-spheres`            | metallic-roughness ramps, blend, emissive, sRGB texture, alpha mask                |
| `3d-lights`                 | directional, point, spot, ambient alone; scene params per viewport                 |
| `3d-tonemapping`            | none, aces, agx, neutral; exposure 0.5 and 2                                       |
| `3d-background`             | background color, environment, blur + rotation + intensity, transparent viewport   |
| `3d-viewport-2d`            | transparent viewport between 2D layers, renderScale 0.5, no MSAA, opacity, clip    |
| `3d-camera-groups`          | orthographic camera, wide perspective, group3d transforms, hidden part, two models |
| `3d-shadows`                | directional shadows (P1): cast/receive, fitted map, shadow catcher over 2D         |
| `3d-bloom`                  | bloom (P1) per viewport; HDR glow over 2D content behind a transparent viewport    |
| `path`                      | path (P1): nonzero fills and holes, arcs, caps/joins, gradient, trim, viewBox      |
| `isolate`                   | isolate (P1): group opacity and multiply blend with and without isolation          |
| `text-tabular`              | tabular numbers (P1): aligned columns, a clock that keeps its width                |
| `text-tabular-gradient`     | tabular numbers (P1) in gradient colors: columns, hugging clocks, multi-line text  |
| `image-svg`                 | SVG images (P1): crisp at 1×/4×/8×, tint, contain/cover, nine-slice, sanitized     |
| `text-font-fallback`        | per-locale font fallback (P1) with the generated `HmcFallbackTest` CJK test font   |
| `rect-shadow-cutout`        | shadow (P1) cut out under translucent fills, CSS σ = blur/2; conic text            |
| `3d-environment-exr`        | OpenEXR environment (P1) beside the same sky as `.hdr`: background and lighting    |

Every 2D node type and P1 2D rendering feature has a fixture.

## Development

`pnpm typecheck` covers both tsconfigs (`pnpm typecheck:golden` runs just these):

```sh
node node_modules/typescript/bin/tsc -p tools/golden          # runner (Node, type-stripped)
node node_modules/typescript/bin/tsc -p tools/golden/page     # page (browser)
```

The Node side runs with Node's type stripping, so it uses only erasable TypeScript (no enums,
no parameter properties) and imports local files with their `.ts` extension.
