/** Test fixtures for web export and device preview: the Drive Demo and a stand-in player page. */
import type { ProjectStore } from '@hmicraft/model';

import { DRIVE_DEMO_FILES, DRIVE_DEMO_ROOT } from '../platform/drive-demo';
import { MemoryPlatform, type MemoryPlatformOptions } from '../platform/memory';
import type { PlayerWebFile } from '../preview/player-web';
import * as M from '../shell/model-commands';

const enc = new TextEncoder();

/** Binary assets of the demo (stand-in bytes; the export only copies and hashes them). */
export const DEMO_BINARIES: Record<string, Uint8Array> = {
  [`${DRIVE_DEMO_ROOT}/assets/models/car.glb`]: new Uint8Array([
    0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0,
  ]),
  [`${DRIVE_DEMO_ROOT}/assets/environments/studio.hdr`]: enc.encode('#?RADIANCE\n'),
  [`${DRIVE_DEMO_ROOT}/assets/fonts/InterVariable.woff2`]: enc.encode('wOF2'),
  // P1: the drive-cycle recording played by the `vehicle` sequences.
  [`${DRIVE_DEMO_ROOT}/assets/data/drive-cycle.csv`]: enc.encode(
    't_s,speed_kmh,rpm,gear\n0,0,800,0\n',
  ),
};

/** The demo's documents as a store, optionally changed by `edit` (path → text). */
export function demoStore(edit: Record<string, string> = {}): ProjectStore {
  const files = Object.entries({ ...DRIVE_DEMO_FILES, ...edit }).map(([path, text]) => ({
    path: path.slice(DRIVE_DEMO_ROOT.length + 1),
    text,
  }));
  return M.modelApi.loadProject(files).store;
}

/** A memory platform holding the demo (documents and stand-in binaries). */
export function demoPlatform(options: MemoryPlatformOptions = {}): MemoryPlatform {
  return new MemoryPlatform({
    ...options,
    files: { ...DRIVE_DEMO_FILES, ...DEMO_BINARIES, ...options.files },
  });
}

export const PAGE_HTML = `<!doctype html>
<html lang="en">
  <head>
    <title>HmiCraft prototype</title>
    <script id="hmicraft-config" type="application/json">{"mode":"device"}</script>
    <script type="module" crossorigin src="./player/player-AbC123.js"></script>
  </head>
  <body></body>
</html>
`;

export const NOTICES = `Third-party software in this HmiCraft prototype player
-------------------------------------------------------------------------------
The engine (player/*.wasm) and its font (player/*.woff2)
-------------------------------------------------------------------------------
FreeType 2.14.3, (c) The FreeType Project (www.freetype.org): FreeType License
`;

/** A stand-in for the built `player-web/` files. */
export function fakePlayerWeb(): PlayerWebFile[] {
  const file = (path: string, text: string, mime: string): PlayerWebFile => ({
    path,
    bytes: enc.encode(text),
    mime,
  });
  return [
    file('THIRD_PARTY_NOTICES.txt', NOTICES, 'text/plain; charset=utf-8'),
    file('index.html', PAGE_HTML, 'text/html; charset=utf-8'),
    file('manifest.json', '{"files":[]}', 'application/json'),
    file('player/InterVariable-Ff1.woff2', 'wOF2', 'font/woff2'),
    {
      path: 'player/artz_editor-Ee1.wasm',
      bytes: new Uint8Array([0, 0x61, 0x73, 0x6d]),
      mime: 'application/wasm',
    },
    {
      path: 'player/artz_logic-Ll1.wasm',
      bytes: new Uint8Array([0, 0x61, 0x73, 0x6d]),
      mime: 'application/wasm',
    },
    file('player/player-AbC123.js', 'export {};\n', 'text/javascript; charset=utf-8'),
  ];
}
