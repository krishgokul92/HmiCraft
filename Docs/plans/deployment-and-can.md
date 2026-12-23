# Deployment to car hardware and CAN signals: plan

Status: **stage 1 (CAN) built and committed (26533a7), 18 December 2026. Deployment rewritten on 19 December 2026** around how a car's software team takes in an HMI: Deploy makes an *integration kit* for QNX (instrument cluster), Android (infotainment) or another platform. HmiCraft provides the way and the provisions, not ready-built QNX or Android bundles: each kit carries the engine in source, the design's data package, its data contract, a template app and a brief, and a coding agent helps the car's team build it for their board. **Stage 2 built on 19 December 2026 and released in HmiCraft 1.0.0 the same day:** the Deploy dialog with its targets, kits written by the desktop app, the data contract, the template app with its Windows version, the check, and `native/tools/kit-check.mts`, whose 27 checks pass for each target (§ 3.8). Stage 1 built: the format (02 § 2.13.1), the bus in the C++ logic (05 § 5.9.1: decoding, simulated bus, writes, log, replay), CAN over the data feed, the editor protocol (08), the C interface (`artz_can_frame`, `artz_on_can_send`, `artz_can_simulate`), the DBC reader and import command with project checks, the bridge example (`tools/can-bridge/`), and the editor's screens (07 § 7.10 Import DBC and CAN badges, § 7.23 the CAN tab beside the Inspector). Checks: 6 behavior tests in both runners, C++ unit tests, a CAN round trip in `native/tools/feeds-check.mts`, model and editor tests, and a run in the browser. Not done: a test with real python-can and a real adapter (none here). This is the last part of version 1; everything not named here moves to version 2 (section 10).

## 1. In short

- **How a car gets its HMI.** Nobody puts a player program on a car's chips. The car's software team builds its own program for the ECU, with its own compiler and operating system. The HMI comes to them as **source or a library** they build in, a **data package** with the design, and a clear **list of the values** it needs. Their program goes into the ECU's software image and is flashed with it.
- **Deploy in HmiCraft makes that hand-over: an integration kit.** It builds the **data package** for the target (screens, logic, fonts, pictures) and the **data contract** (every value the HMI reads and writes, as a generated C header), and adds the **engine in source** with its CMake build, a **template app** and a **brief**.
- **Targets in the dialog:** **QNX** for the instrument cluster, **Android** for infotainment, and **another platform** by name. The kits are the same; the brief and the README name what the target needs (for QNX: its Screen display system, EGL, its compiler and how to add the app to an image; for Android: a full-screen native app, EGL, the NDK and an `.apk`).
- **HmiCraft provides the way, not the bundles.** No QNX or Android tools are downloaded, and no libraries or apps are built for them here. The car's team builds the kit where their SDK is.
- **A coding agent helps them further.** The template's frame loop, check and signals are finished; four marked places are left for the system (display and context, touch and keys, showing the frame, the log). The brief (`AGENTS.md`) tells a coding agent such as Claude Code what to fill in, the rules, and how to prove the result: *"Build this for our i.MX 8 cluster with QNX 8.0"*.
- **One check for every kit:** the app started with `--check` draws the project's reference frames on the target and compares them with the pictures HmiCraft drew when it deployed. It ends with pass or fail and saves the pictures, so a person or an agent can see what differs.
- **Proved here on Windows:** a kit made by Deploy builds from its own folder with the template's Windows version, and its check passes. That is the same path the car's team and the agent follow on their board.

## 2. What exists today

| Part | State |
|---|---|
| Engine (C++) | Draws with OpenGL ES 3.0. The host program owns the window and the OpenGL context, and the engine draws into any framebuffer. Reads `.hcpkg` packages from a file or from memory. C interface `artz_engine.h`: values in, writes out, CAN frames, touch and keys, one frame at a time |
| Windows | HmiCraft Player, *File › Deploy › Windows…* (a folder with the player and the package, the PC demo), *Play › Play in a Windows program* |
| Data feeds | The WebSocket feed: WinHTTP on Windows, and our own client on plain sockets for every other system (§ 3.6) |
| CAN | Stage 1 done: DBC import, decoding in the engine, the CAN tab, the bridge, `artz_can_frame` |
| QNX, Android, other systems | Integration kits in source with a template app and a brief (§ 3, built in stage 2); nothing is built for them here. The engine is plain C++17 and OpenGL ES 3.0 |

## 3. Deploy: integration kits

### 3.1 What Deploy makes

*File › Deploy* is a submenu with the four targets; each opens one dialog (07 § 7.24) with the targets **QNX — cluster**, **Android — infotainment**, **Other platform** (you type its name), and **Windows — PC demo** (the earlier deploy, unchanged). For the first three it writes a folder, for example:

```
DriveDemo-qnx/
  README.md              what the kit is, how to build it, connect the signals and check it
  AGENTS.md              the brief for a coding agent (CLAUDE.md points to it)
  CMakeLists.txt         builds engine/ and app/ with any CMake toolchain
  data/
    DriveDemo.hcpkg      the data package
    DriveDemo.contract.json
    app.cfg              the app's settings: start screen, device, theme, language, size, desk mode
    check/               the reference frames for --check (frames.txt and a PNG per screen)
  include/
    artz_engine.h          the engine's C interface
    drive_demo_data.h    the data contract, generated
    hmi_project.h        the project's name and package, for the app
  engine/                the engine in source, its CMake build and its libraries' licenses
  app/
    platform.h           the four places of a system
    platform_template.cpp  the empty one, which stops the build until it is filled in
    windows/             the four places for Windows, working, to compare with
    app.cpp, main.cpp    the rest of the app: settings, frame loop, check; the same everywhere
    signals.cpp          where the car's signals come in
    common/              settings, the check and its PNG reading, shared with HmiCraft Player
```

Deploying needs no compiler and no QNX or Android tools. The editor packs the project and makes the contract, the settings, the frame list and the texts; the desktop app copies the engine in source and the template from its resources (gathered by `native/tools/kit-source.mjs`, about 1,000 files and 14 MB), and HmiCraft Player draws the reference frames. A later deploy into the same folder replaces `data/`, `include/`, `engine/`, `app/common/` and the texts, and keeps the rest of `app/`, which may hold a port. The folder's mark (`.hmicraft-kit`) is written first, so a deploy that fails half way can be done again into the same folder.

### 3.2 The data package

The project's package as today (`.hcpkg`, 12):

- The whole project: every screen, theme and language. The dialog's choices (start screen, display, theme, language, desk mode) go into the app's settings, `data/app.cfg`, and the display's size into the reference frames.
- Pictures exact, or compressed to ETC2, which every OpenGL ES 3.0 graphics chip reads: a choice in the dialog (exact by default).
- The same project gives the same file on every computer, and every section carries a hash (12 § 12.1). The kit's README records the package's hash, so the car's team can tell which design is in their build.
- Read from a file, or from memory with `artz_load_bytes` when the car's program keeps it in flash or links it into its image.

### 3.3 The data contract

Every value the HMI reads, and every value it writes back, from the project's data sources: path, type, unit, range, named values, start value, and the CAN signal it comes from. Written twice:

- `DriveDemo.contract.json`, for tools and for the agent.
- `drive_demo_data.h`, plain C that C++ can use too, so the car's code sets values by name and type and the compiler catches a wrong name:

```c
/** km/h, 0 to 180. A number. No value until the car sets it. In the editor and with --demo: sine
    between 0 and 180, every 20000 ms. CAN: VehicleStatus.VehSpd (0x123), no value after 1000 ms
    without it. */
#define DRIVE_DEMO_VEHICLE_SPEED "data.vehicle.speed"
DRIVE_DEMO_INLINE void drive_demo_set_vehicle_speed(artz_engine* engine, double value) {
  artz_set_number(engine, DRIVE_DEMO_VEHICLE_SPEED, value);
}

/** A text. No value until its first frame. CAN: VehicleStatus.Gear (0x123), no value after
    1000 ms without it. */
#define DRIVE_DEMO_VEHICLE_GEAR "data.vehicle.gear"
DRIVE_DEMO_INLINE void drive_demo_set_vehicle_gear(artz_engine* engine, const char* text) { … }
#define DRIVE_DEMO_VEHICLE_GEAR_P "P"
#define DRIVE_DEMO_VEHICLE_GEAR_D "D"

/** A number. At the start: 80. The HMI writes it (artz_on_write). */
#define DRIVE_DEMO_SETTINGS_BRIGHTNESS "data.settings.brightness"
```

Every value gets a setter by its type (a number, yes or no, a text, or JSON for lists and objects) and its path as a macro, which is also what `artz_on_write` reports. `DRIVE_DEMO_INLINE` is `static inline`, or `static __inline` for older C compilers.

A project with a CAN catalog can skip the setters: the car's program passes the raw frames with `artz_can_frame`, and the engine decodes them as in the editor.

### 3.4 The template, the brief and the agent

- **The template** (`app/app.cpp`, `app/platform.h`): the settings, the frame loop, the check and the signals are finished and the same on every system. Four places, in one file per system, are left: open the display and an OpenGL ES 3.0 context; hand touch, keys and size changes to the engine; show the frame; the log. `app/windows/platform_windows.cpp` fills them for Windows; it builds and runs here, so the template is known to work. `app/platform_template.cpp` stops the build with the brief's message until someone fills it in.
- **Signals** (`app/signals.cpp`): where the car's CAN driver or signal service connects: frames in with `artz_can_frame` and out with `artz_on_can_send`, or the contract's setters. For the desk, the app can also connect to the editor's data feed or a CAN bridge (`--feeds`).
- **No made-up values:** the app runs without the editor's simulation (05 § 5.9). A signal has no value until the car sends it, a CAN message that stays away longer than its time limit loses its values, and `artz_set_none` takes one away when a sensor fails. `--demo` turns the simulation on, for a show. The README lists the values that start with one of the design's own.
- **The brief** (`AGENTS.md`, with `CLAUDE.md` pointing to it): what the kit is; the rules (do not change the engine; use only `artz_engine.h` and the contract header; stop and report if the board has no OpenGL ES 3.0); the steps (find the board's compiler and graphics library, write the CMake toolchain file, fill in the four places, build, run `--check`, look at the pictures); and what done means (the check passes; the time to the first picture and per frame are written in `PORT.md`).
- **The target's section** of the brief and the README, written from the systems' public documentation and nothing built here:
  - **QNX (cluster):** QNX 8.0; a full-screen window on QNX Screen with EGL; touch and keys from Screen's events; QNX's compiler (`qcc`) through CMake; the log to QNX's system log; how to add the app and the package to a QNX image's build file.
  - **Android (infotainment):** Android 8.0 and newer; one full-screen native app (Android's NativeActivity) with EGL on its window; touch, keys, pause and resume; the package inside the app, read into memory; the NDK through CMake, packed into an `.apk`; the log to Android's log. Kotlin or Java code reaches the C interface through JNI.
  - **Other platform:** the name you type, and the general steps only.
- **How it is used:** open a coding agent in the kit's folder, on the machine with the board's SDK, and say *"Build this for our i.MX 8 cluster with QNX 8.0; the SDP is in C:\qnx800"*. The kit works with any agent that reads files and runs a compiler; it costs nothing until someone uses it.

### 3.5 The check

- At Deploy, HmiCraft Player draws the reference frames from the very package in the kit (`--record-check`): every screen of the project as the start screen, after 90 logic steps (1.5 s) with the editor's simulation, at the device's size, with `time.now` fixed at 15 January 2026, 09:41 UTC. They go to `data/check/` as PNG pictures, with `frames.txt` listing them and the limits.
- `app --check` draws the same frames with the same code (`app/common/check.cpp`, through `artz_picture`), compares them, writes `check-result/report.txt`, its own pictures and a difference picture for each frame that fails, and ends with 0 for pass, 1 when a frame differs and 2 when it could not run. It passes when at most 2 % of the pixels differ by more than 4 of 255 steps and at most 0.2 % by more than 16, and when in no square of 16 × 16 pixels, wherever it lies, more than 12 pixels differ by more than 32 steps (screens with a 3D view: 32 pixels, 64 steps).
- For this the engine's C interface gained `artz_options.clock_ms` (a fixed clock), `artz_loading` and `artz_picture`. The PNG pictures are read and written by our own small code (`app/common/png.cpp`), so the app needs no library.
- It also reports the time to the first picture and the time per frame, split into logic and drawing.
- Small differences between graphics chips (edges, rounding) are allowed by the measure. A missing picture, a wrong font or a wrong layout fails. So does a missing warning lamp or a wrong digit: they are nothing for a whole screen (0.04 % of its pixels), but not for their square.
- The square's limits are measured, not guessed. On 112 frames of our templates, demos and test projects, the chips of two makers never differed by more than 16 steps in 2D; in 3D, 6 pixels of a square differed by more than 32, and one by more than 64. A browser's software graphics draws single lines along a car's edges differently, up to 18 pixels of a square by more than 64: that is why screens with a 3D view get more room. Against that stand 1,945 visible changes to 17 designs, one element taken away or one digit changed: the limits for the whole screen alone find 17 % of them, the limit of 2D 99.6 % (every digit; seven thin lines are missed), the limit of 3D 87 % (thin lines and the digits of very small labels can pass).

### 3.6 Groundwork already done

Done on Windows, without downloads (18 December 2026), and part of every kit's engine:

- **The engine's own WebSocket client** (`native/engine/src/websocket.{h,cpp}`, `feeds_sockets.cpp`): plain `ws://` on the system's sockets, with the same reconnecting and states as Windows' WinHTTP client. Every system except Windows uses it for the desk mode (`--feeds`); Windows uses it with `ARTZ_FEEDS=sockets`. Checked by unit tests (the examples of RFC 6455 and FIPS 180) and by `native/tools/feeds-check.mts --sockets`, which runs HmiCraft Player against a server: values, writes, connecting again, and the CAN round trip all pass. `wss://` says that it needs a later version.
- **The app's settings, shared** (`native/player/common/settings.{h,cpp}`): the command line and a settings file, the same for every system, with unit tests. The Windows player and the kits' app use them; `artz_load` now reads UTF-8 paths on Windows too.

The earlier Linux target is dropped, and with it WSL 2, the ARM64 cross compiler and QEMU. Linux is reached like any other platform, through a kit.

### 3.7 What is checked, and what is not

| What | Where | How |
|---|---|---|
| The kit | Windows, this computer | `native/tools/kit-check.mts` makes a kit as Deploy does, builds it from its own folder with CMake and Visual Studio (the contract header compiles as C++ and as C on the way), and runs `--check`: it passes, and fails with a difference picture when a reference frame is swapped for another, or has a lamp of 20 × 20 px that the app does not draw |
| Two graphics chips | Windows | The reference frames come from HmiCraft Player, which asks for the faster chip of a laptop with two; the kit's app runs on the other one |
| The template | Windows | Without its four places it stops the build with the brief's message |
| The brief | Windows | Every path and function the README and the brief name is in the kit |
| QNX, Android, other systems | Not here | Nothing is built for them in HmiCraft. Their sections are written from public documentation; the car's team, or their agent, builds and checks the kit on their board with `--check` |
| CAN | The simulated bus and replay (stage 1) | The template's `signals.cpp` shows where frames go in and out; no real bus here |

### 3.8 Result of stage 2

`kit-check.mts` on the Drive Demo, for each of the three targets: all 27 checks pass. The kit builds by itself in about 75 s; HmiCraft Player draws the 6 reference frames; `--check` passes with differences of 1 to 2 steps of 255 on the 2D screens and a few edge pixels of the 3D car (0.003 % beyond 16); a wrong frame fails with 7 % of its pixels beyond 4; the app plays 60 frames; the first picture comes about 0.6 s after the start. Also: 5 new C++ unit tests (the PNG code against stb_image and against pictures a browser wrote, damaged files, `frames.txt`, comparing), 7 tests of the contract and the kit's texts, 2 of the editor's Deploy, 2 of the desktop app's kit writing; the desktop smoke test deploys a QNX kit through the dialog in a debug build (6 reference frames drawn by the bundled HmiCraft Player), and passes 10 of 10 on the release build too. All 3,139 package tests, the 75 C++ unit tests and the 479 behavior tests of the C++ logic pass.

## 4. CAN signals

### 4.1 The signal catalog

- **Import DBC**: the common text format for CAN signal catalogs. It is read by our own code (no library to download).
- Each signal becomes a data value of the project, with how it sits in its frame: message id, start bit, length, byte order, signed or not, scale and offset, unit, range, and named values (`0 = Off, 1 = On`). Messages keep their send interval.
- The catalog is stored in the project's own format (a data source with CAN fields), so the Data panel shows and edits it. The catalog records the DBC file's name; importing the file again updates the signals and keeps the project's links (the file itself is not copied into the project).
- You choose which signals to bring in (a large DBC has thousands), and you can rename the data value a signal feeds (`data.vehicle.speed` ← `VehSpd_Kph`).
- CAN FD (frames of up to 64 bytes) is included; it costs little.

### 4.2 One decoder for the editor and the car

Turning frames into values, and values into frames, is written once in C++ and used by the editor (as WebAssembly) and by every kit. What you see in the editor's simulation is what the car will decode.

### 4.3 Simulation in the editor

A **CAN** tab beside the Inspector while Play runs:

- **Time limits:** a message that stays away longer than its time limit loses its values (`null`), and the design shows what it has for that. Importing a DBC file sets a limit for each message with a send interval (five intervals, at least a second; with multiplexed signals five rounds of all pages); the tab changes it.
- **Simulated bus:** each signal still uses its simulation (a value, a wave, a CSV recording, as today), but now goes through a real frame, at its message's send interval, and is decoded back. Wrong byte orders and scales show up here, not in the car.
- **Bus monitor:** the frames on the bus, with their ids, bytes and decoded signals; hold and go on.
- **Send a frame** by setting a signal's value in its message.
- **Replay a recording** of a real bus: candump `.log` and Vector `.asc` (both text formats), at real speed or faster, looping.
- **Writes back:** when the HMI writes a value that belongs to a CAN signal (a button, a setting), the frame it would send shows in the monitor.

### 4.4 A real bus

| Where | How |
|---|---|
| The kits (QNX, Android, other) | The template's `signals.cpp` passes frames from the car's CAN driver or signal service in with `artz_can_frame`, and hands the HMI's frames to it from `artz_on_can_send`. The driver differs per board, so the car's team (or their agent) writes this part; the kit shows where |
| The editor, on Windows | A small **CAN bridge**: the data feed (WebSocket) carries raw frames; any CAN tool can send them. We provide an example bridge script for python-can, which supports most USB CAN adapters (PEAK, Kvaser, Vector, …). The user installs python-can; HmiCraft does not ship it |
| Windows player, and a kit on the desk | The same bridge, through `--feeds`: a board on the desk gets a real bus from a USB adapter on a PC |

Direct support for the adapter makers' own Windows libraries (PEAK, Vector, Kvaser) is version 2: each needs their SDK and its license terms.

## 5. What stays the same

- The engine's logic and drawing: the reference pictures and behavior tests run unchanged on every target.
- The project format: nothing new for the kits. The contract is made from the data sources as they are.
- The editor's workflow: one Deploy dialog for every target.

## 6. Stages

| Stage | What you get | Needs | Size |
|---|---|---|---|
| 1. CAN | Done (26533a7) | — | L |
| 2. Integration kits | The Deploy dialog with its targets; the data package for the target; the contract (JSON and C header); the reference frames and `--check`; the template app with its Windows version; the engine in source with its CMake build; the README and the agent's brief, with the QNX, Android and other-platform sections. All checked on Windows (§ 3.7). Built on 19 December 2026 (§ 3.8) | Nothing new | L |

This is the last stage of version 1. It ends with its checks green, a kit of the Drive Demo for you to look at, and pictures.

## 7. Downloads and accounts

None. No QNX, Android or other tools are downloaded or installed; WSL 2, Ubuntu's packages and QEMU are not needed either.

## 8. Decisions for you

I recommend the first column.

| # | Recommended | Alternative | Why |
|---|---|---|---|
| 1 | **Kits in source with a brief; no QNX or Android bundles** | Ready-built QNX and Android libraries and apps | Decided by you on 19 December 2026: HmiCraft provides the way, and an agent helps the car's team further |
| 2 | **No code for QNX or Android that was never built:** the brief names the exact interfaces and the agent writes the four places with the real SDK | First drafts of the QNX and Android code, written from documentation but never compiled | Code that was never compiled would be a guess; the brief plus the check is honest and still makes the port quick |
| 3 | **The contract header in plain C** | C++ only | Cluster software is often C; C++ can use it as it is |
| 4 | **The agent's brief as `AGENTS.md` in the kit**, for any coding agent | A button in HmiCraft's chat panel | Building needs the board's SDK, which is where the kit is copied, not in the editor |
| 5 | **Keep *Deploy › Windows* as the PC demo** | Remove it | Already built; the easiest way to show a design on a laptop |

## 9. Checks

- The data contract: tests that the JSON and the header list every value with the right type, unit, range and CAN signal, and that the header compiles as C and as C++.
- The kits: a deploy of the Drive Demo for each target, checked for its files; the kit built from its own folder on Windows; `--check` passing there, and failing when a picture is changed on purpose.
- The brief: a test that every path, command and function it names is in the kit.
- The editor: the Deploy dialog's tests, and the desktop smoke test of the built app.

## 10. Version 2

Not in this plan, as you asked:

- Ready-built and tested kits for QNX and Android (libraries, reference apps, an `.apk` signed by HmiCraft), tested in their emulator and virtual machine; more systems (Linux with a Yocto layer, INTEGRITY); Vulkan.
- A Kotlin view for Android apps; Android Automotive car properties; VSS signal catalogs.
- Several displays from one engine (cluster and head-up display).
- Functional safety: warning lamps that must be certified are drawn by a separate safety path, not by the HMI; HmiCraft would only show their state.
- AUTOSAR ARXML, LIN, FlexRay, SOME/IP, J1939, diagnostics (UDS, ISO-TP).
- Adapter makers' own libraries (PEAK, Vector, Kvaser) inside HmiCraft.
- Encrypted feeds (`wss://`), over-the-air updates, secure boot, signing for production.
- Speed tuning for a particular board.
