/**
 * The findings of the in-vehicle view in the Problems list (07 § 7.9, § 7.15). They are collected while
 * the view runs, screen by screen, and stay after it: until the text they are about is changed.
 */
import type { Problem, ProjectStore } from '@hmicraft/model';
import { create } from 'zustand';

import { findNode, rootNode } from '../project/nodes';
import type { PathTarget } from '../play/node-path';
import type { Finding } from './seen';

interface Kept {
  problem: Problem;
  /** The text as it was looked at. */
  stamp: string;
}

interface FindingsState {
  /** The car and its displays that the findings are about, and the project. */
  about: { key: string; store: ProjectStore } | null;
  kept: Readonly<Record<string, Kept>>;
}

export const useFindings = create<FindingsState>()(() => ({ about: null, kept: {} }));

/** What decides how large a text is and what it is called. */
function stampOf(store: ProjectStore, docId: string, nodeId: string | undefined): string | null {
  const doc = store.getDoc(docId);
  if (doc === undefined) return null;
  if (nodeId === undefined) return '';
  const node = findNode(rootNode(doc), nodeId)?.node;
  if (node === undefined) return null;
  const { x, y, fontSize, scaleX, scaleY, text } = node.props ?? {};
  const token =
    typeof fontSize === 'object' && fontSize !== null && '$token' in fontSize
      ? store.listDocs('tokens').map((d) => {
          const tokens = d.data['tokens'];
          return typeof tokens === 'object' && tokens !== null
            ? (tokens as Record<string, unknown>)[String(fontSize.$token)]
            : undefined;
        })
      : null;
  return JSON.stringify([x, y, fontSize, scaleX, scaleY, text, token]);
}

const inOrder = (kept: Readonly<Record<string, Kept>>): string =>
  JSON.stringify(Object.entries(kept).sort(([a], [b]) => (a < b ? -1 : 1)));

/**
 * Takes what is seen now: `seen` are the paths of all texts that were looked at, so that one without
 * a finding any more loses its old ones.
 */
export function noteFindings(
  store: ProjectStore,
  key: string,
  seen: readonly string[],
  findings: readonly Finding[],
  where: (path: string) => PathTarget | null,
): void {
  const { about, kept } = useFindings.getState();
  const same = about !== null && about.key === key && about.store === store;
  const next: Record<string, Kept> = same ? { ...kept } : {};
  const nodeKey = (t: PathTarget): string => `${t.docId} ${t.nodeId ?? ''}`;
  for (const path of seen) {
    const at = where(path);
    if (at === null) continue;
    for (const code of ['vehicle.smallText', 'vehicle.coveredText'])
      delete next[`${nodeKey(at)} ${code}`];
  }
  for (const f of findings) {
    const at: PathTarget | null =
      f.path === '' ? { docId: store.listDocs('project')[0]?.id ?? '' } : where(f.path);
    if (at === null) continue;
    const id = f.path === '' ? `${f.code} ${f.label}` : `${nodeKey(at)} ${f.code}`;
    // Several instances of a component: the first one, which is the hardest to read.
    if (next[id] !== undefined) continue;
    const stamp = stampOf(store, at.docId, at.nodeId);
    if (stamp === null) continue;
    next[id] = {
      stamp,
      problem: {
        severity: 'info',
        code: f.code,
        message: f.message,
        docId: at.docId,
        path: f.path === '' ? '/settings/vehicleView' : '',
        ...(at.nodeId !== undefined ? { nodeId: at.nodeId } : {}),
      } as Problem,
    };
  }
  if (same && inOrder(next) === inOrder(kept)) return;
  useFindings.setState({ about: { key, store }, kept: next });
}

/** The findings that still hold for a project; `key`: of its car and displays now. */
export function vehicleProblems(store: ProjectStore, key: () => string): Problem[] {
  const { about, kept } = useFindings.getState();
  if (about?.store !== store || about.key !== key()) return [];
  return Object.values(kept)
    .filter(
      ({ problem: p, stamp }) =>
        p.docId !== undefined && stampOf(store, p.docId, p.nodeId) === stamp,
    )
    .map((k) => k.problem);
}
