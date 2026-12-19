/**
 * Polygon modelling for the bundled 3D models: control cages of quads and triangles with a material
 * per face, smoothed with Catmull-Clark subdivision like a car body in a modelling program. No
 * dependencies.
 */
export type Vec3 = readonly [number, number, number];

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const length = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
export const unit = (a: Vec3): Vec3 => {
  const l = length(a);
  return l > 1e-12 ? scale(a, 1 / l) : [0, 1, 0];
};
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
export const smoothstep = (a: number, b: number, x: number): number => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** A smooth curve through points sorted by their first number (monotone between them). */
export function curve(points: readonly (readonly [number, number])[]): (x: number) => number {
  const n = points.length;
  const slope = points.map((p, i) => {
    const a = points[i - 1];
    const b = points[i + 1];
    if (a === undefined || b === undefined) {
      const q = (b ?? a)!;
      return (q[1] - p[1]) / (q[0] - p[0]);
    }
    const s0 = (p[1] - a[1]) / (p[0] - a[0]);
    const s1 = (b[1] - p[1]) / (b[0] - p[0]);
    if (s0 * s1 <= 0) return 0;
    const h0 = p[0] - a[0];
    const h1 = b[0] - p[0];
    return (3 * (h0 + h1)) / ((2 * h1 + h0) / s0 + (h1 + 2 * h0) / s1);
  });
  return (x) => {
    if (x <= points[0]![0]) return points[0]![1];
    if (x >= points[n - 1]![0]) return points[n - 1]![1];
    let i = 0;
    while (x > points[i + 1]![0]) i++;
    const [x0, y0] = points[i]!;
    const [x1, y1] = points[i + 1]!;
    const h = x1 - x0;
    const t = (x - x0) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    return (
      (2 * t3 - 3 * t2 + 1) * y0 +
      (t3 - 2 * t2 + t) * h * slope[i]! +
      (-2 * t3 + 3 * t2) * y1 +
      (t3 - t2) * h * slope[i + 1]!
    );
  };
}

export interface Face {
  readonly v: readonly number[];
  readonly material: string;
}

export class Mesh {
  points: Vec3[] = [];
  faces: Face[] = [];
  /** Edges that stay sharp: "low,high" vertex numbers. */
  creases = new Set<string>();

  point(p: Vec3): number {
    return this.points.push(p) - 1;
  }

  face(material: string, ...v: number[]): void {
    // Faces with a point twice become triangles; with fewer than three different points, nothing.
    const distinct = v.filter((x, i) => x !== v[(i + 1) % v.length]);
    if (distinct.length >= 3) this.faces.push({ v: distinct, material });
  }

  crease(a: number, b: number): void {
    this.creases.add(a < b ? `${a},${b}` : `${b},${a}`);
  }

  /** A grid of points as faces; `material` of the cell between rows j, j+1 and columns i, i+1. */
  grid(
    ids: readonly (readonly number[])[],
    material: (i: number, j: number) => string | null,
  ): void {
    for (let i = 0; i + 1 < ids.length; i++)
      for (let j = 0; j + 1 < ids[i]!.length; j++) {
        const m = material(i, j);
        if (m !== null)
          this.face(m, ids[i]![j]!, ids[i + 1]![j]!, ids[i + 1]![j + 1]!, ids[i]![j + 1]!);
      }
  }

  /** Joins points closer than `eps` (the two halves of a mirrored body along the middle). */
  weld(eps = 1e-5): Mesh {
    const out = new Mesh();
    const seen = new Map<string, number>();
    const map = this.points.map((p) => {
      const key = p.map((c) => Math.round(c / eps)).join(',');
      let i = seen.get(key);
      if (i === undefined) {
        i = out.point(p);
        seen.set(key, i);
      }
      return i;
    });
    for (const f of this.faces) out.face(f.material, ...f.v.map((i) => map[i]!));
    for (const c of this.creases) {
      const [a, b] = c.split(',').map((i) => map[Number(i)]!) as [number, number];
      if (a !== b) out.crease(a, b);
    }
    return out;
  }

  /** This mesh and its mirror image at x = 0. */
  mirrored(): Mesh {
    const out = new Mesh();
    out.points = [...this.points, ...this.points.map((p): Vec3 => [-p[0], p[1], p[2]])];
    const n = this.points.length;
    out.faces = [
      ...this.faces,
      ...this.faces.map((f) => ({
        v: [...f.v].reverse().map((i) => i + n),
        material: f.material,
      })),
    ];
    for (const c of this.creases) {
      const [a, b] = c.split(',').map(Number) as [number, number];
      out.crease(a, b);
      out.crease(a + n, b + n);
    }
    return out.weld();
  }

  append(other: Mesh, move: (p: Vec3) => Vec3 = (p) => p, flip = false): this {
    const n = this.points.length;
    this.points.push(...other.points.map(move));
    for (const f of other.faces)
      this.faces.push({
        v: (flip ? [...f.v].reverse() : f.v).map((i) => i + n),
        material: f.material,
      });
    for (const c of other.creases) {
      const [a, b] = c.split(',').map(Number) as [number, number];
      this.crease(a + n, b + n);
    }
    return this;
  }

  /** One step of Catmull-Clark. Open borders and creases stay sharp curves. */
  subdivided(): Mesh {
    const { points, faces } = this;
    const out = new Mesh();
    const key = (a: number, b: number): string => (a < b ? `${a},${b}` : `${b},${a}`);
    const center = faces.map((f): Vec3 => {
      const s = f.v.reduce<Vec3>((t, i) => add(t, points[i]!), [0, 0, 0]);
      return scale(s, 1 / f.v.length);
    });
    interface Edge {
      a: number;
      b: number;
      faces: number[];
      sharp: boolean;
      id: number;
    }
    const edges = new Map<string, Edge>();
    const around: { faces: number[]; edges: Edge[] }[] = points.map(() => ({
      faces: [],
      edges: [],
    }));
    faces.forEach((f, fi) => {
      f.v.forEach((a, k) => {
        const b = f.v[(k + 1) % f.v.length]!;
        around[a]!.faces.push(fi);
        let e = edges.get(key(a, b));
        if (e === undefined) {
          e = { a, b, faces: [], sharp: false, id: -1 };
          edges.set(key(a, b), e);
          around[a]!.edges.push(e);
          around[b]!.edges.push(e);
        }
        e.faces.push(fi);
      });
    });
    for (const [k, e] of edges) e.sharp = e.faces.length !== 2 || this.creases.has(k);

    const moved = points.map((p, i): Vec3 => {
      const { faces: fs, edges: es } = around[i]!;
      if (es.length === 0) return p;
      const sharp = es.filter((e) => e.sharp);
      const other = (e: Edge): Vec3 => points[e.a === i ? e.b : e.a]!;
      if (sharp.length > 2) return p;
      if (sharp.length === 2)
        return add(scale(p, 0.75), scale(add(other(sharp[0]!), other(sharp[1]!)), 0.125));
      const n = fs.length;
      const f = scale(
        fs.reduce<Vec3>((s, fi) => add(s, center[fi]!), [0, 0, 0]),
        1 / n,
      );
      const r = scale(
        es.reduce<Vec3>((s, e) => add(s, scale(add(p, other(e)), 0.5)), [0, 0, 0]),
        1 / es.length,
      );
      return scale(add(add(f, scale(r, 2)), scale(p, n - 3)), 1 / n);
    });
    moved.forEach((p) => out.point(p));
    const centerId = center.map((c) => out.point(c));
    for (const [k, e] of edges) {
      const mid = scale(add(points[e.a]!, points[e.b]!), 0.5);
      e.id = out.point(
        e.sharp
          ? mid
          : scale(add(add(center[e.faces[0]!]!, center[e.faces[1]!]!), scale(mid, 2)), 0.25),
      );
      if (this.creases.has(k)) {
        out.crease(e.a, e.id);
        out.crease(e.id, e.b);
      }
    }
    faces.forEach((f, fi) => {
      f.v.forEach((v, k) => {
        const next = f.v[(k + 1) % f.v.length]!;
        const prev = f.v[(k + f.v.length - 1) % f.v.length]!;
        out.faces.push({
          v: [v, edges.get(key(v, next))!.id, centerId[fi]!, edges.get(key(prev, v))!.id],
          material: f.material,
        });
      });
    });
    return out;
  }

  smooth(levels: number): Mesh {
    return levels <= 0 ? this : this.subdivided().smooth(levels - 1);
  }

  /** The open borders that satisfy a test, as chains of points in face order. */
  borders(): number[][] {
    const next = new Map<number, number>();
    const count = new Map<string, number>();
    const key = (a: number, b: number): string => (a < b ? `${a},${b}` : `${b},${a}`);
    for (const f of this.faces)
      f.v.forEach((a, k) => {
        const b = f.v[(k + 1) % f.v.length]!;
        count.set(key(a, b), (count.get(key(a, b)) ?? 0) + 1);
      });
    for (const f of this.faces)
      f.v.forEach((a, k) => {
        const b = f.v[(k + 1) % f.v.length]!;
        if (count.get(key(a, b)) === 1) next.set(a, b);
      });
    const out: number[][] = [];
    while (next.size > 0) {
      const start = next.keys().next().value as number;
      const chain = [start];
      let at = next.get(start);
      next.delete(start);
      while (at !== undefined) {
        chain.push(at);
        const to = next.get(at);
        next.delete(at);
        at = to;
      }
      out.push(chain);
    }
    return out;
  }
}

/** Triangles of one material, ready for the GPU. */
export interface Part {
  material: string;
  positions: number[];
  normals: number[];
  colors?: number[];
  uvs?: number[];
  indices: number[];
}

/**
 * Triangles with smooth normals, split by material and at edges sharper than `angle` degrees. The
 * normals come from the whole mesh, so the light runs on across the line between two materials.
 */
export function triangles(m: Mesh, angle = 40, shade?: (p: Vec3, n: Vec3) => number): Part[] {
  const limit = Math.cos((angle * Math.PI) / 180);
  const normal = m.faces.map((f): Vec3 => {
    // Newell's method: right also for faces that are not flat. Its length is twice the area.
    let n: Vec3 = [0, 0, 0];
    f.v.forEach((i, k) => {
      const a = m.points[i]!;
      const b = m.points[f.v[(k + 1) % f.v.length]!]!;
      n = add(n, [
        (a[1] - b[1]) * (a[2] + b[2]),
        (a[2] - b[2]) * (a[0] + b[0]),
        (a[0] - b[0]) * (a[1] + b[1]),
      ]);
    });
    return n;
  });
  const at: number[][] = m.points.map(() => []);
  m.faces.forEach((f, fi) => f.v.forEach((i) => at[i]!.push(fi)));
  const parts = new Map<string, Part & { ids: Map<string, number> }>();
  m.faces.forEach((f, fi) => {
    let part = parts.get(f.material);
    if (part === undefined) {
      part = { material: f.material, positions: [], normals: [], indices: [], ids: new Map() };
      if (shade !== undefined) part.colors = [];
      parts.set(f.material, part);
    }
    const own = unit(normal[fi]!);
    const ids = f.v.map((i) => {
      let n: Vec3 = [0, 0, 0];
      for (const other of at[i]!)
        if (unit(normal[other]!).reduce((s, c, k) => s + c * own[k]!, 0) >= limit)
          n = add(n, normal[other]!);
      n = unit(n);
      const key = `${i}|${n.map((c) => Math.round(c * 200)).join(',')}`;
      let id = part.ids.get(key);
      if (id === undefined) {
        id = part.positions.length / 3;
        part.ids.set(key, id);
        part.positions.push(...m.points[i]!);
        part.normals.push(...n);
        if (shade !== undefined) {
          const s = shade(m.points[i]!, n);
          part.colors!.push(s, s, s);
        }
      }
      return id;
    });
    for (let k = 2; k < ids.length; k++) part.indices.push(ids[0]!, ids[k - 1]!, ids[k]!);
  });
  return [...parts.values()].map(({ ids: _ids, ...p }) => p);
}

/** A surface of revolution around the x axis through a profile of [x, radius] points. */
export function lathe(
  profile: readonly (readonly [number, number])[],
  segments: number,
  material: (j: number) => string,
): Mesh {
  const m = new Mesh();
  const rings = Array.from({ length: segments }, (_, i) => {
    const a = (i / segments) * 2 * Math.PI;
    return profile.map(([x, r]) => m.point([x, r * Math.cos(a), r * Math.sin(a)]));
  });
  m.grid([...rings, rings[0]!], (_i, j) => material(j));
  return m;
}

/** A closed box with rounded edges after smoothing. `taper` scales its +y end. */
export function box(size: Vec3, material: string, taper: readonly [number, number] = [1, 1]): Mesh {
  const m = new Mesh();
  const [x, y, z] = scale(size, 0.5);
  const id = [-1, 1].map((sy) =>
    (
      [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ] as const
    ).map(([sx, sz]) =>
      m.point([sx * x * (sy > 0 ? taper[0] : 1), sy * y, sz * z * (sy > 0 ? taper[1] : 1)]),
    ),
  ) as [number[], number[]];
  const [b, t] = id;
  m.face(material, b[0]!, b[1]!, b[2]!, b[3]!);
  m.face(material, t[3]!, t[2]!, t[1]!, t[0]!);
  for (let k = 0; k < 4; k++) m.face(material, b[(k + 1) % 4]!, b[k]!, t[k]!, t[(k + 1) % 4]!);
  return m;
}

/**
 * A box with straight sides and narrowly rounded edges: three cells along each side, the outer ones
 * `radius` wide, so that smoothing only rounds the edges. `taper` scales its upper end.
 */
export function block(
  size: Vec3,
  material: string,
  radius = 0.06,
  taper: readonly [number, number] = [1, 1],
): Mesh {
  const m = new Mesh();
  const h = scale(size, 0.5);
  const steps = h.map((a) => {
    const r = Math.min(radius, a * 0.6);
    return [-a, -a + r, a - r, a];
  });
  for (let k = 0; k < 3; k++) {
    const u = (k + 1) % 3;
    const v = (k + 2) % 3;
    for (const end of [0, 3]) {
      const ids = steps[u]!.map((a) =>
        steps[v]!.map((b) => {
          const p = [0, 0, 0];
          p[k] = steps[k]![end]!;
          p[u] = a;
          p[v] = b;
          const t = (p[1]! + h[1]) / (2 * h[1]);
          return m.point([p[0]! * lerp(1, taper[0], t), p[1]!, p[2]! * lerp(1, taper[1], t)]);
        }),
      );
      for (let i = 0; i < 3; i++)
        for (let j = 0; j < 3; j++) {
          const q = [ids[i]![j]!, ids[i + 1]![j]!, ids[i + 1]![j + 1]!, ids[i]![j + 1]!];
          m.face(material, ...(end === 3 ? q : q.reverse()));
        }
    }
  }
  return m.weld();
}

/** Parts moved by `by`. */
export function moved(parts: readonly Part[], by: Vec3): Part[] {
  return parts.map((p) => ({ ...p, positions: p.positions.map((v, i) => v + by[i % 3]!) }));
}

/**
 * Joins the parts of one material: each material of a mesh costs one draw. `as` gives materials
 * another one first, where the difference does not show.
 */
export function joined(parts: readonly Part[], as: Readonly<Record<string, string>> = {}): Part[] {
  const out = new Map<string, Part>();
  const colored = parts.some((p) => p.colors !== undefined);
  for (const p of parts) {
    const material = as[p.material] ?? p.material;
    let into = out.get(material);
    if (into === undefined) {
      into = { material, positions: [], normals: [], indices: [], ...(colored && { colors: [] }) };
      out.set(material, into);
    }
    const first = into.positions.length / 3;
    for (const v of p.positions) into.positions.push(v);
    for (const v of p.normals) into.normals.push(v);
    if (colored) for (const v of p.colors ?? p.positions.map(() => 1)) into.colors!.push(v);
    for (const i of p.indices) into.indices.push(first + i);
  }
  return [...out.values()];
}
