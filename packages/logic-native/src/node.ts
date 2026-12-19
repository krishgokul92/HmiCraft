/**
 * The logic in Node, for tests and tools: the module read from this package's own folder and
 * loaded once per process. `createPlayer` makes a player as the editor does.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Player } from '@hmicraft/runtime-core';

import { loadNativeLogic, type NativeLogic } from './module';

// A path from the string (in a DOM test environment `URL` is the DOM's, which `fs` rejects).
const here = dirname(fileURLToPath(import.meta.url));

export const nativeLogic: NativeLogic = await loadNativeLogic(
  new Uint8Array(readFileSync(join(here, 'generated', 'artz_logic.wasm'))),
);

/** A new player on the C++ logic. */
export function createPlayer(): Player {
  return nativeLogic.createPlayer();
}
