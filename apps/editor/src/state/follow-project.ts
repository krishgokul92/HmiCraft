/**
 * What the views show follows the project when it changes in another way than through them: by
 * Undo and Redo, by Claude, in its files on disk.
 *
 * - The pinned state (07 § 7.5) and the animation on show (07 § 7.8) are kept by name. When that
 *   changes, the view goes on with the new one; when the document has nothing under it any more,
 *   the view shows the document itself. Otherwise it would say "Recording" while the edits go
 *   into the design.
 * - The tab of a document that is gone closes.
 */
import type { ProjectStore, StoreChange } from '@hmicraft/model';

import { useEditor } from './editor-store';
import { useTimeline } from './timeline-store';

type Json = Readonly<Record<string, unknown>>;

const list = (of: Json | undefined, key: string): readonly Json[] => {
  const v = of?.[key];
  return Array.isArray(v) ? (v as Json[]) : [];
};

/** A state or an animation. */
interface Named {
  readonly name?: unknown;
  readonly overrides?: unknown;
  readonly tracks?: unknown;
}

/** Which props a state sets, or an animation moves. */
const parts = (of: Named | undefined): string =>
  JSON.stringify(
    [of?.overrides, of?.tracks].map((l) =>
      Array.isArray(l) ? (l as Json[]).map((p) => [p['target'], p['prop'], p['param']]) : [],
    ),
  );

/**
 * What the state or animation `name` of the list `before` is called in the list `now`; null if it
 * is not there any more. They have no ids: one with a new name at the same place, for the same
 * props, is the same one.
 */
export function nameNow(
  name: string,
  before: readonly Named[],
  now: readonly Named[],
): string | null {
  if (now.some((x) => x.name === name)) return name;
  const at = before.findIndex((x) => x.name === name);
  const to = now[at]?.name;
  return typeof to === 'string' &&
    now.length === before.length &&
    !before.some((x) => x.name === to) &&
    parts(now[at]) === parts(before[at])
    ? to
    : null;
}

function followPin(docId: string, before: Json | undefined, now: Json | undefined): void {
  const pin = useEditor.getState().pinned[docId];
  if (pin === undefined) return;
  const groups = list(now, 'stateGroups');
  const old = list(before, 'stateGroups').find((g) => g['name'] === pin.group);
  const group =
    (old && groups.find((g) => g['id'] === old['id'])) ??
    groups.find((g) => g['name'] === pin.group);
  const name = group?.['name'];
  const state = nameNow(pin.state, list(old, 'states'), list(group, 'states'));
  if (name === pin.group && state === pin.state) return;
  useEditor
    .getState()
    .setPinned(docId, typeof name === 'string' && state !== null ? { group: name, state } : null);
}

function followAnimation(docId: string, before: Json | undefined, now: Json | undefined): void {
  const timeline = useTimeline.getState();
  const shown = timeline.animation[docId] ?? null;
  if (shown === null) return;
  const name = nameNow(shown, list(before, 'animations'), list(now, 'animations'));
  if (name === shown) return;
  const keys = timeline.selection[docId];
  timeline.setAnimation(docId, name);
  if (name !== null && keys !== undefined) timeline.select(docId, keys);
}

/** Keeps the pinned states, the animations on show and the open tabs with one project. */
export class ProjectFollower {
  /** The documents before the next change. */
  private readonly docs = new Map<string, Json>();

  constructor(private readonly store: ProjectStore) {
    for (const doc of store.listDocs()) this.docs.set(doc.id, doc.data);
  }

  /** The project has changed. */
  changed(change: StoreChange): void {
    for (const docId of change.docIds) {
      const before = this.docs.get(docId);
      const now = this.store.getDoc(docId)?.data;
      if (now === undefined) this.docs.delete(docId);
      else this.docs.set(docId, now);
      followPin(docId, before, now);
      followAnimation(docId, before, now);
      const ui = useEditor.getState();
      if (now === undefined && ui.openDocs.includes(docId)) ui.closeDoc(docId);
    }
  }
}
