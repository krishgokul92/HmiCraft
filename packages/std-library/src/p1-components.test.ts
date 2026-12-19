/**
 * The P1 standard components (07 § 7.13: Stepper, Dropdown, Tooltip) in runtime-core Play mode:
 * placed on a screen and driven by pointer input.
 */
import { NullRenderBackend, type Bundle, type LogEntry, type Player } from '@hmicraft/runtime-core';
import { createPlayer } from '@hmicraft/logic-native/node';
import { describe, expect, it } from 'vitest';

import { counterIds } from './test-utils';
import { getTemplate, templateFiles } from './templates';

const S = 'root/scr_p1@0';

/** The center template plus a screen placing the P1 components, running in Play mode. */
function run(): { player: Player; logs: LogEntry[] } {
  const files = templateFiles('center', 'P1', counterIds());
  const screen = {
    format: 'hmicraft.screen',
    formatVersion: 1,
    id: 'scr_p1',
    name: 'P1',
    designSize: [1920, 1080],
    root: {
      id: 'n_root',
      type: 'group',
      name: 'root',
      children: [
        {
          id: 'n_stepper',
          type: 'instance',
          name: 'stepper',
          component: 'cmp_stdStepper',
          params: { value: 5, max: 6, unit: '°C' },
          props: { x: 100, y: 100 },
          triggers: [
            {
              on: 'valueChanged',
              do: [{ action: 'log', message: { $bind: "'step ' + str(event.value)" } }],
            },
          ],
        },
        {
          id: 'n_dropdown',
          type: 'instance',
          name: 'dropdown',
          component: 'cmp_stdDropdown',
          props: { x: 100, y: 300 },
          triggers: [
            {
              on: 'changed',
              do: [{ action: 'log', message: { $bind: "'drop ' + str(event.index)" } }],
            },
          ],
        },
        {
          id: 'n_tooltip',
          type: 'instance',
          name: 'tooltip',
          component: 'cmp_stdTooltip',
          params: { autoHideMs: 500 },
          props: { x: 1000, y: 600 },
        },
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
    rootDocId: 'scr_p1',
  });
  player.step(16);
  return { player, logs };
}

let t = 100;
function tap(player: Player, x: number, y: number): void {
  player.dispatch({ type: 'pointerDown', x, y, t: (t += 10) });
  player.dispatch({ type: 'pointerUp', x, y, t: (t += 10) });
  for (let i = 0; i < 3; i++) player.step(16);
}

const info = (logs: readonly LogEntry[]): string[] =>
  logs.filter((l) => l.level === 'info').map((l) => l.message);
const shown = (player: Player, path: string, prop: string): unknown =>
  player.getDisplayedValue(`${S}/${path}`, prop)?.value;

describe('P1 standard components in Play mode (07 § 7.13)', () => {
  it('Stepper: + and − step the value, stop at the limits and raise valueChanged', () => {
    const { player, logs } = run();
    expect(shown(player, 'n_stepper/n_value', 'text')).toBe('5 °C');
    tap(player, 100 + 284, 136); // +
    expect(shown(player, 'n_stepper/n_value', 'text')).toBe('6 °C');
    tap(player, 100 + 284, 136); // + at max: disabled
    tap(player, 100 + 36, 136); // −
    tap(player, 100 + 36, 136); // −
    expect(info(logs)).toEqual(['step 6', 'step 5', 'step 4']);
    expect(shown(player, 'n_stepper/n_value', 'text')).toBe('4 °C');
    expect(player.snapshot().states[`${S}/n_stepper`]).toMatchObject({ limit: 'inside' });
    player.dispose();
  });

  it('Dropdown: opens its options as an overlay and reports the choice', () => {
    const { player, logs } = run();
    expect(shown(player, 'n_dropdown/n_value', 'text')).toBe('Option A');
    tap(player, 300, 336);
    for (let i = 0; i < 20; i++) player.step(16);
    const overlays = player.snapshot().overlays ?? [];
    expect(overlays.map((o) => [o.id, o.component])).toEqual([['stdDropdown', 'cmp_stdDropdown']]);
    // Find the second row on screen and tap it.
    let rowY: number | undefined;
    for (let y = 0; y < 1080 && rowY === undefined; y += 4)
      if (player.pick(960, y)[0]?.endsWith('/n_row2')) rowY = y + 8;
    expect(rowY).toBeDefined();
    expect(player.pick(960, rowY!)[0]).toBe('overlay:stdDropdown/n_row2');
    tap(player, 960, rowY!);
    for (let i = 0; i < 20; i++) player.step(16);
    expect(player.snapshot().overlays ?? []).toEqual([]);
    expect(info(logs)).toEqual(['drop 1']);
    expect(shown(player, 'n_dropdown/n_value', 'text')).toBe('Option B');
    expect(player.snapshot().states[`${S}/n_dropdown`]).toMatchObject({
      local: 'option2',
      role: 'field',
    });
    // Opening it again passes the choice to the list.
    tap(player, 300, 336);
    for (let i = 0; i < 20; i++) player.step(16);
    const menu = 'overlay:stdDropdown';
    expect(player.snapshot().states[menu]).toMatchObject({ role: 'menu', selection: 'option2' });
    expect(player.getDisplayedValue(`${menu}/n_rowBg2`, 'opacity')?.value).toBe(1);
    player.dispose();
  });

  it('Tooltip: a tap shows the bubble, which hides after autoHideMs', () => {
    const { player } = run();
    const state = () => player.snapshot().states[`${S}/n_tooltip`];
    expect(state()).toMatchObject({ local: 'closed', bubble: 'hidden' });
    tap(player, 1032, 632);
    expect(state()).toMatchObject({ local: 'open', bubble: 'shown' });
    for (let i = 0; i < 20; i++) player.step(16);
    expect(shown(player, 'n_tooltip/n_bubble', 'opacity')).toBe(1);
    // Above the icon by default.
    const box = player.getLayoutBox(`${S}/n_tooltip/n_bubble`);
    expect(box?.y).toBeLessThan(0);
    for (let i = 0; i < 40; i++) player.step(16);
    expect(state()).toMatchObject({ local: 'closed', bubble: 'hidden' });
    // A second tap before the timer closes it again.
    tap(player, 1032, 632);
    expect(state()).toMatchObject({ local: 'open', bubble: 'shown' });
    tap(player, 1032, 632);
    expect(state()).toMatchObject({ local: 'closed', bubble: 'hidden' });
    player.dispose();
  });
});
