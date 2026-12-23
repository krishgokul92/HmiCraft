/**
 * Assets panel UI (07 § 7.11): the thumbnail grid, kind filter, search and size readout; the
 * asset inspector's meta fields per kind (02 § 2.12), each committed edit one call; Re-link,
 * Delete and the context menu; *Create 3D scene with this model* and clip previews; importing
 * files dropped on the panel.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ProjectSession } from '../project/session';
import * as M from '../shell/model-commands';
import { useEditor } from '../state/editor-store';
import type { AssetsActions } from './asset-controller';
import { useAssetPanel } from './asset-store';
import { AssetsPanel } from './AssetsPanel';

const meta = (path: string, data: Record<string, unknown>) => ({
  path: `${path}.meta.json`,
  text: JSON.stringify({ format: 'hmicraft.asset', formatVersion: 1, ...data }),
});

function mount(withAssets = true, readOnly = false) {
  const files = [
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
  ];
  if (withAssets)
    files.push(
      meta('assets/images/logo.png', {
        id: 'ast_logo',
        kind: 'image',
        stats: { width: 512, height: 256 },
      }),
      meta('assets/fonts/Inter.ttf', { id: 'ast_inter', kind: 'font', family: 'Inter' }),
      meta('assets/models/car.glb', {
        id: 'ast_car',
        kind: 'model',
        stats: {
          triangles: 1200,
          materials: ['Paint'],
          nodes: ['Body', 'DoorL'],
          clips: ['DoorsOpen'],
          textureMB: 2,
          maxTextureSize: 1024,
        },
      }),
      meta('assets/environments/studio.hdr', {
        id: 'ast_studio',
        kind: 'environment',
        stats: { width: 1024, height: 512 },
      }),
      meta('assets/data/trip.csv', {
        id: 'ast_trip',
        kind: 'data',
        columns: ['t', 'speed'],
        stats: { rows: 3, numeric: ['t', 'speed'], ascending: ['t'] },
      }),
    );
  const { store } = M.modelApi.loadProject(files);
  const session = {
    store: readOnly ? Object.create(store, { readOnly: { value: true } }) : store,
  };
  act(() => useEditor.setState({ session: session as unknown as ProjectSession, revision: 0 }));
  const actions = {
    importAssets: vi.fn(async () => []),
    importFiles: vi.fn(async () => []),
    assetFileUrl: vi.fn((id: string) => `memory:///p/${id}`),
    fileSizes: vi.fn(async () => ({ ast_logo: 2048, ast_car: 1024 * 1024 })),
    updateAssetMeta: vi.fn(),
    relinkAsset: vi.fn(async () => true),
    assetUsers: vi.fn(() => ['Home']),
    deleteAsset: vi.fn(),
    createSceneWithModel: vi.fn(),
    previewClip: vi.fn(() => false),
    showAssetFile: vi.fn(),
    breakCoalescing: vi.fn(),
  } satisfies AssetsActions;
  render(<AssetsPanel actions={actions} />);
  return { actions, store };
}

afterEach(() => {
  cleanup();
  useAssetPanel.getState().reset();
  useEditor.setState({ session: null });
});

const tiles = () =>
  within(screen.getByRole('listbox', { name: 'Asset list' }))
    .queryAllByRole('option')
    .map((o) => o.getAttribute('aria-label'));

describe('07.11 Assets panel: grid, filter, search, sizes', () => {
  it('shows every asset as a tile with a size readout', async () => {
    mount();
    expect(tiles()).toEqual(['trip.csv', 'studio.hdr', 'Inter.ttf', 'logo.png', 'car.glb']);
    const readout = screen.getByLabelText('Size readout');
    // Images and environments: RGBA8 (0.5 + 2 MB); models: their textureMB (2 MB).
    await vi.waitFor(() => expect(readout.textContent).toMatch(/5 assets · 1.00 MB on disk/));
    expect(readout.textContent).toMatch(/· 4.50 MB GPU/);
    const logo = screen.getByRole('option', { name: 'logo.png' });
    expect(within(logo).getByText('512 × 256')).toBeTruthy();
    expect(within(logo).getByText('2.0 KB · 512 KB GPU')).toBeTruthy();
    expect(logo.querySelector('img')?.getAttribute('src')).toBe('memory:///p/ast_logo');
  });

  it('filters by kind and searches', () => {
    mount();
    fireEvent.change(screen.getByLabelText('Filter by kind'), { target: { value: 'model' } });
    expect(tiles()).toEqual(['car.glb']);
    fireEvent.change(screen.getByLabelText('Filter by kind'), { target: { value: 'all' } });
    fireEvent.change(screen.getByLabelText('Search assets'), { target: { value: 'STUD' } });
    expect(tiles()).toEqual(['studio.hdr']);
    fireEvent.change(screen.getByLabelText('Search assets'), { target: { value: 'zzz' } });
    expect(screen.queryByRole('listbox', { name: 'Asset list' })).toBeNull();
    expect(screen.getByText('No asset matches.')).toBeTruthy();
  });

  it('explains how to import when there are no assets; Import… opens the dialog', () => {
    const { actions } = mount(false);
    expect(screen.getByText(/No assets yet/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Import…' }));
    expect(actions.importAssets).toHaveBeenCalledTimes(1);
  });

  it('imports files dropped from the OS on the panel', () => {
    const { actions } = mount();
    const panel = screen.getByLabelText('Assets');
    const file = new File(['x'], 'new.png');
    const dataTransfer = { types: ['Files'], files: [file], dropEffect: 'none' };
    fireEvent.dragOver(panel, { dataTransfer });
    expect(screen.getByText('Drop files to import them')).toBeTruthy();
    fireEvent.drop(panel, { dataTransfer });
    expect(actions.importFiles).toHaveBeenCalledWith([file]);
    expect(screen.queryByText('Drop files to import them')).toBeNull();
  });

  it('a read-only project offers no import, re-link or delete', () => {
    mount(true, true);
    expect((screen.getByRole('button', { name: 'Import…' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    fireEvent.click(screen.getByRole('option', { name: 'logo.png' }));
    const inspector = screen.getByLabelText('Asset inspector');
    expect(
      (within(inspector).getByRole('button', { name: 'Delete…' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});

describe('07.11 asset inspector', () => {
  const open = (name: string) => {
    fireEvent.click(screen.getByRole('option', { name }));
    return screen.getByLabelText('Asset inspector');
  };

  it('edits image maxSize, mipmaps and premultiplied (02 § 2.12)', () => {
    const { actions, store } = mount();
    const insp = open('logo.png');
    expect(within(insp).getByText('Home')).toBeTruthy();
    // Its size, and the decoded size (the same without maxSize).
    expect(within(insp).getAllByText('512 × 256 px')).toHaveLength(2);
    const maxSize = within(insp).getByLabelText('maxSize') as HTMLInputElement;
    fireEvent.focus(maxSize);
    fireEvent.change(maxSize, { target: { value: '256' } });
    fireEvent.blur(maxSize);
    expect(actions.updateAssetMeta).toHaveBeenLastCalledWith(
      'ast_logo',
      { maxSize: 256 },
      'Change maxSize of logo.png',
      'asset:ast_logo:maxSize',
    );
    expect(actions.breakCoalescing).toHaveBeenCalled();
    act(() => {
      store.apply(M.setDocField('ast_logo', '/maxSize', 256, 'Change maxSize'));
      useEditor.setState({ revision: 1 });
    });
    expect(maxSize.value).toBe('256');
    fireEvent.focus(maxSize);
    fireEvent.change(maxSize, { target: { value: '' } });
    fireEvent.blur(maxSize);
    expect(actions.updateAssetMeta).toHaveBeenLastCalledWith(
      'ast_logo',
      { maxSize: undefined },
      expect.any(String),
      expect.any(String),
    );
    fireEvent.click(within(insp).getByLabelText('mipmaps'));
    expect(actions.updateAssetMeta).toHaveBeenLastCalledWith(
      'ast_logo',
      { mipmaps: true },
      'Change mipmaps of logo.png',
      expect.any(String),
    );
    fireEvent.click(within(insp).getByLabelText('premultiplied'));
    expect(actions.updateAssetMeta.mock.calls.at(-1)![1]).toEqual({ premultiplied: false });
  });

  it('edits a font family, weight range and style', () => {
    const { actions } = mount();
    const insp = open('Inter.ttf');
    const family = within(insp).getByLabelText('family') as HTMLInputElement;
    fireEvent.focus(family);
    fireEvent.change(family, { target: { value: 'Inter Display' } });
    fireEvent.blur(family);
    expect(actions.updateAssetMeta.mock.calls.at(-1)![1]).toEqual({ family: 'Inter Display' });
    fireEvent.click(within(insp).getByLabelText('variable'));
    expect(actions.updateAssetMeta.mock.calls.at(-1)![1]).toEqual({ weight: [100, 900] });
    fireEvent.change(within(insp).getByLabelText('style'), { target: { value: 'italic' } });
    expect(actions.updateAssetMeta.mock.calls.at(-1)![1]).toEqual({ style: 'italic' });
  });

  it('shows model stats, previews clips and creates a scene with the model', () => {
    const { actions } = mount();
    const insp = open('car.glb');
    expect(within(insp).getByText('1,200')).toBeTruthy();
    expect(within(insp).getByText('1024 px')).toBeTruthy();
    expect(within(insp).getByText('DoorL')).toBeTruthy();
    fireEvent.click(within(insp).getByRole('button', { name: 'Preview DoorsOpen' }));
    expect(actions.previewClip).toHaveBeenCalledWith('ast_car', 'DoorsOpen');
    expect(within(insp).getByRole('status').textContent).toMatch(/No 3D scene uses this model/);
    actions.previewClip.mockReturnValue(true);
    fireEvent.click(within(insp).getByRole('button', { name: 'Preview DoorsOpen' }));
    fireEvent.click(within(insp).getByRole('button', { name: 'Stop DoorsOpen' }));
    expect(actions.previewClip).toHaveBeenLastCalledWith('ast_car', null);
    fireEvent.click(within(insp).getByRole('button', { name: 'Create 3D scene with this model' }));
    expect(actions.createSceneWithModel).toHaveBeenCalledWith('ast_car');
    const scale = within(insp).getByLabelText('scale') as HTMLInputElement;
    fireEvent.focus(scale);
    fireEvent.change(scale, { target: { value: '0.5' } });
    fireEvent.blur(scale);
    expect(actions.updateAssetMeta.mock.calls.at(-1)![1]).toEqual({ scale: 0.5 });
  });

  it('sets an environment mapping and lists CSV columns', () => {
    const { actions } = mount();
    let insp = open('studio.hdr');
    fireEvent.change(within(insp).getByLabelText('mapping'), { target: { value: 'cube' } });
    expect(actions.updateAssetMeta.mock.calls.at(-1)![1]).toEqual({ mapping: 'cube' });
    fireEvent.change(within(insp).getByLabelText('mapping'), { target: { value: 'auto' } });
    expect(actions.updateAssetMeta.mock.calls.at(-1)![1]).toEqual({ mapping: undefined });
    insp = open('trip.csv');
    const table = within(insp).getByRole('table');
    expect(
      within(table)
        .getAllByRole('row')
        .map((r) => r.textContent),
    ).toEqual(['columnnumbersascending', 't✓✓', 'speed✓']);
  });

  it('re-links, reveals and deletes from the inspector, the context menu and the keyboard', () => {
    const { actions } = mount();
    const insp = open('logo.png');
    fireEvent.click(within(insp).getByRole('button', { name: 'Re-link…' }));
    expect(actions.relinkAsset).toHaveBeenCalledWith('ast_logo');
    fireEvent.click(within(insp).getByRole('button', { name: 'Reveal' }));
    expect(actions.showAssetFile).toHaveBeenCalledWith('ast_logo');
    fireEvent.click(within(insp).getByRole('button', { name: 'Delete…' }));
    expect(actions.deleteAsset).toHaveBeenCalledWith('ast_logo');
    fireEvent.contextMenu(screen.getByRole('option', { name: 'car.glb' }));
    const menu = screen.getByRole('menu', { name: 'Asset' });
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((m) => m.textContent),
    ).toEqual(['Re-link…', 'Create 3D scene with this model', 'Reveal in file manager', 'Delete…']);
    fireEvent.click(
      within(menu).getByRole('menuitem', { name: 'Create 3D scene with this model' }),
    );
    expect(actions.createSceneWithModel).toHaveBeenCalledWith('ast_car');
    fireEvent.keyDown(screen.getByRole('option', { name: 'trip.csv' }), { key: 'Delete' });
    expect(actions.deleteAsset).toHaveBeenLastCalledWith('ast_trip');
  });

  it('drags an asset with its id, for canvases and scene tabs', () => {
    mount();
    const setData = vi.fn();
    fireEvent.dragStart(screen.getByRole('option', { name: 'logo.png' }), {
      dataTransfer: { setData, effectAllowed: 'none' },
    });
    expect(setData).toHaveBeenCalledWith('application/x-hmicraft-asset', 'ast_logo');
  });
});
