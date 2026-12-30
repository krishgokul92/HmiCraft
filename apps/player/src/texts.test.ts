/** 07 § 7.15 numbers from the driver's seat: the texts a display shows, where and how large. */
import { createPlayer } from '@hmicraft/logic-native/node';
import { NullRenderBackend, NULL_ADVANCE_FACTOR } from '@hmicraft/runtime-core';
import { bundle, node, project, screen } from '@hmicraft/runtime-core/test-utils';
import type { DeviceProfile } from '@hmicraft/schema';
import { describe, expect, it } from 'vitest';

import { layoutNodes } from './bounds';
import { shownTexts } from './texts';

const DEVICE: DeviceProfile = {
  id: 'dev_cluster',
  name: 'Cluster',
  width: 1920,
  height: 720,
  class: 'embedded',
};

function textsOf(children: Record<string, unknown>[], more: Record<string, unknown>[] = []) {
  const docs = [screen('scr_main', node('n_root', 'group', {}, children)), ...more];
  const player = createPlayer();
  const backend = new NullRenderBackend();
  player.load(bundle(docs, { project: project({ startScreen: 'scr_main' }) }), {
    mode: 'play',
    deviceProfile: DEVICE,
    locale: 'en-US',
    theme: 'day',
    seed: 1,
    backend,
  });
  player.step(16);
  const snap = player.snapshot();
  const nodes = layoutNodes({
    doc: (id) => docs.find((d) => d['id'] === id),
    navigators: snap.navigators,
    overlays: snap.overlays,
    exists: (path) => player.getWorldBox(path) !== null,
  });
  const texts = shownTexts(player, backend, DEVICE, nodes);
  player.dispose();
  return texts;
}
const text = (id: string, props: Record<string, unknown>) =>
  node(id, 'text', { x: 100, y: 50, text: 'km/h', fontSize: 20, lineHeight: 1, ...props });
const round = (t: { quad: readonly (readonly [number, number])[] } | undefined) =>
  t?.quad.map((p) => p.map((v) => Math.round(v * 100) / 100));

describe('07.15 the texts a display shows', () => {
  it('where the letters are, not the box around them', () => {
    const width = 4 * 20 * NULL_ADVANCE_FACTOR;
    const [t] = textsOf([
      text('n_unit', { width: 300, height: 100, alignH: 'right', alignV: 'middle' }),
    ]);
    expect(t).toMatchObject({ path: 'root/scr_main@0/n_unit', text: 'km/h', size: 20 });
    expect(round(t)).toEqual([
      [400 - width, 90],
      [400, 90],
      [400, 110],
      [400 - width, 110],
    ]);
  });

  it('a scaled group makes its texts larger or smaller', () => {
    const [t] = textsOf([
      node('n_group', 'group', { width: 400, height: 200, scaleX: 0.5, scaleY: 0.5 }, [
        text('n_unit', {}),
      ]),
    ]);
    expect(t?.size).toBeCloseTo(10, 6);
  });

  it('a text that shrinks to its box has the size it is drawn with', () => {
    const [t] = textsOf([
      text('n_unit', { width: 22, height: 40, wrap: 'none', overflow: 'shrink', minFontSize: 6 }),
    ]);
    // Four letters of 0.55 em in 22 px: 10 px.
    expect(t?.size).toBe(10);
    const [least] = textsOf([
      text('n_unit', { width: 5, height: 40, wrap: 'none', overflow: 'shrink', minFontSize: 8 }),
    ]);
    expect(least?.size).toBe(8);
  });

  it('nothing that cannot be seen: hidden, see-through, empty or beside the display', () => {
    const seen = textsOf([
      text('n_hidden', { visible: false }),
      text('n_empty', { text: '  ' }),
      text('n_faint', { opacity: 0.05 }),
      text('n_clear', { color: '#FFFFFF00' }),
      text('n_beside', { x: 3000 }),
      node('n_fading', 'group', { width: 400, height: 200, opacity: 0.1 }, [text('n_in', {})]),
      text('n_shown', {}),
    ]);
    expect(seen.map((t) => t.path)).toEqual(['root/scr_main@0/n_shown']);
  });
});
