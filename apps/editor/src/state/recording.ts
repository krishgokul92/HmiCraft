/**
 * Where prop edits are recorded, and the values they start from. The same edit can go to three
 * places:
 *
 * - With auto-key on (07 § 7.8): a key at the playhead of the animation shown in the Timeline.
 * - While a state is pinned (07 § 7.5): an override of that state. The params of an instance or a
 *   viewport are recorded the same way.
 * - Otherwise: the design itself.
 *
 * Whatever changes a value step by step (a drag, an arrow key, one stop of a gradient, one axis of
 * a position) starts from the value at that place. Starting from the design instead would take the
 * step before back.
 */
import { roundNumber } from '@hmicraft/model';

import { useEditor } from './editor-store';
import { useTimeline } from './timeline-store';

type DocData = Readonly<Record<string, unknown>>;

/** A pinned state: its group's name and the state's name. */
export interface Pin {
  group: string;
  state: string;
}

/** What is recorded now, see the file comment. Auto-key comes before the pinned state. */
export interface Recording {
  /** Auto-key: the animation, and the time at which edits become keys. */
  key: { animation: string; t: number } | null;
  /** The pinned state (with auto-key on it is still what the canvas shows). */
  state: { groupId: string; pin: Pin } | null;
}

/** A node as edits need it. */
interface EditedNode {
  id: string;
  props?: Readonly<Record<string, unknown>>;
}

/** The values that edits of a document's nodes start from. */
export interface EditStarts {
  /** Edits go to the design, not to a state or a key. */
  readonly inDesign: boolean;
  /** What an edit of the prop starts from; undefined = the prop's default. */
  value(node: EditedNode, prop: string): unknown;
  /**
   * What is stored for the prop where the edit goes; undefined = nothing. Writing it back takes
   * the edit back.
   */
  stored(node: EditedNode, prop: string): unknown;
}

/** Node id → name of the prop or param → value. */
type ByNode = ReadonlyMap<string, ReadonlyMap<string, unknown>>;

const NONE: ReadonlyMap<string, never> = new Map<string, never>();

const dataOf = (docId: string | null): DocData | undefined =>
  docId === null ? undefined : useEditor.getState().session?.store.getDoc(docId)?.data;

function pinnedState(
  data: DocData | undefined,
  pin: Pin,
): { groupId: string; overrides: unknown } | null {
  const groups = data?.['stateGroups'];
  const group = Array.isArray(groups)
    ? (groups as { id?: unknown; name?: unknown; states?: unknown }[]).find(
        (g) => g.name === pin.group,
      )
    : undefined;
  const state = Array.isArray(group?.states)
    ? (group.states as { name?: unknown; overrides?: unknown }[]).find((s) => s.name === pin.state)
    : undefined;
  return state && typeof group?.id === 'string'
    ? { groupId: group.id, overrides: state.overrides }
    : null;
}

function animationNamed(data: DocData | undefined, name: string): { tracks?: unknown } | undefined {
  const list = data?.['animations'];
  return Array.isArray(list)
    ? (list as { name?: unknown; tracks?: unknown }[]).find((a) => a.name === name)
    : undefined;
}

/**
 * What is recorded in a document, given its pinned state and, with auto-key on, the animation shown
 * and the playhead. A state or an animation that the document does not have records nothing.
 */
export function recording(
  data: DocData | undefined,
  now: { pin: Pin | null | undefined; animation: string | null; playhead: number },
): Recording {
  const state = now.pin ? pinnedState(data, now.pin) : null;
  return {
    // Key times are stored with 4 decimals (04 § 4.4).
    key:
      now.animation !== null && animationNamed(data, now.animation)
        ? { animation: now.animation, t: roundNumber(Math.max(0, now.playhead), 4) }
        : null,
    state: state && now.pin ? { groupId: state.groupId, pin: now.pin } : null,
  };
}

/** What is recorded in a document at this moment. */
export function recordingNow(docId: string): Recording {
  const tl = useTimeline.getState();
  return recording(dataOf(docId), {
    pin: useEditor.getState().pinned[docId],
    animation: tl.autoKey ? (tl.animation[docId] ?? null) : null,
    playhead: tl.playhead[docId] ?? 0,
  });
}

/**
 * What is recorded in a document, for the views: it follows the document, its pinned state,
 * auto-key and the playhead. While the Timeline plays its preview (`playing`) the playhead moves
 * with every frame: it is not followed, and `key.t` says nothing.
 */
export function useRecording(docId: string | null): { rec: Recording; playing: boolean } {
  useEditor((s) => s.session);
  useEditor((s) => s.revision);
  const pin = useEditor((s) => (docId === null ? undefined : s.pinned[docId]));
  const animation = useTimeline((s) =>
    s.autoKey && docId !== null ? (s.animation[docId] ?? null) : null,
  );
  const playhead = useTimeline((s) =>
    animation !== null && docId !== null && s.previewing?.docId !== docId
      ? (s.playhead[docId] ?? 0)
      : null,
  );
  return {
    rec: recording(dataOf(docId), { pin, animation, playhead: playhead ?? 0 }),
    playing: animation !== null && playhead === null,
  };
}

/** The props or params that a state overrides, by node. */
function overridesOf(data: DocData | undefined, pin: Pin, field: 'prop' | 'param'): ByNode {
  const list = pinnedState(data, pin)?.overrides;
  const out = new Map<string, Map<string, unknown>>();
  if (!Array.isArray(list)) return out;
  for (const o of list as Record<string, unknown>[]) {
    const node = o['target'];
    const name = o[field];
    if (typeof node !== 'string' || typeof name !== 'string') continue;
    let of = out.get(node);
    if (of === undefined) {
      of = new Map();
      out.set(node, of);
    }
    of.set(name, o['value']);
  }
  return out;
}

/** What an animation has for one node at one time. */
interface KeysAt {
  /** Prop → the value of its key at that time. */
  keys: Map<string, unknown>;
  /** Props with a track, with or without a key at that time. */
  tracks: Set<string>;
}

function keysAt(
  data: DocData | undefined,
  animation: string,
  t: number,
): ReadonlyMap<string, KeysAt> {
  const out = new Map<string, KeysAt>();
  const tracks = animationNamed(data, animation)?.tracks;
  if (!Array.isArray(tracks)) return out;
  for (const track of tracks as Record<string, unknown>[]) {
    const node = track['target'];
    const prop = track['prop'];
    if (typeof node !== 'string' || typeof prop !== 'string') continue;
    let of = out.get(node);
    if (of === undefined) {
      of = { keys: new Map(), tracks: new Set() };
      out.set(node, of);
    }
    of.tracks.add(prop);
    const key = Array.isArray(track['keys'])
      ? (track['keys'] as Record<string, unknown>[]).find(
          (k) => typeof k['t'] === 'number' && roundNumber(k['t'], 4) === t,
        )
      : undefined;
    if (key && Object.hasOwn(key, 'v')) of.keys.set(prop, key['v']);
  }
  return out;
}

const ownProp = (node: EditedNode, prop: string): unknown =>
  node.props && Object.hasOwn(node.props, prop) ? node.props[prop] : undefined;

/**
 * The values that edits recorded at `rec` start from. `shown` gives what the canvas shows for a
 * prop: with auto-key, that is where an edit between two keys starts.
 */
export function editStarts(
  data: DocData | undefined,
  rec: Recording,
  shown: (nodeId: string, prop: string) => unknown,
): EditStarts {
  // Read when first asked for: most views ask for a few props of one node.
  let overrides: ByNode | null = null;
  let keys: ReadonlyMap<string, KeysAt> | null = null;
  const inState = (id: string) => {
    overrides ??= rec.state ? overridesOf(data, rec.state.pin, 'prop') : NONE;
    return overrides.get(id);
  };
  const atPlayhead = (id: string) => {
    keys ??= rec.key ? keysAt(data, rec.key.animation, rec.key.t) : NONE;
    return keys.get(id);
  };
  return {
    inDesign: rec.key === null && rec.state === null,
    value(node, prop) {
      const at = atPlayhead(node.id);
      if (at?.keys.has(prop)) return at.keys.get(prop);
      if (at?.tracks.has(prop)) {
        const now = shown(node.id, prop);
        if (now !== undefined) return now;
      }
      const state = inState(node.id);
      return state?.has(prop) ? state.get(prop) : ownProp(node, prop);
    },
    stored(node, prop) {
      if (rec.key) return atPlayhead(node.id)?.keys.get(prop);
      if (rec.state) return inState(node.id)?.get(prop);
      return ownProp(node, prop);
    },
  };
}

/** The values that edits of a document start from at this moment, see `editStarts`. */
export function editStartsNow(
  docId: string,
  shown: (nodeId: string, prop: string) => unknown,
): EditStarts {
  return editStarts(dataOf(docId), recordingNow(docId), shown);
}

/**
 * The params that the pinned state of a document sets on a placed component or scene, or null
 * when no state is pinned: then its params are edited in the design.
 */
export function usePinnedParams(
  docId: string,
  nodeId: string,
): ReadonlyMap<string, unknown> | null {
  const { rec } = useRecording(docId);
  if (rec.state === null) return null;
  return overridesOf(dataOf(docId), rec.state.pin, 'param').get(nodeId) ?? NONE;
}
