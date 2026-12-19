/**
 * A node selected elsewhere, such as on the canvas, shows its row in the Layers panel (07 § 7.4):
 * the closed groups above it open and the list scrolls to it. A group closed by hand afterwards
 * stays closed.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { NodeData } from '../project/nodes';
import type { ProjectSession } from '../project/session';
import { useEditor } from '../state/editor-store';
import { LayersPanel, type LayersActions } from './LayersPanel';

const DOC = 'scr_main';

const root: NodeData = {
  id: 'n_root',
  type: 'group',
  name: 'root',
  children: [
    { id: 'n_top', type: 'rect', name: 'top' },
    {
      id: 'n_group',
      type: 'group',
      name: 'cluster',
      children: [{ id: 'n_needle', type: 'rect', name: 'needle' }],
    },
  ],
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function setup() {
  const doc = Object.freeze({
    id: DOC,
    kind: 'screen',
    path: 'screens/main.screen.json',
    data: Object.freeze({ name: 'Main', root }),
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

const row = (name: string) => screen.queryByText(name)?.closest('[role="treeitem"]') ?? null;

describe('07.4 Layers shows the selection made elsewhere', () => {
  it('opens the closed groups above it and scrolls to its row, once per selection', () => {
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    setup();
    // The designer closes the group: its child is not listed.
    fireEvent.click(
      within(row('cluster') as HTMLElement).getByRole('button', { name: 'Collapse' }),
    );
    expect(row('needle')).toBeNull();

    // Selected on the canvas.
    act(() => useEditor.getState().setSelection(DOC, ['n_needle']));
    expect(row('needle')).not.toBeNull();
    expect(scrolled).toHaveBeenCalled();
    expect(scrolled.mock.contexts.at(-1)).toBe(row('needle'));

    // Closed again by hand while still selected: it stays closed.
    fireEvent.click(
      within(row('cluster') as HTMLElement).getByRole('button', { name: 'Collapse' }),
    );
    expect(row('needle')).toBeNull();

    // A row already shown is scrolled to as well.
    scrolled.mockClear();
    act(() => useEditor.getState().setSelection(DOC, ['n_top']));
    expect(scrolled.mock.contexts.at(-1)).toBe(row('top'));
  });
});
