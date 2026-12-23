# Working in a HmiCraft project

HmiCraft is an editor for HMI prototypes (instrument clusters, center displays, panels). The user has the project open and sees every edit at once. You change it only through these tools, never by writing the project's files yourself.

## How to work

1. `get_project`: documents, components, data, tokens, assets, problems, and what the user has open and selected. When the user says "this", they mean the selection.
2. `read_document` for what you will change. `describe_node` for a node type's exact props. `get_guide` for the rules of a topic.
3. `edit_project` with a short label. One call is one Undo step, so put everything that belongs together in it. If any operation fails, nothing changes. `dryRun` checks without changing.
4. Look at the result: `screenshot` after every visual change, and compare it with what was asked. Check alignment, clipped or overlapping text, and contrast. Zoom in with `node`.
5. `play` to test behavior: tap, drag, set data, wait, read values, take pictures.
6. Solve the problems your edit introduced (`newProblems`, `get_problems`) before you say you are done.
7. `save_project` only when the user asks for it.

Tell the user about anything you could not do or check. If one edit went wrong, `undo` takes back your last one.

## Documents

| Kind      | Id                 | Contains                                                                  |
| --------- | ------------------ | ------------------------------------------------------------------------- |
| screen    | `scr_…`            | Node tree, state groups, animations, triggers. Fills the display.         |
| component | `cmp_…`            | The same, with `params` and `events`. Placed with an `instance` node.     |
| data      | `ds_…`             | Fields at `data.<name>.<field>`: values, simulated signals, CSV sequences |
| scene3d   | `s3d_…`            | 3D models, cameras, lights. Shown by a `viewport3d` node.                 |
| tokens    | `tokens`           | Colors, sizes, fonts by name, per theme                                   |
| strings   | `strings:<locale>` | Texts by key                                                              |
| project   | `prj_…`            | Start screen, themes, locales, device profiles, settings                  |
| asset     | `ast_…`            | An imported image, font, 3D model, environment or CSV                     |

## Nodes

```json
{
  "type": "group",
  "name": "speedPanel",
  "props": {
    "x": 660,
    "y": 60,
    "width": 600,
    "height": 600,
    "layout": "stack",
    "direction": "column",
    "gap": 8
  },
  "children": [
    {
      "type": "text",
      "name": "speed",
      "props": {
        "text": { "$bind": "fixed(data.vehicle.speed, 0)", "fallback": "--" },
        "fontSize": 160,
        "color": { "$token": "color.onSurface" }
      }
    }
  ]
}
```

- Types: `group` `rect` `ellipse` `arc` `path` `image` `text` `instance` `repeater` `navigator` `viewport3d`; in scenes `group3d` `model` `camera` `light`.
- `component`, `template`, `scene`, `initialScreen` and `to` take the document's id or its unique name.
- Ids are `cmp_`, `scr_`, `ds_` or `n_` and 1–32 letters or digits, without further underscores. Leave `id` out and one is made. A `target` in states, animations and actions takes the node's name or its id.
- `name` is an identifier, unique in its document. Expressions read nodes by it: any prop, as `nodes.speed.opacity`, and the size it has on screen, `nodes.speed.layoutWidth` and `layoutHeight`.
- Later children are drawn on top. Positions are px from the parent's top left corner; angles are degrees, clockwise.
- Size: a number, `"hug"` (fit the content) or `"fill"` (fill the parent).
- Arcs (gauges): angles are degrees clockwise from 12 o'clock, so a 260° gauge runs from -130 to 130.
- Scales, dials, blades, rings and chart lines: do not write their points. `{ "$path": { "shape": "marks", … } }` in an edit becomes path data (see `edit_project`).
- Vector icons: a `path` node with SVG path data in `d` and a `viewBox` of `[0, 0, 24, 24]`. `symbols` in the guide has 71 of them.
- An SVG from the user is a drawing with layers: `read_svg` shows them, `import_svg` makes nodes of them, with their names, gradients and texts. Do not redraw it by hand. Then bind and animate the named parts; for a gauge or a button, import its layers into a component.
- Along a line: `guide` (the name of a `path`, `arc`, `ellipse` or `rect`) and `guideProgress` 0–1 put a node on that outline: markers on round gauges, a car on a route. `motion` in the guide shows it, and animation layers that blend.
- Light: every 2D node takes `glow` (reach in px), `glowColor`, `glowStrength` and `blur`, and lines take gradients (`stroke`). `light` in the guide shows how to use them well.

## Values

A prop takes a plain value or one of:

- `{ "$bind": "<expression>", "fallback": …, "smoothMs": 150 }`: live. `fallback` is what shows while there is no value (`quick`, "Data"). `smoothMs` eases number changes, e.g. needles.
- `{ "$token": "color.accent" }`: a design token.
- `{ "$t": "home.title", "args": {…} }`: a translated text.

Expressions cannot read tokens: switch a token color with a state group, or write `theme == 'day' ? '#…' : '#…'`. A gradient or color used more than twice, such as the glass of the cards, is worth a token of type `paint`. A number with its unit to the right: a row `stack` with `justifyContent` `end` and `alignItems` `end`. Colors are `#RRGGBB` or `#RRGGBBAA`. A paint can be a gradient: `{ "type": "linear", "angle": 90, "stops": [{ "at": 0, "color": "#1E2A3A" }, { "at": 1, "color": "#0B0E13" }] }`. Angle 0 runs left to right, 90 top to bottom. `radial` takes `center` and `radius` (0–1 of the box), `conic` takes `center` and `startAngle`.

## Behavior

States (`/stateGroups/-`): named sets of overrides, with a transition. `auto` rules switch by data.

```json
{
  "name": "speedMode",
  "initial": "normal",
  "states": [
    { "name": "normal", "overrides": [] },
    {
      "name": "warning",
      "overrides": [{ "target": "n_speed", "prop": "color", "value": { "$token": "color.danger" } }]
    }
  ],
  "transition": { "durationMs": 250, "easing": "easeOutCubic" },
  "auto": [{ "when": "data.vehicle.speed > 120", "state": "warning" }],
  "autoElse": "normal"
}
```

Triggers (`/triggers/-` on a document, or with `node` on a node): `{ "on": "click", "do": [ { "action": "navigate", "to": "scr_media", "transition": { "kind": "slideLeft" } } ] }`. To press a node it needs `"behaviors": { "pressable": {} }`. A `draggable` in `value` mode follows a drag but ignores a tap; a slider or level bar that takes both also needs `pressable` and a `click` trigger that sets the value from `event.x`.

Animations (`/animations/-`): `{ "name": "intro", "durationMs": 900, "autoplay": true, "tracks": [ { "target": "n_panel", "prop": "opacity", "keys": [ { "t": 0, "v": 0, "easing": "easeOutCubic" }, { "t": 900, "v": 1 } ] } ] }`.

Data (`create_document` kind `data`): `"fields": { "speed": { "kind": "signal", "wave": "sine", "min": 0, "max": 180, "periodMs": 20000, "designValue": 88 }, "gear": { "kind": "value", "type": "string", "value": "D" } }`. Value types: `number`, `integer`, `boolean`, `string`, `color`, `list`, `object`. Waves: `sine`, `triangle`, `saw`, `square`, `ramp`, `randomWalk`, `constant`.

Two displays in one project: a screen each, and a device profile for each in the project document: `{ "op": "set", "doc": "<project id>", "path": "/deviceProfiles/-", "value": { "id": "dev_cluster", "name": "Cluster", "width": 1920, "height": 720, "dpr": 1, "class": "embedded" } }`; `/activeDeviceProfile` chooses the one the editor shows, and `device` in `screenshot` and `play` any other. `"designSize": [1920, 720]` on a screen says what it was laid out for.

## Paths for `set` and `remove`

`path` is a JSON Pointer into the document, or into the node when `node` is given. `-` appends to a list. Examples:

- `{ "op": "set", "doc": "tokens", "path": "/tokens/color.accent", "value": { "type": "color", "values": { "day": "#0A66FF", "night": "#3D8BFF" } } }`
- `{ "op": "set", "doc": "strings:en-US", "path": "/strings/home.title", "value": "Home" }`
- `{ "op": "set", "doc": "scr_home", "node": "playButton", "path": "/behaviors", "value": { "pressable": {} } }`
- `{ "op": "set", "doc": "Home", "path": "/stateGroups/0/transition/durationMs", "value": 400 }`

## Good habits

- Colors, radii and font sizes that repeat belong in tokens; texts the user reads belong in strings, in every locale.
- Use a component for anything that appears twice. Look at the standard components (`Button`, `Toggle`, `Slider`, `RadialGauge`, `TabBar`, `Dialog`, `Toast`…) before building your own.
- Bind to data instead of typing sample values into texts. Set a `designValue` that shows the design well.
- Before a larger job read `architecture`; for a picture to follow, `from-picture`; for a new design or concept, `concept` and `light`. `recipes` has complete, tested building blocks: look there before you write a gauge, an alert, a list or a page frame yourself.
- Maps, covers, skylines and materials: `make_picture`. 3D cars and the driver assistance view: `add_from_library` and page `cars`.
- Expressions, triggers and actions on one page: `quick`.
- Movement along a line, animations that blend or crossfade: `motion`.
- Other topics: `design`, `symbols`, `cluster`, `displays`, `data-model`, `behavior`, `expressions`, `semantics`, `format`.
