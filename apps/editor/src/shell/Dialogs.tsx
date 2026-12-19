/** Modal prompts: autosave recovery and external-change conflicts (07 § 7.2), plus toasts. */
import { useMemo, useState } from 'react';

import type { RecoveryCandidate } from '../project/session';
import { useEditor } from '../state/editor-store';
import { diffHunks, diffLines, diffStats, type DiffHunk } from './text-diff';
import './dialogs.css';

/** Lines of one compared document shown at most; the rest are counted. */
const MAX_DIFF_LINES = 2000;

/**
 * Autosave recovery (07 § 7.2): **Restore** / **Discard** / **Compare** (P1). Compare shows a
 * unified diff of each autosaved document against its file on disk (− disk, + autosave).
 */
export function RecoveryDialog({
  onRestore,
  onDiscard,
}: {
  onRestore(c: readonly RecoveryCandidate[]): void;
  onDiscard(): void;
}) {
  const recovery = useEditor((s) => s.recovery);
  const [comparing, setComparing] = useState(false);
  const [shown, setShown] = useState(0);
  const diffs = useMemo(
    () => recovery.map((r) => (comparing ? diffLines(r.diskText ?? '', r.text) : null)),
    [recovery, comparing],
  );
  if (recovery.length === 0) return null;
  const when = new Date(Math.max(...recovery.map((r) => r.savedAtMs))).toLocaleString();
  const current = Math.min(shown, recovery.length - 1);
  const candidate = recovery[current]!;
  const lines = diffs[current] ?? null;
  return (
    <div className="modal-backdrop">
      <div
        className={`modal recovery${comparing ? ' comparing' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="recovery-title"
      >
        <h2 id="recovery-title">Restore unsaved changes?</h2>
        <p>HmiCraft found autosaved changes from {when} that were never saved to these files:</p>
        <ul className="recovery-files">
          {recovery.map((r, i) => {
            const stats = diffs[i] ? diffStats(diffs[i]) : null;
            return (
              <li key={r.path}>
                {comparing ? (
                  <button
                    type="button"
                    className={`link-btn${i === current ? ' active' : ''}`}
                    aria-pressed={i === current}
                    onClick={() => setShown(i)}
                  >
                    <code>{r.path}</code>
                  </button>
                ) : (
                  <code>{r.path}</code>
                )}
                {stats && (
                  <span className="diff-stats">
                    {' '}
                    <span className="diff-add">+{stats.added}</span>{' '}
                    <span className="diff-del">−{stats.deleted}</span>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
        {comparing && lines && (
          <DiffView
            path={candidate.path}
            hunks={diffHunks(lines)}
            note={
              candidate.diskText === null
                ? 'There is no such file on disk: the whole document is new.'
                : candidate.diskText === undefined
                  ? 'The file on disk could not be read: every line shows as new.'
                  : null
            }
          />
        )}
        <div className="modal-actions">
          <button type="button" onClick={() => onRestore(recovery)}>
            Restore
          </button>
          <button
            type="button"
            className="secondary"
            aria-pressed={comparing}
            onClick={() => setComparing(!comparing)}
          >
            {comparing ? 'Hide comparison' : 'Compare'}
          </button>
          <button type="button" className="secondary" onClick={onDiscard}>
            Discard
          </button>
        </div>
      </div>
    </div>
  );
}

/** A unified diff: hunk headers, then lines with their old/new numbers. */
function DiffView({
  path,
  hunks,
  note,
}: {
  path: string;
  hunks: readonly DiffHunk[];
  note: string | null;
}) {
  const total = hunks.reduce((n, h) => n + h.lines.length, 0);
  // The first MAX_DIFF_LINES lines, hunk by hunk.
  const visible: { hunk: DiffHunk; rows: DiffHunk['lines'] }[] = [];
  let budget = MAX_DIFF_LINES;
  for (const hunk of hunks) {
    if (budget <= 0) break;
    const rows = hunk.lines.slice(0, budget);
    budget -= rows.length;
    visible.push({ hunk, rows });
  }
  return (
    <div className="diff-view" role="region" aria-label={`Changes in ${path}`}>
      <p className="muted small">
        <span className="diff-del">− on disk</span> · <span className="diff-add">+ autosaved</span>
        {note ? ` · ${note}` : ''}
      </p>
      {hunks.length === 0 ? (
        <p className="muted">No line differs (only line endings or whitespace at the end).</p>
      ) : (
        <table className="diff-table">
          <tbody>
            {visible.map(({ hunk: h, rows }, hi) => {
              return [
                <tr key={`h${hi}`} className="diff-hunk">
                  <td colSpan={3}>
                    @@ −{h.oldStart},{h.oldLines} +{h.newStart},{h.newLines} @@
                  </td>
                </tr>,
                ...rows.map((l, li) => (
                  <tr key={`${hi}:${li}`} className={`diff-${l.kind}`}>
                    <td className="diff-no">{l.oldNo ?? ''}</td>
                    <td className="diff-no">{l.newNo ?? ''}</td>
                    <td className="diff-text">
                      {l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '} {l.text}
                    </td>
                  </tr>
                )),
              ];
            })}
          </tbody>
        </table>
      )}
      {total > MAX_DIFF_LINES && (
        <p className="muted small">…and {total - MAX_DIFF_LINES} more lines.</p>
      )}
    </div>
  );
}

export function ConflictDialog({
  onKeepMine,
  onTakeDisk,
}: {
  onKeepMine(path: string, diskText: string | null): void;
  onTakeDisk(path: string): void;
}) {
  const conflict = useEditor((s) => s.conflicts[0]);
  if (!conflict) return null;
  return (
    <div className="modal-backdrop">
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="conflict-title">
        <h2 id="conflict-title">File changed on disk</h2>
        <p>
          <code>{conflict.path}</code> was {conflict.diskText === null ? 'deleted' : 'changed'}{' '}
          outside HmiCraft, and it has unsaved changes here.
        </p>
        <div className="modal-actions">
          <button type="button" onClick={() => onKeepMine(conflict.path, conflict.diskText)}>
            Keep mine
          </button>
          <button type="button" className="secondary" onClick={() => onTakeDisk(conflict.path)}>
            Take disk version
          </button>
        </div>
      </div>
    </div>
  );
}

export function Toasts() {
  const toasts = useEditor((s) => s.toasts);
  const dismiss = useEditor((s) => s.dismissToast);
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`} onClick={() => dismiss(t.id)}>
          {t.text}
        </div>
      ))}
    </div>
  );
}
