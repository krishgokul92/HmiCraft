/** 07 § 7.15 the in-vehicle view: two displays of one vehicle, each with a player, share their data. */
import type { Player } from '@hmicraft/runtime-core';
import { describe, expect, it } from 'vitest';

import { bundle, loadPlayer, node, screen } from './test-utils';

const data = {
  format: 'hmicraft.data',
  formatVersion: 1,
  id: 'ds_car',
  name: 'car',
  fields: {
    mode: { kind: 'value', type: 'string', value: 'normal' },
    level: { kind: 'value', type: 'number', value: 1 },
    list: { kind: 'value', type: 'list', value: [{ on: false }] },
  },
};

const triggers = [
  {
    on: 'keyDown',
    key: 'm',
    do: [
      { action: 'setData', path: 'data.car.mode', value: 'sport' },
      { action: 'setData', path: 'data.car.level', op: 'increment', value: 4 },
    ],
  },
  {
    on: 'keyDown',
    key: 'l',
    do: [{ action: 'setData', path: 'data.car.list.0.on', op: 'toggle' }],
  },
  {
    on: 'dataChanged',
    path: 'data.car.mode',
    do: [{ action: 'log', message: { $bind: "'mode ' + str(event.value)" } }],
  },
];

/** Two players of the same project, as `apps/player/src/session.ts` ties them together. */
function displays() {
  const b = bundle([data, screen('scr_main', node('n_root', 'group'), { triggers })]);
  const make = () => {
    const { player } = loadPlayer(b, { mode: 'play' });
    const writes: [string, unknown][] = [];
    const logs: string[] = [];
    player.onWrite((path, value) => writes.push([path, value]));
    player.onLog((e) => logs.push(e.message));
    return { player, writes, logs };
  };
  const [one, two] = [make(), make()];
  one.player.onWrite((path, value) => two.player.writeData(path, value));
  two.player.onWrite((path, value) => one.player.writeData(path, value));
  const step = (): void => {
    one.player.step(16);
    two.player.step(16);
  };
  step();
  const read = (p: Player, path: string): unknown => p.getData(path);
  return { one, two, step, read };
}

describe('07.15 displays that share their data', () => {
  it('what a prototype writes on one display is on the other in the same frame', () => {
    const d = displays();
    d.one.player.dispatch({ type: 'keyDown', key: 'm', t: 0 });
    d.step();
    expect(d.one.writes).toEqual([
      ['data.car.mode', 'sport'],
      ['data.car.level', 5],
    ]);
    expect(d.read(d.two.player, 'data.car.mode')).toBe('sport');
    expect(d.read(d.two.player, 'data.car.level')).toBe(5);
    // Its own triggers hear of it.
    expect(d.two.logs).toEqual(['mode sport']);
  });

  it('from the second display to the first it takes one frame more, and nothing goes round', () => {
    const d = displays();
    d.two.player.dispatch({ type: 'keyDown', key: 'm', t: 0 });
    d.step();
    d.step();
    expect(d.read(d.one.player, 'data.car.level')).toBe(5);
    expect(d.one.writes).toEqual([]);
    for (let i = 0; i < 5; i++) d.step();
    expect(d.two.writes).toHaveLength(2);
    expect(d.read(d.two.player, 'data.car.level')).toBe(5);
  });

  it('a value inside a list arrives where it was written', () => {
    const d = displays();
    d.one.player.dispatch({ type: 'keyDown', key: 'l', t: 0 });
    d.step();
    expect(d.read(d.two.player, 'data.car.list')).toEqual([{ on: true }]);
  });

  it('a value for a path the project does not have changes nothing', () => {
    const d = displays();
    d.one.player.writeData('data.other.speed', 3);
    d.one.player.writeData('nonsense', 3);
    expect(() => d.step()).not.toThrow();
    expect(d.read(d.one.player, 'data.car.level')).toBe(1);
  });
});
