/**
 * Where the State map's boxes go (07 § 7.22). The tab measures the boxes once drawn; these
 * functions place them from those sizes, so the same project always gives the same picture.
 *
 * - Whole project: columns by who drives whom (a box is one column right of what writes, sets
 *   or opens it), ordered to keep lines short, each box level with what leads into it.
 * - One document: a frame per state group. Automatic groups: rules, then states, then on-enter
 *   actions, left to right. Manual groups: states in a row, arrows above and below.
 */
import type { DocScene, ProjectScene, SceneEdge } from './scene';

export interface Size {
  w: number;
  h: number;
  /** Rows: offset from the card's top. */
  top?: number;
}

export interface Pt {
  x: number;
  y: number;
}

export interface Box extends Pt {
  w: number;
  h: number;
}

export type Measure = (id: string) => Size;

/** Where the user put boxes (map store `places`). */
export type Places = Readonly<Record<string, Pt>>;

export const GAP_X = 110;
export const GAP_Y = 28;

/** Height of a row's middle within its card, or of the box's middle. */
function anchorOffset(measure: Measure, box: string, row: string | undefined): number {
  if (row !== undefined) {
    const r = measure(row);
    if (r.top !== undefined) return r.top + r.h / 2;
  }
  return measure(box).h / 2;
}

/** A value read by a trigger (not by a rule): drawn, but not a reason for a column. */
function isFeedback(e: SceneEdge): boolean {
  return e.kind === 'read' && e.to.row !== undefined && e.to.row.startsWith('t:');
}

export interface ProjectLayout {
  pos: Map<string, Pt>;
  bounds: Box;
}

/** Places cards and data values in columns; boxes the user moved stay where they were put. */
export function layoutProject(
  scene: ProjectScene,
  measure: Measure,
  places: Places = {},
): ProjectLayout {
  const ids = [...scene.cards.map((c) => c.id), ...scene.pills.map((p) => p.id)];
  const index = new Map(ids.map((id, i) => [id, i]));
  const succ = new Map<string, Set<string>>(ids.map((id) => [id, new Set()]));
  for (const e of scene.edges) {
    if (e.from.box === e.to.box || !index.has(e.from.box) || !index.has(e.to.box)) continue;
    // A trigger waiting for a value (data changed, a condition) feeds back: it does not move
    // its document right of the value, so loops such as "the scene writes doorsOpen, the screen
    // reacts" keep the screen before the scene it sets.
    if (isFeedback(e)) continue;
    succ.get(e.from.box)!.add(e.to.box);
  }
  // Break cycles: an edge back to a box still being visited is left out of the columns.
  const state = new Map<string, 1 | 2>();
  const forward = new Map<string, string[]>(ids.map((id) => [id, []]));
  const order: string[] = [];
  const dfs = (v: string): void => {
    state.set(v, 1);
    for (const w of succ.get(v)!) {
      const s = state.get(w);
      if (s === 1) continue;
      forward.get(v)!.push(w);
      if (s === undefined) dfs(w);
    }
    state.set(v, 2);
    order.push(v);
  };
  for (const id of ids) if (!state.has(id)) dfs(id);
  const topo = order.reverse();
  const pred = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const [v, ws] of forward) for (const w of ws) pred.get(w)!.push(v);
  const layer = new Map<string, number>();
  for (const v of topo) layer.set(v, Math.max(0, ...pred.get(v)!.map((u) => layer.get(u)! + 1)));
  // A box only feeding others sits just left of the first one it feeds.
  for (const v of [...topo].reverse()) {
    const out = forward.get(v)!;
    if (pred.get(v)!.length === 0 && out.length > 0)
      layer.set(v, Math.max(0, Math.min(...out.map((w) => layer.get(w)!)) - 1));
  }
  const depth = Math.max(0, ...layer.values());
  const layers: string[][] = Array.from({ length: depth + 1 }, () => []);
  for (const id of ids) layers[layer.get(id)!]!.push(id);
  // Order within columns by the average place of the neighbors (a few sweeps).
  const place = new Map<string, number>();
  const renumber = () =>
    layers.forEach((l) =>
      l.forEach((id, i) => place.set(id, l.length > 1 ? i / (l.length - 1) : 0.5)),
    );
  renumber();
  const neighbors = (v: string, up: boolean) => (up ? forward.get(v)! : pred.get(v)!);
  for (const up of [false, true, false]) {
    const seq = up ? [...layers.keys()].reverse() : [...layers.keys()];
    for (const li of seq) {
      const l = layers[li]!;
      const bary = new Map(
        l.map((v) => {
          const n = neighbors(v, up);
          return [
            v,
            n.length > 0 ? n.reduce((s, u) => s + place.get(u)!, 0) / n.length : place.get(v)!,
          ];
        }),
      );
      l.sort((a, b) => bary.get(a)! - bary.get(b)! || index.get(a)! - index.get(b)!);
      renumber();
    }
  }
  // Columns left to right; each box level with the rows that lead into it.
  const pos = new Map<string, Pt>();
  const incoming = new Map<string, SceneEdge[]>();
  for (const e of scene.edges) {
    const list = incoming.get(e.to.box) ?? [];
    list.push(e);
    incoming.set(e.to.box, list);
  }
  let x = 0;
  for (const l of layers) {
    let bottom = -GAP_Y;
    let width = 0;
    for (const v of l) {
      const size = measure(v);
      const wants: number[] = [];
      for (const e of incoming.get(v) ?? []) {
        const from = pos.get(e.from.box);
        if (from === undefined || layer.get(e.from.box)! >= layer.get(v)!) continue;
        wants.push(
          from.y +
            anchorOffset(measure, e.from.box, e.from.row) -
            anchorOffset(measure, v, e.to.row),
        );
      }
      const want =
        wants.length > 0 ? wants.reduce((a, b) => a + b, 0) / wants.length : bottom + GAP_Y;
      const y = Math.max(want, bottom + GAP_Y, 0);
      pos.set(v, { x, y });
      bottom = y + size.h;
      width = Math.max(width, size.w);
    }
    x += width + GAP_X;
  }
  for (const id of ids) {
    const p = places[`p:${id}`];
    if (p !== undefined) pos.set(id, { x: p.x, y: p.y });
  }
  return {
    pos,
    bounds: boundsOf(ids.map((id) => ({ ...pos.get(id)!, w: measure(id).w, h: measure(id).h }))),
  };
}

export function boundsOf(boxes: readonly Box[]): Box {
  if (boxes.length === 0) return { x: 0, y: 0, w: 1, h: 1 };
  const x0 = Math.min(...boxes.map((b) => b.x));
  const y0 = Math.min(...boxes.map((b) => b.y));
  const x1 = Math.max(...boxes.map((b) => b.x + b.w));
  const y1 = Math.max(...boxes.map((b) => b.y + b.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

// ---- one document ---------------------------------------------------------------------------------

export const FRAME_PAD = 20;
export const HEADER = 40;
export const COL_GAP = 90;
export const EFFECT_GAP = 60;
export const STATE_GAP_X = 170;
/** Room above a row of states for arrows and their labels. */
export const TOP_AREA = 104;
/** Room below a row for arrows going back. */
export const BOTTOM_AREA = 84;
const MAX_ROW = 1100;

export interface DocLayout {
  pos: Map<string, Pt>;
  frames: Map<string, Box>;
  bounds: Box;
}

/**
 * Lays out one document. States of manual groups the user moved keep their place, measured from
 * the frame's corner (`s:<group key>:<state>`).
 */
export function layoutDoc(scene: DocScene, measure: Measure, places: Places = {}): DocLayout {
  const pos = new Map<string, Pt>();
  const frames = new Map<string, Box>();
  let top = 0;
  const all: Box[] = [];
  const put = (id: string, x: number, y: number): Box => {
    const s = measure(id);
    pos.set(id, { x, y });
    const b = { x, y, w: s.w, h: s.h };
    all.push(b);
    return b;
  };
  for (const f of scene.frames) {
    let right = 0;
    let bottom = top + HEADER;
    const y0 = top + HEADER + FRAME_PAD;
    if (f.group.auto) {
      let y = y0;
      let rulesW = 0;
      for (const r of f.rules) {
        const b = put(r.id, FRAME_PAD, y);
        y += b.h + 12;
        rulesW = Math.max(rulesW, b.w);
        bottom = Math.max(bottom, b.y + b.h);
      }
      const sx = FRAME_PAD + rulesW + COL_GAP;
      let sy = y0;
      let statesW = 0;
      const stateBox = new Map<string, Box>();
      for (const s of f.states) {
        const b = put(s.id, sx, sy);
        stateBox.set(s.state.name, b);
        sy += b.h + 16;
        statesW = Math.max(statesW, b.w);
        bottom = Math.max(bottom, b.y + b.h);
      }
      right = sx + statesW;
      const ex = sx + statesW + EFFECT_GAP;
      let ey = y0;
      const statesMid = (y0 + sy - 16) / 2;
      for (const e of [...f.effects].sort(
        (a, b) => (a.state === null ? 1 : 0) - (b.state === null ? 1 : 0),
      )) {
        const s = e.state === null ? undefined : stateBox.get(e.state);
        const h = measure(e.id).h;
        const want = s !== undefined ? s.y : statesMid - h / 2;
        const b = put(e.id, ex, Math.max(ey, want));
        ey = b.y + b.h + 10;
        right = Math.max(right, b.x + b.w);
        bottom = Math.max(bottom, b.y + b.h);
      }
    } else {
      let x = FRAME_PAD + 30;
      let rowY = top + HEADER + TOP_AREA;
      let rowH = 0;
      let rowEffects = 0;
      for (const s of f.states) {
        const size = measure(s.id);
        const moved = places[s.id];
        if (moved === undefined && x > FRAME_PAD + 30 && x + size.w > MAX_ROW) {
          rowY += rowH + Math.max(BOTTOM_AREA, rowEffects) + TOP_AREA;
          x = FRAME_PAD + 30;
          rowH = 0;
          rowEffects = 0;
        }
        const b = moved !== undefined ? put(s.id, moved.x, top + moved.y) : put(s.id, x, rowY);
        if (moved === undefined) rowH = Math.max(rowH, b.h);
        // On-enter and on-exit actions of this state, below it.
        let ey = b.y + b.h + 50;
        for (const e of f.effects) {
          if (e.state !== s.state.name) continue;
          const eb = put(e.id, b.x, ey);
          ey = eb.y + eb.h + 8;
          right = Math.max(right, eb.x + eb.w);
          bottom = Math.max(bottom, eb.y + eb.h + 20);
        }
        if (moved === undefined) rowEffects = Math.max(rowEffects, ey - (rowY + b.h) + 10);
        right = Math.max(right, b.x + b.w);
        bottom = Math.max(bottom, b.y + b.h + BOTTOM_AREA);
        if (moved === undefined) x += size.w + STATE_GAP_X;
      }
      // Actions of every state: at the end of the first row.
      let ey = top + HEADER + TOP_AREA;
      for (const e of f.effects) {
        if (e.state !== null) continue;
        const b = put(e.id, right + EFFECT_GAP, ey);
        ey = b.y + b.h + 10;
        bottom = Math.max(bottom, b.y + b.h + 20);
      }
      right = Math.max(
        right,
        ...f.effects.filter((e) => e.state === null).map((e) => pos.get(e.id)!.x + measure(e.id).w),
      );
    }
    const box = { x: 0, y: top, w: right + FRAME_PAD, h: bottom - top + FRAME_PAD };
    frames.set(f.id, box);
    top = box.y + box.h + 24;
  }
  // One width for every frame.
  const w = Math.max(640, ...[...frames.values()].map((b) => b.w));
  for (const b of frames.values()) b.w = w;
  return { pos, frames, bounds: boundsOf([...frames.values(), ...all]) };
}

// ---- lines ------------------------------------------------------------------------------------------

export type Side = 'l' | 'r' | 't' | 'b';

const DIRS: Record<Side, readonly [number, number]> = {
  l: [-1, 0],
  r: [1, 0],
  t: [0, -1],
  b: [0, 1],
};

/** A curve from one side of a box to another, and its middle. */
export function curve(
  p1: readonly [number, number],
  s1: Side,
  p2: readonly [number, number],
  s2: Side,
  k?: number,
): { d: string; mid: [number, number] } {
  const [x1, y1] = p1;
  const [x2, y2] = p2;
  const d1 = DIRS[s1];
  const d2 = DIRS[s2];
  const kk = k ?? Math.max(36, Math.hypot(x2 - x1, y2 - y1) * 0.42);
  const c1: [number, number] = [x1 + d1[0] * kk, y1 + d1[1] * kk];
  const c2: [number, number] = [x2 + d2[0] * kk, y2 + d2[1] * kk];
  // Middle of the cubic Bézier (t = 0.5).
  const mid: [number, number] = [
    (x1 + 3 * c1[0] + 3 * c2[0] + x2) / 8,
    (y1 + 3 * c1[1] + 3 * c2[1] + y2) / 8,
  ];
  const f = (n: number) => Math.round(n * 10) / 10;
  return {
    d: `M${f(x1)},${f(y1)} C${f(c1[0])},${f(c1[1])} ${f(c2[0])},${f(c2[1])} ${f(x2)},${f(y2)}`,
    mid,
  };
}

/** Sides for a line between two boxes: right to left when the target lies to the right. */
export function sidesFor(a: Box, b: Box): [Side, Side] {
  if (b.x >= a.x + a.w) return ['r', 'l'];
  if (b.x + b.w <= a.x) return ['l', 'r'];
  return ['r', 'r'];
}

/** The point of a side of a box, at height `y` for left and right sides. */
export function sidePoint(b: Box, side: Side, y?: number): [number, number] {
  switch (side) {
    case 'l':
      return [b.x, y ?? b.y + b.h / 2];
    case 'r':
      return [b.x + b.w, y ?? b.y + b.h / 2];
    case 't':
      return [b.x + b.w / 2, b.y];
    case 'b':
      return [b.x + b.w / 2, b.y + b.h];
  }
}
