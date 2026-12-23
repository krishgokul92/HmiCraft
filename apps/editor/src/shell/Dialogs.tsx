/**
 * Modal prompts about unsaved work (07 § 7.2): autosave recovery, files that changed on disk, and
 * closing; plus toasts.
 */
import { useEffect, useMemo, useState } from 'react';

import type { RecoveryCandidate } from '../project/session';
import { useEditor } from '../state/editor-store';
import { useCloseQuestion } from './close-question';
import { diffHunks, diffLines, diffStats, type DiffHunk } from './text-diff';
import './dialogs.css';

/** Lines of one compared document shown at most; the rest are counted. */
const MAX_DIFF_LINES = 2000;

/** Names shown at most before a list ends in "and n more". */
const MAX_NAMES = 8;

/** What Restore would do with a file, unless it just changes its content. */
function recoveryNote(r: RecoveryCandidate): string {
  const notes: string[] = [];
  if (r.text === null) notes.push('deleted');
  else if (r.from !== undefined) notes.push(`was ${r.from}`);
  else if (r.diskText === null) notes.push('new');
  if (r.newerOnDisk === true) notes.push('the file on disk is newer');
  return notes.join(', ');
}

/**
 * Autosave recovery (07 § 7.2): **Restore** (the ticked files) / **Discard** / **Compare** (P1).
 * Compare shows a unified diff of each autosaved document against its file on disk (− disk,
 * + autosave). A file that is newer than the autosave starts unticked.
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
  const [ticks, setTicks] = useState<ReadonlyMap<string, boolean>>(new Map());
  const ticked = (r: RecoveryCandidate): boolean => ticks.get(r.path) ?? r.newerOnDisk !== true;
  const diffs = useMemo(
    () => recovery.map((r) => (comparing ? diffLines(r.diskText ?? '', r.text ?? '') : null)),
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
            const note = recoveryNote(r);
            return (
              <li key={r.path}>
                <input
                  type="checkbox"
                  aria-label={`Restore ${r.path}`}
                  checked={ticked(r)}
                  onChange={(e) => setTicks(new Map(ticks).set(r.path, e.target.checked))}
                />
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
                {note !== '' && <span className="muted small">{note}</span>}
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
              candidate.text === null
                ? 'The document was deleted.'
                : candidate.diskText === null
                  ? 'There is no such file on disk: the whole document is new.'
                  : candidate.diskText === undefined
                    ? 'The file on disk could not be read: every line shows as new.'
                    : null
            }
          />
        )}
        <div className="modal-actions">
          <button
            type="button"
            disabled={!recovery.some(ticked)}
            onClick={() => onRestore(recovery.filter(ticked))}
          >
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

/**
 * A file that changed here and on disk (07 § 7.2 "External changes"). No save touches it before
 * the answer.
 */
export function ConflictDialog({
  onKeepMine,
  onTakeDisk,
  onLater,
}: {
  onKeepMine(path: string, diskText: string | null): void;
  onTakeDisk(path: string): void;
  onLater(path: string): void;
}) {
  const conflict = useEditor((s) => s.conflicts[0]);
  if (!conflict) return null;
  const { path, diskText, problem } = conflict;
  const deleted = diskText === null;
  return (
    <div className="modal-backdrop">
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="conflict-title">
        <h2 id="conflict-title">
          {problem !== null
            ? 'File on disk cannot be read'
            : deleted
              ? 'File deleted on disk'
              : 'File changed on disk'}
        </h2>
        {problem !== null ? (
          <p>
            HmiCraft cannot read <code>{path}</code> as it is on disk: {problem}. Repair the file in
            another program, or keep your version, which then replaces it.
          </p>
        ) : (
          <p>
            <code>{path}</code> was {deleted ? 'deleted' : 'changed'} outside HmiCraft, and it has
            unsaved changes here.
          </p>
        )}
        <p className="muted small">
          {deleted
            ? 'If you delete it here too, a copy of your version stays in .hmicraft/backup.'
            : 'A copy of the version you do not take stays in .hmicraft/backup.'}
        </p>
        <div className="modal-actions">
          <button type="button" onClick={() => onKeepMine(path, diskText)}>
            Keep mine
          </button>
          <button
            type="button"
            className="secondary"
            disabled={problem !== null}
            title={problem !== null ? 'The file on disk cannot be read' : undefined}
            onClick={() => onTakeDisk(path)}
          >
            {deleted ? 'Delete here too' : 'Take disk version'}
          </button>
          <button type="button" className="secondary" onClick={() => onLater(path)}>
            Decide later
          </button>
        </div>
      </div>
    </div>
  );
}

/** Closing a project or its window with unsaved changes (07 § 7.2 "Close"). */
export function CloseDialog() {
  const question = useCloseQuestion((s) => s.question);
  const answer = useCloseQuestion((s) => s.answer);
  const open = question !== null;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // The dialog behind this one stays as it is.
      e.stopImmediatePropagation();
      answer('cancel');
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, answer]);
  if (!question) return null;
  const { project, unsaved } = question;
  return (
    <div className="modal-backdrop">
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="close-title">
        <h2 id="close-title">Save changes to {project}?</h2>
        <p>Without saving, the changes to these are lost:</p>
        <ul className="unsaved-names">
          {unsaved.slice(0, MAX_NAMES).map((name, i) => (
            <li key={i}>{name}</li>
          ))}
          {unsaved.length > MAX_NAMES && <li>and {unsaved.length - MAX_NAMES} more</li>}
        </ul>
        <div className="modal-actions">
          <button type="button" autoFocus onClick={() => answer('save')}>
            Save
          </button>
          <button type="button" className="secondary" onClick={() => answer('discard')}>
            Don’t save
          </button>
          <button type="button" className="secondary" onClick={() => answer('cancel')}>
            Cancel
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
