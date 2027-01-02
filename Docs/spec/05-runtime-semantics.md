# 5. Runtime semantics

This chapter defines exactly how the player behaves. The engine's logic (`native/logic`; in the editor `packages/logic-native`) must implement it, and the conformance fixtures ([09 § 9.5](09-architecture.md#95-testing-strategy)) test it. Where this chapter is silent, the behavior is unspecified; add a rule here before relying on it.

## 5.1 Instances and lifetime

- Loading a bundle creates the **root navigator**. It instantiates `project.startScreen`.
- Instantiating a host document builds its node tree recursively: `instance` nodes instantiate components, `repeater`s instantiate their template per item, `navigator`s create nested navigators, and `viewport3d`s instantiate scenes.
- **Creation order** for one host instance:
  1. Resolve params.
  2. Build the nodes, including all nested instances.
  3. Set each state group's starting state, with no transition and no events. Manual groups use `initial`. Automatic groups evaluate their `auto` rules immediately, so a screen never visibly flips state on open.
  4. Start `autoplay` animations.
  5. Queue `created` for the whole new tree. It is dispatched in phase 6 of the current step (at load: the first step), in pre-order (parent before children), and only once the whole tree exists.
- **Autoplay** runs in Play mode only. An instance created at load starts its autoplay animations at t = 0, so their values are in place before the first `step`; an instance created during a step shows τ = 0 in that frame. Animations added by hot reload do not autoplay.
- **Screens in a navigator stack** below the top one are **inactive**:
  - they are not rendered and receive no input, keys or `dataChanged`;
  - their animations (except those driving a `custom` page transition), timers and waits are paused, and resume with the time they had left;
  - state and property transitions that are already running finish;
  - their bindings are re-evaluated when they become active again.

  During a page transition both screens are active.
- **Destroying** an instance cancels its timers, pending waits, animations and transitions (no events, no commit), and destroys its sub-instances innermost-first. Runtime-layer values (§5.2) are lost.

## 5.2 Property resolution

Each prop's **effective value** comes from the highest layer that has a value:

| Layer | Source | Notes |
|---|---|---|
| L4 | Active animations | Blended by animation layer and start order (§5.6). Without layers and fades: the most recently started animation that has a track for the prop wins. |
| L3 | State overrides | Only the current state of each group. Later groups in `stateGroups` win. |
| L2 | Runtime value | Written by `setProperty`, by `draggable`/`scrollable`, by an `orbit` camera (P1, see below), and by an animation ending with `fill: commit`. Cleared by `resetProperty`. Always an evaluated literal, never a live token or binding. |
| L1 | Authored value | Literal, `$token`, `$t` or `$bind` from the document. A `$bind` in error yields its `fallback`, or else see *Without a value* below. |
| L0 | Type default | From `props.json` ([04 § 4.7](04-project-format.md#47-schemas)) |

**Without a value.** A data value can be missing (`null`): the car has not sent it yet, or its CAN message stays away (§5.9). A calculation or a comparison with `null` is an error, and so is `null` for a prop that is neither a text nor a yes/no. What a binding then shows:

| Binding on | With `fallback` | Without |
|---|---|---|
| `visible`, also of a part of a 3D model | the `fallback` | `false`: a condition that cannot be decided is not met, so a warning does not show by accident |
| a text whose result is `null` (no error) | the `fallback` | an empty text |
| a yes/no whose result is `null` (no error) | the `fallback` | `false` |
| an arg of `$t` | the `fallback` | `--` |
| a param of an instance, of a viewport's scene or of a repeater's item | the `fallback` | `null` ([02 § 2.9](02-data-model.md#29-components)) |
| any other prop | the `fallback` | the type default (L0). For `opacity` that is 1 and for `endAngle` 360, which look like a value: the editor warns and offers a `fallback` ([07 § 7.9](07-editor-ux.md#79-problems-and-linting)) |

**Displayed value vs. target value.** The *target* is the effective value of L0–L3. The *displayed* value is what is rendered. They differ only while a **prop transition** is running. A prop transition starts when the target changes because of:

- a state change (using the group's transition settings),
- `setProperty`/`resetProperty` with a `transition`,
- a theme change (`themeTransitionMs`),
- a binding with `smoothMs` (P1: `{"$bind": "…", "smoothMs": 150}` eases every change of that binding with `easeOutCubic`). In Play mode only, for prop bindings and bindings in state overrides of props. It eases a change only when the old and new target come from the same binding; a cause with its own transition (state change, `setProperty`/`resetProperty` with a transition, theme change) wins, and switching layers (entering or leaving a state, a transition-less `setProperty`/`resetProperty`, an animation releasing the prop, the orbit hold, a hot-reload edit of the binding) is never eased. Under an animation the smoothing keeps running underneath.

All other target changes, such as a binding updating from data, apply **immediately**.

- A new transition on a prop that is already transitioning starts from the **current displayed value**, so values never jump.
- While an animation (L4) drives a prop, L4 is displayed directly. Transitions on lower layers keep running underneath and take effect when the animation releases, or show through as far as the animation blends (§5.6).
- **Orbit hold (P1).** An `orbit` camera writes `position` and `target` (and `orthoHeight` for orthographic cameras) as runtime values, which show above state overrides while the orbit holds them. The hold ends when the target of one of those props changes (a state change, a binding, a hot-reload edit) or when `setProperty`/`resetProperty` writes one of them; that change's transition then starts from the orbit pose. Starting an orbit drag freezes a running camera transition where it is. L4 animations still show on top.

**Draggable and scrollable writes.** During a drag, `value` (draggable) or `scrollX`/`scrollY` (scrollable) are written to L2.

- On `dragEnd`, if L1 for `value` is a `$bind`, L2 is cleared and the binding takes over. That makes "bind to data + `setData` on `valueChanged`" a two-way slider.
- Scroll offsets stay in L2.
- For the same reason, an animation ending with `fill: commit` **skips props whose L1 is a `$bind`**. They return to their binding instead of being frozen in L2.

## 5.3 Frame loop

The host calls `step(dt)` once per display frame. `dt` is clamped to [0, 100] ms. Virtual time `t` advances by `dt × timeScale`. The host sets `timeScale`: 0 while paused, 1 normally, and 0.1–2 for slow or fast motion in Play. All runtime time (animations, transitions, timers, waits, signals, `time.ms`) is virtual time; only `time.now` comes from the wall clock. Each step runs these phases in order:

1. **Time.** Advance `t`.
2. **Input.** Dispatch queued input (pointer, wheel, key) in arrival order. Triggers run synchronously ([§5.13](#513-action-execution)).
3. **Scheduled.** Fire due timers, resume due `wait` continuations, and deliver completion events queued by the previous step: `animationEnd` (natural end or `stopAnimation`), `pageShown`, `pageExit`, `overlayClosed`. Order: due time, then scheduling order.
4. **Data.** Apply Data-panel overrides, then queued feed messages in arrival order, then update signals and sequences to time `t`. Collect changed paths.
5. **Reactive update.** Re-evaluate dirty bindings and the auto rules of automatic state groups. State changes start prop transitions at `t`.
6. **Derived events.** Dispatch queued `created` and `pageEnter` events first, then `dataChanged`, `stateExited`, `stateEntered`, `themeChanged`, `localeChanged`, `valueChanged` and `scroll`. If their actions dirtied anything, repeat phases 5–6, up to **8 iterations**. If it still hasn't settled, log the warning "update loop did not settle" and continue.
7. **Animate.** Advance animations, prop transitions, glTF clip mixers, scroll physics and navigation/overlay transitions to `t`. Queue their completion events for phase 3 of the next step.
8. **Layout.** Re-run layout for subtrees whose layout inputs changed (§5.4).
9. **Render.** Sync changed nodes to the render backend, draw 2D, and re-render dirty 3D viewports (§5.12).

Layout results (`layoutWidth`/`layoutHeight`) that expressions read are **from the previous frame**. This prevents binding↔layout loops.

## 5.4 Layout

Layout uses untransformed boxes. `rotation` and `scale` never affect layout. Nodes with `visible: false` are excluded.

The boxes depend only on the values as they are now, not on how they came about. After a node was hidden or shown, a text or a param changed, or a node got another size or `layout`, everything lies as if the document had been like that from the start: in a stack the others move up, and a component takes its new size.

### 5.4.1 Absolute layout

Children are positioned by `x`/`y`/`width`/`height` relative to the parent, adjusted by constraints whenever the parent's **actual** size differs from its **reference** size.

- **Reference size.** For a screen root it is the screen's `designSize` (`[w, h]`, a top-level field recorded when the screen is created, default = active device profile). For a component root it is the root's authored size. For any other group it is its authored numeric size. A group sized `fill` on an axis (a component root included) uses the size it gets when its parent is at the parent's own reference size; in absolute layout that is the parent's reference size, clamped by the group's `min`/`max`, or none if the parent has none. A group with `hug` size has no reference size, and its children are not adjusted.
- **Formulas.** With parent reference width `Wr`, actual width `Wa`, `Δ = Wa − Wr`, and the child's authored `x`, `w`:

| `constraintH` | x′ | w′ |
|---|---|---|
| `left` | x | w |
| `right` | x + Δ | w |
| `leftRight` | x | w + Δ |
| `center` | x + Δ/2 | w |
| `scale` | x · Wa/Wr | w · Wa/Wr |

Vertical works the same with `constraintV` (`top`, `bottom`, `topBottom`, `center`, `scale`).

- `width: "fill"` means x′ = 0 and w′ = parent's actual width, ignoring the constraint.
- `width: "hug"` uses the measured content size as `w`.
- `min`/`max` clamp w′ and h′ last.
- **Hug groups** in absolute layout get width = max over visible children of (x′ + w′), and height likewise. The origin stays at the group's own `x`/`y`.
  - Children at negative positions extend outside the group and do not enlarge it.
  - A `fill` child is ignored when the group is measured, then sized to the group's resulting size. If every child is `fill`, the group's size is its `minWidth` × `minHeight`.

### 5.4.2 Stack layout

Stack layout follows Yoga flexbox semantics with this mapping:

| HmiCraft | Yoga |
|---|---|
| `direction` | `flexDirection` (`row` / `column`) |
| `gap`, `padding`, `alignItems`, `justifyContent`, `wrap` | same-named Yoga properties (`wrap: true` → `flexWrap: wrap`) |
| child `width`/`height` number | fixed size |
| child `hug` | `auto` (content-measured) |
| child `fill` on the main axis | `flexGrow = max(grow, 1)`, `flexBasis = 0` |
| child `fill` on the cross axis | `alignSelf = stretch` |
| child `grow`, `shrink`, `alignSelf`, `min*`, `max*` | same-named Yoga properties |

- Children's `x`, `y` and constraints are ignored in stacks.
- **`ignoreLayout`** (boolean child prop, default `false`): the child is left out of the stack and positioned absolutely by its `x`/`y` inside the stack's box. Use it for badges and overlays.
- Repeaters lay out their generated instances as stack children.
- **Against a browser's flexbox.** `native/tools/outside-check.mts` lays random stacks out with the engine and with a browser and compares every box. They agree, with two exceptions that have no outside answer:
  - A child that fills (or grows) along an axis on which its stack hugs has no size to fill. HmiCraft gives it the size of its content.
  - A `min*` or `max*` on a child that also grows, shrinks or fills along the stack: Yoga applies the limit to the child's starting size before it shares out the free space, a browser after. A `fill` child with `minWidth: 60` therefore gets 60 px plus its share of what is left, not its share with at least 60 px.

### 5.4.3 Grid layout (P1)

- Tracks are `"<px>"`, `"<n>fr"` or `"auto"`. Anything else counts as `auto` and logs one `layout.invalidTrack` warning. `gap` applies between columns and between rows; `padding` insets the tracks. Grid layout runs alongside Yoga: a grid inside a stack is measured like a leaf, and a stack inside a grid cell is laid out on its own.
- Sizing algorithm:
  1. Fixed tracks take their size.
  2. `auto` tracks take the largest size of the span-1 children in them: a numeric size, or the measured content for `hug` and `fill` children.
  3. The remaining space (after gaps and padding) is split between `fr` tracks in proportion. A grid that hugs on an axis sizes `1fr` as the largest content ÷ its fr factor, so tracks keep their proportions.
  Columns are sized first, then rows, at the children's final widths.
- **Placement.** First children with both `gridColumn` and `gridRow` (they may overlap), then children with only one of the two, then the rest, densely row by row into the first free cell. Columns are added only by explicit lines past the declared ones; rows past `gridRows` are implicit `auto` rows. Automatic spans are capped at the column count.
- **Cells.** `fill` children, and `hug` children when stretched, take the cell; numeric sizes are kept. `min`/`max` clamp first, then `alignSelf` aligns on both axes (`auto` and `stretch` = start).
- Hidden children take no cell; `ignoreLayout` children are placed by `x`/`y` inside the grid. The far padding counts toward a scrollable grid's range.

### 5.4.4 Text measurement

The render backend provides `measureText(style, text, maxWidth)`, which returns line count, line widths and total height. Layout uses only this function, so measured and rendered text always agree.

- `width: "hug"`, or `wrap: "none"` → natural single-line width.
- A fixed or fill width with `wrap: "word"` → wraps at word boundaries (and at any character if a single word overflows).
- **Line box** = `fontSize × lineHeight`. Each line is vertically centered in its line box by half-leading, as in CSS: what the line box has more or less than the font's own ascent and descent (in whole px) is shared above and below the line, so text sits where a browser or a design tool puts it (`native/tools/outside-check.mts` compares it). `alignV` positions the whole block inside a taller box.
- `overflow` applies at render time and never changes the box:
  - `ellipsis` truncates the last allowed line with "…",
  - `shrink` scales the font size down in 0.5 px steps, no lower than `minFontSize`, until the text fits the box,
  - `clip` cuts at the box edge.

### 5.4.5 Pixel snapping

Layout values are unrounded. At render time, text and images are snapped to physical device pixels whenever their accumulated transform has no rotation and an integer scale. This keeps them crisp.

### 5.4.6 Motion guides (P1)

A node with a `guide` is drawn on the outline of that node of its document instance ([02 § 2.6.1](02-data-model.md#261-common-2d-props)). Like `rotation`, a guide **never affects layout**: the node keeps its box and its slot in a stack or grid, and only its transform changes, after layout.

- **The line**, in the guide's box:

  | Guide | Line |
  |---|---|
  | `path` | `d` as it is drawn, without trimming; all subpaths in order, gaps have no length |
  | `arc` | The middle of the ring, from `startAngle` to `endAngle` |
  | `ellipse` | Clockwise from 12 o'clock |
  | `rect` | Clockwise along the edge from the top left corner, with its rounded corners |

- **Place.** *p* = `guideProgress`. A closed line (an ellipse, a rect, a full-turn arc, a path of one closed subpath) wraps: outside [0, 1], *p* − ⌊*p*⌋ is used. Otherwise *p* is clamped to [0, 1]. The point at *p* × length of the line, moved through the transforms of the guide and its parents into the space of the node's parent, is where the node's **pivot** goes.
- **Side.** `guideOffset` moves it at a right angle to the line, to the right seen in its direction (down for a line that runs to the right), in px of the node's parent.
- **Direction.** With `guideRotate` the angle of the line at that point, in the parent's space, is added to `rotation`. A line that runs to the right adds 0°.
- A moving guide takes its followers along. A guide can itself follow a guide. If a guide moves with its own follower, the follower stays at its own place, with the warning `guide.cycle`.
- A `guide` that is missing, excluded from layout (`visible: false`), of another type or without length gives no place: the node stays at its own. To hide a guide, give it no fill and no stroke.
- The root of a document has no guide; its host places it.

## 5.5 State transitions

When group *G* changes from state *S1* to *S2* at time *t*:

1. **Pick the transition.** Use the first entry of `transitions` whose `from`/`to` match (with `*` as wildcard), otherwise the group's `transition`.
2. **Retarget.** Every prop overridden in *S1* or *S2* (by *G*) gets a new target value (§5.2). Each prop starts a transition from its current displayed value after `delayMs`.
3. **Non-interpolable props** (§2.2) switch when the transition starts (after `delayMs`). Exception: `visible` changing `true → false` switches at the **end**, so fade-outs stay visible.
4. **Instance params** overridden by `param` entries are passed into the instance at transition start. Inside the instance, they behave like any param change (immediate).
5. **Events.** `stateExited {G, S1}`, then `stateEntered {G, S2}`, are dispatched in phase 6 of the same step.
6. **Repeats.** Setting a group to its current state does nothing and dispatches no events.

## 5.6 Animations

- There is at most one playing instance per (host instance, animation name). Playing it again restarts it according to `from`.
- **Priority.** When several animations drive the same prop, the most recently started one wins (replaying, also with `from: current`, makes it the most recent; `resume` does not). When it ends, the next most recent running one shows again. State, property and theme transitions keep running underneath the animation layer and show when it is released.
- **Blending (P1).** With animation layers or fades ([03 § 3.5](03-behavior-model.md#35-animations)), the value of a prop is built from the bottom up. *v* starts as the displayed value of L0–L3. Then for every layer, animations without one first, then `animationLayers` in order:
  - `override`: *r* = *v*; for each running animation of the layer that has a track for the prop, in start order, *r* = mix(*r*, value, share). Then *v* = mix(*v*, *r*, weight).
  - `add`: for each of them, *v* = *v* + (value − value of the track's first key) × share × weight, per component. A key before the first one adds nothing. At the end numbers are clamped to the prop's range, and integers rounded. Values that cannot be added are mixed as in `override`.
  - mix(*a*, *b*, *k*) interpolates as a transition would ([02 § 2.2](02-data-model.md#22-property-types)); a pair that does not interpolate gives *b* from *k* = 0.5.
  - **Share.** 1, except while an animation fades. From its start it rises from 0 to 1 over `fadeInMs`; when it ends or is stopped it falls to 0 over `fadeOutMs`; both with `easeInOutCubic`, in virtual time and at any `speed`. Fades stand still with their screen (§5.1), not with `pauseAnimation`. Animations of a `custom` page transition play below all layers, at full share.
  - **Weight.** Clamped to [0, 1]. A `$bind` is evaluated in the document's scope (no `self`) each frame in phase 7 while an animation plays in the layer, and when one starts. `smoothMs` eases its changes with `easeOutCubic`; the first value after a step in which no animation played in the layer applies at once. In error its `fallback` counts, else 1.
  - Playing an animation again from the start while it plays, with `fadeInMs`: the old run goes on below the new one until that has faded in. That holds for every run when it starts again and again within the fade: each goes as soon as the next one has faded in, so there are never more of them than starts within one `fadeInMs`.
  - While an animation fades out it is no longer playing: `animationEnd` was raised, and it can be played again. A stopped one keeps moving, one that ended holds its last value.
- **Starting.** `from: start` is position 0 of the timeline (with `direction: reverse`, the animation starts at position *D*). `from: current` continues from the playing instance's position in the new direction, with cycles counted afresh and its lead values kept; if the animation is not playing it acts like `start`. `from: <ms>` is a timeline position clamped to [0, *D*]. `speed` must be a number ≥ 0, otherwise the action fails (`action.invalid`).
- **Local time.** τ = (t − t₀) × speed, with pauses excluded. With duration *D*:
  - `loop: none` clamps τ to [0, *D*] and ends at *D*.
  - `loop` uses τ mod *D*.
  - `pingpong` alternates forward and backward passes. Each pass counts as one cycle for `repeat`.
  - `direction: reverse` maps the position within a cycle to *D* − position.
  - A looping animation ends at the end of its last cycle, so a `pingpong` with an even number of passes ends at position 0.
- **Track sampling.**
  - Find keys *k*ᵢ ≤ τ < *k*ᵢ₊₁. Compute p = (τ − tᵢ)/(tᵢ₊₁ − tᵢ), then value = interp(vᵢ, vᵢ₊₁, easingᵢ(p)).
  - **Before the first key** (if its `t` > 0), interpolate from the prop's displayed value captured at play start, using the track's `leadEasing` (default `linear`).
  - **After the last key**, hold the last value.
  - Props that don't interpolate (and value pairs that can't be interpolated) keep a key's value until the segment's eased progress reaches 1.
  - Keys are resolved in the target node's scope (without `event`). A key that does not resolve is dropped with a warning. A missing target node or unknown prop logs `anim.unknownTarget` / `anim.unknownProp` (warnings, once).
  - The lead value is the displayed value at play start, including another animation's L4 value.
- **End.** On natural end, `fill: commit` copies the animation's own final values into L2 (except props whose L1 is a `$bind`, §5.2), then removes the animation layer. `fill: release` just removes it. With a share × weight below 1 the committed value is mixed with the displayed value of L0–L3 by it, so nothing jumps; animations in an `add` layer are never committed. Then `animationEnd {stopped: false}` is queued for phase 3 of the next step.
- **`stopAnimation`.** Uses its own `fill` argument if given, otherwise the animation's. `commit` copies the current values, with the same exception. `animationEnd {stopped: true}` is queued for phase 3 of the next step (also when the stop runs in phase 2, 3 or 6). Stopping, pausing or resuming an animation that is not playing does nothing; an animation name that does not exist logs the error `anim.unknown`.
- Releasing an animation layer reveals the lower layers **without** a transition, unless the animation has a `fadeOutMs`.

## 5.7 Input and hit testing

### 5.7.1 Hit testing

Pointer coordinates are mapped from the canvas to root design coordinates. Candidates are tested top-most first (reverse paint order):

- Skip `visible: false` subtrees and `hitTest: never` nodes. Skip descendants where the point lies outside an ancestor's clip.
- A node is hit if the inverse-transformed point lies inside its box. Shapes use their box in v1.
- The hit node is the top-most node with an effective `hitTest` of `always`, or `auto` with a behavior or pointer trigger.
- **Disabled** nodes are still hit, which blocks what lies below, but they raise no events.
- A modal overlay's backdrop covers the whole screen. With `backdrop: null` it draws nothing but still blocks input below it and takes the `dismissOnBackdrop` tap.
- A hit on a `viewport3d` with `pickable` models (P1) raycasts into the scene as last drawn (so nothing is picked before the first draw). The nearest model under the pointer is the target; models that aren't pickable block those behind them. Its events bubble through the scene tree, then to the `viewport3d` node and onward. A viewport is hit when its scene has a pickable model or its camera orbits.

### 5.7.2 Gesture arbitration (single pointer)

- **Pointer down.** The nearest `pressable` (explicit, or implied by pointer triggers) at or above the hit node receives `press`. The other `draggable`/`scrollable` nodes at or above the hit node become **gesture candidates**.
- **Slop.** 8 CSS px of pointer movement. When the pointer moves past it before release:
  - the nearest candidate whose axis matches the movement's dominant direction **claims** the gesture,
  - the pressable receives `cancel`,
  - the claimer starts `dragStart`/scroll.
  - If no candidate claims it, the press continues.
- **Long press.** After `longPressMs` without passing the slop, `longPress` fires. Its release gives `release` but no `click`.
- **Swipe (P1).** The pressable receives `swipe {direction, velocity}` instead of `click` when all of these hold: it has `swipe: true` (an explicit `pressable`), the gesture passed the slop without being claimed, and the release velocity along the dominant axis exceeds 0.5 px/ms. It fires after `release`, wherever the pointer was released; the direction is the sign of the velocity in root design px, and `velocity` its absolute value.
- **Hover (P1).** Only mouse and pen pointers hover. The hovered node is the nearest enabled pressable at or above the hit node (the node `press` would go to). Hover is frozen while a pointer is down and updated on release; `hoverLeave` then `hoverEnter` are dispatched in phase 2, without payload. A pointer leaving the stage ends the hover. Non-primary mouse buttons never press, scroll or drag.
- **Release.** Inside the pressable's box: `release` then `click`. Outside: `release` only.
- **Capture.** The pointer is captured by whoever owns the gesture until release.
- **Orbit (P1).** An orbiting viewport is a gesture candidate in any direction. Its camera follows the pointer 1:1 from the down point (a drag across the viewport's full height turns 360°); the pressed model receives `cancel`. The wheel zooms by 0.95^(−dy/100) per event. A second pointer inside the viewport starts a pinch (an exception to the single-pointer rule) that zooms, and with `enablePan` pans by the midpoint. Inertia uses the scroll constants. A 3D `click` fires only if the same model is still under the pointer at release.
- **Multiple pointers.** Only the first active pointer is used in v1; additional touches are ignored.
- **Mouse wheel / trackpad** scrolls the top-most `scrollable` under the pointer whose axis matches.

### 5.7.3 Scroll physics

- While dragging, content follows the pointer 1:1.
- **Snapping (P1).** Snap points are the multiples of `interval` plus the scroll max (so the end stays reachable), or for `"children"` each child's start edge minus the start padding, clamped to the scroll range. On release the scroll rests on the snap point nearest to where inertia would have stopped, gliding as v₀′ · e^(−t/325 ms) with v₀′ = d/325 + 0.02 · sign(d). With `bounce`, the spring-back goes to the nearest snap point. Wheel scrolling is free; 150 ms of virtual time after the last wheel event it glides to the next snap point in the wheel's direction.
- **Inertia.** On release with velocity v₀ (px/ms: the movement over the last 50 ms, with the position 50 ms earlier interpolated between pointer samples; a shorter gesture uses its whole duration), v(t) = v₀ · e^(−t/325 ms). Scrolling stops when the displayed offset moves slower than 0.02 px/ms.
- **Overscroll `bounce`.** Past the edge, displacement is damped: d′ = (1 − 1/(d·0.55/L + 1)) · L, where L is the viewport length. On release past the edge, or when inertia carries into the overscroll and stops there, it springs back over 400 ms `easeOutCubic`; `scrollEnd` follows the spring. A slow fling stops at the edge, a fast one carries into the damped overscroll.
- **Overscroll `clamp`** stops at the edges.
- Programmatic `setProperty scrollY` with a transition animates the offset and dispatches `scroll`.

### 5.7.4 Keys

- **Key events** (`keyDown`, `keyUp`) are broadcast to every active host instance: overlays first (top-most first, each with the instances inside it), then each navigator's top screen, deepest first, then the component and scene instances inside them, in tree order. Closing overlays receive no keys.
- A **modal** overlay receives keys exclusively.
- Key events don't bubble; every matching trigger runs.

### 5.7.5 Focus (P1)

- **Candidates.** Focusable nodes that are laid out, enabled, and in instances that receive keys. While a modal overlay is open, only it and the overlays above it count.
- **Focus order.** Ascending `focusable.order`, then tree order. Focus wraps at the ends; with nothing focused, forward picks the first candidate and back the last. Spatial navigation is v2.
- **Navigation.** Focus navigation runs only if **no** `keyDown` trigger matched the key in any active instance, so explicit triggers always win.
  - `Tab`, `ArrowDown` or `ArrowRight` moves to the next focusable; `Shift+Tab`, `ArrowUp` or `ArrowLeft` moves back.
  - Rotary controllers map to the same keys: clockwise = `ArrowDown`, counter-clockwise = `ArrowUp`, push = `Enter`, back = `Escape`.
  - `Enter` (not repeated) on the focused node produces `press`, `release` and `click` at the node's box center.
- **Events.** Key navigation dispatches `focusOut` then `focusIn` in phase 2; the `focus` action queues them for phase 6 and fails with `action.target` if the node isn't focusable, `action.invalid` if it is disabled. A destroyed node loses focus silently; a hidden or inactive node keeps it.
- **Reveal.** Focusing a node inside a scrollable glides it into view by the least distance, onto a snap point if the list snaps.
- **Focus ring.** Play draws a ring around the focused node, following its corner radius and transform, styled by the optional tokens `focus.ring` (default `#3D8BFFFF`), `focus.ringWidth` (2) and `focus.ringOffset` (2); width 0 or a transparent color hides it. It is hidden while the node is in an inactive screen or not entirely inside its clipping ancestors.

## 5.8 Navigation

**`navigate` (push)** on navigator *N* (resolved from `host` as in [03 § 3.3](03-behavior-model.md#33-actions); omitted = the current navigator):

1. Instantiate the incoming screen with its params (§5.1), and queue `pageEnter {from, params}` for it. It is dispatched in phase 6, after the screen's `created` events.
2. Run the transition. Pointer input inside *N*'s screens is ignored while it runs; overlays still receive input.
3. The transition ends in phase 7 of a step, even `none` or a 0 ms one. In phase 3 of the next step, in this order:
   - the outgoing screen receives `pageExit {to}` and becomes inactive (push) or is destroyed (replace/reset);
   - every other screen that leaves the stack (`reset`) receives `pageExit`, top first, and is destroyed;
   - the incoming screen receives `pageShown {from, params}`.

   So `pageEnter` always comes before `pageShown`.

**`back`.** The revealed screen is reactivated, and `pageEnter` is queued for it (phase 6). When the transition ends, the outgoing screen receives `pageExit` and is destroyed, and the revealed screen receives `pageShown`. With `toRoot`, every screen above the bottom one leaves the stack this way, top first.

- **Initial screens.** The start screen, each navigator node's `initialScreen`, and the screen a `resetRoot` (Play from here, the client demo) shows receive only `created`, no page events. A `resetRoot` also removes every open overlay, without `overlayClosed`: what opened it is gone.
- **Navigation during a transition.** The running transition is completed instantly: its pending `pageExit` and `pageShown` are dispatched at once, and then the new navigation starts.
- **Nested hosts.** Destroying a screen destroys its navigator nodes' navigators and their screens, innermost first. Each of those screens receives `pageExit {to: null}` before the destroyed screen's own `pageExit`.
- **Overlays** are independent of navigators. They survive navigation unless closed.
- **Paths.** While a `reset` to the screen already shown transitions, two instances briefly share the same path (§5.17); lookups find the new one.

Navigation and overlay failures never throw (§5.14). They are logged:

| Code | Level | When |
|---|---|---|
| `nav.unknownScreen` | error | `navigate` names a screen that does not exist |
| `nav.host` | error | `host` is not a navigator node |
| `nav.recursive` | error | A navigator node is navigated to a screen that contains that navigator node |
| `nav.backAtRoot` | warning | `back` on a navigator at depth 1 (nothing happens) |
| `nav.transitionUnsupported` | warning | A `custom` or unknown transition kind; the change is instant |
| `nav.screenRemoved` | warning | Hot reload removed a screen that is on a stack. It leaves the stack and the screen below becomes active. An emptied navigator node restarts at its `initialScreen`, an emptied root navigator at the start screen. |
| `overlay.unknownComponent` | error | `openOverlay` names a component that does not exist |
| `overlay.notFound` | error | `closeOverlay` with `"self"` outside an overlay |
| `overlay.notOpen` | warning | `closeOverlay` names an overlay that is not open |
| `overlay.componentRemoved` | warning | Hot reload removed an open overlay's component; the overlay closes without `overlayClosed` |

## 5.9 Data simulation

**One switch for all simulation.** Signal waves, CSV sequences and the simulated CAN bus (§5.9.1) stand in for the car. The host turns them on or off together (`simulate`, [08 § 8.3](08-preview-and-protocol.md#83-protocol); `artz_simulate` in the engine's C interface), before the start or during the run; the change takes effect in phase 4 of the next step.

- On in Play, in the device preview, in the web export and in HmiCraft Player. Off in an exported kit, unless it starts with `--demo`, and while its `--check` draws the reference frames.
- Off: a `signal` or `sequence` field has no value (`null`) until a CAN frame, a feed, an override or the program around the engine gives it one. A `value` field keeps its `value`, unless its CAN message has a time limit (§5.9.1): then it has none until the first frame. The simulated bus sends nothing, and what real frames gave stays.
- On again: the waves show the value for the time `t`, and the simulated bus stands in for every message until a frame from elsewhere comes.

Time `t` is **virtual** milliseconds since Play start (§5.3). For signals, p = frac(t / periodMs + phase).

| `wave` | Value (before `integer` rounding) |
|---|---|
| `sine` | min + (max − min) · (0.5 − 0.5 · cos 2πp) (starts at min) |
| `triangle` | min + (max − min) · (1 − \|2p − 1\|) |
| `saw` | min + (max − min) · p |
| `square` | p < 0.5 ? min : max |
| `ramp` | min + (max − min) · clamp(t / periodMs, 0, 1) (runs once) |
| `constant` | min |
| `randomWalk` | Starts at (min + max)/2. At fixed 1000/60 ms sub-steps: v += U(−1, 1) · stepPerSec / 60, clamped to [min, max]. U comes from mulberry32 seeded with `seed XOR project.settings.randomSeed`. |

- `integer: true` rounds half away from zero.
- **Sequences (P1).** Sample a CSV column at time `t`, using `timeColumn` (in `timeUnit`) or a fixed `sampleMs`. `interpolate` is `linear` or `step`.
  - **Parsing** (RFC 4180): a leading BOM is dropped; LF, CRLF and CR line ends; the delimiter is `,`, else `;`, else tab; the first row is the header; blank lines are skipped. Empty column names become `column_<i>`, duplicates get a suffix. A row with the wrong cell count is skipped (it keeps its row number for messages). Numbers are parsed strictly; files over 50 MB are refused.
  - **Time.** Times are relative to the time column's first value. Without a time column, rows are `sampleMs` apart. A row whose time goes back is skipped; equal times make a jump. Before the first row the first value holds, after the last row the last value.
  - **Looping.** The period is the last time (time column) or rows × `sampleMs`; in the second case `linear` interpolates from the last row back to the first.
  - Until the CSV has loaded, the value is the field's `designValue`, or `null` without one; it is applied in phase 4 of the next step. In design mode a sequence shows its first sample. Reloading the CSV asset re-samples it.
- **Overrides.** A Data-panel override or a feed message (P1) replaces any field's value until cleared, whatever its kind. A feed `value: null` clears that path's feed override. Overrides survive a hot reload of the data document. The program around the engine can also say that a value is not known now (`artz_set_none`): the design sees `null`, whatever is under it.
- **Writes.** `setData` on a `signal`/`sequence` field logs an error and does nothing. `setData` always produces a new value; lists and objects are copied, never mutated in place. `increment`, `toggle`, `push` and `removeAt` start from the value the design sees (a CAN value or an override before the field's own); from a missing value they fail, and the action is skipped (§5.13).
- **Change detection.** Numbers, strings and booleans are compared by value; lists and objects by reference.
- **`dataChanged` events.** There is one event per **written path** per step. The written path is the path given to `setData`, a feed message or an override, or a signal/sequence field's own path.
  - Several writes to the same path in one step merge into one event: `value` is the final value and `previous` the value at the start of the step.
  - A write that doesn't change the value raises no event.
  - `event.path` is the written path.
- **CAN signals (P1)** are in §5.9.1.
- **Path filters.** A trigger filter `path: P` matches an event with written path *W* when any of these holds:
  - *W* equals *P*,
  - *W* lies under *P* (a descendant was written),
  - *W* contains *P* (an ancestor was replaced).

  So `path: "data.media.tracks"` also fires for a write to `data.media.tracks.3.favorite`.

### 5.9.1 CAN signals (P1)

Fields with a `can` signal ([02 § 2.13.1](02-data-model.md#2131-can-signals-p1)) take their value from CAN frames.

- **Where frames come from.** The simulated bus (below); a replay of a recording; a feed's `can` message ([08 § 8.5](08-preview-and-protocol.md#85-external-data-feed-p1)); the editor's CAN tab (`canFrame`, [08 § 8.3](08-preview-and-protocol.md#83-protocol)); in a deployed player, a real bus or the program around the engine (`artz_can_frame`).
- **Decoding.** A frame belongs to the message with its `id` and `extended` flag; frames of no message are only logged. For each signal:
  - The raw value is taken from the frame's bits as a DBC does: `little` from the start bit upward, `big` from the start bit (its most significant bit) downward in DBC's bit numbering. A signal that does not fit in the frame's bytes is skipped.
  - `signed` reads two's complement; `float32`/`float64` read the bits as an IEEE number. The value is raw × `factor` + `offset`; it is not clamped to `min`/`max`.
  - A multiplexed signal is read only when the frame's multiplexer value equals its `multiplexValue`.
  - The field gets: a number (`number`); the value rounded half away from zero (`integer`); raw ≠ 0 (`boolean`); the name in `values` for the raw value, else the number as text (`string`). In a `signed` signal the name is that of the signed number; a file that lists its bits as they are (255 for −1 in 8 bits) finds it too.
  - A `float32` or `float64` that is not a number (NaN) or is infinite gives the field no value (`null`), whatever its type. So does `artz_set_number` with such a number.
- **Applying.** Decoded values are applied in phase 4, between the field's own value (simulation, writes) and the overrides: a Data-panel or feed override still wins. A changed value is a written path (`dataChanged`, not traced, like signal ticks).
- **Time limit.** A message with a `timeoutMs` must keep coming. When none of its frames carried a field for that long (or none ever did), the field has no value (`null`) until the next one, and a warning `can.silent` is logged once per message that came before. Without the simulated bus such a field has no value from the start, also a `value` field. A write starts the field's time again. While the simulated bus stands in for the message, the limit does not count. The time counts per field: a multiplexed signal comes only with its own page, so its limit must be longer than a round of all pages.
- **The simulated bus.** With simulation on (§5.9), for each message with at least one field, while no frame of that message came from elsewhere, the player sends the message every `cycleMs` of virtual time, the first time in the first step: each signal is encoded from its field's own value (the field's kind: a plain value, a signal wave, a CSV sequence), signals without a field as their `min` (else 0), then the frame is decoded like any other. So a field shows what the bus carries: scaled, rounded to the signal's steps, at the message's rate. A message whose multiplexer has several values sends one value per cycle, in turn. `cycleMs: 0` messages are not simulated.
- **A frame from elsewhere** stops the simulation of its message for the rest of the run (the editor can turn it back on).
- **Encoding.** raw = round((value − `offset`) / `factor`) for integers, clamped to what the bits hold; booleans 1 or 0; a string through `values` (a name not in it encodes 0, with a warning `can.unknownValue`).
- **Writes.** `setData` on a field with a `can` signal (a writable `value` field) stores the value as usual and **sends** the message at once, encoded from the current values of all its fields (one without a value now goes out as its own one): a frame *out*. A deployed player hands it to the bus; the editor shows it; feeds with `sendWrites` get it too.
- **The bus log.** The player keeps the last 500 frames with their virtual time, direction (`sim` simulated, `in` from elsewhere, `out` written) and bytes, for the editor's CAN tab.
- **Replay.** A recording (frames with times) plays in virtual time: it pauses with Play and follows the time scale, at `speed` (1 = real time), optionally looping. Its frames count as frames from elsewhere.

## 5.10 Theme and locale switching

- **`setTheme(name)`.**
  - Every prop whose L1 or L3 value resolves through a token gets a new target. L2 holds evaluated literals and is not affected.
  - Interpolable props transition over `themeTransitionMs` with `easeInOutCubic`; non-interpolable props switch at once.
  - `themeChanged` is dispatched.
- **`setLocale(name)`.** All `$t` values and `t()` results switch **immediately**, and affected layout is recomputed. `localeChanged` is dispatched.
- An unknown theme or locale logs an error and changes nothing.

## 5.11 2D rendering rules

- **Paint order.** Depth-first; children in array order, so later children draw on top.
- **Opacity** multiplies down the tree. Overlapping children of a semi-transparent group therefore show through each other, unless `isolate` (P1) renders the group offscreen first.
- **Color.** Authored colors are sRGB. Blending is in sRGB space with premultiplied alpha, matching design tools and browsers.
  - **Gradients** interpolate in sRGB, without premultiplying. Colors between two of the display's 256 steps per channel are dithered by less than half a step, so wide gradients show no bands; a color that is exactly on a step stays exact.
  - **Transitions and animations** interpolate colors in OKLab.
- **Stroke alignment.** Strokes are drawn `inside` the box by default.
  - `cornerRadius` values larger than half the shorter side are clamped.
- **Clipping.** A rectangular scissor clip when the clip box is axis-aligned and unrounded; otherwise a stencil/mask clip.
- **Images.** `fit` behaves like CSS `object-fit`. `nineSlice` keeps edge regions at source size and stretches the middle.
- **Text.** Grayscale antialiasing. A gradient `color` spans the text box.
- **Glow (P1).** With *S* the premultiplied picture of the node and its children (without the node's own `opacity`), *G*σ a Gaussian blur and *g* = `glow`: *L* = *G*(*g*/8)∗*S* + *G*(*g*/4)∗*S* + *G*(*g*/2)∗*S*. The light at a point is (1 − e^(−`glowStrength` · *L*.alpha)) times its color: *L*.rgb / *L*.alpha, or `glowColor` times its alpha. It is added below the node's drawing: it brightens what is behind the node and hides nothing. σ is in the node's px, so the look does not depend on zoom or display. Layout, hit testing and `clip` boxes ignore the glow; a clip of an ancestor cuts it.
- **Blur (P1).** The picture *S* is replaced by *G*(`blur`/2)∗*S*. A glow of the same node comes from the unblurred picture.
- **Device scaling.** The root is rendered at design resolution × `dpr`. The preview window can show it scaled to fit (letterboxed), at 1:1, or filling the window.

## 5.12 3D rendering

- Each `viewport3d` instance owns its scene graph, cameras and a render target of box size × `renderScale` × device pixel ratio.
- **Color management.** Base-color and emissive textures are sRGB; all other textures are linear. Lighting runs in linear space. The output is tone-mapped (`toneMapping`, `exposure`) and sRGB-encoded, then composited into the 2D tree as a premultiplied texture. `toneMapping: none` still applies `exposure` as a linear scale. A `color` background is drawn as the exact sRGB color, not tone-mapped.
- **Materials** are glTF metallic-roughness PBR. Image-based lighting comes from the scene's `envMap`, prefiltered.
- **Lights.** Directional and ambient lights use three.js physically based units. A point or spot light of intensity *I* lights a surface 3 m away like a directional light of intensity *I* (three.js: *I* × 9 candela, decay 2). So intensities of 1–3 look natural with `exposure: 1` at the few-metre scale of HMI scenes.
- **`onDemand` rendering.** A viewport re-renders only when a scene prop, override, transition, animation, clip, camera behavior, asset load, or the viewport's size or options changed something since the last render. Otherwise its last frame is reused. This saves power on embedded targets.
- **glTF clips.** Each model has its own mixer; clip time is virtual time and pauses with inactive screens.
  - Playing a clip that is already active continues from the pose it shows (so a toggle that reverses it never jumps). An inactive clip starts at 0, or at its end when reversed.
  - `fadeMs` > 0 crossfades: the model's other clips fade out over `fadeMs` and stop. `fadeMs: 0` plays the clip alongside the others. Fades are linear and ignore `speed`.
- **Shadows (P1).** The first visible directional light with `castShadow` casts; one shadow map of `shadowMapSize`², PCF with a 3-texel radius. Its camera is fitted at every draw across the casters (or the `shadowExtent` square) and deep enough to cover receivers and the shadow catcher. Shadow maps count toward texture memory at side² × 8 bytes per visible viewport whose scene has a shadow light.
- **Bloom (P1).** A soft-knee filter keeps the light above `threshold` (after `exposure`), which is blurred over mip levels (`radius`) and added, times `strength`, before tone mapping. Where the scene is transparent the glow is added as light over the 2D content behind. Viewports without bloom use the plain output path.
- **Asset loading** is asynchronous. A model stays invisible until loaded, and instance creation doesn't wait for it. A failed load logs an error, and design mode shows a placeholder.

## 5.13 Action execution

- A trigger's action list runs synchronously, in order, until it reaches a `wait` or an awaited action (P1). The rest of the list becomes a continuation, resumed in phase 3 when it is due.
- **Awaited actions (P1).** The rest of the list resumes once what the action started is over, however it ends: `navigate` right after `pageShown`; `playAnimation` right after its `animationEnd`; `playClip` when the clip is over (reached its end, faded out after `stopClip` or a crossfade, dropped by a reload, or its model destroyed; playing it again while active continues the same wait); `openOverlay` when the overlay is **closed**, right after `overlayClosed` (the `result` is not passed on). When something else ends it at once (another navigation, a replay, a hot reload, the overlay replaced or removed), the rest resumes in phase 3 of the next step. An awaited action that fails holds nothing. An owner sitting in an inactive screen waits like a `wait`.
- Continuations belong to the trigger's host instance. Destroying the instance cancels them.
- Events caused by actions (`stateEntered`, `dataChanged`, …) are **queued** for phase 6, never dispatched re-entrantly.
- A failing action (unresolved target, expression error, wrong type) logs an error with the document, node and trigger index. That action is skipped and the list continues.
- **Runaway guard.** At most 1,000 actions per step. Beyond that, the rest are dropped and an error is logged.

## 5.14 Error handling

The player **never throws** to its host. Failures become Problems (static, in the editor) or Console entries (runtime, in Play mode).

| Missing or broken | Design mode | Play mode |
|---|---|---|
| Image asset | Magenta checkerboard | Transparent; warning logged |
| Font | Bundled default font (Inter, OFL) | Same; warning logged |
| Component / scene | Placeholder box labelled with the missing id | Empty box; error logged |
| Expression error, also a missing data value | Inspector field shows the error; prop uses `fallback`, else §5.2 *Without a value* | Same; error logged once per binding until its value changes, with the prop and what went wrong in words |
| CAN message that stays away | | Its fields have no value (§5.9.1); warning `can.silent`, once per message |

A warning is logged once for its place (node or document, code and prop) and its words. Some name a value, and that may be another one in every frame: after 20 different messages a place says nothing more until the next load.

## 5.15 Determinism

Given the same bundle, seed, `dt` sequence and timestamped input sequence, the logic must produce **identical** prop values and event logs on every run and every platform. The one exception is results of transcendental math (`sin`, `cos`, `exp`, `log`, `pow`, OKLab conversion), which JS engines may round differently. Those must agree within a 1e-9 relative tolerance. To make that possible:

- no wall-clock reads (`time.now` comes from the host clock, injected),
- no unseeded randomness,
- stable iteration orders,
- no `Map`/`Set` iteration over insertion-unstable keys.

Rendering output may differ slightly between GPUs.

The `Player` interface exposes `step(dt)`, `dispatch(input)`, `getDisplayedValue(nodePath, prop)`, `onTrace(fn)` (the event and trace log) and `setClock(fn)` for tests ([09 § 9.3](09-architecture.md#93-key-interfaces)). Node paths are defined in §5.17.

## 5.16 Design mode

The design canvas uses the same engine with behavior turned off:

- **Off:** input behaviors, triggers, timers, `autoplay` and data simulation.
- **Data:** bindings evaluate against **design values**. A field's optional `designValue` is used if present. Otherwise signals use (min + max)/2 and value fields use their `value`.
- **States:** each group shows its `initial` state; automatic groups evaluate their rules against design values. Selecting a state in the States panel **pins** it, showing its overrides, and edits made while pinned are recorded as overrides ([07 § 7.5](07-editor-ux.md#75-states-panel)).
- **Timeline:** scrubbing applies that animation at the scrubbed time as L4: τ clamped to [0, *D*], with no looping or direction, and the lead segment starting from the value below the animation layer. Several animations can be scrubbed; the last one requested wins a prop. Layers, weights and fades do not apply, so the canvas shows the keys as they are; Play shows the blend. Scrubs are kept across document changes and pinned states, and dropped when a new bundle is loaded.
- **Repeaters** render their items from design data. If a list is empty, three ghost items are shown so the template stays editable.
- A **transition preview** (07 § 7.5) pins the target state and runs the change with its §5.5 transition as virtual time advances, without events; pinning another state ends it.


## 5.17 Instance and node paths

APIs, the protocol, traces and conformance fixtures need to address any live instance or node. A **global path** is a `/`-separated list of segments:

| Segment | Meaning |
|---|---|
| `root` | The root navigator. Must be the first segment, unless an overlay segment is. |
| `overlay:<id>` | An overlay on the overlay stack (first segment) |
| `<screenId>@<i>` | The screen at stack index `i` (0 = bottom) of the preceding navigator (`root`, or a `navigator` node) |
| `<nodeId>` | A node in the current document instance. If it is an `instance` or `viewport3d`, the following segments are inside its document. |
| `<repeaterId>[<key>]` | A repeater item: `key` is the item's `itemKey` value, or else its index. Following segments are inside the template instance. |

Examples:

- `root/scr_shell@0/n_host/scr_library@1/n_list[3]/n_title`: the title node of the 4th row in the Media library screen, which is pushed on the shell's navigator node.
- `overlay:resetDialog/n_confirm`: a node inside an overlay.
- `root/scr_shell@0/n_host/scr_vehicle@0/n_viewport/n_car`: a model inside a 3D scene.

A path that ends at a screen, instance, viewport or repeater item segment is an **instance path**; one that ends at a node is a **node path**. Action `target`s ([03 § 3.3](03-behavior-model.md#33-actions)) are *relative* paths that start inside the current document; they can pass through instances and viewports (`n_viewport/n_cam`) but cannot address repeater items.
