/**
 * The in-vehicle view of Play (07 § 7.15): whether it is on and how one looks at it. The displays
 * belong to the project (`displays.ts`); the seat, the light and the trim belong to the person, and
 * are kept on this computer.
 */
import { create } from 'zustand';

import { CARS, carOf, VEHICLES, type Trim, type VehicleId } from './cars';

export type Seat = 'driver' | 'passenger';
export type Eyes = 'short' | 'average' | 'tall';
export type Mood = 'day' | 'dusk' | 'night';
/** The light lines: the color of the screens, a color of their own, or off. */
export type Ambient = 'screens' | 'off' | `#${string}`;
/** What typed-in places are measured from. */
export type MeasuredFrom = 'eyes' | 'seat';

export interface VehiclePrefs {
  on: boolean;
  /** Its settings are shown beside the stage. */
  panel: boolean;
  seat: Seat;
  eyes: Eyes;
  mood: Mood;
  ambient: Ambient;
  /** Each car has colors of its own; absent: those it starts with. */
  trims: Partial<Record<VehicleId, Trim>>;
  from: MeasuredFrom;
}

interface VehicleState extends VehiclePrefs {
  set(prefs: Partial<VehiclePrefs>): void;
}

const KEY = 'hmicraft.vehicleView';
const DEFAULTS: VehiclePrefs = {
  on: false,
  panel: true,
  seat: 'driver',
  eyes: 'average',
  mood: 'day',
  ambient: 'screens',
  trims: {},
  from: 'eyes',
};

const CHOICES: { [K in keyof VehiclePrefs]: (v: unknown) => boolean } = {
  on: (v) => typeof v === 'boolean',
  panel: (v) => typeof v === 'boolean',
  seat: (v) => v === 'driver' || v === 'passenger',
  eyes: (v) => v === 'short' || v === 'average' || v === 'tall',
  mood: (v) => v === 'day' || v === 'dusk' || v === 'night',
  ambient: (v) =>
    v === 'screens' || v === 'off' || (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)),
  from: (v) => v === 'eyes' || v === 'seat',
  trims: (v) =>
    typeof v === 'object' &&
    v !== null &&
    Object.entries(v).every(([car, trim]) => {
      const id = VEHICLES.find((x) => x === car);
      return id !== undefined && CARS[id].trims.includes(trim as Trim);
    }),
};

/** What was kept, without values this version does not know. */
export function readPrefs(text: string | null): VehiclePrefs {
  const out: Record<string, unknown> = { ...DEFAULTS };
  try {
    const kept: unknown = text === null ? null : JSON.parse(text);
    if (typeof kept === 'object' && kept !== null) {
      for (const [key, ok] of Object.entries(CHOICES)) {
        const v = (kept as Record<string, unknown>)[key];
        if (ok(v)) out[key] = v;
      }
    }
  } catch {
    // Damaged: the defaults.
  }
  return out as unknown as VehiclePrefs;
}

/** The colors of a car, as they were chosen. */
export const trimOf = (prefs: Pick<VehiclePrefs, 'trims'>, vehicle: VehicleId): Trim | null =>
  prefs.trims[vehicle] ?? carOf(vehicle).trims[0] ?? null;

function kept(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export const useVehicle = create<VehicleState>()((set, get) => ({
  ...readPrefs(kept()),
  set: (prefs) => {
    set(prefs);
    const { set: _, ...now } = get();
    try {
      localStorage.setItem(KEY, JSON.stringify(now));
    } catch {
      // Without storage the choice lasts until the window closes.
    }
  },
}));
