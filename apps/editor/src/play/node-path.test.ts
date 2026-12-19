import { describe, expect, it } from 'vitest';

import { DRIVE_DEMO_FILES, DRIVE_DEMO_ROOT } from '../platform/drive-demo';
import * as M from '../shell/model-commands';
import { modelPathOf, resolveNodePath } from './node-path';

function demoStore() {
  const files = Object.entries(DRIVE_DEMO_FILES).map(([path, text]) => ({
    path: path.slice(DRIVE_DEMO_ROOT.length + 1),
    text,
  }));
  return M.modelApi.loadProject(files).store;
}

describe('05.17 global paths back to editor nodes', () => {
  const store = demoStore();

  it('resolves screens, nodes and screens pushed on a navigator node', () => {
    expect(resolveNodePath(store, 'root/scr_shell@0')).toEqual({ docId: 'scr_shell' });
    expect(resolveNodePath(store, 'root/scr_shell@0/n_tabs')).toEqual({
      docId: 'scr_shell',
      nodeId: 'n_tabs',
    });
    expect(resolveNodePath(store, 'root/scr_shell@0/n_host/scr_home@0/n_gear')).toEqual({
      docId: 'scr_home',
      nodeId: 'n_gear',
    });
  });

  it('enters instances and repeater templates', () => {
    expect(
      resolveNodePath(store, 'root/scr_shell@0/n_host/scr_home@0/n_themeButton/n_label'),
    ).toEqual({ docId: 'cmp_stdButton', nodeId: 'n_label' });
    expect(
      resolveNodePath(store, 'root/scr_shell@0/n_host/scr_library@1/n_list[3]/n_title'),
    ).toEqual({ docId: 'cmp_stdListRow', nodeId: 'n_title' });
    expect(resolveNodePath(store, 'root/scr_shell@0/n_host/scr_library@1/n_list[3]')).toEqual({
      docId: 'cmp_stdListRow',
    });
  });

  it('enters a viewport3d scene; a #part suffix names the glTF part (07.15 Inspect in 3D)', () => {
    const viewport = 'root/scr_shell@0/n_host/scr_vehicle@2/n_viewport';
    expect(resolveNodePath(store, `${viewport}/n_car`)).toEqual({
      docId: 's3d_car',
      nodeId: 'n_car',
    });
    expect(resolveNodePath(store, `${viewport}/n_car#DoorL`)).toEqual({
      docId: 's3d_car',
      nodeId: 'n_car',
      part: 'DoorL',
    });
    expect(modelPathOf(`${viewport}/n_car#DoorL`)).toBe(`${viewport}/n_car`);
    expect(modelPathOf(viewport)).toBe(viewport);
  });

  it('uses the overlay component it is given, and rejects unknown paths', () => {
    expect(
      resolveNodePath(store, 'overlay:resetDialog/n_label', (id) =>
        id === 'resetDialog' ? 'cmp_stdButton' : undefined,
      ),
    ).toEqual({ docId: 'cmp_stdButton', nodeId: 'n_label' });
    expect(resolveNodePath(store, 'overlay:resetDialog/n_label')).toBeNull();
    expect(resolveNodePath(store, 'root/scr_nope@0/n_x')).toBeNull();
    // n_gear is a text node: nothing can be inside it.
    expect(resolveNodePath(store, 'root/scr_home@0/n_gear/n_x')).toBeNull();
  });
});
