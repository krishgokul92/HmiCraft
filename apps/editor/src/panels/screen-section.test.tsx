/**
 * Screens and navigator nodes in the Inspector (07 § 7.6): a screen's `designSize` (04 § 4.3.2), its
 * params (03 § 3.6: `navigate.params` fills them, so declaring one clears `ref.unknownParam`), a
 * navigator node's `initialScreen` (02 § 2.6.12), and new screens in a subfolder (07 § 7.12).
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { JsonValue, ProjectStore } from '@hmicraft/model';
import type { ProjectSession } from '../project/session';
import * as M from '../shell/model-commands';
import { createProjectResources, docFolder, splitFolderName } from '../shell/project-resources';
import { useEditor } from '../state/editor-store';
import { Inspector, type InspectorActions } from './Inspector';

function project(): ProjectStore {
  const screenDoc = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
    path: `screens/${name.toLowerCase().replace(/ /g, '-')}.screen.json`,
    text: JSON.stringify({
      format: 'hmicraft.screen',
      formatVersion: 1,
      id,
      name,
      root: { id: 'n_root', type: 'group', name: 'root' },
      ...extra,
    }),
  });
  const files = [
    {
      path: 'project.hmc.json',
      text: JSON.stringify({
        format: 'hmicraft.project',
        formatVersion: 1,
        id: 'prj_t',
        name: 'T',
        startScreen: 'scr_shell',
        locales: ['en-US'],
        defaultLocale: 'en-US',
        themes: ['day'],
        defaultTheme: 'day',
        deviceProfiles: [
          {
            id: 'dev_center',
            name: 'Center display',
            width: 1920,
            height: 1080,
            class: 'embedded',
          },
        ],
      }),
    },
    screenDoc('scr_shell', 'Shell', {
      root: {
        id: 'n_root',
        type: 'group',
        name: 'root',
        children: [
          {
            id: 'n_host',
            type: 'navigator',
            name: 'host',
            props: { x: 224, y: 0, initialScreen: 'scr_library' },
          },
        ],
      },
    }),
    screenDoc('scr_library', 'Library', {
      triggers: [
        { on: 'created', do: [{ action: 'navigate', to: 'scr_np', params: { index: 3 } }] },
      ],
    }),
    screenDoc('scr_np', 'Now Playing'),
  ];
  return M.modelApi.loadProject(files).store;
}

function mount(docId: string, selection: string[]) {
  const store = project();
  store.subscribe(() => useEditor.getState().bump());
  act(() =>
    useEditor.setState({
      session: { store } as unknown as ProjectSession,
      activeDocId: docId,
      pinned: {},
      docViews: { [docId]: { view: null, selection, scope: null } },
    }),
  );
  const actions = {
    resources: createProjectResources(() => store),
    setProps: (
      id: string,
      edits: readonly { nodeId: string; prop: string; value: unknown }[],
      label: string,
    ) => store.apply(M.setProps(id, edits, label)),
    breakCoalescing: () => store.breakCoalescing(),
    renameNode: vi.fn(),
    setBehavior: vi.fn(),
    imageAssets: () => [],
    components: () => [],
    componentParams: () => ({}),
    addParam: (id: string, name: string, type: string) =>
      store.apply(M.addParam(id, name, { type, default: type === 'integer' ? 0 : '' })),
    updateParamDefault: (id: string, name: string, value: unknown) =>
      store.apply(M.updateParam(id, name, { default: value as JsonValue })),
    removeParam: (id: string, name: string) => store.apply(M.removeParam(id, name)),
    renameParam: (id: string, from: string, to: string) => store.apply(M.renameParam(id, from, to)),
    valueKindSources: () => ({
      tokensFor: () => [],
      stringKeys: () => [],
      addStringKey: vi.fn(),
      checkBinding: () => [],
    }),
  };
  render(<Inspector actions={actions as unknown as InspectorActions} />);
  return store;
}

const data = (store: ProjectStore, id: string) => store.getDoc(id)!.data as Record<string, unknown>;

afterEach(() => {
  cleanup();
  useEditor.setState({ session: null, activeDocId: null, docViews: {}, revision: 0 });
});

describe('04.3.2 screen design size in the Inspector', () => {
  it('shows the device size when unset and writes designSize in one undo step', () => {
    const store = mount('scr_np', []);
    const section = screen.getByRole('region', { name: 'Screen' });
    const width = within(section).getByRole('textbox', {
      name: 'design width',
    }) as HTMLInputElement;
    expect(width.value).toBe('1920');
    expect(within(section).getByText(/Not set: the active device size, 1920 × 1080/)).toBeTruthy();
    const before = store.history().applied;
    fireEvent.focus(width);
    fireEvent.change(width, { target: { value: '1920 - 224' } });
    fireEvent.blur(width);
    expect(data(store, 'scr_np')['designSize']).toEqual([1696, 1080]);
    expect(store.history().applied).toBe(before + 1);
    expect(store.undoLabel()).toBe('Change design size');
    const height = within(section).getByRole('textbox', { name: 'design height' });
    fireEvent.focus(height);
    fireEvent.change(height, { target: { value: '720' } });
    fireEvent.blur(height);
    expect(data(store, 'scr_np')['designSize']).toEqual([1696, 720]);
    expect(store.history().applied).toBe(before + 2);
    fireEvent.click(
      within(section).getByRole('button', { name: 'Use the device size (1920 × 1080)' }),
    );
    expect(data(store, 'scr_np')['designSize']).toEqual([1920, 1080]);
    expect(within(section).queryByRole('button', { name: /Use the device size/ })).toBeNull();
  });

  it('shows for the selected screen root too, not for other nodes', () => {
    mount('scr_shell', ['n_root']);
    expect(screen.getByRole('region', { name: 'Screen' })).toBeTruthy();
    cleanup();
    mount('scr_shell', ['n_host']);
    expect(screen.queryByRole('region', { name: 'Screen' })).toBeNull();
  });
});

describe('03.6 screen params in the Inspector', () => {
  it('declares a param so navigate.params validates; screens have no events', () => {
    const store = mount('scr_np', []);
    const unknown = () =>
      store
        .validate()
        .filter((p) => p.code === 'ref.unknownParam')
        .map((p) => p.message);
    expect(unknown()).toEqual(['Unknown param "index"']);
    expect(screen.getByRole('heading', { name: 'Screen params' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Events' })).toBeNull();
    expect(screen.queryByRole('textbox', { name: 'New event name' })).toBeNull();
    fireEvent.change(screen.getByRole('textbox', { name: 'New param name' }), {
      target: { value: 'index' },
    });
    fireEvent.change(screen.getByRole('combobox', { name: 'New param type' }), {
      target: { value: 'integer' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add param' }));
    expect(data(store, 'scr_np')['params']).toEqual({ index: { type: 'integer', default: 0 } });
    expect(unknown()).toEqual([]);
  });
});

describe('02.6.12 navigator node initial screen in the Inspector', () => {
  it('changes initialScreen from a list of the other screens, in one undo step', () => {
    const store = mount('scr_shell', ['n_host']);
    const section = screen.getByRole('region', { name: 'Navigator' });
    const select = within(section).getByRole('combobox', {
      name: 'initialScreen',
    }) as HTMLSelectElement;
    expect(select.value).toBe('scr_library');
    const options = within(select)
      .getAllByRole('option')
      .map((o) => o.textContent);
    // The screen the host is in is not offered.
    expect(options).toEqual(['Library', 'Now Playing']);
    const before = store.history().applied;
    fireEvent.change(select, { target: { value: 'scr_np' } });
    const shell = data(store, 'scr_shell') as { root: { children: { props: object }[] } };
    expect(shell.root.children[0]!.props).toEqual({ x: 224, y: 0, initialScreen: 'scr_np' });
    expect(store.history().applied).toBe(before + 1);
    expect(within(section).getByRole('button', { name: 'Open Now Playing' })).toBeTruthy();
  });
});

describe('07.12 new screens in a subfolder', () => {
  it('splits folder/Name and creates the file under the kind folder', () => {
    expect(splitFolderName('media/Now Playing')).toEqual({ folder: 'media', name: 'Now Playing' });
    expect(splitFolderName('Media Pages\\Now Playing ')).toEqual({
      folder: 'media-pages',
      name: 'Now Playing',
    });
    expect(splitFolderName('../x/./Home')).toEqual({ folder: 'x', name: 'Home' });
    expect(splitFolderName('Home')).toEqual({ folder: '', name: 'Home' });
    const store = project();
    const device = {
      id: 'dev_center',
      name: 'C',
      width: 1920,
      height: 1080,
      class: 'embedded' as const,
    };
    const id = M.newHostDocument(store, 'screen', 'Now Playing', device, 'media')!;
    expect(store.getDoc(id)!.path).toBe('screens/media/now-playing.screen.json');
    expect(docFolder(store.getDoc(id)!.path, 'screens')).toBe('media');
    const again = M.newHostDocument(store, 'screen', 'Now Playing', device, 'media')!;
    expect(store.getDoc(again)!.path).toBe('screens/media/now-playing-2.screen.json');
    const cmp = M.newHostDocument(store, 'component', 'Track Row', device, 'media')!;
    expect(store.getDoc(cmp)!.path).toBe('components/media/track-row.component.json');
    expect(docFolder('screens/home.screen.json', 'screens')).toBe('');
  });
});
