/**
 * What the State map tab shows (07 § 7.22): whole project or one document, what is selected,
 * and its zoom per scope. The scope and "All components" are kept on this computer; the rest
 * lasts while the editor is open.
 */
import { create } from 'zustand';

import type { ViewState } from '../canvas/viewport';
import type { StateMapActions } from './map-actions';

/** Something selected on the map. */
export type MapSel =
  | { kind: 'doc'; docId: string }
  | { kind: 'group'; group: string }
  | { kind: 'state'; group: string; state: string }
  /** A rule of an automatic group; index -1 is "otherwise". */
  | { kind: 'rule'; group: string; index: number }
  | { kind: 'data'; path: string }
  | { kind: 'trigger'; trigger: string }
  /** An arrow or line: the scene edge's id. */
  | { kind: 'edge'; edge: string };

export type MapScope = 'project' | 'doc';

const SCOPE_KEY = 'hmicraft.stateMap.scope';
const ALL_KEY = 'hmicraft.stateMap.all';

function read(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    globalThis.localStorage?.setItem(key, value);
  } catch {
    // Kept until the editor closes.
  }
}

export interface StateMapUi {
  /** The map is the tab in front: the Inspector shows what is selected on it. */
  front: boolean;
  scope: MapScope;
  /** The document of the "This document" scope; null: the active document. */
  docId: string | null;
  selected: MapSel | null;
  /** Also components placed in many places, and components nothing links to. */
  showAll: boolean;
  /** Zoom and pan per scope (`project`, `doc:<id>`). */
  views: Readonly<Record<string, ViewState>>;
  /** What edits the project (the editor controller); null: the map is read only. */
  actions: StateMapActions | null;
  /** A group or state being named in place on the map (`state` absent: the group). */
  rename: { group: string; state?: string } | null;
  /** A new rule's condition gets the keyboard in the Inspector. */
  focusRule: boolean;
  /**
   * Where boxes were moved: `p:<box id>` on the whole-project map, `s:<group key>:<state>`
   * (from the frame's corner) in a document. Kept in `.hmicraft/state-map.json`.
   */
  places: Readonly<Record<string, { x: number; y: number }>>;
  setActions(actions: StateMapActions | null): void;
  setRename(rename: StateMapUi['rename']): void;
  setFocusRule(on: boolean): void;
  /** Loads the saved places of the open project. */
  loadPlaces(): Promise<void>;
  /** Keeps (or with null forgets) where a box was put. */
  setPlace(key: string, place: { x: number; y: number } | null): void;
  /** Forgets every place of a scope (`p:` or `s:<doc id>#`). */
  resetPlaces(prefix: string): void;
  setFront(front: boolean): void;
  setScope(scope: MapScope): void;
  /** Shows one document's states. */
  showDoc(docId: string): void;
  /** The "This document" scope follows the active document. */
  followDoc(docId: string | null): void;
  select(sel: MapSel | null): void;
  setShowAll(on: boolean): void;
  setView(key: string, view: ViewState): void;
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;

/** Saves the places a moment after the last move. */
function savePlaces(actions: StateMapActions | null, places: StateMapUi['places']): void {
  if (actions === null) return;
  if (saveTimer !== null) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    actions.writeMapPlaces({ format: 'hmicraft.stateMap', formatVersion: 1, places });
  }, 400);
}

function isPlace(v: unknown): v is { x: number; y: number } {
  return (
    typeof v === 'object' &&
    v !== null &&
    typeof (v as { x?: unknown }).x === 'number' &&
    typeof (v as { y?: unknown }).y === 'number'
  );
}

export const useStateMap = create<StateMapUi>()((set, get) => ({
  actions: null,
  rename: null,
  focusRule: false,
  places: {},
  // Without actions the project is closed: the next one starts with a map of its own.
  setActions: (actions) =>
    set({
      actions,
      places: {},
      ...(actions === null
        ? { views: {}, docId: null, selected: null, rename: null, front: false }
        : {}),
    }),
  setRename: (rename) => set({ rename }),
  setFocusRule: (focusRule) => set({ focusRule }),
  loadPlaces: async () => {
    const actions = get().actions;
    if (actions === null) return;
    const data = (await actions.readMapPlaces()) as { places?: unknown } | null;
    const places: Record<string, { x: number; y: number }> = {};
    if (data !== null && typeof data === 'object' && typeof data.places === 'object' && data.places)
      for (const [k, v] of Object.entries(data.places))
        if (isPlace(v)) places[k] = { x: v.x, y: v.y };
    if (get().actions === actions) set({ places });
  },
  setPlace: (key, place) => {
    const places = { ...get().places };
    if (place === null) delete places[key];
    else places[key] = { x: Math.round(place.x), y: Math.round(place.y) };
    set({ places });
    savePlaces(get().actions, places);
  },
  resetPlaces: (prefix) => {
    const places = Object.fromEntries(
      Object.entries(get().places).filter(([k]) => !k.startsWith(prefix)),
    );
    set({ places });
    savePlaces(get().actions, places);
  },
  front: false,
  scope: read(SCOPE_KEY) === 'doc' ? 'doc' : 'project',
  docId: null,
  selected: null,
  showAll: read(ALL_KEY) === 'on',
  views: {},
  setFront: (front) => set((s) => (s.front === front ? s : { front })),
  setScope: (scope) => {
    write(SCOPE_KEY, scope);
    set({ scope, selected: null });
  },
  showDoc: (docId) => {
    write(SCOPE_KEY, 'doc');
    set({ scope: 'doc', docId, selected: null });
  },
  followDoc: (docId) =>
    set((s) =>
      s.docId === docId ? s : { docId, selected: s.scope === 'doc' ? null : s.selected },
    ),
  select: (selected) => set({ selected }),
  setShowAll: (showAll) => {
    write(ALL_KEY, showAll ? 'on' : 'off');
    set({ showAll });
  },
  setView: (key, view) => set((s) => ({ views: { ...s.views, [key]: view } })),
}));

/** Key of a scope's zoom and pan. */
export function viewKey(scope: MapScope, docId: string | null): string {
  return scope === 'project' ? 'project' : `doc:${docId ?? ''}`;
}
