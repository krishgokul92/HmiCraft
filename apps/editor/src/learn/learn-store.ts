/**
 * Learn panel state (07 § 7.21): the lesson shown, and per lesson the open step, steps the user
 * marked done by hand, and whether Play has run since it started. Kept per user in localStorage
 * (like the other app-level choices), not in the project. `showSeq` asks the workbench to show
 * the panel.
 */
import { create } from 'zustand';

import { usePlay } from '../state/play-store';

const KEY = 'hmicraft.learn';
/** The tutorial every earlier version had; saved progress without a lesson belongs to it. */
const FIRST = 'first-screens';

interface Progress {
  current: number;
  manual: string[];
  played: boolean;
}

interface Saved extends Progress {
  lesson: string;
  /** Progress of the other lessons, by id. */
  others: Record<string, Progress>;
}

const fresh = (): Progress => ({ current: 0, manual: [], played: false });

function progressOf(v: unknown): Progress {
  const o = (typeof v === 'object' && v !== null ? v : {}) as Partial<Progress>;
  return {
    current: typeof o.current === 'number' && o.current >= 0 ? Math.floor(o.current) : 0,
    manual: Array.isArray(o.manual) ? o.manual.filter((s) => typeof s === 'string') : [],
    played: o.played === true,
  };
}

function load(): Saved {
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    const v = raw ? (JSON.parse(raw) as Partial<Saved>) : {};
    const others: Record<string, Progress> = {};
    if (typeof v.others === 'object' && v.others !== null) {
      for (const [id, p] of Object.entries(v.others)) others[id] = progressOf(p);
    }
    return {
      lesson: typeof v.lesson === 'string' && v.lesson !== '' ? v.lesson : FIRST,
      ...progressOf(v),
      others,
    };
  } catch {
    return { lesson: FIRST, ...fresh(), others: {} };
  }
}

function save(s: Saved): void {
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(s));
  } catch {
    // Storage full or unavailable: progress is simply not remembered.
  }
}

export interface LearnState extends Saved {
  /** Increments on every request to show the panel. */
  showSeq: number;
  show(): void;
  /** Shows a lesson where the user left it. */
  open(lesson: string): void;
  /** Starts a lesson over (its project is new): no step marked, Play not run. */
  start(lesson: string): void;
  select(index: number): void;
  /** Marks a step done by hand, or clears that mark. */
  toggleManual(id: string): void;
  markPlayed(): void;
  /** Starts the shown lesson over. */
  reset(): void;
}

export const useLearn = create<LearnState>()((set, get) => {
  const persist = () => {
    const { lesson, current, manual, played, others } = get();
    save({ lesson, current, manual, played, others });
  };
  /** Puts the shown lesson's progress away and shows `lesson` with `progress`. */
  const switchTo = (lesson: string, progress: Progress | undefined) => {
    const s = get();
    const others = {
      ...s.others,
      [s.lesson]: { current: s.current, manual: s.manual, played: s.played },
    };
    const next = progress ?? others[lesson] ?? fresh();
    delete others[lesson];
    set({ lesson, ...next, others });
    persist();
  };
  return {
    ...load(),
    showSeq: 0,
    show: () => set((s) => ({ showSeq: s.showSeq + 1 })),
    open: (lesson) => {
      if (lesson !== get().lesson) switchTo(lesson, undefined);
    },
    start: (lesson) => switchTo(lesson, fresh()),
    select: (index) => {
      set({ current: Math.max(0, Math.floor(index)) });
      persist();
    },
    toggleManual: (id) => {
      set((s) => ({
        manual: s.manual.includes(id) ? s.manual.filter((m) => m !== id) : [...s.manual, id],
      }));
      persist();
    },
    markPlayed: () => {
      if (get().played) return;
      set({ played: true });
      persist();
    },
    reset: () => {
      set(fresh());
      persist();
    },
  };
});

// Lessons ask for a run; note it whether or not the panel is on screen.
usePlay.subscribe((s) => {
  if (s.status !== 'stopped') useLearn.getState().markPlayed();
});
