/**
 * Problems panel click-to-reveal (07 § 7.9): every problem reveals its source, for every kind of
 * document: a node in a screen, the asset in the Assets panel, the key in the string table, the
 * token in the token editor, the field in the Data panel, the Project settings tab of a project
 * setting, and the file of a problem without a document.
 */
import type { Problem } from '@hmicraft/model';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useAssetPanel } from '../assets/asset-store';
import { MemoryPlatform } from '../platform/memory';
import { SAMPLE_PROJECT_FILES, SAMPLE_PROJECT_ROOT } from '../platform/sample-project';
import { ProjectSession } from '../project/session';
import { EditorController } from '../shell/editor-controller';
import { modelApi } from '../shell/model-commands';
import { useEditor } from '../state/editor-store';
import { dataRowOf, pointerSegments, settingsTabOf, useReveal } from '../state/reveal-request';
import { useProjectSettings } from '../state/settings-request';
import { ProblemsPanel, type ProblemsActions } from './ProblemsPanel';
import { StringTable, type StringActions } from './StringTable';
import { TokenEditor, type TokenActions } from './TokenEditor';

const ROOT = SAMPLE_PROJECT_ROOT;
const LOGO_META = `${ROOT}/assets/images/logo.png.meta.json`;

afterEach(() => {
  cleanup();
  useEditor.setState({ problems: [], session: null, openDocs: [], activeDocId: null });
});

const problem = (p: Partial<Problem> & { file?: string }): Problem =>
  ({ severity: 'warning', code: 'x.test', message: 'Test', path: '', ...p }) as Problem;

describe('07.9 Problems panel', () => {
  it('passes the clicked problem on, also for a file without a document', () => {
    const reveal = vi.fn();
    const p1 = problem({ docId: 'ast_logo', path: '/maxSize', message: 'Too large' });
    const p2 = problem({ file: 'screens/broken.screen.json', message: 'Invalid JSON' });
    act(() => useEditor.setState({ problems: [p1, p2] }));
    const actions: ProblemsActions = {
      revealProblem: reveal,
      quickFix: () => null,
      docLabel: (docId, file) => docId ?? file ?? '',
    };
    render(<ProblemsPanel actions={actions} />);
    fireEvent.click(screen.getByText('Too large'));
    expect(reveal).toHaveBeenLastCalledWith('ast_logo', undefined, p1);
    fireEvent.click(screen.getByText('Invalid JSON'));
    expect(reveal).toHaveBeenLastCalledWith(undefined, undefined, p2);
  });

  it('maps problem paths to string keys, data rows and settings tabs', () => {
    expect(pointerSegments('/strings/a~1b~0c')).toEqual(['strings', 'a/b~c']);
    expect(pointerSegments('')).toEqual([]);
    expect(dataRowOf('vehicle', '/fields/speed/max')).toBe('data.vehicle.speed');
    expect(dataRowOf('vehicle', '/fields/trip/fields/km/value')).toBe('data.vehicle.trip.km');
    expect(dataRowOf('vehicle', '/feed/url')).toBe('data.vehicle');
    expect(settingsTabOf('/deviceProfiles/0/width')).toBe('devices');
    expect(settingsTabOf('/defaultLocale')).toBe('locales');
    expect(settingsTabOf('/settings/themeTransitionMs')).toBe('themes');
    expect(settingsTabOf('/settings/defaultPageTransition/kind')).toBe('navigation');
    expect(settingsTabOf('/startScreen')).toBe('general');
  });
});

describe('07.9 reveal by document kind (editor controller)', () => {
  async function controller() {
    const platform = new MemoryPlatform({
      files: {
        ...SAMPLE_PROJECT_FILES,
        [LOGO_META]: JSON.stringify({
          format: 'hmicraft.asset',
          formatVersion: 1,
          id: 'ast_logo',
          kind: 'image',
        }),
      },
    });
    const { session } = await ProjectSession.open(platform, ROOT, modelApi, {
      autosaveIntervalMs: null,
    });
    useEditor.getState().setSession(session);
    const c = new EditorController(session, () => {});
    return { c, platform };
  }

  it('reveals nodes, assets, strings, tokens, data, settings and files', async () => {
    const { c, platform } = await controller();
    try {
      const ui = () => useEditor.getState();
      c.revealProblem('scr_home', 'n_root', problem({ docId: 'scr_home', nodeId: 'n_root' }));
      expect(ui().activeDocId).toBe('scr_home');
      expect(ui().docViews['scr_home']?.selection).toEqual(['n_root']);

      c.revealProblem('ast_logo', undefined, problem({ docId: 'ast_logo', path: '/maxSize' }));
      expect(useAssetPanel.getState().selected).toBe('ast_logo');
      expect(ui().panelRequest?.id).toBe('assets');

      c.revealProblem('strings:en-US', undefined, problem({ path: '/strings/home.title' }));
      expect(ui().auxRequest?.kind).toBe('strings');
      expect(useReveal.getState().request).toMatchObject({ kind: 'strings', key: 'home.title' });

      c.revealProblem('tokens', undefined, problem({ path: '/tokens/color.surface/values/day' }));
      const tokensDoc = c.store.listDocs('tokens')[0]!;
      c.revealProblem(tokensDoc.id, undefined, problem({ path: '/tokens/color.surface/values' }));
      expect(ui().auxRequest?.kind).toBe('tokens');
      expect(useReveal.getState().request).toMatchObject({ kind: 'tokens', key: 'color.surface' });

      c.revealProblem('ds_vehicle01', undefined, problem({ path: '/fields/speed/max' }));
      expect(ui().panelRequest?.id).toBe('data');
      expect(useReveal.getState().request).toMatchObject({
        kind: 'data',
        key: 'data.vehicle.speed',
      });

      const project = c.store.listDocs('project')[0]!;
      c.revealProblem(project.id, undefined, problem({ path: '/deviceProfiles/0/width' }));
      expect(useProjectSettings.getState().tab).toBe('devices');
      useProjectSettings.getState().close();

      c.revealProblem(undefined, undefined, problem({ file: 'screens/broken.screen.json' }));
      expect(platform.revealed).toEqual([`${ROOT}/screens/broken.screen.json`]);
    } finally {
      c.dispose();
    }
  });

  it('a click on an asset row of the Project panel shows it in the Assets panel', async () => {
    const { c } = await controller();
    try {
      c.showAsset('ast_logo');
      expect(useAssetPanel.getState().selected).toBe('ast_logo');
      expect(useEditor.getState().panelRequest?.id).toBe('assets');
      // The nine-slice preview needs the image's size; without stats there is none.
      expect(c.imagePreview('ast_logo')).toBeNull();
    } finally {
      c.dispose();
    }
  });
});

describe('07.9 the string table and token editor show a revealed item', () => {
  it('filters the string table to the key, also when it opens after the request', () => {
    act(() => useReveal.getState().reveal('strings', 'home.title'));
    const actions: StringActions = {
      locales: () => ['en-US'],
      defaultLocale: () => 'en-US',
      strings: () => ({ 'home.title': 'Home', 'home.sub': 'Sub' }),
      setString: vi.fn(),
      addStringKey: vi.fn(),
      renameStringKey: vi.fn(),
      deleteStringKey: vi.fn(),
    };
    render(<StringTable actions={actions} />);
    expect((screen.getByLabelText('Search strings') as HTMLInputElement).value).toBe('home.title');
    // Consumed: a table opened later starts unfiltered.
    cleanup();
    render(<StringTable actions={actions} />);
    expect((screen.getByLabelText('Search strings') as HTMLInputElement).value).toBe('');
    act(() => useReveal.getState().reveal('strings', 'home.sub'));
    expect((screen.getByLabelText('Search strings') as HTMLInputElement).value).toBe('home.sub');
  });

  it('filters the token editor to the token', () => {
    const actions = {
      tokensDoc: () => ({
        tokens: { 'color.surface': { type: 'color', values: { day: '#FFFFFFFF' } } },
      }),
      themes: () => ['day'],
      setTokenValue: vi.fn(),
      breakCoalescing: vi.fn(),
      addToken: vi.fn(),
      renameToken: vi.fn(),
      deleteToken: vi.fn(),
      tokenUsers: () => [],
      tokenUsages: () => [],
      revealProblem: vi.fn(),
    } as unknown as TokenActions;
    render(<TokenEditor actions={actions} />);
    act(() => useReveal.getState().reveal('tokens', 'color.surface'));
    expect((screen.getByLabelText('Filter tokens') as HTMLInputElement).value).toBe(
      'color.surface',
    );
  });
});
