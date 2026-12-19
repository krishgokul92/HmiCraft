/**
 * Fitting the device screen into the player's viewport: letterboxed, aspect preserved, centered
 * on whole CSS pixels. Design px (the device profile's size, 05 § 5.17) map to viewport CSS px as
 * `view = design · scale + (x, y)`.
 */

export interface Fit {
  /** CSS px per design px. */
  scale: number;
  /** Top-left of the device screen in the viewport, CSS px (whole pixels). */
  x: number;
  y: number;
  /** Size of the device screen in the viewport, CSS px (whole pixels, at least 1). */
  width: number;
  height: number;
}

/** Fits a `deviceW`×`deviceH` screen into a `viewW`×`viewH` viewport. */
export function fitDevice(viewW: number, viewH: number, deviceW: number, deviceH: number): Fit {
  const dw = deviceW > 0 && Number.isFinite(deviceW) ? deviceW : 1;
  const dh = deviceH > 0 && Number.isFinite(deviceH) ? deviceH : 1;
  const vw = viewW > 0 && Number.isFinite(viewW) ? viewW : dw;
  const vh = viewH > 0 && Number.isFinite(viewH) ? viewH : dh;
  const scale = Math.min(vw / dw, vh / dh);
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

/** Viewport CSS px → root design px. */
export function viewToDesign(fit: Fit, x: number, y: number): [number, number] {
  return [(x - fit.x) / fit.scale, (y - fit.y) / fit.scale];
}

/** Root design px → viewport CSS px. */
export function designToView(fit: Fit, x: number, y: number): [number, number] {
  return [x * fit.scale + fit.x, y * fit.scale + fit.y];
}

/** True if a viewport point lies on the device screen (not on the letterbox bars). */
export function insideFit(fit: Fit, x: number, y: number): boolean {
  return x >= fit.x && y >= fit.y && x < fit.x + fit.width && y < fit.y + fit.height;
}

/** Largest `dt` of one step (05 § 5.3). */
export const MAX_DT_MS = 100;

/** Clamps a frame delta to [0, 100] ms (05 § 5.3); non-finite deltas become 0. */
export function clampDt(dtMs: number): number {
  return Number.isFinite(dtMs) ? Math.min(MAX_DT_MS, Math.max(0, dtMs)) : 0;
}

/** Wheel delta in CSS px: `deltaMode` 0 = pixels, 1 = lines (16 px), 2 = pages. */
export function wheelPixels(
  deltaMode: number,
  dx: number,
  dy: number,
  pageW: number,
  pageH: number,
): [number, number] {
  if (deltaMode === 1) return [dx * 16, dy * 16];
  if (deltaMode === 2) return [dx * pageW, dy * pageH];
  return [dx, dy];
}
