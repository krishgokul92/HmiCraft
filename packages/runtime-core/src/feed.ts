/**
 * External data feeds (P1, 08 § 8.5, 02 § 2.13 `feed`). runtime-core stays DOM-free: the host
 * supplies a `FeedTransport` (apps/player: WebSocket with auto-reconnect) and runtime-core
 * decides which feeds to open, parses their messages and applies them.
 *
 * - Only Play mode connects, and only feeds whose data document says `enabled: true` with a
 *   `ws://` or `wss://` URL. Each data document has its own connection (mounted documents only:
 *   a duplicate data source name is ignored like its fields, 02 § 2.13).
 * - **Feed → player:** `{"type":"set","path","value"}` and `{"type":"batch","items":[{path,
 *   value}, …]}`. Items are queued in arrival order and applied as overrides in phase 4 of the
 *   next step (05 § 5.3, 05 § 5.9); `value: null` clears that path's override. Paths outside the
 *   document's branch, unknown paths and type mismatches are rejected with one warning per path
 *   (`feed.rejected`); messages that are not JSON objects of a known type with one warning per
 *   feed and kind of problem (`feed.invalidMessage`).
 * - **Player → feed** (only with `sendWrites: true`): `{"type":"write","path","value"}` for each
 *   successful `setData` under the branch, with the value after the write.
 * - Connection changes are traced as `feed` entries (`feed.open`, `feed.closed`) and logged to
 *   the Console (info when a feed opens, a warning when it closes or first fails to connect).
 *   `snapshot().feeds` reports each feed's state for the Data panel (07 § 7.10).
 */
import type { Value } from '@hmicraft/expr';

import { isPlainObject } from './values';

/** Connection state of a feed. `closed`: not connected (the transport may retry). */
export type FeedState = 'connecting' | 'open' | 'closed';

/** What a connection tells runtime-core. Calls may come at any time between steps. */
export interface FeedEvents {
  /** A text message from the feed (JSON, parsed by runtime-core). */
  message(text: string): void;
  /** The connection state changed; `error` says why it closed or failed. */
  state(state: FeedState, error?: string): void;
}

/** One feed connection, as the host's transport opened it. */
export interface FeedConnection {
  /** Sends a text message. Dropped while the connection is not open. */
  send(text: string): void;
  /** Closes the connection for good: no more events, no reconnects. */
  close(): void;
}

/**
 * Host-provided transport for external data feeds (08 § 8.5). `connect` must not throw; a URL it
 * cannot open reports `state('closed', error)`. Reconnecting is the transport's job.
 */
export interface FeedTransport {
  connect(url: string, events: FeedEvents): FeedConnection;
}

/** A feed as `snapshot().feeds` reports it (07 § 7.10 "the Data panel shows the connection state"). */
export interface FeedStatus {
  /** Data source name: the feed writes under `data.<source>`. */
  source: string;
  url: string;
  state: FeedState;
  /** Why the connection last closed or failed. */
  error?: string;
  /** Messages received. */
  received: number;
  /** Items rejected (outside the branch, unknown paths, type mismatches). */
  rejected: number;
  /** `write` messages sent (`sendWrites`). */
  sent: number;
}

/** One value a feed sent, waiting for phase 4. */
export interface FeedItem {
  /** Data document id of the feed. */
  readonly docId: string;
  readonly source: string;
  readonly path: string;
  /** Plain JSON as received; `null` clears the override. */
  readonly value: unknown;
}

/** What `FeedHub` needs from the player. */
export interface FeedHost {
  /** Traces and logs (Console) a connection change. */
  feedEvent(level: 'info' | 'warn', code: string, message: string, detail: FeedStatus): void;
  /** A warning about a feed's messages (traced as `warning`, mirrored to the Console). */
  feedWarning(path: string | null, code: string, message: string): void;
}

/** A `ws://` or `wss://` URL (02 § 2.13 `feed.url`) without a space or a backslash. */
const FEED_URL = /^wss?:\/\/[^\s\\]+$/i;

interface Feed {
  readonly docId: string;
  source: string;
  readonly url: string;
  sendWrites: boolean;
  status: FeedStatus;
  conn: FeedConnection | null;
  /** Paths rejected so far (one warning per path). */
  readonly warnedPaths: Set<string>;
  /** Kinds of invalid messages warned about. */
  readonly warnedKinds: Set<string>;
  /** Has been open at least once, or warned about a failed first connect. */
  reported: boolean;
  closed: boolean;
}

/** The feed settings of a data document, or null if it has no enabled feed. */
export function enabledFeedOf(
  doc: Readonly<Record<string, unknown>>,
): { url: string; sendWrites: boolean } | null {
  const feed = doc['feed'];
  if (!isPlainObject(feed) || feed['enabled'] !== true) return null;
  const url = feed['url'];
  if (typeof url !== 'string' || !FEED_URL.test(url)) return null;
  return { url, sendWrites: feed['sendWrites'] === true };
}

function statusCopy(s: FeedStatus): FeedStatus {
  const out: FeedStatus = {
    source: s.source,
    url: s.url,
    state: s.state,
    received: s.received,
    rejected: s.rejected,
    sent: s.sent,
  };
  if (s.error !== undefined) out.error = s.error;
  return out;
}

/** The feeds of one Play session. */
export class FeedHub {
  /** Feeds by data document id. */
  private readonly feeds = new Map<string, Feed>();
  private queue: FeedItem[] = [];

  constructor(private readonly host: FeedHost) {}

  /** True if any feed is configured. */
  get size(): number {
    return this.feeds.size;
  }

  /**
   * Opens, keeps or closes connections to match the data documents (mounted in `id` order; a
   * duplicate name is skipped, like `DataModel`). A feed keeps its connection while its URL stays
   * the same; `sendWrites` and the source name follow the document.
   */
  sync(docs: readonly Readonly<Record<string, unknown>>[], transport: FeedTransport | null): void {
    const wanted = new Map<string, { source: string; url: string; sendWrites: boolean }>();
    if (transport !== null) {
      const names = new Set<string>();
      const sorted = docs
        .filter((d) => typeof d['name'] === 'string' && typeof d['id'] === 'string')
        .slice()
        .sort((a, b) => ((a['id'] as string) < (b['id'] as string) ? -1 : 1));
      for (const d of sorted) {
        const name = d['name'] as string;
        if (names.has(name)) continue;
        names.add(name);
        const feed = enabledFeedOf(d);
        if (feed !== null) wanted.set(d['id'] as string, { source: name, ...feed });
      }
    }
    for (const [docId, f] of [...this.feeds]) {
      const w = wanted.get(docId);
      if (w === undefined || w.url !== f.url) this.closeFeed(f);
    }
    for (const [docId, w] of wanted) {
      const f = this.feeds.get(docId);
      if (f !== undefined) {
        f.source = w.source;
        f.status.source = w.source;
        f.sendWrites = w.sendWrites;
        continue;
      }
      if (transport !== null) this.openFeed(docId, w, transport);
    }
  }

  private openFeed(
    docId: string,
    w: { source: string; url: string; sendWrites: boolean },
    transport: FeedTransport,
  ): void {
    const feed: Feed = {
      docId,
      source: w.source,
      url: w.url,
      sendWrites: w.sendWrites,
      status: {
        source: w.source,
        url: w.url,
        state: 'connecting',
        received: 0,
        rejected: 0,
        sent: 0,
      },
      conn: null,
      warnedPaths: new Set(),
      warnedKinds: new Set(),
      reported: false,
      closed: false,
    };
    this.feeds.set(docId, feed);
    try {
      feed.conn = transport.connect(w.url, {
        message: (text) => this.onMessage(feed, text),
        state: (state, error) => this.onState(feed, state, error),
      });
    } catch (e) {
      this.onState(feed, 'closed', e instanceof Error ? e.message : String(e));
    }
  }

  private closeFeed(f: Feed): void {
    f.closed = true;
    this.feeds.delete(f.docId);
    this.queue = this.queue.filter((item) => item.docId !== f.docId);
    try {
      f.conn?.close();
    } catch {
      // Best effort.
    }
    f.conn = null;
  }

  private onState(f: Feed, state: FeedState, error: string | undefined): void {
    if (f.closed) return;
    const prev = f.status.state;
    f.status.state = state;
    if (state === 'open') delete f.status.error;
    else if (error !== undefined && error !== '') f.status.error = error;
    if (state === prev) return;
    const name = `Data feed "${f.source}" (${f.url})`;
    if (state === 'open') {
      f.reported = true;
      this.host.feedEvent('info', 'feed.open', `${name} connected`, statusCopy(f.status));
    } else if (state === 'closed' && (prev === 'open' || !f.reported)) {
      f.reported = true;
      const why = f.status.error !== undefined ? `: ${f.status.error}` : '';
      this.host.feedEvent(
        'warn',
        'feed.closed',
        prev === 'open'
          ? `${name} disconnected${why}; reconnecting`
          : `${name} could not connect${why}; retrying`,
        statusCopy(f.status),
      );
    }
  }

  private invalid(f: Feed, kind: string, message: string): void {
    if (f.warnedKinds.has(kind)) return;
    f.warnedKinds.add(kind);
    this.host.feedWarning(
      `data.${f.source}`,
      'feed.invalidMessage',
      `Data feed "${f.source}": ${message}`,
    );
  }

  private onMessage(f: Feed, text: string): void {
    if (f.closed) return;
    f.status.received++;
    let msg: unknown;
    try {
      msg = JSON.parse(text);
    } catch {
      this.invalid(f, 'json', 'a message is not JSON; ignored');
      return;
    }
    if (!isPlainObject(msg)) {
      this.invalid(f, 'shape', 'a message is not a JSON object; ignored');
      return;
    }
    const type = msg['type'];
    if (type === 'set') {
      this.push(f, msg);
      return;
    }
    if (type === 'batch') {
      const items = msg['items'];
      if (!Array.isArray(items)) {
        this.invalid(f, 'batch', 'a "batch" message has no "items" list; ignored');
        return;
      }
      for (const item of items) {
        if (isPlainObject(item)) this.push(f, item);
        else this.invalid(f, 'item', 'a batch item is not an object; ignored');
      }
      return;
    }
    this.invalid(
      f,
      `type:${String(type)}`,
      `messages of type ${JSON.stringify(type ?? null)} are not understood; ignored`,
    );
  }

  private push(f: Feed, item: Readonly<Record<string, unknown>>): void {
    const path = item['path'];
    if (typeof path !== 'string' || path === '') {
      this.invalid(f, 'path', 'an item has no "path"; ignored');
      return;
    }
    if (!Object.hasOwn(item, 'value')) {
      this.invalid(f, 'value', 'an item has no "value"; ignored');
      return;
    }
    this.queue.push({ docId: f.docId, source: f.source, path, value: item['value'] });
  }

  /** The items received since the last call, in arrival order (phase 4). */
  take(): FeedItem[] {
    if (this.queue.length === 0) return [];
    const out = this.queue;
    this.queue = [];
    return out;
  }

  /** Counts a rejected item and warns once per path (08 § 8.5). */
  reject(item: FeedItem, reason: string): void {
    const f = this.feeds.get(item.docId);
    if (f === undefined) return;
    f.status.rejected++;
    if (f.warnedPaths.has(item.path)) return;
    f.warnedPaths.add(item.path);
    this.host.feedWarning(
      item.path,
      'feed.rejected',
      `Data feed "${f.source}" sent ${item.path}: ${reason}; rejected`,
    );
  }

  /**
   * `setData` succeeded at `path` with `value` (the value after the write): feeds with
   * `sendWrites` whose branch holds the path get a `write` message.
   */
  write(path: string, value: Value): void {
    for (const f of this.feeds.values()) {
      if (!f.sendWrites || f.conn === null) continue;
      if (!path.startsWith(`data.${f.source}.`)) continue;
      let text: string;
      try {
        text = JSON.stringify({ type: 'write', path, value });
      } catch {
        continue;
      }
      try {
        f.conn.send(text);
        if (f.status.state === 'open') f.status.sent++;
      } catch {
        // The transport drops what it cannot send.
      }
    }
  }

  /** Every feed's status, by source name. */
  status(): FeedStatus[] {
    return [...this.feeds.values()]
      .map((f) => statusCopy(f.status))
      .sort((a, b) => (a.source < b.source ? -1 : a.source > b.source ? 1 : 0));
  }

  /** Closes every connection. */
  close(): void {
    for (const f of [...this.feeds.values()]) this.closeFeed(f);
    this.queue = [];
  }
}
