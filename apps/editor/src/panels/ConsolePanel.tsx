/**
 * Console (07 § 7.15): timestamped events, trigger runs, actions, state changes, navigations,
 * warnings and errors from the running prototype. Filters by type and document; clicking an
 * entry selects the related node.
 */
import { useEffect, useRef, useState } from 'react';

import { useEditor } from '../state/editor-store';
import { usePlay, type ConsoleEntry, type ConsoleKind } from '../state/play-store';

const KINDS: readonly { kind: ConsoleKind | 'warn' | 'error'; label: string }[] = [
  { kind: 'error', label: 'Errors' },
  { kind: 'warn', label: 'Warnings' },
  { kind: 'log', label: 'Logs' },
  { kind: 'event', label: 'Events' },
  { kind: 'trigger', label: 'Triggers' },
  { kind: 'action', label: 'Actions' },
  { kind: 'state', label: 'States' },
  { kind: 'nav', label: 'Navigation' },
  { kind: 'data', label: 'Data' },
];

/** Most entries drawn at once (the Console keeps up to `CONSOLE_LIMIT`). */
export const RENDER_LIMIT = 500;

/** Which filter bucket an entry falls in: errors and warnings by level, the rest by kind. */
export function bucketOf(e: ConsoleEntry): ConsoleKind | 'warn' | 'error' {
  if (e.level === 'error') return 'error';
  if (e.level === 'warn') return 'warn';
  return e.kind === 'dropped' ? 'log' : e.kind;
}

/** `mm:ss.mmm` of virtual time. */
export function formatPlayTime(t: number): string {
  const ms = Math.max(0, Math.round(t));
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
}

export interface ConsoleActions {
  revealProblem(docId: string, nodeId: string | undefined): void;
  docLabel(docId: string | undefined, file: string | undefined): string;
}

export function ConsolePanel({ actions }: { actions: ConsoleActions }) {
  const entries = usePlay((s) => s.entries);
  const status = usePlay((s) => s.status);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(
    () => new Set(['event', 'trigger', 'action']),
  );
  const [doc, setDoc] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  const docs = [...new Set(entries.map((e) => e.docId).filter((d): d is string => !!d))].sort();
  const counts = new Map<string, number>();
  for (const e of entries) counts.set(bucketOf(e), (counts.get(bucketOf(e)) ?? 0) + 1);
  const matching = entries.filter(
    (e) => !hidden.has(bucketOf(e)) && (doc === '' || e.docId === doc),
  );
  // Drawing thousands of rows makes Play stutter; the newest ones are what matter.
  const shown = matching.length > RENDER_LIMIT ? matching.slice(-RENDER_LIMIT) : matching;

  // Follow new entries while scrolled to the bottom.
  useEffect(() => {
    const el = listRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [shown.length]);

  const toggle = (k: string) =>
    setHidden((h) => {
      const n = new Set(h);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  return (
    <div className="console-panel">
      <div className="panel-toolbar console-filters" role="toolbar" aria-label="Console filters">
        {KINDS.map((k) => (
          <button
            key={k.kind}
            type="button"
            className="console-chip"
            aria-pressed={!hidden.has(k.kind)}
            title={`${hidden.has(k.kind) ? 'Show' : 'Hide'} ${k.label.toLowerCase()}`}
            onClick={() => toggle(k.kind)}
          >
            {k.label}
            <span className="console-count">{counts.get(k.kind) ?? 0}</span>
          </button>
        ))}
        <select
          aria-label="Filter by document"
          value={doc}
          onChange={(e) => setDoc(e.target.value)}
        >
          <option value="">All documents</option>
          {docs.map((d) => (
            <option key={d} value={d}>
              {actions.docLabel(d, undefined)}
            </option>
          ))}
        </select>
        <span className="spacer" />
        <button
          type="button"
          className="secondary small-btn"
          onClick={() => usePlay.getState().clearConsole()}
        >
          Clear
        </button>
      </div>
      <div
        className="console-list"
        ref={listRef}
        role="log"
        aria-live="polite"
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollTop + el.clientHeight >= el.scrollHeight - 4;
        }}
      >
        {matching.length > shown.length && (
          <p className="muted console-more">
            {matching.length - shown.length} earlier entries not shown
          </p>
        )}
        {shown.length === 0 && (
          <p className="panel-empty">
            {status === 'stopped' ? 'Press Play (F5) to run the prototype.' : 'Nothing logged yet.'}
          </p>
        )}
        {shown.map((e) => (
          <div
            key={e.id}
            className={`console-entry ${bucketOf(e)}${e.docId ? ' clickable' : ''}`}
            onClick={() => {
              if (!e.docId) return;
              actions.revealProblem(e.docId, e.nodeId);
              useEditor.getState().setActiveDoc(e.docId);
            }}
          >
            <span className="console-time">{formatPlayTime(e.t)}</span>
            <span className="console-kind">{e.level ?? e.kind}</span>
            <span className="console-msg">{e.message}</span>
            {e.docId && (
              <span className="muted console-where">{actions.docLabel(e.docId, undefined)}</span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
