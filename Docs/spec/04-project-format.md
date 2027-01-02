# 4. Project format

Design goals for the format:

1. **Readable.** Plain JSON that a person can open and understand.
2. **Diff- and merge-friendly.** Small, stable, local diffs.
3. **Engine-neutral.** No renderer-specific data, so a v2 native runtime can read it.
4. **Validated.** A JSON Schema for every document kind, plus semantic checks.

## 4.1 Folder layout

```
DriveDemo/
├─ project.hmc.json
├─ screens/
│  ├─ home.screen.json
│  └─ media/
│     ├─ library.screen.json
│     └─ now-playing.screen.json
├─ components/
│  ├─ button.component.json
│  └─ track-row.component.json
├─ scenes/
│  └─ car.scene3d.json
├─ themes/
│  └─ tokens.json
├─ locales/
│  ├─ en-US.strings.json
│  └─ de-DE.strings.json
├─ data/
│  ├─ vehicle.data.json
│  └─ media.data.json
├─ assets/
│  ├─ fonts/Inter-Variable.ttf
│  ├─ fonts/Inter-Variable.ttf.meta.json
│  ├─ images/…  models/…  env/…  data/…
├─ design/               ← notes for people and for Claude (11 § 11.8, § 11.9); never exported
│  ├─ brief.md
│  ├─ references/…       (pictures the design follows)
│  ├─ cabin/….glb        (a cabin model of one's own, 07 § 7.15)
│  └─ client/….png       (the logo of a client demo, 07 § 7.25)
├─ .hmicraft/            ← editor-local; git-ignored
│  ├─ workspace.json     (open tabs, panel layout, zoom, last selection)
│  ├─ autosave/          (unsaved changes, for crash recovery)
│  ├─ backup/            (originals before a format migration, versions given up in a question)
│  ├─ chats/             (conversations of the Claude panel, 11 § 11.11)
│  └─ cache/             (thumbnails, decoded fonts, glTF stats)
└─ .gitignore            (created by the editor; contains `.hmicraft/`)
```

- The editor finds documents by scanning these folders for the patterns in [02 § 2.1](02-data-model.md#21-document-kinds). Subfolders are allowed and only serve to organize. Other files are ignored.
- File names come from document names in kebab-case when documents are created. A name that Windows keeps for a device gets a number: the screen `AUX` is in `aux-1.screen.json`. Renaming a document in the editor renames its file. **Ids never change.**
- If two documents have the same id, the second one loaded is ignored and an error is reported.
- A file that the editor could not read (broken JSON, an id that is taken) keeps its name: no document gets it, and no save replaces the file, until it is repaired or removed. Names that differ only in upper and lower case count as one, as they do on Windows.
- Derived data (layout results, thumbnails, glTF stats caches) and per-user editor state are never written into documents. The only shared editor metadata is the optional `editor` field, which the player ignores:
  - per node: `{ "locked": bool, "hidden": bool, "color": "<label color>" }`,
  - per host document: `{ "guides": { "x": [120, 960], "y": [80] } }` (ruler guides in design px).

## 4.2 Ids

Format: `<prefix>_<1–32 characters of [A-Za-z0-9]>`. The editor generates 10 random base62 characters. Hand-written readable ids such as `scr_home` or `n_root` are equally valid.

| Prefix | Used for | Uniqueness |
|---|---|---|
| `prj` | Project | — |
| `scr`, `cmp`, `s3d`, `ds`, `ast` | Screen, component, 3D scene, data source, asset | Project-wide |
| `dev` | Device profile | Project-wide |
| `n` | Node | Within its document |
| `sg` | State group | Within its document |

When the editor duplicates or pastes nodes, the copies get new ids and free names, and what refers to one of the copied nodes among them refers to its copy: `target` and `host`, `guide`, and `nodes.<name>` in expressions. References to other nodes stay.

## 4.3 Document examples

### 4.3.1 `project.hmc.json`

```json
{
  "format": "hmicraft.project",
  "formatVersion": 1,
  "id": "prj_D7kq2Vx9Lm",
  "name": "Drive Demo",
  "startScreen": "scr_home",
  "locales": ["en-US", "de-DE"],
  "defaultLocale": "en-US",
  "themes": ["day", "night"],
  "defaultTheme": "night",
  "deviceProfiles": [
    {
      "id": "dev_center", "name": "Center display", "width": 1920, "height": 1080, "dpr": 1, "class": "embedded",
      "limits": { "maxTextureSize": 4096, "textureMemoryMB": 256, "maxTriangles": 300000, "maxViewports3d": 2 }
    },
    {
      "id": "dev_phone", "name": "Android phone", "width": 412, "height": 915, "dpr": 2.625, "class": "android",
      "limits": { "maxTextureSize": 4096, "textureMemoryMB": 192, "maxTriangles": 200000, "maxViewports3d": 1 }
    }
  ],
  "activeDeviceProfile": "dev_center",
  "settings": {
    "themeTransitionMs": 300,
    "defaultPageTransition": { "kind": "fade", "durationMs": 250, "easing": "easeInOutCubic" },
    "fontFallback": {},
    "randomSeed": 1,
    "vehicleView": {
      "vehicle": "sedan",
      "cluster": { "screen": "scr_cluster", "width": 292.03, "height": 109.51 },
      "center": { "screen": "scr_home", "width": 294.5, "height": 165.7 }
    },
    "clientDemo": {
      "startScreen": "scr_home",
      "groups": [
        {
          "name": "Driving",
          "controls": [
            { "kind": "start", "name": "Welcome animation" },
            {
              "kind": "choice", "name": "Day and night", "path": "theme",
              "options": [{ "name": "Day", "value": "day" }, { "name": "Night", "value": "night" }]
            },
            { "kind": "number", "name": "Speed", "path": "data.vehicle.speed", "min": 0, "max": 240, "unit": "km/h" },
            { "kind": "switch", "name": "Headlights", "path": "data.vehicle.headlights", "off": true },
            { "kind": "key", "name": "Next page", "key": "ArrowRight" },
            {
              "kind": "case", "id": "driveOff", "name": "Drive off", "fresh": true,
              "steps": [
                { "do": "set", "path": "data.vehicle.gear", "value": "P" },
                { "do": "wait", "ms": 3000 },
                { "do": "set", "path": "data.vehicle.gear", "value": "D" },
                { "do": "set", "path": "data.vehicle.speed", "value": 100, "overMs": 6000 }
              ]
            }
          ]
        }
      ]
    }
  },
  "savedBy": "HmiCraft 1.0.0"
}
```

`savedBy` is informative only and never used for compatibility decisions.

`settings.clientDemo` is optional: the buttons of the client demo ([07 § 7.25](07-editor-ux.md#725-client-demo)), in groups. A control is a `switch` (a yes/no field), a `choice` (`path` is a data field, `theme`, `locale` or `screen`), a `number` (`min`, `max`, `step`, by default 1, and `unit`), a `key` of the prototype, `start` (the start screen again from its beginning) or a `case`: a use case with a unique `id` and `steps`. A step is `set` (`path` as for a choice, `value`, or `null` for a simulated field that runs by itself again; `overMs` for a number that gets there evenly, and `along` if the next step does not wait for it), `wait` (`ms`), `press` (`key`) or `show` (as `start`); `fresh` starts the prototype over first. `off: true` keeps a control in the list without showing it. `title`, `startScreen`, `deviceProfile`, `theme` and `locale` say how the demo starts; absent ones follow the project, and without `groups` the buttons are those that the project suggests for the start screen. `client` is the name of the client and `logo` their logo, a picture in `design/client/` (no asset, as the cabin model). `checklist: false` leaves out the marks beside the use cases. Renaming a data field renames it here too. Only the editor and the exported demo use it: players, kits and web exports do not get it.

`settings.vehicleView` is optional: the vehicle and the displays of the in-vehicle view of Play ([07 § 7.15](07-editor-ux.md#715-play-mode)). `vehicle` is `sedan`, `suv`, `coupe`, `motorcycle`, `scooter`, `three-wheeler`, or `own` for the GLB named by `model` (any other name is shown as the sedan), `steering: "right"` puts the driver of a car on the right; sizes are the visible area in millimeters, also when the vehicle shows the display smaller. Vehicles with a handlebar show the cluster only; `center` and `steering` stay in the project for when it is shown in a car again. `screen: null` is a display that is off, `center: null` a vehicle without a center screen; without the setting the editor proposes the displays. It is the editor's own: bundles (§ 4.8) and packages leave it out.

Three parts of it are for vehicles of one's own:

- `project` beside a display's `screen`: the folder of another HmiCraft project that the screen belongs to, from this project's folder (`"../Center display"`; on another drive the full path). A project that is not there stays in the setting, and its display is off.
- `numbers`: where things are for an average driver, for a car, a vehicle with a handlebar and a model of one's own, each on its own (`car`, `handlebar`, `own`): `cluster` with `ahead`, `below` (mm from the eyes to its middle) and `tilt` (degrees); in a car also `wheel` with `diameter`, `center` with `side` (toward the middle of the car) and `turn` (toward the driver), and `seatBack`, the angle of the seat back they were typed in with. Without them the numbers measured for the vehicle hold.
- `model`: a cabin model of one's own in `design/cabin/`. It is no asset, so nothing of it goes into a vehicle.

```json
"vehicleView": {
  "vehicle": "suv",
  "cluster": { "screen": "scr_cluster", "width": 292.03, "height": 109.51 },
  "center": { "project": "../Center display", "screen": "scr_home", "width": 294.5, "height": 165.7 },
  "numbers": {
    "car": {
      "cluster": { "ahead": 700, "below": 265, "tilt": 20 },
      "wheel": { "ahead": 372, "below": 260, "tilt": 26, "diameter": 370 },
      "center": { "ahead": 560, "below": 170, "side": 390, "tilt": 10, "turn": 8 }
    }
  }
}
```

### 4.3.2 Screen

```json
{
  "format": "hmicraft.screen",
  "formatVersion": 1,
  "id": "scr_home",
  "name": "Home",
  "designSize": [1920, 1080],
  "root": {
    "id": "n_root",
    "type": "group",
    "name": "root",
    "props": { "fill": {"$token": "color.surface"} },
    "children": [
      {
        "id": "n_gauge",
        "type": "group",
        "name": "gauge",
        "props": { "x": 760, "y": 240, "width": 400, "height": 400, "constraintH": "center", "constraintV": "center" },
        "children": [
          { "id": "n_track", "type": "arc", "name": "track",
            "props": { "width": "fill", "height": "fill", "thickness": 18, "color": {"$token": "color.track"}, "cap": "round" } },
          { "id": "n_valueArc", "type": "arc", "name": "valueArc",
            "props": { "width": "fill", "height": "fill", "thickness": 18, "cap": "round", "color": {"$token": "color.accent"},
                       "endAngle": {"$bind": "mapRange(data.vehicle.speed, 0, 240, -135, 135, true)", "fallback": -135} } },
          { "id": "n_speedText", "type": "text", "name": "speedText",
            "props": { "x": 100, "y": 140, "width": 200, "text": {"$bind": "fixed(data.vehicle.speed, 0)"},
                       "fontSize": 96, "fontWeight": 300, "alignH": "center", "color": {"$token": "color.onSurface"} } },
          { "id": "n_unit", "type": "text", "name": "unit",
            "props": { "x": 100, "y": 260, "width": 200, "text": {"$t": "units.speed"}, "fontSize": 24,
                       "alignH": "center", "color": {"$token": "color.onSurfaceMuted"} } }
        ]
      },
      {
        "id": "n_themeBtn",
        "type": "instance",
        "name": "themeButton",
        "component": "cmp_button",
        "params": { "label": {"$t": "home.toggleTheme"}, "variant": "secondary" },
        "props": { "x": 40, "y": 40 },
        "triggers": [
          { "on": "activated", "do": [ { "action": "setTheme", "theme": {"$bind": "theme == 'day' ? 'night' : 'day'"} } ] }
        ]
      }
    ]
  },
  "stateGroups": [
    {
      "id": "sg_speedMode", "name": "speedMode", "initial": "normal",
      "states": [
        { "name": "normal", "overrides": [] },
        { "name": "warning", "overrides": [ { "target": "n_valueArc", "prop": "color", "value": {"$token": "color.danger"} } ] }
      ],
      "transition": { "durationMs": 250, "easing": "easeOutCubic" },
      "auto": [ { "when": "data.vehicle.speed > 120", "state": "warning" } ]
    }
  ],
  "animations": [
    {
      "name": "intro", "durationMs": 900, "autoplay": true,
      "tracks": [ { "target": "n_gauge", "prop": "opacity", "keys": [ { "t": 0, "v": 0, "easing": "easeOutCubic" }, { "t": 900, "v": 1 } ] } ]
    }
  ],
  "triggers": [
    { "on": "keyDown", "key": "m", "do": [ { "action": "navigate", "to": "scr_library", "transition": { "kind": "slideLeft" } } ] }
  ]
}
```

The screen root's size always equals the navigator's size: the device size, or the navigator node's size. Authored `x`/`y`/`width`/`height` on a screen root are ignored. `designSize` is the size the screen was laid out at. When the actual size differs (another device profile, or a navigator node), children adapt through their constraints ([05 § 5.4.1](05-runtime-semantics.md#541-absolute-layout)). Screens may declare `params` like components ([03 § 3.6](03-behavior-model.md#36-navigation)).

### 4.3.3 Asset meta

```json
{
  "format": "hmicraft.asset",
  "formatVersion": 1,
  "id": "ast_carGlb001",
  "kind": "model",
  "scale": 1,
  "stats": { "triangles": 182340, "materials": ["Paint", "Glass", "Tire", "Chrome"], "nodes": ["Body", "DoorFL", "DoorFR"], "clips": ["DoorsOpen"], "textureMB": 38.5 }
}
```

`stats` is recomputed on every import and whenever the asset file changes. It is stored so other team members see the numbers without re-importing; it is never hand-edited.

Component, scene, tokens, strings and data documents are shown in [02-data-model.md](02-data-model.md).

## 4.4 Serialization rules

The editor writes files **deterministically**. Saving an unchanged document produces byte-identical output.

1. UTF-8 without BOM, LF line endings, 2-space indent, trailing newline.
2. **Key order.**
   - Top level: `format`, `formatVersion`, `id`, `name`, then the remaining keys in schema order.
   - Nodes: `id`, `type`, `name`, then the type's fields (`component`, `params`, `scene`, `template`, `itemParams`, `itemKey`), then `props`, `behaviors`, `triggers`, `children`, `editor`.
   - Inside `props`: the canonical order from `props.json`, i.e. the common props in [02 § 2.6.1](02-data-model.md#261-common-2d-props) order, then the type's own props in their table order. Keyed override props (`material.*`, `part.*`) come next, sorted alphabetically, and unknown props come last, sorted alphabetically.
   - The JSON examples in this spec are illustrative and not necessarily in canonical order. Conformance fixtures are always written by the serializer.
3. **Omit defaults.** Props equal to their type default are omitted, as are empty `props`, `behaviors`, `triggers`, `children` and `params`.
4. **Numbers.**
   - Pixels are rounded to 2 decimals: `x`, `y`, `width`, `height`, `min*`/`max*`, padding and gap of 2D nodes, `designSize`, guides and overlay positions.
   - Every other number keeps its value (a CAN factor of 0.0000001, a latitude, a 3D position in meters), written with at most 15 significant digits: enough for any decimal number a user types, without the noise of adding up (0.1 + 0.2 is 0.3).
   - Integers have no decimal point. No exponent notation between 1e-4 and 1e12.
5. **Inline short values.** An object or array goes on one line if it contains no nested object or array (numeric arrays of up to 4 items excepted) and its one-line form is at most 100 characters. Everything else is expanded. This keeps keyframes, stops, vectors and overrides one-per-line.
6. **Unknown keys** (e.g. written by a newer minor version) are preserved on round-trip. They are written after the known keys, sorted alphabetically.
7. **Atomic writes.** Write a temp file in the same folder, then rename it over the target.

## 4.5 Versioning and migration

- Each document kind has an integer `formatVersion`. Scenes (`hmicraft.scene3d`) are at `2`, every other kind at `1`.
- **Additive changes** (new optional fields with defaults) do not bump the version. Thanks to rule 6 of §4.4, older editors keep such fields intact.
- **Breaking changes** bump the version and ship a pure migration function per step (`migrate(kind, n → n+1)`). Migrations run in memory on load.
  - Before the first save of a migrated project, the editor copies the original files to `.hmicraft/backup/<ISO timestamp>/` and tells the user. The timestamp is UTC with `-` in place of `:` (e.g. `2026-12-11T06-52-00.000Z`), because Windows folder names can't contain `:`. Versions that a question gave up ([07 § 7.2](07-editor-ux.md#72-project-lifecycle)) are kept there in the same way.
- **Scenes 1 → 2.** In format 1, directional lights and spotlights shone from 1 m above their node (along its +Y axis) towards the point 1 m in front of it, so 45° below where `rotation` pointed. From format 2 on they shine from the node along its −Z axis ([02 § 2.14.2](02-data-model.md#2142-3d-node-types-and-props)). The step turns and moves each such light once, so that the scene is lit as before: its `rotation` and `position`, and the state overrides and animation keys of them. A rotation given by a binding or a token cannot be converted and is kept.
- A document with a **newer** `formatVersion` than the editor supports makes the editor open the whole project **read-only**, with a banner naming the files and the minimum editor version needed.

## 4.6 Validation

Validation runs on load, on every edit (incrementally, for affected documents only) and before Play/preview/export. **Validation never blocks loading.** A broken part is skipped or shown as a placeholder, and the problem is listed.

| Layer | Examples | Severity |
|---|---|---|
| 1. Parse | Invalid JSON (with line and column) | Error. The document is not loaded; the editor offers to open it as text. |
| 2. Schema | Wrong type, missing required field, unknown enum value | Error |
| 3. References | Unknown doc/asset/token/node id; unknown param or state name; glTF material or part name not in the asset; missing translation key in the default locale | Error (missing translation in a non-default locale: warning) |
| 4. Semantics | Duplicate ids or names; component recursion; token alias cycle; expression parse or type error; `setState` targeting an automatic group; params with the wrong value type | Error or warning |
| 5. Budgets | Texture larger than `maxTextureSize` (image, model texture or environment map); total texture memory, triangles or 3D viewports over the device profile limits; text below 10 px on an `embedded` profile | Warning |

Problems carry `{ severity, code, message, docId, nodeId?, path? }`. `path` is a JSON Pointer into the document. Selecting a problem in the editor selects the node or field.

## 4.7 Schemas

- JSON Schema (draft 2020-12) files are the **source of truth**. They live in `packages/schema/schemas/<kind>.schema.json` with `$id` values of the form `urn:hmicraft:schema:<kind>:<n>`. `<n>` is the format version of the kind (`scene3d:2`, the others `:1`).
- TypeScript types are generated from the schemas at build time.
- Ajv validates at runtime.
- Each node type's prop table (name, type, default, priority, interpolable) lives in `packages/schema/props.json`. The editor Inspector, the validator and `runtime-core` all read defaults from it, so there is exactly one list of defaults. The same file holds the defaults of behavior configs and transition objects. The node schema (`schemas/node.schema.json`) is generated from it.
- **Context-dependent defaults** are stored as `null`, with the meaning documented next to the prop (e.g. text `fontFamily: null` = token `font.default` or Inter; draggable `value: null` = `min`; viewport `camera: ""` = first camera). Static omission rules (§4.4 rule 3) therefore stay simple.

## 4.8 Player bundle (not stored in the project)

Play mode, device preview and web export hand the player a **bundle**, assembled in memory by the editor:

```json
{
  "format": "hmicraft.bundle",
  "formatVersion": 1,
  "project": { … },
  "documents": [ { … }, … ],
  "assets": [ { "id": "ast_…", "kind": "image", "url": "…", "meta": { … }, "hash": "sha256:…" } ]
}
```

Asset `url`s depend on the host: blob or custom-protocol URLs in the editor, HTTP URLs in device preview, and relative paths in web export. See [08-preview-and-protocol.md](08-preview-and-protocol.md).
