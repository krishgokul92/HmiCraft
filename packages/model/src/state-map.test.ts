import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  buildStateMap,
  expressionRefs,
  stateCondition,
  stateMapProblems,
  STATE_MAP_CODES,
  type MapLink,
  type StateMap,
} from './state-map';
import { loadProject } from './store';
import { baseProjectFiles, DRIVE_DEMO, driveDemoFiles, screenFile } from './test-utils';
import type { JsonObject } from './types';

const screen = (id: string, name: string, extra: JsonObject): JsonObject => ({
  format: 'hmicraft.screen',
  formatVersion: 1,
  id,
  name,
  root: {
    id: 'n_root',
    type: 'group',
    name: 'root',
    children: [
      { id: 'n_btn', type: 'rect', name: 'button' },
      { id: 'n_art', type: 'rect', name: 'art' },
    ],
  },
  ...extra,
});

function mapOf(...docs: JsonObject[]): StateMap {
  const files = docs.map((d, i) => screenFile(d, `s${i}`));
  return buildStateMap(loadProject(baseProjectFiles(files)).store);
}

const stateLinks = (map: StateMap) => map.links.filter((l) => l.kind === 'state');

describe('state map: expressions', () => {
  it('reads data paths up to the field, and params', () => {
    const r = expressionRefs(
      "(data.settings.speedSource == 'cycle' ? data.vehicle.cycleSpeed : data.vehicle.tyres.fl) > param.limit",
    );
    expect([...r.data].sort()).toEqual([
      'data.settings.speedSource',
      'data.vehicle.cycleSpeed',
      'data.vehicle.tyres',
    ]);
    expect(r.params).toEqual(['limit']);
    expect(expressionRefs('data.list[0].x').data).toEqual(['data.list']);
    expect(expressionRefs('((').data).toEqual([]);
  });

  it('finds the state a condition asks for, also inside &&', () => {
    expect(stateCondition("state.art == 'large'", 'art')).toBe('large');
    expect(stateCondition("'large' == state.art", 'art')).toBe('large');
    expect(stateCondition("data.x > 1 && state.art == 'large'", 'art')).toBe('large');
    expect(stateCondition("state.art == 'large' || data.x", 'art')).toBeNull();
    expect(stateCondition("state.other == 'large'", 'art')).toBeNull();
  });
});

describe('state map: one project', () => {
  const art = {
    name: 'art',
    initial: 'normal',
    states: [
      { name: 'normal', overrides: [] },
      { name: 'large', overrides: [{ target: 'n_art', prop: 'width', value: 400 }] },
      { name: 'hidden', overrides: [] },
    ],
  };

  it('arrows start at the state a condition or an on-enter trigger names', () => {
    const map = mapOf(
      screen('scr_a', 'A', {
        stateGroups: [art],
        triggers: [
          {
            on: 'stateEntered',
            group: 'art',
            state: 'large',
            do: [
              { action: 'wait', ms: 5000 },
              {
                action: 'if',
                when: "state.art == 'large'",
                then: [{ action: 'setState', group: 'art', state: 'normal' }],
              },
            ],
          },
        ],
      }),
    );
    const [l] = stateLinks(map) as Extract<MapLink, { kind: 'state' }>[];
    expect(l).toMatchObject({ state: 'normal', from: 'large', afterMs: 5000, cycle: false });
    expect(map.triggers.get(l!.trigger)?.cause).toBe('enters large');
  });

  it('a click names its layer; a bound state and a cycle reach every state', () => {
    const map = mapOf(
      screen('scr_a', 'A', {
        stateGroups: [art],
        root: {
          id: 'n_root',
          type: 'group',
          name: 'root',
          children: [
            {
              id: 'n_btn',
              type: 'rect',
              name: 'button',
              triggers: [
                {
                  on: 'click',
                  when: "state.art == 'normal'",
                  do: [{ action: 'setState', group: 'art', state: 'large' }],
                },
                { on: 'longPress', do: [{ action: 'cycleState', group: 'art' }] },
              ],
            },
          ],
        },
      }),
    );
    const links = stateLinks(map) as Extract<MapLink, { kind: 'state' }>[];
    expect(
      links.map((l) => [map.triggers.get(l.trigger)?.cause, l.from, l.state, l.cycle]),
    ).toEqual([
      ['button · click', 'normal', 'large', false],
      ['button · longPress', null, null, true],
    ]);
    expect(stateMapProblems(map)).toEqual([]);
  });

  it('reports a state nothing reaches, and a rule nobody picks', () => {
    const map = mapOf(
      screen('scr_a', 'A', {
        stateGroups: [
          art,
          {
            name: 'mode',
            initial: 'normal',
            states: [{ name: 'normal' }, { name: 'warning' }, { name: 'spare' }],
            auto: [{ when: 'data.vehicle.speed > 120', state: 'warning' }],
          },
        ],
        triggers: [{ on: 'created', do: [{ action: 'setState', group: 'art', state: 'large' }] }],
      }),
    );
    const problems = stateMapProblems(map);
    expect(problems.map((p) => [p.code, p.path, p.severity])).toEqual([
      [STATE_MAP_CODES.unreachableState, '/stateGroups/0/states/2', 'info'],
      [STATE_MAP_CODES.unreachableState, '/stateGroups/1/states/2', 'info'],
    ]);
    expect(problems[0]!.message).toBe('Nothing sets state "hidden" of group "art"');
    expect(problems[1]!.message).toBe('No rule of group "mode" chooses state "spare"');
  });

  it('setState on an automatic group is marked ignored and does not reach anything', () => {
    const map = mapOf(
      screen('scr_a', 'A', {
        stateGroups: [
          {
            name: 'mode',
            initial: 'normal',
            states: [{ name: 'normal' }, { name: 'warning' }],
            auto: [{ when: 'data.vehicle.speed > 120', state: 'warning' }],
          },
        ],
        triggers: [
          { on: 'created', do: [{ action: 'setState', group: 'mode', state: 'warning' }] },
        ],
      }),
    );
    expect(stateLinks(map)).toMatchObject([{ ignored: true }]);
  });

  it('the same rules from data values in two documents is reported once; param rules are not', () => {
    const rule = { when: 'data.vehicle.speed > 120', state: 'warning' };
    const mode = (auto: JsonObject[]) => ({
      name: 'mode',
      initial: 'normal',
      states: [{ name: 'normal' }, { name: 'warning' }],
      auto,
    });
    const map = mapOf(
      screen('scr_a', 'A', { stateGroups: [mode([rule])] }),
      screen('scr_b', 'B', { stateGroups: [mode([{ ...rule, when: 'data.vehicle.speed>120' }])] }),
      screen('scr_c', 'C', { stateGroups: [mode([{ when: 'param.on', state: 'warning' }])] }),
      screen('scr_d', 'D', { stateGroups: [mode([{ when: 'param.on', state: 'warning' }])] }),
    );
    const same = stateMapProblems(map).filter((p) => p.code === STATE_MAP_CODES.sameRules);
    expect(same.map((p) => [p.docId, p.message])).toEqual([
      ['scr_b', 'Group "mode" has the same rules as A › mode'],
    ]);
  });
});

describe.skipIf(!existsSync(DRIVE_DEMO))('state map of the Drive Demo sample', () => {
  const store = loadProject(driveDemoFiles()).store;
  const map = buildStateMap(store);
  const doc = (name: string) => map.docs.find((d) => d.name === name)!;
  const key = (docName: string, group: string) => `${doc(docName).id}#${group}`;
  const cause = (l: MapLink) =>
    'trigger' in l && l.trigger ? map.triggers.get(l.trigger)?.cause : undefined;

  it('Shell writes the gear on enter, Home reads it', () => {
    const write = map.links.find((l) => l.kind === 'write' && l.data === 'data.vehicle.gear');
    expect(write).toBeDefined();
    const t = map.triggers.get((write as { trigger: string }).trigger)!;
    expect([t.docId, t.on, t.group]).toEqual([doc('Shell').id, 'stateEntered', 'gear']);
    const reads = map.links.filter(
      (l) => l.kind === 'read' && l.data === 'data.vehicle.gear' && l.group === key('Home', 'gear'),
    );
    expect(reads.map((l) => (l as { rule: number }).rule)).toEqual([0, 1, 2, 3]);
  });

  it('Vehicle sets the Car scene states through its viewport', () => {
    const paint = map.links.filter((l) => l.kind === 'state' && l.group === key('Car', 'paint'));
    expect(paint.map((l) => [cause(l), (l as { state: string }).state])).toEqual([
      ['swatch1 · click', 'red'],
      ['swatch2 · click', 'blue'],
      ['swatch3 · click', 'silver'],
      ['swatch4 · click', 'black'],
      ['swatch5 · click', 'green'],
    ]);
    expect(paint.every((l) => l.site === doc('Vehicle').id)).toBe(true);
  });

  it('doors: the Car and Vehicle write the value, Vehicle waits for it to change', () => {
    const writers = map.links
      .filter((l) => l.kind === 'write' && l.data === 'data.vehicle.doorsOpen')
      .map((l) => [map.docs.find((d) => d.id === l.site)?.name, cause(l)]);
    expect(writers).toEqual([
      ['Car', 'car · click'],
      ['Vehicle', 'doors · changed'],
    ]);
    expect(
      map.links.some(
        (l) => l.kind === 'read' && l.what === 'dataChanged' && l.data === 'data.vehicle.doorsOpen',
      ),
    ).toBe(true);
  });

  it('Shell opens the Toast on entering warning; Now Playing cycles playback', () => {
    const open = map.links.find((l) => l.kind === 'open' && l.site === doc('Shell').id);
    expect(open && [cause(open), (open as { doc: string }).doc]).toEqual([
      'enters warning',
      doc('Toast').id,
    ]);
    expect(
      map.links.filter((l) => l.kind === 'state' && l.group === key('Now Playing', 'playback')),
    ).toMatchObject([{ cycle: true, state: null }]);
  });

  it('marks simulated values and shared components', () => {
    const d = (p: string) => map.data.find((x) => x.path === p)!;
    expect(d('data.vehicle.speed')).toMatchObject({ kind: 'signal', simulated: true });
    expect(d('data.vehicle.gear')).toMatchObject({ kind: 'value', simulated: false, value: 'P' });
    expect(doc('Button').shared).toBe(true);
    expect(doc('Toast').shared).toBe(false);
  });

  it('its only problem: Shell works out speedMode like Home', () => {
    expect(stateMapProblems(map).map((p) => [p.docId, p.code])).toEqual([
      [doc('Shell').id, STATE_MAP_CODES.sameRules],
    ]);
  });
});
