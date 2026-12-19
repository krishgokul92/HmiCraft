import { describe, expect, it } from 'vitest';

import { buildStateMap, type StateLink } from './state-map';
import {
  addMapTrigger,
  arrowOf,
  removeMapAction,
  removeTriggerAt,
  setArrow,
  stateTest,
  type ArrowSpec,
} from './state-map-commands';
import { loadProject, type Store } from './store';
import { baseProjectFiles, screenFile } from './test-utils';
import type { JsonObject } from './types';

const DOC = 'scr_a';

function project(extra: JsonObject = {}): Store {
  const doc: JsonObject = {
    format: 'hmicraft.screen',
    formatVersion: 1,
    id: DOC,
    name: 'A',
    root: {
      id: 'n_root',
      type: 'group',
      name: 'root',
      children: [
        { id: 'n_art', type: 'rect', name: 'art' },
        { id: 'n_inst', type: 'rect', name: 'toggle' },
      ],
    },
    stateGroups: [
      {
        id: 'sg_art',
        name: 'art',
        initial: 'normal',
        states: [
          { name: 'normal', overrides: [] },
          { name: 'large', overrides: [] },
        ],
      },
    ],
    ...extra,
  };
  return loadProject(baseProjectFiles([screenFile(doc)])).store;
}

/** The arrows of the group, as the map reads them back. */
function arrows(store: Store): (ArrowSpec | null)[] {
  const map = buildStateMap(store);
  return map.links
    .filter((l): l is StateLink => l.kind === 'state')
    .map((l) => arrowOf(map.triggers.get(l.trigger)!, 'art'));
}

const spec = (cause: ArrowSpec['cause'], from: string | null = 'large'): ArrowSpec => ({
  docId: DOC,
  group: 'art',
  from,
  to: from === 'large' ? 'normal' : 'large',
  cause,
});

describe('state map edits: arrows', () => {
  it.each([
    ['time', spec({ kind: 'time', ms: 5000 })],
    ['pointer', spec({ kind: 'pointer', nodeId: 'n_art', event: 'click' })],
    [
      'pointer from any state',
      spec({ kind: 'pointer', nodeId: 'n_art', event: 'longPress' }, null),
    ],
    ['data', spec({ kind: 'data', path: 'data.vehicle.speed' })],
    ['event', spec({ kind: 'event', nodeId: 'n_inst', event: 'changed' })],
  ])('writes a %s arrow that reads back the same', (_name, s) => {
    const store = project();
    store.apply(setArrow(null, s));
    expect(arrows(store)).toEqual([s]);
    store.undo();
    expect(arrows(store)).toEqual([]);
  });

  it('writes the time shape: wait, then set the state only if still there', () => {
    const store = project();
    const cmd = setArrow(null, spec({ kind: 'time', ms: 1500 }));
    store.apply(cmd);
    expect(cmd.result.at).toEqual(['triggers', 0]);
    expect(store.getDoc(DOC)!.data['triggers']).toEqual([
      {
        on: 'stateEntered',
        group: 'art',
        state: 'large',
        do: [
          { action: 'wait', ms: 1500 },
          {
            action: 'if',
            when: "state.art == 'large'",
            then: [{ action: 'setState', group: 'art', state: 'normal' }],
          },
        ],
      },
    ]);
  });

  it('changing the cause moves the trigger, in one undo step', () => {
    const store = project();
    const add = setArrow(null, spec({ kind: 'pointer', nodeId: 'n_art', event: 'click' }));
    store.apply(add);
    expect(add.result.at).toEqual(['root', 'children', 0, 'triggers', 0]);
    const next = spec({ kind: 'data', path: 'data.vehicle.speed' });
    store.apply(setArrow({ docId: DOC, at: add.result.at! }, next));
    expect(arrows(store)).toEqual([next]);
    // The node's emptied list is gone.
    const art = (store.getDoc(DOC)!.data['root'] as JsonObject)['children'] as JsonObject[];
    expect(art[0]!['triggers']).toBeUndefined();
    store.undo();
    expect(arrows(store)).toEqual([spec({ kind: 'pointer', nodeId: 'n_art', event: 'click' })]);
  });

  it('a hand-made trigger with more actions is not an editable arrow', () => {
    const store = project({
      triggers: [
        {
          on: 'dataChanged',
          path: 'data.vehicle.speed',
          do: [
            { action: 'setState', group: 'art', state: 'large' },
            { action: 'log', message: 'x' },
          ],
        },
      ],
    });
    expect(arrows(store)).toEqual([null]);
    expect(stateTest('art', "it's")).toBe("state.art == 'it\\'s'");
  });
});

describe('state map edits: deleting', () => {
  it('deleting a time arrow removes its whole trigger', () => {
    const store = project();
    store.apply(setArrow(null, spec({ kind: 'time', ms: 1000 })));
    const [l] = buildStateMap(store).links.filter((x): x is StateLink => x.kind === 'state');
    store.apply(removeMapAction(DOC, l!.at));
    expect(store.getDoc(DOC)!.data['triggers']).toBeUndefined();
  });

  it('deleting one action of a longer trigger keeps the rest', () => {
    const store = project({
      triggers: [
        {
          on: 'dataChanged',
          path: 'data.vehicle.speed',
          do: [
            { action: 'setState', group: 'art', state: 'large' },
            { action: 'log', message: 'x' },
          ],
        },
      ],
    });
    store.apply(removeMapAction(DOC, ['triggers', 0, 'do', 0]));
    expect(store.getDoc(DOC)!.data['triggers']).toEqual([
      { on: 'dataChanged', path: 'data.vehicle.speed', do: [{ action: 'log', message: 'x' }] },
    ]);
  });

  it('adds and removes whole document triggers', () => {
    const store = project();
    const add = addMapTrigger(
      DOC,
      {
        on: 'stateEntered',
        group: 'art',
        do: [{ action: 'setData', path: 'data.x.y', value: { $bind: 'event.state' } }],
      },
      'Share art',
    );
    store.apply(add);
    expect(add.result.at).toEqual(['triggers', 0]);
    store.apply(removeTriggerAt(DOC, add.result.at!));
    expect(store.getDoc(DOC)!.data['triggers']).toBeUndefined();
  });
});
