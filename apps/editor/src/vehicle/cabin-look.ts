/**
 * How a cabin is lit and dressed (in-vehicle view, 07 § 7.15). Its light was calculated ahead, in layers without the colors of the materials (`tools/cabins`): a mood is a mix of them, and
 * a trim is another color.
 */
import type { LightLayer } from '@hmicraft/renderer-native';

import type { DisplayRole } from './panels';
import type { Places } from './places';
import type { Steering, Trim } from './cars';
import type { Ambient, Mood } from './vehicle-store';

export type Rgb = readonly [number, number, number];

interface Fit {
  width: number[];
  height: number[];
}

/** What `tools/cabins/app.py` writes about a cabin. */
export interface CabinInfo {
  /** Two or three wheels: a handlebar and no center screen, and the road below. Absent: a car. */
  kind?: 'cycle';
  /** Such a one with a roof and a bench. */
  roof?: boolean;
  seats: Record<string, Record<string, number[]>>;
  /** Where one looks from each seat at first. */
  look: Record<string, { to: number[]; fov: number }>;
  /** Visible areas its housings take, mm: smallest and largest. */
  fits: { cluster: Fit; center?: Fit };
  /** Visible areas its housings are modeled for, mm. */
  modeled: { cluster: number[]; center?: number[] };
  /**
   * Where things are for the average driver (`places.ts`), and how far the eyes can move, mm, and the
   * tilt of the cluster can change, degrees. Without `tilt` it lies flush in a cover.
   */
  numbers: Places & { reach: { ahead: number[]; below: number[]; tilt?: number[] } };
  /** The center screen lies in the console and stays there. */
  builtIn?: boolean;
  /** What gets larger with the steering wheel. */
  wheelParts?: string[];
  /** Groups whose brightness at night differs from the sedan's (`NIGHT_EYES`). */
  nightEyes: Record<string, number>;
  /** How much more of the evening light is seen in a dark cabin; 1: as calculated. */
  duskEyes: number;
  /** The same by day; absent: 1. Out in the open there is more light than the street picture has. */
  dayEyes?: number;
  /** How strongly shiny parts mirror the surroundings; absent: 1. */
  shine?: Record<Mood, number>;
  /** Sides of its light maps, px, where they differ from the usual ones. */
  maps?: Record<string, number>;
  /** By trim: the color of materials, `<group>.<material>`; `*.` stands for every group. */
  trims: Record<string, Record<string, string>>;
  displays: Record<string, { center: number[]; right: number[]; up: number[] }>;
  /** Pictograms for a cabin that is seen as it is, and in a mirror (right-hand drive). */
  marks: Record<Steering, string[]>;
  /** Materials that carry stored light, `<group>.<material>`. */
  materials: string[];
  /** By group and layer: the file, and what its white stands for. */
  light: Record<string, Record<string, { file: string; scale: number }>>;
}

/** What the cabin shows. */
export interface CabinState {
  cluster: { width: number; height: number; on: boolean };
  /** Null: no center screen. */
  center: { width: number; height: number; on: boolean } | null;
  steering: Steering;
  mood: Mood;
  ambient: Ambient;
  /** Null: a cabin that has no other colors. */
  trim: Trim | null;
  /** Where wheel and displays are, if not where they were measured. */
  places: Places | null;
  /** Mean color of the displays, linear; black for one that is off. */
  glow: Readonly<Record<DisplayRole, Rgb>>;
}

/** A model of one's own: it brings no layers of light. */
const isOwnInfo = (info: CabinInfo): boolean => Object.keys(info.light).length === 0;

export const toLinear = (s: number): number =>
  s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
const toSrgb = (l: number): number =>
  l <= 0.0031308 ? l * 12.92 : 1.055 * Math.min(1, l) ** (1 / 2.4) - 0.055;

export function hexOf(c: Rgb): string {
  const part = (v: number): string =>
    Math.round(Math.min(1, Math.max(0, toSrgb(v))) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${c.map(part).join('')}FF`.toUpperCase();
}

const linearOf = (hex: string): Rgb => {
  const n = parseInt(hex.slice(1, 7), 16);
  return [toLinear((n >> 16) / 255), toLinear(((n >> 8) & 255) / 255), toLinear((n & 255) / 255)];
};

const times = (c: Rgb, k: number): Rgb => [c[0] * k, c[1] * k, c[2] * k];

/** The light lines, brightest part 1, or null when they are off. */
export function ambientColor(ambient: Ambient, glow: CabinState['glow']): Rgb | null {
  if (ambient === 'off') return null;
  const c: Rgb =
    ambient === 'screens'
      ? [
          glow.center[0] + glow.cluster[0],
          glow.center[1] + glow.cluster[1],
          glow.center[2] + glow.cluster[2],
        ]
      : linearOf(ambient);
  if (!(Math.max(...c) > 1e-4)) return ambient === 'screens' ? [1, 0.95, 0.88] : null;
  // The mean of a whole screen is pale: the lines take its hue with less of the gray in it.
  const gray = ambient === 'screens' ? Math.min(...c) * 0.75 : 0;
  const pure: Rgb = [c[0] - gray, c[1] - gray, c[2] - gray];
  return times(pure, 1 / Math.max(...pure));
}

/** The light after sunset: brighter and less blue than it was calculated, as the eyes see it. */
const OUTSIDE_DUSK: Rgb = [1.86, 1.87, 1.68];
/** Light from outside on the wheel at night: the driver sits in its way. */
const OUTSIDE_NIGHT: Rgb = [0.8, 0.98, 1.3];
const WHEEL_BEHIND_DRIVER = 0.42;
/**
 * The eyes get used to the dark inside: how much brighter each group of surfaces is seen at night
 * than the light alone makes it. These are the numbers of the look that was agreed on.
 */
const NIGHT_EYES: Readonly<Record<string, number>> = {
  Body: 3.16,
  Cluster: 3.09,
  Wheel_: 30.2,
  With: 6.8,
  Without: 9,
  Center: 10.7,
};
/** Brightness of a white screen at night. */
const SCREEN = 0.672;
/** At dusk the eyes are used to more light: of the lines and screens they see this part. */
const DUSK_EYES = 0.3;

/** The layers of light, by their names in the files, and their colors in this state. */
export function lightLayers(info: CabinInfo, state: CabinState): Record<string, Rgb> {
  if (state.mood === 'day') {
    const day = info.dayEyes ?? 1;
    return { day: [day, day, day] };
  }
  const out: Record<string, Rgb> =
    state.mood === 'dusk' ? { dusk: OUTSIDE_DUSK } : { night: OUTSIDE_NIGHT };
  const lines = ambientColor(state.ambient, state.glow);
  if (lines !== null) out['ambient'] = times(lines, 2);
  const { cluster, center, glow } = state;
  // The light of the screens was calculated with the sizes the housings are modeled for.
  const part = (role: DisplayRole, d: { width: number; height: number }): number => {
    const [w = 1, h = 1] = info.modeled[role] ?? [];
    return (SCREEN * d.width * d.height) / (w * h);
  };
  out['glowIc'] = times(glow.cluster, part('cluster', cluster));
  if (center !== null) out['glowIvi'] = times(glow.center, part('center', center));
  return out;
}

/** The layers of one group of surfaces, as the engine adds them up. */
export function layersOf(
  info: CabinInfo,
  group: string,
  layers: Readonly<Record<string, Rgb>>,
  mood: Mood,
): (LightLayer & { file: string })[] {
  return Object.entries(layers).flatMap(([name, color]) => {
    const stored = info.light[group]?.[name];
    if (stored === undefined) return [];
    const shade = name === 'night' && group === 'Wheel_' ? WHEEL_BEHIND_DRIVER : 1;
    const eyes =
      (info.nightEyes[group] ?? NIGHT_EYES[group] ?? 1) * (mood === 'dusk' ? DUSK_EYES : 1);
    const seen = name === 'day' ? 1 : name === 'dusk' ? info.duskEyes : shade * eyes;
    return [
      { light: `${group}-${name}`, file: stored.file, color: times(color, stored.scale * seen) },
    ];
  });
}

/** What a mood changes besides the light. */
export const MOODS: Readonly<
  Record<Mood, { exposure: number; street: string; marks: string; mirror: string }>
> = {
  day: { exposure: 1.8, street: '#B8B8B8FF', marks: '#FFFFFFFF', mirror: '#9A9A9AFF' },
  dusk: { exposure: 3, street: '#B0B0B0FF', marks: '#B8B2ACFF', mirror: '#949494FF' },
  night: { exposure: 5, street: '#767676FF', marks: '#6A625CFF', mirror: '#646464FF' },
};

/** The light on a model of one's own, for which none was calculated ahead. */
export const OPEN_LIGHT: Readonly<
  Record<Mood, { around: number; sun: { from: Rgb; color: string; strength: number } }>
> = {
  day: { around: 0.25, sun: { from: [-42, -28, 0], color: '#FFF4E2FF', strength: 1.1 } },
  dusk: { around: 0.45, sun: { from: [-14, -30, 0], color: '#FFB98AFF', strength: 0.25 } },
  night: { around: 0.4, sun: { from: [-60, 20, 0], color: '#FFD9A8FF', strength: 0.02 } },
};

/** The light of a display on a model of one's own: its color, brightest part 1, and how strong it is. */
export function ownGlow(
  state: CabinState,
  role: DisplayRole,
): { color: string; intensity: number } | null {
  const size = role === 'cluster' ? state.cluster : state.center;
  const c = state.glow[role];
  const most = Math.max(...c);
  if (state.mood === 'day' || size === null || !size.on || !(most > 1e-4)) return null;
  const area = (size.width * size.height) / 1e6;
  return { color: hexOf(times(c, 1 / most)), intensity: Math.min(0.3, most * area * 0.8) };
}

/** How far the sides of the cluster's pocket follow its housing. */
const SIDE = 0.72;

/** Moves the corners of a housing to the size of its display; the bezel keeps its width. */
export function fitParts(
  prefix: 'Ic' | 'Ivi',
  size: { width: number; height: number },
  modeled: readonly number[],
  /** The cluster of a car lies in a pocket, whose sides follow a part of the way. */
  pocket = true,
): Record<string, unknown> {
  const w0 = (modeled[0] ?? 1) / 1000;
  const h0 = (modeled[1] ?? 1) / 1000;
  const w = size.width / 1000;
  const h = size.height / 1000;
  const dx = (w - w0) / 2;
  const dz = (h - h0) / 2;
  const out: Record<string, unknown> = {
    [`part.${prefix}TR.position`]: [dx, dz, 0],
    [`part.${prefix}TL.position`]: [-dx, dz, 0],
    [`part.${prefix}BL.position`]: [-dx, -dz, 0],
    [`part.${prefix}BR.position`]: [dx, -dz, 0],
    [`part.${prefix}Glass.scale`]: [w / w0, h / h0, 1],
    [`part.${prefix}Screen.visible`]: false,
  };
  if (prefix === 'Ic' && pocket) {
    out['part.IcR.position'] = [SIDE * dx, 0, 0];
    out['part.IcL.position'] = [-SIDE * dx, 0, 0];
  }
  return out;
}

/** The colors of a trim, for every material that has another one than the model. */
function trimColors(info: CabinInfo, trim: Trim | null): [string, string][] {
  return Object.entries((trim === null ? undefined : info.trims[trim]) ?? {}).flatMap(
    ([name, color]) =>
      name.startsWith('*')
        ? info.materials
            .filter((m) => m.endsWith(name.slice(1)))
            .map((m): [string, string] => [m, color])
        : [[name, color] as [string, string]],
  );
}

/** All props of the cabin's model in this state. */
export function cabinProps(info: CabinInfo, state: CabinState): Record<string, unknown> {
  if (isOwnInfo(info)) {
    // Nothing in it moves; its displays are openings while they run.
    return {
      castShadow: true,
      receiveShadow: true,
      'material.IcGlass.window': state.cluster.on,
      'material.IviGlass.window': state.center?.on === true,
    };
  }
  const mood = MOODS[state.mood];
  const lines = ambientColor(state.ambient, state.glow);
  const lit: Rgb =
    lines === null
      ? [0, 0, 0]
      : [lines[0] * 0.75 + 0.25, lines[1] * 0.75 + 0.25, lines[2] * 0.75 + 0.25];
  const line =
    state.mood === 'day'
      ? { color: '#FFFFFFFF', strength: 0.22 }
      : { color: hexOf(lit), strength: lines === null ? 0 : 1.1 };
  const props: Record<string, unknown> = {
    ...fitParts('Ic', state.cluster, info.modeled.cluster, info.kind !== 'cycle'),
    'part.WithCenter.visible': state.center !== null,
    'part.WithoutCenter.visible': state.center === null,
    'material.IcGlass.window': state.cluster.on,
    'material.Street.baseColorMap': `street-${state.mood}`,
    'material.Street.baseColor': mood.street,
    'material.Marks.baseColor': mood.marks,
  };
  for (const side of ['left', 'right'] as const) {
    for (const name of info.marks[side]) props[`part.${name}.visible`] = side === state.steering;
  }
  if (state.center !== null) {
    Object.assign(props, fitParts('Ivi', state.center, info.modeled.center ?? []));
    props['material.IviGlass.window'] = state.center.on;
  }
  if (info.kind === 'cycle') {
    props['material.Ground.baseColorMap'] = `ground-${state.mood}`;
    props['material.Ground.baseColor'] = mood.street;
    // A mirror throws back only a part of what falls on it.
    props['material.Mirrors.baseColorMap'] = `street-${state.mood}`;
    props['material.Mirrors.baseColor'] = mood.mirror;
  }
  for (const name of info.kind === 'cycle' ? [] : ['Body.Ambient', 'Cluster.Ambient']) {
    props[`material.${name}.emissive`] = line.color;
    props[`material.${name}.emissiveIntensity`] = line.strength;
  }
  for (const name of info.materials) {
    props[`material.${name}.emissiveMap`] = `light-${name.slice(0, name.indexOf('.'))}`;
  }
  for (const [name, color] of trimColors(info, state.trim)) {
    props[`material.${name}.emissive`] = color;
  }
  return props;
}
