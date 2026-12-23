# 2. Data model

This chapter defines **what exists** in a project: document kinds, nodes, properties and their types. Behavior (events, states, animations, navigation) is in [03-behavior-model.md](03-behavior-model.md). On-disk encoding is in [04-project-format.md](04-project-format.md).

## 2.1 Document kinds

| Kind | File pattern | `format` value | Contains |
|---|---|---|---|
| Project | `project.hmc.json` | `hmicraft.project` | Name, start screen, device profiles, locales, themes, settings |
| Screen | `screens/**/*.screen.json` | `hmicraft.screen` | `designSize`, optional params, a 2D node tree, state groups, animations, document triggers |
| Component | `components/**/*.component.json` | `hmicraft.component` | Params, events, a 2D node tree, state groups, animations, document triggers |
| 3D scene | `scenes/**/*.scene3d.json` | `hmicraft.scene3d` | Params, events, a 3D node tree (environment settings live on its root), state groups, animations, document triggers |
| Tokens | `themes/tokens.json` | `hmicraft.tokens` | Design tokens with per-theme values |
| Strings | `locales/<locale>.strings.json` | `hmicraft.strings` | Translated strings for one locale |
| Data source | `data/**/*.data.json` | `hmicraft.data` | One named branch of the `data` tree |
| Asset meta | `assets/**/<file>.meta.json` | `hmicraft.asset` | Asset id, kind and import settings, next to the asset file |

Every document except Tokens and Strings has a project-unique `id`. References always use ids, never file paths, so files can be renamed or moved freely.

**Host documents.** Screens, components and 3D scenes are *host documents*: they own a node tree, state groups, animations and triggers. At runtime each placement of a host document creates an independent **instance**: a screen on a navigator, a component through an `instance` node, a scene through a `viewport3d` node. Host documents may also carry an optional document-level `editor` field holding ruler guides ([04 § 4.1](04-project-format.md#41-folder-layout)), which the player ignores.

## 2.2 Property types

| Type | JSON encoding | Interpolates in transitions/animations |
|---|---|---|
| `number` | `12.5` | Linear |
| `integer` | `3` | Linear, then rounded |
| `boolean` | `true` | Switches (see [05 § 5.5](05-runtime-semantics.md#55-state-transitions)) |
| `string` | `"abc"` | Switches |
| `text` | `"abc"` or `{"$t": …}` | Switches |
| `color` | `"#RRGGBBAA"` (input also accepts `#RRGGBB`; the editor saves 8-digit uppercase) | Per channel in OKLab; alpha linear |
| `paint` | a `color`, or a gradient object (§2.6.2) | color↔color as color. Gradient↔gradient with the same type and stop count: per stop. Otherwise switches. |
| `vec2` | `[x, y]` | Per component |
| `vec3` | `[x, y, z]` | Per component |
| `corners` | `n` or `[tl, tr, br, bl]` | Per component |
| `insets` | `n` or `[top, right, bottom, left]` | Per component |
| `size` | number, `"hug"` or `"fill"` | number↔number linear, otherwise switches |
| `enum` | one of the listed strings | Switches |
| `assetRef` | `"ast_…"` | Switches |
| `docRef` | `"scr_…"`, `"cmp_…"`, `"s3d_…"` | Switches |
| `list` | JSON array | Switches |
| `object` | JSON object | Switches |

## 2.3 Value kinds

Any property, param or action argument can hold one of four **value kinds**:

| Kind | JSON | Meaning |
|---|---|---|
| Literal | `24`, `"#FF0000FF"`, `[0, 1, 0]` | Fixed value of the prop's type |
| Token | `{"$token": "color.surface"}` | Value of a design token for the active theme (§2.10) |
| Translated | `{"$t": "media.trackCount", "args": {"n": {"$bind": "count(data.media.tracks)"}}}` | Localized string with optional placeholder args. Only valid for `text`/`string` props. |
| Binding | `{"$bind": "round(data.vehicle.speed)", "fallback": 0, "smoothMs": 150}` | Expression ([06-expressions.md](06-expressions.md)). `fallback` (optional) is used while the expression errors, as it does when a data value it needs is missing (`null`); without one, [05 § 5.2](05-runtime-semantics.md#52-property-resolution) says what shows. `smoothMs` (P1, optional) eases every change of the result, e.g. for needle damping ([05 § 5.2](05-runtime-semantics.md#52-property-resolution)). |

Args of `$t` may themselves be any value kind. An arg whose binding errors shows its `fallback`, or else `--`. `$token` and `$t` values are reactive: they update when the theme or locale changes.

## 2.4 Coordinates and units

- **2D.** Origin is the top-left of the parent. +x goes right, +y goes down. Units are **design pixels** at the active device profile's resolution. Rotation is in degrees, clockwise.
- A node's **box** is `(x, y, width, height)` in parent space. `rotation`, `scaleX`/`scaleY` apply around the pivot (`pivotX`, `pivotY`, normalized 0–1 within the box). Transforms **never affect layout**: layout sees the untransformed box.
- **3D.** Right-handed, +Y up, −Z forward (glTF convention), meters. Rotations are Euler angles in degrees, applied in XYZ order.

## 2.5 Node structure

Every node in a 2D or 3D tree has these fields:

```json
{
  "id": "n_4fQ9xK2mPa",
  "type": "group",
  "name": "panel",
  "props": { "width": 1920, "height": 1080, "fill": {"$token": "color.surface"} },
  "behaviors": { },
  "triggers": [ ],
  "children": [ ],
  "editor": { "locked": false, "hidden": false }
}
```

| Field | Required | Notes |
|---|---|---|
| `id` | yes | Unique within its document. Never changes once created. |
| `type` | yes | One of the node types below |
| `name` | yes | Shown in Layers. Used in expressions as `nodes.<name>`. Must match `[A-Za-z_][A-Za-z0-9_]*` and be unique within the document; the editor auto-suffixes duplicates (`button_2`). |
| `props` | no | Only props that differ from the default are stored |
| `behaviors` | no | Interaction behaviors: 2D (§2.8) or 3D (§2.14.3) |
| `triggers` | no | See [03 § 3.2](03-behavior-model.md#32-triggers) |
| `children` | no | Only for container types. Order = paint order (later is on top). |
| `editor` | no | Editor-only metadata (lock, design-time hide, label color). Ignored by the player. |

## 2.6 2D node types

| Type | Container | Purpose | Priority |
|---|---|---|---|
| `group` | yes | Container with layout and optional background | P0 |
| `rect` | no | Rectangle with corners, fill, stroke, shadow | P0 |
| `ellipse` | no | Ellipse/circle | P0 |
| `arc` | no | Ring segment (gauges, progress) | P0 |
| `path` | no | Vector path from SVG path data | P1 |
| `image` | no | Bitmap image | P0 |
| `text` | no | Text block | P0 |
| `instance` | no* | Placement of a component | P0 |
| `repeater` | yes* | Generates one component instance per item of a list | P0 |
| `navigator` | no* | Nested navigation area that shows screens | P0 |
| `viewport3d` | no* | Shows a 3D scene | P0 |

\* These have runtime children (generated from another document) but no authored `children`.

### 2.6.1 Common 2D props

| Prop | Type | Default | Notes |
|---|---|---|---|
| `x`, `y` | number | `0` | Ignored when the parent's layout is `stack` or `grid`; computed by layout |
| `width`, `height` | size | type-specific | Number, `"hug"` (fit content) or `"fill"` (take the available space in stack/grid; in absolute layout `fill` = parent size) |
| `minWidth`, `minHeight` | number | `0` | |
| `maxWidth`, `maxHeight` | number \| null | `null` | `null` = unbounded |
| `constraintH` | enum `left` `right` `leftRight` `center` `scale` | `left` | How the node follows parent resizing in absolute layout. See [05 § 5.4.1](05-runtime-semantics.md#541-absolute-layout). |
| `constraintV` | enum `top` `bottom` `topBottom` `center` `scale` | `top` | |
| `grow` | number | `0` | Stack: share of free main-axis space |
| `shrink` | number | `0` | Stack: share of overflow to absorb |
| `alignSelf` | enum `auto` `start` `center` `end` `stretch` | `auto` | Stack: cross-axis override |
| `ignoreLayout` | boolean | `false` | Stack/grid: leave this child out of the layout and position it by `x`/`y` (badges, overlays) |
| `rotation` | number | `0` | Degrees, clockwise, around pivot |
| `scaleX`, `scaleY` | number | `1` | |
| `pivotX`, `pivotY` | number | `0.5` | Normalized within box |
| `opacity` | number | `1` | 0–1; multiplies down the tree |
| `visible` | boolean | `true` | `false` removes the node from rendering, hit testing **and layout**. To keep the space, use `opacity: 0`. |
| `clip` | boolean | `false` | Clip children to this node's box |
| `enabled` | boolean | `true` | Effective value is ANDed with ancestors. Disabled nodes ignore input and their behaviors are inactive. |
| `hitTest` | enum `auto` `always` `never` | `auto` | `auto`: hittable if the node has a behavior or a pointer trigger. `always`: blocks input below even without handlers. `never`: transparent to pointers. |
| `blendMode` | enum `normal` `add` `multiply` `screen` | `normal` | |
| `isolate` | boolean | `false` | P1. Render the subtree offscreen first, for correct group opacity and blending. Applies to any node type; opacity and blend mode then apply once to the composited subtree. |
| `glow` | number | `0` | P1. Light around the node and its children, as one shape: how far it reaches, px. 0 = none ([05 § 5.11](05-runtime-semantics.md#511-2d-rendering-rules)) |
| `glowColor` | color \| null | `null` | P1. `null` = every part glows in its own color, also along a gradient |
| `glowStrength` | number | `1` | P1. 0 = none, 2–3 = strong. The light saturates at its color. |
| `blur` | number | `0` | P1. Blurs the node with its children. Radius in px, as for `shadow` (σ = blur / 2). |
| `guide` | node id \| null | `null` | P1. A `path`, `arc`, `ellipse` or `rect` of the same document whose outline the node follows ([05 § 5.4.6](05-runtime-semantics.md#546-motion-guides-p1)). Its `x` and `y` are ignored then. |
| `guideProgress` | number | `0` | P1. Where on the guide the node's pivot is, as a fraction of its length: 0 = start, 1 = end. On a closed guide it wraps around (1.25 = 0.25). |
| `guideRotate` | boolean | `true` | P1. Turn with the direction of the guide. `rotation` is added. |
| `guideOffset` | number | `0` | P1. Distance from the guide to its right, seen in its direction, px |

### 2.6.2 Paint

A `paint` is either a color string or a gradient:

```json
{ "type": "linear", "angle": 90, "stops": [ {"at": 0, "color": "#1E2A3AFF"}, {"at": 1, "color": "#0B0F16FF"} ] }
{ "type": "radial", "center": [0.5, 0.5], "radius": 0.5, "stops": [ … ] }
{ "type": "conic",  "center": [0.5, 0.5], "startAngle": 0, "stops": [ … ] }
```

Omitted geometry defaults to linear `angle` 90, `center` [0.5, 0.5], `radius` 0.5 and conic `startAngle` 0. `angle` is in degrees: 0 = left→right, 90 = top→bottom. `center` and `radius` are normalized to the node box. `conic` is P1; its `startAngle` 0 is 12 o'clock and it runs clockwise, with true angles in non-square boxes. Stop colors may be tokens.

### 2.6.3 `group`

Container. Default size: `"hug"` × `"hug"`. In absolute layout, hug extends from the group's origin to the far edges of its visible children ([05 § 5.4.1](05-runtime-semantics.md#541-absolute-layout)).

| Prop | Type | Default | Notes |
|---|---|---|---|
| `layout` | enum `absolute` `stack` `grid` | `absolute` | `grid` is P1 |
| `direction` | enum `row` `column` | `column` | Stack main axis |
| `gap` | number | `0` | Between children (stack); between tracks (grid) |
| `padding` | insets | `0` | |
| `alignItems` | enum `start` `center` `end` `stretch` | `start` | Stack cross axis |
| `justifyContent` | enum `start` `center` `end` `spaceBetween` `spaceAround` `spaceEvenly` | `start` | Stack main axis |
| `wrap` | boolean | `false` | Stack wraps onto new lines |
| `gridColumns`, `gridRows` | list of strings | `[]` | P1. Track sizes: `"120"` (px), `"1fr"`, `"auto"` |
| `fill` | paint \| null | `null` | Optional background |
| `stroke` | paint \| null | `null` | Gradients (P1) span the node box, like a fill |
| `strokeWidth` | number | `0` | |
| `cornerRadius` | corners | `0` | Rounds background and stroke. Also rounds the clip when `clip` is on. |

Grid children use `gridColumn`, `gridRow` (1-based integers) and `gridColumnSpan`, `gridRowSpan` (default 1). P1.

### 2.6.4 `rect`

Default size 100 × 100.

| Prop | Type | Default |
|---|---|---|
| `fill` | paint \| null | `"#D9D9D9FF"` |
| `stroke` | paint \| null | `null` |
| `strokeWidth` | number | `0` |
| `strokeAlign` | enum `inside` `center` | `inside` |
| `cornerRadius` | corners | `0` |
| `shadow` | object \| null | `null`. P1: `{ "color", "offsetX", "offsetY", "blur", "spread" }`; `color` defaults to `#00000040`, the others to 0. `blur` is the CSS blur radius (σ = blur/2). As in CSS, the shadow is not drawn under the box, which shows when the fill is translucent or the node's opacity is below 1. |

### 2.6.5 `ellipse`

Default size 100 × 100. Props: `fill`, `stroke`, `strokeWidth` (as for rect).

### 2.6.6 `arc`

A ring segment inscribed in the node box. Center = box center. Outer radius = `min(width, height) / 2`. Default size 200 × 200.

| Prop | Type | Default | Notes |
|---|---|---|---|
| `startAngle` | number | `-135` | Degrees. 0 = 12 o'clock, clockwise positive. |
| `endAngle` | number | `135` | If `endAngle < startAngle`, the arc is drawn counter-clockwise |
| `thickness` | number | `12` | Ring width, measured inward from the outer radius |
| `color` | paint | `"#3D8BFFFF"` | Linear/radial gradients are mapped over the box; `conic` (P1) is the natural choice for gauges |
| `cap` | enum `butt` `round` | `butt` | |

Typical gauge: a track arc plus a value arc whose `endAngle` is bound to `mapRange(data.vehicle.speed, 0, 240, -135, 135)`.

### 2.6.7 `path` (P1)

Default size 100 × 100.

| Prop | Type | Default | Notes |
|---|---|---|---|
| `d` | string | `""` | SVG path data (the full SVG 2 grammar; arcs become cubics). On an error the path is drawn up to the error, as SVG 2 does; `lint.pathData` reports it. |
| `viewBox` | list `[x, y, w, h]` \| null | `null` | `null` = the curve bounds of `d`. Stretched onto the node box, like image `fit: stretch`; an axis with no extent is centered, unscaled. A `hug` path takes the `viewBox` size, else the bounds of `d`. |
| `fill` | paint \| null | `"#000000FF"` | Nonzero fill rule (the SVG importer re-orients even-odd subpaths); every subpath is closed for filling |
| `stroke` | paint \| null | `null` | Centered on the path; miter limit 4. Gradients (P1) span the node box, not the length of the path. |
| `strokeWidth` | number | `1` | In box px |
| `lineCap` | enum `butt` `round` `square` | `butt` | |
| `lineJoin` | enum `miter` `round` `bevel` | `miter` | |
| `trimStart`, `trimEnd` | number | `0`, `1` | Fraction of the path length to draw. Animatable, for "drawing" effects. Trimming cuts the path itself, so fill and stroke both use the trimmed path. The length runs over all subpaths in order; `trimStart` > `trimEnd` draws the range between them; a cut closed subpath becomes open. |

### 2.6.8 `image`

Default size 100 × 100. When the editor creates an image node, it stores the asset's natural size explicitly.

| Prop | Type | Default | Notes |
|---|---|---|---|
| `source` | assetRef \| null | `null` | Image asset |
| `fit` | enum `stretch` `contain` `cover` `none` | `stretch` | |
| `tint` | color | `"#FFFFFFFF"` | Multiplied with the image |
| `nineSlice` | insets \| null | `null` | Source-pixel insets; the edges keep their size when scaled |
| `smoothing` | boolean | `true` | `false` = nearest-neighbor sampling |

### 2.6.9 `text`

Default size `"hug"` × `"hug"`.

| Prop | Type | Default | Notes |
|---|---|---|---|
| `text` | text | `""` | |
| `fontFamily` | string \| null | `null` | Family name from font assets (§2.12). `null` = the token `font.default` if it exists, else `"Inter"` (bundled). |
| `fontWeight` | integer | `400` | 100–900. The closest available weight is used. |
| `fontStyle` | enum `normal` `italic` | `normal` | |
| `fontSize` | number | `16` | Design px |
| `lineHeight` | number | `1.2` | Multiplier of `fontSize` |
| `letterSpacing` | number | `0` | px |
| `color` | paint | `"#000000FF"` | |
| `alignH` | enum `left` `center` `right` | `left` | |
| `alignV` | enum `top` `middle` `bottom` | `top` | Used when the box is taller than the text |
| `wrap` | enum `none` `word` | `word` | `word` only has an effect when the width is not `hug` |
| `overflow` | enum `visible` `clip` `ellipsis` `shrink` | `visible` | `shrink` reduces the font size until the text fits, down to `minFontSize` |
| `minFontSize` | number | `8` | |
| `maxLines` | integer | `0` | 0 = unlimited |
| `tabularNumbers` | boolean | `false` | P1. Equal-width digits, so changing numbers don't jitter: each digit is centered in a cell the width of the font's widest digit (emulated, not the font's `tnum` feature), for every color including gradients. |

### 2.6.10 `instance`

| Prop / field | Type | Default | Notes |
|---|---|---|---|
| `component` (field) | docRef | — | Required. The component to place. |
| `params` (field) | object | `{}` | Param name → value (any value kind). Missing params use the component's defaults. |
| `width`, `height` | size | `"hug"` | `hug` = the component root's authored size. Any other value resizes the component root; its children follow their constraints/layout. |

All common 2D props apply to the instance as a whole.

### 2.6.11 `repeater`

Creates one instance of `template` per element of `items`. It accepts all `group` layout props (default `layout: "stack"`, `direction: "column"`). Default size `"hug"` × `"hug"`.

| Prop / field | Type | Default | Notes |
|---|---|---|---|
| `items` | list | `[]` | Usually `{"$bind": "data.media.tracks"}`; the Inspector's *list data* picker lists every list field with its item count |
| `template` (field) | docRef | — | Component to instantiate per item |
| `itemParams` (field) | object | `{}` | Param name → value kind, evaluated per item. `item` and `index` are in scope; the editor types `item` from the bound list for checking and autocomplete. |
| `itemKey` (field) | string \| null | `null` | Expression evaluated per item, giving a stable identity. Instances keep their state when the list is reordered. Without it, identity is the index. |
| `virtualize` | boolean | `false` | P1. Only instantiate items visible in the nearest scrollable ancestor (plus one viewport of margin on each side along the main axis). Applies to stack repeaters that don't wrap (`lint.virtualizeIgnored` otherwise); without a scrollable ancestor every item is built. Every slot takes item 0's main-axis size plus `gap` (item 0 is always built), `justifyContent` is not applied and main-axis `fill` is 0. Items entering the window are built in phase 8 and get `created` in the next step; items leaving it are destroyed without an event and rebuilt fresh when they return. |

Example: `"itemParams": { "title": {"$bind": "item.title"}, "selected": {"$bind": "index == data.media.currentIndex"} }`.

### 2.6.12 `navigator`

A nested navigation area, such as the content region under a tab bar. Clips by default. Default size `"fill"` × `"fill"`.

| Prop | Type | Default | Notes |
|---|---|---|---|
| `initialScreen` | docRef | — | Required |
| `clip` | boolean | `true` | |

Screens shown in a navigator node get the navigator node's size as their root size. Read-only props: `self.currentScreen` (screen id), `self.depth` (stack depth).

### 2.6.13 `viewport3d`

Shows an instance of a 3D scene, rendered into the node box. Default size 640 × 360.

| Prop / field | Type | Default | Notes |
|---|---|---|---|
| `scene` (field) | docRef | — | Required. A `scene3d` document. |
| `params` (field) | object | `{}` | Scene params (§2.14.1) |
| `camera` | string | `""` | Camera node **name**. `""` = the first camera in the scene, in tree order. |
| `transparent` | boolean | `false` | `true`: the scene background is ignored and 2D content behind shows through |
| `renderScale` | number | `1` | 0.25–2. Internal resolution multiplier (lower = faster). |
| `antialias` | boolean | `true` | MSAA when available |
| `toneMapping` | enum `none` `aces` `agx` `neutral` | `aces` | |
| `exposure` | number | `1` | |
| `bloom` | object \| null | `null` | P1: `{ "strength" (1), "radius" (0.5, 0–1), "threshold" (1) }`. Only light brighter than `threshold`, measured after `exposure`, glows (soft knee). |
| `renderMode` | enum `onDemand` `continuous` | `onDemand` | `onDemand` re-renders only when something in the scene changed or animates |

## 2.7 Runtime props

Behaviors and some node types expose extra props. Expressions can read them (`self.pressed`, `nodes.slider.value`) and state auto-rules can use them.

**Behavior-owned props** are ordinary authored props: stored when not default, bindable and state-overridable. The behavior also writes them at runtime, into L2 ([05 § 5.2](05-runtime-semantics.md#52-property-resolution)).

| Prop | On | Type | Default | Meaning |
|---|---|---|---|---|
| `value` | draggable (`mode: value`) | number \| null | `null` (= `min`) | Current value (§2.8.2) |
| `scrollX`, `scrollY` | scrollable | number | `0` | Current scroll offset |

**Read-only props** are computed by the runtime and never stored in files:

| Prop | On | Meaning |
|---|---|---|
| `pressed` | pressable | Pointer is down on the node and has not been cancelled |
| `hovered` | pressable | Pointer is over the node (desktop only; always false on touch) |
| `dragging` | draggable | A drag is in progress |
| `scrollMaxX`, `scrollMaxY` | scrollable | Maximum scroll offset |
| `focused` | focusable (P1) | Has keyboard/rotary focus |
| `layoutWidth`, `layoutHeight` | every 2D node | Final size after layout |
| `currentScreen`, `depth` | navigator | See §2.6.12 |

## 2.8 Behaviors (2D)

Behaviors make a node interactive. They are configured statically in `behaviors`; configuration is not bindable. They are switched on and off through the node's `enabled` prop.

### 2.8.1 `pressable`

```json
"behaviors": { "pressable": { "longPressMs": 500, "swipe": false } }
```

| Field | Default | Notes |
|---|---|---|
| `longPressMs` | `500` | |
| `swipe` | `false` | P1. Fast flicks raise `swipe` instead of `click` ([05 § 5.7.2](05-runtime-semantics.md#572-gesture-arbitration-single-pointer)) |

Emits `press`, `release`, `click`, `longPress` and `cancel`, plus `hoverEnter`/`hoverLeave` (P1) and `swipe` (P1). Exposes `self.pressed`, `self.hovered`. Gesture rules are in [05 § 5.7](05-runtime-semantics.md#57-input-and-hit-testing).

**Implied pressable.** A node with a trigger for `press`, `release`, `click`, `longPress` or `cancel` but no `pressable` behaves as if it had `pressable` with default settings. Designers can simply add a click trigger to anything.

### 2.8.2 `draggable`

```json
"behaviors": { "draggable": { "mode": "value", "axis": "x", "min": 0, "max": 100, "step": 1 } }
"behaviors": { "draggable": { "mode": "move", "axis": "both", "bounds": "parent" } }
```

| Field | Values | Default | Notes |
|---|---|---|---|
| `mode` | `value` \| `move` | `value` | `value`: the pointer position along the node's own box maps linearly to [`min`, `max`] and is written to the node's `value` prop (§2.7). `move`: dragging offsets the node's `x`/`y`. |
| `axis` | `x` \| `y` \| `both` | `x` | `both` is only valid for `move` |
| `min`, `max` | number | `0`, `1` | `value` mode |
| `step` | number | `0` | `value` mode; `0` = continuous |
| `bounds` | `parent` \| `none` | `parent` | `move` mode: keep the node inside its parent's box |

Emits: `dragStart`, `drag`, `dragEnd`, and `valueChanged` (value mode, with `event.value`).

Writing pattern for two-way sliders: bind `value` to data (`{"$bind": "data.settings.volume"}`) and add a `valueChanged → setData(data.settings.volume, event.value)` trigger. During a drag, the dragged value wins. After `dragEnd` the binding takes over again ([05 § 5.2](05-runtime-semantics.md#52-property-resolution)).

### 2.8.3 `scrollable`

```json
"behaviors": { "scrollable": { "axis": "y", "inertia": true, "overscroll": "bounce", "snap": null } }
```

The values shown are the defaults. Forces `clip: true`. Content size is the bounding box of the children (or the content size of the stack layout). Exposes writable `scrollX`/`scrollY` (setting them with a transition scrolls programmatically) and read-only `scrollMaxX`/`scrollMaxY`. Emits `scroll`, `scrollEnd`. `snap` (P1): `null`, `{"interval": n}` or `"children"`.

### 2.8.4 `focusable` (P1)

```json
"behaviors": { "focusable": { "order": 3 } }
```

Emits `focusIn`, `focusOut`. Exposes `self.focused`. With focus, the `Enter` key produces `press`, `release` and `click`. See [05 § 5.7.5](05-runtime-semantics.md#575-focus-p1).

## 2.9 Components

```json
{
  "format": "hmicraft.component",
  "formatVersion": 1,
  "id": "cmp_button",
  "name": "Button",
  "params": {
    "label":   { "type": "text",    "default": "Button" },
    "icon":    { "type": "assetRef", "default": null },
    "variant": { "type": "enum", "values": ["primary", "secondary", "ghost"], "default": "primary" }
  },
  "events": [ { "name": "activated", "args": {} } ],
  "root": { "id": "n_root", "type": "group", "name": "root", "props": { "width": 200, "height": 64 }, "children": [ … ] },
  "stateGroups": [ … ],
  "animations": [ … ],
  "triggers": [ ]
}
```

- **Params** are typed inputs. They use the property types from §2.2 (`text` params accept `$t`). Inside the component, read them as `param.<name>`. Params are reactive: if an instance binds a param to data, the component updates.
  - A param that an instance does not set has its declared `default`. A param whose binding errors has its `fallback`, or else **no value** (`null`), not the default: the default would look like a value. The bindings inside that read it then show what *they* say for a missing value. The same goes for the params of a viewport's scene and of a repeater's items.
- **Events** are custom outputs. Raise them with the `emit` action. Their `args` are declared like params (an `enum` arg lists its `values`). The instance's triggers listen with `"on": "activated"`. `args` declares typed payload fields the same way as params, e.g. `{ "index": { "type": "integer" } }`. `emit` must supply every declared arg, and the listener reads them as `event.<name>`.
- The **root** node is always a `group`. Its authored size is the component's design size.
- **Encapsulation.** From outside, an instance exposes only its params, its events, the common 2D props and its state groups (via `setState` with a target). Expressions outside cannot read nodes inside an instance.
- Components may contain instances of other components. Recursion (direct or indirect) is a validation error.
- Per-instance overrides of inner nodes are P2. In v1, expose a param instead.

## 2.10 Themes and tokens

The project lists themes (`"themes": ["day", "night"]`, `"defaultTheme": "day"`). A new theme starts as a copy of an existing theme's token values, so every token resolves; the default theme can't be removed. Themes are not renamed in v1, because expressions may compare theme names (`theme == 'night'`). `themes/tokens.json` defines tokens:

```json
{
  "format": "hmicraft.tokens",
  "formatVersion": 1,
  "tokens": {
    "palette.blue.500": { "type": "color",  "value": "#3D8BFFFF" },
    "color.accent":     { "type": "color",  "value": {"$token": "palette.blue.500"} },
    "color.surface":    { "type": "color",  "values": { "day": "#F4F6F8FF", "night": "#0B0E13FF" } },
    "color.onSurface":  { "type": "color",  "values": { "day": "#11151CFF", "night": "#E8EDF2FF" } },
    "color.onSurfaceMuted": { "type": "color", "values": { "day": "#5B6573FF", "night": "#8C96A3FF" } },
    "color.track":      { "type": "color",  "values": { "day": "#DDE2E8FF", "night": "#222A35FF" } },
    "color.danger":     { "type": "color",  "value": "#FF3B30FF" },
    "font.default":     { "type": "string", "value": "Inter" },
    "radius.m":         { "type": "number", "value": 12 }
  }
}
```

- Token names are dot-separated segments of letters, digits and `_` (e.g. `palette.blue.500`).
- Token types are `color`, `paint`, `number`, `string` and `assetRef`.
- Resolution order: `values[activeTheme]`, then `value`. If neither exists, that's a validation error.
- A token value may reference another token (an alias). Cycles are a validation error.
- When the theme changes, token-driven props transition over `project.settings.themeTransitionMs` (default 300 ms) ([05 § 5.10](05-runtime-semantics.md#510-theme-and-locale-switching)).

## 2.11 Localization

The project lists `locales` and `defaultLocale`. Adding a locale creates an empty strings document; the default locale can't be removed, and locales are not renamed in v1. Literal `$t` args typed in the editor are stored as strings (plural blocks accept decimal strings). Each locale has `locales/<locale>.strings.json`:

```json
{
  "format": "hmicraft.strings",
  "formatVersion": 1,
  "locale": "de-DE",
  "strings": {
    "home.title": "Startseite",
    "home.toggleTheme": "Tag/Nacht",
    "media.trackCount": "{n} Titel",
    "units.speed": "km/h"
  }
}
```

- Keys are dot-separated identifiers. `{name}` placeholders are filled from `$t.args` or from the `t()` expression function.
- Lookup order: active locale, then `defaultLocale`. If both miss, the text shows `⟦key⟧` and a Problem is reported.
- Plural forms (`{n, plural, one {# track} other {# tracks}}`) are P1: an ICU subset with `offset:`, `=N` cases (which win over categories), a required `other`, and nesting. `#` is the number formatted with `str()` (no digit grouping); the argument is a number or a decimal string. The CLDR cardinal rules come from the locale of the strings table that supplied the text; unknown languages use the CLDR root rules. A malformed block logs `string.plural` and fills only `{name}` placeholders. Right-to-left text is P2.
- Per-locale font fallback (P1): `project.settings.fontFallback: { "ja-JP": ["Noto Sans JP"] }`. The list is found by the exact locale key, else a case-insensitive match, else the language subtag (`ja`); names are trimmed and de-duplicated, at most 16. Text uses the node's family, then the list, then Inter, then `sans-serif`; switching the locale re-measures all text. `lint.fontFallbackMissing` reports families with no font asset.

## 2.12 Assets

Asset files live under `assets/`. Each has a sidecar `<file>.meta.json`, created on import.

| Kind | Formats | Meta fields (besides `id`, `kind`) |
|---|---|---|
| `image` | PNG, JPEG, WebP; SVG (P1, sanitized, ≤ 16 MB, decoded without scripts or fetches, rasterized at the next power of two of its on-screen size up to 4096 px or `maxSize`; intrinsic size from absolute `width`/`height`, else the `viewBox`, else 300 × 150) | `mipmaps` (bool, default false), `maxSize` (px or null), `premultiplied` (bool, default true); `stats` (read-only, computed at import: `width`, `height` in px; used by the texture budget lint rules). Sampling is per node (`smoothing`). |
| `font` | TTF, OTF, WOFF2 | `family`, `weight` (or `[min, max]` for variable fonts), `style`. Auto-detected, editable. |
| `model` | glTF 2.0. `.glb` is stored as-is. A `.gltf` with external `.bin`/textures is **packed into one `.glb` on import**, so every asset is a single file. Draco, Meshopt and KTX2 extensions allowed by the format; the engine reads Meshopt, and does not read Draco and KTX2 yet: such a model fails with an error naming the extension ([09 § 9.7](09-architecture.md#97-security-and-privacy)). | `scale` (default 1); `stats` (read-only, computed at import: `triangles`, `materials[]`, `nodes[]`, `clips[]`, `textureMB`, `maxTextureSize`, `bounds`). Triangles count each mesh once per node of the default scene that uses it (times GPU instancing); strips and fans count n − 2, points and lines 0. `textureMB` is the RGBA8 size of the images the materials use, ×4/3 when the sampler uses mipmaps. `maxTextureSize` is the largest width or height in px of those images (0 without textures). `bounds` is `{ min, max }`: the default scene's axis-aligned box in glTF units before `scale`, to 4 decimals, absent when nothing has bounds; *Create 3D scene with this model* frames the camera with it. Unnamed materials, nodes and clips get the names `material_<i>`, `node_<i>`, `animation_<i>`; names are kept as written (an override applies to every item with that name). |
| `environment` | Radiance `.hdr` (equirect), `.ktx2` (cubemap or equirect); `.exr` P1 (single-part scanline or tiled, half or float RGB(A) or Y, equirect; multi-part, deep, cube-map, ripmap, subsampled and UINT files are refused) | `mapping` (`equirect`\|`cube`; `null` = detect from the file); `stats` (read-only, computed at import: `width`, `height` in px, per face for cubemaps; `faces`, 6 for a cubemap, absent = 1; `levels`, mip levels stored in the file, absent = 1), used by the texture budget rules |
| `data` | CSV (JSON P2) | `columns[]` and `stats` (read-only, computed at import: `rows`; `numeric[]`, the columns whose every non-empty cell is a number; `ascending[]`, the numeric columns that never decrease; `badRows`, rows with the wrong cell count, absent = 0). Files over 50 MB are refused. |

Not supported in v1: FBX, OBJ, PSD, video. Convert models to glTF externally, e.g. with Blender.

## 2.13 Data sources

Each data document mounts one branch at `data.<name>`. `name` must be an identifier, unique in the project.

```json
{
  "format": "hmicraft.data",
  "formatVersion": 1,
  "id": "ds_vehicle01",
  "name": "vehicle",
  "fields": {
    "speed":   { "kind": "signal", "type": "number", "wave": "sine", "min": 0, "max": 180, "periodMs": 20000 },
    "rpm":     { "kind": "signal", "type": "number", "wave": "randomWalk", "min": 800, "max": 6500, "stepPerSec": 1500, "seed": 7 },
    "gear":    { "kind": "value",  "type": "string", "value": "D" },
    "doors":   { "kind": "object", "fields": {
                   "frontLeft": { "kind": "value", "type": "boolean", "value": false } } },
    "trip":    { "kind": "sequence", "type": "number", "source": "ast_tripCsv01", "column": "speed", "timeColumn": "t_ms", "loop": true, "interpolate": "linear" }
  },
  "feed": { "url": "ws://127.0.0.1:9100", "enabled": false }
}
```

| Field kind | Priority | Fields (default) |
|---|---|---|
| `value` | P0 | `type` (required: number, integer, boolean, string, color, list, object), `value` (required, plain JSON), `writable` (`true`; when `false`, `setData` logs an error and changes nothing) |
| `object` | P0 | `fields` (required): nested field definitions |
| `signal` | P0 | A generated number; not writable. `type` (`number`; may be omitted), `wave` (required: `sine` `triangle` `saw` `square` `ramp` `randomWalk` `constant`), `min` (`0`), `max` (`1`), `periodMs` (`1000`), `phase` (`0`, range 0–1), `stepPerSec` (randomWalk; `(max − min) / 2`), `seed` (`0`), `integer` (`false`: round the output) |
| `sequence` | P1 | Plays back a CSV column over time; not writable. `source` (required: CSV asset), `column` (required), `timeColumn` (`null`) with `timeUnit` (`ms` \| `s`, default `ms`) or `sampleMs` (`100`, used when `timeColumn` is null), `loop` (`false`), `interpolate` (`linear` \| `step`, default `linear`), `type` (`number`) |
| `feed` (document-level) | P1 | External WebSocket JSON feed: `{ "url", "enabled", "sendWrites" }` ([08 § 8.5](08-preview-and-protocol.md#85-external-data-feed-p1)). Only enabled `ws://`/`wss://` feeds connect; an address has no spaces and no backslashes. |

Signals and sequences are the editor's stand-in for the car. An exported kit runs without them ([05 § 5.9](05-runtime-semantics.md#59-data-simulation)): their fields have no value (`null`) until one comes in. A `value` field starts with its `value` everywhere, unless its CAN message has a time limit ([05 § 5.9.1](05-runtime-semantics.md#591-can-signals-p1)): then it has none until the first frame.

Any field may also carry an optional `designValue`: the value the design canvas uses ([05 § 5.16](05-runtime-semantics.md#516-design-mode)). Without one, signals use (min + max)/2, sequences use their first sample, and value fields use `value`.

Lists of records (e.g. tracks) are `value` fields of type `list`:
`"tracks": { "kind": "value", "type": "list", "value": [ {"title": "…", "artist": "…", "durationMs": 215000}, … ] }`.

Signal formulas and timing are in [05 § 5.9](05-runtime-semantics.md#59-data-simulation).

### 2.13.1 CAN signals (P1)

A data document can carry a CAN signal catalog, usually imported from a DBC file ([07 § 7.10](07-editor-ux.md#710-data-panel)), and fields can take their value from a signal:

```json
{
  "format": "hmicraft.data",
  "formatVersion": 1,
  "id": "ds_vehicle01",
  "name": "vehicle",
  "fields": {
    "speed": { "kind": "signal", "type": "number", "wave": "sine", "min": 0, "max": 180, "periodMs": 20000,
               "can": { "message": "VehicleStatus", "signal": "VehSpd" } },
    "gear":  { "kind": "value", "type": "string", "value": "P",
               "can": { "message": "VehicleStatus", "signal": "Gear" } }
  },
  "can": {
    "catalog": "vehicle.dbc",
    "messages": [
      { "name": "VehicleStatus", "id": 291, "length": 8, "cycleMs": 100, "timeoutMs": 1000,
        "signals": [
          { "name": "VehSpd", "start": 0, "length": 16, "factor": 0.01, "unit": "km/h", "max": 655.35 },
          { "name": "Gear", "start": 16, "length": 3, "values": { "0": "P", "1": "R", "2": "N", "3": "D" } }
        ] }
    ]
  }
}
```

| Part | Fields (default) |
|---|---|
| `can` (document) | `messages` (required), `catalog` (the file it was imported from, for updates; informative) |
| Message | `name` (required, unique in the document), `id` (required: 0–0x7FF, or 0–0x1FFFFFFF when `extended`), `extended` (`false`), `fd` (`false`: CAN FD, up to 64 bytes), `length` (`8`: bytes, 0–8, or a CAN FD length up to 64), `cycleMs` (`100`: how often the simulated bus sends it; `0`: only when written), `timeoutMs` (`0`: after this long without a frame its fields have no value, `null`; `0`: the last values stay), `signals` (required) |
| Signal | `name` (required, unique in the message), `start` (required: the start bit as a DBC numbers it), `length` (required: 1–64 bits), `byteOrder` (`little` \| `big`, DBC `@1` and `@0`; default `little`), `signed` (`false`), `valueType` (`integer` \| `float32` \| `float64`, default `integer`), `factor` (`1`), `offset` (`0`), `min`, `max`, `unit`, `values` (raw value → name), `multiplexer` (`true`: this signal says which multiplexed signals the frame carries), `multiplexValue` (the multiplexer's value for which this signal is in the frame) |
| `can` (field) | `{ "message", "signal" }`: the signal of this document that gives the field its value. Allowed on `value` fields of type number, integer, boolean or string, and on `signal` and `sequence` fields; those keep their own kind for the simulated bus |

How frames turn into values and back is in [05 § 5.9.1](05-runtime-semantics.md#591-can-signals-p1).

## 2.14 3D scenes

### 2.14.1 Scene document

```json
{
  "format": "hmicraft.scene3d",
  "formatVersion": 2,
  "id": "s3d_Car00001",
  "name": "Car",
  "params": { "paint": { "type": "color", "default": "#B01E23FF" } },
  "root": {
    "id": "n_scene", "type": "scene", "name": "scene",
    "props": { "envMap": "ast_studioHdr1", "envIntensity": 1, "background": "transparent" },
    "children": [
      { "id": "n_car", "type": "model", "name": "car",
        "props": { "asset": "ast_carGlb001", "material.Paint.baseColor": {"$bind": "param.paint"} } },
      { "id": "n_cam", "type": "camera", "name": "mainCam",
        "props": { "position": [4.2, 1.4, 5.0], "target": [0, 0.6, 0], "fov": 35 },
        "behaviors": { "orbit": { "minDistance": 3, "maxDistance": 9, "minPolar": 10, "maxPolar": 85 } } },
      { "id": "n_sun", "type": "light", "name": "sun",
        "props": { "kind": "directional", "rotation": [-50, 30, 0], "intensity": 2.5 } }
    ]
  },
  "events": [ ],
  "stateGroups": [ ],
  "animations": [ ],
  "triggers": [ ]
}
```

Scenes have params, events, state groups, animations and triggers, exactly like components. Every `viewport3d` creates its own scene instance.

### 2.14.2 3D node types and props

Common props for all 3D nodes: `position` (vec3, `[0,0,0]`), `rotation` (vec3 degrees, `[0,0,0]`), `scale` (vec3, `[1,1,1]`), `visible` (boolean, `true`).

| Type | Props (default) |
|---|---|
| `scene` (root only) | `envMap` (assetRef\|null), `envIntensity` (1), `envRotation` (0, degrees around Y), `background` (`transparent`\|`color`\|`environment`, default `color`; an orthographic camera sees no environment, as all its rays are parallel), `backgroundColor` (`"#202124FF"`), `backgroundBlur` (0–1, 0), `shadowCatcher` (0–1, 0, P1: opacity of shadows on an invisible ground plane at y = 0; over a transparent background they darken the 2D content behind). No transform props. |
| `group3d` | Common props only |
| `model` | `asset` (assetRef), `castShadow` (false, P1), `receiveShadow` (false, P1; unlit glTF materials neither cast nor receive), material overrides, part overrides (below) |
| `camera` | `projection` (`perspective`\|`orthographic`, default `perspective`), `fov` (45, vertical degrees), `near` (0.1), `far` (1000), `orthoHeight` (10), `target` (vec3\|null, default `null`; in the camera's parent space; when set, the camera looks at it and `rotation` is ignored) |
| `light` | `kind` (`directional`\|`point`\|`spot`\|`ambient`, default `directional`), `color` (`#FFFFFFFF`), `intensity` (1), `range` (0 = infinite), `spotAngle` (30, the full cone angle in degrees), `penumbra` (0.2), `castShadow` (false, P1; directional only, one per scene), `shadowMapSize` (2048, 256–4096, rounded down to a power of two), `shadowBias` (−0.0005), `shadowNormalBias` (0.02 m), `shadowExtent` (null: fit the shadow map to the casters at every draw; a number: a square of that many metres centred on the light). Directional lights and spotlights shine from the node along its −Z axis (scenes of format 2, [04 § 4.5](04-project-format.md#45-versioning-and-migration)); `rotation` aims them |

**Material overrides** on `model` use the prop key `material.<glTF material name>.<param>`:

| Param | Type |
|---|---|
| `baseColor` | color |
| `baseColorMap` | assetRef (image) \| null; also for materials without lighting |
| `metallic`, `roughness` | number 0–1 |
| `emissive` | color |
| `emissiveIntensity` | number |
| `opacity` | number 0–1 |
| `alphaMode` | enum `opaque` `blend` `mask` |

**Part overrides** on `model` use `part.<glTF node name>.<prop>`. `visible` is P0; `position`, `rotation` and `scale` are P1. Unlike scene-node props, part overrides act **relative** to the glTF node's own transform: `position` is an offset added in the parent's space, `rotation` is applied after the node's own (local frame, XYZ Euler degrees), and `scale` multiplies per axis.

**Drawing order.** Opaque parts are drawn first, then see-through ones from far to near. Layers that lie in one plane (a road, its lines, a shadow on it) need an order of their own: a number `drawOrder` in the `extras` of their glTF node, lower ones first, 0 for everything without it.

Override keys address names inside the glTF. If the asset no longer contains that name, a Problem is reported and the override is ignored; at runtime every override key the document uses (also in states that are not current) is checked once the model loads, and a missing name is logged once (`model.unknownMaterial`, `model.unknownPart`).

- **Defaults.** An override key's default value is the glTF material's (or node's) own value once the model has loaded, so a transition to an override starts from the glTF value.
- **`part.<node>.visible`** switches when its transition starts; the "`visible` switches at the end" rule of [05 § 5.5](05-runtime-semantics.md#55-state-transitions) applies only to a node's own `visible`.
- **Cameras.** A viewport whose `camera` names no camera logs a warning and uses the first camera; a scene without cameras is viewed from (0, 2, 8) looking at the origin with a 45° field of view.

### 2.14.3 3D behaviors

| Behavior | On | Priority | Config |
|---|---|---|---|
| `orbit` | camera | P1 | `minDistance`, `maxDistance`, `minPolar`, `maxPolar` (degrees from +Y), `minAzimuth`, `maxAzimuth` (degrees, 0 = +Z; null = no limit), `enablePan` (false; pans with two fingers, the secondary or middle mouse button, or a primary drag with Shift/Ctrl/Meta, 1:1 without inertia), `autoRotateSpeed` (0; 1 = one turn per 60 s), `inertia` (true). Orbits around `target` in the camera's parent space; a camera without a target orbits the origin. In Play only. |
| `pickable` | model | P1 | `longPressMs` (500). Emits `press`, `release`, `click`, `longPress`, `cancel` from taps on the model. Implied by a press trigger on the model or on a `group3d`/scene above it. Payload: `x`, `y` (viewport px), `node`, `part` (name of the hit glTF node), `point` (world metres), `distance` (from the camera). |

## 2.15 Device profiles

Device profiles are defined in `project.hmc.json`. A project has at least one profile. Profile ids are fixed once created (new ones are named `dev_<camelCaseName>`); removing the active profile activates the first remaining one. Empty or absent `limits` means no budget checks. A profile looks like this:

```json
{
  "id": "dev_center",
  "name": "Center display",
  "width": 1920, "height": 1080, "dpr": 1,
  "class": "embedded",
  "limits": { "maxTextureSize": 4096, "textureMemoryMB": 256, "maxTriangles": 300000, "maxViewports3d": 2 }
}
```

- `class` is one of `embedded`, `desktop`, `android`, `web`.
- The active profile sets the root screen size in Design and Play modes, the preview frame, and the budgets used by lint rules ([07 § 7.9](07-editor-ux.md#79-problems-and-linting)).
- Expressions can read `screen.width`, `screen.height`, `device.id` and `device.class`. This lets one project adapt to several profiles.
