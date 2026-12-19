/**
 * Cars for driver assistance views and vehicle pages. Metres; the car drives towards +z, stands on
 * y = 0, and +x is its left side.
 *
 * The body is one control cage: rings across the car at stations along it, each from the sill (row
 * 0) up the side, over the window to the middle of the roof (row 13), and a patch that closes the
 * front and the rear. Design curves give the shape, narrow rows and columns the lines: light bars,
 * door gaps, window trim. Subdivision makes the surfaces.
 */
import { Glb, png, type Material } from './glb.ts';
import {
  box,
  clamp,
  curve,
  joined,
  lathe,
  lerp,
  Mesh,
  moved,
  smoothstep,
  triangles,
  type Part,
  type Vec3,
} from './mesh.ts';

type Curve = readonly (readonly [number, number])[];

export interface CarSpec {
  name: string;
  /** Half of the width without mirrors. */
  half: number;
  front: number;
  rear: number;
  /** z of the axles, radius and width of the tyres. */
  axles: readonly [front: number, rear: number];
  tyre: readonly [radius: number, width: number];
  sill: number;
  /** Height of the middle line over z, from the tail to the nose. */
  top: Curve;
  /** Share of `half` over z, seen from above. */
  plan: Curve;
  /** Height of the shoulder (and the light bars) and of the window line, over z. */
  shoulder: Curve;
  belt: Curve;
  /** Half width of the roof rail over z, and how far it lies below the middle line. */
  rail: Curve;
  drop: Curve;
  /** z of the windows' ends: base of the rear window, its top, top of the windshield, its base. */
  glass: readonly [rearBase: number, rearTop: number, frontTop: number, frontBase: number];
  /** z of the door gaps: rear door's front edge (middle pillar), front door's front edge. */
  doors: readonly [middle: number, front: number];
  /** How far the middle of nose and tail stand out before their corners. */
  bow: readonly [front: number, rear: number];
  /** No windows behind the front doors. */
  closed?: boolean;
  /** Roof and cladding in black. */
  darkRoof?: boolean;
  cladding?: boolean;
  /** Rows of the front that are an opening (0–3), from the outer column on. */
  grille: readonly { rows: readonly [number, number]; from: number }[];
  /** Column from which the black lower part of the tail is twice as high. */
  diffuser: number;
  /** Height of the light bars. */
  lamp: number;
  /** Columns the front lights cover, of 8 from the corner to the middle. */
  headlight: number;
  spokes: number;
}

const ROWS = 14;

interface Station {
  /** z of the lower rows (wheel arch, sill) and of the upper ones (window line, roof). */
  low: number;
  up: number;
  /** Height of row 0 in a wheel arch. */
  arch?: number;
  /** Faces from this station to the next. */
  mark?: 'gap' | 'pillar';
  /** One of the two edges of a door gap. */
  gap?: boolean;
}

/** Stations around a wheel, from its rear to its front; `up` are the z of the upper rows there. */
function archStations(spec: CarSpec, axle: number, up: readonly number[]): Station[] {
  const r = spec.tyre[0];
  const radius = r + 0.066;
  const at = (deg: number): [number, number] => [
    Math.cos((deg * Math.PI) / 180) * radius,
    r + Math.sin((deg * Math.PI) / 180) * radius,
  ];
  const points: (readonly [number, number | undefined])[] = [
    [-radius - 0.025, undefined],
    [-radius, r * 0.98],
    ...[150, 120, 90, 60, 30].map(at),
    [radius, r * 0.98],
    [radius + 0.025, undefined],
  ];
  return points.map(([dz, y], i) => ({
    low: axle + dz,
    up: up[i]!,
    ...(y !== undefined ? { arch: y } : {}),
  }));
}

/** The lower body leans in or out along nose and tail: z offset of rows 0–5, outwards. */
const NOSE = [-0.13, -0.035, 0.0, 0.0, -0.012, -0.045];
const TAIL = [-0.12, -0.02, -0.005, -0.012, -0.004, 0.0];

function bodyCage(spec: CarSpec): { cage: Mesh; borderRows: number[][] } {
  const top = curve(spec.top);
  const plan = curve(spec.plan);
  const shoulder = curve(spec.shoulder);
  const belt = curve(spec.belt);
  const rail = curve(spec.rail);
  const drop = curve(spec.drop);
  const [rearBase, rearTop, frontTop, frontBase] = spec.glass;
  const [middle, frontDoor] = spec.doors;
  const [axleF, axleR] = spec.axles;
  const zRear = spec.rear + spec.bow[1];
  const zFront = spec.front - spec.bow[0];
  const archR = spec.tyre[0] + 0.09;

  // Upper rows follow the windows, lower rows the wheels: each station has both.
  const mix = (a: number, b: number, n: number): number[] =>
    Array.from({ length: n }, (_, i) => lerp(a, b, i / (n - 1)));
  const rearUp = [
    rearBase,
    lerp(rearBase, rearTop, 0.2),
    lerp(rearBase, rearTop, 0.42),
    lerp(rearBase, rearTop, 0.66),
    lerp(rearBase, rearTop, 0.86),
    rearTop,
    ...mix(rearTop, middle - 0.2, 4).slice(1),
  ];
  const frontEnd = Math.max(axleF + archR + 0.02, frontBase + 0.6);
  const frontUp = [frontBase, ...mix(frontBase + 0.1, Math.min(frontEnd, zFront - 0.2), 8)];
  const stations: Station[] = [
    { low: zRear, up: zRear },
    { low: zRear + 0.07, up: zRear + 0.07 },
    {
      low: lerp(zRear + 0.07, axleR - archR, 0.55),
      up: lerp(zRear + 0.07, rearBase, 0.55),
    },
    ...archStations(spec, axleR, rearUp),
    { low: middle - 0.006, up: middle - 0.045, mark: 'pillar', gap: true },
    { low: middle + 0.006, up: middle + 0.045, gap: true },
    { low: lerp(middle, frontDoor, 0.45), up: frontTop },
    { low: lerp(middle, frontDoor, 0.8), up: lerp(frontTop, frontBase, 0.38) },
    { low: frontDoor - 0.006, up: lerp(frontTop, frontBase, 0.68), mark: 'gap', gap: true },
    { low: frontDoor + 0.006, up: lerp(frontTop, frontBase, 0.76), gap: true },
    ...archStations(spec, axleF, frontUp),
    {
      low: lerp(axleF + archR, zFront - 0.07, 0.55),
      up: lerp(frontUp[8]!, zFront - 0.07, 0.55),
    },
    { low: zFront - 0.07, up: zFront - 0.07 },
    { low: zFront, up: zFront },
  ];

  const cage = new Mesh();
  const n = stations.length;
  /** Window zone: 0 outside, 1 between the bases of front and rear window. */
  const inGlass = (z: number): boolean => z > rearBase - 1e-6 && z < frontBase + 1e-6;

  const ring = (s: Station, i: number): number[] => {
    const end = i === 0 ? TAIL : i === n - 1 ? NOSE : null;
    const blend = [0, 0.2, 0.55, 0.82, 0.92];
    // Door gaps run straight down; only above the window line they spread into a pillar.
    const z = (j: number): number =>
      (s.gap === true && j <= 5 ? s.low : j < 5 ? lerp(s.low, s.up, blend[j]!) : s.up) +
      (end !== null && j <= 5 ? (i === 0 ? -1 : 1) * end[j]! : 0);
    const w = (j: number): number => spec.half * plan(z(j));
    const y4 = shoulder(s.up);
    const y3 = y4 - spec.lamp;
    const y5 = belt(s.up);
    const y0 = s.arch ?? spec.sill;
    const lift = s.arch !== undefined ? 1 : 0;
    const out: Vec3[] = [
      [w(0) * (lift === 1 ? 0.985 : 0.95), y0, z(0)],
      [w(1) * 0.988, lerp(y0, y3, lift === 1 ? 0.2 : 0.3), z(1)],
      [w(2), lerp(y0, y3, 0.62), z(2)],
      [w(3) * 0.994, y3, z(3)],
      [w(4) * 0.98, y4, z(4)],
      [w(5) * 0.94, y5, z(5)],
    ];
    // Rail: on the windows it runs along the roof; on hood and trunk along their edges.
    const zu = s.up;
    const xr = Math.min(rail(zu), w(5) * 0.9);
    const yc = top(zu);
    const yr = yc - drop(zu);
    const b = out[5]!;
    const high = clamp((yr - y5) / 0.35, 0, 1);
    for (const t of [inGlass(zu) ? 0.055 : 0.1, 0.5, 0.94]) {
      const bulge = 0.028 * Math.sin(Math.PI * t) * high;
      out.push([lerp(b[0], xr, t) + bulge, lerp(y5, yr, t) + bulge * 0.4, zu]);
    }
    const inner = inGlass(zu) ? 0.925 : 0.982;
    for (const f of [1, inner, 0.62, 0.31, 0]) {
      const x = xr * f;
      out.push([x, yr + (yc - yr) * (1 - f ** 2.3), zu]);
    }
    // Nose, tail and the windows' bases curve out towards the middle.
    const near = (a: number, size: number): number => Math.exp(-(((zu - a) / size) ** 2));
    const bow =
      spec.bow[0] * smoothstep(zFront - 0.5, zFront, zu) -
      spec.bow[1] * smoothstep(zRear + 0.4, zRear, zu) +
      0.12 * near(frontBase, 0.35) +
      0.05 * near(frontTop, 0.25) -
      0.09 * near(rearBase, 0.25) -
      0.03 * near(rearTop, 0.2);
    return out.map((p, j) =>
      cage.point(j < 5 ? p : [p[0], p[1], p[2] + bow * (1 - (p[0] / w(5)) ** 2)]),
    );
  };
  const rings = stations.map(ring);

  const roof = spec.darkRoof === true ? 'Glass' : 'Paint';
  const low = spec.cladding === true ? 'Cladding' : 'Paint';
  cage.grid(rings, (i, j) => {
    const a = stations[i]!;
    const b = stations[i + 1]!;
    const zm = (a.up + b.up) / 2;
    const window = inGlass(zm) && !(spec.closed === true && zm < middle);
    if (j === 0) return low;
    if (a.mark !== undefined && j <= 4) return 'Gap';
    if (j === 3 && i <= 1) return i === 0 ? 'Turn' : 'Taillight';
    if (j === 3 && i >= n - 3) return 'Headlight';
    if (j < 5) return 'Paint';
    if (!window) return j === 9 && zm > frontBase && i < n - 2 ? 'Gap' : 'Paint';
    if (j === 5) return 'Trim';
    if (j === 6 || j === 7) return a.mark === 'pillar' ? 'Trim' : 'Glass';
    if (j === 8) return roof === 'Glass' ? 'Trim' : 'Paint';
    const onRoof = spec.closed === true ? zm < frontTop : zm > rearTop && zm < frontTop;
    if (j === 9) return onRoof ? (roof === 'Glass' ? 'Trim' : 'Paint') : 'Trim';
    return onRoof ? roof : 'Glass';
  });

  // Narrow strips keep their width only between creases: smoothing would pull them apart.
  stations.forEach((s, i) => {
    if (s.gap === true) for (let j = 0; j < 5; j++) cage.crease(rings[i]![j]!, rings[i]![j + 1]!);
    if (i + 1 === n) return;
    const z = (s.up + stations[i + 1]!.up) / 2;
    const rows = inGlass(z) ? [5, 6] : z > frontBase ? [9, 10] : [];
    // The shoulder line runs on from the rear lights to the front ones.
    rows.push(3, 4);
    for (const j of rows) cage.crease(rings[i]![j]!, rings[i + 1]![j]!);
  });

  // The grid runs forward and up, which turns the faces inwards on the left side.
  cage.faces = cage.faces.map((f) => ({ v: [...f.v].reverse(), material: f.material }));

  // ---- nose and tail: columns from the corner (the ring's rows 0–5) to the middle
  const close = (side: 1 | -1): void => {
    const edge = rings[side === 1 ? n - 1 : 0]!;
    const p = (j: number): Vec3 => cage.points[edge[j]!]!;
    const corner = Array.from({ length: 6 }, (_, j) => p(j));
    const upper = Array.from({ length: ROWS - 5 }, (_, i) => p(5 + i));
    const bow = spec.bow[side === 1 ? 0 : 1];
    const ids = upper.map((u, i) =>
      corner.map((c, j) => {
        if (i === 0) return edge[j]!;
        if (j === 5) return edge[5 + i]!;
        const x = (u[0] / corner[5]![0]) * c[0];
        // Lights and bumper run level; only the upper edge follows hood or trunk.
        const y = c[1] + (u[1] - corner[5]![1]) * [0, 0, 0, 0.12, 0.16, 1][j]!;
        return cage.point([x, y, c[2] + side * bow * (1 - (x / c[0]) ** 2)]);
      }),
    );
    const material = (i: number, j: number): string => {
      if (side === -1) {
        if (j === 0) return i === 0 ? low : 'Cladding';
        if (j === 1 && i >= spec.diffuser) return 'Cladding';
        if (j === 3) return i === 0 ? 'Turn' : 'Taillight';
        return 'Paint';
      }
      if (j === 3 && i < spec.headlight) return 'Headlight';
      for (const g of spec.grille)
        if (j >= g.rows[0] && j <= g.rows[1] && i >= g.from) return 'Grille';
      return j === 0 ? low : 'Paint';
    };
    for (let i = 0; i + 1 < ids.length; i++)
      for (const j of [1, 2, 3, 4]) cage.crease(ids[i]![j]!, ids[i + 1]![j]!);
    for (let i = 0; i + 1 < ids.length; i++)
      for (let j = 0; j < 5; j++) {
        const q = [ids[i]![j]!, ids[i + 1]![j]!, ids[i + 1]![j + 1]!, ids[i]![j + 1]!];
        cage.face(material(i, j), ...(side === 1 ? q.reverse() : q));
      }
  };
  close(1);
  close(-1);
  return { cage, borderRows: rings };
}

/** Skirt behind the lower edge: gives the wheel arches and the sill their depth. */
function skirt(body: Mesh, depth: number): Mesh {
  const out = new Mesh();
  for (const chain of body.borders()) {
    const ids = chain.map((i) => {
      const [x, y, z] = body.points[i]!;
      const inward = Math.sign(x) * Math.min(Math.abs(x), depth);
      return [
        out.point([x, y, z]),
        out.point([x - inward * 0.12, y + 0.004, z]),
        out.point([x - inward, y + 0.01, z]),
      ];
    });
    for (let k = 0; k + 1 < ids.length; k++) {
      const a = ids[k]!;
      const b = ids[k + 1]!;
      for (const j of [0, 1]) out.face('Underbody', a[j]!, a[j + 1]!, b[j + 1]!, b[j]!);
    }
  }
  return out;
}

/** The mirror image of a part at x = 0. */
export const flipped = (p: Part): Part => ({
  ...p,
  positions: p.positions.map((v, i) => (i % 3 === 0 ? -v : v)),
  normals: p.normals.map((v, i) => (i % 3 === 0 ? -v : v)),
  indices: p.indices.map((_, i) => p.indices[i - (i % 3) + [0, 2, 1][i % 3]!]!),
});

/** A left wheel around its own middle, outer side towards +x. */
export function wheel(radius: number, width: number, spokes: number, fine: boolean): Part[] {
  const r = radius;
  const w = width / 2;
  const rim = r * 0.735;
  const segments = fine ? 44 : 24;
  const out = new Mesh();
  out.append(
    lathe(
      [
        [-w * 0.9, rim],
        [-w, r * 0.84],
        [-w * 0.97, r * 0.94],
        [-w * 0.76, r * 0.993],
        [0, r],
        [w * 0.76, r * 0.993],
        [w * 0.97, r * 0.94],
        [w, r * 0.84],
        [w * 0.93, rim * 1.02],
      ],
      segments,
      () => 'Tyre',
    ),
  );
  out.append(
    lathe(
      [
        [w * 0.93, rim * 1.02],
        [w * 0.99, rim * 0.995],
        [w * 0.95, rim * 0.955],
        [w * 0.5, rim * 0.92],
        [-w * 0.2, rim * 0.9],
      ],
      segments,
      () => 'Rim',
    ),
  );
  out.append(
    lathe(
      [
        [-w * 0.2, rim * 0.9],
        [-w * 0.16, rim * 0.5],
        [-w * 0.1, 0.0001],
      ],
      segments,
      () => 'Underbody',
    ),
  );
  // Brake disc.
  out.append(
    lathe(
      [
        [w * 0.02, rim * 0.72],
        [w * 0.06, rim * 0.72],
        [w * 0.06, rim * 0.3],
      ],
      segments,
      () => 'Disc',
    ),
  );
  for (let i = 0; i < spokes; i++) {
    const blade = box([w * 0.3, rim * 1.06, rim * 0.17], 'Rim', [0.9, 1.5]).smooth(fine ? 2 : 1);
    const a = (i / spokes) * 2 * Math.PI;
    out.append(blade, ([x, y, z]) => {
      const reach = y + rim * 0.55;
      // Spokes lean out from the hub to the rim and sweep a little.
      const side = z + 0.1 * rim * (reach / rim) ** 2;
      const depth = x + w * lerp(0.5, 0.78, clamp(reach / rim, 0, 1));
      return [
        depth,
        reach * Math.cos(a) - side * Math.sin(a),
        reach * Math.sin(a) + side * Math.cos(a),
      ];
    });
  }
  out.append(
    lathe(
      [
        [w * 0.3, rim * 0.2],
        [w * 0.62, rim * 0.19],
        [w * 0.72, rim * 0.12],
        [w * 0.74, 0.0001],
      ],
      segments,
      () => 'Rim',
    ),
  );
  return triangles(out, 38);
}

/** Named so that a scene can override them: `material.Paint.baseColor`. */
export const MATERIALS: Readonly<Record<string, Material>> = {
  Paint: { color: [0.34, 0.36, 0.4], metallic: 0.65, roughness: 0.34, clearcoat: 1 },
  Glass: { color: [0.012, 0.015, 0.02], metallic: 0, roughness: 0.06, clearcoat: 1 },
  Trim: { color: [0.01, 0.011, 0.013], metallic: 0.2, roughness: 0.28 },
  Gap: { color: [0.002, 0.002, 0.003], metallic: 0, roughness: 0.9 },
  Grille: { color: [0.012, 0.013, 0.015], metallic: 0.2, roughness: 0.5 },
  Cladding: { color: [0.018, 0.019, 0.022], metallic: 0, roughness: 0.62 },
  Underbody: { color: [0.004, 0.004, 0.005], metallic: 0, roughness: 0.95, doubleSided: true },
  Tyre: { color: [0.014, 0.014, 0.016], metallic: 0, roughness: 0.82 },
  Rim: { color: [0.42, 0.44, 0.48], metallic: 0.9, roughness: 0.26 },
  Disc: { color: [0.25, 0.25, 0.27], metallic: 0.9, roughness: 0.4 },
  Headlight: { color: [0.9, 0.95, 1], roughness: 0.3, emissive: [0.82, 0.92, 1], strength: 2.2 },
  Taillight: {
    color: [0.25, 0.004, 0.006],
    roughness: 0.3,
    emissive: [1, 0.03, 0.035],
    strength: 1.5,
  },
  TurnLeft: {
    color: [0.25, 0.004, 0.006],
    roughness: 0.3,
    emissive: [1, 0.03, 0.035],
    strength: 1.5,
  },
  TurnRight: {
    color: [0.25, 0.004, 0.006],
    roughness: 0.3,
    emissive: [1, 0.03, 0.035],
    strength: 1.5,
  },
};

/** A soft dark spot that grounds the car without a shadow map. */
export function shadowPart(half: number, rear: number, front: number): [Part, Material] {
  const mx = half * 1.42;
  const z0 = rear - half * 0.45;
  const z1 = front + half * 0.45;
  const texture = png(96, 192, (u, v) => {
    const x = Math.abs(u - 0.5) * 2 * mx;
    const z = lerp(z0, z1, 1 - v);
    const dx = Math.max(0, x - half * 0.62);
    const dz = Math.max(0, rear + half * 0.4 - z, z - (front - half * 0.4));
    const d = Math.hypot(dx, dz) / (half * 0.82);
    return [0, 0, 0, 0.82 * (1 - smoothstep(0, 1, d)) ** 1.3];
  });
  return [
    {
      material: 'Shadow',
      positions: [-mx, 0.012, z0, mx, 0.012, z0, mx, 0.012, z1, -mx, 0.012, z1],
      normals: [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
      uvs: [0, 1, 1, 1, 1, 0, 0, 0],
      indices: [0, 2, 1, 0, 3, 2],
    },
    { color: [1, 1, 1, 1], unlit: true, blend: true, texture },
  ];
}

/** Materials that look the same from a distance. */
export const FAR: Readonly<Record<string, string>> = {
  Gap: 'Cladding',
  Grille: 'Cladding',
  Trim: 'Cladding',
  Underbody: 'Cladding',
  Disc: 'Rim',
  TurnLeft: 'Taillight',
  TurnRight: 'Taillight',
};

export function buildCar(spec: CarSpec, fine = true): { bytes: Uint8Array; triangles: number } {
  const { cage } = bodyCage(spec);
  const body = cage.mirrored().smooth(fine ? 2 : 1);
  // Left and right indicators are materials of their own.
  body.faces = body.faces.map((f) => {
    if (f.material !== 'Turn') return f;
    const x = f.v.reduce((s, i) => s + body.points[i]![0], 0);
    return { v: f.v, material: x > 0 ? 'TurnLeft' : 'TurnRight' };
  });
  const shade = (p: Vec3, normal: Vec3): number =>
    lerp(0.42, 1, smoothstep(0.08, 0.62, p[1])) * (normal[1] < -0.3 ? 0.6 : 1);
  const parts = triangles(body, 60, shade);
  const under = triangles(skirt(body, spec.half * 0.75), 60);

  // Mirrors.
  const belt = curve(spec.belt);
  const at = spec.glass[3] - 0.24;
  const mirror = new Mesh();
  const head = box([0.2, 0.125, 0.1], 'Paint', [0.94, 0.8]).smooth(fine ? 2 : 1);
  const foot = box([0.12, 0.03, 0.05], 'Trim').smooth(1);
  for (const side of [1, -1] as const) {
    mirror.append(
      head,
      ([x, y, z]) => [side * (spec.half + 0.065 + x), belt(at) + 0.085 + y, at + z - 0.15 * x],
      side === -1,
    );
    mirror.append(
      foot,
      ([x, y, z]) => [side * (spec.half - 0.055 + x), belt(at) + 0.02 + y + 0.12 * x, at + z],
      side === -1,
    );
  }

  const [shadow, shadowMaterial] = shadowPart(spec.half, spec.rear, spec.front);
  const glb = new Glb({ ...MATERIALS, Shadow: shadowMaterial });
  const bodyParts = [...parts, ...under, ...triangles(mirror, 60, shade)];
  const [radius, width] = spec.tyre;
  const left = wheel(radius, width, spec.spokes, fine);
  const x = spec.half - width / 2 - 0.022;
  const right = left.map(flipped);
  if (fine) {
    glb.node('Body', joined(bodyParts));
    const meshes = [glb.mesh('WheelLeft', joined(left)), glb.mesh('WheelRight', joined(right))];
    for (const [i, end] of (['Front', 'Rear'] as const).entries()) {
      glb.place(`Wheel${end}Left`, meshes[0]!, [x, radius, spec.axles[i]!]);
      glb.place(`Wheel${end}Right`, meshes[1]!, [-x, radius, spec.axles[i]!]);
    }
  } else {
    // Many of these drive at once: one part, few materials. All rear lights are brake lights.
    const wheels = spec.axles.flatMap((z) => [
      ...moved(left, [x, radius, z]),
      ...moved(right, [-x, radius, z]),
    ]);
    glb.node('Body', joined([...bodyParts, ...wheels], FAR));
  }
  glb.layer('Shadow', [shadow], -1);
  return { bytes: glb.bytes(), triangles: glb.triangles };
}

export const SEDAN: CarSpec = {
  name: 'sedan',
  half: 0.955,
  front: 2.42,
  rear: -2.46,
  axles: [1.5, -1.44],
  tyre: [0.35, 0.245],
  sill: 0.2,
  top: [
    [-2.46, 0.99],
    [-2.2, 1.02],
    [-1.98, 1.05],
    [-1.6, 1.185],
    [-1.12, 1.345],
    [-0.6, 1.425],
    [-0.1, 1.43],
    [0.25, 1.375],
    [0.6, 1.23],
    [1.02, 1.005],
    [1.5, 0.93],
    [2.0, 0.83],
    [2.42, 0.69],
  ],
  plan: [
    [-2.5, 0.76],
    [-2.3, 0.875],
    [-2.0, 0.955],
    [-1.45, 1],
    [0, 0.985],
    [1.5, 0.99],
    [1.95, 0.935],
    [2.2, 0.845],
    [2.4, 0.72],
  ],
  shoulder: [
    [-2.46, 0.83],
    [-1.4, 0.865],
    [0, 0.82],
    [1.4, 0.785],
    [2.0, 0.715],
    [2.42, 0.64],
  ],
  belt: [
    [-2.46, 0.95],
    [-1.9, 0.975],
    [-1.2, 0.965],
    [0, 0.925],
    [1.0, 0.905],
    [1.6, 0.86],
    [2.1, 0.77],
    [2.42, 0.68],
  ],
  rail: [
    [-2.46, 0.66],
    [-1.98, 0.72],
    [-1.6, 0.655],
    [-1.12, 0.6],
    [-0.4, 0.6],
    [0.25, 0.605],
    [0.6, 0.665],
    [1.02, 0.78],
    [1.6, 0.77],
    [2.42, 0.55],
  ],
  drop: [
    [-2.46, 0.03],
    [-1.98, 0.035],
    [-1.12, 0.06],
    [0, 0.07],
    [0.6, 0.075],
    [1.02, 0.06],
    [1.6, 0.045],
    [2.42, 0.01],
  ],
  glass: [-1.98, -1.12, 0.22, 1.02],
  doors: [-0.28, 0.86],
  bow: [0.27, 0.17],
  darkRoof: true,
  grille: [
    { rows: [0, 0], from: 1 },
    { rows: [1, 1], from: 3 },
  ],
  diffuser: 5,
  lamp: 0.042,
  headlight: 6,
  spokes: 10,
};

/** A tall five-door with black cladding and a short tail. */
export const SUV: CarSpec = {
  name: 'suv',
  half: 0.985,
  front: 2.36,
  rear: -2.38,
  axles: [1.44, -1.46],
  tyre: [0.385, 0.255],
  sill: 0.29,
  top: [
    [-2.38, 1.13],
    [-2.28, 1.2],
    [-2.18, 1.3],
    [-1.95, 1.56],
    [-1.75, 1.665],
    [-1.2, 1.71],
    [-0.4, 1.72],
    [0.1, 1.665],
    [0.45, 1.5],
    [0.95, 1.215],
    [1.3, 1.145],
    [1.9, 1.06],
    [2.36, 0.93],
  ],
  plan: [
    [-2.4, 0.83],
    [-2.2, 0.92],
    [-1.95, 0.965],
    [-1.45, 1],
    [0, 0.985],
    [1.45, 0.995],
    [1.9, 0.955],
    [2.15, 0.88],
    [2.36, 0.77],
  ],
  shoulder: [
    [-2.38, 1.01],
    [-1.4, 1.03],
    [0, 0.99],
    [1.4, 0.965],
    [2.0, 0.905],
    [2.36, 0.84],
  ],
  belt: [
    [-2.38, 1.11],
    [-1.9, 1.13],
    [-1.2, 1.115],
    [0, 1.09],
    [0.95, 1.075],
    [1.5, 1.045],
    [2.05, 0.975],
    [2.36, 0.9],
  ],
  rail: [
    [-2.38, 0.72],
    [-2.18, 0.73],
    [-1.75, 0.675],
    [-1.0, 0.665],
    [0.1, 0.655],
    [0.45, 0.71],
    [0.95, 0.83],
    [1.5, 0.83],
    [2.36, 0.62],
  ],
  drop: [
    [-2.38, 0.015],
    [-2.18, 0.035],
    [-1.75, 0.06],
    [0, 0.07],
    [0.45, 0.075],
    [0.95, 0.06],
    [1.5, 0.045],
    [2.36, 0.01],
  ],
  glass: [-2.2, -1.82, 0.08, 0.95],
  doors: [-0.36, 0.74],
  bow: [0.2, 0.12],
  darkRoof: true,
  cladding: true,
  grille: [
    { rows: [0, 0], from: 0 },
    { rows: [1, 1], from: 4 },
  ],
  diffuser: 2,
  lamp: 0.045,
  headlight: 6,
  spokes: 7,
};

/** A low two-door with wide shoulders, for petrol and electric sports cars. */
export const SPORT: CarSpec = {
  name: 'sport',
  half: 0.985,
  front: 2.3,
  rear: -2.24,
  axles: [1.36, -1.3],
  tyre: [0.35, 0.29],
  sill: 0.165,
  top: [
    [-2.24, 0.945],
    [-2.05, 0.955],
    [-1.8, 0.975],
    [-1.3, 1.07],
    [-0.8, 1.185],
    [-0.35, 1.25],
    [0.0, 1.245],
    [0.3, 1.17],
    [0.6, 1.045],
    [0.95, 0.885],
    [1.4, 0.82],
    [1.9, 0.72],
    [2.3, 0.57],
  ],
  plan: [
    [-2.28, 0.82],
    [-2.05, 0.92],
    [-1.7, 0.985],
    [-1.3, 1],
    [-0.3, 0.93],
    [0.3, 0.925],
    [1.35, 0.975],
    [1.8, 0.93],
    [2.1, 0.82],
    [2.3, 0.68],
  ],
  shoulder: [
    [-2.24, 0.805],
    [-1.7, 0.85],
    [-1.25, 0.855],
    [-0.4, 0.765],
    [0.4, 0.72],
    [1.3, 0.715],
    [1.9, 0.625],
    [2.3, 0.525],
  ],
  belt: [
    [-2.24, 0.91],
    [-1.75, 0.935],
    [-1.2, 0.925],
    [-0.5, 0.865],
    [0.3, 0.83],
    [0.95, 0.81],
    [1.4, 0.785],
    [1.9, 0.68],
    [2.3, 0.56],
  ],
  rail: [
    [-2.24, 0.72],
    [-1.8, 0.7],
    [-1.3, 0.6],
    [-0.8, 0.54],
    [-0.2, 0.535],
    [0.1, 0.545],
    [0.5, 0.64],
    [0.95, 0.76],
    [1.5, 0.74],
    [2.3, 0.5],
  ],
  drop: [
    [-2.24, 0.02],
    [-1.8, 0.03],
    [-0.8, 0.055],
    [0.1, 0.065],
    [0.5, 0.07],
    [0.95, 0.05],
    [1.5, 0.035],
    [2.3, 0.008],
  ],
  glass: [-1.72, -0.72, 0.08, 0.95],
  doors: [-0.62, 0.78],
  bow: [0.32, 0.2],
  darkRoof: true,
  grille: [
    { rows: [0, 0], from: 0 },
    { rows: [1, 1], from: 1 },
  ],
  diffuser: 1,
  lamp: 0.034,
  headlight: 5,
  spokes: 10,
};

/** A short five-door, also as one of many in traffic. */
export const COMPACT: CarSpec = {
  name: 'compact',
  half: 0.9,
  front: 1.98,
  rear: -1.98,
  axles: [1.22, -1.24],
  tyre: [0.325, 0.215],
  sill: 0.2,
  top: [
    [-1.98, 0.98],
    [-1.9, 1.06],
    [-1.8, 1.16],
    [-1.6, 1.36],
    [-1.4, 1.45],
    [-0.8, 1.5],
    [-0.2, 1.5],
    [0.2, 1.44],
    [0.55, 1.28],
    [0.98, 1.035],
    [1.3, 0.975],
    [1.7, 0.885],
    [1.98, 0.76],
  ],
  plan: [
    [-2.0, 0.82],
    [-1.8, 0.92],
    [-1.55, 0.975],
    [-1.2, 1],
    [0, 0.985],
    [1.2, 0.985],
    [1.6, 0.93],
    [1.82, 0.85],
    [1.98, 0.74],
  ],
  shoulder: [
    [-1.98, 0.865],
    [-1.2, 0.89],
    [0, 0.85],
    [1.2, 0.815],
    [1.7, 0.755],
    [1.98, 0.69],
  ],
  belt: [
    [-1.98, 0.965],
    [-1.6, 0.985],
    [-1.0, 0.975],
    [0, 0.94],
    [0.98, 0.92],
    [1.4, 0.885],
    [1.75, 0.815],
    [1.98, 0.735],
  ],
  rail: [
    [-1.98, 0.66],
    [-1.8, 0.665],
    [-1.4, 0.61],
    [-0.6, 0.6],
    [0.2, 0.6],
    [0.55, 0.66],
    [0.98, 0.755],
    [1.4, 0.75],
    [1.98, 0.55],
  ],
  drop: [
    [-1.98, 0.012],
    [-1.8, 0.035],
    [-1.4, 0.06],
    [0, 0.068],
    [0.55, 0.07],
    [0.98, 0.055],
    [1.4, 0.04],
    [1.98, 0.01],
  ],
  glass: [-1.82, -1.45, 0.16, 0.98],
  doors: [-0.3, 0.78],
  bow: [0.2, 0.1],
  grille: [
    { rows: [0, 0], from: 1 },
    { rows: [1, 1], from: 4 },
  ],
  diffuser: 4,
  lamp: 0.045,
  headlight: 5,
  spokes: 8,
};

/** A delivery van. */
export const VAN: CarSpec = {
  name: 'van',
  half: 1.0,
  front: 2.62,
  rear: -2.7,
  axles: [1.72, -1.66],
  tyre: [0.36, 0.235],
  sill: 0.24,
  top: [
    [-2.7, 1.92],
    [-2.64, 2.1],
    [-2.5, 2.2],
    [-2.0, 2.24],
    [-0.5, 2.25],
    [0.6, 2.22],
    [1.0, 2.08],
    [1.4, 1.72],
    [1.85, 1.34],
    [2.1, 1.22],
    [2.4, 1.1],
    [2.62, 0.96],
  ],
  plan: [
    [-2.72, 0.93],
    [-2.5, 0.985],
    [-2.0, 1],
    [1.0, 1],
    [1.8, 0.985],
    [2.2, 0.94],
    [2.45, 0.87],
    [2.62, 0.79],
  ],
  shoulder: [
    [-2.7, 1.02],
    [0, 1.02],
    [1.6, 0.99],
    [2.2, 0.95],
    [2.62, 0.88],
  ],
  belt: [
    [-2.7, 1.16],
    [0, 1.16],
    [1.5, 1.14],
    [2.1, 1.06],
    [2.62, 0.935],
  ],
  rail: [
    [-2.7, 0.86],
    [-2.0, 0.86],
    [0.6, 0.84],
    [1.0, 0.84],
    [1.4, 0.87],
    [1.85, 0.89],
    [2.2, 0.82],
    [2.62, 0.66],
  ],
  drop: [
    [-2.7, 0.03],
    [-2.5, 0.06],
    [0.6, 0.06],
    [1.0, 0.07],
    [1.85, 0.06],
    [2.62, 0.01],
  ],
  glass: [-2.66, -2.6, 0.95, 1.85],
  doors: [0.25, 1.3],
  bow: [0.18, 0.05],
  cladding: true,
  closed: true,
  grille: [
    { rows: [0, 0], from: 0 },
    { rows: [2, 2], from: 4 },
  ],
  diffuser: 0,
  lamp: 0.06,
  headlight: 4,
  spokes: 6,
};

export const CARS: readonly CarSpec[] = [SEDAN, SUV, SPORT, COMPACT, VAN];
