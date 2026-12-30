/**
 * Where things are seen in the in-vehicle view (07 § 7.15). Meters, as in the cabin's model: x to
 * the right, y up, z to the back. Angles in degrees.
 */
export type Vec3 = readonly [number, number, number];

/** The eyes and where they look. */
export interface Look {
  eye: Vec3;
  target: Vec3;
  /** From top to bottom. */
  fov: number;
}

/** A display in the cabin: its middle, and the directions to its right and up. */
export interface Plane {
  center: Vec3;
  right: Vec3;
  up: Vec3;
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const length = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Vec3): Vec3 => {
  const l = length(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const RAD = Math.PI / 180;

/** The eyes' own directions: to the right, up, and ahead. */
function axes(look: Look): { right: Vec3; up: Vec3; ahead: Vec3 } {
  const ahead = unit(sub(look.target, look.eye));
  const right = unit(cross(ahead, [0, 1, 0]));
  return { right, up: cross(right, ahead), ahead };
}

/**
 * The view for a stage of another shape than 16:9: never less to the left and right than there. In a
 * wide stage there is more to see at the sides, in a narrow one more above and below.
 */
export function fovFor(fov: number, width: number, height: number): number {
  const aspect = width / Math.max(1, height);
  if (!(aspect > 0) || aspect >= 16 / 9) return fov;
  return (2 * Math.atan((Math.tan((fov * RAD) / 2) * (16 / 9)) / aspect)) / RAD;
}

/** How far up a look goes, degrees; below the horizon it is negative. */
export function pitchOf(look: Look): number {
  const d = sub(look.target, look.eye);
  return Math.atan2(d[1], Math.hypot(d[0], d[2])) / RAD;
}

/** Turns the head: `yaw` to the right, `pitch` up. The eyes stay where they are. */
export function turned(look: Look, yaw: number, pitch: number): Look {
  const d = sub(look.target, look.eye);
  const flat = Math.hypot(d[0], d[2]);
  const around = Math.atan2(d[0], -d[2]) + yaw * RAD;
  const rise = Math.min(80, Math.max(-80, Math.atan2(d[1], flat) / RAD + pitch)) * RAD;
  const l = length(d);
  return {
    ...look,
    target: add(look.eye, [
      Math.sin(around) * Math.cos(rise) * l,
      Math.sin(rise) * l,
      -Math.cos(around) * Math.cos(rise) * l,
    ]),
  };
}

/** Looks straight at a display, so that it fills most of the stage. */
export function closeLook(
  eye: Vec3,
  plane: Plane,
  size: readonly [number, number],
  aspect: number,
): Look {
  const far = length(sub(plane.center, eye));
  const half = Math.max(size[1] / 2, size[0] / 2 / Math.max(0.2, aspect));
  return { eye, target: plane.center, fov: (2 * Math.atan((half * 1.12) / far)) / RAD };
}

/**
 * From a display's picture (0 to 1 across and down) to px of a stage, three rows of three numbers.
 * Null where it cannot be seen: behind the eyes, or from its back.
 */
export function displayMatrix(
  look: Look,
  width: number,
  height: number,
  plane: Plane,
  size: readonly [number, number],
): number[] | null {
  const { right, up, ahead } = axes(look);
  const half = Math.tan((look.fov * RAD) / 2);
  const across = [plane.right[0] * size[0], plane.right[1] * size[0], plane.right[2] * size[0]];
  const down = [-plane.up[0] * size[1], -plane.up[1] * size[1], -plane.up[2] * size[1]];
  const a = across as unknown as Vec3;
  const b = down as unknown as Vec3;
  const corner = sub(add(add(plane.center, a, -0.5), b, -0.5), look.eye);
  if (dot(cross(a, b), corner) <= 0) return null;
  const rows = [a, b, corner].map((v) => [dot(v, right), dot(v, up), dot(v, ahead)] as const);
  const scale = height / 2 / half;
  const x = rows.map((r) => r[0] * scale + r[2] * (width / 2));
  const y = rows.map((r) => -r[1] * scale + r[2] * (height / 2));
  const w = rows.map((r) => r[2]);
  const [wa = 0, wb = 0, wc = 0] = w;
  // Every corner has to be in front of the eyes.
  if (Math.min(wc, wc + wa, wc + wb, wc + wa + wb) < 0.02) return null;
  return [...x, ...y, ...w];
}

/** The corners of a display on the stage, px: top left, top right, bottom right, bottom left. */
export function corners(m: readonly number[]): [number, number][] {
  return [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ].map(([u = 0, v = 0]) => {
    const w = (m[6] ?? 0) * u + (m[7] ?? 0) * v + (m[8] ?? 0);
    return [
      ((m[0] ?? 0) * u + (m[1] ?? 0) * v + (m[2] ?? 0)) / w,
      ((m[3] ?? 0) * u + (m[4] ?? 0) * v + (m[5] ?? 0)) / w,
    ];
  });
}

/** As `closeLook`, but wide enough for every corner of a display that is seen at a slant. */
export function wholeLook(
  eye: Vec3,
  plane: Plane,
  size: readonly [number, number],
  width: number,
  height: number,
): Look {
  let look = closeLook(eye, plane, size, width / Math.max(1, height));
  for (let i = 0; i < 40 && look.fov < 120; i++) {
    const m = displayMatrix(look, width, height, plane, size);
    if (
      m === null ||
      corners(m).every(([x, y]) => x > 1 && y > 1 && x < width - 1 && y < height - 1)
    )
      break;
    look = { ...look, fov: look.fov * 1.06 };
  }
  return look;
}

/**
 * The size a display's picture is drawn at, CSS px: a little larger than it is seen, so that it
 * stays sharp when it is bent into place. In steps, so that looking around does not resize it.
 */
export function drawnSize(
  m: readonly number[],
  design: { width: number; height: number },
): { width: number; height: number } {
  const [a, b, c, d] = corners(m) as [
    [number, number],
    [number, number],
    [number, number],
    [number, number],
  ];
  const side = (p: [number, number], q: [number, number]): number =>
    Math.hypot(p[0] - q[0], p[1] - q[1]);
  const wide = Math.max(side(a, b), side(d, c));
  const high = Math.max(side(a, d), side(b, c));
  const wanted = Math.max(wide / design.width, high / design.height) * 1.2;
  const step = 2 ** (Math.ceil(Math.log2(Math.max(0.05, wanted)) * 4) / 4);
  const scale = Math.min(step, 2400 / design.width, 2400 / design.height);
  return {
    width: Math.max(16, Math.round(design.width * scale)),
    height: Math.max(16, Math.round(design.height * scale)),
  };
}

/** The same seen in a mirror between left and right: a car with the driver on the other side. */
export const mirroredLook = (look: Look): Look => ({
  ...look,
  eye: [-look.eye[0], look.eye[1], look.eye[2]],
  target: [-look.target[0], look.target[1], look.target[2]],
});

/** The mirrored place of a display. What it shows is not mirrored: its right stays to the right. */
export const mirroredPlane = ({ center, right, up }: Plane): Plane => ({
  center: [-center[0], center[1], center[2]],
  right: [right[0], -right[1], -right[2]],
  up: [-up[0], up[1], up[2]],
});

/** How far a display is from the eyes, and how far below the horizon its middle lies. */
export function placeSeen(eye: Vec3, plane: Plane): { distance: number; down: number } {
  const d = sub(plane.center, eye);
  return { distance: length(d), down: Math.atan2(-d[1], Math.hypot(d[0], d[2])) / RAD };
}
