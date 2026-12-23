/** 05 § 5.9: a car sends hundreds of values, all of them new in every frame. */
import { describe, expect, it } from 'vitest';

import { bundle, loadPlayer, node, screen } from './test-utils';

const COUNT = 300;
const FRAMES = 30;
const names = Array.from({ length: COUNT }, (_, i) => `v${i}`);

/** One flat data source, as the import of a DBC file makes it: four signals in each message. */
function car(can: boolean): Record<string, unknown> {
  const messages = Array.from({ length: COUNT / 4 }, (_, m) => ({
    name: `M${m}`,
    id: 0x100 + m,
    length: 8,
    cycleMs: 0,
    signals: [0, 1, 2, 3].map((s) => ({ name: `S${m * 4 + s}`, start: s * 16, length: 16 })),
  }));
  const field = (i: number): Record<string, unknown> => ({
    kind: 'value',
    type: 'number',
    value: 0,
    ...(can ? { can: { message: `M${Math.floor(i / 4)}`, signal: `S${i}` } } : {}),
  });
  return {
    format: 'hmicraft.data',
    formatVersion: 1,
    id: 'ds_car',
    name: 'car',
    ...(can ? { can: { messages } } : {}),
    fields: Object.fromEntries(names.map((name, i) => [name, field(i)])),
  };
}

const texts = screen(
  'scr_main',
  node(
    'n_root',
    'group',
    {},
    names.map((name) => node(`n_${name}`, 'text', { text: { $bind: `str(data.car.${name})` } })),
  ),
);

/** Eight bytes in hex: four values, little-endian. */
const bytes = (values: readonly number[]): string =>
  values
    .map((v) => [v & 255, v >> 8].map((b) => b.toString(16).padStart(2, '0')).join(''))
    .join('');

describe('05.9 hundreds of live values', () => {
  it.each([
    ['CAN signals', true],
    ['overrides, as a feed or the program around the engine sets them', false],
  ])('%s: all arrive, and in time', (_, can) => {
    const { player } = loadPlayer(bundle([texts, car(can)]), { mode: 'play' });
    player.step(0);
    const value = (i: number, frame: number): number => (i * 7 + frame) % 65536;
    const start = performance.now();
    for (let frame = 1; frame <= FRAMES; frame++) {
      if (can)
        for (let m = 0; m < COUNT / 4; m++)
          player.canFrame({
            id: 0x100 + m,
            data: bytes([0, 1, 2, 3].map((s) => value(m * 4 + s, frame))),
          });
      else
        for (let i = 0; i < COUNT; i++) player.setDataOverride(`data.car.v${i}`, value(i, frame));
      player.step(16);
    }
    const ms = (performance.now() - start) / FRAMES;
    for (const i of [0, 1, 150, COUNT - 1])
      expect(player.getDisplayedValue(`root/scr_main@0/n_v${i}`, 'text')?.value).toBe(
        String(value(i, FRAMES)),
      );
    // About 10 ms a frame. When every value made the whole data source anew, over a second.
    expect(ms).toBeLessThan(100);
    player.dispose();
  });
});
