/** Live edit (07 § 7.15, P1): split layout, editable Inspector while playing, selection sync. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { DockviewApi } from 'dockview-react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Inspector, type InspectorActions } from '../panels/Inspector';
import type { ProjectSession } from '../project/session';
import { useEditor } from '../state/editor-store';
import { usePlay } from '../state/play-store';
import { LiveEditToggle } from './LiveEditToggle';
import {
  arrangeLiveValues,
  arrangePlayPanel,
  playPanelPosition,
  syncPickedToSelection,
  useLiveEdit,
} from './live-edit';

const DOC = 'scr_home';

beforeEach(() => {
  useLiveEdit.getState().setOn(false);
  usePlay.getState().stop();
});

afterEach(() => {
  cleanup();
  useLiveEdit.getState().setOn(false);
  usePlay.getState().stop();
  useEditor.setState({ session: null, activeDocId: null, openDocs: [], docViews: {} });
});

describe('07.15 live edit switch', () => {
  it('is off by default and kept per user', () => {
    render(<LiveEditToggle />);
    const box = screen.getByRole('checkbox', { name: 'Live edit' }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    expect(useLiveEdit.getState().on).toBe(true);
    expect(localStorage.getItem('hmicraft.liveEdit')).toBe('on');
    fireEvent.click(box);
    expect(localStorage.getItem('hmicraft.liveEdit')).toBe('off');
  });
});

describe('07.15 live edit: selection sync from Inspect', () => {
  it('selects the picked node in its document only while live edit is on', () => {
    const off = syncPickedToSelection();
    act(() => usePlay.getState().start(null));
    act(() =>
      usePlay.getState().setPicked({ path: 'root/scr_home@0/n_a', docId: DOC, nodeId: 'n_a' }),
    );
    expect(useEditor.getState().openDocs).toEqual([]);
    useLiveEdit.getState().setOn(true);
    act(() =>
      usePlay.getState().setPicked({ path: 'root/scr_home@0/n_b', docId: DOC, nodeId: 'n_b' }),
    );
    expect(useEditor.getState().openDocs).toEqual([DOC]);
    expect(useEditor.getState().activeDocId).toBe(DOC);
    expect(useEditor.getState().docViews[DOC]?.selection).toEqual(['n_b']);
    off();
    act(() =>
      usePlay.getState().setPicked({ path: 'root/scr_home@0/n_c', docId: DOC, nodeId: 'n_c' }),
    );
    expect(useEditor.getState().docViews[DOC]?.selection).toEqual(['n_b']);
  });
});

describe('07.15 live edit: the Inspector keeps editing the design', () => {
  function setup() {
    const docs = [
      {
        id: DOC,
        kind: 'screen',
        path: 'screens/home.screen.json',
        data: {
          root: {
            id: 'n_root',
            type: 'group',
            name: 'root',
            children: [{ id: 'n_box', type: 'rect', name: 'box', props: { x: 10 } }],
          },
        },
      },
    ];
    const session = {
      store: {
        readOnly: false,
        getDoc: (id: string) => docs.find((d) => d.id === id),
        listDocs: () => docs,
      },
    } as unknown as ProjectSession;
    useEditor.setState({
      session,
      activeDocId: DOC,
      pinned: {},
      docViews: { [DOC]: { view: null, selection: ['n_box'], scope: null } },
    });
    const actions = {
      setProps: vi.fn(),
      breakCoalescing: vi.fn(),
      renameNode: vi.fn(),
      setBehavior: vi.fn(),
      exposeAsParam: vi.fn(),
      components: () => [],
      componentParams: () => ({}),
      imageAssets: () => [],
      valueKindSources: () => ({
        tokensFor: () => [],
        stringKeys: () => [],
        addStringKey: vi.fn(),
        checkBinding: () => [],
      }),
    };
    return render(<Inspector actions={actions as unknown as InspectorActions} />);
  }

  it('is read-only during an ordinary run, editable with live edit', () => {
    act(() => usePlay.getState().start(null));
    setup();
    expect(screen.getByText(/read-only while the prototype runs/)).toBeTruthy();
    act(() => useLiveEdit.getState().setOn(true));
    expect(screen.queryByText(/read-only while the prototype runs/)).toBeNull();
    expect(screen.getByDisplayValue('box')).toBeTruthy();
  });
});

/** A dockview stand-in: panels with a group each; moves recorded. */
function fakeApi(ids: string[], playAmongDocs: boolean) {
  const moves: unknown[] = [];
  const added: unknown[] = [];
  const closed: string[] = [];
  const docGroup = { id: 'g1', panels: [] as { id: string }[] };
  const sideGroup = { id: 'g2', panels: [] as { id: string }[] };
  const panels = ids.map((id) => {
    const group = id === 'play' && !playAmongDocs ? sideGroup : docGroup;
    const p = {
      id,
      group,
      api: {
        moveTo: (o: unknown) => moves.push({ id, ...(o as object) }),
        setActive: vi.fn(),
        close: () => closed.push(id),
      },
    };
    group.panels.push(p);
    return p;
  });
  const api = {
    panels,
    getPanel: (id: string) => panels.find((p) => p.id === id),
    addPanel: (o: unknown) => added.push(o),
  } as unknown as DockviewApi;
  return { api, moves, added, closed, docGroup };
}

describe('07.15 live edit: Play beside the documents', () => {
  it('opens Play to the right of the active document with live edit, among them without', () => {
    useEditor.setState({ activeDocId: 'b' });
    const { api } = fakeApi(['doc:a', 'doc:b', 'inspector'], true);
    expect(playPanelPosition(api, true)).toEqual({ referencePanel: 'doc:b', direction: 'right' });
    expect(playPanelPosition(api, false)).toEqual({ referencePanel: 'doc:b', direction: 'within' });
    const empty = fakeApi(['inspector'], true);
    expect(playPanelPosition(empty.api, true)).toEqual({
      referencePanel: 'inspector',
      direction: 'left',
    });
  });

  it('moves a running Play tab when the switch changes, and only then', () => {
    useEditor.setState({ activeDocId: 'a' });
    const among = fakeApi(['doc:a', 'play', 'inspector'], true);
    arrangePlayPanel(among.api, true);
    expect(among.moves).toEqual([{ id: 'play', group: among.docGroup, position: 'right' }]);
    arrangePlayPanel(among.api, false);
    expect(among.moves).toHaveLength(1);
    const split = fakeApi(['doc:a', 'play', 'inspector'], false);
    arrangePlayPanel(split.api, true);
    expect(split.moves).toEqual([]);
    arrangePlayPanel(split.api, false);
    expect(split.moves).toEqual([{ id: 'play', group: split.docGroup, position: 'center' }]);
  });

  it('adds the Live values tab beside the Inspector and removes it', () => {
    const f = fakeApi(['doc:a', 'inspector'], true);
    arrangeLiveValues(f.api, true);
    expect(f.added).toEqual([
      expect.objectContaining({
        id: 'liveValues',
        component: 'liveValues',
        position: { referencePanel: 'inspector', direction: 'within' },
      }),
    ]);
    const g = fakeApi(['doc:a', 'inspector', 'liveValues'], true);
    arrangeLiveValues(g.api, false);
    expect(g.closed).toEqual(['liveValues']);
  });
});
