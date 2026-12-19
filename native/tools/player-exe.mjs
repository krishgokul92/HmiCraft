/**
 * Puts HmiCraft Player into the desktop editor: builds the Windows program (`native/player`) and
 * copies it, with the licenses of what it contains, to `apps/editor/src-tauri/native/`, which the
 * app bundles. _Play native_ and _Deploy › Windows_ use it from there. The copy is not in git.
 *
 *   node native/tools/player-exe.mjs              builds and copies
 *   node native/tools/player-exe.mjs --optional   the same, but only a note where it cannot be
 *                                                 built (not Windows, no Visual Studio)
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const native = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repo = resolve(native, '..');
const target = join(repo, 'apps/editor/src-tauri/native');
const optional = process.argv.includes('--optional');

function give(message) {
  if (!optional) {
    console.error(message);
    process.exit(1);
  }
  console.log(
    `Note: ${message} Play native and Deploy › Windows will say that the program is missing.`,
  );
  process.exit(0);
}

if (process.platform !== 'win32') give('HmiCraft Player is built on Windows only.');
const build = spawnSync(
  process.execPath,
  [join(native, 'tools/build.mjs'), 'windows', '--target', 'artz_player'],
  { stdio: 'inherit' },
);
const exe = join(native, 'build/windows-release/HmiCraftPlayer.exe');
if (build.status !== 0 || !existsSync(exe)) give('HmiCraft Player could not be built.');

mkdirSync(join(target, 'licenses'), { recursive: true });
copyFileSync(exe, join(target, 'HmiCraftPlayer.exe'));
// What the program contains (native/third_party/deps.json), and the font every package brings.
const licenses = {
  'freetype.txt': 'native/third_party/licenses/freetype.txt',
  'harfbuzz.txt': 'native/third_party/licenses/harfbuzz.txt',
  'yoga.txt': 'native/third_party/licenses/yoga.txt',
  'fdlibm.txt': 'native/third_party/licenses/fdlibm.txt',
  'Inter-OFL.txt': 'packages/std-library/assets/fonts/Inter-OFL.txt',
};
for (const [name, from] of Object.entries(licenses)) {
  copyFileSync(join(repo, from), join(target, 'licenses', name));
}
writeFileSync(
  join(target, 'NOTICES.txt'),
  `HmiCraft Player plays a project made with HmiCraft (project.hcpkg).

Start it with a double click, or from a command line:

  HmiCraftPlayer [<package.hcpkg>] [--screen <id>] [--device <id>] [--locale <code>]
                 [--theme <name>] [--size <width>x<height>] [--fullscreen] [--stats]

Settings may also stand in player.cfg next to the program, one per line, for example
"fullscreen = yes". F11 shows the whole screen.

The program contains code of others, under these licenses (the texts are in licenses/):

- FreeType 2.14.3: portions of this software are copyright (c) 2025 The FreeType Project
  (www.freetype.org). All rights reserved. FreeType License (freetype.txt).
- HarfBuzz 15.2.0, (c) the HarfBuzz authors: MIT (harfbuzz.txt).
- Yoga 3.2.1, (c) Facebook, Inc. and its affiliates: MIT (yoga.txt).
- Parts of fdlibm, (c) 1993 Sun Microsystems, Inc. (fdlibm.txt).

Every package brings the Inter font, (c) 2016 The Inter Project Authors, under the SIL Open Font
License 1.1 (Inter-OFL.txt).
`,
);
console.log(`HmiCraft Player is in ${target}`);

// What every integration kit carries: the engine in source and the template app.
const kit = spawnSync(process.execPath, [join(native, 'tools/kit-source.mjs')], {
  stdio: 'inherit',
});
if (kit.status !== 0) give('The kit source could not be gathered.');
