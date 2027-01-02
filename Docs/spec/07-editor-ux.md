# 7. Editor UX

The editor is a single-window desktop app (Tauri). The user interface is English-only in v1. It has light and dark themes and follows the OS setting by default.

## 7.1 Window layout

```
┌───────────────────────────────────────────────────────────────────────────────┐
│ ◔ File Edit View Insert Arrange Project Play Tools Help   ● Project name   – □ ✕ │
├───────────────────────────────────────────────────────────────────────────────┤
│ tools │ Undo Redo Save │ Snap Grid      Theme Locale Device ⚙ │ ▯ ⇄ [Ask Claude] [▶ Play] │
├──────────────┬───────────────────────────────────────────────┬────────────────┤
│ Project      │  Tabs: Home.screen │ Button.component │ Car.scene3d  │ Inspector      │
│  ▸ Screens   │ ┌───────────────────────────────────────────┐ │  Layout        │
│  ▸ Components│ │                                           │ │  Transform     │
│  ▸ 3D Scenes │ │            Canvas (design / play)         │ │  Appearance    │
│  ▸ Data      │ │                                           │ │  Text          │
│  ▸ Assets    │ │                                           │ │  Behaviors     │
│  ▸ Themes    │ └───────────────────────────────────────────┘ │  Params        │
│  ▸ Locales   │ ┌───────────────────────────────────────────┐ ├────────────────┤
├──────────────┤ │ Timeline │ Assets                         │ │ Problems       │
│ Layers       │ │                                           │ │ Console        │
│ States, Data │ └───────────────────────────────────────────┘ │                │
├──────────────┴───────────────────────────────────────────────┴────────────────┤
│ Saved   0 errors · 0 warnings   Device                              x y   zoom │
└───────────────────────────────────────────────────────────────────────────────┘
```

- **Title bar.** The page draws it: the logo, the menus, the project name (`●` in front while something is not saved) and the window's buttons. It moves the window; a double click maximizes it. On macOS the system keeps its own buttons on it.
- **Menus.** *File* (New project, Open folder, Open recent with pictures, New window, Save, Show in the file manager, Import, Export, Close project, Exit), *Edit*, *View* (zoom, snapping, panels, appearance), *Insert* (shapes, new documents, the 3D library), *Arrange* (order, align; in a 3D scene its gizmos), *Project* (documents, tokens, strings, settings), *Play*, *Tools* (Claude, command palette, app settings) and *Help* (tutorial, shortcuts, credits, licenses, about). A menu entry, its command palette entry and its shortcut are the same command. `F10` goes to the menu bar; arrow keys, letters, `Enter` and `Esc` do the rest.
- **Colors.** The editor has two themes that swap the same two colors, oxblood and lume: *Night* and *Day* ([§ 7.19](#719-app-settings)). Title bar and start page carry them. Panels and the area around the canvas stay nearly neutral, so the colors of a design can be judged. One action per view is lume: Play, or the button that ends a dialog.
- The project's themes are independent of the editor's.
- All panels are dockable. Users can drag, tab, float and close them, and the layout persists in `.hmicraft/workspace.json`. **View › Panels** brings a closed panel back where it was by default; **View › Reset panel layout** restores the default above.
- Each document opens in a tab. The Layers, Inspector, States, Triggers and Timeline panels always show the **active tab's** document.
- **Ask Claude** in the toolbar shows the Claude panel ([11 § 11.7](11-agent.md#117-chat-panel)), a tab beside the Inspector the first time. The plug button opens *Connect Claude* ([11 § 11.6](11-agent.md#116-dialog-and-setup)).
- The status bar shows: save state, problem counts, the active device profile, and the cursor position in design px.

## 7.2 Project lifecycle

| Flow | Behavior |
|---|---|
| **Start page** | A sidebar leads to *Projects*, *Templates*, *Samples*, *3D library*, *Learn*, *Settings* and *About*. *Projects* has the recent projects as cards (a picture of the start screen, name, device, size, when it was opened), shown as pictures or as a list, with a search; a tile per template; and **Design with Claude**, which takes words or pictures. The ⋯ of a card pins it, shows or copies its folder, or takes it off the list (the folder stays). A project whose folder is gone stays as a dimmed card. |
| **Recent projects** | The desktop app keeps the list in `~/.hmicraft/projects.json`, outside the app-data folder: Windows redirects that folder for a program started from a packaged app, so there would be two lists. Folders from such older lists are taken over, each once. Only the desktop shell writes the file, because it is also the list of folders that open without a folder dialog ([09 § 9.7](09-architecture.md#97-security)). Up to 50 projects; pinned ones are never dropped. With `HMICRAFT_HOME` set, the app keeps this list, the sample's copy and the Claude link's token in that folder (automated checks). |
| **Thumbnail** | `.hmicraft/thumbnail.png` in the project (git-ignored): the start screen on the active device, at most 720 px long. Drawn off screen after a save, and after opening when there is none or files are newer; never during a Play run. An empty screen gets no picture; the card then shows a drawing of the device. |
| **New project** | Name, template and folder in one dialog. The project's folder is made in the folder for new projects (first `Documents/HmiCraft`; *Change…* asks for another and is remembered). An existing folder is only taken when it is empty. Every template includes a device profile, day/night tokens, the standard component library, Inter font and en-US strings. **Empty** templates (*Cluster 1920×720*, *Center display 1920×1080*, *Phone 412×915*, *Machine panel 1024×600*, *Blank*) have one empty start screen; the dialog offers them as tiles. **Starters** are designed displays that work in Play from the start, with their own screens, data and tokens: *EV cluster* and *Sport cluster* 1920×720, *Compact cluster* 1024×600 (for a 7 inch display), *Center display* 1920×1080 (four pages behind a side bar), *Head-up display* 1280×480, *Motorcycle dash* 800×480, *E-bike display* 480×800, *Three-wheeler* 800×480 (with a fare meter), *Car companion app* 412×915, *Machine panel* 1024×600, *Smart thermostat* 480×480 (round) and *Charging station* 800×1280 (three screens). The *Templates* section of the start page shows only the starters, as a gallery of cards with a picture of their start screen, filtered by *All*, *Car*, *Two and three wheels* or *Home and industry*; a click on a card opens the dialog with the chosen starter, named after it. The empty templates stay under *New project* and the tiles of *Projects*. |
| **Design with Claude** | Opens the New project dialog with the template the words point to. Once the project is open, the request goes to the Claude panel ([11 § 11.7](11-agent.md#117-chat-panel)); without an API key the panel asks for one and the words wait in its box. |
| **Open sample** | (*Samples*, *Learn*) The bundled golden demo: the desktop app copies it once to the app-data folder `samples/DriveDemo` and later reopens that copy, so saved changes survive; deleting the folder restores the shipped demo. |
| **About HmiCraft** | An oxblood side with the logo, version, copyright and license, beside four tabs. *About* is a fact sheet: the engine (Artz), what it runs on, where it deploys to, where projects live, when it uses the network, and the license (Business Source License 1.1, Apache 2.0 from 2030-12-19) with *Read the license*. *Credits* lists what HmiCraft is built from by layer: made for HmiCraft, inside Artz, the editor, Claude, type; every name there is in the license list. *Licenses* has HmiCraft's own license, a searchable list made from `THIRD_PARTY_NOTICES.md` and the full texts. *Shortcuts* lists the keys. Also in the Help menu. |
| **Save** | `Ctrl+S` writes every dirty document (atomic writes, deterministic output, [04 § 4.4](04-project-format.md#44-serialization-rules)); deleted documents go to the recycle bin. It works wherever the focus is: a value that is still being typed counts. Files are saved one by one, so a file that cannot be written does not hold up the others: a message names it, and the next save goes on from there. Every file is compared with what the editor last read or wrote before it is replaced; somebody else's version is never overwritten without a question (*External changes*). The title bar shows `●` while anything is dirty. |
| **Save mode** | Setting: *Manual* (default) or *Automatic*, which writes changed documents 2 s after the last edit |
| **Autosave and recovery** | Every 30 s and after a save, everything unsaved (changed, new, renamed and deleted documents) is written to `.hmicraft/autosave/` (not over the real files). On open, what differs from the files is offered, and stays on disk until the choice is made: **Restore** / **Discard** / **Compare** (P1: a unified diff of each autosaved document against the file on disk, with a picker between documents; a document with no file shows as wholly new). *Restore* brings back the ticked files as one undoable change, which is unsaved, and in the autosave, until it is saved. A file that is newer on disk than the autosave starts unticked; one that changes while the choice is open is asked about like any other (*External changes*). Copies of what is not restored go to `.hmicraft/backup/`. A read-only project ([04 § 4.5](04-project-format.md#45-versioning-and-migration)) offers nothing and leaves the autosave alone; the choice comes when the project can be edited again. |
| **External changes** | A file watcher reloads changed documents. Clean documents reload silently, with a toast. A document is known by its id, not by its file name: when its file is renamed or moved, it goes along. Dirty documents ask **Keep mine** / **Take disk version** / **Decide later** (until the next save, which leaves the file alone before the answer); a copy of the version that is not taken goes to `.hmicraft/backup/`. A file that cannot be read as a document (the marks of a merge conflict, broken JSON, text that is not UTF-8) shows under Problems; its document stays as it was, and no save replaces the file without the same question. When somebody's new file takes the name of a document that was not saved yet, that document gets the next free name. *Undo* takes back what was done here, never what came from outside. When the project folder itself is moved, or its drive is away, the project stays open as it is: nothing is written to the old place, and *Save* says that the folder cannot be reached. |
| **Close** | Closing the project, opening another one and closing the window (by its button, `Alt+F4` or the task bar) with unsaved changes asks **Save** / **Don’t save** / **Cancel** (`Esc`) and names what is unsaved. When the save does not work, the project stays open. Work of Claude's ends once the project does close, and the chat is kept ([11 § 11.11](11-agent.md#1111-harness)); *Cancel* lets it go on. |
| **Multiple projects** | One project per window. Several windows (P1): *File › New window* (`Ctrl+Shift+N`). A project already open in another window isn't opened twice: that window comes to the front. Closing the project or its window releases it. Device preview belongs to the window that started it. |

## 7.3 Canvas (design mode)

- **Device frame.** A screen always opens at the active device profile's size, also when it is shown as a page in a smaller navigator node: its children adapt through their constraints, as they do at runtime ([04 § 4.3](04-project-format.md)). The active device profile's frame is drawn on a neutral pasteboard. Components and scenes open on the pasteboard at their authored size.
- **Tools.** Select (V), Rectangle (R), Ellipse (O), Arc (A), Text (T), Image (I, opens an image picker with **Import…**; a click places the image at its natural size, a drag sizes it to the dragged box), Group frame (F), Path (P, P1). Drawing creates the node in the selected container, or in the root.
- **Selection.**
  - Click selects the top-most node inside the current *scope*. Double-click enters a group, or edits text in place.
  - A click counts where a node **draws**, not its whole box: ellipses, arcs and paths by their shape, a shape without fill only on its line, a group only where it fills, strokes or clips (it is reached through its children). The corners of a circle, the hole of a ring and the empty area of a group do not take a click from what lies below. (Prototypes at runtime keep the boxes of [05 § 5.7.1](05-runtime-semantics.md#571-hit-testing).)
  - `Esc` selects the parent; `Ctrl+click` deep-selects; `Alt+click` selects the next node below the selected one at that point, round and round.
  - The context menu starts with **Select layer**: everything under the pointer, every level, top-most first, then what only has its box there.
  - Marquee drag; `Shift` adds or removes from the selection.
- **Transform.** Resize handles (with `Shift` = keep aspect, `Alt` = from center), a rotation handle, and pivot drag (`Alt`+drag the pivot dot). Arrow keys nudge 1 px; `Shift`+arrow nudges 10 px. A gesture writes only what it changes. A position or size that a binding or a token gives stays as it is, a note says so, and the layer moves on the other axis; a value that ends where it started keeps what was stored.
- **Snapping and guides.** Nodes snap to sibling edges and centers, parent edges and centers, the 8 px grid (toggle) and ruler guides. Equal-spacing hints appear. Hold `Ctrl` while dragging to disable snapping.
- **Rulers** sit on the top and left; drag from them to create guides. Guides are stored per document under `editor`.
- **Zoom and pan.** 10%–3,200%. The wheel zooms at the pointer (`Shift`+wheel scrolls sideways, `Alt`+wheel up and down); *Settings › Canvas* can make it scroll instead, as suits a touchpad. `Ctrl+wheel` or pinch always zooms; `Space`+drag or middle mouse pans. `Ctrl+0` fits the screen, `Ctrl+1` shows 100%, `Shift+2` zooms to the selection (also when it was moved off the screen), `Shift+1` shows everything in the document.
- **Minimap.** The canvas is endless: layers may be parked anywhere around the screen. The lower right corner shows a map of all of it: the screen and every layer, also those outside it, drawn off screen a moment after each change while the tab is in front, with the selection outlined and a frame around the part the canvas shows. The map takes in the view too, so the frame is always on it. A drag on the frame takes the view along, a click elsewhere goes there (both at the same zoom), the wheel over the map zooms around the middle of the view and a double-click shows everything; the map holds still while the pointer moves the view. Above it, while the pointer is on it, ⤢ shows everything (`Shift+1`) and × hides it; *View › Minimap* and *Settings › Canvas* show it again. A canvas smaller than 380 × 260 px has no map. The State map has the same map (§ 7.22).
- **Covered by the steering wheel** (*View*, off at first) shows on a screen what the driver cannot see of it in the car of the in-vehicle view ([§ 7.15](#715-play-mode)): hatched for an average driver, with a dotted line for a short and a dashed one for a tall driver. It is drawn on the screens the displays show and on others of their size, in the size of the display, whatever device the canvas shows the screen for. The first time the car is loaded for it, for about five seconds and without a picture.
- **Shortcut tip.** One quiet line in the canvas's lower left corner, no box, with the tip that fits what you do: while drawing, *Drag to draw · V to select again*; with nothing selected, *Right-click to choose any layer here · Wheel zooms*; inside a group, *Esc goes back out*; with a group selected, *Double-click to go inside*; with an instance, *Double-click opens its component*; else *Alt+click selects what lies below · Shift+2 zooms to it*. Its × hides it; *Settings › Canvas* shows it again.
- **Motion guides (P1, [05 § 5.4.6](05-runtime-semantics.md#546-motion-guides-p1)).** The canvas shows the line a selected node follows, with its start and direction. Dragging such a node moves it along the line (on a closed line past the start and on), arrow keys move it by pixels of the line, and the rotation handle turns it on top of the line's direction. *Arrange › Follow guide* makes the other selected nodes follow the one path in the selection, or else the last selected arc, ellipse or rectangle, from the place nearest to them. *Leave guide* lets a node go where it is.
- **Layout feedback.** Stack containers show padding and gap overlays when selected. Dragging a child inside a stack reorders it; `Ctrl`+drag pulls it out.
- **Instances.**
  - Double-clicking an instance opens its component in a tab, scrolled to that node.
  - The instance's context menu offers **Go to component**, **Swap component…** and **Detach** (P2).
- **Context menu.** Cut/Copy/Paste/Duplicate, Group (`Ctrl+G`), Ungroup (`Ctrl+Shift+G`), **Create component from selection** (`Ctrl+Alt+K`), Wrap in stack, Follow guide, Leave guide, Bring forward/backward, Lock, Hide in editor, Copy path, Copy as JSON.
- **Grouping** leaves every layer where it is on the screen, at rest, in states and in animations: *Group*, *Ungroup* and *Create component from selection* move all that writes the layer's `x` and `y` along (its own values and bindings, state overrides, keys, `setProperty` actions). A group in a stack or grid takes the place of its layers there. In a grid these are all cells from the first layer's to the last's: when the layers are not side by side, the ones around them move on to other cells, and `auto` tracks no longer count what is in a group over several cells. *Wrap in stack* lines the layers up in the direction and the order they lie in, 8 px apart. Only layers with the same parent can be grouped. What the group itself had goes with *Ungroup*: its rotation, scale, opacity, effects and visibility are not passed on to its layers. An expression that reads `parent` reads the new parent from then on.
- **Copies** get new ids and free names. What refers to another layer among the copied ones (a trigger's or behavior's target, a motion guide, `nodes.<name>` in an expression) refers to its copy ([04 § 4.2](04-project-format.md#42-ids)): a copied button works on the copied lamp.
- **Alignment bar** (multi-selection): align left/center/right/top/middle/bottom, distribute horizontally/vertically, match width/height.

## 7.4 Layers panel

- Tree of the active document. Rows show type icon, name, lock toggle and eye (design-time hide) toggle. Badges mark state overrides, bindings and triggers.
- Drag to reorder or reparent. Only layers can be dropped here: a component, a picture or a file belongs on the canvas. Double-click to rename; names are validated as identifiers and auto-suffixed when duplicated.
- Instances, repeaters, navigator nodes and viewports show their source document's name, greyed and non-expandable.
- Selection is synced with the canvas and Inspector.

## 7.5 States panel

- Lists the active document's state groups in **priority order**: lower rows win. Drag to reorder (or ↑/↓ from the keyboard).
- Each group shows its states as chips. Group actions: **Add group**, **Add state**, rename, delete, set initial, edit transitions (default plus a from→to table), edit auto rules (expression editor per rule).
- **Pinning and recording.**
  - Clicking a state chip **pins** it, and the canvas shows that state.
  - While a state is pinned, the canvas has a red border and a "● Recording: speedMode = warning" banner. **Every prop edit (and every instance or viewport param edit) becomes an override** of that state instead of changing the authored value. Literal override values can be edited in place in the panel. The panel works on screens, components and 3D scenes.
  - An edit that builds on the value before it (a drag, an arrow key, one stop of a gradient, one axis of a position) starts from the recorded value, so steps add up. An edit that ends where it started records nothing. Taking something away (a shadow, a picture, a motion guide, the tracks of a grid) records that there is none, as `null` or an empty list.
  - The pin goes with its state: it stays when the state or its group is renamed, also by an undo, and is gone when the state is.
  - Click the chip again, or press `Esc` twice, to unpin.
- **Previewing transitions.** Alt-clicking another state (Alt+Enter on a focused chip) animates the transition from the pinned (or current) state on the canvas, with the group's transition (from→to rule, else the default). The canvas shows the target until Esc, another click, an edit or a new pin ends the preview; neither the document nor the pin changes.
- Overrides are listed under each state as `node.prop = value` rows. They can be removed or edited there.
- **On enter… / On exit…** creates the matching doc-level trigger and opens it in the Triggers panel.
- **Map** opens the State map (§ 7.22) on this document's states.

## 7.6 Inspector

- **Sections**, shown when relevant for the selection: *Instance/Component params*, *Layout*, *Size & position* (with constraint widget), *Motion guide*, *Transform*, *Appearance* (fill/stroke/corners/shadow), *Text*, *Image*, *Arc*, *Behaviors*, *3D Transform*, *Material overrides*, *Parts*, *Camera*, *Light*, *Viewport*.
- **Motion guide (P1).** A picker with the paths, arcs, ellipses and rectangles of the document. With a guide: progress, turning and side offset, and *Animate along the guide*, which adds an animation of `guideProgress` from 0 to 1 (looping on a closed line) and opens it in the Timeline.
- **Paint fields** (fills, text and arc colors, paint tokens) have a paint editor: solid, linear, radial or conic (P1), with angle, center, radius and start angle, a stop list (color or color token, position; a new stop has the focus, `Delete` removes the selected one, two stay) and a live preview; dragging in the preview moves the center or aims a linear gradient. Each committed change is one undo step.
- **Value-kind badge.** Each field has a small badge: `•` literal, `◆` token, `文` translated, `ƒ` binding. Clicking it switches the kind:
  - *Token*: a searchable token picker with swatches.
  - *Translated*: a string-key picker with **New key…**, which adds the key to every locale file and pre-fills the default locale.
  - *Binding*, and the binding presets: re-applying a binding replaces only its expression and keeps `fallback`, `smoothMs` and any other field. A **Smooth (ms)** field (P1) sets `smoothMs` where smoothing has an effect (interpolable props, state-override bindings); empty or 0 removes it.
  - **Without a value** (texts, numbers, colors, yes/no) is the binding's `fallback`: what shows while a data value it needs is missing, as in a car before the first CAN frame ([05 § 5.2](05-runtime-semantics.md#52-property-resolution)). A new binding gets one worked out from its expression: `--` in place of the numbers of a text (`-- km/h`, `--:--`), the start of the scale for a bar or a needle, `false` for a condition. The drawn value stands there only when the expression can never lack a value. A param's binding gets none: the component's own bindings say what shows. A fallback that was worked out follows the expression when that changes; one that was typed stays. Empty removes it.
  - *Binding*: an inline code editor (CodeMirror 6) with syntax highlighting, autocomplete ([06 § 6.8](06-expressions.md#68-static-checking-in-the-editor)), an error underline and a live **current value** preview.
- **Layer indicator.** A field whose effective value comes from a state override shows a colored bar with the state's name. In Play mode, it shows which layer currently supplies the value (Animation / State / Runtime / Authored / Default).
- **Multi-selection** edits shared props. Mixed values show as `—`.
- **Typing.** A field keeps its text from the first typed character until it is left; what was typed is taken over then. A press anywhere else leaves the field before it does anything, so the value goes to the layer, key or tab that was there until then; what Claude shows meanwhile waits for that too. With only the focus a field follows the value, so a change from elsewhere (an undo, a file changed on disk) is not put back by leaving the field. `Enter` leaves the field; `Esc` drops what was typed and shows the value again, also in a field that stores every key. Text on the way to a number (`0.0`, `-`) stays as it is typed.
- **Literal** keeps what shows: a token, translation or binding is replaced by its current value, with several layers each by its own.
- **Reset** (right-click → Reset to default) removes the prop from the document.
- **Scrubbing.** Numeric fields, also those of an instance's params, can be dragged horizontally by their label (`Shift` = ×10, `Alt` = ×0.1) and accept arithmetic (`120/2`).
- **Behaviors section.** Add/remove `pressable`, `draggable`, `scrollable` and `focusable` (P1), each with a config form.

## 7.7 Triggers panel

- Shows the triggers of the selected node, or the document's triggers when nothing is selected (or via the "Document" toggle).
- **Trigger card:**
  - event dropdown: only valid events for the node, plus custom events of the instanced component,
  - filter fields (path, key, group/state, timer, animation),
  - optional **Condition** (expression),
  - **Bubble** checkbox,
  - the action list.
- **Add action** (+) opens a grouped menu: *State*, *Navigation* (including `focus`), *Data*, *Animation*, *3D*, *Overlay*, *Theme & locale*, *Flow* (wait, if, timers, emit), *Debug*. `navigate`, `openOverlay`, `playAnimation` and `playClip` have an **Await** checkbox (P1) with a hint of what they wait for. Each action is a form with pickers:
  - target node via a list that reaches into instances and viewports, or an **eyedropper** that picks on the 2D canvas (the deepest node the argument accepts, as a relative path through instances; a click inside a repeater item picks the repeater),
  - screen/component pickers,
  - data-path picker (tree),
  - animation/clip pickers (read from the target document or the glTF stats).
- A value is typed as the prop, param or data field takes it: `12` is a text for a text and a number for a number. A text can be empty; an empty field of another type is no value.
- Actions can be reordered by drag, disabled temporarily (stored as `"disabled": true` and skipped at runtime), duplicated, or copied between triggers.

## 7.8 Timeline panel

- Choose an animation of the active document, or **New animation**. Animation settings: duration, loop, repeat, autoplay, fill, and P1 fade in, fade out and layer.
- **Layers (P1, [03 § 3.5](03-behavior-model.md#35-animations)).** The document's animation layers, the top one first: add, rename, move up and down, delete, blend mode, and weight, which can be a binding. The layer of the shown animation is marked. The canvas shows the keys of the animation alone; Play shows the blend.
- Tracks are grouped by node. Keys show as diamonds; the playhead can be scrubbed; there are zoom and snapping (10 ms grid, other keys, playhead).
- **Auto-key** (red record button): while on, editing a prop on the canvas or in the Inspector writes a key at the playhead. A key already at the playhead keeps its easing; resetting the prop removes that key. Auto-key takes precedence over state recording (§7.5) while both are on. As there, steps add up: they start from the value at the playhead.
- While an animation is shown in the Timeline, the canvas shows the document at the playhead; clearing the shown animation returns it to rest. Renamed, also by an undo, it stays on show; one that is gone does not.
- Renaming an animation updates the actions, `animationEnd` filters and `custom` transitions that name it, where the document they refer to can be resolved; validation reports the rest ([03 § 3.5](03-behavior-model.md#35-animations)). Deleting a node deletes its tracks and its state overrides in the same undo step ([03 § 3.4](03-behavior-model.md#34-state-groups)).
- **Keys.** Select one or more keys to edit value and easing. The easing popover has presets and a cubic-bezier curve editor. Keys can be dragged, copy/pasted, and value-scaled.
- **Transport:** play/pause/loop preview in the canvas. Scrubbing applies the animation in design mode ([05 § 5.16](05-runtime-semantics.md#516-design-mode)).
- For 3D documents, tracks can target transform, material and part override props.

## 7.9 Problems and linting

The panel lists validation results ([04 § 4.6](04-project-format.md#46-validation)) plus lint rules, grouped by document. Each entry has a severity icon. Clicking one reveals its source: the offending node or field; an asset meta in the Assets panel; a string key in the string table; a token in the token editor; a data source in the Data panel; the matching Project settings tab for `project.hmc.json`; and, for a file with no document, the file in the file manager. Some offer a **quick fix**: *Create missing translation key*, *Remove dangling override*, *Re-link asset…*, *Rename duplicate*, for animations *Remove track*, *Sort keys*, *Remove duplicate key*, *Extend duration*, for 3D *Limit to N px*, *Use the first camera*, *Add a camera to the scene*, for CAN messages *Set a time limit of N ms*, *Set a time limit for each*, *No time limit for "M"*, and for bindings *Set what N bindings show without a value*.

| Lint rule | Default severity | Priority |
|---|---|---|
| Texture dimension > `maxTextureSize` (images after `maxSize`, a model's largest texture, environment maps per face) | warning | P0 |
| Estimated texture memory > `textureMemoryMB` (sum of decoded asset sizes, RGBA8, with mips if enabled) | warning | P0 |
| Triangles in the scenes of one screen > `maxTriangles` | warning | P0 |
| More `viewport3d` nodes visible at once than `maxViewports3d` | warning | P0 |
| CSV rows with the wrong cell count (`lint.csvBadRows`, on the asset meta) | warning | P1 |
| Sequence column with non-number cells (`lint.sequenceNotNumeric`) | warning | P1 |
| Sequence time column that goes back (`lint.sequenceTimeOrder`) | warning | P1 |
| `castShadow` on a non-directional light (`lint.shadowLightKind`); a second shadow-casting light in one scene (`lint.shadowExtraLight`); shadow map larger than `maxTextureSize` (`lint.shadowMapTooLarge`) | warning | P1 |
| A light casts shadows but no model does, or the reverse (`lint.shadowsUnused`); an orbiting camera without a target (`lint.orbitWithoutTarget`) | info | P1 |

**How the 3D and texture budgets count a screen.** A screen is counted as if it were shown on the root navigator:

- its own nodes, the components it places (recursively; a repeater counts once), and each viewport's scene;
- for each navigator node, the worst of the screens it can show: its `initialScreen`, the screens that literal `navigate` actions with that host target (also through instance paths such as `n_inst/n_pages` from the document placing the instance, counted per placement), and, transitively, the screens those reach with host-less `navigate` actions.

Content hidden by a literal `visible: false` counts toward neither triangles nor viewports, but its textures still count (they are loaded). Texture memory counts each asset once: images as RGBA8 after `maxSize`, ×4/3 with mipmaps; models by their `stats.textureMB`; environment maps by their `stats` (RGBA8 for every face, ×4/3 when the file stores mip levels); `assetRef` tokens as resolved in the default theme. Overlays and transitions are not counted. A screen shown in a navigator node is also checked on its own. The texture-memory warning is reported per screen. The texture-dimension warning is reported on the asset's meta (image, model or environment map); only images get *Limit to N px*. Metas without these stats are not checked.
| A motion guide that is not visible (`lint.guideHidden`), or that moves with the node that follows it (`lint.guideCycle`): the node stays at its own place | warning | P1 |
| Text smaller than 10 px on `embedded` profiles | warning | P0 |
| Missing translation in a non-default locale | warning | P0 |
| Unused asset / component / data source | info | P0 |
| Text contrast below 4.5:1 against the nearest opaque background (per theme; `lint.lowTextContrast`). WCAG 2 relative luminance on sRGB. The background is found by walking up the tree through earlier siblings and group fills; translucent layers are blended in sRGB with opacity multiplied. Only authored values are checked, and nothing is reported when the background can't be known statically. | warning | P1 |
| Pressable smaller than 48×48 dp on `android`/`web` profiles (`lint.smallTouchTarget`). Design px are density-independent, so 48 dp = 48 design px whatever the profile's `dpr`. | warning | P1 |
| Bindings that look as if they had a value when none came in: without a `fallback` where the prop's default says something (`opacity` 1, `endAngle` 360), or with a `fallback` that is the drawn value (`semantic.noFallback`, one per document, [05 § 5.2](05-runtime-semantics.md#52-property-resolution)). Only for expressions that read data that can be missing | warning | P1 |
| A CAN message that feeds fields and is sent in cycles, without a `timeoutMs` (`semantic.canNoTimeout`, one per data source), or with one that is over before its values come again: the next frame, or the next round of all pages for a multiplexed signal (`semantic.canShortTimeout`) | warning | P1 |
| `setData` on a field whose CAN message has a time limit (`semantic.canWrittenTimeout`): what it writes is gone after that time unless the car sends it back | warning | P1 |
| A state nothing can reach: no rule of an automatic group chooses it, or no trigger of a manual group sets it (`stateMap.unreachableState`, § 7.22) | info | P1 |
| An automatic group with the same rules, read from data values only, as a group of another document (`stateMap.sameRules`, § 7.22): both work it out on their own | info | P1 |
| From the in-vehicle view (§ 7.15), for an average driver: a text whose capital letters appear less than 12 arcminutes high (`vehicle.smallText`), a text of which 40 % or more are covered (`vehicle.coveredText`), in a car a display more than 30° below the horizon (`vehicle.lookingDown`). They are found while the view runs, screen by screen, for texts that stand still; they stay after it until the text is changed, or the car or its displays | info | P1 |

## 7.10 Data panel

- Tree of all data sources. Each field shows its kind icon and type. In design mode the **design value** is shown and editable; in Play mode the **live value** is shown. Validation problems show under the selected source or field and as icons in the tree.
- **Create** a source with **+ Source** (or the empty state's **+ Data source**, the Project panel's **+ Data**, or *New data source…* in the CSV binding panel). **Add field** takes a name, a kind (value, object, signal, sequence) and, for values, a type. Only numeric value fields change kind (value ↔ signal ↔ sequence); changing a value's type converts the value.
- **Value fields** have an editor per type (number, integer, string, boolean, color, object entries, list), a **Writable** checkbox and a **Design** toggle with its own design value. Lists open a table editor: add, duplicate, move and delete rows; add, rename, retype and delete columns; **Paste rows…** (CSV or tab-separated with a header) and **Copy as CSV**; **Apply** writes the list as one undo step. Signals show only the parameters their wave uses. Every committed edit is one undo step.
- Editing a field's definition opens a form: kind, type, value, signal parameters with a live sparkline. For sequences: CSV, column, time column (with its unit) or fixed rate, interpolation and loop, with a preview (samples, duration, sparkline), a time slider and **Use as design value**.
- **Import CSV…** (also through the Assets panel's **Import…**) copies the file to `assets/data/`, warns about rows the player will skip, and opens a binding panel: every column with a sparkline and a guessed time column and unit. Choosing a target source and field names and **Create sequences** adds them in one undo step.
- **Feeds (P1).** A source row has feed settings (URL, Enabled, Send writes). A badge shows that a feed is set; during Play it shows the live state and message counts. A feed that came with the project shows "not allowed" until the user presses **Allow** here or above the prototype ([08 § 8.5](08-preview-and-protocol.md#85-external-data-feed-p1)).
- **CAN signals (P1, [02 § 2.13.1](02-data-model.md#2131-can-signals-p1)).** **Import DBC…** reads a DBC file and opens a picker:
  - the data source to import into (a new source named after the file, or an existing one);
  - the file's messages, each with a checkbox for all its signals, and a search over signal names;
  - the chosen message's signals: checkbox, bits, unit, the field it feeds and the field's type. The field name is a text box, filled from the signal's name (`VehSpd_Kph` → `vehSpdKph`). A field that already exists keeps its kind and value and takes the signal ("linked"). Signals that fields already read are checked.

  A message with a send interval gets a time limit (`timeoutMs`): five intervals, at least a second; five rounds of all pages when a multiplexed signal of it is used. The picker says so. **Import** brings the chosen messages and links in one undo step. Importing again updates the messages from the new file and keeps the links and the time limits. Lines of the file that cannot be read are listed in the picker; nothing is imported from them. A source with a catalog shows a **CAN** badge with its message count, and its menu has **Remove CAN signals**. A field that reads a signal shows a **CAN** badge (its tooltip names the signal), and its form has a **CAN signal** choice (a signal of the source's catalog, or none).
- **Play-mode overrides.** Each field has an **Override** toggle. Numbers get a slider (from min/max or a sensible range), booleans a switch, strings a text box. Overrides are runtime-only and never saved. **Clear all** removes them.
- **Simulation** (a checkbox, on when Play starts): off, the waves, recordings and the simulated bus stop, and the prototype shows what the display shows in a car before its values come ([05 § 5.9](05-runtime-semantics.md#59-data-simulation)). A field without a value reads *no value*.
- **Pause signals** freezes all simulated fields at their current values. It, **Simulation** and **Clear all** appear only in Play.

## 7.11 Assets panel and import

- A grid of thumbnails with a filter by kind, search, and a size readout (file size and estimated GPU memory).
- **Import.** Drag files onto the panel or canvas, or use **Import…**. Files are copied into `assets/<kind folder>/`, a meta file is created, and stats are computed. An import never replaces a file: when the name is taken, also by a file without an asset or in other letter case, the new one gets a free name (`logo-2.png`). A file dropped where nothing takes it does nothing.
  - Dropping an image on the canvas creates an `image` node.
  - **Import SVG as layers…** (P1) puts an SVG file into the open screen or component as nodes, in one group in the middle of the view (or over the whole screen, when the drawing has its size). What it looks like and how it is built are kept:
    - Groups, with the names of the file (`id`, layer names of drawing programs) as identifiers; hidden layers stay, hidden. A nameless group around one layer is left out. Transforms go into the geometry, and every group is boxed around its content.
    - `rect`, `circle` and `ellipse` become `rect` and `ellipse` nodes where those can draw them, every other shape a `path`; dashed strokes become separate strokes.
    - Colors from attributes, `style` attributes and simple style sheets (tag, class and id selectors); linear and radial gradients with their exact direction and positions; opacity, `multiply`, `screen` and `plus-lighter` blending; blur; shadows of rectangles; a shadow without an offset as `glow`.
    - Texts, one node per line, in the fonts the project has. Pictures inside the file (PNG, JPEG, WebP) become assets, also as the fill of a shape.
    - Clip paths and masks that are one rectangle, rounded or not, or a circle, as a group with `clip`; a white mask with black shapes as holes.
    - `use` and `symbol` are repeated in place.
    - Not kept, each with a message: other clip paths, masks, patterns and filters, markers, focal points and slanted ovals of radial gradients, gradients on text, texts along a path, selectors with more than one part, pictures outside the file. Limits: 16 MB, 10,000 elements, 64 levels.
  - Dropping a glTF on a scene creates a `model` node.
  - Dropping a glTF on a screen offers **Create 3D scene with this model** (scene + camera + lights + viewport).
- **Hot reload.** When an asset file changes on disk (e.g. re-exported from a design tool), thumbnails, canvas, scene tabs, Play mode and device preview refresh within 1 s; recomputed stats that differ are recorded as an undo step ("Update <file> stats").
- **Re-link** replaces an asset's file and keeps its id, so references survive. A file of the same type replaces the old one in place; a file of another type is written next to it and the meta follows the new name (the old file stays, so undo works). Stats are refreshed; it is one undo step.
- **Delete** asks first, listing the documents that use the asset; on save, the meta and the asset file go to the trash. Dropping a font, environment map or CSV on a canvas only imports it.
- The **asset inspector** (beside the grid in the Assets panel) shows the meta fields ([02 § 2.12](02-data-model.md#212-assets)) and which documents use the asset. For models it lists materials, nodes, clips and triangle count; clicking a clip previews it on the model in a 3D scene that uses it (opening that scene's tab).

## 7.12 Project panel

Tree sections: *Screens* (the start screen is marked ★), *Components* (including the standard library folder), *3D Scenes*, *Data*, *Assets*, *Themes* (opens the token editor), *Locales* (opens the string table).

Context menu actions: New, Rename (renames the file; for a data source it also renames `data.<name>` and rewrites its references), Duplicate (new ids), Delete (with a reference check listing users; for a data source, the documents that read `data.<name>`), Set as start screen, Reveal in file manager. **No dialog names anything:** *+ Screen*, *+ Component*, *+ 3D Scene*, *+ Data* and *Create component from selection* make the item at once with a free name ("New screen", "New screen 2"…), open it, and show its name in the panel as a selected field; typing replaces it, Enter keeps it, Escape keeps the free name. Rename (also a double click) edits the name the same way. Screens and components go into a subfolder when the name is typed as `folder/Name`; a plain name keeps the folder; the panel shows the folder as a muted prefix.

**Project settings** (a dialog: *Project* menu and command palette *Project settings…*, *Themes…*, *Locales…*, *Device profiles…*, the ⚙ button next to the toolbar's device switcher, and *Themes…*/*Locales…* in the token editor and string table) has tabs for General (name, start screen), Themes (add as a copy of a chosen theme, remove, set default, `themeTransitionMs`), Locales (add, remove, set default, missing-translation counts), Page transitions (`settings.defaultPageTransition`) and Device profiles (active profile, size, `dpr`, class, budgets). Invalid input shows its reason inline and changes nothing; each committed edit is one undo step.

## 7.13 Components

- **Create.** Use *Create component from selection*. The selected nodes move into a new component whose root wraps them, and are replaced by an instance at the same position. They stay where they are on the screen (§7.3 *Grouping*).
- **Params.** In the component tab, the Inspector's *Component* section lists params and events; each default is edited with the field of its type.
  - **Expose as param** (right-click any prop) creates a param with the current value as default and binds the prop to `param.<name>`.
  - **Add event** declares a custom event.
- **Instances.** Instances update live when the component changes. The Inspector's *Params* section shows the params, and each can be literal/token/translated/bound.
- **Standard library.** Copied into each new project's `components/std/` as **ordinary, editable components**, built only from primitives, behaviors, states and tokens. Their designs are original. This is the canonical list:
  - P0: Button, IconButton, Toggle, Checkbox, RadioGroup, SegmentedControl, Slider, ProgressBar, RadialGauge, ListRow, TabBar, ScrollView, Dialog, Toast. `TabBar` has an `orientation` param (`horizontal` by default, or `vertical`; a vertical instance needs an explicit size).
  - P1: Stepper, Dropdown, Tooltip. Dropdown opens its option list as a centered modal overlay of itself (expressions can't read a node's screen position) and returns the choice through `overlayClosed`.

- **3D library.** Ready 3D scenes and the models they use, added on request (*Insert › From the 3D library*, the menu next to *Import…*, the start page, or the command palette): the files go to `assets/`, the scene to `scenes/`, all in one undo step. Files the project already has are used again. With a screen or component open, a 3D view of the scene is placed on it (filling a screen that is still empty), with its params bound where the scene has a recording.
  - *Driver assistance scene*: the own car from behind on a road that bends, four lane lines, the planned path, distance bars, warning waves and up to four other road users (car, van, truck, motorcycle, cyclist, pedestrian). Scene params drive all of it. It comes with a data source `drive`, a recorded minute (`sequence` fields, [02 § 2.13](02-data-model.md#213-data-sources)) that also holds speed, power and speed limit.
  - *Car scene*: one car (sedan, SUV or sports car) on a floor that mirrors it, with params for color, turntable, camera, lights and indicators.
  - The models are original and look like no real brand. `pnpm models` makes them by rule (`tools/models`): cars of about 45,000 triangles for close views and 13,000 for traffic, about 4 MB in all, loaded only when added.

## 7.14 3D scene editor

- Opens `*.scene3d.json` in a tab with a perspective viewport, a ground grid and axis gizmo. A scene is a root document only in the editor; Play always starts from a screen (a scene at the root logs `doc.unsupportedRoot`).
- **Navigation.** Middle mouse or `Alt`+left mouse orbits; `Shift`+middle pans; wheel zooms; `F` frames the selection. **View through camera** (`Ctrl+Alt+C`) shows a scene camera's view, with a frame of the viewport's aspect ratio.
- **Gizmos.** `W` move, `E` rotate, `R` scale; `Q` toggles local/world. Hold `Ctrl` to snap (0.1 m, 15°, 0.1×).
- The Layers panel shows the scene tree. glTF-internal nodes appear as read-only children of `model` nodes and can be selected to create part overrides.
- **Look** (on by default) previews the tone mapping, exposure and bloom of the first viewport that shows the scene. Shadows show whenever the scene has them on. Orbit behaviors run only in Play.
- The Triggers panel works on scene nodes (no pointer events on cameras and lights). The Inspector's *Behaviors* section adds or removes `orbit` (cameras) and `pickable` (models).
- Moving a node to another parent, and ungrouping, keep its world transform: literal `position`/`rotation`/`scale` and a camera's literal `target` are composed with the old and new parents' transforms, in one undo step. A node whose transform, or whose old or new parent's transform, is bound or a token keeps its props and moves with its new parent. State overrides and animation keys are not rewritten.
- **Inspector.**
  - Transform.
  - *Materials*: one collapsible block per glTF material, with override fields; un-overridden fields show the glTF value greyed.
  - *Parts* and *Clips*: the clip list has a preview play button; the preview loops until stopped.
  - Camera and light props.
  - Environment settings on the scene root.
- The **stats bar** shows triangles, draw calls, texture MB and the budget status for the active device profile.
- States, Triggers and Timeline work exactly as they do for 2D documents.

## 7.15 Play mode

- **Play** (`F5`) builds a bundle and runs the project from its **start screen** in the canvas area. **Play from here** (`Shift+F5`) starts at the active tab's screen instead; it is unavailable for component and scene tabs.
- **Stop** with `F5` again or the toolbar ■. While the Play canvas has keyboard focus, all other keys, **including `Esc`**, go to the prototype, so hardware-back and key triggers can be tested.
- **Toolbar:** pause, step one frame, restart, time scale (0.1×/0.25×/0.5×/1×/2×), device/theme/locale switchers (switching the device restarts), and toggles for **Show touches**, **Layout bounds** and **3D redraw flashes**.
- **Live edit (P1):** split view with the design canvas on one side and Play on the other, switched by a *Live edit* toggle in the Play toolbar (off by default; toggling keeps the running session). Edits patch the running prototype ([08 § 8.3](08-preview-and-protocol.md#83-protocol)) under the hot-reload rules. The Inspector stays editable while playing; the picked node's live values move to a *Live values* tab. An Inspect pick selects the node in the design; a design selection is not highlighted in Play, because one design node can appear many times in a run.
- **Inspector** becomes read-only and shows live displayed values with their layer indicator. Selecting on the Play canvas (with the **Inspect** toggle on) picks the node under the pointer.
- **Console** shows timestamped events, trigger runs, actions, state changes, navigations, warnings and errors. It has filters by type and document. Clicking an entry selects the related node.
- **A data feed that came with the project** waits for the user's word: a bar above the prototype names its computer and address and has **Allow** and **Not now**, which holds until Play stops ([08 § 8.5](08-preview-and-protocol.md#85-external-data-feed-p1)).
- **In vehicle.** The switch **Flat | In vehicle** in the toolbar shows the running screens inside a cabin of real size, as they are seen from a seat: a sedan, an SUV or a coupe; or on a motorcycle, a scooter or in a three-wheeler; or in a cabin model of one's own. Step by step: [the tutorial](../tutorial/in-vehicle-view.md). Plan and reasons: [Docs/plans/in-vehicle-view.md](../plans/in-vehicle-view.md).
  - **Displays:** an instrument cluster and, optionally, a center screen. Each runs on its own device in the same run: same clock, same data, theme and language ([08 § 8.3](08-preview-and-protocol.md#83-protocol)). Switching the view, or giving a display another screen, starts the run anew; car, side of the driver, sizes, seat, eyes, light and trim change while it goes on.
  - **Proposal:** which screen is on which display, and its size, follow from the project's screens and devices (1920 × 720 gives a 12.3 inch cluster, 1920 × 1200 a 15.4 inch center screen), so the first picture needs no input. Without a cluster screen the cluster is off. **Play from here** opens its screen on the display of its size.
  - **The car:** sedan, SUV or coupe, and whether the driver sits on the left or on the right. A driver on the right sits in the mirrored cabin on a mirrored street (traffic keeps left); screens and pictograms are not mirrored. A car shows a display that is too large for it smaller, in the same shape, and says so; the project keeps the wanted size for the other cars.
  - **Two wheels:** one display on the handlebar, 85–200 × 50–125 mm on the motorcycle and 85–180 × 50–104 mm on the scooter. 800 × 480 is 5 inches there and 7 inches in a car. A project without a cluster shows its center screen on it. The seats are **Rider** and **Beside it** (someone who stands on its left). There is no center screen, no side of the driver and there are no light lines; what the project says about them comes back with a car. Below lies the road, the round mirrors show the street behind the rider, and one can look up as far as the picture of the street goes (25° above the horizon).
  - **Three wheels:** as on two wheels a handlebar and one display (85–200 × 50–125 mm, in the dashboard behind the handlebar), no center screen, no side of the driver and no light lines. But there are a windshield, a roof and a bench, so the seats are **Driver** and **Passenger** (on the left of the bench), and 800 × 480 is 7 inches.
  - **The panel beside the stage** (**Vehicle…** shows and hides it) sets the vehicle, for each display what it shows and its size: a common panel or the visible area in millimeters (cluster 100–340 × 55–130 mm; center screen 130–350 × 70–220 mm, in the coupe 130–260 × 70–137 mm); then the driver's eyes (short, average, tall), the light (day, dusk, night; at dusk and night with the color of the light lines) and the trim, which each vehicle has its own colors for. It says by how much a panel of another shape stretches the design. What the displays are belongs to the project ([04 § 4.3.1](04-project-format.md#431-projecthmcjson)); how one looks at them is kept on the computer.
  - **A screen of another project.** Cluster and center screen of a car are often two projects. *Shows › A screen of another project…* lists the projects that were opened before and asks for a folder. That project is read from its folder as it was saved, on its own device, with its own theme and language where it has them; when it is saved again, the run starts anew. Data fields with the same path and type have the same values on both displays: the project in the editor gives them, and what either prototype writes reaches the other. The other project's data feeds stay off. Its texts are measured, but its nodes cannot be picked, and the Problems panel is about the project in the editor.
  - **Own numbers.** The switch *Own numbers* fills in the numbers measured for the vehicle, to be changed to those of one's own: cluster, steering wheel and center screen, how far ahead and below, tilt, and for the center screen how far to the side and how far turned. They are typed in **from the eyes** of an average driver or **from the seat reference point** (SgRP); there the angle of the seat back says where the eyes are, as UN Regulation No. 125 has it (68 mm behind and 627 mm above it for 25°). On two and three wheels only the display's place in front of the eyes. The cabin moves with them: the cluster stays, the eyes, the wheel with its column, and a free-standing center screen go to their places. What the cabin has no room for is drawn as near as it can be, and the panel says how far off it is. All numbers from the seat and the covered parts follow.
  - **Your own model.** *Type › Your own model…* copies a GLB into `design/cabin/` of the project. Its nodes say what the view needs, whatever their case: `ClusterDisplay` and, optional, `CenterDisplay` are flat surfaces of the size of the visible area; `DriverEye` and, optional, `PassengerEye` are where the eyes are (without `DriverEye`: 690 mm behind and 250 mm above the cluster, and *Place of the eyes* changes that). The model is in meters and may look along any axis. The displays have the size of their surfaces. Street, sunlight with shadows and the light of the screens at night come from HmiCraft; the light is not calculated ahead as in the built-in cabins, so it looks simpler. Trims, light lines and a driver on the other side are for the built-in cabins only. What is wrong with a model is said in words. An example with its Blender script is in `samples/own-cabin/`.
  - **Numbers from the seat,** in the panel, for each display and for the chosen seat and eyes. They are a design aid, not a proof for an approval.
    - Its size, how far it is from the eyes, and how far one looks down to its middle (30° at most in a car; over a handlebar one looks down 30 to 50°, and no limit is known).
    - **Covered:** the part that the steering wheel, the housing and all else hide, for short, average and tall drivers. The cabin is drawn from each place and read where its glass is open, in cells of 2 mm; this is done once per vehicle, display sizes and own numbers, while the head stands still.
    - **Font size:** the px at which capital letters appear 12 (the least), 16 (fine) and 20 (good) arcminutes high in the middle of the display.
    - **Hard to read:** the texts that appear smaller than 16 arcminutes, or of which 40 % or more are covered: the covered ones first, then the smallest. The running prototype is asked for its texts every 1.5 s (`getTexts`, [08 § 8.3](08-preview-and-protocol.md#83-protocol)); scaled, shrunk and turned texts count as they are drawn, with the letter heights of their font. Pointing at an entry outlines the text on its display, a click shows it in the Inspector.
    - What is too small (below 12 arcminutes), covered, or more than 30° down **for an average driver** also goes to the Problems panel (§ 7.9).
  - **Looking around:** dragging beside a display (anywhere with the right button) turns the head, the eyes stay where they are; the wheel narrows the view; a double click goes back. Holding `Z` looks closer at the display under the pointer. Clicks, touches and the wheel on a display go to the prototype.
  - **Colors** of the screens stay exactly as designed; by day the glass adds its reflection. At dusk and at night the displays light what is around them, and the light lines follow their color unless they have one of their own.
  - **Save picture…** writes a PNG of 3840 × 2160 of what is seen.
  - While nobody looks around, only the displays are drawn. The cabins are part of the editor only: packages, kits and web exports do not contain them.
- **Performance HUD** (toggle): fps, frame time p50/p95, draw calls, triangles, texture MB, and the number of active bindings.

## 7.16 Token and string editors

- **Token editor.** A table with one row per token and one column per theme. Color cells have swatches and pickers; alias cells link to the target token. Tokens can be added, renamed (references are updated project-wide) and grouped by prefix. A filter shows where a token is used.
- **String table.** One row per key and one column per locale. Missing cells are highlighted. Supports search, **Copy key**, and CSV import/export for translators (P1).
  - **CSV format:** RFC 4180, UTF-8 with BOM, CRLF; header `key,<project locales in order>`; keys sorted. `;` or tab is accepted as the delimiter when the header has no comma.
  - **Import** shows counts, warnings and a Key / Locale / Now / Imported table before anything changes, then applies in one undo step. Empty cells never change anything (so export → import is a no-op). Unknown locale columns are ignored and reported; unknown keys are added to every locale (the CSV text where given, `""` elsewhere); rows with no, invalid or duplicate keys are skipped and reported.

## 7.17 Undo and redo

- There is **one undo stack per project**, covering all documents. Each entry has a label ("Move 3 nodes", "Change fill") and records which documents it touched.
- Continuous gestures (drag, scrub, slider, a color dragged in the picker) produce one entry. Inspector edits coalesce while a field keeps focus.
- `Ctrl+Z` is the field's own only after something was typed in it, and takes back only what was typed in that field. In a field that just has the focus, a checkbox or a list it takes back the project's last change.
- When an undo or a redo takes a document away, its tab closes.
- Selection, zoom, panel layout and Play-mode actions are **not** undoable.
- Limits: 1,000 entries or 200 MB of patch data, whichever comes first. Saving does not clear the history.
- **Edit → History (P1)** lists the entries, oldest first, after a first row for the state when the project was opened (or the oldest state still in the 1,000-step history). Clicking an entry undoes or redoes one step at a time until the project is as it was right after that entry; undone entries are dimmed and can be clicked to redo.

## 7.18 Keyboard shortcuts

`Ctrl` means `Cmd` on macOS.

| Action | Shortcut |
|---|---|
| Save / Save all | `Ctrl+S` |
| Undo / Redo | `Ctrl+Z` / `Ctrl+Shift+Z` (also `Ctrl+Y`) |
| Cut / Copy / Paste / Duplicate | `Ctrl+X` / `Ctrl+C` / `Ctrl+V` / `Ctrl+D` |
| Paste in place | `Ctrl+Shift+V` |
| Delete | `Delete` / `Backspace` |
| Group / Ungroup | `Ctrl+G` / `Ctrl+Shift+G` |
| Create component | `Ctrl+Alt+K` |
| Bring forward / backward / to front / to back | `Ctrl+]` / `Ctrl+[` / `Ctrl+Shift+]` / `Ctrl+Shift+[` |
| Lock / Hide in editor | `Ctrl+L` / `Ctrl+Shift+H` |
| Tools | `V` `R` `O` `A` `T` `I` `F` `P` |
| Zoom in / out / fit / 100% | `Ctrl+=` / `Ctrl+-` / `Ctrl+0` / `Ctrl+1` |
| Play from start screen / Play from here / Stop | `F5` / `Shift+F5` / `F5` (while playing) |
| Look closer at a display in the in-vehicle view | hold `Z` |
| Quick open document | `Ctrl+P` |
| Command palette | `Ctrl+Shift+P` |
| New window | `Ctrl+Shift+N` |
| Menu bar | `F10` |
| App settings | `Ctrl+,` |
| 3D gizmos | `W` `E` `R`, `Q` local/world, `F` frame |

All commands are reachable from the command palette, which shows each command's shortcut. *Help › Keyboard shortcuts* lists them.

**Where a key belongs.** The canvas hears the keys of the whole window, so a layer can be nudged right after a click in the toolbar, Layers or the Inspector. It leaves alone:

- a field, a menu and a dialog; while Play runs, everything (the keys are the prototype's), unless live edit is on;
- in a panel with items of its own (Project, Assets, Timeline, Triggers, Data, Problems, the token editor and so on), all keys that edit: `Delete` on an asset never deletes a layer. The States panel keeps only `Delete`. Zooming works from there too, and a click on a panel's tab counts as a click into the panel. When what had the focus there is gone (a deleted key) or was left with `Enter`, the keys are still that panel's, until something else is pressed.

## 7.19 App settings

Stored per user, outside the project. Appearance, the folder for new projects and Claude's key are on the *Settings* page of the start page and in *Tools › Settings…* (`Ctrl+,`):

- appearance (*Night* by default, *Day*, or like the system),
- save mode,
- autosave interval,
- grid size,
- nudge amounts,
- the folder for new projects,
- the Claude link's port, access and automatic start ([11 § 11.6](11-agent.md#116-dialog-and-setup)),
- the Claude panel's model, effort, mode (*Ask* or *Build*), permissions, limit per message, and the month's estimated cost ([11 § 11.7](11-agent.md#117-chat-panel)); its API key is in the system's credential store instead,
- the canvas: whether the wheel zooms, the shortcut tip and the minimap ([§7.3](#73-canvas-design-mode)),
- device preview port and network interface ([08 § 8.4](08-preview-and-protocol.md#84-on-device-preview-p1)),
- GPU power preference,
- crash reports (off by default; P2).

## 7.20 Accessibility of the editor

- Every action is reachable by keyboard: panels cycle with `Ctrl+F6`, and trees and lists use arrow keys.
- Visible focus rings; text contrast at least 4.5:1 in both editor themes.
- UI scale follows the OS DPI, with an extra zoom setting (80%–150%).
- Screen-reader labels on all toolbar and panel controls. Full screen-reader support for the canvas is P2.

## 7.21 Onboarding

- The **Open sample** project is the golden demo ([10 § 10.2](10-roadmap.md#102-golden-demo)).
- **Learn panel (P1):** interactive lessons. The first is a 10-step tutorial that builds a mini version of the demo in an empty Center display project. Six more each start from a small working project of their own and change it in five steps: *States and triggers*, *Live data*, *Pages and navigation*, *Animation*, *Lists and components*, *Day, night and languages*. *Learn* on the start page makes the lesson's project and opens the panel beside it (*Help › Tutorial* opens the panel). Each step is ticked automatically from the project (a step that asks for a run by Play), with Back/Next, *Mark as done* and *Start over*; a picker switches lessons, and progress is kept per user and per lesson. The full walkthrough is `Docs/tutorial/drive-demo.md`.
- Empty states for every panel explain what goes there and offer the primary action ("No states yet. Add a state group to make this screen react.").

## 7.22 State map

A tab beside the documents that draws the project's state machines as boxes and arrows, and edits them (P1). It is a view of the documents as they are: what it changes are the same state groups, rules and triggers the States and Triggers panels edit, so there is no other file format. It opens from **View › State map**, the command palette, and **Map** in the States panel (§ 7.5).

- **Two scopes**, switched at the top: **Whole project** and **This document** (a document list next to it). The choice is kept on this computer. "This document" follows the active document.
- **Whole project.** Each screen, 3D scene and linked component is a card with its state groups (states as chips, the start state outlined) and the triggers that reach other documents. Data values that triggers write and rules read sit between the cards (simulated ones are marked). Lines:
  - **writes**: a trigger, or a state's on-enter/on-exit actions, writes a value (`setData`);
  - **reads**: an automatic rule, a trigger condition, a `dataChanged` trigger, or an instance param bound to the value that the component's rules read (dashed);
  - **sets state**: a trigger sets a state of another document through a `target` (bold);
  - **opens**: a trigger opens a component as an overlay.

  Cards are placed in columns by who drives whom. Links inside one document are left to "This document". Components placed in two or more places, and components nothing links to, are hidden unless **All components** is on.
- **This document.** A frame per state group, in priority order, with its kind and change time.
  - *Automatic groups:* the rules in order, then "otherwise", each with an arrow to the state it chooses; states in that order; then the on-enter and on-exit actions.
  - *Manual groups:* the states in a row. An arrow between two states for a trigger that only acts in the first one (its condition says `state.<group> == '<name>'`, or it is that state's own on-enter trigger), labeled with its cause and any wait ("after 5 s"); `cycleState` draws an arrow from each state to the next. A trigger that acts from any state draws a short arrow from a small circle above the target state. Arrows from other documents name the document ("Vehicle: swatch1 · click").
  - A state's box shows how many props it changes; a state nothing reaches has a dashed warning border.
- **Selecting** a box or an arrow highlights its lines and shows it in the Inspector (while the map is in front): a data value's writers and readers; a group's rules, states and what sets it; a state's arrows and on-enter actions; a rule's expression and the values it reads; an arrow's triggers. Items there select further on the map; **Show in Triggers panel**, **Show in States panel** and **Show in Data panel** jump to where it is edited.
- **Double-click** a card to show that document's states; a state to open the document on the canvas with the state pinned (§ 7.5); a data value to show the Data panel.
- **View.** The wheel zooms at the pointer, as on the canvas (§ 7.3, same setting); dragging the background pans; `Shift+1` shows everything, `Shift+2` the selection, `Esc` clears it. Each scope keeps its own zoom while the editor is open; the first time, everything fits. The minimap of the canvas (§ 7.3) shows the groups and boxes of the whole map, with the same frame, drag, click, wheel and double-click.
- **Problems** of the map join the Problems list (§ 7.9) as info: a state nothing reaches, and the same automatic rules worked out in two documents. A `setState` on an automatic group (already a warning) is drawn as a dashed warning line.
- **Editing.** Every change is one undo step; a read-only project shows no handles. Handles (small circles) appear on hover at the right edge of what can be connected.
  - **+ Group** (toolbar, "This document") adds a manual group with two states; **+ State** in a group's header, or a double-click on empty space in the group, adds a state with a free name (`state3`). New groups and states are named in place; `F2`, or a double-click on a group's name, renames; Enter keeps the name, Esc keeps the old one.
  - **Arrows (manual groups).** Dragging from a state's handle to another state adds an arrow, at first "after 1 s". The Inspector sets what makes it happen: **Click or press** (a layer and a gesture), **Data** (a value changes), **Time** (seconds in the from-state), **Event** (an event an instance's component sends); and **From** (a state, or any state) and **To**. An arrow is one ordinary trigger: a pointer or event trigger on the layer, a `dataChanged` document trigger, or for time a `stateEntered` trigger that waits and then sets the state if the group is still in the from-state; arrows from a state carry `when: "state.<group> == '<from>'"`. The Inspector shows the trigger in words. Arrows made in the Triggers panel in another shape can be deleted on the map, and are edited in the Triggers panel.
  - **Rules (automatic groups).** **+ Rule** adds a rule before "otherwise", `false` until its condition is typed (the condition gets the keyboard). Dragging a rule's handle to a state changes where it leads (also "otherwise"); dragging its number up or down changes the order. The Inspector edits the condition (with completion), the state, the order, and deletes.
  - **Across documents** ("Whole project"). Dragging a group row's handle to a data value: each state of the group writes its name there on enter (`setData` with `event.state`; text values only). Dragging a data value's handle to a group: an automatic group gets a rule comparing the value with its current value; a manual group gets a `dataChanged` trigger that sets a state. Both are then edited like any rule or arrow.
  - **Delete** removes the selected state (a group keeps at least one), group, rule, arrow, line or on-enter trigger. Lines that read a value come from rules and conditions: they change there.
  - **Moving boxes.** Cards and data values, and the states of manual groups, can be dragged; the map keeps them there (in `.hmicraft/state-map.json`, next to the panel layout: editor-only, not part of the project). **Arrange** puts the boxes of the scope back in the automatic layout.
- **While the prototype plays** (§ 7.15) the map shows the run, from Play's snapshots (`states` and `data`, 08 § 8.3, four times a second; the protocol and the engine are unchanged). A **Live** sign shows in the toolbar.
  - The current state of every group is filled with the accent color, on cards and in frames. A document with several live instances (a component placed three times) says how many are in each state ("now in 2 of 3").
  - A change between two snapshots flashes the arrow it took: the arrow from the state left, else the arrow from any state, and in automatic groups the rules that lead to the new state. A change faster than a snapshot can be missed.
  - Data values show their current value.
  - **Hold** keeps the picture while the prototype goes on; **Go on** follows it again.
  - The Inspector says which state is current. While the map is in front it shows the map's selection, also during Play; the map can be edited during Play only with live edit (§ 7.15), and Play with live edit sits beside the map.

## 7.23 CAN tab

A panel beside the Inspector (P1, **View › Panels › CAN**) for the CAN signals of the project ([05 § 5.9.1](05-runtime-semantics.md#591-can-signals-p1)). When Play starts in a project with a CAN catalog, the tab is added if it was closed and comes to the front. Without a catalog it says so and offers **Import DBC…** (§ 7.10).

- **A card per message** of every data source's catalog: name, id in hex, and below it the signals, each with its value and the field it feeds (`→ data.vehicle.speed`, or "not used"). The card's foot gives the last bytes, how often the message is sent (`100 ms`, or "on write" for a message the HMI sends only when it writes) and where its last frame came from.
- **Outside Play** the cards list the catalog without values, and the tab says to press Play.
- **During Play** values come from the bus log in Play's snapshots (four times a second, 08 § 8.3 `includeCan`). The editor decodes the frames with the project's catalog, the same way the player does.
  - The **Simulated bus** switch in the toolbar, and a switch on each card, turn the simulated bus on or off for all messages or one. A message with a frame from elsewhere is off until it is switched on again. Both are off while the Data panel's **Simulation** is.
  - A message whose time limit is over says that its fields have no value.
  - Clicking a signal's value edits it. Enter sends the message as a frame from elsewhere: its other signals keep their last values, and the message's simulation stops. The field takes a number, with the signal's unit or without, or a name of the signal's `values` or the raw number of one. Anything else (`20,5`, `0x64`) stays in the field, marked, and nothing is sent. A multiplexed signal goes out in a frame of its page.
  - **Replay log…** reads a recording, candump `.log` or Vector `.asc`, and plays it on the bus in Play's time, as frames from elsewhere: once or in a loop, at 1×, 2× or 5×. A line in the toolbar shows the file and **Stop**. Lines that cannot be read are skipped and counted.
  - **Hold** keeps the picture while the prototype goes on; **Go on** follows it again.
  - The **bus log** under the cards shows the newest frames: time, direction (`sim` simulated, `in` from elsewhere, `out` sent by the HMI), message and bytes. Frames of ids the catalog does not have are shown by id.
- **Time limit** (outside Play, on the card of a message that feeds fields) sets the message's `timeoutMs`; 0 is no limit. It is the only thing the tab changes in the project. Values sent from it last until Play stops.

## 7.24 Deploy

**File › Deploy** (P1, desktop app only) opens one dialog for every target, with the target chosen in the submenu: **QNX (cluster)…**, **Android (infotainment)…**, **Other platform…** and **Windows…**. Plan and reasons: [Docs/plans/deployment-and-can.md](../plans/deployment-and-can.md) § 3.

- **Left:** the targets. **QNX — cluster**, **Android — infotainment** and **Other platform** make an *integration kit*: what a car's software team needs to build the HMI into its own program. **Windows — PC demo** makes a folder with HmiCraft Player and the project, as before.
- **Right, for every target, Data package:** start screen, display (the device profile), theme, language, and **Pictures**: *Exact* keeps every pixel, *Compressed (ETC2)* lets pictures be compressed for the graphics chip.
- **Right, for a kit:** what the kit's brief names for the target, and **Desk mode** (the app connects the project's data feeds; the dialog names their addresses, which are in the kit only then). For **Other platform**, the system's **Name**, which names the brief's target and the folder the dialog suggests. Two cards show what the kit holds and what to say to a coding agent on the machine with the system's SDK.
- **Right, for Windows:** **Start on the whole screen** and **Data feeds**, as before.
- **Deploy to folder…** asks for a folder: an empty one, or one that holds an earlier deploy of the same kind. A kit's earlier `app/` stays, since it may hold a port, except `app/common/` (HmiCraft's settings and check code); the README has the line that an `app/` of 1.0.0 needs for `--demo`; `data/`, `include/`, `engine/` and the texts are replaced. The button is off where the app was built without the program or, for a kit, without the kits' engine source. While it works the dialog says *Packing the project…*, then *Writing the kit and drawing the reference frames…*.
- **Done** shows the folder and how many files were written, the package's size, the contract (how many values, how many the HMI writes, how many come from CAN), how many reference frames were drawn, the pack's warnings, and **Show folder**. For a kit the warnings start with what shows only in a car: bindings that look real without a value, and CAN messages without a time limit or with one that is too short (§ 7.9).
- Esc closes the dialog unless it is working. In the browser build the menu items are off: there is no program to draw the frames.

## 7.25 Client demo

**File › Client demo…** makes a demo that a client can try out: the running prototype with a panel of buttons, in **one HTML file**. It opens in a browser with a double click, needs no installation and no web server, and asks the network for nothing. The button panel is not part of the design: nothing is added to the screens.

- **Suggestions.** The window starts with a list read from the project, as seen from the start screen:
  - **General:** the start screen again with its welcome animation, the themes (ticked when something on the screens changes with them), the languages, the screens of the same size (not ticked), and the keys that turn pages: `keyDown` triggers that set a state, play an animation, navigate or open an overlay.
  - **Use cases** (below): the states that the design works out from its data, and **Start and drive off**.
  - **One group for each data document:** a switch for a yes/no field; a choice for a text field that the project compares with words or sets to them, also through the params of components, in the order of a state group that has them all; a slider for a number. Only fields that something reachable from the start screen reads.
  - **The range of a slider** comes from the field's CAN signal, the wave that simulates it, the dial that maps it (`mapRange`, `clamp`, a division, `min` and `max` of a gauge), the plus and minus buttons of the design (`min(28, … + 0.5)`) or the levels it is compared with. A range that is only a guess, a wave from 0 to 1 and a sequence are not ticked.
- **Left, the list.** What is ticked is in the demo. Each button has a name of its own; ↑ and ↓ move it; its details hold the range, step and unit or the names of the options, its group, and **As suggested**, or **Remove** for one that is not a suggestion. Groups can be renamed and moved. **_n_ more** has the suggestions that are not in the list. Title, start screen, display, theme and language at the start are above the list. Another start screen brings the display of its size and, as long as the buttons are only suggested, its own buttons; in a list of one's own a button whose field nothing reads on those screens says so.
- **Right,** the panel as the client sees it, with values that only live there. **Make a use case of these values** takes what was set in it.
- **Use cases.** One button that sets several values, or plays a sequence. Its details have the steps, in order: set a value (a switch, a choice or a number; a number also evenly **in** some seconds), **by itself** (a simulated value is let go), **Wait**, press a key of the design, show the start screen again. **Start the prototype over first** begins with all values as at the start; theme and language stay. The next step waits for a number on its way, unless it goes **with the next**. Suggested are:
  - a state of an automatic group ([03 § 3.4](03-behavior-model.md)) that values can bring about, seen from the start values: `fuelPct < 12` gives *Fuel: low* with a value below 12. The value is beyond the limit by a twentieth of the slider's range. The state has to stay while other simulated values run, and no earlier rule may be true with it. A state that one switch or choice reaches is not suggested. Six are ticked.
  - **Start and drive off**, where a choice has P and D and there is a speed: P and 0, three seconds, D, then up to 100 in six seconds. All speeds of the car go together (not that of a fan): it may show another one in each of its modes.
- **Saving.** The list is in the project (`settings.clientDemo`, [04 § 4.3.1](04-project-format.md)) from the first change of a button on; every change is one undo step and does not restart a running prototype. **Suggest again** drops the list and keeps the title and how the demo starts. A button whose field, screen, theme or language is gone, or whose field has another type now, says so and is left out of the demo.
- **The client.** Their name and their logo (PNG, JPEG, WebP or SVG, up to 2 MB) are shown beside the title of the demo, and in its result. The logo is copied into `design/client/` of the project folder, never in place of another file. A tick says whether the demo has the checklist (below); it is set at the start.
- **Save as one file…** asks for a folder and writes `<project>-demo.html`, or the next free name: an earlier demo is never replaced.
- **Open results…** opens files that clients sent back, several at once. Above the list each has one line: who, how many use cases are OK, not OK and not checked, when, for which demo, and the general comment. The marks, comments and pictures stand at the use cases in the list, by their id: after a new name it still fits, and the line names the old one. The id of a use case that was removed is never used again. Use cases that are no longer in the list, and results from another project, are shown above it. Nothing of a result goes into the project; it stays open until it is closed, the project is, or HmiCraft ends.

**The demo in the browser:**

- The panel is below the prototype or beside it, whichever shows the prototype larger; on a phone held upright it is below. The bar has **Start over** (everything as at the beginning), **Full screen**, **Own window** and **Hide**. In a window of its own, with **Start over**, the panel can be on the laptop while the prototype is alone on the projector, with **Full screen** in its corner. Closing it, **Back**, or **Buttons back here** brings it back. A device without a mouse has no **Own window**. Touch and keys work on the prototype as in Play.
- The welcome animation and the choice of a screen show the screen from its beginning, without the dialogs that were open. Values, theme and language stay.
- A button shows what the prototype has now: when the screen itself changes a value, the button follows.
- A use case that only sets values is a switch: pressed again, it puts back what was there before (a simulated value runs by itself again). Another one for one of its values switches it off first. It goes out when a value changes otherwise; what it set stays then. Any other use case is played: its button shows the step and how far it is, and stops it. Only one is played at a time, and it ends when the client changes a value that it still sets. Ended early, it lets go the simulated values that it would have let go later. A key is pressed once the values before it are there.
- A plain value is **written**, as the prototype's own `setData` does, so that its buttons can change it afterwards. A value that is simulated, fed by CAN or read-only is **held** ([08 § 8.3](08-preview-and-protocol.md#83-protocol) `dataOverride`). Its slider has **auto**: the value runs by itself until the slider is moved, and again after a press on it.
- **The checklist.** Beside each use case are **OK** and **Not OK**. A mark opens the comment under the buttons, with a small picture of the prototype as it was at that moment; pressing the same mark again opens the comment again, **Remove** takes it away, and it can be brought back until something else is marked or written. Below the buttons stands how many are checked. **Your result** takes the place of the buttons: every use case with its mark and comment, a field for anything else, the name of who checked it, and **Save result**.
  - The result is **one HTML file** in the downloads of the browser, `<title>-result-<date>-<time>.html`, another one each time: a report with the logo, the marks, the comments and the pictures (the longer side up to 960 px). The client sends it back as they like. **Nothing is sent by itself.**
  - Marks and comments are kept in the browser for this one demo file, so that the page can be closed in between; **Clear all** removes them, which can be undone. The same demo open in two tabs has one list: what was said last counts. When the browser has no room left, the pictures of other demos go first, then the oldest of this one, and the page says how many pictures the file will have; pressing the mark again takes a new one. A browser that keeps nothing asks before the page is closed, until the result is saved.
  - **Start over** does not touch them. A demo without a use case has no checklist.
- **The whole project is in the file**, also screens that no button reaches, and a skilled person can read it, as with a web export. What [08 § 8.6](08-preview-and-protocol.md#86-web-export-p1) leaves out is left out here too, and data feeds always are.
