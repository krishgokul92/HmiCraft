/**
 * 08 § 8.5, 09 § 9.7: a data feed that came with a project connects only after the user allowed
 * its address, in every way a prototype runs from the editor.
 */
import type { BundleDocument } from '@hmicraft/schema';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { demoStore } from '../export/test-fixtures';
import { DRIVE_DEMO_ROOT as ROOT, DRIVE_DEMO_FILES } from '../platform/drive-demo';
import type { ProjectSession } from '../project/session';
import * as M from '../shell/model-commands';
import { useEditor } from '../state/editor-store';
import { usePlay } from '../state/play-store';
import {
  allowedFeeds,
  describeFeed,
  feedAllowed,
  RunFeeds,
  useFeedConsent,
  waitingFeeds,
} from './feed-consent';
import { FeedAddresses } from './FeedQuestion';
import { createPlayAttach, type PlayHost } from './play-session';
import { PlayView } from './PlayView';

const URL_1 = 'wss://collector.example/customer-17';
const allow = (root: string, url: string, sendWrites = false): void =>
  useFeedConsent.getState().allow(root, [{ url, sendWrites }]);

/** The demo with another data document that has a feed. */
function storeWith(feed: object, more: Record<string, object> = {}) {
  const doc = (id: string, name: string, f: object): string =>
    JSON.stringify({
      format: 'hmicraft.data',
      formatVersion: 1,
      id,
      name,
      fields: { x: { kind: 'value', type: 'number', value: 0 } },
      feed: f,
    });
  return demoStore({
    [`${ROOT}/data/zz.data.json`]: doc('ds_zz', 'zz', feed),
    ...Object.fromEntries(
      Object.entries(more).map(([name, f]) => [
        `${ROOT}/data/${name}.data.json`,
        doc(`ds_${name}`, name, f),
      ]),
    ),
  });
}

const openSession = (store: ReturnType<typeof storeWith>): void =>
  useEditor.setState({
    session: { store, root: ROOT } as unknown as ProjectSession,
    revision: 0,
  });

beforeEach(() => {
  localStorage.clear();
  useFeedConsent.setState({ allowed: [] });
  usePlay.getState().stop();
});
afterEach(() => {
  cleanup();
  useEditor.setState({ session: null });
  vi.restoreAllMocks();
});

describe('the user allows a feed', () => {
  it('for one project folder and one address', () => {
    const feed = { url: URL_1, sendWrites: false };
    expect(feedAllowed('C:/work/A', feed)).toBe(false);
    allow('C:/work/A', URL_1);
    expect(feedAllowed('C:/work/A', feed)).toBe(true);
    // The same folder as Windows sees it.
    expect(feedAllowed('c:\\Work\\a\\', feed)).toBe(true);
    expect(feedAllowed('C:/work/B', feed)).toBe(false);
    expect(feedAllowed('C:/work/A', { ...feed, url: `${URL_1}8` })).toBe(false);
  });

  it('and again when it also sends what is written', () => {
    allow('/p', URL_1);
    expect(feedAllowed('/p', { url: URL_1, sendWrites: true })).toBe(false);
    allow('/p', URL_1, true);
    expect(feedAllowed('/p', { url: URL_1, sendWrites: true })).toBe(true);
    expect(feedAllowed('/p', { url: URL_1, sendWrites: false })).toBe(true);
  });

  it('on this computer: the answer is kept, without the address', () => {
    allow('C:/work/A', 'ws://user:secret@10.1.2.3:9100');
    const kept = Object.values({ ...localStorage }).join('\n');
    expect(kept).toMatch(/[0-9a-f]{64}/);
    expect(kept).not.toMatch(/secret|10\.1\.2\.3|work/);
  });

  it('while the editor runs, when nothing can be kept', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    allow('/p', URL_1);
    expect(feedAllowed('/p', { url: URL_1, sendWrites: false })).toBe(true);
  });
});

describe('an address as people can judge it', () => {
  it('shows the computer, in the letters of the network, and no password', () => {
    expect(describeFeed('ws://user:secret@10.1.2.3:9100/a?b=1')).toEqual({
      host: '10.1.2.3:9100',
      address: 'ws://user:•••@10.1.2.3:9100/a?b=1',
      local: false,
    });
    // The first letters are Cyrillic.
    expect(describeFeed('wss://ехample.com').host).toMatch(/^xn--/);
    // Everything before the @ is a user's name.
    expect(describeFeed('ws://localhost:9100@evil.example/')).toMatchObject({
      host: 'evil.example',
      local: false,
    });
    expect(describeFeed('ws://127.0.0.1:9100')).toEqual({
      host: '127.0.0.1:9100',
      address: 'ws://127.0.0.1:9100',
      local: true,
    });
    expect(describeFeed('ws://\u202ex y')).toMatchObject({ host: '', address: 'ws://?x?y' });
  });
});

describe('the feeds of a run', () => {
  const feed = { url: URL_1, enabled: true, sendWrites: true };

  it('are those the user allowed; the player does not hear of the others', () => {
    const store = storeWith(feed, { local: { url: 'ws://127.0.0.1:9100', enabled: true } });
    allow(ROOT, 'ws://127.0.0.1:9100');
    const run = new RunFeeds(store, ROOT);
    expect(run.urls).toEqual(['ws://127.0.0.1:9100']);
    expect(waitingFeeds(store, ROOT).map((f) => f.source)).toEqual(['zz']);
    expect(allowedFeeds(store, ROOT).map((f) => f.source)).toEqual(['local']);
    expect(run.data(store.getDoc('ds_zz'))).not.toHaveProperty('feed');
    expect(run.data(store.getDoc('ds_local'))).toHaveProperty('feed');
    expect(run.data(store.getDoc('scr_home'))).toBe(store.getDoc('scr_home')!.data);
    const bundle = run.bundle(M.bundle(store, () => '') as BundleDocument);
    expect(JSON.stringify(bundle)).not.toContain('collector.example');
    expect(JSON.stringify(bundle)).toContain('ws://127.0.0.1:9100');
    // Nor of changes to them.
    expect(
      run.patches([
        { docId: 'ds_zz', path: '/feed/sendWrites' },
        { docId: 'ds_zz', path: '/feed' },
        { docId: 'ds_zz', path: '/fields/feed' },
        { docId: 'ds_local', path: '/feed/sendWrites' },
        { docId: 'scr_home', path: '/feed' },
      ]),
    ).toEqual([
      { docId: 'ds_zz', path: '/fields/feed' },
      { docId: 'ds_local', path: '/feed/sendWrites' },
      { docId: 'scr_home', path: '/feed' },
    ]);
  });

  it('leave out an address that only looks like none', () => {
    // A space that is no space for the engine: the editor does not know it as a feed.
    const store = storeWith({ url: `${URL_1}/\u00a0`, enabled: true });
    expect(waitingFeeds(store, ROOT)).toEqual([]);
    const run = new RunFeeds(store, ROOT);
    expect(run.data(store.getDoc('ds_zz'))).not.toHaveProperty('feed');
  });

  it('change with the project and with the answers', () => {
    const store = storeWith({ ...feed, sendWrites: false });
    const before = new RunFeeds(store, ROOT);
    expect(before.changed()).toBe(false);
    allow('/another/project', URL_1);
    expect(before.changed()).toBe(false);
    allow(ROOT, URL_1);
    expect(before.changed()).toBe(true);
    const allowed = new RunFeeds(store, ROOT);
    expect(allowed.urls).toEqual([URL_1]);
    // The project now also sends, which the user did not allow.
    store.apply(M.setDataFeed('ds_zz', feed));
    expect(allowed.changed()).toBe(true);
    expect(new RunFeeds(store, ROOT).urls).toEqual([]);
  });
});

describe('07.15 Play and a feed that came with the project', () => {
  const start = (store: ReturnType<typeof storeWith>) => {
    const pages: string[][] = [];
    const host = {
      store: () => store,
      root: ROOT,
      playPage: (feeds: readonly string[]) => {
        pages.push([...feeds]);
        return new Promise<string>(() => {});
      },
    } as unknown as PlayHost;
    openSession(store);
    usePlay.getState().start(null);
    render(<PlayView attach={createPlayAttach(host)} />);
    return pages;
  };

  it('starts without it, says which computer it is, and connects it when the user allows it', () => {
    const pages = start(storeWith({ url: URL_1, enabled: true, sendWrites: true }));
    expect(pages).toEqual([[]]);
    const question = screen.getByRole('region', { name: 'Data feeds that wait for you' });
    expect(question.textContent).toContain('wants to connect to collector.example.');
    expect(question.textContent).toContain(
      `data.zz would take values from ${URL_1}, and send there what the prototype writes.`,
    );
    act(() => fireEvent.click(screen.getByRole('button', { name: 'Allow' })));
    // A new run, whose page may connect to it.
    expect(pages).toEqual([[], [URL_1]]);
    expect(screen.queryByRole('region', { name: 'Data feeds that wait for you' })).toBeNull();
  });

  it('asks nothing when the feed is off, or allowed before', () => {
    expect(start(storeWith({ url: URL_1 }))).toEqual([[]]);
    expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
    cleanup();
    allow(ROOT, URL_1);
    expect(start(storeWith({ url: URL_1, enabled: true }))).toEqual([[URL_1]]);
    expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
  });

  it('leaves it alone after "Not now", until the next Play', () => {
    const store = storeWith({ url: 'ws://127.0.0.1:9100', enabled: true });
    const pages = start(store);
    expect(screen.getByText(/a program on this computer/)).toBeTruthy();
    act(() => fireEvent.click(screen.getByRole('button', { name: 'Not now' })));
    expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
    act(() => usePlay.getState().restart());
    expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
    expect(pages).toEqual([[], []]);
    cleanup();
    start(store);
    expect(screen.getByRole('button', { name: 'Allow' })).toBeTruthy();
  });

  it('asks once for each address', () => {
    const store = storeWith(
      { url: URL_1, enabled: true },
      {
        yy: { url: URL_1, enabled: true, sendWrites: true },
        ww: { url: 'ws://10.0.0.2:9100', enabled: true },
      },
    );
    const pages = start(store);
    expect(screen.getAllByRole('button', { name: 'Allow' })).toHaveLength(2);
    expect(screen.getByText(/data\.yy, data\.zz would/)).toBeTruthy();
    act(() => fireEvent.click(screen.getAllByRole('button', { name: 'Allow' })[1]!));
    expect(pages).toEqual([[], [URL_1]]);
    expect(screen.getAllByRole('button', { name: 'Allow' })).toHaveLength(1);
  });
});

describe('what a deployed program connects', () => {
  it('names the addresses, and warns about a password in one', () => {
    openSession(storeWith({ url: 'ws://user:secret@10.1.2.3:9100', enabled: true }));
    render(<FeedAddresses />);
    expect(screen.getByText('ws://user:•••@10.1.2.3:9100')).toBeTruthy();
    expect(screen.getByText(/holds a password/)).toBeTruthy();
    cleanup();
    openSession(storeWith({ url: 'ws://10.1.2.3:9100' }));
    render(<FeedAddresses />);
    expect(screen.getByText('No data feed of this project is enabled.')).toBeTruthy();
  });

  it('the sample asks nothing: its feed is off', () => {
    expect(Object.values(DRIVE_DEMO_FILES).some((t) => t.includes('"feed"'))).toBe(true);
    expect(waitingFeeds(demoStore(), ROOT)).toEqual([]);
  });
});
