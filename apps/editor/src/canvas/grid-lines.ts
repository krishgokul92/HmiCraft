/**
 * Grid feedback on the canvas (07 § 7.3, P1 grid layout 05 § 5.4.3): the track lines and gaps of
 * a selected grid container, in its box space, from the tracks the runtime laid it out with
 * (`Player.getGridTracks`), and which of its cells a child is in.
 */
import type { Bounds, Cells } from '@hmicraft/model';
import type { GridTracks } from '@hmicraft/runtime-core';

export type Vec2 = [number, number];

export interface GridFeedback {
  /** Track edges: each column's edges across the rows, each row's edges across the columns. */
  lines: { from: Vec2; to: Vec2 }[];
  /** The gaps between tracks, as rectangles `[x, y, w, h]`. */
  gaps: [number, number, number, number][];
}

const EMPTY: GridFeedback = { lines: [], gaps: [] };

/** Track lines and gaps of a grid, or nothing when it has no columns or no rows. */
export function gridFeedback(t: GridTracks | null): GridFeedback {
  if (t === null || t.columns.length === 0 || t.rows.length === 0) return EMPTY;
  const first = <T>(a: readonly T[]) => a[0] as T;
  const last = <T>(a: readonly T[]) => a[a.length - 1] as T;
  const left = first(t.columns).start;
  const right = last(t.columns).start + last(t.columns).size;
  const top = first(t.rows).start;
  const bottom = last(t.rows).start + last(t.rows).size;
  const edges = (tracks: GridTracks['columns']): number[] => {
    const out: number[] = [];
    for (const tr of tracks) {
      for (const v of [tr.start, tr.start + tr.size]) if (!out.includes(v)) out.push(v);
    }
    return out.sort((a, b) => a - b);
  };
  const lines: GridFeedback['lines'] = [
    ...edges(t.columns).map((x) => ({ from: [x, top] as Vec2, to: [x, bottom] as Vec2 })),
    ...edges(t.rows).map((y) => ({ from: [left, y] as Vec2, to: [right, y] as Vec2 })),
  ];
  const gaps: GridFeedback['gaps'] = [];
  for (let i = 0; i + 1 < t.columns.length; i++) {
    const a = t.columns[i]!;
    const b = t.columns[i + 1]!;
    const end = a.start + a.size;
    if (b.start > end) gaps.push([end, top, b.start - end, bottom - top]);
  }
  for (let i = 0; i + 1 < t.rows.length; i++) {
    const a = t.rows[i]!;
    const b = t.rows[i + 1]!;
    const end = a.start + a.size;
    if (b.start > end) gaps.push([left, end, right - left, b.start - end]);
  }
  return { lines, gaps };
}

/**
 * The cells that a child of a grid is in: at the lines that its props name, or else those whose
 * side it is aligned to. `shown` gives its props as the canvas shows them.
 */
export function cellsOf(t: GridTracks, box: Bounds, shown: (prop: string) => unknown): Cells {
  const align = shown('alignSelf');
  /** The part of the box that lies at the same part of its cells. */
  const part = align === 'center' ? 0.5 : align === 'end' ? 1 : 0;
  const count = (prop: string): number => {
    const v = shown(prop);
    return typeof v === 'number' && v >= 1 ? Math.floor(v) : 0;
  };
  const along = (tracks: GridTracks['columns'], prop: string, at: number, size: number) => {
    const line = count(prop);
    const span = Math.max(1, count(`${prop}Span`));
    if (line > 0) return { line, span, start: tracks[line - 1]?.start ?? at };
    const n = Math.min(span, tracks.length);
    const off = tracks.slice(0, tracks.length - n + 1).map(({ start }, i) => {
      const last = tracks[i + n - 1]!;
      return Math.abs(start + (last.start + last.size - start) * part - (at + size * part));
    });
    const best = off.indexOf(Math.min(...off));
    return { line: best + 1, span: n, start: tracks[best]?.start ?? at };
  };
  const column = along(t.columns, 'gridColumn', box.x, box.width);
  const row = along(t.rows, 'gridRow', box.y, box.height);
  return {
    column: column.line,
    columnSpan: column.span,
    row: row.line,
    rowSpan: row.span,
    x: column.start,
    y: row.start,
  };
}
