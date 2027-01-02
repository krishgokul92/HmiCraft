import type { Doc } from '@hmicraft/model';
import type { EditorEndpoint } from '@hmicraft/protocol';
import { describe, expect, it } from 'vitest';

import { DRIVE_DEMO_FILES, DRIVE_DEMO_ROOT } from '../platform/drive-demo';
import * as M from '../shell/model-commands';
import { usePlay } from '../state/play-store';
import { RunFeeds } from './feed-consent';
import { describeDetail, forwardChanges, liveDataPaths, traceToEntry } from './play-session';
import { assetBytesOf } from '../project/asset-bytes';

function demoStore() {
  const files = Object.entries(DRIVE_DEMO_FILES).map(([path, text]) => ({
    path: path.slice(DRIVE_DEMO_ROOT.length + 1),
    text,
  }));
  return M.modelApi.loadProject(files).store;
}

describe('07.15 Play session helpers', () => {
  it('turns trace entries into Console entries that reveal their node', () => {
    const where = (path: string) =>
      path.endsWith('/n_gear') ? { docId: 'scr_home', nodeId: 'n_gear' } : null;
    expect(
      traceToEntry(
        { t: 120, kind: 'trigger', path: 'root/scr_home@0/n_gear', detail: { event: 'tap' } },
        where,
      ),
    ).toEqual({
      t: 120,
      kind: 'trigger',
      message: 'event: tap @ root/scr_home@0/n_gear',
      docId: 'scr_home',
      nodeId: 'n_gear',
    });
    expect(traceToEntry({ t: 5, kind: 'dropped', count: 12 }, where)).toMatchObject({
      kind: 'dropped',
      message: '12 trace entries dropped (more than 200 per second)',
    });
    // Unknown kinds from newer runtimes still show, as plain log lines.
    expect(traceToEntry({ t: 0, kind: 'physics' }, where)).toEqual({
      t: 0,
      kind: 'log',
      message: 'physics',
    });
  });

  it('describes details on one short line', () => {
    expect(describeDetail(undefined)).toBe('');
    expect(describeDetail('hello')).toBe('hello');
    expect(describeDetail({ to: 'scr_home', params: { index: 2 } })).toBe(
      'to: scr_home, params: {"index":2}',
    );
    expect(describeDetail({ v: 'x'.repeat(200) }).length).toBeLessThan(90);
  });

  it('lists the leaf data paths of the project for live values', () => {
    const paths = liveDataPaths(demoStore());
    expect(paths).toContain('data.vehicle.speed');
    expect(paths).toContain('data.settings.units');
    expect(paths).not.toContain('data.vehicle');
  });

  it('reads asset bytes with their MIME type', async () => {
    const doc = { id: 'ast_logo', path: 'assets/logo.png.meta.json' } as unknown as Doc;
    const seen: string[] = [];
    const bytes = await assetBytesOf(doc, (rel) => {
      seen.push(rel);
      return Promise.resolve(new Uint8Array([1, 2, 3]));
    });
    expect(seen).toEqual(['assets/logo.png']);
    expect(bytes?.mime).toBe('image/png');
    expect(new Uint8Array(bytes!.bytes)).toEqual(new Uint8Array([1, 2, 3]));
  });

  it('08.3 the in-vehicle view’s settings do not reach the prototype: they would restart it', () => {
    const store = demoStore();
    const sent: string[] = [];
    const endpoint = {
      queuePatches: (list: readonly { path: string }[]) => sent.push(...list.map((p) => p.path)),
    } as unknown as EditorEndpoint;
    const off = forwardChanges(store, endpoint, {
      feeds: new RunFeeds(store, '/demo'),
      restart: () => undefined,
      asset: () => undefined,
    });
    const id = store.listDocs('project')[0]!.id;
    const set = (path: string, value: unknown) => store.apply(M.setDocField(id, path, value, 'x'));
    const display = { screen: null, width: 292.03, height: 109.51 };
    set('/settings/vehicleView', { vehicle: 'sedan', cluster: display });
    set('/settings/vehicleView/cluster/width', 154.08);
    set('/settings/clientDemo', { groups: [] });
    expect(sent).toEqual([]);
    // Undone to the first: `settings` itself goes, with nothing in it that a player knows.
    for (let i = 0; i < 3; i++) store.undo();
    expect(store.getDoc(id)?.data).not.toHaveProperty('settings');
    for (let i = 0; i < 3; i++) store.redo();
    expect(sent).toEqual([]);
    set('/settings/randomSeed', 5);
    expect(sent).toEqual(['/settings/randomSeed']);
    off();
  });

  it('07.15 the Play toolbar option for 3D redraw flashes starts off', () => {
    expect(usePlay.getState().options.redrawFlashes).toBe(false);
    usePlay.getState().setOption('redrawFlashes', true);
    expect(usePlay.getState().options.redrawFlashes).toBe(true);
    usePlay.getState().setOption('redrawFlashes', false);
  });
});
