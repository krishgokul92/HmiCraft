/**
 * Pure helpers of the Timeline panel (07 § 7.8): time ↔ x mapping, ruler ticks, snapping (10 ms
 * grid, other keys, playhead), key hit testing, marquee selection, copy/paste offsets and value
 * scaling. No DOM, no React: everything here is unit-tested.
 */
import type { KeyRef } from '../state/timeline-store';
import type { Easing } from '../ui/easing-presets';

/** Snapping grid (07 § 7.8). */
export const GRID_MS = 10;
/** Distance within which a time snaps to another key or the playhead. */
export const SNAP_PX = 6;
/** Horizontal distance within which a pointer hits a key diamond. */
export const KEY_HIT_PX = 7;
/** x of t = 0 inside a lane, so a key at 0 is not clipped. */
export const LANE_PAD_PX = 10;
/** Free space after the end of the animation (or its last key). */
export const LANE_TAIL_PX = 80;
export const LABEL_WIDTH_PX = 180;
export const ROW_HEIGHT_PX = 22;
export const RULER_HEIGHT_PX = 22;

export const DEFAULT_PX_PER_MS = 0.2;
export const MIN_PX_PER_MS = 0.005;
export const MAX_PX_PER_MS = 2;

export const clampZoom = (pxPerMs: number): number =>
  Number.isFinite(pxPerMs)
    ? Math.min(MAX_PX_PER_MS, Math.max(MIN_PX_PER_MS, pxPerMs))
    : DEFAULT_PX_PER_MS;

/** x in lane px of time `t` ms. */
export const timeToX = (t: number, pxPerMs: number, origin = LANE_PAD_PX): number =>
  origin + t * pxPerMs;

/** Time in ms at lane x (not clamped). */
export const xToTime = (x: number, pxPerMs: number, origin = LANE_PAD_PX): number =>
  (x - origin) / pxPerMs;

/** Width of a lane that shows `endMs` plus a tail, and fills at least `minPx`. */
export function laneWidth(endMs: number, pxPerMs: number, minPx = 0): number {
  return Math.max(minPx, Math.ceil(timeToX(Math.max(0, endMs), pxPerMs) + LANE_TAIL_PX));
}

/** The zoom that fits `durationMs` into `widthPx` of lane. */
export function fitZoom(durationMs: number, widthPx: number): number {
  if (!(durationMs > 0) || !(widthPx > LANE_PAD_PX + LANE_TAIL_PX)) return DEFAULT_PX_PER_MS;
  return clampZoom((widthPx - LANE_PAD_PX - LANE_TAIL_PX) / durationMs);
}

/**
 * Zooms by `factor` keeping the time under `anchorX` (px from the visible lane's left edge)
 * in place. Returns the new zoom and the scroll offset of the lane.
 */
export function zoomAt(
  pxPerMs: number,
  factor: number,
  anchorX: number,
  scrollLeft: number,
): { pxPerMs: number; scrollLeft: number } {
  const next = clampZoom(pxPerMs * factor);
  const t = xToTime(scrollLeft + anchorX, pxPerMs);
  return { pxPerMs: next, scrollLeft: Math.max(0, timeToX(t, next) - anchorX) };
}

// ---- ruler ------------------------------------------------------------------------------------

const NICE_STEPS = [
  10, 20, 50, 100, 200, 250, 500, 1000, 2000, 5000, 10_000, 15_000, 30_000, 60_000, 120_000,
  300_000, 600_000,
];

/** Major (labelled) and minor tick spacing in ms for a zoom level. */
export function tickStep(pxPerMs: number, minLabelPx = 64): { major: number; minor: number } {
  const major =
    NICE_STEPS.find((s) => s * pxPerMs >= minLabelPx) ?? NICE_STEPS[NICE_STEPS.length - 1]!;
  const lead = major / 10 ** Math.floor(Math.log10(major));
  const div = lead === 2 ? 4 : lead === 2.5 ? 5 : lead === 1.5 ? 3 : 5;
  return { major, minor: major / div };
}

/** A time label: `0`, `250ms`, `1s`, `1.25s`. */
export function formatMs(t: number): string {
  const r = Math.round(t);
  if (r === 0) return '0';
  if (Math.abs(r) < 1000) return `${r}ms`;
  return `${Math.round(r) / 1000}s`;
}

export interface Tick {
  t: number;
  major: boolean;
  /** Set on major ticks. */
  label?: string;
}

/** Ticks from `fromMs` to `toMs` (inclusive) for a zoom level, never before 0. */
export function rulerTicks(pxPerMs: number, fromMs: number, toMs: number, minLabelPx = 64): Tick[] {
  const { major, minor } = tickStep(pxPerMs, minLabelPx);
  const out: Tick[] = [];
  const start = Math.max(0, Math.floor(fromMs / minor) * minor);
  for (let t = start, i = 0; t <= toMs && i < 5000; t = start + ++i * minor) {
    const tt = Math.round(t * 1000) / 1000;
    const isMajor = Math.abs(tt / major - Math.round(tt / major)) < 1e-6;
    out.push(isMajor ? { t: tt, major: true, label: formatMs(tt) } : { t: tt, major: false });
  }
  return out;
}

// ---- snapping ---------------------------------------------------------------------------------

export type SnapKind = 'playhead' | 'key' | 'grid' | 'none';

export interface SnapOptions {
  pxPerMs: number;
  enabled?: boolean | undefined;
  /** Playhead time, a snap target. */
  playhead?: number | undefined;
  /** Other key times, snap targets. */
  keys?: readonly number[] | undefined;
  gridMs?: number | undefined;
  thresholdPx?: number | undefined;
}

/**
 * Snaps a time: to the playhead or another key when one is within `thresholdPx` (the playhead
 * wins ties), otherwise to the grid. Disabled snapping still rounds to whole ms. Never below 0.
 */
export function snapTime(t: number, opts: SnapOptions): { t: number; to: SnapKind } {
  if (opts.enabled === false) return { t: Math.max(0, Math.round(t)), to: 'none' };
  const limit = (opts.thresholdPx ?? SNAP_PX) / opts.pxPerMs;
  let best: { t: number; to: SnapKind; d: number } | null = null;
  const consider = (c: number, to: SnapKind) => {
    const d = Math.abs(c - t);
    if (d <= limit && (best === null || d < best.d)) best = { t: c, to, d };
  };
  if (opts.playhead !== undefined) consider(opts.playhead, 'playhead');
  for (const k of opts.keys ?? []) consider(k, 'key');
  const found = best as { t: number; to: SnapKind } | null;
  if (found) return { t: Math.max(0, found.t), to: found.to };
  const grid = opts.gridMs ?? GRID_MS;
  return { t: Math.max(0, Math.round(t / grid) * grid), to: 'grid' };
}

/**
 * Time offset of a key drag: the grabbed key (`anchorT`) snaps, the others follow, and no key
 * goes before 0 (`minT` is the earliest moving key).
 */
export function dragDelta(
  anchorT: number,
  rawDelta: number,
  minT: number,
  opts: SnapOptions,
): { delta: number; to: SnapKind } {
  const s = snapTime(anchorT + rawDelta, opts);
  let delta = s.t - anchorT;
  if (minT + delta < 0) return { delta: -minT, to: 'none' };
  delta = Math.round(delta * 1000) / 1000;
  return { delta, to: s.to };
}

// ---- hit testing and marquee ------------------------------------------------------------------

export interface KeyPoint<R> {
  ref: R;
  x: number;
  y: number;
}

/**
 * The key nearest to (x, y) horizontally, among keys whose box (±`rx`, ±`ry`) contains the
 * point; null if none.
 */
export function hitKey<R>(
  points: readonly KeyPoint<R>[],
  x: number,
  y: number,
  rx = KEY_HIT_PX,
  ry = ROW_HEIGHT_PX / 2,
): R | null {
  let best: KeyPoint<R> | null = null;
  for (const p of points) {
    const dx = Math.abs(p.x - x);
    if (dx > rx || Math.abs(p.y - y) > ry) continue;
    if (best === null || dx < Math.abs(best.x - x)) best = p;
  }
  return best ? best.ref : null;
}

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Normalized rectangle between two points. */
export function rectFrom(ax: number, ay: number, bx: number, by: number): Rect {
  return {
    x0: Math.min(ax, bx),
    y0: Math.min(ay, by),
    x1: Math.max(ax, bx),
    y1: Math.max(ay, by),
  };
}

/** Refs of the points inside a rectangle (edges included). */
export function pointsInRect<R>(points: readonly KeyPoint<R>[], r: Rect): R[] {
  return points
    .filter((p) => p.x >= r.x0 && p.x <= r.x1 && p.y >= r.y0 && p.y <= r.y1)
    .map((p) => p.ref);
}

// ---- key references and selection -------------------------------------------------------------

/** A stable string id of a key reference. */
export const keyId = (k: KeyRef): string => `${k.target}\u0000${k.prop}\u0000${k.t}`;

export const sameKey = (a: KeyRef, b: KeyRef): boolean =>
  a.target === b.target && a.prop === b.prop && a.t === b.t;

/** Removes duplicate references, keeping the first. */
export function uniqueKeys(keys: readonly KeyRef[]): KeyRef[] {
  const seen = new Set<string>();
  return keys.filter((k) => {
    const id = keyId(k);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

/**
 * Next selection after clicking `hits` (one key, or every key under a summary diamond):
 * `replace` selects just them; `add` adds them; `toggle` removes them if all are selected, else
 * adds them.
 */
export function updateSelection(
  current: readonly KeyRef[],
  hits: readonly KeyRef[],
  mode: 'replace' | 'add' | 'toggle',
): KeyRef[] {
  if (mode === 'replace') return uniqueKeys(hits);
  const ids = new Set(current.map(keyId));
  if (mode === 'toggle' && hits.length > 0 && hits.every((h) => ids.has(keyId(h)))) {
    const drop = new Set(hits.map(keyId));
    return current.filter((k) => !drop.has(keyId(k)));
  }
  return uniqueKeys([...current, ...hits]);
}

/**
 * Moves that shift keys by `delta` ms (never before 0), latest first when moving later and
 * earliest first when moving earlier, so applying them one by one never lands on a key that is
 * still to move.
 */
export function keyMoves(
  keys: readonly KeyRef[],
  delta: number,
): { target: string; prop: string; fromT: number; toT: number }[] {
  return uniqueKeys(keys)
    .map((k) => ({
      target: k.target,
      prop: k.prop,
      fromT: k.t,
      toT: Math.max(0, Math.round((k.t + delta) * 1000) / 1000),
    }))
    .sort((a, b) => (delta > 0 ? b.fromT - a.fromT : a.fromT - b.fromT));
}

// ---- copy and paste ---------------------------------------------------------------------------

export interface KeyValue {
  target: string;
  prop: string;
  t: number;
  v: unknown;
  easing?: Easing;
}

/** Copied key: time relative to the earliest copied key. */
export interface ClipKey {
  target: string;
  prop: string;
  dt: number;
  v: unknown;
  easing?: Easing;
}

/** Copies keys with times relative to the earliest one. */
export function copyKeys(keys: readonly KeyValue[]): ClipKey[] {
  if (keys.length === 0) return [];
  const t0 = Math.min(...keys.map((k) => k.t));
  return keys.map((k) => {
    const c: ClipKey = { target: k.target, prop: k.prop, dt: k.t - t0, v: structuredClone(k.v) };
    if (k.easing !== undefined) c.easing = structuredClone(k.easing);
    return c;
  });
}

/**
 * Keys to paste so the earliest lands on the playhead. With `retarget`, keys copied from a single
 * node go to that node instead.
 */
export function pasteKeys(
  clip: readonly ClipKey[],
  playhead: number,
  retarget?: string | null,
): KeyValue[] {
  const targets = new Set(clip.map((c) => c.target));
  const to = retarget && targets.size === 1 ? retarget : null;
  return clip.map((c) => {
    const k: KeyValue = {
      target: to ?? c.target,
      prop: c.prop,
      t: Math.max(0, Math.round(playhead + c.dt)),
      v: structuredClone(c.v),
    };
    if (c.easing !== undefined) k.easing = structuredClone(c.easing);
    return k;
  });
}

// ---- value scaling ----------------------------------------------------------------------------

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** A number or an array of numbers (vec2, vec3, corners, insets). */
export function isScalable(v: unknown): v is number | number[] {
  return isNum(v) || (Array.isArray(v) && v.length > 0 && v.every(isNum));
}

/**
 * `pivot + (v − pivot) × factor`, per component for arrays (`pivot` may be per component).
 * Integers round. Returns undefined for values that cannot be scaled.
 */
export function scaleValue(
  v: unknown,
  factor: number,
  pivot: number | readonly number[] = 0,
  integer = false,
): number | number[] | undefined {
  const one = (x: number, p: number) => {
    const r = p + (x - p) * factor;
    return integer ? Math.round(r) : Math.round(r * 1e6) / 1e6;
  };
  const pAt = (i: number) => (typeof pivot === 'number' ? pivot : (pivot[i] ?? 0));
  if (isNum(v)) return one(v, pAt(0));
  if (isScalable(v)) return (v as number[]).map((x, i) => one(x, pAt(i)));
  return undefined;
}

/** Mean of scalable values (per component for arrays of equal length), or null. */
export function meanValue(values: readonly unknown[]): number | number[] | null {
  if (values.length === 0 || !values.every(isScalable)) return null;
  if (values.every(isNum)) return values.reduce<number>((a, b) => a + b, 0) / values.length;
  const arrays = values.filter((v): v is number[] => Array.isArray(v));
  if (arrays.length !== values.length) return null;
  const n = arrays[0]!.length;
  if (!arrays.every((a) => a.length === n)) return null;
  return Array.from(
    { length: n },
    (_, i) => arrays.reduce((a, b) => a + (b[i] ?? 0), 0) / arrays.length,
  );
}
