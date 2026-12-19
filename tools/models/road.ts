/**
 * The road of the driver assistance scene: one piece, 8 m long, that a scene repeats as a chain, so
 * that the road bends when the links turn. Lanes are 3.6 m wide; the car drives in the middle one,
 * towards +z. And the marks around other cars: distance bars, a bracket, a warning wave.
 */
import { Glb, png, type Material } from './glb.ts';
import { clamp, lerp, smoothstep, type Part } from './mesh.ts';

export const PIECE = 8;
export const LANE = 3.6;
/** Painted part of a broken line; the rest of the piece is the gap. */
const DASH = 3;

/** A flat strip from x0 to x1 and z0 to z1, seen from above. */
function strip(material: string, x0: number, x1: number, z0: number, z1: number, y: number): Part {
  return {
    material,
    positions: [x0, y, z0, x1, y, z0, x1, y, z1, x0, y, z1],
    normals: [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
    uvs: [0, 1, 1, 1, 1, 0, 0, 0],
    indices: [0, 2, 1, 0, 3, 2],
  };
}

const light = (): Material => ({
  color: [0.02, 0.02, 0.02],
  roughness: 1,
  emissive: [1, 1, 1],
  strength: 1,
  blend: true,
});

export function road(): Uint8Array {
  const half = LANE * 1.5;
  const reach = half + 2.6;
  // Asphalt that fades out beside the road, with a slightly lighter own lane.
  const surface = png(256, 4, (u) => {
    const x = Math.abs(u - 0.5) * 2 * reach;
    const own = 1 - smoothstep(LANE * 0.42, LANE * 0.62, x);
    const k = lerp(0.62, 1, own);
    return [k, k, k, 1 - smoothstep(half - 0.4, reach, x)];
  });
  // A carpet of light: bright edges, a calm middle.
  const path = png(128, 4, (u) => {
    const x = Math.abs(u - 0.5) * 2;
    const edge = Math.exp(-(((x - 0.86) / 0.07) ** 2));
    const inside = (1 - smoothstep(0.82, 0.96, x)) * lerp(0.07, 0.24, x ** 2);
    return [1, 1, 1, clamp(edge * 0.8 + inside, 0, 1)];
  });
  const glb = new Glb({
    Road: { color: [1, 1, 1, 1], unlit: true, blend: true, texture: surface },
    Path: { color: [1, 1, 1, 1], unlit: true, blend: true, texture: path },
    LineLeft: light(),
    LineRight: light(),
    LineFarLeft: light(),
    LineFarRight: light(),
  });
  glb.layer('Surface', [strip('Road', -reach, reach, 0, PIECE, 0)], -4);
  glb.layer('Path', [strip('Path', -1.28, 1.28, 0, PIECE, 0.03)], -3);
  const w = 0.07;
  const x = LANE / 2;
  glb.layer('LeftSolid', [strip('LineLeft', x - w, x + w, 0, PIECE, 0.02)], -2);
  glb.layer('RightSolid', [strip('LineRight', -x - w, -x + w, 0, PIECE, 0.02)], -2);
  glb.layer('LeftDash', [strip('LineLeft', x - w, x + w, 0, DASH, 0.02)], -2);
  glb.layer('RightDash', [strip('LineRight', -x - w, -x + w, 0, DASH, 0.02)], -2);
  glb.layer('FarLeft', [strip('LineFarLeft', half - w, half + w, 0, PIECE, 0.02)], -2);
  glb.layer('FarRight', [strip('LineFarRight', -half - w, -half + w, 0, PIECE, 0.02)], -2);
  return glb.bytes();
}

/** Marks to put on the road at a car; each stands around its own middle. */
export function marks(): Uint8Array {
  const bar = png(128, 32, (u, v) => {
    const x = Math.abs(u - 0.5) * 2;
    const y = Math.abs(v - 0.5) * 2;
    return [1, 1, 1, (1 - smoothstep(0.55, 1, x)) * (1 - smoothstep(0.25, 0.95, y))];
  });
  // A bow that opens towards the car behind it.
  const bow = (from: number, to: number, soft: number) =>
    png(192, 96, (u, v) => {
      const x = (u - 0.5) * 2;
      const r = Math.hypot(x * 1.0, (1.12 - v) * 1.05);
      const band =
        smoothstep(from - soft, from, r) *
        (1 - smoothstep(to, to + soft, r)) *
        smoothstep(1, 0.55, Math.abs(x));
      return [1, 1, 1, band];
    });
  // Corners of a frame around a car, seen from above.
  const bracket = png(128, 224, (u, v) => {
    const x = Math.abs(u - 0.5) * 2;
    const y = Math.abs(v - 0.5) * 2;
    const line = (a: number, at: number, size: number): number =>
      Math.exp(-(((a - at) / size) ** 2));
    const side = line(x, 0.86, 0.05) * smoothstep(0.5, 0.6, y) * (1 - smoothstep(0.9, 0.96, y));
    const end = line(y, 0.92, 0.03) * smoothstep(0.35, 0.5, x) * (1 - smoothstep(0.88, 0.96, x));
    return [1, 1, 1, clamp(Math.max(side, end), 0, 1)];
  });
  const flat = (texture: Uint8Array): Material => ({
    color: [1, 1, 1, 1],
    unlit: true,
    blend: true,
    texture,
  });
  const glb = new Glb({
    Bar: flat(bar),
    Wave: flat(bow(0.74, 0.82, 0.12)),
    Bracket: flat(bracket),
  });
  glb.layer('GapBar', [strip('Bar', -1.35, 1.35, -0.3, 0.3, 0.035)], -1);
  glb.layer('Wave', [strip('Wave', -1.6, 1.6, -0.8, 0.8, 0.04)], -1);
  glb.layer('Bracket', [strip('Bracket', -1.5, 1.5, -3.1, 3.1, 0.035)], -1);
  return glb.bytes();
}
