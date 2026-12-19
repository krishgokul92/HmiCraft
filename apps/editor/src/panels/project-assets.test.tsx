/**
 * Project panel asset rows (07 § 7.11–7.12): clicking one shows it in the Assets panel, and it
 * can be dragged onto a canvas or a scene tab like an Assets panel tile.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ASSET_DRAG_TYPE } from '../assets/asset-controller';
import type { ProjectSession } from '../project/session';
import * as M from '../shell/model-commands';
import { useEditor } from '../state/editor-store';
import { ProjectPanel, type ProjectActions } from './ProjectPanel';

afterEach(() => {
  cleanup();
  useEditor.setState({ session: null, activeDocId: null });
});

function mount() {
  const { store } = M.modelApi.loadProject([
    {
      path: 'assets/images/logo.png.meta.json',
      text: JSON.stringify({
        format: 'hmicraft.asset',
        formatVersion: 1,
        id: 'ast_logo',
        kind: 'image',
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
    showAsset: vi.fn(),
  } satisfies ProjectActions;
  render(<ProjectPanel actions={actions} />);
  return actions;
}

describe('07.11 Project panel asset rows', () => {
  it('shows a clicked asset in the Assets panel and drags it with its id', () => {
    const actions = mount();
    const row = screen.getByText('images/logo.png');
    fireEvent.click(row);
    expect(actions.showAsset).toHaveBeenCalledWith('ast_logo');
    expect(actions.openDoc).not.toHaveBeenCalled();
    expect(row.getAttribute('draggable')).toBe('true');
    const setData = vi.fn();
    fireEvent.dragStart(row, { dataTransfer: { setData, effectAllowed: 'none' } });
    expect(setData).toHaveBeenCalledWith(ASSET_DRAG_TYPE, 'ast_logo');
    expect(setData).toHaveBeenCalledTimes(1);
  });
});
