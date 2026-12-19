/**
 * Project panel Import menu (07 § 7.11): Import… keeps importing files in one click; its ▾ menu
 * also offers **Import SVG as layers…** (P1), not only the command palette.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ProjectSession } from '../project/session';
import * as M from '../shell/model-commands';
import { useEditor } from '../state/editor-store';
import { ProjectPanel, type ProjectActions } from './ProjectPanel';

afterEach(() => {
  cleanup();
  useEditor.setState({ session: null, activeDocId: null });
});

function mount(withSvg = true, more: Partial<ProjectActions> = {}) {
  const { store } = M.modelApi.loadProject([
    {
      path: 'project.hmc.json',
      text: JSON.stringify({
        format: 'hmicraft.project',
        formatVersion: 1,
        id: 'prj_t',
        name: 'T',
        locales: ['en-US'],
        defaultLocale: 'en-US',
        deviceProfiles: [{ id: 'dev', name: 'D', width: 800, height: 600, class: 'desktop' }],
      }),
    },
  ]);
  act(() => useEditor.setState({ session: { store } as unknown as ProjectSession }));
  const actions = {
    openDoc: vi.fn(),
    newDocument: vi.fn(),
    renameDocument: vi.fn(),
    commitRename: vi.fn(() => null),
    duplicateDocument: vi.fn(),
    deleteDocument: vi.fn(),
    setStartScreen: vi.fn(),
    importAssets: vi.fn(),
    reveal: vi.fn(),
    openTokens: vi.fn(),
    openStrings: vi.fn(),
    insertDocument: vi.fn(),
    ...(withSvg ? { importSvgLayers: vi.fn() } : {}),
    ...more,
  } satisfies ProjectActions;
  render(<ProjectPanel actions={actions} />);
  return actions;
}

describe('07.11 Project panel import menu', () => {
  it('imports files in one click, and offers Import SVG as layers… in the ▾ menu', () => {
    const actions = mount();
    fireEvent.click(screen.getByRole('button', { name: 'Import…' }));
    expect(actions.importAssets).toHaveBeenCalledTimes(1);
    const toggle = screen.getByRole('button', { name: 'More import options' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    const menu = screen.getByRole('menu', { name: 'Import' });
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual([
      'Import files…',
      'Import SVG as layers…',
    ]);
    expect(menu).toBeTruthy();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Import SVG as layers…' }));
    expect(actions.importSvgLayers).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu', { name: 'Import' })).toBeNull();
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Import files…' }));
    expect(actions.importAssets).toHaveBeenCalledTimes(2);
  });

  it('07.13 adds scenes of the 3D library', () => {
    const actions = mount(false, { addFromLibrary: vi.fn() });

    fireEvent.click(screen.getByRole('button', { name: 'More import options' }));
    expect(screen.queryByText('Import SVG as layers…')).toBeNull();
    fireEvent.click(screen.getByText('Add driver assistance scene'));
    expect(actions.addFromLibrary).toHaveBeenCalledWith('driver-assistance');
    expect(screen.queryByRole('menu', { name: 'Import' })).toBeNull();
  });

  it('has no ▾ menu where SVG import is not available', () => {
    mount(false);
    expect(screen.queryByRole('button', { name: 'More import options' })).toBeNull();
  });
});
