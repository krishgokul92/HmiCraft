/**
 * SVG path data (02 § 2.6.7 `path.d`): parsing, normalization, bounds, transforms and
 * formatting. Pure and deterministic (no DOM), so `model` (lint), `runtime-core` (hug size),
 * `renderer-web` (drawing) and the editor (Path tool, SVG import) share one reading of `d`.
 *
 * Grammar: SVG 1.1 / SVG 2 path data (`M m L l H h V v C c S s Q q T t A a Z z`), with the
 * SVG 2 error rule: the path is drawn up to the last complete segment before an error.
 *
 * Normal form ({@link PathCommand}): absolute `M`, `L`, `C`, `Q` and `Z` only. `H`/`V` become
 * `L`; `S`/`T` become `C`/`Q` with the reflected control point; arcs become cubic Béziers (one
 * per quarter turn at most); every subpath starts with an explicit `M` (also after `Z`).
 */

/** One command of a normalized path (absolute coordinates). */
export type PathCommand =
  | { readonly op: 'M'; readonly x: number; readonly y: number }
  | { readonly op: 'L'; readonly x: number; readonly y: number }
  | {
      readonly op: 'C';
      readonly x1: number;
      readonly y1: number;
      readonly x2: number;
      readonly y2: number;
      readonly x: number;
      readonly y: number;
    }
  | {
      readonly op: 'Q';
      readonly x1: number;
      readonly y1: number;
      readonly x: number;
      readonly y: number;
    }
  | { readonly op: 'Z' };

/** A syntax error in path data: the character offset and what was expected. */
export interface PathDataError {
  offset: number;
  message: string;
}

/** Result of {@link parsePathData}. */
export interface PathParseResult {
  /** The normalized commands up to the last complete segment. */
  commands: PathCommand[];
  /** The first error, or null when the whole string is valid. */
  error: PathDataError | null;
}

/** Axis-aligned bounds. */
export interface PathBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Affine matrix `[a, b, c, d, e, f]`: x' = a·x + c·y + e, y' = b·x + d·y + f (SVG order). */
export type PathMatrix = readonly [number, number, number, number, number, number];

/**
 * Longest `d` parsed (characters). Longer data is cut there and reported as an error, so
 * untrusted input (09 § 9.7) cannot make the parser run away.
 */
export const MAX_PATH_DATA_LENGTH = 1_000_000;

/** Most normalized commands kept from one `d`; the rest is dropped with an error. */
export const MAX_PATH_COMMANDS = 200_000;

const ARG_COUNT: Readonly<Record<string, number>> = {
  M: 2,
  L: 2,
  H: 1,
  V: 1,
  C: 6,
  S: 4,
  Q: 4,
  T: 2,
  A: 7,
  Z: 0,
};

function isWsp(c: number): boolean {
  return c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d || c === 0x0c;
}

function isDigit(c: number): boolean {
  return c >= 0x30 && c <= 0x39;
}

/** Tokenizer over one `d` string. */
class Reader {
  pos = 0;
  constructor(readonly s: string) {}

  skipWsp(): void {
    while (this.pos < this.s.length && isWsp(this.s.charCodeAt(this.pos))) this.pos++;
  }

  /** Skips whitespace and at most one comma (`comma-wsp`). */
  skipCommaWsp(): void {
    this.skipWsp();
    if (this.s.charCodeAt(this.pos) === 0x2c) {
      this.pos++;
      this.skipWsp();
    }
  }

  atEnd(): boolean {
    return this.pos >= this.s.length;
  }

  /** True if a number (or flag) may start here. */
  numberAhead(): boolean {
    const c = this.s.charCodeAt(this.pos);
    return isDigit(c) || c === 0x2b || c === 0x2d || c === 0x2e;
  }

  /** Reads a number, or null (position unchanged) if there is none. */
  number(): number | null {
    const s = this.s;
    const start = this.pos;
    let i = start;
    let c = s.charCodeAt(i);
    if (c === 0x2b || c === 0x2d) c = s.charCodeAt(++i);
    let digits = 0;
    while (isDigit(c)) {
      digits++;
      c = s.charCodeAt(++i);
    }
    if (c === 0x2e) {
      c = s.charCodeAt(++i);
      while (isDigit(c)) {
        digits++;
        c = s.charCodeAt(++i);
      }
    }
    if (digits === 0) return null;
    if (c === 0x65 || c === 0x45) {
      // An exponent only if digits follow (`1e` alone ends the number before the `e`).
      let j = i + 1;
      let e = s.charCodeAt(j);
      if (e === 0x2b || e === 0x2d) e = s.charCodeAt(++j);
      if (isDigit(e)) {
        while (isDigit(s.charCodeAt(j))) j++;
        i = j;
      }
    }
    const value = Number(s.slice(start, i));
    if (!Number.isFinite(value)) return null;
    this.pos = i;
    return value;
  }

  /** Reads an arc flag: a single `0` or `1`, which need no separator after it. */
  flag(): number | null {
    const c = this.s.charCodeAt(this.pos);
    if (c === 0x30 || c === 0x31) {
      this.pos++;
      return c - 0x30;
    }
    return null;
  }
}

/**
 * Parses SVG path data into normalized absolute commands (see the module comment). Never
 * throws: on a syntax error the commands parsed so far are returned with the error. Data
 * longer than {@link MAX_PATH_DATA_LENGTH} or with more than {@link MAX_PATH_COMMANDS}
 * commands is cut with an error.
 */
export function parsePathData(d: string): PathParseResult {
  const out: PathCommand[] = [];
  let error: PathDataError | null = null;
  const text = d.length > MAX_PATH_DATA_LENGTH ? d.slice(0, MAX_PATH_DATA_LENGTH) : d;
  const r = new Reader(text);
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  // Reflection sources for S and T: the last cubic / quadratic control point, else null.
  let lastC: [number, number] | null = null;
  let lastQ: [number, number] | null = null;
  // A subpath is open (its M was emitted) until Z; after Z the next segment starts a new one.
  let open = false;
  let cmd = '';
  const fail = (message: string): void => {
    error = { offset: r.pos, message };
  };
  const push = (c: PathCommand): boolean => {
    if (out.length >= MAX_PATH_COMMANDS) {
      fail(`more than ${MAX_PATH_COMMANDS} commands`);
      return false;
    }
    out.push(c);
    return true;
  };
  const ensureOpen = (): boolean => {
    if (open) return true;
    open = true;
    return push({ op: 'M', x: sx, y: sy });
  };

  r.skipWsp();
  while (!r.atEnd() && error === null) {
    const ch = text[r.pos] as string;
    const upper = ch.toUpperCase();
    let explicit = false;
    if (Object.hasOwn(ARG_COUNT, upper) && !/[0-9+\-.]/.test(ch)) {
      cmd = ch;
      explicit = true;
      r.pos++;
      r.skipWsp();
    } else if (cmd === '' || !r.numberAhead()) {
      fail(cmd === '' ? 'path data must start with M' : `unexpected "${ch}"`);
      break;
    } else if (cmd === 'Z' || cmd === 'z') {
      fail('numbers after Z');
      break;
    }
    if (out.length === 0 && cmd !== 'M' && cmd !== 'm') {
      fail('path data must start with M');
      break;
    }
    const U = cmd.toUpperCase();
    const rel = cmd !== U;
    if (U === 'Z') {
      if (open && !push({ op: 'Z' })) break;
      open = false;
      cx = sx;
      cy = sy;
      lastC = null;
      lastQ = null;
      r.skipWsp();
      continue;
    }
    // One segment's arguments.
    const n = ARG_COUNT[U] as number;
    const args: number[] = [];
    const segStart = r.pos;
    for (let i = 0; i < n; i++) {
      if (i > 0) r.skipCommaWsp();
      const v = U === 'A' && (i === 3 || i === 4) ? r.flag() : r.number();
      if (v === null) {
        r.pos = i === 0 && !explicit ? segStart : r.pos;
        fail(`${cmd} needs ${n} number${n === 1 ? '' : 's'}`);
        break;
      }
      args.push(v);
    }
    if (error !== null) break;
    r.skipCommaWsp();
    const a = (i: number): number => args[i] as number;
    const ox = rel ? cx : 0;
    const oy = rel ? cy : 0;
    switch (U) {
      case 'M': {
        cx = ox + a(0);
        cy = oy + a(1);
        sx = cx;
        sy = cy;
        open = true;
        if (!push({ op: 'M', x: cx, y: cy })) break;
        // Further pairs are implicit lineto (relative after m).
        cmd = rel ? 'l' : 'L';
        lastC = null;
        lastQ = null;
        continue;
      }
      case 'L':
      case 'H':
      case 'V': {
        if (!ensureOpen()) break;
        if (U === 'L') {
          cx = ox + a(0);
          cy = oy + a(1);
        } else if (U === 'H') {
          cx = ox + a(0);
        } else {
          cy = oy + a(0);
        }
        push({ op: 'L', x: cx, y: cy });
        lastC = null;
        lastQ = null;
        continue;
      }
      case 'C':
      case 'S': {
        if (!ensureOpen()) break;
        let x1: number;
        let y1: number;
        let k = 0;
        if (U === 'C') {
          x1 = ox + a(0);
          y1 = oy + a(1);
          k = 2;
        } else if (lastC !== null) {
          x1 = 2 * cx - lastC[0];
          y1 = 2 * cy - lastC[1];
        } else {
          x1 = cx;
          y1 = cy;
        }
        const x2 = ox + a(k);
        const y2 = oy + a(k + 1);
        const x = ox + a(k + 2);
        const y = oy + a(k + 3);
        push({ op: 'C', x1, y1, x2, y2, x, y });
        cx = x;
        cy = y;
        lastC = [x2, y2];
        lastQ = null;
        continue;
      }
      case 'Q':
      case 'T': {
        if (!ensureOpen()) break;
        let x1: number;
        let y1: number;
        let k = 0;
        if (U === 'Q') {
          x1 = ox + a(0);
          y1 = oy + a(1);
          k = 2;
        } else if (lastQ !== null) {
          x1 = 2 * cx - lastQ[0];
          y1 = 2 * cy - lastQ[1];
        } else {
          x1 = cx;
          y1 = cy;
        }
        const x = ox + a(k);
        const y = oy + a(k + 1);
        push({ op: 'Q', x1, y1, x, y });
        cx = x;
        cy = y;
        lastQ = [x1, y1];
        lastC = null;
        continue;
      }
      case 'A': {
        if (!ensureOpen()) break;
        const x = ox + a(5);
        const y = oy + a(6);
        for (const c of arcToCubics(cx, cy, a(0), a(1), a(2), a(3) === 1, a(4) === 1, x, y)) {
          if (!push(c)) break;
        }
        cx = x;
        cy = y;
        lastC = null;
        lastQ = null;
        continue;
      }
    }
  }
  if (error === null && d.length > MAX_PATH_DATA_LENGTH) {
    error = {
      offset: MAX_PATH_DATA_LENGTH,
      message: `longer than ${MAX_PATH_DATA_LENGTH} characters`,
    };
  }
  // SVG 2: an error drops the segment in error; a lone trailing M draws nothing, keep it anyway.
  return { commands: out, error };
}

/**
 * Converts an SVG elliptical arc (endpoint parameterization, SVG 1.1 F.6.5) to cubic Béziers,
 * at most one per 90°. Zero radii give a straight line; radii too small are scaled up; equal
 * endpoints give nothing.
 */
export function arcToCubics(
  x0: number,
  y0: number,
  rxIn: number,
  ryIn: number,
  angleDeg: number,
  largeArc: boolean,
  sweep: boolean,
  x: number,
  y: number,
): PathCommand[] {
  if (x0 === x && y0 === y) return [];
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (rx === 0 || ry === 0) return [{ op: 'L', x, y }];
  const phi = ((angleDeg % 360) * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  // Step 1: (x1', y1').
  const dx = (x0 - x) / 2;
  const dy = (y0 - y) / 2;
  const x1p = cos * dx + sin * dy;
  const y1p = -sin * dx + cos * dy;
  // Radii correction.
  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) {
    const s = Math.sqrt(lambda);
    rx *= s;
    ry *= s;
  }
  // Step 2: (cx', cy').
  const rx2 = rx * rx;
  const ry2 = ry * ry;
  const num = rx2 * ry2 - rx2 * y1p * y1p - ry2 * x1p * x1p;
  const den = rx2 * y1p * y1p + ry2 * x1p * x1p;
  let coef = den === 0 ? 0 : Math.sqrt(Math.max(0, num / den));
  if (largeArc === sweep) coef = -coef;
  const cxp = (coef * rx * y1p) / ry;
  const cyp = (-coef * ry * x1p) / rx;
  // Step 3: center.
  const ccx = cos * cxp - sin * cyp + (x0 + x) / 2;
  const ccy = sin * cxp + cos * cyp + (y0 + y) / 2;
  // Step 4: angles.
  const ux = (x1p - cxp) / rx;
  const uy = (y1p - cyp) / ry;
  const vx = (-x1p - cxp) / rx;
  const vy = (-y1p - cyp) / ry;
  const theta1 = Math.atan2(uy, ux);
  let dtheta = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  if (!sweep && dtheta > 0) dtheta -= 2 * Math.PI;
  else if (sweep && dtheta < 0) dtheta += 2 * Math.PI;
  const segments = Math.max(1, Math.ceil(Math.abs(dtheta) / (Math.PI / 2) - 1e-9));
  const delta = dtheta / segments;
  const k = (4 / 3) * Math.tan(delta / 4);
  const out: PathCommand[] = [];
  const point = (t: number): [number, number, number, number] => {
    const ct = Math.cos(t);
    const st = Math.sin(t);
    // Point and derivative on the unit circle, scaled and rotated.
    const px = rx * ct;
    const py = ry * st;
    const tx = -rx * st;
    const ty = ry * ct;
    return [
      ccx + cos * px - sin * py,
      ccy + sin * px + cos * py,
      cos * tx - sin * ty,
      sin * tx + cos * ty,
    ];
  };
  // Start exactly at the current point; the tangent comes from the parameterization.
  let [, , tx, ty] = point(theta1);
  let px = x0;
  let py = y0;
  for (let i = 1; i <= segments; i++) {
    const t = theta1 + delta * i;
    const [qx0, qy0, ux1, uy1] = point(t);
    const last = i === segments;
    const qx = last ? x : qx0;
    const qy = last ? y : qy0;
    out.push({
      op: 'C',
      x1: px + k * tx,
      y1: py + k * ty,
      x2: qx - k * ux1,
      y2: qy - k * uy1,
      x: qx,
      y: qy,
    });
    px = qx;
    py = qy;
    tx = ux1;
    ty = uy1;
  }
  return out;
}

/** Roots in (0, 1) of a·t² + b·t + c = 0. */
function unitRoots(a: number, b: number, c: number): number[] {
  const out: number[] = [];
  const add = (t: number): void => {
    if (t > 0 && t < 1) out.push(t);
  };
  if (Math.abs(a) < 1e-12) {
    if (Math.abs(b) > 1e-12) add(-c / b);
    return out;
  }
  const disc = b * b - 4 * a * c;
  if (disc < 0) return out;
  const sq = Math.sqrt(disc);
  add((-b + sq) / (2 * a));
  add((-b - sq) / (2 * a));
  return out;
}

/** Point of a cubic at t. */
function cubicAt(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const mt = 1 - t;
  return mt * mt * mt * p0 + 3 * mt * mt * t * p1 + 3 * mt * t * t * p2 + t * t * t * p3;
}

/** Point of a quadratic at t. */
function quadAt(p0: number, p1: number, p2: number, t: number): number {
  const mt = 1 - t;
  return mt * mt * p0 + 2 * mt * t * p1 + t * t * p2;
}

/**
 * Exact bounds of the drawn geometry (curve extrema, not control points), or null for a path
 * with no points. A lone `M` counts as a point.
 */
export function pathBounds(commands: readonly PathCommand[]): PathBounds | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const add = (x: number, y: number): void => {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  for (const c of commands) {
    switch (c.op) {
      case 'M':
        cx = sx = c.x;
        cy = sy = c.y;
        add(cx, cy);
        break;
      case 'L':
        add(c.x, c.y);
        cx = c.x;
        cy = c.y;
        break;
      case 'C': {
        add(c.x, c.y);
        for (const t of unitRoots(
          3 * (-cx + 3 * c.x1 - 3 * c.x2 + c.x),
          6 * (cx - 2 * c.x1 + c.x2),
          3 * (c.x1 - cx),
        )) {
          add(cubicAt(cx, c.x1, c.x2, c.x, t), cubicAt(cy, c.y1, c.y2, c.y, t));
        }
        for (const t of unitRoots(
          3 * (-cy + 3 * c.y1 - 3 * c.y2 + c.y),
          6 * (cy - 2 * c.y1 + c.y2),
          3 * (c.y1 - cy),
        )) {
          add(cubicAt(cx, c.x1, c.x2, c.x, t), cubicAt(cy, c.y1, c.y2, c.y, t));
        }
        cx = c.x;
        cy = c.y;
        break;
      }
      case 'Q': {
        add(c.x, c.y);
        for (const t of unitRoots(0, 2 * (cx - 2 * c.x1 + c.x), 2 * (c.x1 - cx))) {
          add(quadAt(cx, c.x1, c.x, t), quadAt(cy, c.y1, c.y, t));
        }
        for (const t of unitRoots(0, 2 * (cy - 2 * c.y1 + c.y), 2 * (c.y1 - cy))) {
          add(quadAt(cx, c.x1, c.x, t), quadAt(cy, c.y1, c.y, t));
        }
        cx = c.x;
        cy = c.y;
        break;
      }
      case 'Z':
        cx = sx;
        cy = sy;
        break;
    }
  }
  if (minX === Infinity) return null;
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** Applies an affine matrix to every point (Béziers stay exact under affine maps). */
export function transformPath(commands: readonly PathCommand[], m: PathMatrix): PathCommand[] {
  const [a, b, c, d, e, f] = m;
  const tx = (x: number, y: number): number => a * x + c * y + e;
  const ty = (x: number, y: number): number => b * x + d * y + f;
  return commands.map((k): PathCommand => {
    switch (k.op) {
      case 'M':
      case 'L':
        return { op: k.op, x: tx(k.x, k.y), y: ty(k.x, k.y) };
      case 'C':
        return {
          op: 'C',
          x1: tx(k.x1, k.y1),
          y1: ty(k.x1, k.y1),
          x2: tx(k.x2, k.y2),
          y2: ty(k.x2, k.y2),
          x: tx(k.x, k.y),
          y: ty(k.x, k.y),
        };
      case 'Q':
        return {
          op: 'Q',
          x1: tx(k.x1, k.y1),
          y1: ty(k.x1, k.y1),
          x: tx(k.x, k.y),
          y: ty(k.x, k.y),
        };
      case 'Z':
        return k;
    }
  });
}

/** Formats a number for path data: at most `precision` decimals, no `-0`, no trailing zeros. */
export function formatPathNumber(v: number, precision = 3): string {
  const p = 10 ** precision;
  const r = Math.round(v * p) / p;
  if (r === 0 || !Number.isFinite(r)) return '0';
  return String(r);
}

/**
 * Writes normalized commands as compact absolute path data (`M0 0L10 0C…Z`), numbers rounded
 * to `precision` decimals.
 */
export function formatPathData(commands: readonly PathCommand[], precision = 3): string {
  const n = (v: number): string => formatPathNumber(v, precision);
  const parts: string[] = [];
  for (const c of commands) {
    switch (c.op) {
      case 'M':
      case 'L':
        parts.push(`${c.op}${n(c.x)} ${n(c.y)}`);
        break;
      case 'C':
        parts.push(`C${n(c.x1)} ${n(c.y1)} ${n(c.x2)} ${n(c.y2)} ${n(c.x)} ${n(c.y)}`);
        break;
      case 'Q':
        parts.push(`Q${n(c.x1)} ${n(c.y1)} ${n(c.x)} ${n(c.y)}`);
        break;
      case 'Z':
        parts.push('Z');
        break;
    }
  }
  return parts.join('');
}
