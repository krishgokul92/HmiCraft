# P0 traceability

Every **P0** item of the spec, traced through the layers that implement it: schema → model →
runtime → renderer → editor UI → tests. It covers the P0 rows of
[01 § 1.6](../spec/01-product.md#16-scope-by-priority) and the other items marked P0: the node types
and data-source kinds of 02, the events and actions of 03, the lint rules and standard components
of 07 (§ 7.9 and § 7.13), and in-editor Play in 08. 05 and 06 mark nothing P0; their sections are
covered section by section by the conformance suite (`packages/runtime-core/src/conformance-coverage.test.ts`).

First recorded on 2026-12-11, after M6 wave 2 (74 complete, 29 partial). **Re-verified on
2026-12-11 after the P0 editor pass**: every row that was partial was checked again against the
code (schema → model → runtime → renderer → editor UI → tests), and the editor test files named
below were run one at a time. It supports the 10 § 10.3 item "All P0 features in 01 § 1.6
implemented" in [v1-status.md](v1-status.md).

**Status**

- **complete**: every layer the feature needs is there. That includes an editor UI that can author it in a new project without editing JSON (the golden demo must be buildable in the editor, not only by `samples/tools/build-drive-demo.ts`), and tests that check it.
- **partial**: the feature works at runtime, but something a designer needs is missing (usually an editor control) or untested. The gap column says what.
- **missing**: not implemented.

A "Minor" gap does not block **complete**: the item can be authored and is tested, and the gap is
a convenience, a test at another level, or something the spec does not ask for.

Paths are relative to the repository root, with two shorthands: editor paths that start with
`panels/`, `shell/`, `canvas/`, `scene3d/`, `ui/`, `play/`, `project/`, `state/`, `assets/` or
`learn/` are under `apps/editor/src/`, and `runtime-core/…`, `model/…`, `renderer-web/…`,
`protocol/…` and `std-library/…` are under `packages/`. "Fixture `x`" is `conformance/x/`;
"golden `x`" is `conformance/golden/x/`.

**Editor tests run for this re-verification** (`corepack pnpm --filter @hmicraft/editor exec vitest
run <file>`, one file at a time, all passing): `panels/data-authoring.test.tsx` (7),
`panels/repeater-data.test.tsx` (4), `panels/data-list.test.ts` (12), `panels/data-sequence.test.tsx`
(8), `shell/project-settings.test.tsx` (11), `panels/screen-section.test.tsx` (5),
`ui/translation-args.test.tsx` (7), `panels/component-section.test.tsx` (5),
`panels/states-panel.test.tsx` (6), `panels/triggers-panel.test.tsx` (15),
`panels/triggers-await.test.tsx` (4), `panels/triggers-schema.test.ts` (4),
`panels/inspector-p0.test.tsx` (10), `ui/value-kind.test.tsx` (8), `ui/paint-editor.test.tsx` (10),
`panels/problems-reveal.test.tsx` (6), `canvas/canvas-gestures.test.ts` (22),
`assets/AssetsPanel.test.tsx` (11), `assets/asset-controller.test.ts` (16),
`assets/hot-reload.test.ts` (1), `panels/project-assets.test.tsx` (1),
`shell/recovery-compare.test.tsx` (4), `learn/steps.test.ts` (5), `learn/LearnPanel.test.tsx` (5),
`project/robustness.test.ts` (18). `panels/strings-csv.test.tsx` (9) passed 4 of 5 runs: see
[Found during re-verification](#found-during-re-verification).

After the re-verification, the polish pass on rows 4, 12, 19 and 26 grew `panels/component-section.test.tsx` to 9 tests, `panels/states-panel.test.tsx` to 8 and `canvas/canvas-gestures.test.ts` to 34, and added `panels/states-preview.test.tsx` (4) and `panels/data-override.test.tsx` (6); the full editor suite then had 78 files and 657 tests, all passing.

## Summary

| Source | Items | Complete | Partial | Missing |
|---|---:|---:|---:|---:|
| 01 § 1.6 Authoring (2D) | 9 | 9 | 0 | 0 |
| 01 § 1.6 Behavior | 7 | 7 | 0 | 0 |
| 01 § 1.6 Data | 3 | 3 | 0 | 0 |
| 01 § 1.6 3D (basic) | 6 | 6 | 0 | 0 |
| 01 § 1.6 Editor and preview | 6 | 6 | 0 | 0 |
| **01 § 1.6 total** | **31** | **31** | **0** | **0** |
| 02 node types, data sources, part visibility | 14 | 14 | 0 | 0 |
| 03 § 3.1 events | 14 | 14 | 0 | 0 |
| 03 § 3.3 actions | 22 | 22 | 0 | 0 |
| 07 § 7.9 lint rules | 7 | 7 | 0 | 0 |
| 07 § 7.13 standard components | 14 | 14 | 0 | 0 |
| 08 § 8.1 in-editor Play | 1 | 1 | 0 | 0 |
| **All P0 items** | **103** | **103** | **0** | **0** |

All 29 rows that were partial are now complete: 16 rows of 01 § 1.6 (1, 4, 6, 7, 8, 11, 12, 14,
15, 16, 17, 18, 24, 26, 27, 30), 6 of 02 (`image`, `repeater`, `navigator`, data sources `value`,
`object` and `signal`), the custom event of 03 § 3.1, and 6 actions of 03 § 3.3 (`navigate`,
`openOverlay`, `playAnimation`, `playClip`, `stopClip`, `emit`). Every gap and bug the first pass
listed was checked in the code and has a test; the three authoring bugs (enum param crash, group
duration dropping easing and delay, `playAnimation.from` saved as a string) have regression tests.

Documented exception: **KTX2 environments** in the desktop app ([below](#documented-exception-ktx2)).

What this table does **not** show:

- Nobody has yet built the golden demo in the editor from the tutorial end to end; the sample is
  still generated by `samples/tools/build-drive-demo.ts`. Every step of
  [the tutorial](../tutorial/drive-demo.md) was checked against the code and tests, not performed.
  The 10 § 10.3 study with three designers needs the user ([v1-status.md](v1-status.md)).
- `conformance-coverage.test.ts` fails on the current working tree (03.5 easing check), and one
  editor test is flaky: see [Found during re-verification](#found-during-re-verification).
- Minor gaps remain; they are ranked in [Remaining gaps](#remaining-gaps).

## 01 § 1.6 Scope by priority

### Authoring (2D)

| # | Item | Spec | Status | Evidence | Gap |
|---|---|---|---|---|---|
| 1 | Screens, groups, rect, ellipse, arc, image, text primitives | 01 § 1.6; 02 § 2.6 | complete | **Schema:** `packages/schema/props.json`, `packages/schema/schemas/node.schema.json`. **Renderer:** `packages/renderer-web/src/nodes.ts`, `geometry.ts`, `text-layout.ts`. **Editor:** tools R/O/A/T/I/F in `shell/Toolbar.tsx` with `canvas/controller.ts` (draw); `panels/Inspector.tsx` sections, including **Interaction** (`enabled`, `hitTest`), the Image section's nine-slice editor and per-corner `cornerRadius` (`ui/SidesField.tsx`); the **Screen** section's design width and height (`panels/ScreenSection.tsx`); Project panel "+ Screen", where `folder/Name` creates the screen in a subfolder (`shell/editor-controller.ts`). **Tests:** goldens `rect-fill`, `rect-corners-strokes`, `ellipse`, `arc`, `image-fit`, `image-smoothing-nineslice`, `group-clip`, `opacity`, `transforms`; fixtures `props-l0-defaults`, `props-l1-authored`; `renderer-web/src/geometry.test.ts`, `paint.test.ts`; `panels/inspector-p0.test.tsx` (Interaction, nine-slice, per-corner radius); `panels/screen-section.test.tsx` (designSize, subfolder); `canvas/canvas-gestures.test.ts` "07.3 canvas: draw tools". | — |
| 2 | Absolute layout with constraints | 01 § 1.6; 05 § 5.4.1 | complete | **Runtime:** `runtime-core/src/layout.ts`, `resolve.ts`. **Editor:** `ui/fields.tsx` (ConstraintField, hug/fill sizes), `Inspector.tsx`. **Tests:** `runtime-core/src/layout.test.ts`; fixtures `constraint-h-*`, `constraint-v-*`, `fill-ref-*`, `instance-resized-constraints`. | — |
| 3 | Stack layout (flex) | 01 § 1.6; 05 § 5.4.2 | complete | **Runtime:** `runtime-core/src/stack.ts`. **Editor:** Inspector Layout and Layout child sections (direction, gap, padding, align, justify, wrap, grow, shrink, alignSelf, ignoreLayout); per-side `padding` with `ui/SidesField.tsx`. **Tests:** `stack.test.ts`; 19 `stack-*` fixtures; golden `stack-layout`; `panels/inspector-p0.test.tsx` "edits stack padding per side". | — |
| 4 | Components with typed params and custom events; instances | 01 § 1.6; 02 § 2.9 | complete | **Schema:** `component.schema.json`, `common.schema.json` (ParamDecl, EventDecl). **Model:** `model/src/component-commands.ts` (`addParam`, `addEvent(docId, name, args?)`) and its test. **Runtime:** `runtime-core/src/instance.ts`. **Editor:** `panels/ComponentSection.tsx` with every property type of `panels/param-types.ts` (17), each default edited with the field of its type (number, switch, enum values, color; `paint` with the paint editor `ui/PaintEditor.tsx`, gradients included; `vec2`/`vec3` with X/Y(/Z) fields; `corners`/`insets` with `ui/SidesField.tsx`; `size` with its mode; `assetRef` with an asset picker by kind and **Choose an image…** (`assets/ImagePicker.tsx`); `docRef` with a screen/component/3D scene picker; `list` with the Data panel's table editor `DataListEditor.tsx`; `object` with its entries editor; one undo step per committed edit), an enum values editor and typed event args (**+ Arg**); `ParamsSection.tsx` (instance params); Inspector "Expose as param", create component from selection, Project panel "Insert instance". **Tests:** fixtures `instance-*`, `emit-args`, `emit-from-component`, `emit-undeclared`, `bubble-out-of-instance`; goldens `instance-repeater`, `instance-missing`; `panels/component-section.test.tsx` (enum param regression, every type with a valid default, enum values, the default editors of vectors, corners, insets, size, paint gradients, the `assetRef` and `docRef` pickers, list and object, event args so `emit` args validate); `panels/states-panel.test.tsx` (instance param recorded while pinned). | — |
| 5 | Standard component library | 01 § 1.6; 07 § 7.13 | complete | All 14 P0 components (table below) in `packages/std-library/components/std/`, listed in `std-library/src/components.ts`, copied into new projects by `templates.ts`. Inserted from the Project panel or by dragging onto the canvas. **Tests:** `std-library/src/components.test.ts`, `runtime.test.ts` (each one in every theme), `tab-bar.test.ts`, `runtime-core/src/play.test.ts` (Button, Toggle, Slider), `demo.test.ts`. | — |
| 6 | Repeater (list from data) | 01 § 1.6; 02 § 2.6.11 | complete | **Runtime:** `runtime-core/src/instance.ts`, `virtual.ts`, `scope.ts`. **Editor:** Project panel "Insert as list (repeater)"; `ParamsSection.tsx` RepeaterSection (**list data** picker of the list fields, template, itemKey, item params with `item.*` autocomplete); list values edited as a table (`panels/DataListEditor.tsx`). **Tests:** fixtures `repeater-*`, `emit-from-repeater`, `bubble-out-of-repeater`; golden `instance-repeater`; `panels/repeater-data.test.tsx`; `panels/data-authoring.test.tsx` "edits list items as a table"; `panels/data-list.test.ts` "Appendix C pastes into exactly the sample's 30 tracks". | — |
| 7 | Design tokens with themes | 01 § 1.6; 02 § 2.10 | complete | **Schema:** `tokens.schema.json`. **Model:** `resource-commands.ts` (`setToken`, `setTokenValue`, `renameToken`, `deleteToken`, `addTheme(name, copyFrom?)`, `removeTheme`, `setDefaultTheme`), tested in `resource-commands.test.ts`. **Runtime:** theme switching and `themeTransitionMs` in `create-player.ts`. **Editor:** `panels/TokenEditor.tsx` (one column per theme; paint tokens with `ui/PaintEditor.tsx`), token picker, Toolbar theme preview, `setTheme` action; **Project settings** › **Themes** (`shell/ProjectSettingsDialog.tsx`: add as a copy of a theme, remove, default, **Theme transition**), opened from the palette (*Project: Themes…*), the toolbar's ⚙ and the token editor's **Themes…**. **Tests:** fixtures `theme-switch`, `theme-switch-host`, `theme-unknown`, `theme-noninterpolable`, `token-theme-values`, `token-missing-and-cycle`; golden `theme-tokens`; `shell/project-settings.test.tsx` (02.10); `ui/paint-editor.test.tsx` (paint tokens). | Minor: a theme can't be renamed (Project settings in 07 § 7.12 doesn't ask for it; add a copy and remove the old one). |
| 8 | Localization: string tables, locale switching, missing-key report | 01 § 1.6; 02 § 2.11; 07 § 7.16 | complete | **Model:** `resource-commands.ts` (`setString`, `addStringKey`, `renameStringKey`, `deleteStringKey`, `addLocale`, `removeLocale`, `setDefaultLocale`). Lint `lint.missingTranslation` (`lint.ts`), `ref.missingTranslation` (`references.ts`), quick fix "Create missing translation key" (`quick-fixes.ts`). **Runtime:** `$t` and `t()`, `setLocale`. **Editor:** `panels/StringTable.tsx` (missing cells highlighted, "Missing only", CSV import/export, **Locales…**); **Project settings** › **Locales** (add with its strings file, remove, default, **Missing translations** count); `$t` picker; `$t` args (`ui/TranslationArgs.tsx`: a key with `{placeholders}` asks for its args; **文** › **Translation args…** edits them); Toolbar locale preview; `setLocale` action. **Tests:** fixtures `locale-switch`, `locale-unknown`, `t-locale-lookup`; `model/src/lint.test.ts`, `quick-fixes.test.ts`, `resource-commands.test.ts`; `shell/quick-fix.test.ts`; `shell/project-settings.test.tsx` (02.11); `ui/translation-args.test.tsx`; `panels/strings-csv.test.tsx`. | — |
| 9 | Text: wrap, ellipsis, shrink-to-fit, max lines | 01 § 1.6; 02 § 2.6.9 | complete | **Schema:** `props.json` text (`wrap`, `overflow`, `maxLines`, `minFontSize`). **Renderer:** `renderer-web/src/text-layout.ts`, `text-engine.ts`. **Runtime:** maxLines clamps the hug height (`create-player.ts`). **Editor:** Inspector Text section; in-place text editing. **Tests:** `renderer-web/src/text-layout.test.ts`; fixtures `text-wrap-word`, `text-wrap-none`, `text-wrap-long-word`, `text-hug-single-line`, `stack-text-fill-wrap`, `text-max-lines-hug`; golden `text-wrap-overflow`. | — |

### Behavior

| # | Item | Spec | Status | Evidence | Gap |
|---|---|---|---|---|---|
| 10 | Triggers (pointer, lifecycle, timer, data, key, state, animation, custom events) | 01 § 1.6; 03 § 3.1–3.2 | complete | **Schema:** `logic.schema.json` Trigger (filters path/key/group/state/timer/animation). **Model:** `event-reach.ts`, `semantics.ts`, `behavior-validation.test.ts`, `logic-commands.ts`. **Runtime:** `events.ts`, `input.ts`. **Editor:** `panels/TriggersPanel.tsx` and `triggers-schema.ts` (doc and node events, filters); custom-event args are declared in `ComponentSection.tsx` (row 4). **Tests:** every P0 event has fixtures (table below); `triggers-schema.test.ts`; `panels/triggers-panel.test.tsx` "07.7 the action forms match logic.schema.json" (actions, arguments, required arguments and dynamic arguments compared with the schema). | — |
| 11 | Actions (setState, navigate, back, setData, setProperty, play/stop animation, setTheme, setLocale, overlays, wait, if, emit, log) | 01 § 1.6; 03 § 3.3 | complete | **Schema:** `logic.schema.json`. **Model:** `references.ts` action checks. **Runtime:** `actions.ts`, `play-actions.ts`, `create-player.ts`. **Editor:** `triggers-schema.ts` ACTION_DEFS (grouped *State* … *Debug*), `TriggersPanel.tsx` (nested then/else lists), `panels/trigger-fields.tsx`: a transition form (kind, ms, easing button, delay; `custom` animation names), `params` and `emit` args as forms from the declarations, overlay position and backdrop, `playAnimation.from`, and the target picker; `panels/trigger-targets.ts` lists the nodes inside instances and viewports (marked ⚠) and the target's state groups and clips; ⌖ picks a target on the canvas. Arguments the schema lets be dynamic take tokens, translated strings or bindings through the value-kind badge. **Tests:** see the 03 § 3.3 table; `panels/triggers-panel.test.tsx` (15), `panels/triggers-await.test.tsx`. | — |
| 12 | State groups with overrides, transitions and auto-rules | 01 § 1.6; 03 § 3.4; 07 § 7.5 | complete | **Schema:** `logic.schema.json` StateGroup, StateTransitionRule, AutoRule. **Model:** `state-commands.ts` (`setStateGroupTransition`, `setStateTransitionRule`, `setAutoRules`, `recordPropChanges`) and its test. **Runtime:** `runtime-core/src/states.ts`. **Editor:** `panels/StatesPanel.tsx`: groups (priority by dragging, one undo step, or with ↑/↓ from the keyboard), states, **Set initial**, pin/record (props and, through `shell/editor-controller.ts`, instance and viewport params), Alt-click (or Alt+Enter) on a state **previews the transition** from the pinned or current state on the canvas without changing the document or the pin, stopped by Esc, a click, an edit or a new pin (`state/state-preview.ts`; `previewTransition` of `canvas/engine.ts` and `scene3d/scene-engine.ts`; runtime `previewStateTransition` in `runtime-core/src/create-player.ts`), the group **transition** row (ms, easing, delay), **Transitions from → to…** (ordered rules), **Automatic rules…** (reorderable), override rows with in-place literal values and per-override `smoothMs`, **On enter…**/**On exit…**; works on screens, components and 3D scenes. **Tests:** fixtures `state-auto-rules`, `state-auto-else-at-creation`, `state-transitions-first-match`, `state-transitions-wildcard`, `state-transition-delay`, `state-easing-*`, `design-state-pinned`; `runtime-core/src/play.test.ts` (design-mode transition preview: from → to rule, delay, spring, no events); `panels/states-panel.test.tsx` (duration keeps easing and delay, regression; 3D scene groups; from → to table; rule order; group order by dragging and with ↑/↓, ↓ regression; recording an instance param; editing a 3D override in place); `panels/states-preview.test.tsx` (Alt-click preview through the canvas engine and the design-mode player: default transition, from → to rule, delay, replay, Alt+Enter; Esc, a click, an edit and a new pin stop it; document and pin unchanged). | — |
| 13 | Keyframe animations with easing, loop and ping-pong | 01 § 1.6; 03 § 3.5 | complete | **Schema:** `logic.schema.json` Animation, Keyframe. **Model:** `animation-commands.ts`, `animation-checks.ts` and their tests. **Runtime:** `animations.ts`, `easing.ts`. **Editor:** `panels/TimelinePanel.tsx` (loop, repeat, autoplay, fill, keys, key easing, lead easing via `ui/EasingEditor.tsx`). **Tests:** `animations.test.ts`, `TimelinePanel.test.tsx`; fixtures `anim-*`, including `anim-easing-named` (all 27 named easings) and `anim-key-spring`. | The 03.5 easing coverage check in `conformance-coverage.test.ts` fails on the current tree; the easings themselves are covered ([Found during re-verification](#found-during-re-verification)). |
| 14 | Navigation stack with built-in page transitions; nested navigator nodes | 01 § 1.6; 03 § 3.6 | complete | **Runtime:** `navigation.ts`, `create-player.ts`. **Model:** `references.ts` (host and params checks). **Editor:** navigate/back in the Triggers panel with a host picker, a transition form and a `params` form from the target screen's declarations; **Screen params** in the Inspector (`ComponentSection.tsx` for screens); navigator node inserted by dragging a screen or from the Project panel, and the Inspector's **Navigator** section changes `initialScreen` (`panels/ScreenSection.tsx`); **Project settings** › **Page transitions** sets `settings.defaultPageTransition`. **Tests:** fixtures `nav-*`, `navigator-*`, `transition-*`; `panels/screen-section.test.tsx` (screen params so `navigate.params` validates; `initialScreen`); `panels/triggers-panel.test.tsx` "03.6 navigate"; `shell/project-settings.test.tsx` "03.6 default page transition". | — |
| 15 | Overlays (dialogs, toasts) | 01 § 1.6; 03 § 3.7 | complete | **Runtime:** `create-player.ts` (open, close, `self`, auto close, position, backdrop), `navigation.ts` `overlayPosition`. **Library:** std `dialog`, `toast`. **Editor:** openOverlay and closeOverlay in the Triggers panel; `params` form from the component's declarations; `position` center/top/bottom/**at x, y…** and `backdrop` default/none/color/◆ token (`panels/trigger-fields.tsx` PositionField, BackdropField). **Tests:** fixtures `overlay-open-close`, `overlay-position`, `overlay-auto-close`, `overlay-close-self`, `overlay-no-dismiss`, `overlay-modal-backdrop-dismiss`, `overlay-backdrop-color`; `panels/triggers-panel.test.tsx` "03.7 openOverlay". | — |
| 16 | Interaction behaviors: pressable, draggable, scrollable | 01 § 1.6; 02 § 2.8 | complete | **Schema:** `props.json` behaviors. **Runtime:** `input.ts`. **Editor:** `panels/BehaviorsSection.tsx` (forms, plus the draggable `value` and the scrollable `scrollX`/`scrollY` as bindable Inspector fields); Inspector **Interaction** section (`enabled`, `hitTest`). **Tests:** fixtures `gesture-*`, `drag-*`, `scroll-*`, `hit-disabled-blocks`; `play.test.ts` 05.7 and 02.8.2; `layout-input-p1.test.tsx`; `panels/inspector-p0.test.tsx` "07.6 Inspector: behavior props" (two-way slider value bound to data, scrollX/scrollY). | — |

### Data

| # | Item | Spec | Status | Evidence | Gap |
|---|---|---|---|---|---|
| 17 | Static data values (editable, writable at runtime) | 01 § 1.6; 02 § 2.13 | complete | **Schema:** `data.schema.json` ValueField (`writable`, `designValue`), ObjectField. **Model:** `data-commands.ts` (`createDataSource`, nested paths, `updateDataField`, rename) and its test; `semantic.setDataNotWritable`. **Runtime:** `runtime-core/src/data.ts`, `simulation.ts`. **Editor:** `panels/DataPanel.tsx`: **+ Data source** (empty state), **+ Source**, rename and delete; Project panel **+ Data** and *Project: New data source…*; **+ Field** on sources and object fields with name, kind and value type (`panels/DataFieldForms.tsx`); value forms per type (number, integer, string, boolean, color, object entries, list via **Edit items…** in `panels/DataListEditor.tsx`), **Writable**, **Design** with its own design value. **Tests:** fixtures `setdata-*` (incl. `setdata-object-field`), `bind-design-data`; `data-panel.test.ts`; `panels/data-authoring.test.tsx` (create from the empty panel, Project panel, every kind and type, list table, inline problems); `panels/data-list.test.ts`. | — |
| 18 | Simulated signals (sine, triangle, saw, square, ramp, random walk, constant) | 01 § 1.6; 02 § 2.13 | complete | **Runtime:** `runtime-core/src/simulation.ts` (7 waves, seed, integer, stepPerSec). **Model:** `data-commands.ts` `setSignalParams`. **Editor:** `DataFieldForms.tsx` SignalForm: wave (all 7), min, max, period, phase, step/s, seed, integer, design value and a sparkline of the wave (`panels/signal-preview.ts`). **Tests:** fixtures `signal-sine`, `signal-triangle`, `signal-saw`, `signal-square`, `signal-ramp`, `signal-random-walk`, `signal-constant`, `signal-integer`, `signal-phase`, `signal-datachanged`; `play.test.ts` 05.9; `panels/data-authoring.test.tsx` "05.9 edits every signal parameter with a live sparkline"; `panels/data-list.test.ts` (sparkline sampling matches the 05.9 formulas). | — |
| 19 | Live data scrubbing/overrides in Play mode | 01 § 1.6; 07 § 7.10 | complete | **Editor:** DataPanel `OverrideControl` (slider for numbers, switch for booleans, text for strings, as 07 § 7.10 asks), **Pause signals**, **Clear all**; `state/play-store.ts`; `play/play-session.ts`. **Protocol:** `packages/protocol/src/editor-endpoint.ts`. **Runtime:** `setOverride` (`create-player.ts`), `simulation.ts`. **Tests:** `panels/data-override.test.tsx` (`OverrideControl`: pinned at the live value, slider with the field's range for numbers and signals, integer step, switch, text, a list without an editor, unchecking, **Clear all**, **Pause signals**, cleared when the run stops); `protocol/src/endpoints.test.ts`; `apps/player/src/session.test.ts`; fixtures `data-override`, `data-override-signal`. | — |

### 3D (basic)

| # | Item | Spec | Status | Evidence | Gap |
|---|---|---|---|---|---|
| 20 | 3D scene documents: groups, glTF models, cameras, lights | 01 § 1.6; 02 § 2.14 | complete | **Schema:** `scene3d.schema.json`, `node.schema.json`. **Model:** `scene3d-commands.ts` (`createScene3d`, `add3dNode`) and `model/src/scene3d.test.ts`. **Runtime:** `create-player.ts`, `runtime-core/src/scene3d.test.ts`. **Renderer:** `three-layer.ts`. **Editor:** Project panel "+ 3D Scene"; SceneView Add menu; `Inspector3D.tsx`; glTF import (`project/gltf.ts`, `gltf.test.ts`); "Create 3D scene with this model" in the Assets panel and asset inspector (`assets/asset-controller.ts`). **Tests:** `SceneView.test.tsx`; fixtures `3d-scene-*`, `3d-camera-*`, `3d-created-order`; goldens `3d-camera-groups`, `3d-lights`; `assets/asset-controller.test.ts` "creates a 3D scene with a model". | — |
| 21 | Viewport3D node | 01 § 1.6; 02 § 2.6.13 | complete | **Renderer:** `viewport-view.ts`, `three-layer.ts`. **Editor:** "Insert as 3D viewport", dropping a scene on the canvas (`canvas/CanvasView.tsx`), Inspector3D ViewportSection. **Tests:** `Inspector3D.test.tsx`; fixtures `3d-two-viewports`, `3d-viewport-options`, `3d-device-profile-scene-view`; golden `3d-viewport-2d`. | — |
| 22 | PBR metallic-roughness from glTF; per-material overrides | 01 § 1.6; 02 § 2.14.2 | complete | **Schema:** model props `material.<name>.<param>`. **Model:** `references.ts` (`unknownMaterial`), quick fix "Remove dangling override". **Renderer:** `three-layer.ts`. **Editor:** Inspector3D MaterialsSection (glTF values greyed until overridden). **Tests:** `Inspector3D.test.tsx`; fixtures `3d-material-gltf-default`, `3d-material-transition-from-gltf`, `3d-state-material-transition`, `3d-override-unknown-material`; goldens `3d-pbr-spheres`, `3d-car-overrides`, `3d-car-studio`. | — |
| 23 | Environment map (HDR/KTX2) for lighting and background | 01 § 1.6; 10 § 10.5 q. 10 | complete (documented exception) | **Schema:** scene `envMap`, `envIntensity`, `envRotation`, `background`, `backgroundBlur`. **Import:** `assets/asset-info.ts` (environment extensions `.hdr`, `.ktx2`, `.exr`), `assets/asset-import.ts`, `project/hdr.ts`. **Renderer:** `three-layer.ts` (HDRLoader with PMREM, KTX2Loader guarded by `basisCanRun`). **Editor:** Inspector3D EnvironmentSection; asset inspector environment mapping. **Tests:** `hdr.test.ts`, `Inspector3D.test.tsx`; fixtures `3d-environment-asset`, `3d-reload-asset-environment`; goldens `3d-background`, `3d-car-studio`, `3d-environment-exr`. | HDR is complete. KTX2: see [Documented exception](#documented-exception-ktx2). No test renders a `.ktx2` environment or covers the `BASIS_BLOCKED` error path. |
| 24 | glTF animation clips driven by actions | 01 § 1.6; 03 § 3.3 | complete | **Schema:** `logic.schema.json` playClip/stopClip. **Model:** `references.ts` (`wrongNodeType`, `unknownClip`), `model/src/scene3d.test.ts`. **Runtime:** `runtime-core/src/clips.ts`, `create-player.ts`. **Editor:** Triggers panel "3D" actions: the `target` lists models only, including models inside a viewport (`viewport/car`, ⚠), and `clip` lists the model's glTF clips (`panels/trigger-targets.ts`, `TriggersPanel.tsx`); Inspector3D ClipsSection preview. **Tests:** fixtures `3d-playclip-*`, `3d-stopclip-fade`, `3d-clip-inactive-screen`, `await-clip`; golden `3d-car-doors-clip`; `Inspector3D.test.tsx`; `panels/triggers-panel.test.tsx` "Play clip lists models only and their glTF clips" and "07.7 Document triggers of a 3D scene". | — |
| 25 | Tone mapping and exposure per viewport | 01 § 1.6 | complete | **Schema:** viewport `toneMapping`, `exposure`. **Renderer:** `three-layer.ts` output pass. **Editor:** ViewportSection; SceneView Look (`scene3d/viewport-look.ts`). **Tests:** `Inspector3D.p1.test.tsx`; fixtures `3d-viewport-options`, `3d-design-editor-look`; golden `3d-tonemapping`. | — |

### Editor and preview

| # | Item | Spec | Status | Evidence | Gap |
|---|---|---|---|---|---|
| 26 | Canvas: select/move/resize/rotate, snapping, guides, rulers, zoom/pan | 01 § 1.6; 07 § 7.3 | complete | **Editor:** `canvas/controller.ts` (gestures; guides are created from rulers, moved, and deleted by dropping on a ruler), `canvas/Ruler.tsx`, `canvas/snapping.ts`, `CanvasView.tsx`, Toolbar Snap/Grid. **Schema:** `common.schema.json` EditorDocMeta.guides. **Tests:** `canvas/canvas-gestures.test.ts` (34: click, deep and Shift selection, locked nodes, move as one coalesced edit, 3 px threshold, snapping with Ctrl to turn it off, marquee, resize by the handles as one coalesced edit (Shift keeps the aspect, Alt from the center, snapping and Ctrl, zoomed, sub-pixels when zoomed in), rotate (Shift 15° steps, range), zoom (Ctrl+wheel about the pointer, preset steps, limits, fit, 100 %), pan (wheel, middle button, Space+drag), clicks and moves through a zoomed view, ruler guides create/move/delete, draw tools, drops); `canvas/canvas-math.test.ts` (zoom 10–3,200 %, ruler steps, resize handles, 15° rotation snap, snapping, pivot); `align.test.ts`. | — |
| 27 | Panels: Layers, Inspector, States, Triggers, Timeline, Data, Assets, Problems, Console | 01 § 1.6; 07 § 7.1, § 7.11 | complete | `shell/Workbench.tsx` mounts Project, Layers, States, Data, Triggers, Timeline, Assets (bottom dock, behind Timeline), Inspector, Problems and Console (plus History and live values). **Assets** (`assets/AssetsPanel.tsx`, `AssetInspector.tsx`, `asset-controller.ts`): thumbnail grid, kind filter, search, file size and estimated GPU memory, **Import…** and OS file drop, drops on the canvas and scene tabs, hot reload of changed files (`project/session.ts` `assetFile`), **Re-link…**, delete with a reference check, and the asset inspector (`updateAssetMeta`: image, font, model stats and clips, environment, CSV columns). **Problems:** a click reveals the node, asset, string key, token, data field, settings tab or file (`state/reveal-request.ts`). **Tests:** `layers3d.test.tsx`, `layers-badges.test.ts`, `TimelinePanel.test.tsx`, `data-panel.test.ts`, `triggers-schema.test.ts`, Inspector tests, `state/play-store.test.ts` (Console); `assets/AssetsPanel.test.tsx`, `asset-controller.test.ts`, `hot-reload.test.ts`, `asset-info.test.ts`; `panels/project-assets.test.tsx`, `project-import-menu.test.tsx`; `panels/problems-reveal.test.tsx`. | — |
| 28 | 3D scene editor tab with transform gizmos | 01 § 1.6; 07 § 7.14 | complete | **Editor:** `scene3d/SceneView.tsx`, `GizmoOverlay.tsx`, `gizmo-math.ts`, `scene-controller.ts`. **Tests:** `gizmo-math.test.ts`, `scene-controller.test.ts` (W/E/R/Q, Ctrl snap, one undo entry), `SceneView.test.tsx`; fixtures `3d-design-*`. | — |
| 29 | Deep undo/redo (1,000 steps), autosave, crash recovery, external-change detection | 01 § 1.6; 07 § 7.2, § 7.17 | complete | **Model:** `store.ts` `UNDO_LIMITS` (1,000 entries, 200 MB); `store.test.ts` "keeps at most 1,000 entries", `history.test.ts`. **Editor:** `project/session.ts` (30 s autosave, watcher, conflicts, asset hot reload), `shell/Dialogs.tsx` (Restore/Discard with Compare, Keep mine / Take disk version), `src-tauri/src/watch.rs`. **Tests:** `session.test.ts`, `robustness.test.ts` (kill and recover), `shell/recovery-compare.test.tsx`, `assets/hot-reload.test.ts`; see v1-status Robustness. | Minor: killing the desktop app is a manual check. |
| 30 | Device profiles and budget linting | 01 § 1.6; 02 § 2.15; 07 § 7.9 | complete | **Schema:** `project.schema.json` deviceProfiles and limits. **Model:** budget rules in `lint.ts` (table below). **Editor:** device switcher in `Toolbar.tsx`; **Project settings** › **Device profiles** (⚙ in the toolbar, *Project: Device profiles…*): add from a preset, rename, remove (never the last), active profile, size, dpr, class and budgets with inline validation; SceneView stats bar (`scene3d/stats.ts`). **Tests:** `SceneView.test.tsx`; fixtures `device-profile-resize-design`, `device-profile-resize-play`; `shell/project-settings.test.tsx` "02.15 device profiles". Templates ship profiles with limits. | — |
| 31 | Project templates (cluster, center display, phone, industrial panel) | 01 § 1.6; 07 § 7.2 | complete | `packages/std-library/src/templates.ts` (blank, cluster 1920×720, center 1920×1080, phone 412×915, industrial 1024×600); `shell/StartPage.tsx` template select. **Tests:** `std-library/src/templates.test.ts`, `App.test.tsx` "creates a new project from a template", `save-roundtrip.test.ts`. | — (templates ship no data source; one is created in the Data panel, row 17) |

## 02 Data model: P0 node types, data sources and part visibility

| Item | Spec | Status | Evidence | Gap |
|---|---|---|---|---|
| `group` | 02 § 2.6 | complete | Frame tool F, Ctrl+G; Layout and Appearance sections; goldens `group-clip`, `stack-layout`; `canvas-gestures.test.ts` (frame tool) | — |
| `rect` | 02 § 2.6 | complete | Tool R; Appearance (fill with the paint editor, stroke, strokeWidth, strokeAlign, per-corner cornerRadius, shadow); goldens `rect-fill`, `rect-corners-strokes`; `inspector-p0.test.tsx` | — |
| `ellipse` | 02 § 2.6 | complete | Tool O; golden `ellipse` | — |
| `arc` | 02 § 2.6 | complete | Tool A; Arc section; golden `arc` | — |
| `image` | 02 § 2.6.8 | complete | Tool I with asset picker (`assets/ImagePicker.tsx`, natural size on a click); Image section (source, fit, tint, nine-slice with per-side insets and a preview, smoothing); goldens `image-fit`, `image-smoothing-nineslice`, `image-missing`; `inspector-p0.test.tsx` (nine-slice), `canvas-gestures.test.ts` (image tool), `assets/ImagePicker.test.tsx` | — |
| `text` | 02 § 2.6.9 | complete | Tool T, in-place editing, Text section with every prop; goldens `text-*` | — |
| `instance` | 02 § 2.6.10 | complete | Insert instance or drag; InstanceSection (component and typed params); fixtures `instance-*` | — |
| `repeater` | 02 § 2.6.11 | complete | Insert as list; RepeaterSection with the **list data** picker; fixtures `repeater-*`; `repeater-data.test.tsx` | — |
| `navigator` | 02 § 2.6.12 | complete | Insert as navigator, or drag a screen; Inspector **Navigator** section (`initialScreen`, **Open …**); fixtures `navigator-*`, `nav-explicit-host`; `screen-section.test.tsx` | — |
| `viewport3d` | 02 § 2.6.13 | complete | Insert as 3D viewport or drop a scene; Inspector3D ViewportSection; golden `3d-viewport-2d` | — |
| Data source `value` (incl. `writable: false`) | 02 § 2.13 | complete | `data.schema.json`; `data-commands.ts` (+ test); `simulation.ts`; Data panel value form (type, value, **Writable**, **Design**); fixtures `setdata-*`, `setdata-readonly`; `data-authoring.test.tsx` | — |
| Data source `object` (nested fields) | 02 § 2.13 | complete | `data-commands.ts` nested paths; **+ Field** with kind **object** and **+ Field** on object rows; object-entry value editor; `bindings.test.ts`; fixtures `bind-design-data`, `setdata-object-field`; `data-authoring.test.tsx` | — |
| Data source `signal` (7 waves) | 02 § 2.13 | complete | Row 18 | — |
| `part.<node>.visible` override | 02 § 2.14.2 | complete | **Runtime:** key parsing and unknown-part check (`create-player.ts`). **Renderer:** `three-layer.ts` refreshPart. **Editor:** Inspector3D PartsSection checkbox. **Tests:** fixtures `3d-part-visible-state`, `3d-override-unknown-part`, `3d-pick-visibility`, `3d-part-transform-state`; golden `3d-car-overrides`; `Inspector3D.test.tsx` | — |

The P1 part transforms (`part.<node>.position|rotation|scale`) have fixtures
`3d-part-transform-state` and `3d-part-transform-animation` and golden `3d-car-part-transforms`.

## 03 Behavior model

### § 3.1 Events (P0 rows)

Each event is offered in the Triggers panel (`triggers-schema.ts` `docEvents`/`nodeEvents`, with its
filters), raised by runtime-core (`events.ts`, `input.ts`, `create-player.ts`), and checked by the
model (`event-reach.ts`, `semantics.ts`).

| Event | Status | Fixtures (examples) | Gap |
|---|---|---|---|
| `press`, `release`, `click`, `longPress`, `cancel` | complete | `gesture-press-release-click`, `gesture-release-outside`, `gesture-*` | — |
| `dragStart`, `drag`, `dragEnd` | complete | `drag-events`, `drag-move-bounds` | — |
| `valueChanged` | complete | `drag-value-mode`, `drag-value-binding` | — |
| `scroll`, `scrollEnd` | complete | `scroll-drag`, `scroll-inertia` | — |
| custom (`emit`) | complete | `emit-args`, `emit-from-component`, `emit-undeclared`; event args declared in `ComponentSection.tsx` (`component-section.test.tsx` "declares typed args, so emit args validate") | — |
| `created` | complete | `anim-autoplay-load`, `3d-created-order` | — |
| `pageEnter`, `pageShown`, `pageExit` | complete | `nav-page-events-push`, `nav-nested-page-exit` | — |
| `timer` | complete | `event-timer-filter`, `timer-once`, `timer-repeat` | — |
| `dataChanged` | complete | `event-datachanged-path-filter`, `event-datachanged-merge`, `setdata-object-field` | — |
| `keyDown`, `keyUp` | complete | `event-key-filter` | — |
| `stateEntered`, `stateExited` | complete | `event-state-filters`, `action-setstate` | — |
| `animationEnd` | complete | `anim-end-event`, `anim-end-filter` | — |
| `themeChanged`, `localeChanged` | complete | `theme-switch`, `locale-switch` | — |
| `overlayClosed` | complete | `overlay-close-self`, `overlay-modal-backdrop-dismiss` | — (03 defines no `id` filter; designers use `when`) |

### § 3.3 Actions (P0 rows)

Each action is in the Triggers panel (`triggers-schema.ts` ACTION_DEFS, checked against
`logic.schema.json` by `panels/triggers-panel.test.tsx`), validated by `model/src/references.ts` and
run by `runtime-core/src/actions.ts`, `play-actions.ts` and `create-player.ts`.

| Action | Status | Fixtures (examples) | Gap |
|---|---|---|---|
| `setState` | complete | `action-setstate`, `state-*`; targets a viewport or instance and offers the target document's groups (`triggers-panel.test.tsx`); `state` can be bound | — |
| `cycleState` | complete | `action-cyclestate` | — |
| `setProperty` | complete | `action-setproperty`, `action-setproperty-transition`, `action-setproperty-spring`; `prop` from the target's props, `value` with the value-kind badge, `transition` as a form | — |
| `resetProperty` | complete | `action-resetproperty`, `3d-part-transform-animation`; a camera inside a viewport with a transition form (`triggers-panel.test.tsx`) | — |
| `setData` (set, increment, toggle, push, removeAt) | complete | `setdata-set`, `setdata-increment`, `setdata-toggle`, `setdata-push`, `setdata-removeat`, `setdata-readonly`, `setdata-object-field` | — |
| `navigate` (push, replace, reset, params, host) | complete | `nav-push`, `nav-replace`, `nav-reset`, `nav-params`, `nav-explicit-host`; `params` from the screen's declared params, transition form (`triggers-panel.test.tsx` "03.6 navigate") | — |
| `back` (incl. `toRoot`) | complete | `nav-back-to-root`, `transition-back-*` | — |
| `openOverlay` | complete | `overlay-*`, `overlay-backdrop-color`; params, position `{x, y}` and backdrop none/color/token as forms (`triggers-panel.test.tsx` "03.7 openOverlay") | — |
| `closeOverlay` (incl. `self`) | complete | `overlay-close-self`, `overlay-close-topmost` | — |
| `playAnimation` (from, direction, loop, speed) | complete | `anim-from-ms`, `anim-from-current`, `anim-reverse`, `anim-play-loop-override`, `anim-speed`; `from` in ms is saved as a number, and a string saved by older versions is shown and saved back as one (`triggers-panel.test.tsx`, regression) | — |
| `stopAnimation` (fill) | complete | `anim-stop-commit`, `anim-stop-release` | — |
| `pauseAnimation`, `resumeAnimation` | complete | `anim-pause-resume` | — |
| `playClip` | complete | `3d-playclip-*`, `await-clip`; model targets inside viewports and a clip list (row 24) | — |
| `stopClip` | complete | `3d-stopclip-fade`; same target and clip pickers (row 24) | — |
| `setTheme` | complete | `theme-switch`, `theme-unknown`; `theme` takes a binding (`triggers-panel.test.tsx`) | — |
| `setLocale` | complete | `locale-switch`, `locale-unknown` | — |
| `startTimer` | complete | `timer-once`, `timer-repeat`, `timer-restart` | — |
| `stopTimer` | complete | `timer-stop` | — |
| `wait` | complete | `wait-resume`, `wait-in-if`, `wait-cancel-on-destroy`; `ms` takes a number token (`triggers-panel.test.tsx`) | — |
| `if` (then/else) | complete | `action-if`, `wait-in-if` | — |
| `emit` (args) | complete | `emit-args`, `emit-undeclared`; args form from the event's declared args (`triggers-panel.test.tsx` "03.3 emit args") | — |
| `log` (level) | complete | `action-log` | — |

## 07 Editor UX

### § 7.9 Lint rules (P0 rows)

Each rule is in `packages/model/src/lint.ts` (`LINT_CODES`), runs in validation layer 5
(`validate.ts`), and is shown in `panels/ProblemsPanel.tsx`, grouped by document. Info rows are
behind "Show N info". A click reveals the problem's node, asset, string key, token, data field,
settings tab or file (`state/reveal-request.ts`, `panels/problems-reveal.test.tsx`).

| Rule | Code | Status | Test | Quick fix | Gap |
|---|---|---|---|---|---|
| Texture dimension > `maxTextureSize` | `lint.textureTooLarge` | complete | `lint.test.ts` "07.9 lint: textures" | "Limit to N px" (images; `quick-fixes.ts`, tested in `model/src/scene3d.test.ts`) | — |
| Texture memory > `textureMemoryMB` | `lint.textureMemory` | complete | `lint.test.ts` | — | — |
| Triangles > `maxTriangles` | `lint.triangles` | complete | `lint.test.ts` (budget paths through navigator nodes and instances) | — | — |
| Visible `viewport3d` > `maxViewports3d` | `lint.viewports3d` | complete | `lint.test.ts` | — | — |
| Text < 10 px on `embedded` profiles | `lint.textTooSmall` | complete | `lint.test.ts` (incl. "web class → none") | — | — |
| Missing translation in a non-default locale | `lint.missingTranslation` | complete | `lint.test.ts`, `resource-commands.test.ts` | "Create missing translation key" (`quick-fixes.test.ts`) | — |
| Unused asset / component / data source | `lint.unusedAsset`, `lint.unusedComponent`, `lint.unusedDataSource` | complete | `lint.test.ts` | — | — |

The P1 rule `lint.shadowExtraLight` has an assertion too (`lint.test.ts` "castShadow on a point
light, and on a second directional light").

### § 7.13 Standard components (P0)

Files are in `packages/std-library/components/std/`. All are covered by `components.test.ts`,
`runtime.test.ts` (each one in every theme) and the save round trip, and all are used by the demo
(`runtime-core/src/demo.test.ts`). All 14 are **complete**.

| Component | File | Behavior tests beyond the shared ones |
|---|---|---|
| Button | `button.component.json` | `runtime-core/src/play.test.ts` (click, emit) |
| IconButton | `icon-button.component.json` | — |
| Toggle | `toggle.component.json` | `play.test.ts` |
| Checkbox | `checkbox.component.json` | — |
| RadioGroup | `radio-group.component.json` | — |
| SegmentedControl | `segmented-control.component.json` | — |
| Slider | `slider.component.json` | `play.test.ts` (drag value) |
| ProgressBar | `progress-bar.component.json` | — |
| RadialGauge | `radial-gauge.component.json` | — |
| ListRow | `list-row.component.json` | — |
| TabBar | `tab-bar.component.json` | `std-library/src/tab-bar.test.ts` |
| ScrollView | `scroll-view.component.json` | — |
| Dialog | `dialog.component.json` | `runtime-core/src/demo.test.ts` (Settings reset dialog) |
| Toast | `toast.component.json` | `demo.test.ts` (speeding toast, `pulse` animation) |

Eight components are tested only through the shared tests; dedicated behavior tests would make
regressions easier to place.

## 08 Preview and protocol

| Item | Spec | Status | Evidence | Gap |
|---|---|---|---|---|
| In-editor Play: sandboxed `<iframe>`, `MessageChannel`, asset bytes over the channel (`init.assets`, `assetChanged.bytes`) | 08 § 8.1 | complete | `apps/player/src/frame.ts` (`sandbox="allow-scripts"`, `MessageChannel`), `connect.ts`; `apps/editor/src/play/play-session.ts` (asset bytes with transfer, `assetChanged`, decoders, restart rules), `play/PlayView.tsx` ("stopped responding" + Restart); `packages/protocol` endpoints; Play CSP in `apps/editor/vite.config.ts` and `src-tauri/src/play.rs`. **Tests:** `protocol/src/endpoints.test.ts` (handshake, `assetChanged` with bytes, 2 s watchdog, `init.decoders`), `apps/player/src/session.test.ts`, `play-session.test.ts`, `play-store.test.ts`; `tools/acceptance/editor-session.ts` (sandboxed iframe, no external requests, context loss) | Minor: the iframe handshake (`frame.ts`, `connect.ts`) is covered only by the acceptance script, which CI does not run |

## Documented exception: KTX2

**KTX2 environment maps (01 § 1.6 "Environment map (HDR/KTX2)") are unavailable in the desktop
app**, by the user's decision of 2026-12-11 (10 § 10.5 question 10, answer (a)). three.js's Basis
Universal transcoder builds functions at runtime, which the CSP blocks (09 § 9.7, "no eval").

`three-layer.ts` detects this (`basisCanRun`) and fails with a clear error ("… use a Radiance .hdr
file"). Because the in-editor Play page has the same CSP in every build (`playCspHeader` in
`apps/editor/vite.config.ts` has `'wasm-unsafe-eval'` but no `'unsafe-eval'`), KTX2 environments
also fail in Play in the browser build. They decode only on pages without that CSP: the design
canvas of the browser build and web exports.

HDR (`.hdr`) and P1 OpenEXR environments work everywhere and are what the demo uses. Lifting the
exception needs a transcoder built with `-sDYNAMIC_EXECUTION=0` (answer (b)).

## Gaps reported by the tutorial

The demo tutorial (`Docs/tutorial/drive-demo.md`, section "Gaps") listed eight groups of steps
that couldn't be done in the editor, against 10 § 10.2 "built entirely in the editor, without
editing JSON by hand". All eight are done; each was checked in the code and the tests below:

| Tutorial gap | Rows | Now done by | Tests |
|---|---|---|---|
| 1. Data sources: create a source; field types other than number; `writable`; list values (the 30 tracks); `designValue` of value fields | 17, 18, 6; 02 `value`/`object` | `panels/DataPanel.tsx`, `DataFieldForms.tsx`, `DataListEditor.tsx`, `ParamsSection.tsx` (list data) | `data-authoring.test.tsx`, `data-list.test.ts`, `repeater-data.test.tsx` |
| 2. Locales and themes: add a locale or theme; default locale and theme; `settings.themeTransitionMs` | 7, 8 | `shell/ProjectSettingsDialog.tsx` | `project-settings.test.tsx` |
| 3. Screens: `designSize`; screen params (`index` on Now Playing); a folder for new screens | 1, 14; `navigate` | `panels/ScreenSection.tsx`, `ComponentSection.tsx` (Screen params), `shell/editor-controller.ts` (`folder/Name`) | `screen-section.test.tsx` |
| 4. Navigator: change `initialScreen` after creation | 14; 02 `navigator` | `panels/ScreenSection.tsx` NavigatorSection | `screen-section.test.tsx` |
| 5. Inspector: `hitTest` and `enabled` | 1, 16 | Inspector **Interaction** section | `inspector-p0.test.tsx` |
| 6. States: record instance param overrides; state groups in 3D scenes (camera presets, paint); transition easing and the from → to table | 12 | `panels/StatesPanel.tsx`, `shell/editor-controller.ts` (param recording) | `states-panel.test.tsx` |
| 7. Triggers: targets inside an instance or viewport; **Set state** with the target document's groups; a clip list for **Play clip**; forms for `transition`, `params` and `emit` args; token and translated argument values | 11, 24; `navigate`, `openOverlay`, `emit`, `playClip`, `stopClip` | `panels/trigger-fields.tsx`, `trigger-targets.ts`, `TriggersPanel.tsx` | `triggers-panel.test.tsx` |
| 8. `$t` with args has no args editor (the demo uses `t()` in a binding) | 8 | `ui/TranslationArgs.tsx`, `ui/value-kind.tsx` | `translation-args.test.tsx` |

## Found during re-verification

1. **`packages/runtime-core/src/conformance-coverage.test.ts` fails on the current working tree.**
   The test "03.5 every easing form of 03 § 3.5 "Easing" is played by a fixture tagged 03.5" reads
   the easing names from the code spans of the spec's *Easing* paragraph. The paragraph now also
   mentions `durationMs`, `delayMs` and `custom` (spring transitions, edited in
   `Docs/spec/03-behavior-model.md`), so the test reports them as easings without a fixture. No
   easing lost coverage: either the test's parser or the spec wording must change. The other three
   coverage tests and all 495 tests of `conformance.test.ts` (492 fixtures and 3 suite checks)
   pass.
2. **`panels/strings-csv.test.tsx` is flaky**: "exports every key and locale to the chosen folder"
   failed once in five runs (the run took 1.1 s while other work loaded the machine) and passed
   the other four.
3. **Alt-click transition preview** (07 § 7.5) is not implemented (row 12, minor).

## Remaining gaps

None blocks a P0 item. In order of usefulness:

1. Fix the failing 03.5 easing coverage check and the flaky string-table export test (above).
2. Alt-click preview of a state transition (07 § 7.5); drag to reorder state groups (↑/↓ work).
3. Pickers instead of JSON text or ids for param defaults of type `vec2`, `vec3`, `corners`,
   `insets`, `list`, `object`, `assetRef` and `docRef`; gradient defaults for `paint` params (row 4).
4. Tests: an editor test of the Play-mode `OverrideControl` (row 19); controller-level gesture
   tests for resize, rotate, zoom and pan (row 26); a `.ktx2` environment render and the
   `BASIS_BLOCKED` path (row 23); dedicated behavior tests for the eight standard components
   without one (§ 7.13); the Play iframe handshake in CI (08).
5. Renaming a theme (row 7; not required by 07 § 7.12).

Not a gap in this table, but needed for 10 § 10.3: build the golden demo in the editor from the
tutorial, end to end, and run the three-designer study (needs the user).

## History

### Fixed in the first pass (runtime, model, renderer)

Runtime, model and renderer gaps found while tracing after M6 wave 2, fixed with tests:

- **Text `maxLines` clamping a hugging text's height** had no test. Added fixture `text-max-lines-hug`.
- **openOverlay `backdrop`**: a custom color, a `$token` and `null` had no test. Added fixture `overlay-backdrop-color`. It also pins down that a modal overlay with `backdrop: null` draws nothing but still covers the screen and takes the dismiss tap (05 § 5.7.1).
- **setData and dataChanged inside object fields** (two levels), and the refusal to write an object field itself, had no test. Added fixture `setdata-object-field`.
- **`part.<node>.visible` switching when its timed transition starts** had no test. Covered by `3d-part-transform-state`.
- **Locales and themes**: the model had no commands to add or remove them. Added `addLocale`, `removeLocale`, `setDefaultLocale`, `addTheme`, `removeTheme` and `setDefaultTheme` in `packages/model/src/resource-commands.ts`, exported from `@hmicraft/model` and tested in `resource-commands.test.ts`.

### Closed by the P0 editor pass

The editor UI gaps the first pass scheduled, all verified in the code and tests on 2026-12-11:

1. **Data sources** (rows 17, 18, 6): **+ Data source**/**+ Source**, Project panel **+ Data** and the palette; the empty Data panel with add and **Import CSV…**; field kind and type, **Writable**, object fields, value editors for every type (lists as a table), signal step/s, seed and integer.
2. **Assets panel** (row 27): grid, filter, search, size readout, drag-and-drop import, asset inspector, re-link, hot reload, "Create 3D scene with this model"; Problems click-to-reveal for asset meta, strings, tokens, data, settings and files.
3. **Locales and themes** (rows 7, 8): Project settings › Themes and Locales; **Theme transition**.
4. **Components and screens** (rows 4, 14): the enum-param crash (regression test), enum values, event `args`, screen `params`, all 17 param types.
5. **States** (row 12): `setGroupDuration` keeps easing and delay (regression test); transition easing and delay; the from → to table; param recording while pinned; reorderable auto rules; the States panel for `scene3d` documents.
6. **Triggers** (rows 11, 15, 24): `playAnimation.from` as a number (regression test); overlay position and backdrop; the transition form; targets inside instances and viewports with the target's groups; the clip picker; `params` and `emit` args forms; dynamic argument values and `$t` args; the schema comparison test.
7. **Inspector** (rows 1, 14, 16): Interaction section, draggable `value`, `scrollX`/`scrollY`; image nine-slice; navigator node `initialScreen`; screen `designSize` and subfolders; per-corner radius and per-side padding; `project.settings.defaultPageTransition` (Project settings).
8. **Device profiles** (row 30): Project settings › Device profiles.
9. **Tests** (row 26 and others): canvas gestures, and the Problems, Project, States, Component and Params panels.
