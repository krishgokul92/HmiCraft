# 3. Behavior model

This chapter defines how prototypes **react**: events, triggers, actions, state groups, animations, navigation and overlays. Exact timing and precedence are in [05-runtime-semantics.md](05-runtime-semantics.md).

## 3.1 Events

| Event | Raised by | Payload (`event.*`) | Priority |
|---|---|---|---|
| `press`, `release`, `click`, `longPress`, `cancel` | `pressable` node (explicit or implied by a pointer trigger, [02 § 2.8.1](02-data-model.md#281-pressable)); `pickable` model (P1) | `x`, `y` (node-local px; for 3D, viewport px); for 3D also `node`, `part`, `point` (world metres) and `distance` (P1) | P0 |
| `hoverEnter`, `hoverLeave` | `pressable` node, desktop pointers | — | P1 |
| `swipe` | `pressable` with `"swipe": true` | `direction` (`left` `right` `up` `down`), `velocity` | P1 |
| `dragStart`, `drag`, `dragEnd` | `draggable` | `x`, `y`, `dx`, `dy` | P0 |
| `valueChanged` | `draggable` in value mode | `value` | P0 |
| `scroll`, `scrollEnd` | `scrollable` | `scrollX`, `scrollY` | P0 |
| `focusIn`, `focusOut` | `focusable` | — | P1 |
| *custom* (e.g. `activated`) | `emit` action inside a component or scene | declared `args` | P0 |
| `created` | Host document instance (doc-level) | — | P0 |
| `pageEnter`, `pageShown`, `pageExit` | Screen instance (doc-level) | `from`/`to` (screen ids), `params` | P0 |
| `timer` | Timer started in this document (doc-level) | `name` | P0 |
| `dataChanged` | Data tree (doc-level) | `path`, `value`, `previous` | P0 |
| `keyDown`, `keyUp` | Keyboard or hardware keys (doc-level) | `key` (DOM `KeyboardEvent.key` names), `repeat` | P0 |
| `stateEntered`, `stateExited` | State group in this document (doc-level) | `group`, `state` | P0 |
| `animationEnd` | Animation in this document (doc-level) | `animation`, `stopped` (bool) | P0 |
| `themeChanged`, `localeChanged` | Project (doc-level) | `theme` / `locale` | P0 |
| `overlayClosed` | Overlay opened from this document (doc-level) | `id`, `result` | P0 |

**Node events** (the pointer, drag, scroll, focus and custom groups) start at a node and **bubble**. **Doc-level events** go to the triggers on a host document instance (the `triggers` array at the top of the document).

## 3.2 Triggers

```json
"triggers": [
  {
    "on": "click",
    "when": "data.vehicle.gear == 'P'",
    "do": [
      { "action": "navigate", "to": "scr_settings", "transition": { "kind": "slideLeft" } }
    ],
    "bubble": false
  },
  { "on": "dataChanged", "path": "data.vehicle.gear", "do": [ { "action": "log", "message": {"$bind": "'gear → ' + event.value"} } ] },
  { "on": "keyDown", "key": "ArrowRight", "do": [ { "action": "cycleState", "group": "tab" } ] }
]
```

| Field | Required | Notes |
|---|---|---|
| `on` | yes | Event name |
| `when` | no | Expression; the trigger only runs if it is truthy. `event` is in scope. |
| `do` | yes | Action list, run in order |
| `bubble` | no | Default `false`. See bubbling rules below. |
| Filters | no | `path` (dataChanged; matching rule in [05 § 5.9](05-runtime-semantics.md#59-data-simulation)), `key` (key events), `group`/`state` (state events), `timer` (timer), `animation` (animationEnd) |

**Bubbling.** A node event starts at the target node. It then walks up the ancestors, crossing out of component instances, repeaters, navigator nodes and viewports into the parent document.

- The first node with a matching trigger (`on` and filters match, and `when` is truthy) **handles** the event and runs its actions. The walk stops there, unless that trigger has `"bubble": true`.
- On a node with several matching triggers, all of them run, in order.
- When an event bubbles out of a repeater item, the repeater adds `event.item` and `event.index`.
- Custom events raised by `emit` start at the **instance node** in the parent document, not inside the component.

## 3.3 Actions

Action arguments may be any value kind ([02 § 2.3](02-data-model.md#23-value-kinds)). They are evaluated **when the action runs**, with `event` in scope. Any action may carry `"disabled": true`, which makes the runtime skip it. The editor uses this to switch actions off temporarily.

**Targets.** `target` is a node path. It is a node id in the current document, or an `instance`/`viewport3d` node id followed by `/` and an inner node id, to reach into a placed document (e.g. `n_viewport/n_car`). Reaching into a placed document is allowed for actions only. The editor marks it with a warning icon, because it breaks encapsulation.

**Navigators.** `navigate` and `back` take an optional `host`:

- omitted: the **current navigator**, i.e. the navigator showing the nearest enclosing screen of the trigger's document (for overlays: the root navigator),
- `"root"`: the root navigator,
- a node path to a `navigator`: that host's navigator.

So a screen shown inside a navigator node navigates within that host by default.

**Runtime values.** `setProperty` stores the **evaluated** value in L2. A `$token` or `$bind` in `value` is resolved once, when the action runs, and does not stay live.

**Raw expressions.** `if.when`, like trigger `when` and state `auto[].when`, is a **raw expression string**, not a value kind.

| Action | Arguments | Effect | Priority |
|---|---|---|---|
| `setState` | `group`, `state`, `target?` | Switch a state group. `target` = instance/viewport node whose document owns the group; omitted = current document. Ignored (with a warning) if the group has auto rules. | P0 |
| `cycleState` | `group`, `target?`, `reverse?` | Move to the next (or previous) state in declaration order, wrapping around | P0 |
| `setProperty` | `target`, `prop`, `value`, `transition?` | Write the prop's runtime layer ([05 § 5.2](05-runtime-semantics.md#52-property-resolution)). Optional `transition: {durationMs, easing}`. | P0 |
| `resetProperty` | `target`, `prop`, `transition?` | Clear the runtime layer for that prop | P0 |
| `setData` | `path`, `value?`, `op?` | `op`: `set` (default), `increment` (adds `value`, default 1), `toggle`, `push` (append `value`), `removeAt` (`value` = index). Only `value`-kind fields are writable. | P0 |
| `navigate` | `to`, `params?`, `host?`, `mode?`, `transition?` | Show a screen on `host` (see Navigators above). `mode`: `push` (default), `replace`, `reset`. | P0 |
| `back` | `host?`, `transition?`, `toRoot?` | Pop the navigator. Uses the reverse of the push transition unless one is given. At depth 1, does nothing and logs a warning. | P0 |
| `openOverlay` | `component`, `params?`, `id?`, `modal?`, `dismissOnBackdrop?`, `backdrop?`, `position?`, `transition?`, `autoCloseMs?` | Show a component above everything. See §3.7. | P0 |
| `closeOverlay` | `id?`, `result?` | Close the overlay with `id`; omitted = top-most. Inside an overlay's own component, `"id": "self"` closes that overlay. | P0 |
| `playAnimation` | `animation`, `target?`, `speed?`, `from?`, `direction?`, `loop?` | Start an animation of the current document (or of `target`'s document). `from`: `start` (default), `current`, or a number of ms. `direction`: `forward`/`reverse`. | P0 |
| `stopAnimation` | `animation`, `target?`, `fill?` | Stop it. `fill` overrides the animation's own fill setting. | P0 |
| `pauseAnimation`, `resumeAnimation` | `animation`, `target?` | | P0 |
| `playClip` | `target` (a model), `clip`, `loop?`, `speed?`, `fadeMs?`, `direction?`, `clampWhenFinished?` | Play a glTF animation clip. `loop`: `none` (default), `loop`, `pingpong`. `clampWhenFinished` defaults to true. | P0 |
| `stopClip` | `target`, `clip?`, `fadeMs?` | | P0 |
| `setTheme` | `theme` | | P0 |
| `setLocale` | `locale` | | P0 |
| `startTimer` | `name`, `delayMs`, `repeat?` | Fire the doc-level `timer` event after the delay (repeatedly if `repeat`). Restarting a running timer resets it. | P0 |
| `stopTimer` | `name` | | P0 |
| `wait` | `ms` | Pause the **rest of this action list** for `ms` | P0 |
| `if` | `when`, `then`, `else?` | Conditional sub-lists | P0 |
| `emit` | `event`, `args?` | Raise a custom event declared by this component or scene | P0 |
| `log` | `message`, `level?` | Write to the Play-mode Console (`info` or `warn`) | P0 |
| `focus` | `target` | Move focus to a focusable node | P1 |
| `await` flag | on `navigate`, `playAnimation`, `playClip`, `openOverlay` | `"await": true` holds the rest of the list until the transition, animation or clip is over, or the overlay is closed ([05 § 5.13](05-runtime-semantics.md#513-action-execution)) | P1 |

### Example: list item → detail screen

```json
{ "on": "selected", "do": [
  { "action": "setData", "path": "data.media.currentIndex", "value": {"$bind": "event.index"} },
  { "action": "navigate", "to": "scr_nowPlaying", "params": { "trackIndex": {"$bind": "event.index"} },
    "transition": { "kind": "push", "durationMs": 350 } }
] }
```

## 3.4 State groups

A state group is a set of mutually exclusive named states. Each state overrides props on nodes in the same document. Documents can have any number of groups, and groups are independent of each other.

```json
"stateGroups": [
  {
    "id": "sg_speedMode",
    "name": "speedMode",
    "initial": "normal",
    "states": [
      { "name": "normal", "overrides": [] },
      { "name": "warning", "overrides": [
        { "target": "n_valueArc", "prop": "color", "value": "#FF3B30FF" },
        { "target": "n_speedText", "prop": "fontWeight", "value": 700 },
        { "target": "n_badge", "param": "variant", "value": "danger" }
      ] }
    ],
    "transition": { "durationMs": 250, "easing": "easeOutCubic" },
    "transitions": [ { "from": "warning", "to": "*", "durationMs": 600, "easing": "easeInOutQuad", "delayMs": 0 } ],
    "auto": [ { "when": "data.vehicle.speed > 120", "state": "warning" } ],
    "autoElse": "normal"
  }
]
```

| Field | Notes |
|---|---|
| `name` | Unique in the document; identifier. Read in expressions as `state.<name>` (gives the current state name). |
| `initial` | State on instance creation |
| `states[].overrides[]` | `target` (node id in this document) plus either `prop` or `param` (for `instance`/`viewport3d` targets), and `value` (any value kind) |
| `transition` | Default for all state changes in this group. Only state transitions have `delayMs`; page and property transitions don't. Default `{ "durationMs": 0 }`. Missing fields in any state transition object default to `durationMs: 0`, `easing: "easeInOutCubic"`, `delayMs: 0`. |
| `transitions[]` | Specific `from`→`to` pairs. `"*"` is a wildcard. The first match wins. |
| `auto` / `autoElse` | **Automatic group.** The rules are evaluated continuously in order. The first truthy `when` selects the state; if none are truthy, `autoElse` applies (default `initial`). `setState`/`cycleState` on an automatic group are ignored. |

- **Several groups overriding the same prop.** The group declared later in `stateGroups` wins. The editor lists groups in this priority order and lets the user reorder them.
- **Per-state enter/exit actions** are expressed as doc-level `stateEntered`/`stateExited` triggers. The States panel offers "On enter…" and "On exit…" shortcuts that create them.
- **Deleting a node** (or ungrouping a group) deletes the overrides that target it, and its animation tracks (§3.5), in the same undo step. An override whose target is missing for another reason (for example a hand-edited file) is reported, with the quick fix *Remove dangling override*.

## 3.5 Animations

Keyframe animations belong to a host document and may target any node in it.

```json
"animations": [
  {
    "name": "introSweep",
    "durationMs": 1400,
    "loop": "none",
    "repeat": 1,
    "autoplay": true,
    "fill": "commit",
    "tracks": [
      { "target": "n_valueArc", "prop": "endAngle",
        "keys": [ { "t": 0, "v": -135, "easing": "easeInOutCubic" }, { "t": 700, "v": 135, "easing": "easeInOutCubic" }, { "t": 1400, "v": -135 } ] },
      { "target": "n_logo", "prop": "opacity",
        "keys": [ { "t": 1000, "v": 0 } ] }
    ]
  }
]
```

| Field | Default | Notes |
|---|---|---|
| `name` | — | Unique in the document |
| `durationMs` | — | Can be longer than the last key; after the last key the value holds. `0` ends at once, even when looping. |
| `loop` | `none` | `none`, `loop`, `pingpong` |
| `repeat` | `0` | Number of cycles when `loop` ≠ `none`; `0` = infinite. Ignored for `loop: none`. |
| `autoplay` | `false` | Start when the host instance is created |
| `fill` | `commit` | On natural end: `commit` writes the final values into the runtime layer, so they persist but states can still override them. **Exception:** props whose authored value is a `$bind` are never committed; they return to their binding. `release` drops all values, and the props return to their underlying values. |
| `layer` | — | P1. Name of the animation layer it plays in (see below). Without one it plays below all layers. |
| `fadeInMs` | `0` | P1. Blends in over this time when it starts |
| `fadeOutMs` | `0` | P1. Blends out over this time when it ends or is stopped |
| `tracks[].keys[]` | — | `t` (ms), `v` (literal, `$token` or `$t`, which follow theme, token, locale and string changes; `$bind` is evaluated once at play start), `easing` (governs the segment **from this key to the next**; default `linear`) |

If a track's first key has `t > 0`, the segment before it interpolates from the prop's displayed value at play start, eased by the track's optional `leadEasing` (default `linear`). "Animate from wherever it is now" needs no extra configuration.

**Moving along a line:** give the node a motion guide and animate its `guideProgress` ([02 § 2.6.1](02-data-model.md#261-common-2d-props)). The same prop can be bound to data or overridden by a state, so a marker can follow a curved gauge, a route or an orbit without keyframes.

### Animation layers (P1)

Animations that move the same props can run at once and blend. A document lists its layers **bottom to top**:

```json
"animationLayers": [
  { "name": "sport", "weight": { "$bind": "state.driveMode == 'sport' ? 1 : 0", "smoothMs": 400 } },
  { "name": "shake", "blend": "add" }
]
```

| Field | Default | Notes |
|---|---|---|
| `name` | — | Unique in the document; named by `animations[].layer` |
| `blend` | `override` | `override`: the layer's animations replace what is below them, as far as the weight goes. `add`: they add what they changed since their first key, so one shake or nudge works on top of any other movement. |
| `weight` | `1` | 0–1, or a `$bind` (read while animations play in the layer; `smoothMs` eases its changes). 0 = the layer does not show. |

- Animations without a `layer` play below all layers. Within a layer the most recently started animation is on top.
- `add` works on numbers, sizes, vectors, corners and insets. Other props (colors, texts, switches) are replaced as in `override`.
- `fadeInMs` and `fadeOutMs` ease with `easeInOutCubic`. An animation with `fadeInMs` blends over what is shown, also over another animation, which makes a **crossfade**. `animationEnd` is raised when the animation ends, before it blends out.
- The exact rules are in [05 § 5.6](05-runtime-semantics.md#56-animations).

**3D:** tracks may target 3D node props and material/part override keys (e.g. `"prop": "material.Paint.baseColor"`). glTF clips are separate and played with `playClip`.

A track is identified by its `target` and `prop`; keys are kept sorted by `t`, with at most one key per time. Instance and scene params are not animatable (animate the component's own nodes instead). Validation ([04 § 4.6](04-project-format.md#46-validation)) reports:

| Code | Severity | Problem |
|---|---|---|
| `anim.duplicateName` | error | Two animations of a document share a name |
| `anim.unknownTarget` | error | A track targets a node that is not in the document |
| `anim.unknownProp` | error | A track's prop does not exist on the target's node type |
| `anim.duplicateTrack` | warning | Two tracks of an animation have the same target and prop |
| `anim.keysUnsorted` | error | A track's keys are not in time order |
| `anim.duplicateKeyTime` | error | Two keys of a track have the same time |
| `anim.keyAfterEnd` | warning | A key lies after `durationMs` (it is never reached) |
| `anim.valueType` | error | A key value does not fit the prop's type |
| `anim.unknownAnimation` | error | `playAnimation`, `stopAnimation`, `pauseAnimation` or `resumeAnimation` names an animation that does not exist in the document it resolves to |
| `anim.unknownEndFilter` | warning | An `animationEnd` trigger filters on an animation that does not exist |
| `anim.unknownLayer` | error | An animation names a layer the document does not have |
| `anim.addReplaces` | info | A track in an `add` layer animates a prop that cannot be added, so it replaces it |
| `anim.unusedLayer` | info | No animation plays in a layer |
| `anim.unknownTransitionAnimation` | error | A `custom` transition's `outAnimation` or `inAnimation` does not exist in its screen |

### Easing

`linear`; `easeIn`/`easeOut`/`easeInOut` combined with `Sine`, `Quad`, `Cubic`, `Quart`, `Expo`, `Back`, `Elastic` or `Bounce` (e.g. `easeOutBack`); `stepStart`, `stepEnd`; `{ "cubicBezier": [x1, y1, x2, y2] }`. P1: `{ "spring": { "stiffness": 170, "damping": 26, "mass": 1 } }`, where duration comes from the spring.

### Spring timing (P1)

The spring is a damped oscillator in seconds (missing or invalid fields default to stiffness 170, damping 26, mass 1). Its duration is its settle time: the first whole ms after which |1 − x| stays below 0.001, capped at 10 s (an undamped spring is cut there and lands on the target); the defaults settle in 702 ms. State, property, page and overlay transitions with a spring easing (also one inherited from a default) last the settle time: their `durationMs` is ignored, `delayMs` still applies, and `custom` page transitions are unaffected. In keyframe animations a key or lead segment keeps the length its keys give it, and the spring curve is stretched to fit.

## 3.6 Navigation

- The **root navigator** fills the device screen and starts at `project.startScreen`.
- Each `navigator` node owns a **nested navigator** that starts at its `initialScreen`.
- Each navigator has a **stack**. `push` adds a screen, `replace` swaps the top screen, `reset` clears the stack to one screen, and `back` pops.
- **Screen params.** Screens can declare `params` like components. `navigate.params` fills them, and the screen reads them as `param.<name>`.

### Transitions

```json
{ "kind": "slideLeft", "durationMs": 300, "easing": "easeInOutCubic" }
```

| `kind` | Effect (incoming / outgoing) |
|---|---|
| `none` | Instant |
| `fade` | Cross-fade |
| `slideLeft`, `slideRight`, `slideUp`, `slideDown` | Both move together in the named direction |
| `push` | Incoming slides in from the right over outgoing, which shifts 30% left and dims to 85% |
| `cover` / `reveal` | Incoming slides over a static outgoing / outgoing slides away to reveal a static incoming |
| `scale` | Incoming scales 0.92→1 and fades in; outgoing fades out |
| `custom` | `outAnimation` and `inAnimation` name animations defined in the outgoing and incoming screen documents (see below) |

Default: `{ "kind": "fade", "durationMs": 250, "easing": "easeInOutCubic" }`, overridable as `project.settings.defaultPageTransition` (any kind except `custom`). A transition object with missing fields (e.g. `{ "kind": "slideLeft" }`) takes them from that default. `back` without its own `transition` plays the transition that pushed the current screen backwards, with the same roles and paint order. With its own `transition`, `back` plays it forward, with the revealed screen as the incoming one.

- **Drawing only.** A page transition moves, scales (around the page's center) and fades the two pages as they are drawn. Layout and displayed values don't change, but world boxes and hit testing follow the drawn position.
- **Paint order.** The incoming page is drawn on top, except for `reveal`. `cover` slides the incoming page in from the right.
- **`custom`.** At least one of `outAnimation`/`inAnimation` must be named, and every named one must exist; otherwise the change is instant with a `nav.transitionUnsupported` warning. The duration is the `durationMs` of that transition object, else the longer of the two animations (the project and built-in defaults do not apply here). The animations play in real time with no easing or looping of the transition itself: a shorter one holds its end, a longer one is cut. The pages are not moved or faded otherwise; the incoming page is drawn on top. Both animations are released at the end without `animationEnd`, and `back` plays them backwards. Overlays do not support `custom` (instant, with the warning).
- **Unknown kinds** show the change at once and log `nav.transitionUnsupported`.

**Hardware back (P1).** The `Escape` key, or the Android back button in device preview (sent as the key `GoBack`), runs `back` on the shown navigator that most recently navigated (with `navigate` or `back`) and can still go back; navigators at depth 1 are skipped. It applies only when no `keyDown` trigger matched the key, does nothing while a modal overlay is open, and logs nothing when no navigator can go back. The device page traps the browser's back navigation with one history entry, after the first user gesture.

Lifecycle order is defined in [05 § 5.8](05-runtime-semantics.md#58-navigation).

## 3.7 Overlays

Overlays are component instances on an overlay stack above all navigators. They are used for dialogs, toasts and popups.

| `openOverlay` option | Default | Notes |
|---|---|---|
| `id` | auto (`overlay1`, `overlay2`, …) | Name to close it by. Opening an id that is already open replaces it, without `overlayClosed` for the old one. |
| `params` | `{}` | Component params |
| `modal` | `true` | Blocks input to everything below |
| `backdrop` | `"#00000066"` if modal, else `null` | Full-screen color (or color token) behind the overlay |
| `dismissOnBackdrop` | `true` | Tapping the backdrop closes it with `result: null` |
| `position` | `"center"` | `center`; `top` or `bottom`: flush with that screen edge and centered horizontally; or `{ "x": n, "y": n }`: the overlay's top-left corner |
| `transition` | `{ "kind": "scale", "durationMs": 200 }` | Reversed on close |
| `autoCloseMs` | `null` | Toasts: close automatically, counting from when the overlay opens |

When an overlay closes, the document that opened it receives `overlayClosed` with `id` and `result`.

- **Backdrop input.** Only a modal overlay's backdrop takes input. A tap on it (down and up within the 8 px slop, [05 § 5.7.2](05-runtime-semantics.md#572-gesture-arbitration-single-pointer)) closes the overlay with `result: null` when `dismissOnBackdrop` is on. A non-modal backdrop is drawn only: input outside the overlay reaches what is below.
- **Closing.** A closing overlay takes no input and no keys. Closing an overlay that is still opening reverses its transition from where it got to.
- **Results, not events.** An overlay's component has no instance node in any document, so an `emit` from it has nowhere to bubble and is dropped. Pass results with `closeOverlay`'s `result`.
- **Navigation.** Overlays survive navigation.
