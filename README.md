<h1 align="center">HmiCraft</h1>

<p align="center">
  <strong>Design car and embedded HMIs that run, and hand them over to the car's own software.</strong>
</p>

<p align="center">
  <img src="Docs/images/editor.webp" alt="The HmiCraft editor with an instrument cluster on the canvas, its layers, animation timeline and inspector" width="840">
</p>

<p align="center">
  <a href="https://github.com/krishgokul92/HmiCraft/releases/latest">Download for Windows</a> ·
  <a href="CHANGELOG.md">What's new in 1.2.0</a> ·
  <a href="Docs/spec/README.md">Specification</a> ·
  <a href="LICENSE">License</a>
</p>

---

HmiCraft is a desktop editor for instrument clusters, center displays, head-up displays and the
screens of bikes, chargers and machines. You draw the screens, give them states, data and real CAN
signals, try them in Play, and hand them over as a kit that a car's software team builds for its
own hardware.

Everything is drawn and run by **Artz**, HmiCraft's own engine in C++. The same code draws the
canvas in the editor and runs on the target, so what you design is what the screen shows.

## Made in HmiCraft

Instrument clusters designed in HmiCraft and drawn by its engine:

<p align="center">
  <img src="Docs/images/caldera-cluster.webp" alt="Caldera, a petrol sports sedan cluster" width="840">
</p>
<p align="center">
  <img src="Docs/images/alpenglow-cluster.webp" alt="Alpenglow, a hybrid SUV cluster" width="840">
</p>
<p align="center">
  <img src="Docs/images/hybrid-cluster.webp" alt="A hybrid cluster with driver assistance" width="840">
</p>
<p align="center">
  <img src="Docs/images/ev-cluster.webp" alt="The EV cluster template" width="840">
</p>
<p align="center">
  <img src="Docs/images/sport-cluster.webp" alt="The sport cluster template" width="840">
</p>

## In a vehicle

Play shows your running screens inside a vehicle of real size, from the driver's or the passenger's
seat, by day, at dusk and at night: in a sedan, an SUV, a coupe, on a motorcycle, a scooter or in a
three-wheeler. Two of the clusters from above and two templates, running in Play:

<p align="center">
  <img src="Docs/images/vehicle-suv.webp" alt="The Alpenglow cluster and center screen in an SUV by day, from the driver's eyes" width="840">
</p>
<p align="center">
  <img src="Docs/images/vehicle-coupe-night.webp" alt="The Caldera cluster and center screen in a coupe at night" width="840">
</p>
<p align="center">
  <img src="Docs/images/vehicle-motorcycle.webp" alt="The motorcycle dash template on a motorcycle" width="414">
  <img src="Docs/images/vehicle-three-wheeler.webp" alt="The three-wheeler template in a three-wheeler at dusk" width="414">
</p>

## For your client

_File › Client demo…_ makes one HTML file with your running prototype and a panel of buttons. Your
client opens it in a browser, tries the use cases and marks each one as OK or not OK. Here one
button plays a whole drive in the Caldera cluster, for a client we made up:

<p align="center">
  <img src="Docs/images/client-demo.webp" alt="A client demo in the browser: the Caldera cluster drives with its assistance view, and below it are buttons for use cases, drive modes, gears, fuel and warning lamps" width="840">
</p>

## Templates

Twelve designed templates come with HmiCraft, ready to play and to make your own. Besides the two
clusters above:

<p align="center">
  <img src="apps/editor/src/home/pictures/templates/compact-cluster.webp" alt="Compact cluster template for a 7 inch display" width="414">
  <img src="apps/editor/src/home/pictures/templates/three-wheeler.webp" alt="Three-wheeler template" width="414">
</p>

<p align="center">
  <img src="apps/editor/src/home/pictures/templates/infotainment.webp" alt="Center display template" width="414">
  <img src="apps/editor/src/home/pictures/templates/hud.webp" alt="Head-up display template" width="414">
</p>
<p align="center">
  <img src="apps/editor/src/home/pictures/templates/motorcycle.webp" alt="Motorcycle dash template" width="414">
  <img src="apps/editor/src/home/pictures/templates/machine-panel.webp" alt="Machine panel template" width="414">
</p>
<p align="center">
  <img src="apps/editor/src/home/pictures/templates/companion-app.webp" alt="Companion app template" height="240">
  <img src="apps/editor/src/home/pictures/templates/ebike.webp" alt="E-bike display template" height="240">
  <img src="apps/editor/src/home/pictures/templates/charger.webp" alt="Charging station template" height="240">
  <img src="apps/editor/src/home/pictures/templates/thermostat.webp" alt="Thermostat template" height="240">
</p>

## What you can do

**Design.** An endless canvas around the device screen, with stacks, grids and constraints,
components with parameters, design tokens, day and night themes, languages, SVG import, glow,
blur and gradient strokes, and a minimap of the whole canvas.

**Bring it to life.** States and transitions, triggers and actions, an expression language,
animations on a timeline with layers and motion guides, and the **State map**: every state
machine of a project as boxes and arrows you can edit, lit up live while it plays.

**Connect real data.** Simulated signals, CSV drives, WebSocket feeds and **CAN**: import a DBC
file, bind its signals, run a simulated bus, watch the frames and replay a log.

**Add depth.** 3D scenes with glTF models, environment light and a library of cars, road users,
roads and a driver assistance view.

**See it in the vehicle.** The displays have their real size in millimeters, so the view tells how
far away they are, how large the letters appear, and what the steering wheel hides, for short,
average and tall drivers. Type in the seat, wheel and display positions of your own vehicle, use a
cabin model of your own, or put two projects into one car: the cluster of one team beside the
center screen of another.

**Try it.** Play inside the editor, preview on a phone or tablet over your network, export to the
web, or play full screen in a Windows program, HmiCraft Player.

**Show it to your client.** HmiCraft reads your project and suggests the buttons: welcome
animation, drive modes, day and night, lamps, gears, speed, climate. Use cases set several values
at once or play a sequence, and you can make your own. The client needs no installation and no
internet, sees their own name and logo, and sends back one file with every mark, comment and
picture. You open it in HmiCraft, where the comments stand at the use cases.

**Hand it over.** _File › Deploy_ makes an integration kit for a QNX cluster, for Android or for
another platform: the design's data package, its data contract as JSON and a C header, Artz in
source with a CMake build, a template app with four places to fill in, reference frames with a
`--check`, and a brief for a coding agent.

**Design with Claude.** Describe a screen in words or add a picture of one, and Claude builds it
in your project: in **Ask** mode it only looks and answers, in **Build** mode it edits within the
permissions you set. Claude Code can also work on the open project over a local link.

## Get started

**Download.** Take the zip from the
[latest release](https://github.com/krishgokul92/HmiCraft/releases/latest), unpack it anywhere and
start `hmicraft-editor.exe`. It runs on Windows 10 and 11 and needs no installer. The program is
not signed yet, so the first time Windows asks: choose _More info_, then _Run anyway_.

**Start a project.** The start page has twelve designed templates that work in Play from the first
minute (clusters, a center display, a head-up display, a motorcycle dash, displays for an e-bike
and a three-wheeler, a phone app, a machine panel, a thermostat and a charging station) and six
short lessons. The [Drive Demo tutorial](Docs/tutorial/drive-demo.md) builds a complete sample step
by step, and [another one](Docs/tutorial/in-vehicle-view.md) puts your screens into a vehicle.

## Claude in HmiCraft

**In the editor:** choose **Ask Claude** in the toolbar and enter a Claude API key from the
[Claude Console](https://platform.claude.com/settings/keys). Anthropic charges your account; the
panel shows the cost and stops at a limit you set. The key stays in Windows' credential store.
What Claude reads, pictures included, is sent to Anthropic.

**From Claude Code:** open a project, choose _Tools › Connect Claude Code…_ and **Start**, then
ask Claude Code in that folder, for example _"Add a battery gauge to the Home screen."_ The link
is off until you start it and works only on this computer.

Every edit Claude makes is one Undo step, and nothing is saved until you save.

## Good to know

- **Windows only, for now.** The editor is built and tested on Windows 10 and 11. The code for
  macOS and Linux is there, but has not been built or tested.
- **Kits are proven on Windows.** Each kind of kit is built and checked against its reference
  frames on Windows. No QNX or Android device has run one yet; the kit's `--check` is how a team
  proves it on theirs.
- **The vehicles are a design aid.** Their numbers were measured on real vehicles
  ([sources](Docs/plans/in-vehicle-view.md#14-sources)), but they are no certain model, and what the
  view says is no proof for an approval.
- **A client demo holds the whole project,** also screens that no button reaches, and a skilled
  person can read it. It was tried in Chrome and Edge on Windows, not yet in Firefox, Safari or on
  a phone.
- **Not for safety functions.** HmiCraft has no functional-safety process. Use it for content
  without a safety rating (QM).
- **Your work stays yours.** Projects are plain files in your folders. No account, no tracking,
  and no network traffic unless you start it. A data feed in a project that someone gave you waits
  until you allow its address.

## How it is checked

| Check                           | What it proves                                                                                                                                      |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit tests (`pnpm test`)        | The packages and the editor do what their tests say: 4,303 tests                                                                                    |
| Behavior tests                  | The engine's logic gives the answers the specification asks for                                                                                     |
| Golden pictures (`pnpm golden`) | The engine's pictures have not changed                                                                                                              |
| Outside check                   | The engine agrees with programs other people wrote: a browser's layout, text and colors, JavaScript's number and plural rules, a second PNG library |
| Kit check                       | A deployed kit is complete, builds by itself and draws its reference frames                                                                         |
| Desktop smoke test              | The built app starts, opens, plays, saves, previews and deploys                                                                                     |

All of them pass for 1.2.0 ([status](Docs/acceptance/v1-status.md)).

## Build from source

You need Node.js 22.12 or newer and pnpm 12 (through `corepack`). For the desktop app also
[Rust](https://rustup.rs) with the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/),
and for HmiCraft Player and the kits Visual Studio 2022 with C++ and CMake.

```powershell
git clone https://github.com/krishgokul92/HmiCraft.git
cd HmiCraft
corepack pnpm install
corepack pnpm dev
```

`pnpm dev` runs the editor in a browser at http://localhost:1420. The desktop app:

```powershell
node native/tools/fetch-deps.mjs
node native/tools/player-exe.mjs
cd apps/editor
corepack pnpm exec tauri build --no-bundle
```

The first two lines build HmiCraft Player and gather the kit sources
([native/README.md](native/README.md#build)); without them the app runs, but _Play in a Windows
program_ and _Deploy_ are missing. The app is
`apps/editor/src-tauri/target/release/hmicraft-editor.exe`.

| Command               | What it does                                                                 |
| --------------------- | ---------------------------------------------------------------------------- |
| `pnpm check`          | Format check, lint, type check and tests: run it before every commit         |
| `pnpm test`           | Unit, behavior and round-trip tests                                          |
| `pnpm golden`         | Golden pictures in a pinned browser ([tools/golden](tools/golden/README.md)) |
| `pnpm perf`           | Performance report ([tools/perf](tools/perf/README.md))                      |
| `pnpm codegen`        | Regenerate schema types and validators after editing `packages/schema`       |
| `pnpm licenses:check` | Fail on a dependency license outside the allowed list                        |
| `pnpm notices`        | Regenerate `THIRD_PARTY_NOTICES.md` after a dependency change                |

## Inside

```
apps/editor/            The editor: React UI, and the Tauri shell in src-tauri/ (Rust)
apps/player/            Play, device preview and web export pages
native/                 Artz, the engine in C++: logic, drawing, HmiCraft Player, the kit
packages/               Schema, expressions, model, the engine as WebAssembly, the standard
                        library and templates, deploy
conformance/            Behavior tests and golden pictures
samples/drive-demo/     The Drive Demo sample
samples/own-cabin/      An example of a cabin model for the in-vehicle view
Docs/spec/              The specification
Docs/acceptance/        Release status, traceability, performance
tools/                  Golden pictures, acceptance, performance, 3D models, the cabins
```

## License

HmiCraft and Artz are under the [Business Source License 1.1](LICENSE): you may read, use, change
and share them for anything but production use. On 19 December 2030 this version becomes
available under the Apache License 2.0. The libraries HmiCraft uses keep their own licenses
([THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)).

Copyright 2026 The HmiCraft authors.
