/**
 * "Open sample" (07 § 7.2, 07 § 7.21) as the desktop app does it: the platform names an empty
 * sample folder (the app-data folder there), and the app copies the real bundled golden demo into
 * it (documents, binary assets, the Inter font) before opening it. Also: About HmiCraft and the
 * shipped licenses (09 § 9.8).
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from './App';
import { DRIVE_DEMO_BINARY_PATHS, DRIVE_DEMO_FILES, DRIVE_DEMO_ROOT } from './platform/drive-demo';
import { MemoryPlatform } from './platform/memory';
import type { AboutInfo } from './platform/types';
import { sampleFiles } from './project/sample';
import { CREDITS, useAbout } from './shell/AboutDialog';
import { parseNotices } from './shell/notices';
import { useEditor } from './state/editor-store';
import { menu, openSample } from './test-app';

/** The repository root: the folder with `pnpm-workspace.yaml` above the working directory. */
function repoRoot(): string {
  for (let dir = process.cwd(); ; dir = dirname(dir)) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir;
    if (dirname(dir) === dir) throw new Error('Run the tests inside the repository');
  }
}

const REPO = repoRoot();
const EDITOR = join(REPO, 'apps', 'editor');
const SAMPLE = '/appdata/dev.hmicraft.editor/samples/DriveDemo';

/** The file behind a URL the editor's bundled assets have in tests (`/@fs/…` or root-relative). */
function fileFor(url: string): string | null {
  const path = decodeURIComponent(url.split(/[?#]/)[0] ?? '');
  const candidates = path.startsWith('/@fs/')
    ? [path.slice('/@fs'.length), path.slice('/@fs/'.length)]
    : [join(EDITOR, path), join(REPO, path)];
  return candidates.find((p) => p !== '' && existsSync(p)) ?? null;
}

beforeEach(() => {
  // jsdom has no server for the bundled asset URLs: answer them from the repository.
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const file = fileFor(url);
    return file === null
      ? new Response(null, { status: 404 })
      : new Response(new Uint8Array(readFileSync(file)));
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useAbout.getState().setOpen(false);
  useEditor.getState().session?.dispose();
  useEditor.getState().setSession(null);
});

const repoFile = (rel: string): Uint8Array =>
  new Uint8Array(readFileSync(join(REPO, 'samples', 'drive-demo', rel)));

describe('07.2 Open sample copies the bundled golden demo', { timeout: 60_000 }, () => {
  it('writes the whole demo into an empty sample folder and opens it', async () => {
    const platform = new MemoryPlatform({ sampleFolderResult: SAMPLE });
    render(<App platform={platform} sampleRoot={null} />);

    openSample();
    expect(
      await screen.findByRole('toolbar', { name: 'Main toolbar' }, { timeout: 30_000 }),
    ).toBeTruthy();
    expect(screen.getByText('Drive Demo')).toBeTruthy();

    // Every bundled file is there: documents byte for byte, assets and the font from the repo.
    const files = new Set(
      (await platform.fs.list(SAMPLE, { recursive: true }))
        .filter((e) => !e.isDir)
        .map((e) => e.path),
    );
    for (const rel of sampleFiles()) expect(files, rel).toContain(`${SAMPLE}/${rel}`);
    expect(DRIVE_DEMO_BINARY_PATHS).toEqual(
      expect.arrayContaining(['assets/models/car.glb', 'assets/environments/studio.hdr']),
    );
    for (const [path, text] of Object.entries(DRIVE_DEMO_FILES)) {
      const rel = path.slice(DRIVE_DEMO_ROOT.length + 1);
      expect(await platform.fs.readText(`${SAMPLE}/${rel}`), rel).toBe(text);
    }
    for (const rel of [...DRIVE_DEMO_BINARY_PATHS, 'assets/fonts/InterVariable.woff2']) {
      expect(await platform.fs.readBinary(`${SAMPLE}/${rel}`), rel).toEqual(repoFile(rel));
    }

    // The demo opens clean (10 § 10.2: zero errors) on its start screen.
    const session = useEditor.getState().session!;
    expect(session.root).toBe(SAMPLE);
    expect(session.store.validate().filter((p) => p.severity === 'error')).toEqual([]);
    const project = JSON.parse(DRIVE_DEMO_FILES[`${DRIVE_DEMO_ROOT}/project.hmc.json`]!) as {
      startScreen: string;
    };
    await waitFor(() => expect(useEditor.getState().activeDocId).toBe(project.startScreen));
    expect(session.store.dirtyDocs()).toEqual([]);
  });

  it('opens an earlier copy as it is, with the changes saved to it', async () => {
    let clock = 1_000;
    const platform = new MemoryPlatform({ sampleFolderResult: SAMPLE, now: () => clock++ });
    const view = render(<App platform={platform} sampleRoot={null} />);
    openSample();
    await screen.findByRole('toolbar', { name: 'Main toolbar' }, { timeout: 30_000 });
    await menu('File', 'Close project');
    await screen.findByRole('button', { name: 'Samples' });
    view.unmount();

    const home = `${SAMPLE}/screens/home.screen.json`;
    const edited = (await platform.fs.readText(home)).replace('"name": "Home"', '"name": "Mine"');
    expect(edited).not.toBe(await platform.fs.readText(home));
    await platform.fs.writeTextAtomic(home, edited);
    await platform.fs.trash(`${SAMPLE}/assets/data/drive-cycle.csv`);
    // The editor's own folder does not count: the panel layout is saved there after a second.
    const files = async () =>
      (await platform.fs.list(SAMPLE, { recursive: true })).filter(
        (e) => !e.path.includes('/.hmicraft'),
      );
    const before = await files();

    render(<App platform={platform} sampleRoot={null} />);
    openSample();
    await screen.findByRole('toolbar', { name: 'Main toolbar' }, { timeout: 30_000 });
    expect(await platform.fs.readText(home)).toBe(edited);
    // Nothing was written: a file the user deleted stays deleted.
    expect(await files()).toEqual(before);
  });

  it('completes an interrupted copy (project.hmc.json is written last)', async () => {
    const platform = new MemoryPlatform({
      sampleFolderResult: SAMPLE,
      files: {
        [`${SAMPLE}/screens/home.screen.json`]:
          DRIVE_DEMO_FILES[`${DRIVE_DEMO_ROOT}/screens/home.screen.json`]!,
      },
    });
    render(<App platform={platform} sampleRoot={null} />);
    openSample();
    await screen.findByRole('toolbar', { name: 'Main toolbar' }, { timeout: 30_000 });
    const files = (await platform.fs.list(SAMPLE, { recursive: true })).map((e) => e.path);
    for (const rel of sampleFiles()) expect(files, rel).toContain(`${SAMPLE}/${rel}`);
  });

  it('says so when the build has no sample', async () => {
    render(<App platform={new MemoryPlatform()} sampleRoot={null} />);
    openSample();
    expect((await screen.findByRole('alert')).textContent).toBe(
      'This build has no sample project.',
    );
  });
});

describe('09.8 About HmiCraft shows the shipped licenses', () => {
  const NOTICES = readFileSync(join(REPO, 'THIRD_PARTY_NOTICES.md'), 'utf8');

  it('lists and searches the packages, and shows the texts bundled with the page', async () => {
    const platform = new MemoryPlatform();
    render(<App platform={platform} sampleRoot={null} />);
    fireEvent.click(screen.getByRole('button', { name: 'About' }));
    const dialog = await screen.findByRole('dialog', { name: 'About HmiCraft' });
    expect(dialog.textContent).toMatch(/Version \d+\.\d+\.\d+/);
    expect(dialog.textContent).toContain('Artz');

    // Where the source is, opened in the browser.
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'github.com/krishgokul92/HmiCraft' }),
    );
    expect(platform.opened).toEqual(['https://github.com/krishgokul92/HmiCraft']);

    // HmiCraft's own license, from the fact sheet.
    fireEvent.click(await screen.findByRole('button', { name: 'Read the license' }));
    expect((await screen.findByLabelText('HmiCraft license')).textContent).toContain(
      'Business Source License 1.1',
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'List' }));

    fireEvent.click(screen.getByRole('tab', { name: 'Licenses' }));
    const search = await screen.findByRole('searchbox', { name: 'Search licenses' });
    expect(screen.getAllByRole('listitem').length).toBeGreaterThan(400);
    fireEvent.change(search, { target: { value: 'three' } });
    fireEvent.click(screen.getByRole('button', { name: 'three' }));
    expect(platform.opened.at(-1)).toBe('https://threejs.org/');

    fireEvent.click(screen.getByRole('button', { name: 'Full text' }));
    expect(screen.getByLabelText('Full text').textContent).toBe(NOTICES);
    fireEvent.click(screen.getByRole('button', { name: 'Inter font license' }));
    expect(screen.getByLabelText('Inter font license').textContent).toContain(
      'SIL OPEN FONT LICENSE',
    );
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows what the desktop app installed', async () => {
    const platform = new MemoryPlatform();
    const about: AboutInfo = {
      version: '9.8.7',
      licenses: [
        { file: 'THIRD_PARTY_NOTICES.md', text: 'installed notices' },
        { file: 'Inter-OFL.txt', text: 'installed OFL' },
      ],
    };
    Object.assign(platform, { about: () => Promise.resolve(about) });
    render(<App platform={platform} sampleRoot={null} />);
    act(() => useAbout.getState().show('licenses'));
    fireEvent.click(await screen.findByRole('button', { name: 'Full text' }));
    expect(screen.getByLabelText('Full text').textContent).toBe('installed notices');
    expect(screen.getByRole('dialog').textContent).toContain('Version 9.8.7');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('credits only what the license list names', () => {
    const names = new Set(parseNotices(NOTICES).flatMap((g) => g.items.map((i) => i.name)));
    const bundled = parseNotices(NOTICES)
      .find((g) => g.title === 'Bundled content')!
      .items.map((i) => i.name)
      .join('\n');
    for (const c of CREDITS)
      for (const p of c.parts) {
        for (const name of p.packages ?? []) expect(names).toContain(name);
        if (p.notice !== undefined) expect(bundled).toContain(p.notice);
      }
  });
});
