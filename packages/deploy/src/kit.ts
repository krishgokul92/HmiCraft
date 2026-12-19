/**
 * The files of an integration kit that come from the project (Docs/plans/deployment-and-can.md
 * § 3): the data package, the data contract, the app's settings, the list of reference frames,
 * the build file, the README and the brief for a coding agent. The rest of a kit, the engine in
 * source and the template app, is the same for every project (native/tools/kit-source.mjs); the
 * desktop app copies it and then draws the reference frames.
 */
import {
  cName,
  contractGaps,
  contractHeader,
  contractJson,
  type ContractValue,
  type DataContract,
} from './contract';

export type KitTarget = 'qnx' | 'android' | 'other';

export interface KitFrame {
  /** The screen's id; the picture's name comes from `title`. */
  screen: string;
  title: string;
  width: number;
  height: number;
}

export interface KitInput {
  target: KitTarget;
  /** For `other`: what the user calls the system ("R-Car H3 with INTEGRITY"). */
  platformName?: string;
  projectName: string;
  /** The packed project (`.hcpkg`). */
  package: Uint8Array;
  contract: DataContract;
  /** The screens whose pictures the check compares, at the device's size. */
  frames: readonly KitFrame[];
  device: string;
  theme: string;
  locale: string;
  /** null: the project's start screen. */
  startScreen: string | null;
  size: { width: number; height: number };
  /** The desk mode: the project's data feeds (`--feeds`). */
  feeds: boolean;
  /** HmiCraft's version, for the README. */
  version?: string;
}

export interface KitFile {
  /** Below the kit's folder, `/` between folders. */
  path: string;
  bytes: Uint8Array;
}

/** `time.now` of the reference frames: 15 January 2026, 09:41 UTC (as the golden pictures). */
const KIT_CLOCK_MS = Date.UTC(2026, 0, 15, 9, 41, 0);
/** Logic steps before a reference frame: 1.5 s at 60 frames a second. */
const KIT_FRAME_STEPS = 90;

const TARGETS: Record<KitTarget, { title: string; folder: string }> = {
  qnx: { title: 'QNX (instrument cluster)', folder: 'qnx' },
  android: { title: 'Android (infotainment)', folder: 'android' },
  other: { title: 'another platform', folder: 'platform' },
};

/**
 * The C name of a project's contract (`drive_demo` from "Drive Demo"); never `hmikit`, which the
 * kit's own macros use (`HMIKIT_NAME`, `HMIKIT_PACKAGE`, `HMIKIT_CONTRACT_VALUES`).
 */
export function kitPrefix(projectName: string): string {
  const prefix = cName(projectName, 'project');
  return prefix === 'hmikit' ? 'hmikit_project' : prefix;
}

/** "DriveDemo" from "Drive Demo": a file name without spaces. */
export function packageName(projectName: string): string {
  const words = projectName.split(/[^A-Za-z0-9]+/).filter((w) => w !== '');
  const name = words.map((w) => w[0]!.toUpperCase() + w.slice(1)).join('');
  return name === '' ? 'Project' : name;
}

/** The folder Deploy suggests: `DriveDemo-qnx`. */
export function kitFolderName(projectName: string, target: KitTarget, platformName = ''): string {
  if (target === 'other' && platformName.trim() !== '') {
    const p = cName(platformName).replace(/_/g, '-');
    return `${packageName(projectName)}-${p}`;
  }
  return `${packageName(projectName)}-${TARGETS[target].folder}`;
}

/** Frame names: the screen's title in lower case with `-`, unique. */
export function frameNames(frames: readonly KitFrame[]): string[] {
  const used = new Set<string>();
  return frames.map((f) => {
    const base = cName(f.title, 'screen').replace(/_/g, '-');
    let name = base;
    for (let i = 2; used.has(name); i++) name = `${base}-${i}`;
    used.add(name);
    return name;
  });
}

/** What browsers and Node both have; this package is built without either's types. */
const web = globalThis as unknown as {
  crypto: { subtle: { digest(algorithm: string, data: Uint8Array): Promise<ArrayBuffer> } };
  TextEncoder: new () => { encode(s: string): Uint8Array };
};

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await web.crypto.subtle.digest('SHA-256', bytes.slice());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const text = (s: string): Uint8Array => new web.TextEncoder().encode(s);

function framesTxt(input: KitInput): string {
  const names = frameNames(input.frames);
  const lines = [
    '# The reference frames of the check (app --check), written by HmiCraft. HmiCraft drew them',
    '# from the package with a fixed clock; the app draws them again and compares.',
    `clock ${KIT_CLOCK_MS}`,
    `step ${1000 / 60}`,
  ];
  if (input.device !== '') lines.push(`device ${input.device}`);
  if (input.theme !== '') lines.push(`theme ${input.theme}`);
  if (input.locale !== '') lines.push(`locale ${input.locale}`);
  lines.push(
    '# At most 2 % of the pixels more than 4 of 255 apart, and 0.2 % more than 16 apart.',
    'limit 4 2',
    'limit 16 0.2',
  );
  input.frames.forEach((f, i) => {
    lines.push(`frame ${names[i]} ${f.screen} ${f.width} ${f.height} 1 ${KIT_FRAME_STEPS}`);
  });
  return `${lines.join('\n')}\n`;
}

function appConfig(input: KitInput): string {
  const lines = [
    '# Settings of the app, written by HmiCraft. One per line: name = value. The command line wins.',
  ];
  if (input.startScreen !== null) lines.push(`screen = ${input.startScreen}`);
  if (input.device !== '') lines.push(`device = ${input.device}`);
  if (input.theme !== '') lines.push(`theme = ${input.theme}`);
  if (input.locale !== '') lines.push(`locale = ${input.locale}`);
  lines.push(`size = ${input.size.width}x${input.size.height}`);
  lines.push('fullscreen = no');
  lines.push(`feeds = ${input.feeds ? 'on' : 'off'}`);
  return `${lines.join('\n')}\n`;
}

function rootCmake(input: KitInput, app: string, prefix: string): string {
  return `# ${input.projectName}: the HMI's integration kit, made by HmiCraft. Builds the engine
# (engine/) and the app (app/) with any CMake toolchain:
#
#   cmake -S . -B build [-DCMAKE_TOOLCHAIN_FILE=<the system's>] [-DHMI_PLATFORM=<app/platform_x.cpp>]
#   cmake --build build --config Release
#
# README.md tells more; AGENTS.md is the brief for a coding agent.
cmake_minimum_required(VERSION 3.22)
project(${prefix}_hmi LANGUAGES C CXX)
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(HMI_APP ${app})
add_subdirectory(engine)
add_subdirectory(app)
`;
}

function projectHeader(input: KitInput, prefix: string, pkg: string): string {
  const upper = prefix.toUpperCase();
  const name = input.projectName.replace(/["\\]/g, '');
  return `/* hmi_project.h: which project this kit holds, made by HmiCraft. Do not edit. */
#ifndef HMIKIT_PROJECT_H
#define HMIKIT_PROJECT_H

#define HMIKIT_NAME "${name}"
/** The package's file name, looked for in data/ and in the current folder. */
#define HMIKIT_PACKAGE "${pkg}"

#include "${prefix}_data.h"

#define HMIKIT_CONTRACT_VALUES ${upper}_CONTRACT_VALUES

#endif /* HMIKIT_PROJECT_H */
`;
}

function valueRow(v: ContractValue): string {
  const range = v.min !== undefined && v.max !== undefined ? `${v.min} to ${v.max}` : '';
  const can = v.can !== undefined ? `${v.can.message}.${v.can.signal}` : '';
  const out = v.writtenByHmi ? 'yes' : '';
  return `| \`${v.path}\` | ${v.type} | ${v.unit ?? ''} | ${range} | ${can} | ${out} |`;
}

function contractTable(contract: DataContract, limit: number): string {
  const rows = contract.values.slice(0, limit).map(valueRow);
  const more =
    contract.values.length > limit
      ? `\n\n${contract.values.length - limit} more values are in the contract.`
      : '';
  return `| Path | Type | Unit | Range | CAN signal | The HMI writes it |
|---|---|---|---|---|---|
${rows.join('\n')}${more}`;
}

interface Names {
  app: string;
  prefix: string;
  pkg: string;
  header: string;
  exe: string;
}

function targetSection(input: KitInput, n: Names): string {
  if (input.target === 'qnx') {
    return `## The target: QNX, for the instrument cluster

- **System:** QNX 8.0. The engine's layout part needs a C++20 compiler, which QNX 8.0's has.
- **Compiler:** QNX's \`qcc\` and \`q++\` through CMake. A toolchain file sets \`CMAKE_SYSTEM_NAME\`
  to \`QNX\`, the compilers to \`qcc\` and \`q++\`, and the target to the board's CPU (for example
  \`gcc_ntoaarch64le\` for 64-bit ARM, \`gcc_ntox86_64\` for the x86-64 virtual machine). Take the
  exact names from the QNX SDP's own documentation and CMake's notes on cross-compiling for QNX.
  Run CMake in a shell where the SDP's environment script (\`qnxsdp-env.sh\` or \`.bat\`) ran.
- **Display:** QNX Screen. Create a Screen context and window, give the window the usage
  \`SCREEN_USAGE_OPENGL_ES3\`, create its buffers, then an EGL display, a config with
  \`EGL_OPENGL_ES3_BIT\`, a window surface on the Screen window and an OpenGL ES 3.0 context.
  Link \`screen\`, \`EGL\` and \`GLESv2\` in \`app/CMakeLists.txt\`.
- **Touch and keys:** Screen's events (\`screen_get_event\`): multi-touch touch, move and release,
  the pointer, and the keyboard with its key symbol. Hand them to the engine as
  \`platform.h\` says.
- **Log:** QNX's system log (slog2), or standard error.
- **Sockets:** only for the desk mode (\`--feeds\`). QNX keeps them in \`libsocket\`, which
  \`engine/CMakeLists.txt\` links on QNX; \`-DARTZ_FEEDS=OFF\` leaves the feeds out.
- **Into the image:** the program \`${n.app}\`, and \`data/${n.pkg}\`, \`data/app.cfg\` and \`data/check/\`
  in one folder of the target. Add them to the image's build file and start the program from the
  startup script after Screen runs, in the folder that holds \`data/\`.`;
  }
  if (input.target === 'android') {
    return `## The target: Android, for infotainment

- **System:** Android 8.0 (API level 26) and newer; ARM64 (\`arm64-v8a\`) for head units and
  x86-64 for the emulator. On Android Automotive it runs as an app.
- **Compiler:** the Android NDK through CMake, with the NDK's own toolchain file
  \`build/cmake/android.toolchain.cmake\` and \`-DANDROID_ABI=arm64-v8a -DANDROID_PLATFORM=android-26\`.
- **The app is a shared library** that Android's NativeActivity loads. In \`app/CMakeLists.txt\`,
  build \`${n.app}\` with \`add_library(... SHARED ...)\` instead of \`add_executable\`, leave out
  \`main.cpp\`, add the NDK's \`android_native_app_glue\`, and call \`app_run\` from \`android_main\`.
  Link \`android\`, \`EGL\`, \`GLESv3\` and \`log\` there too.
- **Display:** the \`ANativeWindow\` the glue hands over with \`APP_CMD_INIT_WINDOW\`; EGL on it with
  an OpenGL ES 3.0 context. When the window goes (\`APP_CMD_TERM_WINDOW\`), keep the context and
  make a new surface when a window comes back. \`platform_open\` waits for the first window by
  running the glue's looper.
- **Touch and keys:** the glue's input events (\`AMotionEvent\`, \`AKeyEvent\`), handed to the engine
  as \`platform.h\` says. \`platform_events\` runs the looper without waiting.
- **The package:** in the app's assets, with the rest of \`data/\`. At the start, copy the whole
  \`data/\` folder (the package, \`app.cfg\` and \`check/\`) to the app's files folder and pass the
  package's path to \`app_run\`: the settings and the check are read next to it. (A product may
  later load the package from memory with \`artz_load_bytes\` in \`app/app.cpp\`; the check needs the
  files.)
- **Log:** Android's log (\`__android_log_print\`).
- **The \`.apk\`:** a Gradle project whose \`externalNativeBuild\` points at this kit's
  \`CMakeLists.txt\`, with a manifest for NativeActivity (\`android:hasCode="false"\` and the
  meta-data \`android.app.lib_name\` = \`${n.app}\`); or the SDK's build tools by hand.
- **The check:** pass \`--check --check-out <the app's files folder>/check-result\` to \`app_run\`
  (for example when an intent extra asks for it; an app cannot write to its current folder), then
  fetch \`check-result/\` with \`adb\`.
- **The car's values:** on Android Automotive they come from the car's properties in Java or
  Kotlin; hand them over through JNI to the contract's setters.`;
  }
  const name = input.platformName?.trim() || 'the board';
  return `## The target: ${name}

HmiCraft knows nothing particular about this system: find out from its SDK.

- **Compiler:** the system's C++ compiler through CMake, with a toolchain file for it. It must
  compile C++17 (C++20 for \`engine/third_party/yoga\`).
- **Display:** an OpenGL ES 3.0 context on the system's window or display surface, usually
  through EGL (a window system such as Wayland, a DRM/KMS display with GBM, or the chip maker's
  own framebuffer). Without OpenGL ES 3.0 the engine cannot run: stop and report.
- **Touch and keys:** the system's input events, handed to the engine as \`platform.h\` says.
- **Log:** the system's log, or standard error.
- **Sockets:** only for the desk mode (\`--feeds\`); configure with \`-DARTZ_FEEDS=OFF\` on a system
  without sockets.`;
}

function readme(input: KitInput, n: Names, sha: string): string {
  const target = TARGETS[input.target].title;
  const forWhat = input.target === 'other' ? input.platformName?.trim() || target : target;
  const gaps = contractGaps(input.contract);
  return `# ${input.projectName}: integration kit for ${forWhat}

Made by HmiCraft${input.version !== undefined ? ` ${input.version}` : ''} from the project "${input.projectName}".
It holds what a car's software team needs to build this HMI into their own program: the design as
a data package, the values it needs as a C header, HmiCraft's engine (Artz) in source, and an app to start from.
HmiCraft made this kit and drew its reference frames; it did not build it. Try it on Windows
first (below). Building it for ${forWhat} happens where that system's SDK is, by the team or with
a coding agent (\`AGENTS.md\`).

| Where | What |
|---|---|
| \`data/${n.pkg}\` | The data package: the screens, logic, texts, fonts and pictures. SHA-256 \`${sha}\` |
| \`data/${n.pkg.replace(/\.hcpkg$/, '')}.contract.json\` | The data contract: every value the HMI reads and writes |
| \`data/app.cfg\` | The app's settings: start screen, device, theme, language, size, desk mode |
| \`data/check/\` | The reference frames of the check, drawn by HmiCraft |
| \`include/${n.header}\` | The data contract for C and C++ |
| \`include/artz_engine.h\` | The engine's C interface |
| \`engine/\` | Artz, HmiCraft's engine, in source, its CMake build, and the licenses of the libraries it holds |
| \`app/\` | The app: the same on every system, and the four places of a system (\`app/platform.h\`) |
| \`AGENTS.md\` | The brief for a coding agent |

## Try it on Windows

With Visual Studio 2022 (C++) and CMake:

\`\`\`
cmake -S . -B build
cmake --build build --config Release
build\\app\\Release\\${n.exe}
build\\app\\Release\\${n.exe} --check
\`\`\`

The first command line shows the HMI in a window. The second draws the reference frames,
compares them with HmiCraft's, and writes \`check-result/report.txt\` and the pictures.

## Build it for ${forWhat}

The app is the same everywhere except four places: the display and an OpenGL ES 3.0 context,
touch and keys, showing a frame, and the log (\`app/platform.h\`). \`app/windows/\` has them for
Windows; \`app/platform_template.cpp\` is the empty one to start from. Fill it in for the system,
then:

\`\`\`
cmake -S . -B build-target -DCMAKE_TOOLCHAIN_FILE=<the system's> -DHMI_PLATFORM=app/platform_<system>.cpp
cmake --build build-target
\`\`\`

Copy the program and \`data/\` to the device and run \`${n.app} --check\` there, in the folder
that holds \`data/\`.

${targetSection(input, n)}

## Connect the car's signals

\`app/signals.cpp\` is where the car's CAN driver or signal service connects. Raw frames go in with
\`artz_can_frame\`${input.contract.values.some((v) => v.can !== undefined) ? ", and the engine decodes them with the project's CAN catalog" : ''}; or
values by name and type with the setters of \`include/${n.header}\`. What the HMI changes comes out
through \`artz_on_write\` (and \`artz_on_can_send\` for CAN frames). \`--writes\` prints both.

${input.contract.values.length === 0 ? 'The project has no data sources yet.' : contractTable(input.contract, 60)}
${gaps.length > 0 ? `\nNumbers without a unit or range in the design (agree on them with its designers): ${gaps.map((g) => `\`${g}\``).join(', ')}.\n` : ''}
## The check

HmiCraft drew ${input.frames.length} reference frame${input.frames.length === 1 ? '' : 's'} from the
package with a fixed clock (\`data/check/\`). \`--check\` draws them again on the device and passes
when at most 2 % of the pixels differ by more than 4 of 255 steps and at most 0.2 % by more than 16.
Small differences between graphics chips stay inside; a missing picture, a wrong font or a wrong
layout does not. The report also gives the speed: the time to the first picture, and the logic
and drawing of a frame. The limits are lines of \`data/check/frames.txt\`.

## Settings

\`data/app.cfg\`, one per line, and the same on the command line (which wins): \`--screen <id>\`,
\`--device <id>\`, \`--theme <name>\`, \`--locale <code>\`, \`--size <width>x<height>\`,
\`--fullscreen\`, \`--feeds\` (the project's data feeds, for the desk), \`--writes\`, \`--frames <n>\`,
\`--check\`, \`--check-out <folder>\`, and a package's path.

## Not covered

What a kit cannot know: the speed on the real board, the quirks of its graphics driver, and its
CAN driver. Functional safety is not part of the HMI: warning lamps that must be certified need
their own path.

## Licenses

The engine holds FreeType, HarfBuzz, Yoga and parts of fdlibm; every package brings the Inter
font. Their licenses are in \`engine/licenses/\`.
`;
}

function agents(input: KitInput, n: Names): string {
  const target =
    input.target === 'other'
      ? input.platformName?.trim() || 'the board'
      : TARGETS[input.target].title;
  const system = input.target === 'qnx' ? 'qnx' : input.target === 'android' ? 'android' : 'system';
  return `# Brief for a coding agent: build this HMI for ${target}

You are helping a car's software team build the HMI "${input.projectName}", made with HmiCraft,
into their product. This folder is its integration kit (\`README.md\` describes it). The engine and
the design are finished and must not change; your job is the part that belongs to the system:
four places in one file, the build, and the proof that it draws right.

## What is here

- \`data/${n.pkg}\`: the design as a data package. \`data/check/\`: reference frames drawn by HmiCraft.
- \`include/artz_engine.h\`: the engine's C interface. \`include/${n.header}\`: the data contract.
- \`engine/\`: Artz, HmiCraft's engine, in source (C++17; Yoga in \`engine/third_party/yoga\` needs C++20) with
  \`engine/CMakeLists.txt\`. It needs OpenGL ES 3.0 from the system, and for the desk mode
  (\`--feeds\`) sockets and threads; \`-DARTZ_FEEDS=OFF\` leaves the feeds out.
- \`app/\`: the app. \`app/platform.h\` declares the four places; \`app/windows/platform_windows.cpp\`
  fills them for Windows and works; \`app/platform_template.cpp\` is the empty one.
- \`CMakeLists.txt\`: builds \`engine/\` and \`app/\`. \`HMI_PLATFORM\` picks the file with the four places.

## Rules

1. Do not change \`engine/\`, \`data/\`, \`include/\`, \`app/common/\` or the files at the top
   (\`CMakeLists.txt\`, \`README.md\`, \`AGENTS.md\`, \`CLAUDE.md\`). HmiCraft writes them, and a new
   deploy replaces them. The rest of \`app/\` stays yours after the first deploy.
2. Write the system's part in a new file, \`app/platform_${system}.cpp\`, starting from
   \`app/platform_template.cpp\`. Change other files of \`app/\` only where this brief says so:
   \`app/CMakeLists.txt\` for the system's libraries (and on Android, to build a shared library),
   and \`app/app.cpp\` only to load the package another way.
3. Use only \`include/artz_engine.h\` and \`include/${n.header}\` to talk to the engine.
4. The engine needs OpenGL ES 3.0. If the board has only OpenGL ES 2.0, or only Vulkan, stop and
   report it; do not work around it.
5. Ask the team before installing or downloading anything (SDKs, packages, tools).
6. Report what you could not check. Do not say the port works until \`--check\` passed on the device.

## Steps

1. Find the system's SDK: its C and C++ compilers, its OpenGL ES 3.0 and EGL libraries and
   headers, its window or display system, its input events, its log. Note their versions.
2. Write a CMake toolchain file for the SDK (for example \`toolchain-${system}.cmake\` in this folder),
   unless the SDK brings one.
3. Copy \`app/platform_template.cpp\` to \`app/platform_${system}.cpp\`, delete its \`#error\` line, and
   fill in the four places of \`app/platform.h\`. Compare with \`app/windows/platform_windows.cpp\`.
4. Build:
   \`\`\`
   cmake -S . -B build-${system} -DCMAKE_TOOLCHAIN_FILE=<toolchain> -DHMI_PLATFORM=app/platform_${system}.cpp
   cmake --build build-${system}
   \`\`\`
   Fix errors in \`app/platform_${system}.cpp\`. An error inside \`engine/\` is a finding: report it
   with the compiler's name and version instead of changing the engine.
5. Copy the program and the whole \`data/\` folder to the device, into one folder.
6. On the device, in that folder, run \`${n.app} --check\`. It ends with 0 when every frame passes,
   1 when one differs, 2 when it could not run, and writes \`check-result/report.txt\`, the frames it
   drew, and \`<frame>.difference.png\` (red where it differs) for those that fail. Look at the
   pictures: an empty or black frame means the context or the drawing does not work; a frame that
   is upside down or shifted means a wrong size or framebuffer in \`platform_size\` or \`platform_show\`.
7. Run \`${n.app}\` and touch the screen: buttons react, the screens change.
8. Write \`PORT.md\` in this folder: the system and board, the SDK and compiler versions, what you
   filled in and why, the check's result and its speed lines, and what is still open.

## Done means

- \`${n.app} --check\` ends with 0 on the device, and \`PORT.md\` holds its report.
- \`${n.app}\` shows the HMI on the display and reacts to touch.
- The car's signals are connected in \`app/signals.cpp\`, or \`PORT.md\` says who connects them.

${targetSection(input, n)}

## The car's signals

\`app/signals.cpp\` says where they connect: raw CAN frames with \`artz_can_frame\`, or values with the
setters of \`include/${n.header}\` (${input.contract.values.length} values; the contract
\`data/${n.pkg.replace(/\.hcpkg$/, '')}.contract.json\` lists each with its type, unit, range and CAN
signal). Every call must come from the thread of the graphics context: a service on another thread
puts what it receives into a queue that \`signals_poll\` empties. Only connect them when the team
says which driver or service to use.
`;
}

/** The kit's files that come from the project. */
export async function kitFiles(input: KitInput): Promise<KitFile[]> {
  const prefix = kitPrefix(input.projectName);
  const pkg = `${packageName(input.projectName)}.hcpkg`;
  const app = prefix.replace(/_/g, '-');
  const n: Names = {
    app,
    prefix,
    pkg,
    header: `${prefix}_data.h`,
    exe: `${app}.exe`,
  };
  const sha = await sha256(input.package);
  const stem = pkg.replace(/\.hcpkg$/, '');
  return [
    { path: 'CMakeLists.txt', bytes: text(rootCmake(input, app, prefix)) },
    { path: 'README.md', bytes: text(readme(input, n, sha)) },
    { path: 'AGENTS.md', bytes: text(agents(input, n)) },
    {
      path: 'CLAUDE.md',
      bytes: text('The brief for coding agents is AGENTS.md; follow it.\n\n@AGENTS.md\n'),
    },
    { path: `data/${pkg}`, bytes: input.package },
    {
      path: `data/${stem}.contract.json`,
      bytes: text(contractJson(input.contract, { package: pkg, sha256: sha })),
    },
    { path: 'data/app.cfg', bytes: text(appConfig(input)) },
    { path: 'data/check/frames.txt', bytes: text(framesTxt(input)) },
    { path: `include/${prefix}_data.h`, bytes: text(contractHeader(input.contract, prefix)) },
    { path: 'include/hmi_project.h', bytes: text(projectHeader(input, prefix, pkg)) },
  ];
}
