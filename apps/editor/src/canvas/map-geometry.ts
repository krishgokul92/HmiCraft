/**
 * The minimap of an infinite canvas (07 § 7.3, § 7.22): everything on the canvas, small, with a
 * frame around the part the view shows. Pure geometry in the canvas's own units: design px on the
 * design canvas, map units on the State map.
 */
import type { Rect, Vec2 } from './geometry';
import { screenToDesign, wheelZoom, type ViewState } from './viewport';

/** The map's widest and tallest, CSS px. */
export const MAP_WIDTH = 232;
export const MAP_HEIGHT = 150;
/** A canvas smaller than this has no room for a map: it would cover what it shows. */
export const MAP_ROOM = { width: 380, height: 260 };
/** The map's width to height stays within these, so a very tall or wide canvas still gets a map. */
const MIN_RATIO = 0.75;
const MAX_RATIO = 3;
/** Room around everything, as a part of the longer side. */
const MARGIN = 0.04;

export interface Size {
  width: number;
  height: number;
}

/** The part of the canvas the map shows, and the map's size in CSS px. */
export interface MapFrame {
  world: Rect;
  width: number;
  height: number;
}

/** The visible part of the canvas, in canvas units. */
export function visibleRect(view: ViewState, size: Size): Rect {
  const [x0, y0] = screenToDesign(view, [0, 0]);
  const [x1, y1] = screenToDesign(view, [size.width, size.height]);
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

function union(a: Rect, b: Rect): Rect {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
}

/**
 * What the map shows: everything there is (`content`) and the view, with a margin, widened or
 * heightened to the map's proportions around the middle.
 */
export function mapFrame(content: Rect | null, view: ViewState, size: Size): MapFrame {
  const v = visibleRect(view, size);
  const all = content !== null ? union(content, v) : v;
  const margin = Math.max(all.width, all.height, 1) * MARGIN;
  let x = all.x - margin;
  let y = all.y - margin;
  let w = Math.max(1, all.width + 2 * margin);
  let h = Math.max(1, all.height + 2 * margin);
  if (w / h < MIN_RATIO) {
    const wide = h * MIN_RATIO;
    x -= (wide - w) / 2;
    w = wide;
  } else if (w / h > MAX_RATIO) {
    const high = w / MAX_RATIO;
    y -= (high - h) / 2;
    h = high;
  }
  const s = Math.min(MAP_WIDTH / w, MAP_HEIGHT / h);
  return {
    world: { x, y, width: w, height: h },
    width: Math.max(1, Math.round(w * s)),
    height: Math.max(1, Math.round(h * s)),
  };
}

/** The canvas point under a point of the map, given as parts of its width and height (held to the map). */
export function mapPoint(map: MapFrame, u: number, v: number): Vec2 {
  const clamp = (n: number) => Math.min(1, Math.max(0, n));
  return [map.world.x + clamp(u) * map.world.width, map.world.y + clamp(v) * map.world.height];
}

/** The middle of the view, on the canvas. */
export function viewCenter(view: ViewState, size: Size): Vec2 {
  return screenToDesign(view, [size.width / 2, size.height / 2]);
}

/** The view, at the same zoom, whose middle shows the canvas point `p`. */
export function centerAt(view: ViewState, size: Size, p: Vec2): ViewState {
  return {
    scale: view.scale,
    x: size.width / 2 - p[0] * view.scale,
    y: size.height / 2 - p[1] * view.scale,
  };
}

/** True when the canvas point `p` is in the view: a drag there takes the frame along. */
export function inView(view: ViewState, size: Size, p: Vec2): boolean {
  const v = visibleRect(view, size);
  return p[0] >= v.x && p[0] <= v.x + v.width && p[1] >= v.y && p[1] <= v.y + v.height;
}

/** The wheel over the map zooms the canvas around the middle of the view. */
export function mapWheel(view: ViewState, size: Size, deltaY: number): ViewState {
  return wheelZoom(view, deltaY, [size.width / 2, size.height / 2]);
}
