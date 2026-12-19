/**
 * Zoom and pan of the design canvas (07 § 7.3). The view maps design px to screen (CSS) px:
 * screen = design · scale + (x, y).
 */
import type { Rect, Vec2 } from './geometry';

export interface ViewState {
  scale: number;
  x: number;
  y: number;
}

export const MIN_SCALE = 0.1;
export const MAX_SCALE = 32;

/** Preset zoom levels for Ctrl+= / Ctrl+-. */
export const ZOOM_STEPS = [
  0.1, 0.125, 0.25, 0.333, 0.5, 0.667, 0.75, 1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32,
];

export function clampScale(s: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, s));
}

export function designToScreen(v: ViewState, p: Vec2): Vec2 {
  return [p[0] * v.scale + v.x, p[1] * v.scale + v.y];
}

export function screenToDesign(v: ViewState, p: Vec2): Vec2 {
  return [(p[0] - v.x) / v.scale, (p[1] - v.y) / v.scale];
}

/** Zooms to `newScale` keeping the design point under `screenPoint` fixed. */
export function zoomAt(v: ViewState, newScale: number, screenPoint: Vec2): ViewState {
  const s = clampScale(newScale);
  const d = screenToDesign(v, screenPoint);
  return { scale: s, x: screenPoint[0] - d[0] * s, y: screenPoint[1] - d[1] * s };
}

/** Wheel zoom: one notch (deltaY ±100) changes the scale by about 10 %. */
export function wheelZoom(v: ViewState, deltaY: number, screenPoint: Vec2): ViewState {
  const factor = Math.exp(-deltaY * 0.001);
  return zoomAt(v, v.scale * factor, screenPoint);
}

/** Next preset zoom level up (`dir` 1) or down (`dir` -1), centered on `screenPoint`. */
export function stepZoom(v: ViewState, dir: 1 | -1, screenPoint: Vec2): ViewState {
  const eps = 1e-6;
  const next =
    dir > 0
      ? (ZOOM_STEPS.find((s) => s > v.scale + eps) ?? MAX_SCALE)
      : ([...ZOOM_STEPS].reverse().find((s) => s < v.scale - eps) ?? MIN_SCALE);
  return zoomAt(v, next, screenPoint);
}

export function pan(v: ViewState, dx: number, dy: number): ViewState {
  return { ...v, x: v.x + dx, y: v.y + dy };
}

/** View that fits `content` (design px) into a viewport of `size` (screen px) with padding. */
export function fitView(
  content: Rect,
  size: { width: number; height: number },
  padding = 40,
): ViewState {
  const availW = Math.max(1, size.width - 2 * padding);
  const availH = Math.max(1, size.height - 2 * padding);
  const s = clampScale(
    Math.min(availW / Math.max(1, content.width), availH / Math.max(1, content.height)),
  );
  return {
    scale: s,
    x: (size.width - content.width * s) / 2 - content.x * s,
    y: (size.height - content.height * s) / 2 - content.y * s,
  };
}

/** View at `scale` centered on `content`. Used for 100 % (Ctrl+1). */
export function centerView(
  content: Rect,
  size: { width: number; height: number },
  scale: number,
): ViewState {
  const s = clampScale(scale);
  return {
    scale: s,
    x: (size.width - content.width * s) / 2 - content.x * s,
    y: (size.height - content.height * s) / 2 - content.y * s,
  };
}

/**
 * Ruler tick spacing in design px for the current zoom: a "nice" number (1, 2, 5 × 10ⁿ) so
 * labelled ticks are at least `minScreenGap` screen px apart.
 */
export function rulerStep(scale: number, minScreenGap = 60): number {
  const raw = minScreenGap / scale;
  const pow = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 5, 10]) {
    if (m * pow >= raw) return m * pow;
  }
  return 10 * pow;
}
