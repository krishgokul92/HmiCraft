/** Edit → History (07 § 7.17, P1): the history view and reverting to an entry. */
import { describe, expect, it } from 'vitest';

import { renameNode, setProps } from './commands';
import { loadProject } from './store';
import { baseProjectFiles, screenFile } from './test-utils';
import type { StoreChange } from './types';

function store(opts: { maxUndoEntries?: number } = {}) {
  return loadProject(
    baseProjectFiles([
      screenFile({
        format: 'hmicraft.screen',
        formatVersion: 1,
        id: 'scr_home',
        name: 'Home',
        designSize: [1920, 1080],
        root: {
          id: 'n_root',
          type: 'group',
          name: 'root',
          children: [{ id: 'n_box', type: 'rect', name: 'box' }],
        },
      }),
    ]),
    opts,
  ).store;
}

const x = (s: ReturnType<typeof store>): unknown =>
  (s.getDoc('scr_home')!.data as { root: { children: { props?: { x?: number } }[] } }).root
    .children[0]?.props?.x;

describe('ProjectStore.history (07 § 7.17)', () => {
  it('lists undo entries, then redo entries in redo order', () => {
    const s = store();
    expect(s.history()).toEqual({ entries: [], applied: 0, trimmed: false });
    for (const v of [10, 20, 30])
      s.apply(
        setProps('scr_home', [{ nodeId: 'n_box', prop: 'x', value: v }], { label: `x ${v}` }),
      );
    s.apply(renameNode('scr_home', 'n_box', 'card'));
    s.undo();
    s.undo();
    const h = s.history();
    expect(h.entries.map((e) => e.label)).toEqual(['x 10', 'x 20', 'x 30', 'Rename to card']);
    expect(h.entries[0]?.docIds).toEqual(['scr_home']);
    expect(h.applied).toBe(2);
  });

  it('revertTo undoes or redoes to an entry, one change per step', () => {
    const s = store();
    for (const v of [10, 20, 30, 40])
      s.apply(
        setProps('scr_home', [{ nodeId: 'n_box', prop: 'x', value: v }], { label: `x ${v}` }),
      );
    const changes: StoreChange[] = [];
    s.subscribe((c) => changes.push(c));
    expect(s.revertTo(1)).toBe(3);
    expect(x(s)).toBe(10);
    expect(changes.map((c) => c.origin)).toEqual(['undo', 'undo', 'undo']);
    expect(s.history().applied).toBe(1);
    expect(s.revertTo(3)).toBe(2);
    expect(x(s)).toBe(30);
    expect(s.revertTo(0)).toBe(3);
    expect(x(s)).toBeUndefined();
    expect(s.dirtyDocs()).toEqual([]);
    // Clamped; the same position is a no-op.
    expect(s.revertTo(99)).toBe(4);
    expect(x(s)).toBe(40);
    expect(s.revertTo(4)).toBe(0);
    expect(s.revertTo(-5)).toBe(4);
    // A new command after reverting drops the redo entries, as usual.
    s.apply(setProps('scr_home', [{ nodeId: 'n_box', prop: 'y', value: 5 }], { label: 'y 5' }));
    expect(s.history().entries.map((e) => e.label)).toEqual(['y 5']);
  });

  it('marks a history trimmed by the limits', () => {
    const s = store({ maxUndoEntries: 2 });
    for (const v of [1, 2, 3])
      s.apply(
        setProps('scr_home', [{ nodeId: 'n_box', prop: 'x', value: v }], { label: `x ${v}` }),
      );
    expect(s.history()).toMatchObject({ applied: 2, trimmed: true });
    s.revertTo(0);
    expect(x(s)).toBe(1);
  });
});
