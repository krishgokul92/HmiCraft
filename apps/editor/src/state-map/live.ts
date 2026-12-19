/**
 * The State map while the prototype plays (07 § 7.22, stage 3): the current state of every
 * group of every live instance, from Play's snapshots (08 § 8.3 `snapshot.states`, every 250 ms),
 * and the state changes between two snapshots, which the map flashes. "Hold" keeps the last
 * picture. Nothing here reaches the project.
 */
import { useMemo } from 'react';
import { create } from 'zustand';

import type { ProjectStore } from '@hmicraft/model';

import { instanceDocOf } from '../play/node-path';
import { usePlay } from '../state/play-store';

/** One live instance of a document and the state of each of its groups. */
export interface LiveInstance {
  docId: string;
  states: Readonly<Record<string, string>>;
}

/** A state change seen between two snapshots. */
export interface LiveStep {
  /** Increases with every change: it restarts the flash of an arrow taken again. */
  id: number;
  docId: string;
  group: string;
  from: string;
  to: string;
  /** `performance.now()` when it was seen. */
  at: number;
}

/** How long a change stays on the list (the map flashes it for less). */
export const STEP_MS = 3000;
const MAX_STEPS = 60;

interface MapLiveStore {
  /** By instance path (05 § 5.17). */
  instances: Readonly<Record<string, LiveInstance>>;
  steps: readonly LiveStep[];
  /** The picture is kept: snapshots are not taken in. */
  hold: boolean;
  update(instances: Readonly<Record<string, LiveInstance>>, now: number): void;
  setHold(on: boolean): void;
  clear(): void;
}

let nextStep = 1;

function sameInstances(
  a: Readonly<Record<string, LiveInstance>>,
  b: Readonly<Record<string, LiveInstance>>,
): boolean {
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  for (const k of ka) {
    const x = a[k]!;
    const y = b[k];
    if (y === undefined || x.docId !== y.docId) return false;
    const gx = Object.keys(x.states);
    if (gx.length !== Object.keys(y.states).length) return false;
    for (const g of gx) if (x.states[g] !== y.states[g]) return false;
  }
  return true;
}

export const useMapLive = create<MapLiveStore>()((set, get) => ({
  instances: {},
  steps: [],
  hold: false,
  update: (instances, now) => {
    const s = get();
    if (s.hold) return;
    const steps = s.steps.filter((x) => now - x.at < STEP_MS);
    for (const [path, inst] of Object.entries(instances)) {
      const before = s.instances[path];
      if (before === undefined || before.docId !== inst.docId) continue;
      for (const [group, to] of Object.entries(inst.states)) {
        const from = before.states[group];
        if (from !== undefined && from !== to)
          steps.push({ id: nextStep++, docId: inst.docId, group, from, to, at: now });
      }
    }
    const trimmed = steps.slice(-MAX_STEPS);
    const same = sameInstances(s.instances, instances);
    if (same && trimmed.length === s.steps.length) return;
    set(same ? { steps: trimmed } : { instances, steps: trimmed });
  },
  setHold: (hold) => set({ hold }),
  clear: () => set({ instances: {}, steps: [], hold: false }),
}));

/** The snapshot's `states`, by instance path, with the document of each instance. */
export function liveInstances(
  store: ProjectStore,
  states: Readonly<Record<string, Readonly<Record<string, string>>>>,
  overlayDoc: (overlayId: string) => string | undefined,
): Record<string, LiveInstance> {
  const out: Record<string, LiveInstance> = {};
  for (const [path, groups] of Object.entries(states)) {
    const docId = instanceDocOf(store, path, overlayDoc);
    if (docId !== null) out[path] = { docId, states: groups };
  }
  return out;
}

/** How many live instances of a document are in each state: doc → group → state → count. */
export type LiveCounts = ReadonlyMap<string, ReadonlyMap<string, ReadonlyMap<string, number>>>;

export function liveCounts(instances: Readonly<Record<string, LiveInstance>>): LiveCounts {
  const out = new Map<string, Map<string, Map<string, number>>>();
  for (const inst of Object.values(instances)) {
    const doc = out.get(inst.docId) ?? new Map<string, Map<string, number>>();
    out.set(inst.docId, doc);
    for (const [group, state] of Object.entries(inst.states)) {
      const g = doc.get(group) ?? new Map<string, number>();
      doc.set(group, g);
      g.set(state, (g.get(state) ?? 0) + 1);
    }
  }
  return out;
}

/** The live instances of each document (for "×3" when a component is placed three times). */
export function instanceCounts(
  instances: Readonly<Record<string, LiveInstance>>,
): ReadonlyMap<string, number> {
  const out = new Map<string, number>();
  for (const inst of Object.values(instances)) out.set(inst.docId, (out.get(inst.docId) ?? 0) + 1);
  return out;
}

/** What the map draws from a run. */
export interface PlayLive {
  /** A run is on and has reported states. */
  on: boolean;
  counts: LiveCounts;
  perDoc: ReadonlyMap<string, number>;
  /**
   * Recent changes, by arrow key: `<group key>|<from>><to>` and `<group key>|><to>`, with the
   * change's id (it restarts a flash) and the state it left.
   */
  flashes: ReadonlyMap<string, { id: number; from: string }>;
  hold: boolean;
  data: Readonly<Record<string, unknown>>;
}

export const NO_LIVE: PlayLive = {
  on: false,
  counts: new Map(),
  perDoc: new Map(),
  flashes: new Map(),
  hold: false,
  data: {},
};

/** The live picture while Play runs; NO_LIVE otherwise. */
export function usePlayLive(): PlayLive {
  const status = usePlay((s) => s.status);
  const data = usePlay((s) => s.liveData);
  const instances = useMapLive((s) => s.instances);
  const steps = useMapLive((s) => s.steps);
  const hold = useMapLive((s) => s.hold);
  return useMemo(() => {
    if (status === 'stopped' || Object.keys(instances).length === 0) return NO_LIVE;
    const flashes = new Map<string, { id: number; from: string }>();
    for (const s of steps) {
      const key = `${s.docId}#${s.group}`;
      flashes.set(`${key}|${s.from}>${s.to}`, { id: s.id, from: s.from });
      flashes.set(`${key}|>${s.to}`, { id: s.id, from: s.from });
    }
    return {
      on: true,
      counts: liveCounts(instances),
      perDoc: instanceCounts(instances),
      flashes,
      hold,
      data,
    };
  }, [status, data, instances, steps, hold]);
}
