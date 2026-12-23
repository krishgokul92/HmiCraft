/**
 * External data feeds of a project (P1, 02 § 2.13 `feed`, 08 § 8.5), for the editor:
 *
 * - `enabledFeeds` / `enabledFeedUrls`: what Play connects to, and the URLs the Play page's CSP
 *   lists in `connect-src` (09 § 9.7);
 * - `loopbackFeeds`: enabled feeds whose URL is the device itself (`127.0.0.1`, `localhost`,
 *   `[::1]`…). In on-device preview such a URL means the device, not the editor's machine, so the
 *   editor warns while devices are connected (08 § 8.5).
 *
 * Like the player, only data documents mounted under their name count (the first by id of a
 * duplicated name), and only `ws://`/`wss://` URLs.
 */
import { isJsonObject } from './json';
import type { DocId, ProjectSnapshot } from './types';

/** An enabled feed of a data source. */
export interface EnabledFeed {
  docId: DocId;
  /** Data source name (`data.<source>`). */
  source: string;
  url: string;
  sendWrites: boolean;
}

/**
 * True for the address of a feed: `ws://` or `wss://`, and no space or backslash. A browser reads
 * a backslash as a slash, Windows as part of the name before an `@`: they would then call
 * different computers, and the user is asked about one of them.
 */
export const isFeedUrl = (url: string): boolean => /^wss?:\/\/[^\s\\]+$/i.test(url);

/**
 * The host of a `ws://`/`wss://` URL in lower case (IPv6 without brackets), or null if it has
 * none. Pure string parsing, so it works in every host (no `URL` needed).
 */
export function feedHost(url: string): string | null {
  const m = /^wss?:\/\/(?:[^@/?#]*@)?(\[[^\]]*\]|[^:/?#]*)/i.exec(url.trim());
  if (m === null) return null;
  let host = (m[1] ?? '').toLowerCase();
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  return host === '' ? null : host;
}

/**
 * True if a feed URL points at the machine it runs on: `localhost` (and `*.localhost`), any
 * `127.x.x.x`, `0.0.0.0`, `::1`, `::` or an IPv4-mapped loopback (`::ffff:127.0.0.1`).
 */
export function isLoopbackUrl(url: string): boolean {
  const host = feedHost(url);
  if (host === null) return false;
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host) || host === '0.0.0.0') return true;
  if (host === '::1' || host === '::' || host === '0:0:0:0:0:0:0:1') return true;
  const mapped = /^::ffff:(.+)$/.exec(host);
  return mapped !== null && /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(mapped[1] ?? '');
}

/** The enabled feeds of a project, by source name (02 § 2.13; off unless `enabled: true`). */
export function enabledFeeds(project: ProjectSnapshot): EnabledFeed[] {
  const names = new Set<string>();
  const out: EnabledFeed[] = [];
  const docs = [...project.listDocs('data')].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
  for (const doc of docs) {
    const name = doc.data['name'];
    if (typeof name !== 'string' || names.has(name)) continue;
    names.add(name);
    const feed = doc.data['feed'];
    if (!isJsonObject(feed) || feed['enabled'] !== true) continue;
    const url = feed['url'];
    if (typeof url !== 'string' || !isFeedUrl(url)) continue;
    out.push({ docId: doc.id, source: name, url, sendWrites: feed['sendWrites'] === true });
  }
  return out.sort((a, b) => (a.source < b.source ? -1 : a.source > b.source ? 1 : 0));
}

/** The distinct URLs of the enabled feeds, sorted: the Play page's `connect-src` (09 § 9.7). */
export function enabledFeedUrls(project: ProjectSnapshot): string[] {
  return [...new Set(enabledFeeds(project).map((f) => f.url))].sort();
}

/**
 * URLs of enabled feeds that use loopback (`isLoopbackUrl`), sorted and distinct. On-device
 * preview calls it to warn while devices are connected (08 § 8.5): on a device, `127.0.0.1` is
 * the device itself.
 */
export function loopbackFeeds(project: ProjectSnapshot): string[] {
  return enabledFeedUrls(project).filter(isLoopbackUrl);
}
