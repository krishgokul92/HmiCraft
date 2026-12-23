/**
 * A release names its version in ten places. One that is forgotten is seen by users only: HmiCraft
 * Player 1.0.0 called itself 0.6.0 in Windows.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { version } from '../package.json';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (path: string): string => readFileSync(join(REPO, path), 'utf8');

const numbers = version.split('.').join(',');

/** Where the version stands: the file, and the text around it. */
const PLACES: [file: string, text: string][] = [
  ['package.json', `\n  "version": "${version}",`],
  ['apps/editor/src-tauri/Cargo.toml', `\nversion = "${version}"`],
  ['apps/editor/src-tauri/Cargo.lock', `name = "hmicraft-editor"\nversion = "${version}"`],
  ['apps/editor/src-tauri/tauri.conf.json', `\n  "version": "${version}",`],
  ['apps/player/src/version.ts', `PLAYER_VERSION = '${version}'`],
  ['native/player/windows/player.rc', `\nFILEVERSION ${numbers},0\n`],
  ['native/player/windows/player.rc', `\nPRODUCTVERSION ${numbers},0\n`],
  ['native/player/windows/player.rc', `"FileVersion", "${version}"`],
  ['native/player/windows/player.rc', `"ProductVersion", "${version}"`],
  ['LICENSE', `Licensed Work:        HmiCraft ${version}, with its engine Artz`],
];

describe('09.5 the version of a release', () => {
  it.each(PLACES)('stands in %s', (file, text) => {
    expect(read(file).replace(/\r\n/g, '\n')).toContain(text);
  });

  it('is the newest one in the changelog', () => {
    expect(/^## (\d+\.\d+\.\d+) /m.exec(read('CHANGELOG.md'))?.[1]).toBe(version);
  });
});
