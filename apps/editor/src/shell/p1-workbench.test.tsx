/** P1 editor features in the workbench: Edit → History and live edit's split view (07 § 7.15, § 7.17). */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '../App';
import { useLiveEdit } from '../play/live-edit';
import { MemoryPlatform } from '../platform/memory';
import { SAMPLE_PROJECT_FILES, SAMPLE_PROJECT_ROOT } from '../platform/sample-project';
import { useEditor } from '../state/editor-store';
import { usePlay } from '../state/play-store';
import { useUiRequests } from '../state/ui-requests';
import * as M from './model-commands';
import { openSample as clickOpenSample } from '../test-app';

afterEach(() => {
  cleanup();
  usePlay.getState().stop();
  useLiveEdit.getState().setOn(false);
  useEditor.getState().session?.dispose();
  useEditor.getState().setSession(null);
});

async function openSample() {
  const platform = new MemoryPlatform({ files: SAMPLE_PROJECT_FILES });
  render(<App platform={platform} sampleRoot={SAMPLE_PROJECT_ROOT} />);
  clickOpenSample();
  await screen.findByRole('toolbar', { name: 'Main toolbar' });
  return useEditor.getState().session!.store;
}

describe('07.17 Edit → History in the workbench', () => {
  it('opens the History panel from the command and reverts from it', async () => {
    const store = await openSample();
    const root = (store.getDoc('scr_home')!.data as { root: { id: string } }).root.id;
    act(() => {
      store.apply(M.setProps('scr_home', [{ nodeId: root, prop: 'opacity', value: 0.5 }], 'Fade'));
    });
    act(() => useUiRequests.getState().showHistory());
    const list = await screen.findByRole('list', { name: 'Undo history' });
    const rows = within(list).getAllByRole('button');
    expect(rows.map((r) => r.textContent)).toEqual(['Opened project', 'FadeHome']);
    fireEvent.click(rows[0]!);
    expect(store.history().applied).toBe(0);
    expect(store.dirtyDocs()).toEqual([]);
  });
});

describe('07.15 live edit in the workbench', () => {
  it('opens Play beside the design with a Live values tab, and keeps the Inspector editable', async () => {
    await openSample();
    act(() => useLiveEdit.getState().setOn(true));
    act(() => usePlay.getState().start(null));
    expect(await screen.findByRole('toolbar', { name: 'Play controls' })).toBeTruthy();
    expect(screen.getByText('Live values')).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'Live edit' })).toBeTruthy();
    // The design canvas tab stays open next to Play.
    expect(screen.getByText('▶ Play')).toBeTruthy();
    expect(screen.queryByText(/The Inspector is read-only while the prototype runs/)).toBeNull();
    act(() => usePlay.getState().stop());
    expect(screen.queryByText('Live values')).toBeNull();
  });
});
