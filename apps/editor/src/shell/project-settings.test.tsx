/**
 * Project settings (04 § 4.3.1): themes (02 § 2.10), locales (02 § 2.11), the default page
 * transition (03 § 3.6) and device profiles (02 § 2.15), edited in the dialog against a real
 * project store. Every committed edit is one undo step; rejected edits show why and change
 * nothing.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ProjectStore } from '@hmicraft/model';
import { StringTable, type StringActions } from '../panels/StringTable';
import { TokenEditor, type TokenActions } from '../panels/TokenEditor';
import type { ProjectSession } from '../project/session';
import { useEditor } from '../state/editor-store';
import { useProjectSettings } from '../state/settings-request';
import { buildCommands } from './command-list';
import type { EditorController } from './editor-controller';
import * as M from './model-commands';
import { ProjectSettingsDialog } from './ProjectSettingsDialog';
import { Toolbar } from './Toolbar';
import { createProjectResources, projectInfo } from './project-resources';

function project(): ProjectStore {
  const files = [
    {
      path: 'project.hmc.json',
      text: JSON.stringify({
        format: 'hmicraft.project',
        formatVersion: 1,
        id: 'prj_t',
        name: 'Drive Demo',
        startScreen: 'scr_home',
        locales: ['en-US'],
        defaultLocale: 'en-US',
        themes: ['day', 'night'],
        defaultTheme: 'night',
        deviceProfiles: [
          {
            id: 'dev_center',
            name: 'Center display',
            width: 1920,
            height: 1080,
            dpr: 1,
            class: 'embedded',
          },
        ],
        activeDeviceProfile: 'dev_center',
      }),
    },
    {
      path: 'themes/tokens.json',
      text: JSON.stringify({
        format: 'hmicraft.tokens',
        formatVersion: 1,
        tokens: {
          'color.surface': { type: 'color', values: { day: '#FFFFFFFF', night: '#000000FF' } },
        },
      }),
    },
    {
      path: 'locales/en-US.strings.json',
      text: JSON.stringify({
        format: 'hmicraft.strings',
        formatVersion: 1,
        locale: 'en-US',
        strings: { 'nav.home': 'Home', 'home.range': 'Range {km} km' },
      }),
    },
    ...['home', 'library'].map((n) => ({
      path: `screens/${n}.screen.json`,
      text: JSON.stringify({
        format: 'hmicraft.screen',
        formatVersion: 1,
        id: `scr_${n}`,
        name: n === 'home' ? 'Home' : 'Library',
        root: { id: 'n_root', type: 'group', name: 'root' },
      }),
    })),
  ];
  return M.modelApi.loadProject(files).store;
}

let store: ProjectStore;

function mount(tab: Parameters<ReturnType<typeof useProjectSettings.getState>['show']>[0]) {
  store = project();
  store.subscribe(() => useEditor.getState().bump());
  act(() => useEditor.setState({ session: { store } as unknown as ProjectSession }));
  const openTokens = vi.fn();
  render(
    <ProjectSettingsDialog actions={createProjectResources(() => store)} openTokens={openTokens} />,
  );
  act(() => useProjectSettings.getState().show(tab));
  return { openTokens };
}

const info = () => projectInfo(store);
const applied = () => store.history().applied;
/** Types into a field and commits it with Enter. */
function commit(label: string, text: string) {
  const box = screen.getByRole('textbox', { name: label });
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: 'Enter' });
}

beforeEach(() => {
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  act(() => useProjectSettings.getState().close());
  useEditor.setState({ session: null, activeDocId: null, previewTheme: null, previewLocale: null });
});

describe('02.10 themes in Project settings', () => {
  it('adds a theme as a copy of another, in one undo step', () => {
    mount('themes');
    const before = applied();
    fireEvent.change(screen.getByRole('textbox', { name: 'New theme name' }), {
      target: { value: 'contrast' },
    });
    fireEvent.change(screen.getByRole('combobox', { name: 'Copy values from' }), {
      target: { value: 'day' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add theme' }));
    expect(info().themes).toEqual(['day', 'night', 'contrast']);
    expect(store.getDoc('tokens')!.data.tokens).toEqual({
      'color.surface': {
        type: 'color',
        values: { day: '#FFFFFFFF', night: '#000000FF', contrast: '#FFFFFFFF' },
      },
    });
    expect(applied()).toBe(before + 1);
    expect(
      within(screen.getByRole('table', { name: 'Themes' })).getByText('contrast'),
    ).toBeTruthy();
    // Invalid or taken names cannot be added.
    const name = screen.getByRole('textbox', { name: 'New theme name' });
    fireEvent.change(name, { target: { value: 'high contrast' } });
    expect((screen.getByRole('button', { name: 'Add theme' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    fireEvent.change(name, { target: { value: 'day' } });
    expect((screen.getByRole('button', { name: 'Add theme' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it('sets the default theme and removes a theme, never the default', () => {
    mount('themes');
    const removeNight = screen.getByRole('button', { name: 'Remove theme night' });
    expect((removeNight as HTMLButtonElement).disabled).toBe(true);
    useEditor.getState().setPreview({ theme: 'day' });
    fireEvent.click(screen.getByRole('radio', { name: 'Default theme day' }));
    expect(info().defaultTheme).toBe('day');
    // The toolbar's preview of "day" is now the default: no override left.
    expect(useEditor.getState().previewTheme).toBeNull();
    const before = applied();
    fireEvent.click(screen.getByRole('button', { name: 'Remove theme night' }));
    expect(window.confirm).toHaveBeenCalled();
    expect(info().themes).toEqual(['day']);
    expect(store.getDoc('tokens')!.data.tokens).toEqual({
      'color.surface': { type: 'color', values: { day: '#FFFFFFFF' } },
    });
    expect(applied()).toBe(before + 1);
    store.undo();
    expect(info().themes).toEqual(['day', 'night']);
  });

  it('sets and clears settings.themeTransitionMs; refuses negative values', () => {
    const { openTokens } = mount('themes');
    commit('Theme transition (ms)', '450');
    expect(store.getDoc('prj_t')!.data.settings).toEqual({ themeTransitionMs: 450 });
    const before = applied();
    commit('Theme transition (ms)', '-5');
    expect(screen.getByRole('alert').textContent).toMatch(/at least 0/);
    expect(info().themeTransitionMs).toBe(450);
    expect(applied()).toBe(before);
    commit('Theme transition (ms)', '');
    expect(info().themeTransitionMs).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /token editor/ }));
    expect(openTokens).toHaveBeenCalled();
  });
});

describe('02.11 locales in Project settings', () => {
  it('adds a locale with its strings file; every key shows as missing until translated', () => {
    mount('locales');
    const before = applied();
    fireEvent.change(screen.getByRole('combobox', { name: 'New locale code' }), {
      target: { value: 'de-DE' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add locale' }));
    expect(info().locales).toEqual(['en-US', 'de-DE']);
    expect(store.getDoc('strings:de-DE')?.path).toBe('locales/de-DE.strings.json');
    expect(applied()).toBe(before + 1);
    const row = screen.getByRole('radio', { name: 'Default locale de-DE' }).closest('tr')!;
    expect(within(row).getByText('2')).toBeTruthy();
    act(() => {
      store.apply(M.setString('de-DE', 'nav.home', 'Start'));
    });
    expect(within(row).getByText('1')).toBeTruthy();
    // A code that is not a BCP 47 tag cannot be added.
    fireEvent.change(screen.getByRole('combobox', { name: 'New locale code' }), {
      target: { value: 'german' },
    });
    expect((screen.getByRole('button', { name: 'Add locale' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it('changes the default locale and removes a locale, never the default', () => {
    mount('locales');
    act(() => {
      store.apply(M.addLocale('de-DE'));
    });
    expect(
      (screen.getByRole('button', { name: 'Remove locale en-US' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: 'Default locale de-DE' }));
    expect(info().defaultLocale).toBe('de-DE');
    fireEvent.click(screen.getByRole('button', { name: 'Remove locale en-US' }));
    expect(info().locales).toEqual(['de-DE']);
    expect(store.getDoc('strings:en-US')).toBeUndefined();
  });
});

describe('03.6 default page transition in Project settings', () => {
  it('writes the whole transition when a field changes, and resets to the built-in default', () => {
    mount('navigation');
    expect(
      (screen.getByRole('combobox', { name: 'Transition kind' }) as HTMLSelectElement).value,
    ).toBe('fade');
    const before = applied();
    fireEvent.change(screen.getByRole('combobox', { name: 'Transition kind' }), {
      target: { value: 'slideLeft' },
    });
    expect(info().defaultPageTransition).toEqual({
      kind: 'slideLeft',
      durationMs: 250,
      easing: 'easeInOutCubic',
    });
    expect(applied()).toBe(before + 1);
    commit('Transition duration (ms)', '300 + 50');
    expect(info().defaultPageTransition).toMatchObject({ kind: 'slideLeft', durationMs: 350 });
    commit('Transition duration (ms)', 'abc');
    expect(screen.getByRole('alert').textContent).toMatch(/number/);
    expect(info().defaultPageTransition?.durationMs).toBe(350);
    // The custom kind needs animations of one screen pair: not offered as the default.
    const kinds = within(screen.getByRole('combobox', { name: 'Transition kind' }))
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(kinds).not.toContain('custom');
    fireEvent.click(screen.getByRole('button', { name: 'Use the built-in default' }));
    expect(info().defaultPageTransition).toBeNull();
  });
});

describe('02.15 device profiles in Project settings', () => {
  it('offers every device once', () => {
    mount('devices');
    const list = screen.getByRole('combobox', { name: 'New profile preset' });
    const names = within(list)
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(names.length).toBeGreaterThan(4);
    expect(new Set(names).size).toBe(names.length);
  });

  it('adds a profile from a preset with a readable id, and makes it active', () => {
    mount('devices');
    fireEvent.change(screen.getByRole('combobox', { name: 'New profile preset' }), {
      target: { value: 'dev_phone' },
    });
    const before = applied();
    fireEvent.click(screen.getByRole('button', { name: 'Add profile' }));
    expect(applied()).toBe(before + 1);
    const phone = info().deviceProfiles[1]!;
    expect(phone).toMatchObject({
      id: 'dev_androidPhone',
      name: 'Android phone',
      width: 412,
      height: 915,
      dpr: 2.625,
      class: 'android',
    });
    expect(phone.limits?.maxViewports3d).toBe(1);
    fireEvent.click(screen.getByRole('radio', { name: 'Active profile Android phone' }));
    expect(info().activeDeviceProfile).toBe('dev_androidPhone');
    // A second profile from the active one's size gets a free name.
    fireEvent.change(screen.getByRole('combobox', { name: 'New profile preset' }), {
      target: { value: '' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add profile' }));
    expect(info().deviceProfiles[2]).toMatchObject({
      id: 'dev_newDevice',
      name: 'New device',
      width: 412,
      height: 915,
    });
  });

  it('edits size, dpr, class and budgets with validation; one undo step per edit', () => {
    mount('devices');
    const before = applied();
    commit('Center display width', '1280');
    expect(info().deviceProfiles[0]!.width).toBe(1280);
    expect(applied()).toBe(before + 1);
    commit('Center display height', '0');
    expect(screen.getByRole('alert').textContent).toMatch(/at least 1/);
    commit('Center display height', '720.5');
    expect(screen.getByRole('alert').textContent).toMatch(/whole number/);
    expect(info().deviceProfiles[0]!.height).toBe(1080);
    expect(applied()).toBe(before + 1);
    // Escape gives the stored value back.
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Center display height' }), {
      key: 'Escape',
    });
    expect(
      (screen.getByRole('textbox', { name: 'Center display height' }) as HTMLInputElement).value,
    ).toBe('1080');
    commit('Center display dpr', '');
    expect(info().deviceProfiles[0]!.dpr).toBeUndefined();
    fireEvent.change(screen.getByRole('combobox', { name: 'Center display class' }), {
      target: { value: 'web' },
    });
    expect(info().deviceProfiles[0]!.class).toBe('web');
    commit('Center display Max triangles', '300000');
    commit('Center display Texture memory (MB)', '128.5');
    expect(info().deviceProfiles[0]!.limits).toEqual({
      maxTriangles: 300000,
      textureMemoryMB: 128.5,
    });
    commit('Center display Max triangles', '');
    expect(info().deviceProfiles[0]!.limits).toEqual({ textureMemoryMB: 128.5 });
    commit('Center display name', 'Center');
    expect(info().deviceProfiles[0]!.name).toBe('Center');
    expect(info().deviceProfiles[0]!.id).toBe('dev_center');
    expect(store.validate().filter((p) => p.severity === 'error')).toEqual([]);
  });

  it('removes a profile but always keeps one; the active one moves', () => {
    mount('devices');
    expect(
      (screen.getByRole('button', { name: 'Remove profile Center display' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Add profile' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove profile Center display' }));
    expect(info().deviceProfiles.map((d) => d.id)).toEqual(['dev_newDevice']);
    expect(info().activeDeviceProfile).toBe('dev_newDevice');
  });
});

describe('Project settings: general tab and entry points', () => {
  it('renames the project and picks the start screen', () => {
    mount('general');
    commit('Project name', 'Drive');
    expect(info().name).toBe('Drive');
    commit('Project name', '  ');
    expect(screen.getByRole('alert').textContent).toMatch(/empty/);
    fireEvent.change(screen.getByRole('combobox', { name: 'Start screen' }), {
      target: { value: 'scr_library' },
    });
    expect(info().startScreen).toBe('scr_library');
    // Tabs switch sections; Done closes.
    fireEvent.click(screen.getByRole('tab', { name: 'Device profiles' }));
    expect(screen.getByRole('list', { name: 'Device profiles' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens from the command palette, the token editor and the string table', () => {
    store = project();
    act(() => useEditor.setState({ session: { store } as unknown as ProjectSession }));
    const commands = buildCommands({ store } as unknown as EditorController);
    const byId = (id: string) => commands.find((c) => c.id === id)!;
    act(() => byId('project.devices').run());
    expect(useProjectSettings.getState().tab).toBe('devices');
    act(() => byId('project.settings').run());
    expect(useProjectSettings.getState().tab).toBe('general');
    expect(byId('project.themes').title).toBe('Themes…');
    expect(byId('project.locales').group).toBe('Project');

    const tokenActions = {
      tokensDoc: () => ({ tokens: {} }),
      themes: () => ['day', 'night'],
      defaultTheme: () => 'night',
      tokenUsers: () => [],
      tokenUsages: () => [],
    } as unknown as TokenActions;
    render(<TokenEditor actions={tokenActions} />);
    expect(screen.getByRole('columnheader', { name: 'night (default)' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Themes…' }));
    expect(useProjectSettings.getState().tab).toBe('themes');
    cleanup();
    const stringActions = {
      locales: () => ['en-US'],
      defaultLocale: () => 'en-US',
      strings: () => ({}),
    } as unknown as StringActions;
    render(<StringTable actions={stringActions} />);
    fireEvent.click(screen.getByRole('button', { name: 'Locales…' }));
    expect(useProjectSettings.getState().tab).toBe('locales');
    cleanup();
    act(() => useEditor.setState({ session: null }));
    const onSettings = vi.fn();
    render(
      <Toolbar
        themes={['day']}
        locales={['en-US']}
        defaultTheme="day"
        defaultLocale="en-US"
        devices={[{ id: 'dev_center', name: 'Center display' }]}
        activeDevice="dev_center"
        onDevice={() => {}}
        onSave={() => {}}
        onUndo={() => {}}
        onRedo={() => {}}
        onSettings={onSettings}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Project settings' }));
    expect(onSettings).toHaveBeenCalled();
  });
});
