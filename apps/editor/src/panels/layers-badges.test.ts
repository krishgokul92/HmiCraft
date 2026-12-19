import { describe, expect, it } from 'vitest';

import { nodeBadges, stateTargetsOf } from './LayersPanel';

describe('07.4 Layers badges', () => {
  it('marks state overrides, bindings and triggers', () => {
    const targets = stateTargetsOf({
      stateGroups: [
        {
          id: 'sg_a',
          name: 'mode',
          initial: 'off',
          states: [
            { name: 'off' },
            { name: 'on', overrides: [{ target: 'n_a', prop: 'opacity', value: 1 }] },
          ],
        },
      ],
    });
    expect([...targets]).toEqual(['n_a']);
    const node = {
      id: 'n_a',
      type: 'rect',
      name: 'a',
      props: { fill: { $bind: 'data.color' } },
      triggers: [{ on: 'press', do: [] }],
    };
    expect(nodeBadges(node, targets).map((b) => b.key)).toEqual(['s', 'b', 't']);
    expect(
      nodeBadges({ id: 'n_b', type: 'rect', name: 'b', props: { fill: '#fff' } }, targets),
    ).toEqual([]);
    // Instance params can be bound too.
    const inst = { id: 'n_i', type: 'instance', name: 'i', params: { label: { $bind: 'x' } } };
    expect(nodeBadges(inst, new Set()).map((b) => b.key)).toEqual(['b']);
  });
});
