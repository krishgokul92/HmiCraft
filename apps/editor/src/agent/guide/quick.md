# Expressions and behavior on one page

Enough for most work. The full rules are in `expressions` and `behavior`, by section.

## Expressions

JavaScript-like: `+ - * / %`, `== != < <= > >=`, `&& || !`, `a ? b : c`, `??` for a missing value, `[1, 2]`, `{a: 1}`, `'text'`, `list[0]`, `obj.field`. Angles are degrees. A result of the wrong type is an error, and dividing by null too.

What can be read: `data.<source>.<field>`, `param.<name>`, `state.<group>`, `theme`, `locale`, `nodes.<name>.<prop>`, `self`, `parent` (props as shown in the last frame, also `layoutWidth`, `layoutHeight`, `pressed`), `item` and `index` in a repeater, `event` in a trigger, `time.ms` (since the start, every frame), `time.now` (clock, every second), `screen.width`, `device.id`. Not tokens.

- Numbers: `abs sign floor ceil trunc sqrt exp log round min max clamp pow sin cos tan atan2 lerp mapRange smoothstep random`. `mapRange(v, 0, 240, -120, 120, true)` maps and clamps.
- Texts: `fixed(x, 1)` for a fixed number of decimals, `formatNumber str pad format upper lower len substr contains join t formatTime formatDuration`. `formatTime(time.now, 'HH:mm')`, 12 hours: `'h:mm A'`.
- Colors: `mix(c1, c2, t) withAlpha lighten darken rgba`.
- Lists and objects: `count at first last slice indexOf sum avg get has range`.
- `coalesce typeOf`.

A binding may return a whole gradient, so light can move with a value: `{"$bind": "{type: 'linear', angle: 0, stops: [{at: 0, color: '#FF6A2A00'}, {at: param.load, color: '#FFF2E0FF'}, {at: min(1, param.load + 0.02), color: '#FF6A2A00'}]}"}`.

The same shape several times, such as a ridge as fill, as light and as a shade: write its path once and bind the others to it, `"d": {"$bind": "nodes.ridge.d"}`.

To fade between two color worlds (engine on or off, warm or cool), do not write every gradient twice. Make two groups with the same shapes, each in its own colors, and fade their `opacity` with a state group or with `smoothMs`; or bind a share and use `mix('#FF8A4C', '#4FC3FF', data.car.electric)` in the stops.

Speed, power and other signals that belong together: `signal` fields with the same `periodMs` and a `phase` (0–1) that shifts them, e.g. speed `sine` with phase 0 and power with phase 0.25, which is high while the speed rises. They run on every display without a timer.

`smoothMs` eases a number, color or gradient prop, not a text and not a param. For a number in a text that should run instead of jump, let an unseen node ease it and read that: `"width": {"$bind": "param.speed", "smoothMs": 400}` on a rect `speedEase` with opacity 0, and `fixed(nodes.speedEase.width, 0)` in the text.

## Triggers

`{"on": …, "when"?: "<expression>", "do": […]}`.

- On nodes: `press release click longPress` (needs `behaviors: {"pressable": {}}`), `dragStart drag dragEnd valueChanged` (`draggable`), `scroll` (`scrollable`), `swipe`, and the events of an instance's component.
- On documents: `created`, `pageEnter pageShown pageExit`, `timer`, `dataChanged` (`path`), `keyDown keyUp` (`key`), `stateEntered stateExited`, `animationEnd`, `themeChanged localeChanged`, `overlayClosed`.

## Actions

- `setData {path, value, op?}` with `op`: `set`, `increment`, `toggle`, `push`, `removeAt`.
- `setState {group, state, target?}`, `cycleState {group}`, `setProperty {target, prop, value, transition?}`, `resetProperty`.
- `navigate {to, host?, params?, mode?, transition?}`, `back`, `openOverlay {component, params?, position?, modal?, autoCloseMs?}`, `closeOverlay {id?, result?}`.
- `playAnimation {animation}`, `stopAnimation` (with `fadeInMs`/`fadeOutMs` on the animation they blend, see `motion`), `startTimer {name, delayMs, repeat?}`, `stopTimer`, `wait {ms}`, `if {when, then, else?}`, `emit {event, args?}`, `setTheme`, `setLocale`, `log`.

Transitions of pages: `none fade slideLeft slideRight slideUp slideDown push cover reveal scale`.

## Data

`value`, `signal` (made by a wave) and `sequence` (a CSV column over time) fields. Only `value` fields can be written. Give a `sequence` a `designValue`: it also stands in until the file is loaded.

In a car nothing simulates: a `signal` and a `sequence` have no value until the first frame, and a field whose CAN message stopped has none again. Say in `fallback` what shows then: `--` in a text (`-- km/h`), the start of the scale for a needle, an arc or a bar, `false` or 0 for a warning. Never a number that looks real. A param passes the gap on: give its binding no `fallback`, and those inside the component one.

## Easings

`linear`, `easeInQuad` … `easeInOutCubic`, `easeOutBack`, also `{"cubicBezier": [x1, y1, x2, y2]}` and `{"spring": {…}}`.
