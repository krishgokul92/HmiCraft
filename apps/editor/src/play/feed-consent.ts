/**
 * Which external data feeds may connect (08 § 8.5, 09 § 9.7). A project can come from someone
 * else, and a feed in it names a computer that this one then calls, and may get what is typed in
 * the prototype. So the first time, a feed waits until the user allows its address: with
 * **Connect** above the prototype, in "Preview on device" or in the Data panel, or by typing the
 * address there.
 *
 * The answer counts for one project folder and one address, on this computer. It is not part of
 * the project, which would bring its own. Only a hash of it is kept, since an address may hold a
 * password.
 */
import {
  enabledFeeds,
  isLoopbackUrl,
  type Doc,
  type EnabledFeed,
  type ProjectStore,
} from '@hmicraft/model';
import type { BundleDocument } from '@hmicraft/schema';
import { create } from 'zustand';

import { sha256Text } from '../export/sha256';
import { normalizePath } from '../platform/paths';

const KEY = 'hmicraft.feeds.allowed';
/** Older answers are forgotten; the feed then asks again. */
const MOST = 500;

/** What the user allows: an address, and whether what changes in the prototype goes there. */
export interface FeedAddress {
  url: string;
  sendWrites: boolean;
}

function read(): string[] {
  try {
    const raw = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? '[]') as unknown;
    return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

function write(list: readonly string[]): void {
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(list));
  } catch {
    // Kept until the editor closes.
  }
}

interface FeedConsentState {
  allowed: readonly string[];
  /** The user allows these addresses for the project in the folder `root`. */
  allow(root: string, feeds: readonly FeedAddress[]): void;
}

function answerKey(root: string, feed: FeedAddress): string {
  const folder = normalizePath(root);
  // Windows does not tell upper and lower case apart in paths.
  const name = /^([A-Za-z]:|\/\/)/.test(folder) ? folder.toLowerCase() : folder;
  return sha256Text(JSON.stringify([name, feed.url, feed.sendWrites]));
}

export const useFeedConsent = create<FeedConsentState>((set, get) => ({
  allowed: read(),
  allow: (root, feeds) => {
    const added = feeds.map((f) => answerKey(root, f));
    const allowed = [...get().allowed.filter((k) => !added.includes(k)), ...added].slice(-MOST);
    write(allowed);
    set({ allowed });
  },
}));

/** Whether the user allowed this feed; allowing one that also sends allows one that does not. */
export function feedAllowed(root: string, feed: FeedAddress): boolean {
  const { allowed } = useFeedConsent.getState();
  return (
    allowed.includes(answerKey(root, { url: feed.url, sendWrites: true })) ||
    (!feed.sendWrites && allowed.includes(answerKey(root, { url: feed.url, sendWrites: false })))
  );
}

/** The enabled feeds of the project that may connect. */
export function allowedFeeds(store: ProjectStore, root: string): EnabledFeed[] {
  return enabledFeeds(store).filter((f) => feedAllowed(root, f));
}

/** The enabled feeds of the project that still wait for the user's answer. */
export function waitingFeeds(store: ProjectStore, root: string): EnabledFeed[] {
  return enabledFeeds(store).filter((f) => !feedAllowed(root, f));
}

/**
 * A feed's address as people can judge it: the host in the letters the network uses (so that
 * `ехample.com` in Cyrillic does not pass for another), and no password.
 */
export function describeFeed(url: string): { host: string; address: string; local: boolean } {
  try {
    const u = new URL(url);
    const user = u.username === '' && u.password === '' ? '' : `${u.username}:•••@`;
    return {
      host: u.host,
      address: `${u.protocol}//${user}${u.host}${u.pathname === '/' ? '' : u.pathname}${u.search}`,
      local: isLoopbackUrl(`${u.protocol}//${u.host}`),
    };
  } catch {
    // No address the network knows; it cannot connect.
    return { host: '', address: url.replace(/[^\x21-\x7e]/g, '?'), local: false };
  }
}

type JsonDoc = Readonly<Record<string, unknown>>;

function withoutFeed(data: JsonDoc): JsonDoc {
  if (!('feed' in data)) return data;
  const { feed: _feed, ...rest } = data;
  return rest;
}

/** A bundle without any feed: the other project on a display of the vehicle takes the data of this one. */
export function bundleWithoutFeeds(bundle: BundleDocument): BundleDocument {
  const documents = (bundle.documents as unknown as readonly JsonDoc[]).map((d) =>
    d['format'] === 'hmicraft.data' ? withoutFeed(d) : d,
  );
  return { ...bundle, documents: documents as unknown as BundleDocument['documents'] };
}

/**
 * The feeds of one run of the prototype, as they were at its start: the player gets those the
 * user allowed, and does not hear of any other.
 */
export class RunFeeds {
  /** Data documents whose feed the player connects. */
  private readonly connected: ReadonlySet<string>;
  /** Addresses the player connects, sorted: the Play page's `connect-src` (09 § 9.7). */
  readonly urls: readonly string[];
  private readonly key: string;

  constructor(
    private readonly store: ProjectStore,
    private readonly root: string,
  ) {
    const feeds = allowedFeeds(store, root);
    this.connected = new Set(feeds.map((f) => f.docId));
    this.urls = [...new Set(feeds.map((f) => f.url))].sort();
    this.key = this.now();
  }

  private now(): string {
    return JSON.stringify(
      enabledFeeds(this.store).map((f) => [f.docId, f.url, feedAllowed(this.root, f)]),
    );
  }

  /** The project's feeds or the user's answers are not those of the run's start any more. */
  changed(): boolean {
    return this.now() !== this.key;
  }

  /** A document as the player gets it. */
  data(doc: Doc | undefined): Doc['data'] | undefined {
    return doc?.kind === 'data' && !this.connected.has(doc.id)
      ? (withoutFeed(doc.data) as Doc['data'])
      : doc?.data;
  }

  bundle(bundle: BundleDocument): BundleDocument {
    const documents = (bundle.documents as unknown as readonly JsonDoc[]).map((d) =>
      d['format'] === 'hmicraft.data' && !this.connected.has(String(d['id'])) ? withoutFeed(d) : d,
    );
    return { ...bundle, documents: documents as unknown as BundleDocument['documents'] };
  }

  /** Changes of the model as the player gets them. */
  patches<P extends { docId: string; path: string }>(patches: readonly P[]): readonly P[] {
    return patches.filter(
      (p) =>
        !/^\/feed(\/|$)/.test(p.path) ||
        this.connected.has(p.docId) ||
        this.store.getDoc(p.docId)?.kind !== 'data',
    );
  }
}
