/** Edit → History (07 § 7.17, P1): the panel lists the undo stack; clicking reverts to an entry. */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { ProjectStore } from '@hmicraft/model';
import type { ProjectSession } from '../project/session';
import * as M from '../shell/model-commands';
import { useEditor } from '../state/editor-store';
import { HistoryPanel } from './HistoryPanel';

function project(): ProjectStore {
  const files = [
    {
      path: 'project.hmc.json',
      text: JSON.stringify({
        format: 'hmicraft.project',
        formatVersion: 1,
        id: 'prj_t',
        name: 'T',
        startScreen: 'scr_home',
        locales: ['en-US'],
        defaultLocale: 'en-US',
        deviceProfiles: [{ id: 'dev', name: 'D', width: 800, height: 600, class: 'desktop' }],
      }),
    },
    {
      path: 'screens/home.screen.json',
      text: JSON.stringify({
        format: 'hmicraft.screen',
        formatVersion: 1,
        id: 'scr_home',
        name: 'Home',
        designSize: [800, 600],
        root: {
          id: 'n_root',
          type: 'group',
          name: 'root',
          children: [{ id: 'n_box', type: 'rect', name: 'box' }],
        },
      }),
    },
  ];
  return M.modelApi.loadProject(files).store;
}

function setX(store: ProjectStore, x: number): void {
  store.apply(M.setProps('scr_home', [{ nodeId: 'n_box', prop: 'x', value: x }], `Move to ${x}`));
}

const boxX = (store: ProjectStore): unknown =>
  (
    store.getDoc('scr_home')!.data as {
      root: { children: { props?: { x?: number } }[] };
    }
  ).root.children[0]?.props?.x;

function mount(store: ProjectStore) {
  // The panel re-renders on the store's change notifications (the controller bumps `revision`).
  store.subscribe(() => useEditor.getState().bump());
  act(() => useEditor.setState({ session: { store } as unknown as ProjectSession }));
  return render(<HistoryPanel />);
}

afterEach(() => {
  cleanup();
  useEditor.setState({ session: null });
});

const rows = () =>
  within(screen.getByRole('list', { name: 'Undo history' })).getAllByRole('button');

describe('07.17 Edit → History (P1)', () => {
  it('explains itself while there is nothing to undo', () => {
    mount(project());
    expect(screen.getByText(/Every change you make is listed here/)).toBeTruthy();
    expect(rows().map((r) => r.textContent)).toEqual(['Opened project']);
    expect(rows()[0]!.getAttribute('aria-current')).toBe('step');
  });

  it('lists the entries oldest first with the documents they touched, and reverts on click', () => {
    const store = project();
    for (const x of [10, 20, 30]) setX(store, x);
    mount(store);
    expect(rows().map((r) => r.textContent)).toEqual([
      'Opened project',
      'Move to 10Home',
      'Move to 20Home',
      'Move to 30Home',
    ]);
    expect(screen.getByText('3 of 3 applied')).toBeTruthy();
    expect(rows()[3]!.getAttribute('aria-current')).toBe('step');

    fireEvent.click(rows()[1]!);
    expect(boxX(store)).toBe(10);
    expect(store.history().applied).toBe(1);
    expect(rows()[1]!.getAttribute('aria-current')).toBe('step');
    expect(rows()[2]!.className).toContain('undone');
    expect(rows()[3]!.getAttribute('title')).toBe('Redo up to here');
    expect(screen.getByText('1 of 3 applied')).toBeTruthy();

    fireEvent.click(rows()[3]!);
    expect(boxX(store)).toBe(30);
    fireEvent.click(rows()[0]!);
    expect(boxX(store)).toBeUndefined();
    expect(store.dirtyDocs()).toEqual([]);
  });

  it('follows edits, undo and redo, and moves focus with the arrow keys', () => {
    const store = project();
    setX(store, 1);
    mount(store);
    act(() => setX(store, 2));
    expect(rows()).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: '↶ Undo' }));
    expect(store.history().applied).toBe(1);
    expect(rows()[1]!.getAttribute('aria-current')).toBe('step');
    fireEvent.click(screen.getByRole('button', { name: '↷ Redo' }));
    expect(store.history().applied).toBe(2);

    rows()[0]!.focus();
    fireEvent.keyDown(rows()[0]!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(rows()[1]);
    fireEvent.keyDown(rows()[1]!, { key: 'End' });
    expect(document.activeElement).toBe(rows()[2]);
    fireEvent.keyDown(rows()[2]!, { key: 'Home' });
    expect(document.activeElement).toBe(rows()[0]);
  });
});
