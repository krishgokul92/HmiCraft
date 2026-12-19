/** The other road users: truck, motorcycle, cyclist and pedestrian, in the same quiet style. */
import { FAR, flipped, MATERIALS, shadowPart, wheel } from './car.ts';
import { Glb, type Material } from './glb.ts';
import {
  add,
  block,
  box,
  cross,
  joined,
  lathe,
  lerp,
  Mesh,
  moved,
  scale,
  smoothstep,
  sub,
  triangles,
  unit,
  type Part,
  type Vec3,
} from './mesh.ts';

/** Clothes: the color a scene gives to `Paint`, without the shine. */
const CLOTH: Material = { color: [0.3, 0.33, 0.38], metallic: 0, roughness: 0.72 };

const EXTRA: Readonly<Record<string, Material>> = {
  Figure: { color: [0.5, 0.53, 0.58], metallic: 0, roughness: 0.62 },
  Jacket: { color: [0.3, 0.33, 0.38], metallic: 0, roughness: 0.7 },
  Trailer: { color: [0.46, 0.48, 0.52], metallic: 0.1, roughness: 0.5 },
};

interface Model {
  bytes: Uint8Array;
  triangles: number;
}

const shade = (p: Vec3): number => lerp(0.45, 1, smoothstep(0.1, 0.8, p[1]));

/** A round body along a line of [point, radius across, radius front to back]; closed at the ends. */
function limb(
  line: readonly (readonly [Vec3, number, number?])[],
  material: string,
  sides = 8,
): Mesh {
  const m = new Mesh();
  const rings = line.map(([p, rx, rz = rx], i) => {
    const dir = unit(sub(line[Math.min(line.length - 1, i + 1)]![0], line[Math.max(0, i - 1)]![0]));
    const side = unit(Math.abs(dir[0]) > 0.9 ? cross([0, 1, 0], dir) : cross(dir, [0, 0, 1]));
    const across = Math.abs(dir[0]) > 0.9 ? unit(cross(dir, side)) : side;
    const front = unit(cross(across, dir));
    return Array.from({ length: sides }, (_, k) => {
      const a = (k / sides) * 2 * Math.PI;
      return m.point(add(p, add(scale(across, Math.cos(a) * rx), scale(front, Math.sin(a) * rz))));
    });
  });
  for (let i = 0; i + 1 < rings.length; i++)
    for (let k = 0; k < sides; k++)
      m.face(
        material,
        rings[i]![k]!,
        rings[i]![(k + 1) % sides]!,
        rings[i + 1]![(k + 1) % sides]!,
        rings[i + 1]![k]!,
      );
  const cap = (ring: readonly number[], at: Vec3, start: boolean): void => {
    const c = m.point(at);
    for (let k = 0; k < sides; k++) {
      const a = ring[k]!;
      const b = ring[(k + 1) % sides]!;
      if (start) m.face(material, b, a, c);
      else m.face(material, a, b, c);
    }
  };
  cap(rings[0]!, line[0]![0], true);
  cap(rings[rings.length - 1]!, line[line.length - 1]![0], false);
  return m;
}

/** Turns faces outwards: `limb` may wind either way, depending on its direction. */
function outwards(m: Mesh): Mesh {
  let volume = 0;
  for (const f of m.faces)
    for (let k = 2; k < f.v.length; k++) {
      const [a, b, c] = [f.v[0]!, f.v[k - 1]!, f.v[k]!].map((i) => m.points[i]!) as [
        Vec3,
        Vec3,
        Vec3,
      ];
      const n = cross(b, c);
      volume += a[0] * n[0] + a[1] * n[1] + a[2] * n[2];
    }
  if (volume < 0) m.faces = m.faces.map((f) => ({ v: [...f.v].reverse(), material: f.material }));
  return m;
}

const body = (line: Parameters<typeof limb>[0], material: string, levels = 1): Mesh =>
  outwards(limb(line, material)).smooth(levels);

interface Pose {
  hip: Vec3;
  chest: Vec3;
  head: Vec3;
  /** Knee and foot, elbow and hand, left then right. */
  legs: readonly (readonly [Vec3, Vec3])[];
  arms: readonly (readonly [Vec3, Vec3])[];
  helmet?: boolean;
}

function figure({ hip, chest, head, legs, arms, helmet }: Pose): Mesh {
  const m = new Mesh();
  const neck = add(chest, scale(sub(head, chest), 0.42));
  m.append(
    body(
      [
        [add(hip, [0, -0.07, 0]), 0.13, 0.1],
        [hip, 0.17, 0.125],
        [add(scale(hip, 0.5), scale(chest, 0.5)), 0.155, 0.11],
        [chest, 0.205, 0.125],
        [add(chest, scale(sub(neck, chest), 0.55)), 0.15, 0.095],
        [neck, 0.065, 0.065],
      ],
      'Jacket',
      2,
    ),
  );
  m.append(
    body(
      [
        [add(chest, scale(sub(head, chest), 0.3)), 0.062],
        [add(chest, scale(sub(head, chest), 0.55)), 0.055],
        [add(chest, scale(sub(head, chest), 0.8)), 0.055],
      ],
      'Figure',
    ),
  );
  const r = helmet === true ? 0.145 : 0.112;
  m.append(
    body(
      [
        [add(head, [0, -r, 0]), r * 0.5, r * 0.55],
        [add(head, [0, -r * 0.55, 0.01]), r * 0.92, r],
        [add(head, [0, r * 0.25, 0]), r, r * 1.14],
        [add(head, [0, r * 0.95, -0.005]), r * 0.62, r * 0.74],
      ],
      helmet === true ? 'Paint' : 'Figure',
      2,
    ),
  );
  legs.forEach(([knee, foot], i) => {
    const s = i === 0 ? 1 : -1;
    m.append(
      body(
        [
          [add(hip, [s * 0.095, -0.01, 0]), 0.1, 0.105],
          [add(scale(add(hip, [s * 0.095, 0, 0]), 0.5), scale(knee, 0.5)), 0.088],
          [knee, 0.064],
          [add(scale(knee, 0.45), scale(foot, 0.55)), 0.06],
          [foot, 0.045],
        ],
        'Figure',
      ),
    );
    m.append(
      body(
        [
          [add(foot, [0, -0.03, -0.07]), 0.04, 0.035],
          [add(foot, [0, -0.035, 0.05]), 0.048, 0.035],
          [add(foot, [0, -0.045, 0.17]), 0.04, 0.022],
        ],
        'Trim',
      ),
    );
  });
  arms.forEach(([elbow, hand], i) => {
    const s = i === 0 ? 1 : -1;
    const shoulder = add(chest, [s * 0.2, 0.05, 0]);
    m.append(
      body(
        [
          [add(shoulder, [-s * 0.03, 0.01, 0]), 0.062],
          [add(scale(shoulder, 0.6), scale(elbow, 0.4)), 0.055],
          [elbow, 0.043],
          [add(scale(elbow, 0.4), scale(hand, 0.6)), 0.04],
          [hand, 0.033],
        ],
        'Jacket',
      ),
    );
  });
  return m;
}

function finish(
  m: Mesh,
  half: number,
  rear: number,
  front: number,
  build: (g: Glb) => void,
  materials: Readonly<Record<string, Material>> = {},
  more: readonly Part[] = [],
): Model {
  const [shadow, material] = shadowPart(half, rear, front);
  const glb = new Glb({ ...MATERIALS, ...EXTRA, ...materials, Shadow: material });
  glb.node('Body', joined([...triangles(m, 50, shade), ...more], FAR));
  build(glb);
  glb.layer('Shadow', [shadow], -1);
  return { bytes: glb.bytes(), triangles: glb.triangles };
}

export function pedestrian(): Model {
  const m = figure({
    hip: [0, 0.93, 0],
    chest: [0, 1.36, 0.02],
    head: [0, 1.645, 0.045],
    legs: [
      [
        [0.1, 0.52, 0.17],
        [0.1, 0.1, 0.27],
      ],
      [
        [-0.1, 0.5, -0.04],
        [-0.1, 0.17, -0.34],
      ],
    ],
    arms: [
      [
        [0.25, 1.15, -0.14],
        [0.25, 0.92, -0.06],
      ],
      [
        [-0.25, 1.14, 0.12],
        [-0.22, 0.97, 0.3],
      ],
    ],
  });
  for (const f of m.faces)
    if (f.material === 'Jacket') (f as { material: string }).material = 'Paint';
  // Scenes give every road user brake lights; here they sit unseen inside the body.
  m.append(box([0.002, 0.002, 0.002], 'Taillight'), (p) => add(p, [0, 1.2, 0]));
  return finish(m, 0.34, -0.4, 0.42, () => {}, { Paint: CLOTH });
}

/** A two-wheeler's wheel: thin, around the x axis. */
function thinWheel(radius: number, width: number, spokes: number): Mesh {
  const w = width / 2;
  const m = lathe(
    [
      [-w * 0.5, radius - width * 1.1],
      [-w, radius - width * 0.45],
      [-w * 0.6, radius - width * 0.08],
      [0, radius],
      [w * 0.6, radius - width * 0.08],
      [w, radius - width * 0.45],
      [w * 0.5, radius - width * 1.1],
      [-w * 0.5, radius - width * 1.1],
    ],
    36,
    (j) => (j === 6 ? 'Rim' : 'Tyre'),
  );
  for (let i = 0; i < spokes; i++) {
    const a = (i / spokes) * 2 * Math.PI;
    m.append(box([w * 0.5, radius - width, 0.012 + width * 0.1], 'Rim'), ([x, y, z]) => {
      const r = y + (radius - width) / 2;
      return [x, r * Math.cos(a) - z * Math.sin(a), r * Math.sin(a) + z * Math.cos(a)];
    });
  }
  return m.append(
    lathe(
      [
        [-0.05, 0.0001],
        [-0.05, 0.035],
        [0.05, 0.035],
        [0.05, 0.0001],
      ],
      14,
      () => 'Rim',
    ),
  );
}

export function cyclist(): Model {
  const m = figure({
    hip: [0, 1.0, -0.2],
    chest: [0, 1.36, 0.1],
    head: [0, 1.62, 0.27],
    helmet: true,
    legs: [
      [
        [0.11, 0.78, 0.2],
        [0.11, 0.42, 0.06],
      ],
      [
        [-0.11, 0.62, 0.13],
        [-0.11, 0.2, -0.02],
      ],
    ],
    arms: [
      [
        [0.25, 1.14, 0.28],
        [0.22, 1.05, 0.52],
      ],
      [
        [-0.25, 1.14, 0.28],
        [-0.22, 1.05, 0.52],
      ],
    ],
  });
  const tube = (a: Vec3, b: Vec3, r: number): void => {
    m.append(
      body(
        [
          [a, r],
          [add(scale(a, 0.5), scale(b, 0.5)), r],
          [b, r],
        ],
        'Paint',
        0,
      ),
    );
  };
  const crank: Vec3 = [0, 0.3, 0.02];
  const seat: Vec3 = [0, 0.86, -0.18];
  const bar: Vec3 = [0, 0.88, 0.42];
  tube(crank, seat, 0.018);
  tube(crank, bar, 0.022);
  tube(add(seat, [0, -0.06, 0]), bar, 0.018);
  tube(crank, [0, 0.34, -0.52], 0.014);
  tube(seat, [0, 0.34, -0.52], 0.012);
  tube(add(bar, [0, 0.12, -0.02]), [0, 0.34, 0.56], 0.018);
  tube([0.26, 1.02, 0.46], [-0.26, 1.02, 0.46], 0.014);
  m.append(
    body(
      [
        [[0, 0.9, -0.32], 0.07, 0.03],
        [[0, 0.91, -0.2], 0.06, 0.03],
        [[0, 0.91, -0.04], 0.025, 0.02],
      ],
      'Trim',
    ),
  );
  m.append(box([0.05, 0.03, 0.03], 'Taillight').smooth(1), (p) => add(p, [0, 0.78, -0.25]));
  return finish(m, 0.36, -0.86, 0.92, (g) => {
    const w = g.mesh('Wheel', triangles(thinWheel(0.34, 0.035, 14), 40));
    g.place('WheelFront', w, [0, 0.34, 0.56]);
    g.place('WheelRear', w, [0, 0.34, -0.52]);
  });
}

export function motorcycle(): Model {
  const m = figure({
    hip: [0, 0.92, -0.34],
    chest: [0, 1.27, 0.0],
    head: [0, 1.53, 0.17],
    helmet: true,
    legs: [
      [
        [0.2, 0.68, 0.06],
        [0.18, 0.36, -0.2],
      ],
      [
        [-0.2, 0.68, 0.06],
        [-0.18, 0.36, -0.2],
      ],
    ],
    arms: [
      [
        [0.3, 1.06, 0.2],
        [0.32, 0.99, 0.46],
      ],
      [
        [-0.3, 1.06, 0.2],
        [-0.32, 0.99, 0.46],
      ],
    ],
  });
  // Tank and fairing, seat with tail, engine, fork.
  m.append(
    body(
      [
        [[0, 0.78, -0.2], 0.1, 0.09],
        [[0, 0.86, 0.05], 0.15, 0.14],
        [[0, 0.9, 0.28], 0.15, 0.16],
        [[0, 0.9, 0.52], 0.17, 0.2],
        [[0, 0.82, 0.74], 0.1, 0.13],
      ],
      'Paint',
      2,
    ),
  );
  m.append(
    body(
      [
        [[0, 0.79, -0.1], 0.12, 0.06],
        [[0, 0.8, -0.4], 0.14, 0.07],
        [[0, 0.88, -0.72], 0.09, 0.05],
        [[0, 0.93, -0.92], 0.05, 0.025],
      ],
      'Trim',
      2,
    ),
  );
  m.append(box([0.34, 0.42, 0.6], 'Cladding', [0.75, 0.8]).smooth(1), (p) =>
    add(p, [0, 0.47, 0.02]),
  );
  for (const s of [1, -1])
    m.append(
      body(
        [
          [[s * 0.075, 0.34, 0.8], 0.024],
          [[s * 0.075, 0.62, 0.69], 0.026],
          [[s * 0.075, 0.95, 0.56], 0.026],
        ],
        'Rim',
      ),
    );
  m.append(
    body(
      [
        [[0.33, 0.99, 0.46], 0.018],
        [[0, 1.0, 0.54], 0.018],
        [[-0.33, 0.99, 0.46], 0.018],
      ],
      'Trim',
    ),
  );
  m.append(box([0.14, 0.035, 0.03], 'Taillight').smooth(1), (p) => add(p, [0, 0.91, -0.9]));
  m.append(box([0.16, 0.06, 0.04], 'Headlight').smooth(1), (p) => add(p, [0, 0.84, 0.83]));
  return finish(m, 0.42, -1.02, 1.08, (g) => {
    g.place(
      'WheelFront',
      g.mesh('WheelFront', triangles(thinWheel(0.31, 0.11, 5), 40)),
      [0, 0.31, 0.79],
    );
    g.place(
      'WheelRear',
      g.mesh('WheelRear', triangles(thinWheel(0.32, 0.17, 5), 40)),
      [0, 0.32, -0.66],
    );
  });
}

/** Tractor and trailer, 13 m; drawn mostly from behind. */
export function truck(): Model {
  const m = new Mesh();
  const put = (
    size: Vec3,
    at: Vec3,
    material: string,
    taper?: readonly [number, number],
    levels = 1,
  ): void => void m.append(block(size, material, 0.06, taper).smooth(levels), (p) => add(p, at));
  // Trailer with rear frame, doors, lights, bumper bar and side skirts.
  put([2.52, 2.75, 10.6], [0, 2.5, -1.5], 'Trailer', undefined, 1);
  put([2.55, 2.8, 0.1], [0, 2.5, -6.78], 'Rim');
  for (const s of [1, -1]) {
    put([1.13, 2.5, 0.06], [s * 0.585, 2.5, -6.82], 'Trailer');
    for (const x of [0.16, 0.34]) put([0.03, 2.4, 0.03], [s * x, 2.5, -6.87], 'Trim');
    put([0.42, 0.11, 0.05], [s * 1.0, 0.93, -6.84], 'Taillight');
    put([0.16, 0.11, 0.052], [s * 1.17, 0.93, -6.842], s > 0 ? 'TurnLeft' : 'TurnRight');
    put([0.08, 0.5, 5.2], [s * 1.2, 0.78, 0.4], 'Cladding');
  }
  put([2.4, 0.14, 0.1], [0, 0.55, -6.72], 'Trim');
  put([2.5, 0.2, 0.2], [0, 1.06, -6.7], 'Trim');
  // Cab.
  put([2.5, 2.55, 2.1], [0, 2.1, 5.2], 'Paint', [0.95, 0.86]);
  put([2.3, 1.0, 0.1], [0, 2.45, 6.18], 'Glass', [0.95, 1]);
  put([2.52, 0.75, 1.2], [0, 2.4, 5.3], 'Glass', [0.97, 1]);
  put([2.5, 0.55, 2.2], [0, 0.72, 5.25], 'Cladding');
  for (const s of [1, -1]) {
    put([0.55, 0.12, 0.06], [s * 0.9, 1.0, 6.36], 'Headlight');
    put([0.1, 0.62, 0.22], [s * 1.46, 2.5, 5.95], 'Trim');
  }
  const left = wheel(0.5, 0.34, 8, false);
  const right = left.map(flipped);
  const wheels = [5.4, 2.6, -3.4, -4.6, -5.8].flatMap((z) => [
    ...moved(left, [1.05, 0.5, z]),
    ...moved(right, [-1.05, 0.5, z]),
  ]);
  return finish(m, 1.28, -6.9, 6.4, () => {}, {}, wheels);
}
