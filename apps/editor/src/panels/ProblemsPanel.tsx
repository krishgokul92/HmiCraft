/**
 * Problems panel (07 § 7.9): validation and lint results grouped by document. Clicking an entry
 * reveals its source (node, asset, string, token, data field, project setting or file); some
 * entries offer a quick fix.
 */
import type { Problem } from '@hmicraft/model';
import { useMemo, useState } from 'react';

import { useChat } from '../agent/chat/chat-store';
import { useEditor } from '../state/editor-store';

export interface ProblemsActions {
  /**
   * Shows the problem's source (07 § 7.9): a node, an asset, a string key, a token, a data
   * field, a project setting, or (no document) the unreadable file.
   */
  revealProblem(docId: string | undefined, nodeId: string | undefined, problem?: Problem): void;
  /** A quick fix for a problem, or null (07 § 7.9 "quick fix"). */
  quickFix(problem: Problem): QuickFixOffer | null;
  docLabel(docId: string | undefined, file: string | undefined): string;
}

/** A quick fix; `needsInput` fixes ask for an asset (from `choices`) or a name first. */
export interface QuickFixOffer {
  label: string;
  needsInput?: 'asset' | 'name';
  choices?: readonly { id: string; label: string }[];
  run(input?: string): boolean;
}

const ICON: Record<string, string> = { error: '✕', warning: '!', info: 'i' };

/** The fix button, or the asset picker / name field a fix asks for. */
function FixControl({ fix }: { fix: QuickFixOffer }) {
  const [asking, setAsking] = useState(false);
  const [name, setName] = useState('');
  const stop = (e: { stopPropagation(): void }) => e.stopPropagation();
  if (asking && fix.needsInput === 'asset') {
    return (
      <select
        className="fix-input"
        autoFocus
        aria-label="Asset to link"
        defaultValue=""
        onClick={stop}
        onBlur={() => setAsking(false)}
        onChange={(e) => {
          setAsking(false);
          if (e.target.value && !fix.run(e.target.value))
            useEditor.getState().toast('That asset could not be linked.', 'error');
        }}
      >
        <option value="" disabled>
          Pick an asset…
        </option>
        {(fix.choices ?? []).map((c) => (
          <option key={c.id} value={c.id}>
            {c.label}
          </option>
        ))}
      </select>
    );
  }
  if (asking && fix.needsInput === 'name') {
    return (
      <input
        className="fix-input"
        data-enter-only
        autoFocus
        aria-label="New name"
        placeholder="new name (blank = automatic)"
        value={name}
        onClick={stop}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => setAsking(false)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') setAsking(false);
          if (e.key === 'Enter') {
            if (fix.run(name)) setAsking(false);
            else useEditor.getState().toast(`"${name}" is not a valid name here.`, 'error');
          }
        }}
      />
    );
  }
  const noAssets = fix.needsInput === 'asset' && (fix.choices ?? []).length === 0;
  return (
    <button
      type="button"
      className="secondary small-btn"
      disabled={noAssets}
      title={noAssets ? 'No asset of a fitting kind; import one first.' : undefined}
      onClick={(e) => {
        e.stopPropagation();
        if (fix.needsInput) setAsking(true);
        else fix.run();
      }}
    >
      {fix.label}
    </button>
  );
}

export function ProblemsPanel({ actions }: { actions: ProblemsActions }) {
  const problems = useEditor((s) => s.problems);
  const [hideInfo, setHideInfo] = useState(true);

  const groups = useMemo(() => {
    const by = new Map<string, Problem[]>();
    for (const p of problems) {
      if (hideInfo && (p.severity as string) === 'info') continue;
      const key = p.docId ?? (p as { file?: string }).file ?? '';
      by.set(key, [...(by.get(key) ?? []), p]);
    }
    return [...by.entries()];
  }, [problems, hideInfo]);

  const infos = problems.filter((p) => (p.severity as string) === 'info').length;
  const real = problems.length - infos;

  return (
    <div className="problems-panel">
      {real > 0 && (
        <button
          type="button"
          className="secondary small-btn problems-claude"
          title="Writes a message in the Claude panel; nothing is sent until you press Send"
          onClick={() =>
            useChat
              .getState()
              .compose(
                'Fix the errors and warnings in this project. If one needs a decision from me, leave it and tell me.',
              )
          }
        >
          ✳ Fix with Claude
        </button>
      )}
      {infos > 0 && (
        <label className="toggle problems-filter">
          <input
            type="checkbox"
            checked={!hideInfo}
            onChange={(e) => setHideInfo(!e.target.checked)}
          />{' '}
          Show {infos} info
        </label>
      )}
      {groups.length === 0 && <p className="panel-empty">No problems.</p>}
      {groups.map(([doc, list]) => (
        <div key={doc} className="problem-group">
          <div className="problem-doc">
            {actions.docLabel(list[0]?.docId, (list[0] as { file?: string } | undefined)?.file)}
          </div>
          <ul className="problems">
            {list.map((p, i) => {
              const fix = actions.quickFix(p);
              return (
                <li
                  key={`${p.path}:${p.code}:${i}`}
                  className={`problem ${p.severity}`}
                  onClick={() => actions.revealProblem(p.docId, p.nodeId, p)}
                  title={`${p.code} at ${p.path || '/'}`}
                >
                  <span className="sev">{ICON[p.severity] ?? '!'}</span>
                  <div className="problem-body">
                    <span className="msg">{p.message}</span>
                    {fix ? (
                      <FixControl fix={fix} />
                    ) : (
                      <span className="where">{p.nodeId ?? ''}</span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}
