import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '../App';
import { useChat } from '../agent/chat/chat-store';
import { MemoryPlatform, type MemoryPlatformOptions } from '../platform/memory';
import type { WindowFrame } from '../platform/types';
import { projectInfo, whenOpened } from '../project/project-info';
import { useAppTheme } from '../state/app-theme';
import { useEditor } from '../state/editor-store';
import { useLearn } from '../learn/learn-store';
import { useRecents } from '../state/recents-store';
import { createProject, menu } from '../test-app';
import { templateFor } from './DeviceDrawing';
import { guessTemplate } from './HomePage';

const project = (name: string, width = 1920, height = 720) =>
  JSON.stringify({
    format: 'hmicraft.project',
    formatVersion: 1,
    id: 'prj_aaaaaaaaaa',
    name,
    deviceProfiles: [
      { id: 'dev_other', name: 'Board', width: 100, height: 100 },
      { id: 'dev_main', name: 'Cluster', width, height },
    ],
    activeDeviceProfile: 'dev_main',
  });

const FILES = {
  '/work/one/project.hmc.json': project('Aurora'),
  '/work/one/.hmicraft/thumbnail.png': new Uint8Array([1]),
  '/work/two/project.hmc.json': project('Boreal', 412, 915),
};

async function home(options: MemoryPlatformOptions = {}) {
  let t = 1_000;
  const platform = new MemoryPlatform({ files: FILES, now: () => (t += 1_000), ...options });
  for (const path of ['/work/gone', '/work/one', '/work/two']) await platform.recents.opened(path);
  render(<App platform={platform} sampleRoot={null} />);
  await screen.findByText('Aurora');
  return platform;
}

const names = () => [...document.querySelectorAll('.recent strong')].map((e) => e.textContent);

beforeEach(() => {
  localStorage.clear();
  useRecents.setState({ projects: null });
});

afterEach(() => {
  cleanup();
  useEditor.getState().session?.dispose();
  useEditor.getState().setSession(null);
});

describe('07.2 start page', () => {
  it('lists the projects opened last, with name, display and picture', async () => {
    await home();
    expect(names()).toEqual(['Boreal', 'Aurora', 'gone']);
    const aurora = screen.getByTitle('/work/one');
    expect(aurora.textContent).toContain('one · Cluster · 1920 × 720');
    expect(aurora.querySelector('img')).not.toBeNull();
    // No picture yet: a drawing of its display.
    expect(screen.getByTitle('/work/two').querySelector('svg.device-drawing')).not.toBeNull();
    const gone = screen.getByTitle<HTMLButtonElement>('/work/gone');
    expect(gone.disabled).toBe(true);
    expect(gone.textContent).toContain('The folder is gone');
  });

  it('searches, pins and removes projects', async () => {
    const platform = await home();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search projects' }), {
      target: { value: 'auro 1920' },
    });
    expect(names()).toEqual([]);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'auro' } });
    expect(names()).toEqual(['Aurora']);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } });

    fireEvent.click(screen.getByRole('button', { name: 'More about Aurora' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pin to the top' }));
    await waitFor(() => expect(names()).toEqual(['Aurora', 'Boreal', 'gone']));

    fireEvent.click(screen.getByRole('button', { name: 'More about gone' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove from this list' }));
    await waitFor(() => expect(names()).toEqual(['Aurora', 'Boreal']));
    expect((await platform.recents.list()).map((r) => r.path)).toEqual(['/work/one', '/work/two']);
  });

  it('says what is wrong when the new folder is in use, and keeps the dialog', async () => {
    const platform = await home({
      files: { ...FILES, '/projects/Taken/notes.txt': 'mine' },
    });
    await createProject('Taken', 'Phone');
    const dialog = await screen.findByRole('dialog', { name: 'New project' });
    expect(within(dialog).getByRole('alert').textContent).toContain('already exists');
    expect(await platform.fs.readText('/projects/Taken/notes.txt')).toBe('mine');
    expect(screen.queryByRole('menubar')).toBeNull();
  });

  it('starts a project from a designed starter, with its screens and data', async () => {
    const platform = await home();
    fireEvent.click(screen.getByRole('button', { name: 'Templates' }));
    // Only designed starters, filtered by group; the empty ones are under New project.
    const gallery = screen.getByRole('list');
    expect(within(gallery).getAllByRole('button')).toHaveLength(12);
    expect(within(gallery).queryByRole('button', { name: /^Blank/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Two and three wheels/ }));
    expect(
      within(gallery)
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-label')!.split(',')[0]),
    ).toEqual(['Motorcycle dash', 'E-bike display', 'Three-wheeler']);
    fireEvent.click(screen.getByRole('button', { name: /^All/ }));
    const card = within(gallery).getByRole('button', { name: /^EV cluster, 1920 × 720/ });
    expect(card.querySelector('img')).not.toBeNull();
    fireEvent.click(card);
    const dialog = await screen.findByRole('dialog', { name: 'New project' });
    expect(within(dialog).getByText('EV cluster')).toBeTruthy();
    expect(within(dialog).queryByRole('radiogroup')).toBeNull();
    expect(
      (within(dialog).getByRole('textbox', { name: 'Project name' }) as HTMLInputElement).value,
    ).toBe('EV cluster');
    await act(async () =>
      fireEvent.click(within(dialog).getByRole('button', { name: 'Create project' })),
    );
    await screen.findByRole('menubar', {}, { timeout: 15_000 });
    expect(
      await platform.fs.readText('/projects/EV cluster/screens/cluster.screen.json'),
    ).toContain('n_speed');
    expect(await platform.fs.readText('/projects/EV cluster/data/car.data.json')).toContain(
      '"speed"',
    );
  }, 30_000);

  it('starts a lesson in a project of its own, with the Learn panel on it', async () => {
    await home();
    fireEvent.click(screen.getByRole('button', { name: 'Learn' }));
    const card = screen.getByRole('heading', { name: /States and triggers/ }).closest('article')!;
    fireEvent.click(within(card as HTMLElement).getByRole('button', { name: 'Start the lesson' }));
    const dialog = await screen.findByRole('dialog', { name: 'New project' });
    expect(
      within(dialog).getByText('The lesson opens beside the first screen of the new project.'),
    ).toBeTruthy();
    await act(async () =>
      fireEvent.click(within(dialog).getByRole('button', { name: 'Create project' })),
    );
    await screen.findByRole('menubar', {}, { timeout: 15_000 });
    expect(useLearn.getState().lesson).toBe('states');
    expect(await screen.findByRole('heading', { name: 'States and triggers' })).toBeTruthy();
  }, 30_000);

  it('takes the words for Claude into the new project', async () => {
    await home();
    fireEvent.change(screen.getByRole('textbox', { name: 'What to design' }), {
      target: { value: 'A media screen with a large cover' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Design it' }));
    const dialog = await screen.findByRole('dialog', { name: 'Design with Claude' });
    expect(
      within(dialog)
        .getByRole('radio', { name: /^Center display/ })
        .getAttribute('aria-checked'),
    ).toBe('true');
    await act(async () =>
      fireEvent.click(within(dialog).getByRole('button', { name: 'Create project' })),
    );
    await screen.findByRole('menubar', {}, { timeout: 15_000 });
    // No key here: the words wait in the panel, nothing is sent.
    await waitFor(() => expect(useChat.getState().draft).toBe('A media screen with a large cover'));
    expect(useChat.getState().busy).toBe(false);
    useChat.getState().setDraft('');
  }, 30_000);
});

describe('07.1 menus and window', { timeout: 30_000 }, () => {
  it('switches to another project from File › Open recent, and shows it first afterwards', async () => {
    const platform = await home();
    await createProject('Fresh', 'Cluster');
    await screen.findByRole('menubar', {}, { timeout: 15_000 });
    await waitFor(() => expect(useRecents.getState().projects?.[0]?.info.name).toBe('Fresh'));
    const file = screen.getByRole('menuitem', { name: 'File' });
    fireEvent.click(file);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open recent' }));
    const sub = screen.getByRole('menu', { name: 'Open recent' });
    // Not the open project, not a missing one.
    expect(
      within(sub)
        .getAllByRole('menuitem')
        .map((i) => i.textContent),
    ).toEqual(['Boreal', 'Aurora', 'Show all projects']);
    await act(async () => fireEvent.click(within(sub).getByRole('menuitem', { name: 'Aurora' })));
    await waitFor(() => expect(document.title).toBe('Aurora - HmiCraft'), { timeout: 15_000 });
    expect((await platform.recents.list())[0]?.path).toBe('/work/one');
    await menu('File', 'Close project');
    await waitFor(() => expect(names()[0]).toBe('Aurora'));
    expect(document.title).toBe('HmiCraft');
  });

  it('works from the keyboard', async () => {
    await home();
    await createProject('Keys', 'Cluster');
    await screen.findByRole('menubar', {}, { timeout: 15_000 });
    const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
    fireEvent.keyDown(window, { key: 'F10' });
    expect(document.activeElement?.textContent).toBe('File');
    press('ArrowRight');
    press('ArrowDown');
    expect(screen.getByRole('menu', { name: 'Edit' })).toBeTruthy();
    press('ArrowRight');
    press('a'); // Appearance
    press('ArrowRight');
    const appearance = screen.getByRole('menu', { name: 'Appearance' });
    expect(within(appearance).getAllByRole('menuitemcheckbox')[0]!.ariaChecked).toBe('true');
    press('ArrowDown');
    await act(async () => fireEvent.click(document.activeElement!));
    expect(useAppTheme.getState().theme).toBe('day');
    expect(screen.queryByRole('menu')).toBeNull();
    act(() => useAppTheme.getState().setAppearance('night'));
  });

  it('asks about unsaved changes whatever closes the window', async () => {
    let ask: (() => Promise<boolean>) | null = null;
    const frame: WindowFrame = {
      buttons: true,
      minimize: vi.fn(),
      toggleMaximize: vi.fn(),
      close: vi.fn(),
      onMaximized: (fn) => {
        fn(false);
        return () => {};
      },
      onCloseRequest: (fn) => {
        ask = fn;
        return () => {};
      },
      setTitle: vi.fn(),
    };
    const platform = Object.assign(new MemoryPlatform(), { frame });
    render(<App platform={platform} sampleRoot={null} />);
    await expect(ask!()).resolves.toBe(true);
    await createProject('Edited', 'Cluster');
    await screen.findByRole('menubar', {}, { timeout: 15_000 });
    expect(frame.setTitle).toHaveBeenLastCalledWith('Edited - HmiCraft');
    fireEvent.click(screen.getByRole('button', { name: 'Close window' }));
    expect(frame.close).toHaveBeenCalledTimes(1);

    const session = useEditor.getState().session!;
    vi.spyOn(session, 'isDirty').mockReturnValue(true);
    for (const [answer, closes] of [
      ['Cancel', false],
      ['Don’t save', true],
    ] as const) {
      const closing = ask!();
      const dialog = await screen.findByRole('dialog', { name: 'Save changes to Edited?' });
      fireEvent.click(within(dialog).getByRole('button', { name: answer }));
      await expect(closing).resolves.toBe(closes);
    }
  });
});

describe('07.2 what a card says', () => {
  it('falls back to the folder name for a file it cannot read', () => {
    expect(projectInfo({ path: '/a/My HMI', project: '{ broken' })).toEqual({
      name: 'My HMI',
      device: null,
    });
    expect(projectInfo({ path: '/a/b', project: project('X') }).device).toEqual({
      name: 'Cluster',
      width: 1920,
      height: 720,
    });
  });

  it('tells when a project was opened in plain words', () => {
    const now = new Date(2026, 11, 14, 12).getTime();
    const ago = (ms: number) => whenOpened(now - ms, now);
    const hour = 3_600_000;
    expect(ago(30_000)).toBe('Just now');
    expect(ago(20 * 60_000)).toBe('20 minutes ago');
    expect(ago(hour)).toBe('1 hour ago');
    expect(ago(5 * hour)).toBe('5 hours ago');
    expect(ago(13 * hour)).toBe('Yesterday');
    expect(ago(3 * 24 * hour)).toBe('3 days ago');
    expect(ago(40 * 24 * hour)).toContain('2026');
    expect(whenOpened(0, now)).toBe('');
  });

  it('draws and guesses the fitting display', () => {
    expect(templateFor(1920, 720)).toBe('cluster');
    expect(templateFor(1920, 1200)).toBe('center');
    expect(templateFor(412, 915)).toBe('phone');
    expect(templateFor(1024, 600)).toBe('industrial');
    expect(guessTemplate('A round gauge for a scooter')).toBe('cluster');
    expect(guessTemplate('Operator panel for a press')).toBe('industrial');
    expect(guessTemplate('infotainment with a map')).toBe('center');
  });
});
