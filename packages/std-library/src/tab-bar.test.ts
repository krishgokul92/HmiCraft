/**
 * The standard TabBar's `orientation` param (07 § 7.13): a row of tabs (horizontal, the default)
 * or a column on the left edge (vertical, as in the golden demo's shell, 10 § 10.2), placed on a
 * screen and driven by taps in runtime-core Play mode.
 */
import { NullRenderBackend, type Bundle, type LogEntry, type Player } from '@hmicraft/runtime-core';
import { createPlayer } from '@hmicraft/logic-native/node';
import { describe, expect, it } from 'vitest';

import { counterIds } from './test-utils';
import { getTemplate, templateFiles } from './templates';

const S = 'root/scr_tabs@0';

const tabBar = (id: string, props: object, params: object) => ({
  id,
  type: 'instance',
  name: id.slice(2),
  component: 'cmp_stdTabBar',
  params,
  props,
  triggers: [
    {
      on: 'changed',
      do: [{ action: 'log', message: { $bind: `'${id} ' + str(event.index)` } }],
    },
  ],
});

/** The center template plus a screen with a vertical and a horizontal tab bar, in Play mode. */
function run(): { player: Player; logs: LogEntry[] } {
  const files = templateFiles('center', 'Tabs', counterIds());
  const screen = {
    format: 'hmicraft.screen',
    formatVersion: 1,
    id: 'scr_tabs',
    name: 'Tabs',
    designSize: [1920, 1080],
    root: {
      id: 'n_root',
      type: 'group',
      name: 'root',
      children: [
        tabBar(
          'n_side',
          { width: 224, height: 1080 },
          { orientation: 'vertical', tab3: 'Vehicle', selectedIndex: 1 },
        ),
        tabBar('n_bottom', { x: 480, y: 984 }, {}),
      ],
    },
  };
  const bundle = {
    format: 'hmicraft.bundle',
    formatVersion: 1,
    project: files[0]!.data,
    documents: [...files.slice(1).map((f) => f.data), screen],
    assets: [],
  } as unknown as Bundle;
  const player = createPlayer();
  const logs: LogEntry[] = [];
  player.onLog((e) => logs.push(e));
  player.load(bundle, {
    mode: 'play',
    deviceProfile: getTemplate('center').device,
    locale: 'en-US',
    theme: 'night',
    seed: 0,
    backend: new NullRenderBackend(),
    rootDocId: 'scr_tabs',
  });
  player.step(16);
  return { player, logs };
}

let t = 100;
function tap(player: Player, path: string): void {
  const q = player.getWorldBox(`${S}/${path}`);
  if (q === null) throw new Error(`no world box for ${path}`);
  const x = (q[0][0] + q[2][0]) / 2;
  const y = (q[0][1] + q[2][1]) / 2;
  player.dispatch({ type: 'pointerDown', x, y, t: (t += 10) });
  player.dispatch({ type: 'pointerUp', x, y, t: (t += 10) });
  for (let i = 0; i < 20; i++) player.step(16);
}

const box = (player: Player, path: string) => player.getLayoutBox(`${S}/${path}`);
const shown = (player: Player, path: string, prop: string): unknown =>
  player.getDisplayedValue(`${S}/${path}`, prop)?.value;

describe('TabBar orientation (07 § 7.13)', () => {
  it('vertical: a column of 112 px tabs, a divider on the right edge and a bar marker', () => {
    const { player } = run();
    expect(player.snapshot().states[`${S}/n_side`]).toMatchObject({
      orientation: 'vertical',
      selection: 'tab2',
    });
    expect(box(player, 'n_side/n_root')).toMatchObject({ width: 224, height: 1080 });
    // The divider follows the right edge (constraint right, 2 px wide, full height).
    expect(box(player, 'n_side/n_divider')).toMatchObject({ x: 222, width: 2, height: 1080 });
    // Tabs stack from the top inside 16 px padding, 8 px apart, each 112 px tall.
    const tabs = [1, 2, 3, 4].map((i) => box(player, `n_side/n_tab${i}`));
    expect(tabs.map((b) => [b?.x, b?.y, b?.width, b?.height])).toEqual([
      [16, 16, 192, 112],
      [16, 136, 192, 112],
      [16, 256, 192, 112],
      [16, 376, 192, 112],
    ]);
    // The marker is a vertical bar at the tab's left edge, shown for the selected tab.
    expect(box(player, 'n_side/n_marker2')).toMatchObject({ x: 0, y: 32, width: 6, height: 48 });
    for (let i = 0; i < 20; i++) player.step(16);
    expect(shown(player, 'n_side/n_marker2', 'opacity')).toBe(1);
    expect(shown(player, 'n_side/n_marker1', 'opacity')).toBe(0);
    player.dispose();
  });

  it('horizontal stays the default: a 960 × 96 row with the divider on top', () => {
    const { player } = run();
    expect(player.snapshot().states[`${S}/n_bottom`]).toMatchObject({
      orientation: 'horizontal',
      selection: 'tab1',
    });
    expect(box(player, 'n_bottom/n_root')).toMatchObject({ width: 960, height: 96 });
    expect(box(player, 'n_bottom/n_divider')).toMatchObject({ x: 0, y: 0, width: 960, height: 2 });
    const tabs = [1, 2, 3, 4].map((i) => box(player, `n_bottom/n_tab${i}`));
    expect(new Set(tabs.map((b) => b?.y)).size).toBe(1);
    expect(tabs.map((b) => b?.x)).toEqual([...tabs.map((b) => b?.x)].sort((a, b) => a! - b!));
    expect(box(player, 'n_bottom/n_marker1')).toMatchObject({ width: 40, height: 4 });
    player.dispose();
  });

  it('a tap selects the tab and raises changed, in both orientations', () => {
    const { player, logs } = run();
    tap(player, 'n_side/n_tab3');
    tap(player, 'n_bottom/n_tab4');
    expect(logs.filter((l) => l.level === 'info').map((l) => l.message)).toEqual([
      'n_side 2',
      'n_bottom 3',
    ]);
    expect(player.snapshot().states[`${S}/n_side`]).toMatchObject({ selection: 'tab3' });
    expect(player.snapshot().states[`${S}/n_bottom`]).toMatchObject({ selection: 'tab4' });
    expect(shown(player, 'n_side/n_marker3', 'opacity')).toBe(1);
    expect(shown(player, 'n_side/n_marker2', 'opacity')).toBe(0);
    expect(logs.filter((l) => l.level !== 'info')).toEqual([]);
    player.dispose();
  });
});
