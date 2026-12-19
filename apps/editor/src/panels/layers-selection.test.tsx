/**
 * Selection feedback on a large document (09 § 9.6: ≤ 50 ms with 2,000 nodes): the hot path of
 * a click guarded by work counters, not wall time.
 *
 * - The Layers panel re-renders only the rows whose selection changed (rows are memoized), not
 *   all of them. A row that re-rendered gets a new props object on its element, which React keeps
 *   on the DOM node; an unchanged object means the row was not rendered again.
 * - Setting the same selection again (a click's pointerup repeats its pointerdown's) notifies no
 *   subscriber, so no panel renders twice per click.
 * - Node lookups by id in a store document (frozen) walk the tree once per document version,
 *   not once per lookup (the canvas resolves the hit and its locked ancestors on every click).
 */
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ancestry, findNode, type NodeData } from '../project/nodes';
import type { ProjectSession } from '../project/session';
import { useEditor } from '../state/editor-store';
import { LayersPanel, type LayersActions } from './LayersPanel';

const DOC = 'scr_big';
const ROWS = 400;

function bigRoot(): NodeData {
  const children: NodeData[] = [];
  for (let i = 0; i < ROWS; i++) {
    children.push({
      id: `n_${i}`,
      type: i % 2 === 0 ? 'rect' : 'text',
      name: `node ${i}`,
      props: i % 7 === 0 ? { opacity: { $bind: 'data.a' } } : {},
    });
  }
  return { id: 'n_root', type: 'group', name: 'root', children };
}

function setup(): void {
  const doc = Object.freeze({
    id: DOC,
    kind: 'screen',
    path: 'screens/big.screen.json',
    data: Object.freeze({ name: 'Big', root: bigRoot() }),
  });
  const session = {
    store: {
      readOnly: false,
      getDoc: (id: string) => (id === DOC ? doc : undefined),
      listDocs: () => [doc],
    },
  } as unknown as ProjectSession;
  useEditor.setState({
    session,
    activeDocId: DOC,
    revision: 0,
    docViews: { [DOC]: { view: null, selection: [], scope: null } },
  });
  const actions: LayersActions = {
    renameNode: vi.fn(),
    setEditorFlags: vi.fn(),
    moveNodes: vi.fn(),
  };
  render(<LayersPanel actions={actions} />);
}

/** The props object React holds for an element (`__reactProps$…`). */
function reactProps(el: Element): unknown {
  const key = Object.keys(el).find((k) => k.startsWith('__reactProps$'));
  if (key === undefined) throw new Error('No React props on the element');
  return (el as unknown as Record<string, unknown>)[key];
}

/** Rows whose element got new props (were rendered again) between two snapshots. */
function rerendered(before: Map<Element, unknown>): string[] {
  const out: string[] = [];
  for (const row of screen.getAllByRole('treeitem')) {
    if (before.get(row) !== reactProps(row))
      out.push(row.querySelector('.name')?.textContent ?? '?');
  }
  return out;
}

const snapshot = (): Map<Element, unknown> =>
  new Map(screen.getAllByRole('treeitem').map((r) => [r, reactProps(r)]));

const select = (ids: string[]): void => {
  act(() => useEditor.getState().setSelection(DOC, ids));
};

afterEach(() => {
  cleanup();
  useEditor.setState({ session: null, activeDocId: null, docViews: {}, revision: 0 });
});

describe('07.4 Layers panel: selection on a large document (09.6)', () => {
  it('a selection change re-renders only the rows whose selection changed', () => {
    setup();
    expect(screen.getAllByRole('treeitem')).toHaveLength(ROWS + 1);

    let before = snapshot();
    select(['n_10']);
    expect(rerendered(before)).toEqual(['node 10']);
    expect(
      screen.getAllByRole('treeitem').filter((r) => r.getAttribute('aria-selected') === 'true'),
    ).toHaveLength(1);

    before = snapshot();
    select(['n_250']);
    expect(rerendered(before).sort()).toEqual(['node 10', 'node 250']);

    // Adding to the selection touches the added row only.
    before = snapshot();
    select(['n_250', 'n_3']);
    expect(rerendered(before)).toEqual(['node 3']);
  });

  it('setting the same selection again notifies no subscriber', () => {
    setup();
    select(['n_10']);
    const listener = vi.fn();
    const off = useEditor.subscribe(listener);
    const before = snapshot();
    // A new array with the same ids, as a click's pointerup sets it.
    select(['n_10']);
    expect(listener).not.toHaveBeenCalled();
    expect(rerendered(before)).toEqual([]);
    select(['n_11']);
    expect(listener).toHaveBeenCalledTimes(1);
    off();
  });
});

describe('07.3 node lookups on a frozen document', () => {
  /** A frozen tree that counts how often each node's children are read (a walk step each). */
  function countingTree(): { root: NodeData; reads: () => number } {
    let reads = 0;
    const make = (id: string, depth: number): NodeData => {
      const kids = depth < 3 ? [0, 1, 2, 3, 4].map((i) => make(`${id}_${i}`, depth + 1)) : [];
      Object.freeze(kids);
      return Object.freeze({
        id,
        type: depth < 3 ? 'group' : 'rect',
        name: id,
        get children() {
          reads++;
          return kids;
        },
      }) as NodeData;
    };
    return { root: make('n', 0), reads: () => reads };
  }

  it('walks the tree once for any number of lookups', () => {
    const { root, reads } = countingTree();
    // 1 + 5 + 25 + 125 nodes
    expect(findNode(root, 'n_4_4_4')?.depth).toBe(3);
    const oneWalk = reads();
    expect(oneWalk).toBe(156);
    for (let i = 0; i < 100; i++) {
      expect(findNode(root, `n_${i % 5}_1_2`)?.node.id).toBe(`n_${i % 5}_1_2`);
      expect(ancestry(root, `n_${i % 5}_3`)).toEqual(['n', `n_${i % 5}`, `n_${i % 5}_3`]);
    }
    expect(findNode(root, 'missing')).toBeNull();
    expect(ancestry(root, 'missing')).toBeNull();
    expect(reads()).toBe(oneWalk);
  });

  it('a tree that may still change is walked on every lookup', () => {
    const root: NodeData = { id: 'a', type: 'group', name: 'a', children: [] };
    expect(findNode(root, 'b')).toBeNull();
    root.children!.push({ id: 'b', type: 'rect', name: 'b' });
    expect(findNode(root, 'b')?.parent?.id).toBe('a');
    expect(ancestry(root, 'b')).toEqual(['a', 'b']);
  });
});
