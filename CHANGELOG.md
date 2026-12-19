# Changelog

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
