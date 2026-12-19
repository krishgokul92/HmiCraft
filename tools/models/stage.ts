/**
 * The stage of the car scene: a dark floor that a mirrored car shows through, a glow under the car
 * and a ring of light around it. All lie on y = 0 around the origin.
 */
import { Glb, png, type Material } from './glb.ts';
import { smoothstep, type Part } from './mesh.ts';

/** Half side of the floor, radius of the ring, in metres. The floor ends before a view of it does. */
const FLOOR = 4.6;
const RING = 3.4;

function sheet(material: string, half: number, y: number): Part {
  return {
    material,
    positions: [-half, y, -half, half, y, -half, half, y, half, -half, y, half],
    normals: [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
    uvs: [0, 0, 1, 0, 1, 1, 0, 1],
    indices: [0, 2, 1, 0, 3, 2],
  };
}

const round = (size: number, alpha: (r: number) => number): Material => ({
  color: [1, 1, 1, 1],
  unlit: true,
  blend: true,
  texture: png(size, size, (u, v) => [1, 1, 1, alpha(Math.hypot(u - 0.5, v - 0.5) * 2)]),
});

export function stage(): Uint8Array {
  const glb = new Glb({
    // Clearest where the car stands, so that its mirror image shows best there.
    Floor: round(
      256,
      (r) => (0.8 + 0.14 * smoothstep(0.3, 0.7, r)) * (1 - smoothstep(0.6, 0.95, r)),
    ),
    Glow: round(128, (r) => (1 - smoothstep(0, 1, r)) ** 1.6),
    Ring: round(512, (r) => {
      const d = r * 1.06 - 1;
      const line = 1 - smoothstep(0.003, 0.009, Math.abs(d));
      const shine = Math.exp(-((d / 0.035) ** 2)) * 0.28;
      return Math.max(line, shine) * (1 - smoothstep(0.97, 1, r));
    }),
  });
  glb.layer('Floor', [sheet('Floor', FLOOR, 0)], -4);
  glb.layer('Glow', [sheet('Glow', FLOOR, 0.004)], -3);
  glb.layer('Ring', [sheet('Ring', RING * 1.06, 0.008)], -2);
  return glb.bytes();
}
