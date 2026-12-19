/**
 * Several windows (P1, 07 § 7.2: one project per window): the start page claims a project before
 * opening it, a project open in another window is not opened twice, and closing the project
 * releases it. Ctrl+Shift+N opens a new window.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from './App';
import { MemoryPlatform } from './platform/memory';
import { SAMPLE_PROJECT_FILES, SAMPLE_PROJECT_ROOT } from './platform/sample-project';
import type { PlatformServices, PlatformWindows } from './platform/types';
import { useEditor } from './state/editor-store';
import { menu } from './test-app';

afterEach(() => {
  cleanup();
  useEditor.getState().session?.dispose();
  useEditor.getState().setSession(null);
});

function platformWith(claim: boolean): { platform: PlatformServices; windows: PlatformWindows } {
  const platform: PlatformServices = new MemoryPlatform({
    files: SAMPLE_PROJECT_FILES,
    pickFolderResult: SAMPLE_PROJECT_ROOT,
  });
  const windows: PlatformWindows = {
    open: vi.fn(() => Promise.resolve()),
    claimProject: vi.fn(() => Promise.resolve(claim)),
    releaseProject: vi.fn(() => Promise.resolve()),
  };
  platform.windows = windows;
  return { platform, windows };
}

describe('07.2 several windows (P1)', () => {
  it('claims the folder, opens it, and releases it when the project closes', async () => {
    const { platform, windows } = platformWith(true);
    render(<App platform={platform} sampleRoot={null} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open folder…' }));
    expect(await screen.findByRole('toolbar', { name: 'Main toolbar' })).toBeTruthy();
    expect(windows.claimProject).toHaveBeenCalledWith(SAMPLE_PROJECT_ROOT);
    expect(windows.releaseProject).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: 'N', ctrlKey: true, shiftKey: true });
    expect(windows.open).toHaveBeenCalledTimes(1);
    await menu('File', 'Close project');
    expect(await screen.findByRole('button', { name: 'Open folder…' })).toBeTruthy();
    expect(windows.releaseProject).toHaveBeenCalledTimes(1);
  });

  it('does not open a project another window has open', async () => {
    const { platform, windows } = platformWith(false);
    render(<App platform={platform} sampleRoot={null} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open folder…' }));
    expect(
      await screen.findByText(`${SAMPLE_PROJECT_ROOT} is open in another window.`),
    ).toBeTruthy();
    expect(screen.queryByRole('toolbar', { name: 'Main toolbar' })).toBeNull();
    expect(useEditor.getState().session).toBeNull();
    expect(windows.releaseProject).not.toHaveBeenCalled();
  });
});
