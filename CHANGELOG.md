# Changelog

## 1.2.0 — 3 January 2027

Give your client the running prototype, in one file that opens in a browser. Projects open as
before. 1.1.0 can still open what 1.2.0 saves: it keeps the buttons of a demo and lists them under
Problems as unknown.

### A demo for your client

- _File › Client demo…_ makes one HTML file with your running prototype and a panel of buttons: day
  and night, the welcome animation, lamps, gears, speed, climate. Your client opens it with a double
  click and tries the use cases. No installation, no web server, no internet.
- HmiCraft suggests the buttons from your project: switches, choices and sliders for the data that
  your screens show, and the keys that turn pages. You choose, name, order and group them. Day and
  night are ticked when something on your screens changes with them.
- The panel follows the prototype: when a screen changes a value itself, its button shows it. A
  simulated value such as the speed runs by itself until the client moves its slider.
- **Use cases:** one button sets several values, or plays a sequence: start, P, D, then up to 100 km/h
  in six seconds. HmiCraft suggests those that your design already has states for, such as _Fuel:
  low_ or _Limit: over_. Make your own from the values you set in the preview, or step by step.
- **Own window:** the buttons on your laptop, the prototype alone on the projector.
- **Checklist:** your client marks each use case as OK or not OK, writes what should be different and
  saves the result as one file, with a picture of each use case as it was checked. You read it in a
  browser, or open it in the Client demo window, where the comments stand at the use cases. Nothing
  is sent by itself.
- The demo and its result show the **name and the logo of your client**.

### Fixed

- Undoing the first change of the vehicle settings started a running prototype anew.

## 1.1.0 — 30 December 2026

See your screens where they will be: in the vehicle. Projects open as before. 1.0.0 and 1.0.1 can
still open what 1.1.0 saves: they keep the settings of the vehicle and list them under Problems as
unknown.

### In a vehicle

- **Flat | In vehicle** in the toolbar of Play puts the running screens into a vehicle of real size:
  a sedan, an SUV, a coupe, a motorcycle, a scooter or a three-wheeler. The screens keep running
  and touch works. Their colors stay as designed; by day the glass adds its reflection.
- The **driver** or the **passenger** looks, short, average or tall, by day, at dusk or at night, in
  three colors of the cabin. In a car the driver sits on the left or on the right. Drag beside the
  displays to look around, hold `Z` to look closer.
- **Real sizes.** A list has the common display panels, or you type in the visible area in
  millimeters. The dashboard fits itself to the display, with or without a center screen.
- **Save picture…** writes what you see as a PNG of 3840 × 2160.

### Can it be read from the seat?

- For each display the panel says how far away it is, how far one looks down to it, how much of it
  the steering wheel hides, and how large letters have to be.
- It lists the texts that are hard to read. What is too small or covered for an average driver is
  also under **Problems**, where a click leads to the text.
- _View › Covered by the steering wheel_ shows the hidden part on the canvas, while you design.
- These numbers are a design aid, not a proof for an approval.

### Your own vehicle

- **Own numbers:** type in where the cluster, the steering wheel and the center screen are, from the
  eyes of the driver or from the seat reference point. The cabin and all numbers follow.
- **Your own model:** use a cabin model of your own, a GLB file. It needs one name for the surface of
  the cluster; the center screen and the eyes can have one, too. An example is in
  `samples/own-cabin/`.
- **Two projects in one car:** a display can show a screen of another project. Data with the same
  name and type has the same value on both.
- Vehicles, models and other projects are for the editor only: a kit, an export and a preview on a
  device contain nothing of them.

### Start

- Two new templates: **Compact cluster** for a 7 inch display, and **Three-wheeler** with a fare
  meter. All their texts can be read from the driver's seat.
- A tutorial, _Your screens inside a vehicle_ (`Docs/tutorial/in-vehicle-view.md`).

### Fixed

- Play said "Prototype stopped responding" while a project with many pictures and 3D models was
  still loading. It now waits longer at the start, and prepares one file after the other.

## 1.0.1 — 23 December 2026

This release repairs what a review of 1.0.0 found. Projects open as before, and 1.0.0 can still open
what 1.0.1 saves.

**If you have made a kit, a Windows deploy or a web export with 1.0.0, make it again**: it contains
the old engine. A kit's HMI shows less by itself now, as the first part says.

### In a car, nothing is made up

- **A kit no longer simulates the car.** The editor's waves, recordings and CAN frames also ran in
  an exported kit, so the HMI went on moving when nothing came from the car. They are off there now.
  `--demo` (`artz_simulate` in the engine's C interface) turns them on for a show. **Simulation** in
  the Data panel shows in Play what the kit shows before the car's values come.
- **A missing value shows as missing.** Every binding has a field **Without a value**; a new text
  gets `--` there, a gauge the start of its scale. A condition that cannot be decided is not met, so
  a warning does not show by accident. Problems lists the bindings that look real without a value,
  with a quick fix, and `artz_set_none` takes a value away when a sensor fails.
- **CAN messages have a time limit.** When a message stays away longer, its values are gone instead
  of standing still. Importing a DBC file sets a limit for every message with a send interval, and
  the CAN tab changes it. In older projects Problems offers a limit for all messages at once.
- **The templates keep to it.** The machine panel said RUNNING and counted parts, and the car app said
  _Unlocked_, without a connection. The driver assistance view drew lanes and cars it did not know of.
- A number from the car that is no number (NaN) counts as a missing value.

### Fast and steady

- Live CAN values are fast: a bus with 160 signals takes the engine 0.6 ms a frame instead of 240.
- The engine's memory no longer grows in long runs. Changing glows and shadows, texts in many sizes,
  animations that start again and again, layers that went while an action waited, and repeated
  warnings all left something behind.
- Starting Play again with the pointer on a button, or changing the project's settings during Play,
  used memory that was free already. That can end in a crash.
- Letters no longer disappear after a while on graphics chips that allow only small textures.

### A stricter check for kits

- `--check` also compares every square of 16 × 16 pixels. A missing warning lamp or a wrong digit is
  small for a whole screen, and passed before; now it fails, and the difference picture has a yellow
  frame around the place.
- A kit builds with optimization unless you say otherwise. With Ninja or Make, the commands of its
  README made a slow engine before.

### Projects from someone else

- A data feed that came with a project waits until you allow its address: in Play, on a previewed
  device and in HmiCraft Player. Before, Play connected to it without a word.
- The names, units and CAN names in a project cannot become build commands, code or settings of a
  kit any more, and a kit's texts hold no characters that nobody sees.
- A kit, a Windows deploy and a web export hold a feed's address only when you turn on their
  data feed option, and never the name of the DBC file or the comments in it.

### Your work is safe

- **Restore** after a crash brings back new and renamed documents too, not only changed ones, and
  the autosave keeps them until they are saved. Files can be chosen one by one; one that is newer on
  disk starts unticked.
- A file that cannot be read (the marks of a merge conflict, broken JSON) is never overwritten: it
  is listed under Problems, and a save asks first.
- One file that cannot be written no longer stops the others, and the next save goes on from there.
- Closing with unsaved changes asks _Save_, _Don’t save_ or _Cancel_ and names what is unsaved.
- A field that only has the focus follows its value. When a file changed on disk or a change was
  undone meanwhile, leaving the field put the old value back.
- `Ctrl+S` and `F5` take over a value that is still being typed.
- A save asks before it replaces a file that somebody else changed, also while another question is
  open. The version that is given up is kept in `.hmicraft/backup/`. _Undo_ takes back your changes,
  never theirs.
- Documents follow their files when those are renamed or moved outside HmiCraft. When the whole
  project folder is moved while it is open, a save says so and writes nothing into the old place.
- An imported file never replaces one that is there. It gets a free name.
- Numbers keep their digits: CAN factors, coordinates and positions in 3D scenes are no longer
  rounded to four decimals. Only pixels are rounded, to two.

### Edits do what you see

- **Recording a state** adds up. A second drag, an arrow key or another stop of a gradient started
  from the design's value again and took the step before back. Auto-key had the same mistake.
- **None is recorded too.** Taking a shadow, a picture or a motion guide away in a state or at a key
  changed nothing. Now the state or the key says that there is none.
- **A typed value stays where it was typed.** Pressing another key of the Timeline or another layer
  gave it to that one, and closing the tab or the dialog lost it.
- **Dragging keeps bindings and tokens.** A layer whose `y` follows a signal lost the binding when it
  was dragged sideways. Now it moves on the free axis only, and a note says why.
- **Delete** removes what you clicked last. With an asset selected it also deleted the layer on the
  canvas, even after _Cancel_, and so did a second `Delete` after a key, a token or an asset was gone.
- After a text was edited on the canvas, the first click into a field gave the keys back to the
  canvas: `Ctrl+A` and `Backspace` then deleted every layer.
- **Dropped things** go where they belong. A component or a picture dropped on Layers moved the
  selected layer, and a file dropped beside the canvas could take the place of the whole editor.
- **Escape** in a field drops what was typed. It was stored before.
- **Ctrl+Z** works right after a click on a checkbox, on a list or in a field.
- **Numbers** can be typed as they are written: `0.05` as a trigger's value became 5. A trigger can
  also set a text to an empty one.
- **Copies belong together.** The button in a pasted group works on the pasted lamp, no longer on the
  original one. The same goes for expressions, motion guides and duplicated documents.
- **Group**, **Ungroup** and **Create component** leave every layer where it is, also inside a stack or
  a grid, in states and in animations. Only what the group itself had, such as its rotation or scale,
  goes with _Ungroup_. **Wrap in stack** goes by how the layers lie: side by side or one below the
  other, in the order you see.
- **Literal** keeps the color of each selected layer. With several layers all of them lost theirs.
- A binding on another layer (`nodes.<name>`) stays right when that layer is grouped, renamed or shows
  another component. It went blank until the project was opened again.
- The label of a component's number can be dragged like every other.
- `Delete` removes a stop of a gradient, and a color dragged in the token editor is one undo step.
- Undoing a new screen closes its tab, which stayed as a black view.
- The arrows of a 3D scene move a node from its own place, not from where an animation on show has it.
- A press on the word _shadow_ in the Inspector removed the shadow.

### The Claude panel keeps to what you set

- The **limit per message** holds also when replies break off: each repeat was paid without asking.
- **Permissions** go by what an edit does. Claude could delete a layer without the question by naming
  its place instead of the layer.
- When a request is refused or declined in the middle of a job, the work stays and _Try again_ goes on
  from there. Before, Claude forgot the job, and doing it again cost again.
- A chat is saved after every step, and closing the project while Claude works keeps it.
- A limit or permission set in one window holds in the others at once.
- A message that goes back into the box takes its pictures along.

### Fixed

- In a stack, the others did not move up when a layer was hidden. After a stack had been hidden and
  shown again, its buttons no longer reacted. A component with a free layout kept its old size when
  its label changed. This was wrong in Play, in HmiCraft Player and in kits: deploy a kit again.
- The canvas of a new project stayed black after the token editor had been open, screens that were
  opened together came up empty or far off, and a 3D scene stayed blank after opening the project
  again.
- With several tabs open the canvas turned white after some edits: every edit drew the overview map
  of every open tab, and the browser took the canvas's graphics context away. Now only the tab in
  front draws its map, which also makes editing with many open tabs faster.
- Changing the expression of a binding left its text or color empty on the canvas until the next
  change.
- The value menu (_Bind_, _Token_ …), the grid fields, the shadow list and the color code had lost
  their styles.
- Recording a state keeps gradients and other fills that belong together as one override.
- The first lesson left its own gauge invisible: its steps now say which value each key gets, and
  are done only when the animation shows something in the end.
- The names of negative CAN values, such as `R` for −1, were never shown.
- In the CAN tab a typed value such as `20,5` was sent as another number. Now it stays in the field,
  marked, and nothing is sent.
- The charger template counted the energy 60 times too high with a real signal for the power.
- Documents and kits with a name that Windows keeps for a device, such as `AUX`, can be saved and
  built.

## 1.0.0 — 19 December 2026

The first release of HmiCraft: an editor to design, try and hand over car and embedded HMIs, on
its own engine, Artz. It has been built and tested on Windows 10 and 11.

### Design

- An endless canvas: the device screen on a pasteboard where parts can be parked, rulers, guides,
  snapping, selection by the drawn shape (Alt+click for what lies below, right-click to choose any
  layer), wheel zoom, `Shift+1` everything, `Shift+2` the selection, and a minimap of the whole
  canvas in the corner (drag, click, wheel, double-click).
- Stacks and grids, constraints with min and max sizes, device profiles, components with
  parameters, design tokens, day and night themes, languages with plural rules.
- Pictures, SVG imported as layers, text with real shaping, glow, blur and gradient strokes.
- Animations on a timeline with layers, weights, blending and fades, and motion guides.
- 3D scenes: glTF models, environment light, cameras and a 3D library of cars, road users, road and
  a driver assistance view.
- New items get a free name and are renamed in place: no naming dialogs.

### Behavior and data

- States and transitions, triggers and actions, and an expression language with a static checker.
- Data documents: values, simulated signals, CSV sequences and WebSocket feeds.
- The **State map**: every state machine of a project as boxes and arrows, editable on the map,
  with a live view while the prototype plays.
- **CAN signals**: DBC import, signals bound to data fields, a simulated bus, writes, a 500-frame
  monitor, replay of candump and ASC logs, the CAN tab beside the Inspector, and a bridge example
  for a real adapter.

### Try it

- Play in the editor, preview on a phone or tablet over the LAN (token protected, off by default),
  export to the web, and play in a Windows program, HmiCraft Player.

### Hand it over

- _File › Deploy_ makes an **integration kit** for a QNX cluster, for Android or for another
  platform: the design's data package, its data contract as JSON and a C header, Artz in source
  with a CMake build, a template app with four places to fill in and a working Windows version,
  reference frames with a `--check`, and a brief for a coding agent.

### Claude in HmiCraft

- The Claude panel with **Ask** and **Build** modes and **permissions** per kind of change (allow,
  ask me, never), with approval cards in the chat.
- Concepts from words, a working screen from a picture, plans with questions, a project brief and
  saved chats. Claude Code can connect over a local link (_Tools › Connect Claude Code…_).

### Start

- A start page with ten designed starter templates in a gallery (car, two wheels, home and
  industry), six lessons, the Learn panel and the Drive Demo tutorial.

### Artz, the engine

- One C++ engine for the editor (WebAssembly on WebGL 2) and the target (OpenGL ES 3.0): logic,
  layout (Yoga), text (HarfBuzz, FreeType), 2D and 3D drawing, data feeds and CAN, behind a C
  interface, `artz_engine.h`.

### Checks

- 3,242 unit tests, the behavior tests of the specification, golden pictures, an outside check
  against other people's programs (a browser's layout, text and colors; JavaScript's number and
  plural rules; a second PNG library), the kit check, and a smoke test of the built desktop app.

### Known limits

- Windows only so far; the code for macOS and Linux has not been built or tested.
- No device has run a kit yet; the kit's `--check` is how a team proves it on theirs.
- Not for safety functions (QM content only).
- No signed installer.
- CAN has not been tried with a real adapter.

### License

- Business Source License 1.1: free to use, change and share except in production. Each version
  becomes available under the Apache License 2.0 on its change date (19 December 2030 for 1.0.0).
