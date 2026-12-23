/**
 * Data feeds and the user's word (08 § 8.5): the question before a feed that came with the
 * project connects for the first time, and the addresses a deployed program will connect.
 */
import { enabledFeeds, type EnabledFeed } from '@hmicraft/model';

import { useEditor } from '../state/editor-store';
import { describeFeed, useFeedConsent, waitingFeeds } from './feed-consent';

function byAddress(feeds: readonly EnabledFeed[]): [string, EnabledFeed[]][] {
  const out = new Map<string, EnabledFeed[]>();
  for (const f of feeds) out.set(f.url, [...(out.get(f.url) ?? []), f]);
  return [...out];
}

const names = (feeds: readonly EnabledFeed[]): string =>
  feeds.map((f) => `data.${f.source}`).join(', ');

/** The feeds that wait, one line for each address; nothing when none does. */
export function FeedQuestion({ onLater }: { onLater?: () => void }) {
  const session = useEditor((s) => s.session);
  useEditor((s) => s.revision);
  useFeedConsent((s) => s.allowed);
  if (session === null) return null;
  const waiting = byAddress(waitingFeeds(session.store, session.root));
  if (waiting.length === 0) return null;
  return (
    <div className="feed-question" role="region" aria-label="Data feeds that wait for you">
      <div className="feed-question-list">
        {waiting.map(([url, feeds]) => {
          const { host, address, local } = describeFeed(url);
          return (
            <div key={url} className="feed-question-row">
              <div>
                <strong>
                  This project wants to connect to{' '}
                  {local ? 'a program on this computer' : host === '' ? 'another computer' : host}.
                </strong>
                <p>
                  {names(feeds)} would take values from <code>{address}</code>
                  {feeds.some((f) => f.sendWrites)
                    ? ', and send there what the prototype writes'
                    : ''}
                  . Allow it only if you know this address.
                </p>
              </div>
              <button
                type="button"
                className="primary"
                onClick={() => useFeedConsent.getState().allow(session.root, feeds)}
              >
                Allow
              </button>
            </div>
          );
        })}
      </div>
      {onLater !== undefined && (
        <button type="button" className="secondary" onClick={onLater}>
          Not now
        </button>
      )}
    </div>
  );
}

/** Under a "data feeds" option that is on: what the program connects, and what goes with it. */
export function FeedAddresses() {
  const session = useEditor((s) => s.session);
  if (session === null) return null;
  const feeds = byAddress(enabledFeeds(session.store));
  if (feeds.length === 0)
    return <p className="muted feed-addresses">No data feed of this project is enabled.</p>;
  return (
    <div className="muted feed-addresses">
      {feeds.map(([url, list]) => {
        const { address } = describeFeed(url);
        return (
          <p key={url}>
            {names(list)}: <code>{address}</code>
          </p>
        );
      })}
      {feeds.some(([url]) => describeFeed(url).address.includes('•••')) && (
        <p className="warn-text">
          An address holds a password. Everyone who gets this folder can read it.
        </p>
      )}
    </div>
  );
}
