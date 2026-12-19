/**
 * The State map while the prototype plays (07 § 7.22, stage 3): live instances from Play's
 * snapshot, the changes between snapshots, current states on the map, flashes and Hold.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { classifyDocument, loadProject, type Store } from '@hmicraft/model';

import { DRIVE_DEMO_FILES, DRIVE_DEMO_ROOT } from '../platform/drive-demo';
import type { ProjectSession } from '../project/session';
import { useEditor } from '../state/editor-store';
import { usePlay } from '../state/play-store';
import { liveCounts, liveInstances, useMapLive, type LiveInstance } from './live';
import { useStateMap } from './map-store';
import { StateMapView } from './StateMapView';

function demo(): Store {
  const files = Object.entries(DRIVE_DEMO_FILES)
    .map(([p, text]) => ({ path: p.slice(DRIVE_DEMO_ROOT.length + 1), text }))
    .filter((f) => classifyDocument(f.path) !== null);
  return loadProject(files).store;
}

const store = demo();
const SHELL = 'root/scr_shell@0';
const NOW = `${SHELL}/n_host/scr_nowPlaying@1`;

afterEach(() => {
  cleanup();
  useMapLive.getState().clear();
  usePlay.setState({ status: 'stopped', liveData: {} });
});

describe('live instances', () => {
  it('finds the document of every instance path', () => {
    const live = liveInstances(
      store,
      {
        [SHELL]: { speedMode: 'normal', gear: 'D' },
        [`${SHELL}/n_host/scr_vehicle@0`]: {},
        [`${SHELL}/n_host/scr_vehicle@0/n_viewport`]: { view: 'side', paint: 'red' },
        [`${SHELL}/n_host/scr_vehicle@0/n_doors`]: { local: 'inherit' },
        'overlay:speedToast': { tone: 'warning' },
        'root/scr_gone@0': { x: 'y' },
      },
      (id) => (id === 'speedToast' ? 'cmp_stdToast' : undefined),
    );
    expect(Object.fromEntries(Object.entries(live).map(([p, i]) => [p, i.docId]))).toEqual({
      [SHELL]: 'scr_shell',
      [`${SHELL}/n_host/scr_vehicle@0`]: 'scr_vehicle',
      [`${SHELL}/n_host/scr_vehicle@0/n_viewport`]: 's3d_car',
      [`${SHELL}/n_host/scr_vehicle@0/n_doors`]: 'cmp_stdToggle',
      'overlay:speedToast': 'cmp_stdToast',
    });
  });

  it('records the changes between two snapshots, and Hold keeps the picture', () => {
    const at = (playback: string): Record<string, LiveInstance> => ({
      [NOW]: { docId: 'scr_nowPlaying', states: { playback } },
    });
    const live = useMapLive.getState();
    live.update(at('playing'), 1000);
    expect(useMapLive.getState().steps).toEqual([]);
    live.update(at('paused'), 1250);
    expect(useMapLive.getState().steps).toMatchObject([
      { docId: 'scr_nowPlaying', group: 'playback', from: 'playing', to: 'paused', at: 1250 },
    ]);
    // The same snapshot again changes nothing.
    const before = useMapLive.getState();
    live.update(at('paused'), 1500);
    expect(useMapLive.getState()).toBe(before);
    // Old changes go after a while.
    live.update(at('paused'), 5000);
    expect(useMapLive.getState().steps).toEqual([]);
    live.setHold(true);
    live.update(at('playing'), 5250);
    expect(useMapLive.getState().instances[NOW]?.states['playback']).toBe('paused');
    expect(
      liveCounts(useMapLive.getState().instances).get('scr_nowPlaying')?.get('playback'),
    ).toEqual(new Map([['paused', 1]]));
  });
});

describe('the tab while playing', () => {
  beforeEach(() => {
    useEditor.setState({ session: { store } as unknown as ProjectSession, revision: 1 });
    useStateMap.setState({
      actions: null,
      selected: null,
      views: {},
      places: {},
      scope: 'doc',
      docId: 'scr_nowPlaying',
    });
  });

  it('fills the current state, flashes the arrow taken, and holds', () => {
    usePlay.setState({ status: 'running' });
    act(() =>
      useMapLive
        .getState()
        .update({ [NOW]: { docId: 'scr_nowPlaying', states: { playback: 'playing' } } }, 0),
    );
    render(<StateMapView />);
    const box = (name: string) => screen.getByText(name, { selector: 'b' }).closest('.sm-state')!;
    expect(box('playing').classList.contains('live')).toBe(true);
    expect(box('paused').classList.contains('live')).toBe(false);
    expect(screen.getByText('Live')).toBeTruthy();
    expect(document.querySelector('.sm-flash')).toBeNull();

    act(() =>
      useMapLive
        .getState()
        .update({ [NOW]: { docId: 'scr_nowPlaying', states: { playback: 'paused' } } }, 250),
    );
    expect(box('paused').classList.contains('live')).toBe(true);
    // The cycle's arrow playing → paused flashes.
    const flash = document.querySelector(
      '[data-edge="a:scr_nowPlaying#playback:playing>paused"] .sm-flash',
    );
    expect(flash).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Hold' }));
    expect(screen.getByText('Held')).toBeTruthy();
    act(() =>
      useMapLive
        .getState()
        .update({ [NOW]: { docId: 'scr_nowPlaying', states: { playback: 'playing' } } }, 500),
    );
    expect(box('paused').classList.contains('live')).toBe(true);
  });

  it('shows nothing live when stopped', () => {
    act(() =>
      useMapLive
        .getState()
        .update({ [NOW]: { docId: 'scr_nowPlaying', states: { playback: 'paused' } } }, 0),
    );
    render(<StateMapView />);
    expect(document.querySelector('.sm-state.live')).toBeNull();
    expect(screen.queryByText('Live')).toBeNull();
  });
});
