/**
 * Test fixture for behavior authoring (Triggers, States and Component panels): a small project
 * shaped like the Drive Demo's Vehicle and Media pages. A screen with a viewport onto a 3D scene
 * (a camera, a model with clips, `view` and `paint` groups), a component instance with a
 * `paused` state group, a screen with a declared param, a Dialog-like component with params and
 * an event, color tokens and a string key.
 */
import type { ProjectStore } from '@hmicraft/model';

import { MemoryPlatform } from '../platform/memory';
import { ProjectSession } from '../project/session';
import { EditorController } from '../shell/editor-controller';
import * as M from '../shell/model-commands';
import { useEditor } from '../state/editor-store';

const node = (
  id: string,
  type: string,
  name: string,
  props: Record<string, unknown> = {},
  extra: Record<string, unknown> = {},
) => ({ id, type, name, props, ...extra });

export const ROOT = '/proj';

export function behaviorFiles(): Record<string, unknown> {
  return {
    'project.hmc.json': {
      format: 'hmicraft.project',
      formatVersion: 1,
      id: 'prj_b',
      name: 'B',
      startScreen: 'scr_vehicle',
      locales: ['en-US'],
      defaultLocale: 'en-US',
      themes: ['day', 'night'],
      defaultTheme: 'day',
      deviceProfiles: [{ id: 'dev_d', name: 'D', width: 1920, height: 1080, class: 'desktop' }],
    },
    'themes/tokens.json': {
      format: 'hmicraft.tokens',
      formatVersion: 1,
      tokens: {
        'color.scrim': { type: 'color', value: '#00000099' },
        'color.accent': { type: 'color', values: { day: '#0A66D9FF', night: '#4DAFFFFF' } },
        'motion.fast': { type: 'number', value: 150 },
        'theme.alt': { type: 'string', value: 'night' },
      },
    },
    'locales/en-US.strings.json': {
      format: 'hmicraft.strings',
      formatVersion: 1,
      locale: 'en-US',
      strings: { 'settings.resetTitle': 'Reset the demo?' },
    },
    'assets/models/car.glb.meta.json': {
      format: 'hmicraft.asset',
      formatVersion: 1,
      id: 'ast_car',
      kind: 'model',
      stats: { materials: ['Paint'], nodes: ['DoorL'], clips: ['DoorsOpen', 'Wipers'] },
    },
    'scenes/car.scene3d.json': {
      format: 'hmicraft.scene3d',
      formatVersion: 2,
      id: 's3d_car',
      name: 'Car',
      root: node(
        'n_scene',
        'scene',
        'scene',
        {},
        {
          children: [
            node('n_car', 'model', 'car', { asset: 'ast_car' }),
            node('n_cam', 'camera', 'mainCam', { position: [3.1, 1.45, 5] }),
          ],
        },
      ),
      stateGroups: [
        {
          id: 'sg_view',
          name: 'view',
          initial: 'front',
          states: [{ name: 'front' }, { name: 'side' }, { name: 'rear' }],
          transition: { durationMs: 600, easing: 'easeInOutCubic' },
        },
        {
          id: 'sg_paint',
          name: 'paint',
          initial: 'red',
          states: [{ name: 'red' }, { name: 'blue' }],
        },
      ],
    },
    'components/button.component.json': {
      format: 'hmicraft.component',
      formatVersion: 1,
      id: 'cmp_button',
      name: 'Button',
      params: {
        label: { type: 'text', default: 'OK' },
        selected: { type: 'boolean', default: true },
        variant: { type: 'enum', values: ['primary', 'secondary'], default: 'primary' },
      },
      events: [{ name: 'activated', args: { index: { type: 'integer' } } }],
      root: node(
        'n_btnRoot',
        'group',
        'root',
        {},
        { children: [node('n_label', 'text', 'label')] },
      ),
    },
    'components/dialog.component.json': {
      format: 'hmicraft.component',
      formatVersion: 1,
      id: 'cmp_dialog',
      name: 'Dialog',
      params: {
        title: { type: 'text', default: '' },
        tone: { type: 'enum', values: ['neutral', 'danger'], default: 'neutral' },
      },
      root: node('n_dlgRoot', 'group', 'root'),
    },
    'screens/now-playing.screen.json': {
      format: 'hmicraft.screen',
      formatVersion: 1,
      id: 'scr_nowPlaying',
      name: 'Now Playing',
      designSize: [1920, 1080],
      params: { index: { type: 'integer', default: 0 } },
      root: node('n_npRoot', 'group', 'root'),
    },
    'screens/vehicle.screen.json': {
      format: 'hmicraft.screen',
      formatVersion: 1,
      id: 'scr_vehicle',
      name: 'Vehicle',
      designSize: [1920, 1080],
      root: node(
        'n_root',
        'group',
        'root',
        {},
        {
          children: [
            node(
              'n_viewport',
              'viewport3d',
              'viewport',
              { width: 960, height: 540 },
              {
                scene: 's3d_car',
              },
            ),
            node('n_play', 'instance', 'play', { x: 1000 }, { component: 'cmp_button' }),
            node('n_swatch', 'ellipse', 'swatch', { width: 64, height: 64 }),
            node('n_host', 'navigator', 'host', { initialScreen: 'scr_nowPlaying' }),
          ],
        },
      ),
      stateGroups: [
        {
          id: 'sg_playback',
          name: 'playback',
          initial: 'playing',
          states: [{ name: 'playing' }, { name: 'paused' }],
        },
      ],
      animations: [{ name: 'intro', durationMs: 500, tracks: [] }],
    },
  };
}

/** The project's files for a MemoryPlatform under `ROOT`. */
export function memoryFiles(files = behaviorFiles()): Record<string, string> {
  return Object.fromEntries(
    Object.entries(files).map(([p, d]) => [`${ROOT}/${p}`, JSON.stringify(d, null, 2)]),
  );
}

/** Loads the fixture into a store (no controller). */
export function behaviorStore(files = behaviorFiles()): ProjectStore {
  return M.modelApi.loadProject(
    Object.entries(files).map(([path, d]) => ({ path, text: JSON.stringify(d) })),
  ).store;
}

/** Opens the fixture in a real session and controller, with `docId` active. */
export async function openController(
  docId: string,
  files = behaviorFiles(),
): Promise<EditorController> {
  const platform = new MemoryPlatform({ files: memoryFiles(files) });
  const { session } = await ProjectSession.open(platform, ROOT, M.modelApi, {
    autosaveIntervalMs: null,
  });
  useEditor.getState().setSession(session);
  const controller = new EditorController(session, () => {});
  useEditor.setState({ activeDocId: docId });
  return controller;
}

/** Closes what `openController` opened. */
export function closeController(controller: EditorController | null): void {
  controller?.dispose();
  useEditor.getState().setSession(null);
  useEditor.setState({ activeDocId: null, pinned: {} });
}
