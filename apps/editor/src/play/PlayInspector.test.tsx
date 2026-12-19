/**
 * The Play Inspector (07 § 7.15) for a glTF part picked on the Play canvas: its model's live
 * values with the part's own keys first, and "Show in editor" selecting the part in the scene.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { ProjectSession } from '../project/session';
import { useScene3d } from '../scene3d/scene-store';
import { useEditor } from '../state/editor-store';
import { usePlay } from '../state/play-store';
import { PlayInspector } from './PlayInspector';

const SCENE = {
  id: 's3d_car',
  kind: 'scene3d',
  path: 'scenes/car.scene3d.json',
  data: {
    name: 'Car',
    root: {
      id: 'n_scene',
      type: 'scene',
      name: 'scene',
      children: [{ id: 'n_car', type: 'model', name: 'car', props: {} }],
    },
  },
};

function setup(): void {
  const session = {
    store: {
      readOnly: false,
      getDoc: (id: string) => (id === SCENE.id ? SCENE : undefined),
      listDocs: () => [SCENE],
    },
  } as unknown as ProjectSession;
  useEditor.setState({ session, activeDocId: null, revision: 0, docViews: {} });
  usePlay.getState().setPicked({
    path: 'root/scr_vehicle@0/n_viewport/n_car#DoorL',
    docId: 's3d_car',
    nodeId: 'n_car',
    part: 'DoorL',
  });
  usePlay.getState().setLiveValues({
    asset: { value: 'ast_car', layer: 'authored' },
    'part.DoorL.rotation': { value: [0, 62, 0], layer: 'state' },
    visible: { value: true, layer: 'default' },
  });
}

afterEach(() => {
  cleanup();
  usePlay.getState().setPicked(null);
  useScene3d.getState().reset();
  useEditor.setState({ session: null, activeDocId: null, docViews: {}, revision: 0 });
});

describe('07.15 Play Inspector: a picked glTF part', () => {
  it("shows the model with the part, the part's keys first", () => {
    setup();
    render(<PlayInspector />);
    expect(screen.getByText('car · model › DoorL')).toBeTruthy();
    const props = [...document.querySelectorAll('table.live-values th')].map(
      (th) => th.textContent,
    );
    expect(props).toEqual(['part.DoorL.rotation', 'asset', 'visible']);
  });

  it('Show in editor opens the scene and selects the part (and its model)', () => {
    setup();
    render(<PlayInspector />);
    fireEvent.click(screen.getByRole('button', { name: 'Show in editor' }));
    expect(useEditor.getState().openDocs).toContain('s3d_car');
    expect(useEditor.getState().docViews['s3d_car']?.selection).toEqual(['n_car']);
    expect(useScene3d.getState().part['s3d_car']).toEqual({ nodeId: 'n_car', name: 'DoorL' });
  });
});
