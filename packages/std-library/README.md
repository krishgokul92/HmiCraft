# @hmicraft/std-library

The standard component library and the new-project templates
([07 § 7.2](../../Docs/spec/07-editor-ux.md#72-project-lifecycle),
[07 § 7.13](../../Docs/spec/07-editor-ux.md#713-components)), as ordinary HmiCraft documents.

- `components/std/*.component.json`: the 14 P0 and 3 P1 components. These JSON files are the
  source of truth. They are copied into every new project's `components/std/` and are then ordinary,
  editable components.
- `src/tokens.ts`: the standard token set, with `day` and `night` values.
- `src/templates.ts`: the templates of 07 § 7.2: five empty ones, twelve designed starters and six
  lesson projects (07 § 7.21).
- `src/starters/`: the content of the starters and lessons, written in code with small builders
  (`kit.ts`, `parts.ts`) and icons drawn for HmiCraft (`icons.ts`). Their pictures on the start page
  come from `samples/tools/template-pictures.mts --webp`, which also checks that each one loads
  without problems and draws in Play. While no value comes in, as in a car before the first CAN
  frame, they show `--`, scales at their start and lamps that are off, never a number that looks
  real ([05 § 5.2](../../Docs/spec/05-runtime-semantics.md#52-property-resolution)).

- `src/library.ts`: the 3D library. `LIBRARY_MODELS` names the files in `assets/models` (made by
  `pnpm models`, see `tools/models`), `LIBRARY_SCENES` the scenes: `build()` gives the scene3d
  document, `demo` the data source that moves it. Hosts copy the files a project needs.

Headless TypeScript, no DOM. Runtime dependency: `@hmicraft/schema` only.

## Usage

```ts
import { TEMPLATES, templateFiles, stdComponentFiles, stdTokens } from '@hmicraft/std-library';
import { serializeDocument } from '@hmicraft/model';

for (const f of templateFiles('center', 'Drive Demo', newId)) {
  write(f.path, serializeDocument(f.kind, f.data)); // f.kind: project | screen | component | tokens | strings
}
stdComponentFiles(); // [{ path: 'components/std/button.component.json', kind: 'component', data }, …]
stdTokens(); // { 'color.surface': { type: 'color', values: { day, night }, description }, … }
```

| Export                                 | What                                                                                                                                                                                                                                                                                                          |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TEMPLATES`                            | `{ id, label, device, defaultTheme, kind, group?, title?, about? }[]`: `kind` is `empty`, `starter` or `lesson`                                                                                                                                                                                               |
| `templateFiles(id, name, newId)`       | `{ path, kind, data }[]`. Empty: `project.hmc.json`, `screens/home.screen.json`, `themes/tokens.json`, `locales/en-US.strings.json`, then the 17 components. Starters and lessons: the project, their screens, tokens, strings per locale, the components, their own components and data. Throws on a bad id. |
| `stdComponentFiles()`                  | The components as project files                                                                                                                                                                                                                                                                               |
| `STD_COMPONENTS`                       | `{ id, name, file }[]` in 07 § 7.13 order                                                                                                                                                                                                                                                                     |
| `stdTokens()`, `stdTokensDocument()`   | The token map, or a whole `hmicraft.tokens` document                                                                                                                                                                                                                                                          |
| `PROJECT_GITIGNORE`, `getTemplate(id)` | `.hmicraft/\n`; template lookup                                                                                                                                                                                                                                                                               |

Every call returns fresh objects, so callers may mutate or freeze them. `newId(prefix)` supplies
the ids of the project (`prj`), the start screen (`scr`) and its root node (`n`); components keep
their `cmp_std…` ids in every project.

## Templates

| Id           | Label                       | Device                                    | Default theme |
| ------------ | --------------------------- | ----------------------------------------- | ------------- |
| `blank`      | Blank (1280×720 desktop)    | `dev_desktop` 1280×720, dpr 1, `desktop`  | day           |
| `cluster`    | Instrument cluster 1920×720 | `dev_cluster` 1920×720, dpr 1, `embedded` | night         |
| `center`     | Center display 1920×1080    | `dev_center` 1920×1080, dpr 1, `embedded` | night         |
| `phone`      | Phone 412×915               | `dev_phone` 412×915, dpr 2.625, `android` | day           |
| `industrial` | Industrial panel 1024×600   | `dev_panel` 1024×600, dpr 1, `embedded`   | day           |

Each device profile carries `limits` for the budget lint rules. The start screen `Home` has the
device's `designSize` and a root filled with `color.surface`. Strings: `app.title` = project
name. The Inter font asset is not bundled yet (`font.default` = `"Inter"`).

## Components

All components are built only from `group`, `rect`, `ellipse`, `arc`, `text` and `image`, plus
behaviors, state groups and tokens. Params are read inside as `{"$bind": "param.<name>"}`; text
params have type `text`, so `$t` works. A `*` marks an automatic state group (driven by `auto`
rules).

| Component                                  | Size    | Params (default)                                                                                                                                                                                      | Events                         | State groups                                                                                                                   |
| ------------------------------------------ | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| Button `cmp_stdButton`                     | 240×72  | `label` text ("Button"), `icon` assetRef (null), `variant` enum primary · secondary · ghost · danger (primary), `disabled` (false)                                                                    | `activated`                    | `variant`\* primary/secondary/ghost/danger; `interaction`\* idle/pressed/disabled                                              |
| IconButton `cmp_stdIconButton`             | 72×72   | `icon` assetRef (null; a ring shows while empty), `variant` enum primary · secondary · ghost (secondary), `selected` (false), `disabled` (false)                                                      | `activated`                    | `variant`\*; `selection`\* unselected/selected; `interaction`\*                                                                |
| Toggle `cmp_stdToggle`                     | 112×64  | `on` (false), `disabled` (false)                                                                                                                                                                      | `changed {on: boolean}`        | `local` inherit/off/on; `value`\* off/on; `interaction`\*                                                                      |
| Checkbox `cmp_stdCheckbox`                 | 320×64  | `label` text ("Checkbox"), `checked` (false), `disabled` (false)                                                                                                                                      | `changed {checked: boolean}`   | `local` inherit/unchecked/checked; `value`\* unchecked/checked; `interaction`\*                                                |
| RadioGroup `cmp_stdRadioGroup`             | 400×hug | `option1`–`option4` text ("Option A", "Option B", "Option C", ""; empty hides a row), `selectedIndex` integer (0), `disabled` (false)                                                                 | `changed {index: integer}`     | `local` inherit/option1–4; `selection`\* none/option1–4; `interaction`\* idle/pressed1–4/disabled                              |
| SegmentedControl `cmp_stdSegmentedControl` | 480×72  | `segment1`–`segment4` text ("First", "Second", "Third", ""), `selectedIndex` integer (0), `disabled` (false)                                                                                          | `changed {index: integer}`     | `local` inherit/segment1–4; `selection`\* none/segment1–4; `interaction`\* idle/pressed1–4/disabled                            |
| Slider `cmp_stdSlider`                     | 480×64  | `value` (50), `min` (0), `max` (100), `step` (1; 0 = continuous), `disabled` (false)                                                                                                                  | `valueChanged {value: number}` | `interaction`\* idle/dragging/disabled                                                                                         |
| ProgressBar `cmp_stdProgressBar`           | 480×12  | `value` (40), `min` (0), `max` (100), `tone` enum accent · success · warning · danger (accent)                                                                                                        | —                              | `tone`\*                                                                                                                       |
| RadialGauge `cmp_stdRadialGauge`           | 360×360 | `value` (80), `min` (0), `max` (240), `warnAt` (200), `label` text ("Speed"), `unit` text ("km/h"), `decimals` integer (0)                                                                            | —                              | `level`\* normal/warning                                                                                                       |
| ListRow `cmp_stdListRow`                   | 720×96  | `title` text ("Title"), `subtitle` text (""), `value` text (""), `icon` assetRef (null), `showChevron` (true), `selected` (false), `divider` (true), `disabled` (false)                               | `activated`                    | `selection`\* unselected/selected; `interaction`\*                                                                             |
| TabBar `cmp_stdTabBar`                     | 960×96  | `tab1`–`tab4` text ("Home", "Media", "Phone", "Settings"; empty hides a tab), `icon1`–`icon4` assetRef (null), `orientation` enum horizontal · vertical (horizontal), `selectedIndex` integer (0)     | `changed {index: integer}`     | `orientation`\* horizontal/vertical; `local` inherit/tab1–4; `selection`\* none/tab1–4; `interaction`\* idle/pressed1–4        |
| ScrollView `cmp_stdScrollView`             | 640×400 | `text` text (a paragraph), `showIndicator` (true)                                                                                                                                                     | `reachedEnd`                   | `indicator`\* shown/hidden                                                                                                     |
| Dialog `cmp_stdDialog`                     | 720×hug | `title` text ("Title"), `message` text ("Message"), `confirmLabel` text ("OK"), `cancelLabel` text ("Cancel"; empty hides it), `tone` enum default · danger (default)                                 | `confirmed`, `cancelled`       | `tone`\*; `interaction`\* idle/cancelPressed/confirmPressed                                                                    |
| Toast `cmp_stdToast`                       | 640×88  | `message` text ("Saved"), `actionLabel` text (""; empty hides the action), `tone` enum info · success · warning · danger (info)                                                                       | `actionActivated`              | `tone`\*; `interaction`\* idle/pressed                                                                                         |
| Stepper `cmp_stdStepper` (P1)              | 320×72  | `value` (0), `min` (0), `max` (10), `step` (1), `decimals` integer (0), `unit` text (""), `disabled` (false)                                                                                          | `valueChanged {value: number}` | `limit`\* inside/atMin/atMax; `interaction`\* idle/pressedMinus/pressedPlus/disabled                                           |
| Dropdown `cmp_stdDropdown` (P1)            | 400×72  | `option1`–`option4` text ("Option A", "Option B", "Option C", ""; empty hides one), `selectedIndex` integer (0; -1 = placeholder), `placeholder` text ("Choose…"), `disabled` (false), `menu` (false) | `changed {index: integer}`     | `local` inherit/option1–4; `selection`\* none/option1–4; `role`\* field/menu; `interaction`\* idle/pressed/pressed1–4/disabled |
| Tooltip `cmp_stdTooltip` (P1)              | 64×64   | `text` text ("More about this setting."), `placement` enum top · bottom (top), `autoHideMs` (3000; 0 = until the next tap)                                                                            | —                              | `local` closed/open; `bubble` hidden/shown                                                                                     |

Params without a type are booleans; `value`/`min`/`max`/`step`/`warnAt` are numbers.

### Conventions

- **Layout.** Stacks for RadioGroup, SegmentedControl, Checkbox, ListRow, TabBar, Dialog, Toast
  and the Button content; absolute layout elsewhere. Sizes target a 1920×1080 automotive display;
  every touch target is at least 64 px tall. Resize instances freely: children follow stacks and
  constraints.
- **Visual states.** `variant`, `tone`, `selection` and `level` are automatic groups that follow
  params. `interaction` follows the runtime props `pressed` / `dragging` (02 § 2.7) and the
  `disabled` param (disabled = `opacity.disabled` on the root, and the root's `enabled` is bound
  to `!param.disabled`). Pressing scales slightly and shows `color.pressOverlay`; transitions
  are 60 ms in and 160–220 ms out.
- **Inputs keep the user's choice.** Toggle, Checkbox, RadioGroup, SegmentedControl and TabBar
  follow their param until the user taps them. A tap sets the manual group `local` (states
  `inherit` + one per value), and the automatic visual group prefers `local` over the param.
  The Slider does the same by writing its rail's `value` at `dragEnd`. So a bare instance works
  in Play mode, and a parent that stores the value (`changed → setData`) stays in sync. To hand
  control back to the param, run `setState` `local` → `inherit` on the instance (or
  `resetProperty` `value` on `<instance>/n_rail` for the Slider).
- **Overlays.** Dialog and Toast are meant for `openOverlay`. Their buttons emit their event and
  then `closeOverlay` `"self"` with result `confirm`, `cancel` or `action`, which the opener
  reads in `overlayClosed`. Use `"backdrop": {"$token": "color.scrim"}` for dialogs and
  `"modal": false, "position": "bottom", "autoCloseMs": 3000` for toasts.
- **Stepper** (P1). − and + add or remove `step`, clamped to `min`–`max` and rounded to 6
  decimals; the button at a limit is disabled (`limit` group). The value shows with
  `formatNumber(value, decimals, false)` (locale separators) and the `unit`. Like the Slider, it
  keeps the user's taps in a runtime prop: the frame rect `n_frame` is a value-mode draggable
  that ignores pointers (`hitTest: never`), whose `value` (0–1 between `min` and `max`) is bound
  to `param.value` and written by the buttons. `resetProperty` `value` on `<instance>/n_frame`
  hands control back to the param.
- **Dropdown** (P1). Tapping the field opens the component itself as a modal overlay (id
  `stdDropdown`, `params.menu: true`, backdrop `color.scrim`, centered): the `role` group shows
  the option list instead of the field, sized to its rows. A row closes the overlay with its
  index as the result; the field's `overlayClosed` trigger then sets `local` and emits
  `changed`. Overlays are drawn above everything, so the list is never covered by later
  siblings; it opens centered, since expressions cannot read a node's position on screen. The
  field's text and placeholder read `local` and `selectedIndex` directly (see _Known runtime
  issue_). To edit the list, pin `role` = `menu` in the States panel.
- **Tooltip** (P1). An info icon whose bubble shows while it is pressed or hovered, and after a
  tap until `autoHideMs` passes (timer `hide`) or the next tap. The bubble is drawn inside the
  component (64×64) but outside its box, above or below the icon, so place the Tooltip after
  the content it may cover. `bubble` is a manual group set by the icon's triggers, so pinning it
  in the States panel shows the bubble for editing.
- **TabBar orientation.** `horizontal` is a row with a divider on its top edge and an
  underline marker. `vertical` (the automatic `orientation` group) stacks 112 px tabs in a
  column from the top, moves the divider to the right edge and turns the marker into a bar at
  each tab's left edge. The root's design size stays 960×96, so give a vertical instance a size,
  e.g. 224 × 1080 (the golden demo's shell).
- **ScrollView** scrolls a text param. To scroll other content, duplicate it and replace the
  nodes in its `content` group.

### Known runtime issue (found while building the P1 components)

In runtime-core, a `setState` on a manual group from a **document-level** trigger
(`overlayClosed`, `timer`) does not re-evaluate the automatic groups of the same document that
read `state.<group>`: `refreshStates` re-resolves the document's nodes but skips its own
`computeStates`. Node triggers hide this, because the press that ran them also changes node
props the automatic groups read. The P1 components avoid depending on it (the Dropdown field's
bindings read `local` directly; the Tooltip's `bubble` group is manual).

## Tokens

| Group         | Tokens                                                                                                                                                                                                      |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `color.*`     | `surface`, `surfaceRaised`, `onSurface`, `onSurfaceMuted`, `accent`, `onAccent`, `accentSubtle`, `track`, `outline`, `divider`, `knob`, `pressOverlay`, `danger`, `onDanger`, `warning`, `success`, `scrim` |
| `radius.*`    | `s` 8, `m` 14, `l` 20, `xl` 28, `full` 999                                                                                                                                                                  |
| `space.*`     | `xs` 4, `s` 8, `m` 16, `l` 24, `xl` 32, `xxl` 48                                                                                                                                                            |
| `font.size.*` | `xs` 18, `s` 22, `m` 26, `l` 32, `xl` 44, `display` 72                                                                                                                                                      |
| other         | `font.default` = `"Inter"`, `opacity.disabled` = 0.38                                                                                                                                                       |

Every color has a `day` and a `night` value. Components use tokens for every color, radius and
font size, so switching the theme restyles them.

## Editing the components

The component files must stay in serializer format (04 § 4.4): a test compares each file with
`serializeDocument('component', JSON.parse(file))`. After a hand edit, re-serialize the file with
`@hmicraft/model`. Prettier must skip them (`packages/std-library/components` in
`.prettierignore`).

## Tests

```sh
corepack pnpm --filter @hmicraft/std-library run typecheck
corepack pnpm exec vitest run --project @hmicraft/std-library
```

- Each template, serialized and loaded with `loadProject`, has no problems from `validate()`.
- Each component file is canonical, uses only primitives and standard tokens, takes colors,
  radii and font sizes from tokens, reads exactly the params it declares, and has touch targets
  of at least 64 px. Templates validate without problems, including the P1 contrast and
  touch-target lint (`phone` is an `android` profile).
- The TabBar works in both orientations (`tab-bar.test.ts`): the vertical layout, the divider
  and marker, and taps raising `changed`.
- The P1 components run in Play mode (`p1-components.test.ts`): Stepper steps and stops at its
  limits, Dropdown opens its list as an overlay and reports the choice, Tooltip shows and hides.
- Each component is shown at the root (`rootDocId`) in runtime-core design mode on
  `NullRenderBackend`, in both themes, without error traces. The only accepted warning is
  `layout.unsupported` (stack layout is still an M2 seam in runtime-core).
