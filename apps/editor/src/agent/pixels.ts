/**
 * Measuring pictures for the reference tools (11 § 11.8): colors, runs of color along a line, the
 * box that content fills, and how two pictures differ. Pure functions on RGBA pixels.
 */
export interface Pixels {
  width: number;
  height: number;
  /** RGBA, 4 bytes per pixel, rows from the top. */
  data: Uint8ClampedArray;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type Rgb = readonly [number, number, number];

export const hex = (c: Rgb): string =>
  `#${c
    .map((v) => Math.round(v).toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()}`;

/**
 * How different two colors look, 0–1 ("redmean": near to what people see, and cheap). Two colors
 * below about 0.02 look the same side by side.
 */
export function colorDistance(a: Rgb, b: Rgb): number {
  const r = (a[0] + b[0]) / 2;
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  const d = (2 + r / 256) * dr * dr + 4 * dg * dg + (2 + (255 - r) / 256) * db * db;
  return Math.sqrt(d) / 764.83;
}

const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));

function at(p: Pixels, x: number, y: number): Rgb {
  const i =
    (clamp(Math.floor(y), 0, p.height - 1) * p.width + clamp(Math.floor(x), 0, p.width - 1)) * 4;
  return [p.data[i]!, p.data[i + 1]!, p.data[i + 2]!];
}

/** The color at a point: the mean of a small square, which evens out noise and JPEG blocks. */
export function colorAt(p: Pixels, x: number, y: number, reach = 1): Rgb {
  const sum = [0, 0, 0];
  let n = 0;
  for (let dy = -reach; dy <= reach; dy++)
    for (let dx = -reach; dx <= reach; dx++) {
      const c = at(p, x + dx, y + dy);
      for (let k = 0; k < 3; k++) sum[k]! += c[k]!;
      n++;
    }
  return [sum[0]! / n, sum[1]! / n, sum[2]! / n];
}

export interface Run {
  /** Distance from the start of the line, in px of the picture. */
  from: number;
  to: number;
  /** The same color twice for a plain run, two colors for a gradient. */
  start: Rgb;
  end: Rgb;
}

/** A step between neighbors that counts as an edge. Gradients change far more slowly. */
const EDGE = 0.035;
/** The weakest step that counts as an edge where the colors on both sides are even. */
const FAINT_EDGE = 0.008;
/** Runs up to this length between two others are the soft edge between them. */
const SOFT = 2;

/**
 * The runs of color along a line. A run ends where the color jumps; soft (anti-aliased) edges are
 * split in their middle, so positions are right to about half a pixel.
 */
export function scanLine(
  p: Pixels,
  from: readonly [number, number],
  to: readonly [number, number],
): Run[] {
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const n = Math.max(1, Math.round(length));
  const colors: Rgb[] = [];
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n;
    colors.push(at(p, from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t));
  }
  const step = length / n;
  const faint = faintEdges(colors);
  const runs: { from: number; to: number }[] = [];
  let begin = 0;
  for (let i = 1; i <= n; i++)
    if (i === n || faint.has(i) || colorDistance(colors[i - 1]!, colors[i]!) > EDGE) {
      runs.push({ from: begin, to: i });
      begin = i;
    }
  // Give the pixels of soft edges to their neighbors, half each.
  const solid = runs.filter((r) => r.to - r.from > SOFT);
  const kept = solid.length > 0 ? solid : [{ from: 0, to: n }];
  const out: Run[] = [];
  kept.forEach((r, i) => {
    const before = kept[i - 1];
    const after = kept[i + 1];
    const start = before === undefined ? 0 : (before.to + r.from) / 2;
    const end = after === undefined ? n : (r.to + after.from) / 2;
    const first = colors[r.from]!;
    const last = colors[r.to - 1]!;
    const previous = out[out.length - 1];
    // A hairline that was dropped does not split the run around it.
    if (previous !== undefined && colorDistance(previous.end, first) <= FAINT_EDGE) {
      previous.to = end * step;
      previous.end = last;
    } else out.push({ from: start * step, to: end * step, start: first, end: last });
  });
  return out;
}

const middle = (a: Rgb, b: Rgb): Rgb => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];

/**
 * Edges too weak for `EDGE`, such as one dark panel on another: a step that is several times
 * larger than what the color does just before and after it. Gradients have no such step.
 */
function faintEdges(colors: readonly Rgb[]): Set<number> {
  const n = colors.length;
  const step = new Float64Array(n + 1);
  for (let i = 3; i <= n - 3; i++) {
    const jump = colorDistance(
      middle(colors[i - 3]!, colors[i - 2]!),
      middle(colors[i + 1]!, colors[i + 2]!),
    );
    const before = colorDistance(colors[Math.max(0, i - 6)]!, colors[i - 2]!);
    const after = colorDistance(colors[i + 1]!, colors[Math.min(n - 1, i + 5)]!);
    if (jump > FAINT_EDGE && jump > 3 * Math.max(before, after)) step[i] = jump;
  }
  const out = new Set<number>();
  for (let i = 3; i <= n - 3; i++) {
    if (step[i] === 0) continue;
    // A step reaches over a few pixels; its middle is the edge.
    let end = i;
    while (end + 1 <= n - 3 && step[end + 1]! > 0) end++;
    out.add(Math.round((i + end) / 2));
    i = end;
  }
  return out;
}

export interface Swatch {
  color: Rgb;
  /** Share of the region, 0–1. */
  share: number;
}

/** The main colors of a region, largest first; near colors count as one. */
export function palette(p: Pixels, box: Box, max = 8): Swatch[] {
  const bins = new Map<number, { n: number; sum: [number, number, number] }>();
  const { x0, y0, x1, y1 } = edges(p, box);
  const stride = Math.max(1, Math.floor(Math.sqrt(((x1 - x0) * (y1 - y0)) / 250_000)));
  let total = 0;
  for (let y = y0; y < y1; y += stride)
    for (let x = x0; x < x1; x += stride) {
      const c = at(p, x, y);
      const key = ((c[0] >> 3) << 10) | ((c[1] >> 3) << 5) | (c[2] >> 3);
      const bin = bins.get(key) ?? { n: 0, sum: [0, 0, 0] };
      bin.n++;
      for (let k = 0; k < 3; k++) bin.sum[k]! += c[k]!;
      bins.set(key, bin);
      total++;
    }
  const sorted = [...bins.values()]
    .sort((a, b) => b.n - a.n)
    .map((b) => ({ n: b.n, color: b.sum.map((s) => s / b.n) as unknown as Rgb }));
  const out: { n: number; color: Rgb }[] = [];
  for (const b of sorted) {
    const near = out.find((o) => colorDistance(o.color, b.color) < 0.05);
    if (near !== undefined) near.n += b.n;
    else out.push({ ...b });
  }
  return out
    .sort((a, b) => b.n - a.n)
    .slice(0, max)
    .map((b) => ({ color: b.color, share: b.n / Math.max(1, total) }));
}

function edges(p: Pixels, box: Box): { x0: number; y0: number; x1: number; y1: number } {
  const x0 = clamp(Math.floor(box.x), 0, p.width - 1);
  const y0 = clamp(Math.floor(box.y), 0, p.height - 1);
  return {
    x0,
    y0,
    x1: clamp(Math.ceil(box.x + box.width), x0 + 1, p.width),
    y1: clamp(Math.ceil(box.y + box.height), y0 + 1, p.height),
  };
}

/** The most common color on the border of a region: its background, unless something touches it. */
export function borderColor(p: Pixels, box: Box): Rgb {
  const { x0, y0, x1, y1 } = edges(p, box);
  const bins = new Map<number, { n: number; sum: [number, number, number] }>();
  const add = (x: number, y: number): void => {
    const c = at(p, x, y);
    const key = ((c[0] >> 4) << 8) | ((c[1] >> 4) << 4) | (c[2] >> 4);
    const bin = bins.get(key) ?? { n: 0, sum: [0, 0, 0] };
    bin.n++;
    for (let k = 0; k < 3; k++) bin.sum[k]! += c[k]!;
    bins.set(key, bin);
  };
  for (let x = x0; x < x1; x++) {
    add(x, y0);
    add(x, y1 - 1);
  }
  for (let y = y0; y < y1; y++) {
    add(x0, y);
    add(x1 - 1, y);
  }
  const best = [...bins.values()].reduce((a, b) => (b.n > a.n ? b : a));
  return best.sum.map((s) => s / best.n) as unknown as Rgb;
}

/** The box around everything in a region that is not its background; null if there is nothing. */
export function contentBox(p: Pixels, box: Box, threshold = 0.06): Box | null {
  const back = borderColor(p, box);
  const { x0, y0, x1, y1 } = edges(p, box);
  let [left, top, right, bottom] = [x1, y1, x0 - 1, y0 - 1];
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++)
      if (colorDistance(at(p, x, y), back) > threshold) {
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
  return right < left
    ? null
    : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

/** A place where two pictures differ. */
export interface Spot {
  box: Box;
  /** Share of its pixels that look different, 0–1. */
  changed: number;
  /** The box of the content in each picture; null if it cannot be told from its background. */
  reference: Box | null;
  actual: Box | null;
  /** The content is in the same place at the same size, and only its edges are drawn differently. */
  edgesOnly: boolean;
}

export interface Difference {
  /** 100 minus the mean color difference in percent. */
  score: number;
  /** Share of pixels that look different, 0–1. */
  changed: number;
  /** Places that differ, the largest first. */
  spots: Spot[];
}

/** A pixel looks different when its color is this far off. */
const VISIBLE = 0.1;

/** The box of the content in a region, if it lies free inside it. */
function freeContent(p: Pixels, box: Box): Box | null {
  const c = contentBox(p, box);
  const { x0, y0, x1, y1 } = edges(p, box);
  return c === null || c.x <= x0 || c.y <= y0 || c.x + c.width >= x1 || c.y + c.height >= y1
    ? null
    : c;
}

/**
 * Compares two pictures of the same size. Pixels that differ are gathered into places, in a grid
 * of cells `cell` px wide; touching cells belong together.
 */
export function difference(reference: Pixels, actual: Pixels, cell: number): Difference {
  const { width, height } = reference;
  const columns = Math.max(1, Math.round(width / cell));
  const rows = Math.max(1, Math.round(height / cell));
  const changedIn = new Uint32Array(columns * rows);
  const mask = new Uint8Array(width * height);
  const cellOf = (x: number, y: number): number =>
    Math.min(rows - 1, Math.floor((y * rows) / height)) * columns +
    Math.min(columns - 1, Math.floor((x * columns) / width));
  let total = 0;
  let changed = 0;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const d = colorDistance(at(reference, x, y), at(actual, x, y));
      total += d;
      if (d <= VISIBLE) continue;
      changed++;
      mask[y * width + x] = 1;
      changedIn[cellOf(x, y)]!++;
    }
  // Smoothing changes lines one or two pixels wide; a block of 3 × 3 is something else.
  const solid = new Uint8Array(changedIn.length);
  for (let y = 1; y < height - 1; y++)
    for (let x = 1; x < width - 1; x++) {
      let full = true;
      for (let dy = -1; full && dy <= 1; dy++)
        for (let dx = -1; full && dx <= 1; dx++) full = mask[(y + dy) * width + x + dx] === 1;
      if (full) solid[cellOf(x, y)] = 1;
    }
  const enough = Math.max(3, ((width / columns) * (height / rows)) / 300);
  const spots: Spot[] = [];
  const seen = new Uint8Array(changedIn.length);
  for (let i = 0; i < changedIn.length; i++) {
    if (seen[i] === 1 || changedIn[i]! < enough) continue;
    const cells: number[] = [];
    const queue = [i];
    seen[i] = 1;
    while (queue.length > 0) {
      const c = queue.pop()!;
      cells.push(c);
      const [cx, cy] = [c % columns, Math.floor(c / columns)];
      for (let ny = Math.max(0, cy - 1); ny <= Math.min(rows - 1, cy + 1); ny++)
        for (let nx = Math.max(0, cx - 1); nx <= Math.min(columns - 1, cx + 1); nx++) {
          const n = ny * columns + nx;
          if (seen[n] === 1 || changedIn[n]! < enough) continue;
          seen[n] = 1;
          queue.push(n);
        }
    }
    const xs = cells.map((c) => c % columns);
    const ys = cells.map((c) => Math.floor(c / columns));
    const box = {
      x: (Math.min(...xs) * width) / columns,
      y: (Math.min(...ys) * height) / rows,
      width: ((Math.max(...xs) - Math.min(...xs) + 1) * width) / columns,
      height: ((Math.max(...ys) - Math.min(...ys) + 1) * height) / rows,
    };
    // A little more than the cells, so that the content lies free on its background.
    const margin = cell / 2;
    const wide = {
      x: box.x - margin,
      y: box.y - margin,
      width: box.width + 2 * margin,
      height: box.height + 2 * margin,
    };
    const a = freeContent(reference, wide);
    const b = freeContent(actual, wide);
    const share = cells.reduce((n, c) => n + changedIn[c]!, 0) / (box.width * box.height);
    spots.push({
      box,
      changed: share,
      reference: a,
      actual: b,
      edgesOnly: !cells.some((c) => solid[c] === 1) && !(a !== null && b !== null && moved(a, b)),
    });
  }
  const pixels = Math.max(1, width * height);
  const size = (s: Spot): number => s.changed * s.box.width * s.box.height;
  return {
    score: 100 - (total / pixels) * 100,
    changed: changed / pixels,
    spots: spots.sort((a, b) => size(b) - size(a)),
  };
}

/** More than the pixel by which smoothing can change a box: it moved as a whole, or grew. */
function moved(a: Box, b: Box): boolean {
  const [dx, dy, dw, dh] = shift(a, b);
  return (
    [dx, dy, dw, dh].some((d) => Math.abs(d) >= 2) ||
    (dx !== 0 && dw === 0) ||
    (dy !== 0 && dh === 0)
  );
}

/** How `from` has to move and grow to become `to`: x, y, width, height. */
export function shift(to: Box, from: Box): [number, number, number, number] {
  return [to.x - from.x, to.y - from.y, to.width - from.width, to.height - from.height];
}

/** A map of the differences: dark gray where both agree, red where they do not. */
export function differenceMap(reference: Pixels, actual: Pixels): Pixels {
  const { width, height } = reference;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const x = i % width;
    const y = Math.floor(i / width);
    const a = at(reference, x, y);
    const d = Math.min(1, colorDistance(a, at(actual, x, y)) * 4);
    const gray = 20 + (0.3 * a[0] + 0.59 * a[1] + 0.11 * a[2]) * 0.25;
    data[i * 4] = gray + (255 - gray) * d;
    data[i * 4 + 1] = gray * (1 - d) + 40 * d;
    data[i * 4 + 2] = gray * (1 - d) + 40 * d;
    data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

/**
 * Makes the plain background of a picture transparent: everything in the border's color that is
 * connected to the border, with a soft edge. Holes of the same color inside the object stay.
 */
export function cutOut(p: Pixels): Pixels {
  const { width, height } = p;
  const back = borderColor(p, { x: 0, y: 0, width, height });
  const near = 0.05;
  const far = 0.14;
  const distance = new Float32Array(width * height);
  for (let i = 0; i < distance.length; i++)
    distance[i] = colorDistance(at(p, i % width, Math.floor(i / width)), back);
  const outside = new Uint8Array(width * height);
  const queue: number[] = [];
  const visit = (i: number): void => {
    if (outside[i] === 0 && distance[i]! < far) {
      outside[i] = 1;
      // Only clear background leads further; the soft edge ends there.
      if (distance[i]! < near) queue.push(i);
    }
  };
  for (let x = 0; x < width; x++) {
    visit(x);
    visit((height - 1) * width + x);
  }
  for (let y = 0; y < height; y++) {
    visit(y * width);
    visit(y * width + width - 1);
  }
  while (queue.length > 0) {
    const i = queue.pop()!;
    const x = i % width;
    if (x > 0) visit(i - 1);
    if (x < width - 1) visit(i + 1);
    if (i >= width) visit(i - width);
    if (i < width * (height - 1)) visit(i + width);
  }
  const data = new Uint8ClampedArray(p.data);
  for (let i = 0; i < distance.length; i++)
    if (outside[i] === 1)
      data[i * 4 + 3] = clamp((distance[i]! - near) / (far - near), 0, 1) * data[i * 4 + 3]!;
  return { width, height, data };
}
