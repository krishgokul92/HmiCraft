# Conformance fixtures

The conformance suite is the contract for any HmiCraft runtime
([09 § 9.5](../Docs/spec/09-architecture.md#95-testing-strategy)). Each fixture is a mini project,
a script of frames and inputs, and the results a conforming runtime must produce. Fixtures run
headless on `NullRenderBackend` (`@hmicraft/runtime-core`); the runner is
`packages/runtime-core/src/conformance.test.ts`:

```sh
corepack pnpm exec vitest run --project @hmicraft/runtime-core conformance
```

The runner also checks the suite itself: at least 200 fixtures, every `sections` entry is a spec
heading, and the sections 05.2, 05.4.1, 05.4.4, 02.10, 02.11 (M1), 05.4.2, 05.1, 02.6.11 (M2) and
05.3, 05.5, 05.7.1–05.7.4, 05.9, 05.10, 05.13, 05.16, 03.2, 03.3, 03.4, 02.8.2, 05.8, 03.6, 03.7
(M3), 03.5, 05.6 (M4), and 05.12, 02.14.1, 02.14.2, 02.6.13 (M5) each have a fixture. Directories
`tools` and `golden` (golden images) are not fixtures. M2 fixtures are named by topic: `stack-*` (05 § 5.4.2), `instance-*`
(02 § 2.6.10, 02 § 2.9, 05 § 5.1), `repeater-*` (02 § 2.6.11, 05 § 5.16), `navigator-*`,
`paths-*` (05 § 5.17) and `bind-*` (`$bind`, 02 § 2.13, 05 § 5.14, 06). `fill-ref-*` fixtures
cover the reference size of `fill` groups (05 § 5.4.1, roadmap open question 8).

M3 (Play mode) fixtures are named by topic too: `play-*` (frame loop, 05 § 5.3), `hit-*`
(05 § 5.7.1), `gesture-*` (05 § 5.7.2), `drag-*` (02 § 2.8.2), `scroll-*` (05 § 5.7.3, 02 § 2.8.3),
`bubble-*` and `emit-*` (03 § 3.2), `action-*`, `setdata-*`, `timer-*`, `wait-*`,
`trigger-*` (03 § 3.3, 05 § 5.13), `event-*` (03 § 3.1, 05 § 5.7.4, 05 § 5.9), `state-*`
(05 § 5.5, 03 § 3.4), `signal-*` and `data-*` (05 § 5.9), `theme-*` and `locale-*` (05 § 5.10),
`design-state-*` (state overrides in design mode, 05 § 5.16), `nav-*` (navigators, page events,
inactive screens, navigator nodes, hot reload; 03 § 3.6, 05 § 5.8), `transition-*` (page transitions
mid-way, 03 § 3.6), `overlay-*` (03 § 3.7) and `pick-*`.

M4 fixtures are named `anim-*` (keyframe animations, 03 § 3.5, 05 § 5.6): sampling, easing,
lead segments and key values, local time (`loop`, `pingpong`, `repeat`, `direction`, `speed`,
`from`), pause/resume, stop and `fill`, `animationEnd`, autoplay (05 § 5.1), two animations on one
prop (05 § 5.2 L4), inactive screens, destruction, hot reload (08 § 8.3), `custom` page transitions
(03 § 3.6) and design-mode scrubbing (`anim-design-scrub-*`, 05 § 5.16). The scroll-physics
fixtures `scroll-inertia-bounce`, `scroll-inertia-clamp-edge`, `scroll-velocity-window` and
`scroll-bounce-inertia-slow` cover inertia at the edges and the release velocity (05 § 5.7.3).
Easings (03 § 3.5): `anim-easing-named` plays every named easing on a key segment; the P1 spring
is covered by `anim-key-spring` (scaled to the segment), `state-easing-spring`,
`action-setproperty-spring` and `transition-spring` (the duration comes from the spring). The
coverage test checks that every easing form 03 § 3.5 names is played by a fixture tagged `03.5`.

M5 fixtures are named `3d-*` (3D scenes, 02 § 2.14, 05 § 5.12): scene instances per viewport, scene
params, camera selection and projection, state groups, animations and transitions on vec3 and
material keys, part overrides, override names the model lacks, paths into scenes (`n_vp/n_car`),
`playClip`/`stopClip` (loop, speed, direction, fades, `clampWhenFinished`, inactive screens),
`onDemand`/`continuous` redraws, the design-mode scene view (`setEditorCamera`, `pick3d`,
`getBounds3d`, `previewClip`, `pinState`, the orthographic editor camera), hot reload of scenes
and of assets (`3d-reload-asset-*`: `reloadAsset`), and resizing the scene view
(`3d-device-profile-*`). P1 3D fixtures (M6): `3d-orbit-*` (the `orbit` behavior: drags, limits and
the wheel, inertia, auto-rotation, pinch and pan, the hand-over with state transitions and
`resetProperty`, a pick cancelled by the orbit), `3d-pick-*` (pickable models: events and payload,
implied pickability and occlusion, hidden parts, long press), `3d-viewport-bloom` and
`3d-design-editor-look`. `device-profile-*` fixtures cover `setDeviceProfile` on screens in design
and Play mode (layout against the new size, `screen`/`device` bindings, overlays; state kept).

P1 data fixtures (M6): `sequence-*` (CSV sequences, 02 § 2.13, 05 § 5.9: time columns and units,
`sampleMs`, linear and step interpolation, loops, skipped rows, missing columns and assets, design
values, pause/time scale/restart, overrides, `dataChanged`, `setData` errors, hot reload of the CSV
and of the data document) and `feed-*` (external data feeds, 08 § 8.5: `set` and `batch` in phase 4,
merging, rejections, `null` clearing, `sendWrites`, disabled feeds, invalid messages, connection
states, a changed URL).

P1 layout and input fixtures (M6): `grid-*` (grid layout, 05 § 5.4.3: track sizing, placement and
spans, implicit tracks, `alignSelf` in cells, hugging grids in a stack, `ignoreLayout` and hidden
children, repeaters, hot reload), `focus-*` (05 § 5.7.5, 02 § 2.8.4: order and keys, `Enter`,
triggers that win, the `focus` action, modal scope, inactive screens, the focus ring, revealing
in a scrollable), `hover-enter-leave` (03 § 3.1), `gesture-swipe*` (05 § 5.7.2), `scroll-snap-*`
(05 § 5.7.3, 02 § 2.8.3: interval and children snap points, wheel), `nav-hardware-back` (03 § 3.6)
and `3d-orbit-mouse-pan` (02 § 2.14.3).

P1 runtime fixtures (M6): `bind-smooth-*` (`smoothMs`, 02 § 2.3, 05 § 5.2: easing and
retargeting, layers above the binding, a cause's own transition, state-override bindings, under
an animation, design mode), `await-*` (awaited actions, 03 § 3.3, 05 § 5.13: `navigate` in a page
host, an inactive or destroyed owner, `playAnimation` ended, stopped or replayed, `playClip`,
`openOverlay` closed or replaced, failing actions) and `t-plural-*` (plural forms, 02 § 2.11: CLDR
categories, exact cases, the locale of the table, locale switches, malformed blocks).

2D P1 fixtures: `repeater-virtual-*` (repeater virtualization, 02 § 2.6.11: the window around the
scrollable's visible part, uniform slots and exact extents, items created and destroyed while
scrolling and their `created` timing, no scrollable ancestor), `path-hug-size` (`path` as a
rendered node, hug size from the `viewBox` or the bounds of `d`, a hot-reloaded invalid `d`) and
`text-font-fallback-locale` (per-locale font fallback sent to text nodes, by locale and language).

P1 motion fixtures: `anim-layers-*` (animation layers, 03 § 3.5, 05 § 5.6: weights, order, `add`
layers, bound weights with `smoothMs`, what a partial weight commits), `anim-fade-*` (`fadeInMs`,
`fadeOutMs`, crossfades, replay) and `guide-*` (motion guides, 02 § 2.6.1, 05 § 5.4.6: paths, arcs,
closed lines, offset and direction, guides and followers in transformed parents, a state
transition along a guide, cycles, guides that give no place, followers in a stack).

**Coverage (10 § 10.3).** `packages/runtime-core/src/conformance-coverage.test.ts` fails when the
suite has fewer than 300 fixtures or a numbered section of 05 or 06 has no fixture (a heading with
no text of its own is covered by its sub-sections; unimplemented P1 sections are listed there with
the reason). `HMC_COVERAGE_OUT=<file>` writes the map of sections to fixtures. The expression
fixtures are named `expr-*` (06 § 6.1–6.9: grammar, types, operators, built-ins, assignment,
dependency tracking, the examples of § 6.9); `determinism-*` cover 05 § 5.15, `layout-unrounded`
05 § 5.4.5, and `render-*` the runtime side of 05 § 5.11 (paint order, OKLab color
interpolation). Their expected values were derived from the spec, not from the runtime: OKLab
with Ottosson's matrices, `random()` with FNV-1a and mulberry32.

## Layout of a fixture

```
conformance/<name>/
├─ project.hmc.json            the project (04 § 4.3.1)
├─ screens/*.screen.json       host documents, found by the patterns of 02 § 2.1
├─ components/*.component.json (optional)
├─ scenes/*.scene3d.json       (optional) 3D scenes
├─ data/*.data.json            (optional) data sources: design values feed $bind (02 § 2.13)
├─ themes/tokens.json          (optional)
├─ locales/<locale>.strings.json (optional)
├─ assets/**/<file>.meta.json  (optional) asset metadata; no asset files are needed, except
│                               the CSV files of sequences (P1), next to their metas
├─ fixture.json                what the fixture tests and how to run it
├─ script.json                 frames, inputs and document changes
└─ expected.json               checkpoints and the expected trace
```

The runner builds the bundle (04 § 4.8) itself: the project, every document matching the patterns
of 02 § 2.1, and one asset per `assets/**/<file>.meta.json` with `url: "assets/<file>"`. Every
document must validate against `@hmicraft/schema` (layer 2 errors fail the fixture).

### `fixture.json`

```json
{
  "sections": ["05.4.1"],
  "description": "constraintH right: x′ = x + Δ, w′ = w",
  "mode": "design",
  "deviceProfile": "dev_target",
  "locale": "de-DE",
  "theme": "night",
  "rootDocId": "cmp_card",
  "seed": 0
}
```

| Field           | Required | Meaning                                                                                                                                                                                                                                                                                      |
| --------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sections`      | yes      | Spec sections the fixture covers, as `<chapter, 2 digits>.<section>…` (`05.4.1` = 05 § 5.4.1). Each must be a spec heading.                                                                                                                                                                  |
| `description`   | yes      | One line: the rule being tested.                                                                                                                                                                                                                                                             |
| `mode`          | yes      | `design` or `play` (`PlayerOptions.mode`).                                                                                                                                                                                                                                                   |
| `deviceProfile` | yes      | Id of a device profile in the project, or an inline profile object.                                                                                                                                                                                                                          |
| `locale`        | no       | Default: `project.defaultLocale`.                                                                                                                                                                                                                                                            |
| `theme`         | no       | Default: `project.defaultTheme`.                                                                                                                                                                                                                                                             |
| `rootDocId`     | no       | Document shown at the root instead of `project.startScreen` (design mode).                                                                                                                                                                                                                   |
| `seed`          | no       | Default `0`.                                                                                                                                                                                                                                                                                 |
| `notes`         | no       | How the expected values were derived (the arithmetic). Not read by the runner.                                                                                                                                                                                                               |
| `backend`       | no       | `NullRenderBackend` options: `models` (asset id → `ModelInfo`: materials, nodes, clips, triangles), `failAssets` (asset ids, or asset URLs: only that version fails, e.g. a hot reload), `partBoxes` (asset id → glTF node name → `{ min, max }` in model space: part geometry for picking). |

### `script.json`

```json
{
  "steps": [16, 16],
  "inputs": [],
  "changes": [
    {
      "beforeStep": 2,
      "change": {
        "type": "docPatch",
        "docId": "scr_main",
        "ops": [{ "op": "replace", "path": "/root/children/0/props/x", "value": 150 }]
      }
    }
  ]
}
```

- `steps`: the `dt` (ms) of each `step` call, in order.
- `inputs`: timestamped `InputEvent`s (M3). An input with time `t` is dispatched before the step
  that advances virtual time past it (inputs at `t ≤ 0` before the first step). P1 fields:
  `pointerType` (`mouse`/`pen` hover), `button`, `shiftKey`/`ctrlKey`/`altKey`/`metaKey` (pointer
  and key events), and the `pointerLeave` event (`{ "type": "pointerLeave", "t": … }`).
- `changes` (optional): `DocChange`s (08 § 8.3) applied before step `beforeStep` (1-based). Each
  must succeed. Document ids follow `@hmicraft/model`: a document's `id`, `tokens` for the tokens
  document, `strings:<locale>` for a strings document.
- `calls` (optional): host calls made before step `beforeStep` (1-based), after that step's
  `changes` and before its input: `{ "beforeStep": 2, "call": "<method>", "args": [...] }` with
  `setDataOverride` (`[path, value]`, `null` clears), `setTheme` (`[name]`), `setLocale`
  (`[name]`), `control` (`[command]`, e.g. `{"type": "timeScale", "value": 0.5}`), `pinState`
  (`[instancePath, group, state | null]`, design mode), `resetRoot` (`[screenId]`),
  `scrubAnimation` (`[instancePath, name, tMs | null]`, design mode), and (M5, design mode)
  `setEditorCamera` (`[camera | null]`), `setEditorAids` (`[{ "grid": …, "axes": … }]`) and
  `previewClip` (`[modelPath, clip | null]`), `setEditorLook` (`[look | null]`, P1); `setDeviceProfile` (`[profile]`, both modes) and
  `reloadAsset` (`[{ id, kind, url, meta }]`: the runner lets the load settle before the step,
  like the loads after `load`). P1 feeds: the runner gives the player a scripted `FeedTransport`
  whose connections open at once; `feedMessage` (`[url, message]`: a string is sent as is, anything
  else as JSON) and `feedState` (`[url, state, error?]`) act on the open connection of that URL. CSV
  files are read synchronously from the fixture folder (`readDataAsset`). P1 CAN (05 § 5.9.1):
  `canFrame` (`[{ id, extended?, data }]`, a frame from elsewhere), `canReplay`
  (`[frames | null, speed?, loop?]`) and `canSimulate` (`[source, message, on]`). `simulate`
  (`[on]`) turns all simulation on or off (05 § 5.9).

Input timing: an input with time `t` is dispatched before the step whose range `(t₀, t₀ + dt]`
contains it, and handled in phase 2 of that step, at the step's virtual time (05 § 5.3). Play
fixtures use whole-millisecond steps (`10`, `50`, `100`) so times are exact; `created` is
dispatched in phase 6 of the first step. A step's `dt` is clamped to 100 ms (05 § 5.3), so longer
steps advance only 100 ms.

### `expected.json`

```json
{
  "checkpoints": [
    {
      "afterStep": 1,
      "rootInstancePath": "root/scr_main@0",
      "layout": { "root/scr_main@0/n_box": { "x": 300, "y": 50, "width": 200, "height": 100 } },
      "values": {
        "root/scr_main@0/n_box": { "fill": { "value": "#D9D9D9FF", "layer": "default" } }
      },
      "worldBoxes": {
        "root/scr_main@0/n_box": [
          [300, 50],
          [500, 50],
          [500, 150],
          [300, 150]
        ]
      },
      "pick": [{ "at": [310, 60], "paths": ["root/scr_main@0/n_box", "root/scr_main@0/n_root"] }]
    }
  ],
  "trace": [
    {
      "t": 0,
      "kind": "warning",
      "path": "root/scr_main@0/n_x",
      "code": "token.missing",
      "prop": "fill"
    }
  ]
}
```

- `afterStep`: number of steps run when the checkpoint is checked; `0` is right after loading
  (after pending asset loads have settled).
- `layout`: `getLayoutBox(path)` by node path (05 § 5.17); `null` = not laid out (e.g.
  `visible: false`).
- `values`: `getDisplayedValue(path, prop)`: the displayed value and its layer (05 § 5.2).
- `worldBoxes`: `getWorldBox(path)`: corners in root design px (top-left, top-right,
  bottom-right, bottom-left), or `null`.
- `pick`: `pick(x, y)`: node paths, top-most first.
- `rootInstancePath`: `rootInstancePath()`.
- `data` (M3): `getData(path)` by data path (`data.vehicle.speed`).
- `states` (M3): entries of `snapshot().states`: instance path → group → state.
- `feeds` (P1): `snapshot().feeds`, the whole list, or `null` when absent; `feedWrites`: URL → the
  messages the player sent to that feed so far, parsed.
- `can` (P1): `frames`, the bus log so far as `{ t, dir, id, data }`, and the messages' flags
  `simulated` and `silent`, each `{ "<source>.<message>": true | false }` with every message.
- `navigators`, `overlays` (M3): `snapshot().navigators` and `snapshot().overlays`, whole lists.
  Node paths inside overlays are `overlay:<id>/<nodeId>`; screens are `<navigator>/<id>@<index>`.
- `trace`: the trace, each entry projected to
  `{ t, kind, path?, code?, prop?, name?, group?, state?, value?, key? }` (all but `t`, `kind` and
  `path` come from the entry's `detail`). Absent means the (filtered) trace must be empty.
- `traceKinds` (M3, optional): only trace entries of these kinds are compared. Play-mode fixtures
  use it, because Play mode traces every event, trigger, action, state change and data write;
  most of them compare `["error", "warning"]` (no errors) plus the kinds they test.
- `logs` (M3, optional): the **whole** Console (`onLog`), each entry projected to
  `{ t, level, message, docId?, nodeId? }`. An expected entry without `message` does not compare
  the message (runtime errors and warnings: their `code` is checked through `trace`). Absent means
  the Console is not compared.
- 3D (M5):
  - `redraw3d`: `FrameStats.redraw3d` of the step (05 § 5.12): the paths of the views drawn again
    (`viewport3d` node paths, or the root scene's instance path in a scene view); `[]` = none.
    The runner also checks that the step's `render` call listed as many viewports.
  - `clips`: `snapshot().clips[path]` by model path: `[{ clip, timeMs, weight, finished }]`, oldest
    first, or `null` (no clips).
  - `bounds3d`: `getBounds3d(path)` (`<modelPath>#<part>` allowed); `pick3d`: `pick3d(x, y)` like
    `pick`; `view3d`: `getView3d(path)` (key `""` = the root scene view, no argument); `modelInfo`:
    `getModelInfo(path)`.
  - `backend`: the `NullRenderBackend` mirror, path-free: render node type → the live nodes of
    that type in creation order, each compared on the fields given (`props`, `transform3d`,
    `viewport`, `clips`, `visible`, `size`, `label`, …). `props` compares only the prop names
    listed; `{ "$absent": true }` means the prop was never sent. An object field with
    `"$partial": true` compares only the keys listed.

**Numbers are compared exactly.** Write `{ "$approx": n }` instead of `n` only for results of
transcendental math (`sin`, `cos`, `exp`, …) and for formulas with constants that binary floating
point cannot hold (the overscroll damping factor `0.55`, 05 § 5.7.3): it accepts a relative
difference up to 1e-9 (05 § 5.15).
Choose inputs whose results are exact in binary floating point wherever possible. Stack layout
(05 § 5.4.2) follows Yoga, which computes in 32-bit floats: stack fixtures use sizes, gaps and
paddings whose results are exact in float32 (integers, halves, quarters), and text with
`fontSize: 20` (advance 11, line box 24).

The runner loads every fixture with `utcOffsetMinutes: () => 0`, so `formatTime` results do not
depend on the machine's time zone.

### Trace codes

| `kind`    | `code`                                                                                 | When                                                                                                  |
| --------- | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `warning` | `token.missing`                                                                        | A `$token` names no token; the prop falls back to L0.                                                 |
| `warning` | `token.cycle`                                                                          | A token alias cycle; the prop falls back to L0.                                                       |
| `warning` | `string.missing`                                                                       | A `$t` key or a `t()` key is in neither the active nor the default locale.                            |
| `warning` | `string.plural`                                                                        | P1: a string's plural block is malformed (02 § 2.11); only its `{name}` placeholders are filled.      |
| `warning` | `value.invalid`                                                                        | A literal of the wrong type; the prop falls back to L0.                                               |
| `warning` | `layout.invalidTrack`                                                                  | P1: a grid track that is not `"<px>"`, `"<n>fr"` or `"auto"` (05 § 5.4.3); used as `auto`.            |
| `warning` | `node.unknownType`                                                                     | A node type the runtime does not know.                                                                |
| `warning` | `repeater.duplicateKey`                                                                | Two repeater items have the same `itemKey`; the later one uses its index.                             |
| `warning` | `data.duplicateName`, `data.sequenceUnavailable`, `data.invalidField`                  | Problems building the design-data tree (path = the data path).                                        |
| `warning` | `data.sequenceSkipped`                                                                 | P1: a sequence skipped rows with bad cells or times going back (path = the field).                    |
| `error`   | `expr.*` (e.g. `expr.unknownName`, `expr.type`, `expr.divideByZero`, `expr.assign`)    | A binding in error (05 § 5.14), with `prop`; once per binding until it succeeds or its error changes. |
| `error`   | `component.recursive`                                                                  | A component or screen contains itself, directly or indirectly (02 § 2.9): shown as a placeholder.     |
| `error`   | `component.missing`                                                                    | Play mode only: a host's document does not exist (design mode shows the placeholder silently).        |
| `error`   | `theme.unknown`, `locale.unknown`, `doc.missing`, `doc.unsupportedRoot`, `doc.invalid` | Load problems.                                                                                        |
| `asset`   | `asset.loaded`, `asset.failed`                                                         | An image, font, model or environment asset finished loading; P1: a sequence's CSV was read.           |
| `warning` | `device.invalid`                                                                       | `setDeviceProfile` with a size that is not a finite number > 0; ignored.                              |
| `error`   | `asset.invalid`                                                                        | `reloadAsset` without a string `id`/`url` or a known `kind`; ignored.                                 |

Play mode (M3) adds these entries:

| `kind`    | `code` / fields                                                                                                           | When                                                                                                                                                                                                                         |
| --------- | ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `event`   | `name` (+ `group`, `state`, `value`, `key` of the payload)                                                                | An event is dispatched: `path` is the start node (node events) or instance (doc-level); none for broadcasts. Doc-level events only when a trigger matches.                                                                   |
| `nav`     | `name` (`push`, `replace`, `reset`, `back`, `resetRoot`, `openOverlay`, `closeOverlay`), `value` (screen or overlay id)   | A navigation or overlay change (`path` = `root`, the navigator node path, or `overlay:<id>`).                                                                                                                                |
| `trigger` | `name`                                                                                                                    | A trigger matched and runs (`path` = its node or instance).                                                                                                                                                                  |
| `action`  | `name`                                                                                                                    | An action runs.                                                                                                                                                                                                              |
| `state`   | `group`, `state`                                                                                                          | A state group changed in Play mode (not at creation).                                                                                                                                                                        |
| `data`    | `value` (`path` = the written data path)                                                                                  | A data path changed by `setData` or an override (simulated signal ticks are not traced).                                                                                                                                     |
| `error`   | `action.target`, `action.unknownProp`, `action.invalidValue`, `action.invalid`, `action.unknown`                          | A failed action (05 § 5.13); `prop` = the action site, e.g. `triggers.0.do.1`.                                                                                                                                               |
| `error`   | `data.write`, `state.unknownGroup`, `state.unknown`, `emit.undeclared`, `emit.noHost`                                     | A failed action.                                                                                                                                                                                                             |
| `error`   | `action.runaway`                                                                                                          | More than 1,000 actions in one step; the rest are dropped.                                                                                                                                                                   |
| `error`   | `expr.*` with `prop: "triggers.<i>.when"`                                                                                 | A trigger's `when` in error; the trigger does not run.                                                                                                                                                                       |
| `error`   | `theme.unknown`, `locale.unknown`, `data.override`                                                                        | `setTheme`/`setLocale` of an unknown name; an override of an unknown data path.                                                                                                                                              |
| `feed`    | `feed.open`, `feed.closed` (path = `data.<source>`)                                                                       | P1: a feed connected, or closed / failed to connect (08 § 8.5).                                                                                                                                                              |
| `warning` | `feed.rejected` (path = the item's path), `feed.invalidMessage` (path = `data.<source>`)                                  | P1: a feed item outside the branch, of an unknown path or the wrong type (one per path); a message that is not a JSON object of a known type (one per kind).                                                                 |
| `warning` | `can.silent` (path = `data.<source>`)                                                                                     | P1: a CAN message that came before stayed away for its time limit (05 § 5.9.1); its fields have no value until it comes again. Once per message.                                                                             |
| `warning` | `can.invalidMessage`, `can.invalidSignal`, `can.duplicateId`, `can.unknownSignal`, `can.unknownValue`, `can.invalidFrame` | P1: a catalog entry that cannot be used, a field that reads a signal the catalog does not have, a value without a number in its signal, a frame without an id or hex data.                                                   |
| `warning` | `state.automatic`                                                                                                         | `setState`/`cycleState` on an automatic group (ignored).                                                                                                                                                                     |
| `warning` | `loop.unsettled`                                                                                                          | Phase 6 did not settle in 8 rounds (05 § 5.3).                                                                                                                                                                               |
| `warning` | `emit.missingArg`, `state.unknownProp`                                                                                    | An `emit` without a declared arg (`null` is sent); a state override of an unknown prop.                                                                                                                                      |
| `error`   | `anim.unknown`                                                                                                            | `playAnimation`, `stopAnimation`, `pauseAnimation` or `resumeAnimation` names an animation that the (target) document does not define (`scrubAnimation`: a warning).                                                         |
| `warning` | `anim.unknownTarget`, `anim.unknownProp`                                                                                  | An animation track targets a node that does not exist (path = the instance), or a prop its node type does not have.                                                                                                          |
| `warning` | `guide.cycle`                                                                                                             | P1: a motion guide moves with the node that follows it (05 § 5.4.6); the node stays at its own place.                                                                                                                        |
| `error`   | `model.unknownClip`                                                                                                       | `playClip` names a clip the loaded model does not have (a warning when the model loads after the clip started, or for `previewClip`).                                                                                        |
| `warning` | `model.unknownMaterial`, `model.unknownPart`                                                                              | A `material.<name>.*` or `part.<name>.*` override names a material or glTF node the loaded model does not have (02 § 2.14.2); `prop` = the key. It is not sent to the backend.                                               |
| `warning` | `viewport.unknownCamera`                                                                                                  | A viewport's `camera` names no camera node of its scene; the first camera is used (path = the viewport).                                                                                                                     |
| `error`   | `nav.unknownScreen`, `nav.recursive`, `nav.host`, `overlay.unknownComponent`, `overlay.notFound`                          | A failed `navigate`, `back`, `openOverlay` or `closeOverlay`.                                                                                                                                                                |
| `warning` | `nav.backAtRoot`, `nav.transitionUnsupported`, `nav.screenRemoved`, `overlay.notOpen`, `overlay.componentRemoved`         | `back` at depth 1; an unknown transition kind, a `custom` one whose animations are missing, or a `custom` overlay transition (instant); hot reload removed a shown screen or component; `closeOverlay` with no open overlay. |

Binding error `prop`s name the expression site: the prop (`opacity`), a `$t` arg
(`text.<arg>`), `params.<name>`, `itemParams.<name>`, `itemKey`, or
`stateGroups.<i>.auto.<j>` for an automatic state rule, `stateGroups.<g>.states.<s>.overrides.<o>`
for a state override.

## Paths and hosted documents

Node paths follow 05 § 5.17. Inside hosts:

- an `instance` node's path is also the path of its component instance:
  `root/scr_main@0/n_card/n_label`;
- a repeater item is `<repeater path>[<key>]`, the key being the `itemKey` value (`str()`), else
  the index: `root/scr_main@0/n_list[t1]/n_title`;
- a navigator node's screen is `<navigator node path>/<screenId>@0`:
  `root/scr_main@0/n_host/scr_library@0/n_title`.

Ghost items of an empty repeater (05 § 5.16) are keyed `0`, `1`, `2` and use the template's
default params. Their marking (50 % render opacity) is not visible to fixtures:
`getDisplayedValue` reports the authored opacity.

## `NullRenderBackend` metrics

Text fixtures depend on the synthetic metrics of `NullRenderBackend`, which every runtime must
reproduce when it runs the suite:

- Every character (Unicode code point) advances `0.55 × fontSize + letterSpacing`; a line is
  `characters × advance` wide. With `fontSize: 20` the advance is exactly 11.
- The block is `lines × fontSize × lineHeight` tall (05 § 5.4.4 line box).
- `\n` always starts a new line. `maxWidth: null` never wraps.
- With a `maxWidth`, words are placed greedily; the space at a break is dropped. A word wider than
  `maxWidth` breaks between characters, at least one character per line.
- Image assets report no pixel size; font assets report `meta.family`.

## `NullRenderBackend` 3D

- Model assets report a `ModelInfo`: `fixture.json` `backend.models[assetId]` if given, else one
  synthesized from the asset's `meta.stats`: its material names with the glTF default values
  (`#FFFFFFFF`, metallic 1, roughness 1, emissive `#000000FF`, intensity 1, opacity 1, `opaque`),
  its node names (no parents) and its clip names, each lasting 1000 ms.
- Geometry (`raycast3d`, `bounds3d`): every loaded, visible `model` is a unit cube (−0.5…0.5 on
  each axis) under its world transform (T · R(Euler XYZ, degrees) · S down the tree). Parts have
  no geometry of their own (a part's bounds are its model's; hits report no part). A node
  without a model below it has a zero-size box at its world position.
- `backend.partBoxes` (P1 picking): a model whose asset is listed is the union of those boxes (in
  its local space, each transformed to a world AABB like the cube) instead of the unit cube; a
  ray hitting a box reports its name as the part; a part hidden by `part.<name>.visible: false`
  is not hit; `bounds3d` of `<model>#<part>` is that box.
- Play-mode picking raycasts this mirror, i.e. the scene as the last `render` left it: picking
  fixtures tap after the first step.

## Writing fixtures

- One rule per fixture, named after it (`constraint-h-right`, `hug-group-fill-child`).
- Derive expected values from the spec formulas by hand, never by running the implementation.
  Note the arithmetic next to the inputs when it is not obvious (e.g. `100 · 1000/800 = 125`).
- Use ids that read well in paths (`n_box`, `n_panel`); names are the ids without `n_`.
- Fixture documents should be in canonical serializer form (04 § 4.4). Until `@hmicraft/model`'s
  serializer is wired in, they are written with canonical key and prop order and formatted by
  Prettier.

## Canonical form

Fixture documents are written by the model serializer (04 § 4.4), with three deliberate
exceptions that keep a prop equal to its default so they can test that an explicit value is
layer L1 (`authored`): `props-l1-authored`, `constraint-h-left` and `constraint-v-top`. The
serializer would omit those values (rule 3), so do not re-serialize these three fixtures.
