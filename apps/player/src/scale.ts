/**
 * Scale modes of the device page menu (08 § 8.4: "scale fit/fill/1:1").
 *
 * - `fit`: the whole device screen, letterboxed (the Play iframe always uses this).
 * - `fill`: the screen covers the viewport, cropped equally on both sides.
 * - `1:1`: one design px per CSS px, centered; cropped when larger than the viewport.
 *
 * In `fill` and `1:1` the device screen can be larger than the viewport. The canvas then only
 * covers the part that is visible (`visiblePart`), and the backend's view offset shifts the
 * design root, so a large design on a small phone does not need a huge canvas.
 */
import { fitDevice, type Fit } from './fit';

export type ScaleMode = 'fit' | 'fill' | '1:1';

export const SCALE_MODES: readonly ScaleMode[] = ['fit', 'fill', '1:1'];

export function isScaleMode(v: unknown): v is ScaleMode {
  return v === 'fit' || v === 'fill' || v === '1:1';
}

function positive(v: number, fallback: number): number {
  return v > 0 && Number.isFinite(v) ? v : fallback;
}

/** Places a `deviceW`×`deviceH` screen in a `viewW`×`viewH` viewport (CSS px, whole pixels). */
export function fitScaled(
  mode: ScaleMode,
  viewW: number,
  viewH: number,
  deviceW: number,
  deviceH: number,
): Fit {
  if (mode === 'fit') return fitDevice(viewW, viewH, deviceW, deviceH);
  const dw = positive(deviceW, 1);
  const dh = positive(deviceH, 1);
  const vw = positive(viewW, dw);
  const vh = positive(viewH, dh);
  const scale = mode === 'fill' ? Math.max(vw / dw, vh / dh) : 1;
  const width = Math.max(1, Math.round(dw * scale));
  const height = Math.max(1, Math.round(dh * scale));
  return {
    scale,
    x: Math.floor((vw - width) / 2),
    y: Math.floor((vh - height) / 2),
    width,
    height,
  };
}

/** A rectangle in viewport CSS px. */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The part of the device screen inside the viewport (at least 1×1 px). Equal to the screen's
 * own rectangle when it fits.
 */
export function visiblePart(fit: Fit, viewW: number, viewH: number): Rect {
  const vw = positive(viewW, fit.width);
  const vh = positive(viewH, fit.height);
  const x0 = Math.max(fit.x, 0);
  const y0 = Math.max(fit.y, 0);
  const x1 = Math.min(fit.x + fit.width, Math.max(x0 + 1, Math.round(vw)));
  const y1 = Math.min(fit.y + fit.height, Math.max(y0 + 1, Math.round(vh)));
  return { x: x0, y: y0, width: Math.max(1, x1 - x0), height: Math.max(1, y1 - y0) };
}
