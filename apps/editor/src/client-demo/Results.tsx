/**
 * What clients sent back (07 § 7.25): each result above the list, and at each use case what they said
 * of it. The files stay where they are; nothing of them is saved in the project.
 */
import { MARK_TEXT, markCounts, resultDate, type DemoMark } from '@hmicraft/player';

import { useEffect, useRef } from 'react';

import type { OpenResult } from './demo-exporter';

/** What one client said of a use case. */
export interface Said {
  by: string;
  name: string;
  mark: DemoMark | null;
  comment?: string;
  picture?: string;
}

export const whoOf = ({ result }: OpenResult): string => result.by ?? 'No name';

/** What was said of each use case, by its id, for the results of this project. */
export function saidOf(results: readonly OpenResult[], project: string): Map<string, Said[]> {
  const out = new Map<string, Said[]>();
  for (const r of results) {
    if (r.result.demo.project !== project) continue;
    for (const { id, ...c } of r.result.cases) {
      if (c.mark === null && c.comment === undefined) continue;
      const picture = r.pictures.get(id);
      const said: Said = { ...c, by: whoOf(r), ...(picture === undefined ? {} : { picture }) };
      out.set(id, [...(out.get(id) ?? []), said]);
    }
  }
  return out;
}

/** `at`: the name of the use case that it stands at; a result may know it by another one. */
export function SaidList({ said, at }: { said: readonly Said[]; at?: string }) {
  return (
    <ul className="cd-said">
      {said.map((s, i) => (
        <li key={i}>
          {s.picture !== undefined && (
            <img src={s.picture} alt={`${s.name} as ${s.by} checked it`} />
          )}
          <div>
            <span className={s.mark === null ? 'cd-mark' : `cd-mark ${s.mark}`}>
              {s.mark === null ? 'Not checked' : MARK_TEXT[s.mark]}
            </span>{' '}
            {at === undefined ? (
              s.name
            ) : (
              <span className="muted">
                {s.by}
                {s.name !== at && `, as “${s.name}”`}
              </span>
            )}
            {s.comment !== undefined && <p>{s.comment}</p>}
          </div>
        </li>
      ))}
    </ul>
  );
}

/** One line for each result, with what the list has no place for. */
export function Results({
  results,
  project,
  listed,
  close,
}: {
  results: readonly OpenResult[];
  project: string;
  /** The use cases in the list. */
  listed: ReadonlySet<string>;
  close(result: OpenResult): void;
}) {
  const ref = useRef<HTMLElement>(null);
  const last = results.at(-1)?.file;
  useEffect(() => {
    // The list may be scrolled away from here. (jsdom has no layout.)
    if (last !== undefined) ref.current?.scrollIntoView?.({ block: 'nearest' });
  }, [last]);
  if (results.length === 0) return null;
  return (
    <section ref={ref} className="cd-results" aria-label="Results">
      {results.map((r) => {
        const { demo, at, comment, cases } = r.result;
        const other = demo.project !== project;
        const left = [...saidOf([r], demo.project)].filter(([id]) => other || !listed.has(id));
        const made = resultDate(demo.made ?? '');
        return (
          <div key={r.file} className="cd-result">
            <div className="cd-result-head">
              <strong>{whoOf(r)}</strong>
              <span>{markCounts(cases.map((c) => c.mark))}</span>
              <span className="muted" title={r.file}>
                {resultDate(at)}
                {made !== '' && `, for the demo of ${made}`}
              </span>
              <button
                type="button"
                className="icon-btn"
                aria-label={`Close the result of ${whoOf(r)}`}
                title="Close this result"
                onClick={() => close(r)}
              >
                ✕
              </button>
            </div>
            {comment !== undefined && <p>{comment}</p>}
            {left.length > 0 && (
              <>
                <p className="muted">
                  {other ? `From another project: ${demo.title}` : 'No longer in the list:'}
                </p>
                <SaidList said={left.flatMap(([, s]) => s)} />
              </>
            )}
          </div>
        );
      })}
    </section>
  );
}
