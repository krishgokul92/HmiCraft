/** 08 § 8.5: what the user types or turns on in the Data panel is allowed; a look is not. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MemoryPlatform } from '../platform/memory';
import { SAMPLE_PROJECT_FILES, SAMPLE_PROJECT_ROOT as ROOT } from '../platform/sample-project';
import { ProjectSession } from '../project/session';
import { EditorController } from '../shell/editor-controller';
import * as M from '../shell/model-commands';
import { useEditor } from '../state/editor-store';
import { useFeedConsent, waitingFeeds } from './feed-consent';

const URL_1 = 'wss://collector.example/customer-17';
const URL_2 = 'ws://127.0.0.1:9100';
let controller: EditorController | null = null;

async function open(feed: object | undefined): Promise<EditorController> {
  const platform = new MemoryPlatform({
    files: {
      ...SAMPLE_PROJECT_FILES,
      [`${ROOT}/data/zz.data.json`]: JSON.stringify({
        format: 'hmicraft.data',
        formatVersion: 1,
        id: 'ds_zz',
        name: 'zz',
        fields: { x: { kind: 'value', type: 'number', value: 0 } },
        ...(feed === undefined ? {} : { feed }),
      }),
    },
  });
  const { session } = await ProjectSession.open(platform, ROOT, M.modelApi, {
    autosaveIntervalMs: null,
  });
  useEditor.getState().setSession(session);
  controller = new EditorController(session, () => {});
  return controller;
}
const waiting = (c: EditorController): string[] => waitingFeeds(c.store, ROOT).map((f) => f.url);

beforeEach(() => {
  localStorage.clear();
  useFeedConsent.setState({ allowed: [] });
});
afterEach(() => {
  controller?.dispose();
  controller = null;
  useEditor.setState({ session: null });
  vi.restoreAllMocks();
});

describe('07.10 the feed settings of the Data panel', () => {
  it('allow an address that the user types or turns on', async () => {
    const c = await open(undefined);
    c.setDataFeed('ds_zz', { url: URL_2 });
    c.setDataFeed('ds_zz', { url: URL_2, enabled: true });
    expect(waiting(c)).toEqual([]);
    c.setDataFeed('ds_zz', { url: URL_1, enabled: true });
    expect(waiting(c)).toEqual([]);
    // They also decide what goes there.
    c.setDataFeed('ds_zz', { url: URL_1, enabled: true, sendWrites: true });
    expect(waiting(c)).toEqual([]);
  });

  it('allow an address that came with the project when the user turns it on', async () => {
    const c = await open({ url: URL_1, enabled: false, sendWrites: true });
    expect(waiting(c)).toEqual([]);
    c.setDataFeed('ds_zz', { url: URL_1, enabled: true, sendWrites: true });
    expect(waiting(c)).toEqual([]);
  });

  it('do not allow one that came enabled, when the user only turns something off', async () => {
    const c = await open({ url: URL_1, enabled: true, sendWrites: true });
    expect(waiting(c)).toEqual([URL_1]);
    c.setDataFeed('ds_zz', { url: URL_1, enabled: true, sendWrites: false });
    c.setDataFeed('ds_zz', { url: URL_1, enabled: true, sendWrites: true });
    expect(waiting(c)).toEqual([URL_1]);
    c.setDataFeed('ds_zz', { url: URL_1, enabled: false, sendWrites: true });
    c.undo();
    expect(waiting(c)).toEqual([URL_1]);
    c.allowDataFeed('ds_zz');
    expect(waiting(c)).toEqual([]);
  });

  it('do not allow one that came with spaces around it, when the user turns something else on', async () => {
    const c = await open({ url: `${URL_1} `, enabled: true });
    c.setDataFeed('ds_zz', { url: URL_1, enabled: true, sendWrites: true });
    expect(waiting(c)).toEqual([URL_1]);
  });
});
