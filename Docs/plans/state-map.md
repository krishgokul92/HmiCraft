# State map: plan

Status: **all three stages built on 18 December 2026, released in HmiCraft 1.0.0 on 19 December 2026** (the map, editing on it, and the live view; sections 11 to 13 say what changed from this plan). The spec is 07 § 7.22.

## 1. In short

- A new view, the **State map**, draws the state machines of a project as boxes and arrows: states are boxes, and each arrow says what moves it, such as a click, a data condition or a timer.
- It has two scopes. **This document** shows one screen, component or 3D scene. **Whole project** shows how documents drive each other: through shared data values, through one document setting another's state, and through events.
- You can **build and change** state machines on the map: draw an arrow, pick its cause, add a state. The map writes the same triggers and rules that the States and Triggers panels write today. **There is no new file format, and the engine does not change.**
- While a project plays, the map shows the current states and data values, and flashes each arrow as it is taken.

## 2. How states work today

Each document has state groups. A group is either:

- **Manual**: something has to switch it. A trigger runs `setState` or `cycleState`, for example "on click of the play button, cycle `playback`".
- **Automatic**: ordered rules pick the state, for example "when `data.vehicle.speed > 120`, use `warning`, else `normal`" (spec 03 § 3.4).

Documents work together in three ways:

| Way | Example in the Drive Demo |
|---|---|
| **Shared data** (`data.*`, readable everywhere) | Shell's `gear` group, on enter, writes `data.vehicle.gear`. Home's `gear` group reads it. |
| **Setting another document's state** (`setState` with `target`) | Vehicle's color swatches set the `paint` state of the Car scene. |
| **Params and events** (parent to child, child to parent) | A Toggle component gets `param.on`; it sends `changed` back, and Vehicle writes `data.vehicle.doorsOpen`. |

All of this works, but it is spread over the Triggers panel, the States panel and the Data panel of many documents. There is no place to see the whole picture, which is what makes coordinating several state machines hard.

## 3. What the map shows

### 3.1 This document

- Each **state group** is a frame with its name and a tag, _manual_ or _automatic_.
- Each **state** is a box. The initial state has a small entry dot. A state's **on enter** and **on exit** actions are listed under it (for example "set `data.vehicle.gear`", "open Toast").
- **Arrows** go between states. The label on each arrow is its cause:
  - a trigger with `setState`: "click · swatch1", "after 3 s", "data changed · doorsOpen". When the trigger has no condition on the current state, the arrow starts at a small **any state** dot;
  - `cycleState`: one arrow to the next state for each state, all with the same label;
  - an automatic rule: the condition, with its number in the rule order ("1 · speed > 120"), and "otherwise" for `autoElse`.
- The **timing** of a change (the group's transition, or a from→to rule) shows in small text on the arrow ("250 ms ease out").
- Selecting a box or an arrow shows its details in the **Inspector**, and selects the same item in the States or Triggers panel.

### 3.2 Whole project

- Each document is a **card** with its groups and their states as small chips. 3D scenes and overlays (Toast, Dialog) are cards too.
- **Data values** that documents share sit between the cards, as round-cornered tags with their current value.
- Three kinds of line:
  - **writes**: a document's trigger or on-enter action writes a data value (solid line into the value);
  - **reads**: an automatic rule, binding or `dataChanged` trigger reads a value (dashed line out of the value);
  - **sets state**: one document sets the state of another (bold line, labeled with the cause).
- Simulated values (from the Data panel) are marked _simulated_, so it is clear where values come from.
- Components used in many places (Button, Toggle) are hidden by default; a switch shows them.
- Double-clicking a card opens that document in the map's **This document** scope.

### 3.3 Problems it points out

The map marks, in the editor's warning color:

- a state that no arrow reaches;
- `setState` on an automatic group (the engine ignores it, spec 03 § 3.4);
- a data value that is read but never written and not simulated;
- two documents with the same automatic rule (in the Drive Demo, Home and Shell both work out `speedMode` from the same condition). Fixing it stays your choice.

These also go to the Problems list, which already exists.

## 4. Making and changing state machines on the map

Everything below writes the same JSON the panels write, as one undo step each.

| On the map | Written to the document |
|---|---|
| Double-click empty space in a group | A new state with a free name (`state1`, `state2`, …), ready to rename in place (no naming window) |
| **New group** button | A new manual group with two states |
| Drag from a state's edge to another state, in a **manual** group | A trigger with `setState`. The Inspector asks for the cause: a click or press on a layer (picked from a list, or by clicking it on a small preview), a data change, a timer, or an event from a component. If the arrow starts on a state (not on _any state_), the trigger gets the condition `state.<group> == '<from>'`. |
| The same, in an **automatic** group | A new rule at the end of the rule list, with the condition editor focused (with its usual completion and checks) |
| Drag a rule's number | Changes the rule order |
| Drag from a state to a data value (project scope) | An **on enter** action that writes that value |
| Drag from a data value to another document's group | An automatic rule in that group that reads the value |
| Select and press Delete | Removes the trigger action, the rule or the state (with its overrides), as the panels do |
| Double-click a state | Opens the document on the canvas with that state pinned for recording (spec 07 § 7.5) |

What the map does **not** write: the look of a state. Overrides stay where they are made today, on the canvas while a state is pinned.

## 5. Live view while playing

The Play and Preview windows already report each document's current states and the data values (the `states` and `data` parts of the snapshot, spec 08). The map uses them:

- the current state of each group is filled with the accent color;
- an arrow flashes when it is taken;
- data values show their current value;
- a **Hold** button keeps the last picture, so a quick sequence can be read.

No change to the engine or to the protocol is needed.

## 6. Where it lives in the editor

- A tab in the center area, next to the open documents, like Tokens and Strings. It opens from **View → State map**, from a **Map** button in the States panel, and from the command palette.
- A switch at the top of the tab: **This document** | **Whole project**. In _This document_ the map follows the active document.
- Zoom and pan work as on the canvas: wheel, Shift+1 shows everything, Shift+2 shows the selection.
- The layout is automatic: states left to right in the order of the group, cards in columns by who drives whom. Boxes you move keep their place. Places are kept in `.hmicraft/state-map.json`, next to the saved chats; the player never reads it, and deleting it only brings back the automatic layout.

## 7. What stays the same

- **The file format.** The map is a view of the existing documents. A project made with the map opens in an editor without it.
- **The engine.** Nothing in `native/` changes. The behavior tests, reference pictures and speed numbers are not affected.
- **The panels.** The States, Triggers and Data panels stay as they are. The map and the panels show the same items and keep each other's selection.
- **Libraries.** The drawing and the layout are our own code (SVG in the editor). No download is needed.

## 8. Stages

| Stage | What you get | Size |
|---|---|---|
| 1 | The map, read only: both scopes, arrows with causes, data lines, problems, selection shared with the panels | largest part |
| 2 | Editing: arrows, states, groups, rules and data links made on the map, with undo | medium |
| 3 | Live view during Play and Preview | small |

Each stage ends with its checks green (section 9) and screenshots for you.

**Not in this plan, your decision later:** states inside states (nested states) and project-wide state groups. Both would change the file format and the engine, so they would get a plan of their own. The map is useful without them, and it would show them if they come.

## 9. Checks

- **The graph from a project** is one plain function, with tests on the Drive Demo: for example "Shell `gear` writes `data.vehicle.gear`, which Home `gear` reads", "Vehicle `swatch1` click sets Car `paint` to `red`", and a test for each kind of cause.
- **Edits** are tested both ways: draw an arrow, check the trigger or rule in the JSON, check that the map draws the same arrow, undo, check the JSON is back as it was.
- **Layout**: the same project always gives the same picture, and boxes do not overlap.
- In the browser, on the Drive Demo and on the larger example projects: open, zoom, select, edit, undo, and the live view during Play.
- All existing checks keep passing (editor tests, golden pictures, conformance).

## 10. Questions for you

1. Is **State map** a good name?
2. Should **Whole project** or **This document** be what opens first?
3. Should components used in many places (Button, Toggle) be hidden by default, as planned?

## 11. Stage 1, as built (18 December 2026)

What you can use now: **View › State map**, or **Map** in the States panel.

- Both scopes, the arrows with their causes, the data lines, selection with details in the Inspector, and jumps to the Triggers, States and Data panels. Wheel zoom, panning, `Shift+1`, `Shift+2`.
- The graph is built by `buildStateMap` in the model package (`packages/model/src/state-map.ts`); the tab is in `apps/editor/src/state-map/`. The whole Drive Demo takes about 7 ms, and the result is reused until the project changes.

Changes from the plan above, and why:

| Plan | Built | Why |
|---|---|---|
| Reads include bindings | Reads are rules, trigger conditions, `dataChanged` triggers, and instance params that the component's rules read | Bindings only show a value; with them the map drew a line to almost every screen |
| Problem: a value read but never written | Left out | Plain values that keep their design value, and values a live feed writes, would all be reported |
| Problem: the same rule in two documents | Only rules that read data values alone | Rules that read params or layers (`param.disabled`, `nodes.root.pressed`) are meant to repeat in every component |
| Boxes you move keep their place (`.hmicraft/state-map.json`) | Moves to stage 2 | Stage 1 is read only; the automatic layout gives the same picture every time |
| Questions in section 10 | Name **State map**; **Whole project** opens first, then the last scope used; shared components hidden behind **All components** | Defaults until you say otherwise |

Checks: model tests for the graph on small projects and on the Drive Demo (`state-map.test.ts`); editor tests for both scenes, the layout (no overlaps, the same picture twice) and the Inspector (`state-map.test.tsx`); the tab checked in the browser on the Drive Demo.

## 12. Stage 2, as built (18 December 2026)

What you can do now, all with undo:

- **+ Group**, **+ State**, a double-click in a group: new groups and states, named in place (`F2` renames later).
- Drag from a state's handle to another state: an arrow, "after 1 s" at first; the Inspector picks **Click or press**, **Data**, **Time** or **Event**, and **From** and **To**, and shows the trigger in words.
- **+ Rule**, a rule's handle dragged to a state, a rule's number dragged up or down; the condition is edited in the Inspector with completion.
- On the whole-project map: a group's handle dragged to a data value (the group writes its state there), a data value's handle dragged to a group (the group reacts to it).
- **Delete** removes what is selected; boxes can be moved and stay there; **Arrange** puts them back.

The edits are in `packages/model/src/state-map-commands.ts` (an arrow is one ordinary trigger in one of four shapes the map reads back) and `apps/editor/src/state-map/map-actions.ts`.

Changes from the plan:

| Plan | Built | Why |
|---|---|---|
| Pick the layer of a click from a list, or by clicking it on a small preview | From the list only | A preview of the screen inside the Inspector is a project of its own; the list names every layer |
| Drag from a state to a data value: an on-enter action that writes the value | From the group row: every state writes its name (`event.state`), to text values only | One drag shares the whole state machine; a single state writing something else is set in the Triggers panel |
| Drag from a data value to a group: an automatic rule | Automatic groups get a rule; manual groups get a trigger that sets a state when the value changes | A rule would turn a manual group automatic and silence its triggers |
| Boxes you move keep their place | Cards, data values and states of manual groups; states of automatic groups follow the rule order | Automatic groups read best in rule order |
| Arrows of any trigger editable | Arrows the map can read back are edited on the map; others can be deleted there and are edited in the Triggers panel | A trigger with more actions than one state change would lose them |

Checks: model tests for the arrow shapes, replacing, deleting and undo (`state-map-commands.test.ts`); editor tests for adding, naming, arrows and causes, rules, links across documents, Delete, F2, read-only projects and kept places (`state-map-edit.test.tsx`); scripted drags in the browser on the Drive Demo.

## 13. Stage 3, as built (18 December 2026)

While Play runs, the map follows the prototype: current states filled in the accent color (on cards and in frames, with "now in 2 of 3" for a component placed several times), arrows that flash when taken, live data values, a **Live** sign and a **Hold** button. The Inspector says which state is current.

It takes Play's existing snapshot (`states` and `data`, every 250 ms) and maps each instance path to its document (`instanceDocOf` in `apps/editor/src/play/node-path.ts`); the changes between two snapshots are kept for 3 seconds (`apps/editor/src/state-map/live.ts`). No change to the engine or the protocol.

Changes from the plan:

| Plan | Built | Why |
|---|---|---|
| Play and Preview windows | Play in the editor (also Play here and live edit) | The device Preview window does not send snapshots back to the editor; that would be a protocol change |
| An arrow flashes when taken | Flashes the arrow of each change seen between two snapshots | Changes faster than 250 ms (a press) can be missed; Hold keeps what was seen |

To see the map and the prototype together, turn on **Live edit** in the Play tab: Play moves beside the documents, and the State map tab can be in front.

Checks: editor tests for live instances from snapshot paths, the changes and Hold, and the tab's live drawing (`state-map-live.test.tsx`); Play run in the browser on the Drive Demo, with Shell's speed warning and gear changing on the map.
