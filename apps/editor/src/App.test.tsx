import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { setDocField } from '@hmicraft/model';

import { App } from './App';
import { MemoryPlatform } from './platform/memory';
import { SAMPLE_PROJECT_FILES, SAMPLE_PROJECT_ROOT } from './platform/sample-project';
import { useEditor } from './state/editor-store';
import { createProject, openSample } from './test-app';

afterEach(() => {
  cleanup();
  useEditor.getState().session?.dispose();
  useEditor.getState().setSession(null);
});

// Opening a project parses and validates it; on a loaded machine that takes a few seconds.
describe('07.2 start page and workbench', { timeout: 30_000 }, () => {
  it('opens the sample project into the workbench', async () => {
    const platform = new MemoryPlatform({ files: SAMPLE_PROJECT_FILES });
    render(<App platform={platform} sampleRoot={SAMPLE_PROJECT_ROOT} />);

    openSample();

    expect(
      await screen.findByRole('toolbar', { name: 'Main toolbar' }, { timeout: 15_000 }),
    ).toBeTruthy();
    expect(screen.getByText('Drive Demo')).toBeTruthy();
    const session = useEditor.getState().session;
    expect(session?.store.getDoc('scr_home')?.kind).toBe('screen');
    // The start screen opens as the active document, in an effect after the first render.
    await waitFor(() => expect(useEditor.getState().activeDocId).toBe('scr_home'));
  });

  it('opens a folder picked in the dialog', async () => {
    const platform = new MemoryPlatform({
      files: SAMPLE_PROJECT_FILES,
      pickFolderResult: SAMPLE_PROJECT_ROOT,
    });
    render(<App platform={platform} sampleRoot={null} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open folder…' }));
    expect(
      await screen.findByRole('toolbar', { name: 'Main toolbar' }, { timeout: 15_000 }),
    ).toBeTruthy();
  });

  it('stays on the start page when the folder dialog is cancelled', async () => {
    const platform = new MemoryPlatform({ pickFolderResult: null });
    render(<App platform={platform} sampleRoot={null} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open folder…' }));
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.getByRole('button', { name: 'Open folder…' })).toBeTruthy();
  });

  it('creates a new project from a template and opens it', async () => {
    const platform = new MemoryPlatform();
    render(<App platform={platform} sampleRoot={null} />);
    await createProject('New cluster', 'Cluster');
    expect(await screen.findByText('New cluster')).toBeTruthy();
    const files = (await platform.fs.list('/projects/New cluster', { recursive: true })).map(
      (e) => e.path,
    );
    expect(files).toContain('/projects/New cluster/project.hmc.json');
    expect(files).toContain('/projects/New cluster/screens/home.screen.json');
    expect(await platform.fs.readText('/projects/New cluster/.gitignore')).toBe('.hmicraft/\n');
    // Template files are written by the serializer, so they are already canonical.
    const store = useEditor.getState().session!.store;
    expect(store.dirtyDocs()).toEqual([]);
    expect(store.validate().filter((p) => p.severity === 'error')).toEqual([]);
  });

  it('keeps undo and tool keys away from the document while a modal dialog is open (07 § 7.18)', async () => {
    const platform = new MemoryPlatform({ files: SAMPLE_PROJECT_FILES });
    render(<App platform={platform} sampleRoot={SAMPLE_PROJECT_ROOT} />);
    openSample();
    await screen.findByRole('toolbar', { name: 'Main toolbar' }, { timeout: 15_000 });
    const store = useEditor.getState().session!.store;
    store.apply(setDocField('scr_home', '/name', 'Home 2'));
    expect(store.getDoc('scr_home')?.data['name']).toBe('Home 2');

    const modal = document.createElement('div');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    document.body.append(modal);
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    fireEvent.keyDown(window, { key: 'r' });
    expect(store.getDoc('scr_home')?.data['name']).toBe('Home 2');
    expect(useEditor.getState().tool).toBe('select');

    modal.remove();
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    expect(store.getDoc('scr_home')?.data['name']).toBe('Home');
  });
});
