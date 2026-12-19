/**
 * Edit → History (07 § 7.17, P1): the project's undo history, oldest first. Entries after the
 * current position (undone, redoable) are dimmed. Clicking an entry undoes or redoes to the
 * state right after it; the first row is the state before every listed entry. Uses the store's
 * one undo stack (no persistence of its own); the list follows every change.
 */
import { useEffect, useRef, type KeyboardEvent } from 'react';
import type { HistoryView, ProjectStore } from '@hmicraft/model';

import { useEditor } from '../state/editor-store';
import './history.css';

/** Short names of the documents an entry touched. */
function docNames(store: ProjectStore, ids: readonly string[]): string {
  const names = ids.map((id) => {
    const name = store.getDoc(id)?.data.name;
    return typeof name === 'string' ? name : id;
  });
  return names.length > 3
    ? `${names.slice(0, 3).join(', ')} +${names.length - 3}`
    : names.join(', ');
}

export function HistoryPanel() {
  const session = useEditor((s) => s.session);
  useEditor((s) => s.revision);
  const listRef = useRef<HTMLOListElement>(null);
  const store = session?.store;
  const view: HistoryView = store?.history() ?? { entries: [], applied: 0, trimmed: false };

  // Keep the current position in view.
  useEffect(() => {
    const current = listRef.current?.querySelector<HTMLElement>('[aria-current="step"]');
    current?.scrollIntoView?.({ block: 'nearest' });
  }, [view.applied, view.entries.length]);

  if (!store) return <p className="panel-empty">No project open.</p>;
  const revert = (applied: number) => {
    if (applied !== view.applied) store.revertTo(applied);
  };
  const onKey = (e: KeyboardEvent<HTMLOListElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return;
    const buttons = [...(listRef.current?.querySelectorAll('button') ?? [])];
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? buttons.length - 1
          : Math.max(0, Math.min(buttons.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)));
    buttons[next]?.focus();
    e.preventDefault();
  };

  const rows = [
    {
      applied: 0,
      label: view.trimmed ? 'Oldest kept state' : 'Opened project',
      docs: '',
    },
    ...view.entries.map((e, i) => ({
      applied: i + 1,
      label: e.label,
      docs: docNames(store, e.docIds),
    })),
  ];
  return (
    <div className="history-panel">
      <div className="panel-toolbar" role="toolbar" aria-label="History">
        <span className="muted">
          {view.entries.length === 0
            ? 'No edits yet'
            : `${view.applied} of ${view.entries.length} applied`}
        </span>
        <span className="spacer" />
        <button
          type="button"
          className="secondary small-btn"
          disabled={store.readOnly || !store.canUndo()}
          onClick={() => store.undo()}
          title="Undo (Ctrl+Z)"
        >
          ↶ Undo
        </button>
        <button
          type="button"
          className="secondary small-btn"
          disabled={store.readOnly || !store.canRedo()}
          onClick={() => store.redo()}
          title="Redo (Ctrl+Shift+Z)"
        >
          ↷ Redo
        </button>
      </div>
      {view.entries.length === 0 && (
        <p className="panel-empty">
          Every change you make is listed here. Click an entry to go back to the state right after
          it.
        </p>
      )}
      <ol className="history-list" ref={listRef} aria-label="Undo history" onKeyDown={onKey}>
        {rows.map((r) => {
          const current = r.applied === view.applied;
          const undone = r.applied > view.applied;
          return (
            <li key={r.applied}>
              <button
                type="button"
                className={`history-row${current ? ' current' : ''}${undone ? ' undone' : ''}`}
                aria-current={current ? 'step' : undefined}
                disabled={store.readOnly}
                title={
                  current ? 'The current state' : undone ? 'Redo up to here' : 'Undo back to here'
                }
                onClick={() => revert(r.applied)}
              >
                <span className="history-label">{r.label}</span>
                {r.docs !== '' && <span className="history-docs muted">{r.docs}</span>}
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
