/**
 * Light for the models: environments as Radiance HDR pictures (equirectangular). What a car shows is
 * mostly what it reflects, so these are built like a photo studio: long soft boxes over a dark room.
 */
import { clamp, smoothstep, type Vec3 } from './mesh.ts';

/** A soft box: light from directions within a rectangle of angles (degrees), with soft edges. */
interface Panel {
  /** Direction of its middle: around (0 = ahead, +z; 90 = left, +x) and up. */
  around: number;
  up: number;
  width: number;
  height: number;
  soft: number;
  color: Vec3;
}

export interface Studio {
  name: string;
  /** Light from straight below, the horizon and straight above. */
  floor: Vec3;
  horizon: Vec3;
  sky: Vec3;
  panels: readonly Panel[];
  /** A long light on the ceiling, along the car: half width and half length as multiples of its
   * height. */
  ceiling: { width: number; length: number; color: Vec3 };
}

const DEG = 180 / Math.PI;

function light(s: Studio, around: number, up: number): Vec3 {
  const t = Math.sin(up / DEG);
  const a = smoothstep(0, 0.9, t);
  const b = smoothstep(0, 0.35, -t);
  const out = [0, 1, 2].map(
    (k) => s.horizon[k]! * (1 - a) * (1 - b) + s.sky[k]! * a + s.floor[k]! * b,
  ) as [number, number, number];
  for (const p of s.panels) {
    // Angles on the sphere, measured from the middle of the panel.
    let d = around - p.around;
    d = ((d + 540) % 360) - 180;
    const dx = Math.abs(d) * Math.cos((clamp(up, -80, 80) * 0.6) / DEG);
    const dy = Math.abs(up - p.up);
    const k =
      (1 - smoothstep(p.width / 2 - p.soft, p.width / 2 + p.soft, dx)) *
      (1 - smoothstep(p.height / 2 - p.soft, p.height / 2 + p.soft, dy));
    for (let c = 0; c < 3; c++) out[c]! += p.color[c]! * k;
  }
  if (t > 0.02) {
    const flat = Math.cos(up / DEG) / t;
    const x = Math.abs(Math.sin(around / DEG) * flat);
    const z = Math.abs(Math.cos(around / DEG) * flat);
    const k =
      (1 - smoothstep(s.ceiling.width * 0.7, s.ceiling.width * 1.3, x)) *
      (1 - smoothstep(s.ceiling.length * 0.6, s.ceiling.length * 1.2, z));
    for (let c = 0; c < 3; c++) out[c]! += s.ceiling.color[c]! * k;
  }
  return out;
}

export const STUDIOS: readonly Studio[] = [
  {
    // Dark room with one long light above and a thin one on each side: calm lines on the body.
    name: 'studio-night',
    floor: [0.012, 0.013, 0.016],
    horizon: [0.05, 0.055, 0.07],
    sky: [0.14, 0.15, 0.18],
    ceiling: { width: 0.34, length: 2.6, color: [2.4, 2.5, 2.75] },
    panels: [
      { around: 90, up: 24, width: 120, height: 8, soft: 6, color: [1.9, 2.0, 2.25] },
      { around: -90, up: 24, width: 120, height: 8, soft: 6, color: [1.9, 2.0, 2.25] },
      { around: 180, up: 14, width: 90, height: 7, soft: 6, color: [1.1, 1.15, 1.3] },
      { around: 0, up: 16, width: 80, height: 8, soft: 7, color: [1.3, 1.4, 1.6] },
    ],
  },
  {
    // Bright room for light screens and product pages.
    name: 'studio-day',
    floor: [0.32, 0.32, 0.33],
    horizon: [0.75, 0.77, 0.8],
    sky: [0.95, 0.97, 1],
    ceiling: { width: 0.5, length: 2.6, color: [2.2, 2.2, 2.25] },
    panels: [
      { around: 90, up: 22, width: 100, height: 16, soft: 10, color: [0.9, 0.9, 0.95] },
      { around: -90, up: 22, width: 100, height: 16, soft: 10, color: [0.9, 0.9, 0.95] },
    ],
  },
];

/** The studio as a `.hdr` file (RGBE, run-length encoded). */
export function hdr(s: Studio, width = 512): Uint8Array {
  const height = width / 2;
  const out: number[] = [
    ...Buffer.from(
      `#?RADIANCE\n# HmiCraft studio light (CC0)\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`,
    ),
  ];
  for (let y = 0; y < height; y++) {
    const up = 90 - ((y + 0.5) / height) * 180;
    const row = new Uint8Array(width * 4);
    for (let x = 0; x < width; x++) {
      // three.js: u = atan2(z, x) / 2π + 0.5; here `around` is 0 at +z and 90 at +x.
      const phi = ((x + 0.5) / width - 0.5) * 2 * Math.PI;
      const around = 90 - phi * DEG;
      const c = light(s, around, up);
      const m = Math.max(...c);
      const e = m > 1e-32 ? Math.ceil(Math.log2(m)) : 0;
      const k = m > 1e-32 ? 256 / 2 ** e : 0;
      for (let i = 0; i < 3; i++) row[i * width + x] = Math.min(255, Math.floor(c[i]! * k));
      row[3 * width + x] = m > 1e-32 ? e + 128 : 0;
    }
    out.push(2, 2, width >> 8, width & 255);
    for (let c = 0; c < 4; c++) {
      const line = row.subarray(c * width, (c + 1) * width);
      let i = 0;
      while (i < width) {
        let run = 1;
        while (i + run < width && run < 127 && line[i + run] === line[i]) run++;
        if (run > 3) {
          out.push(128 + run, line[i]!);
          i += run;
          continue;
        }
        let n = run;
        while (i + n < width && n < 128) {
          let next = 1;
          while (i + n + next < width && next < 4 && line[i + n + next] === line[i + n]) next++;
          if (next > 3) break;
          n += next;
        }
        n = Math.min(n, 128, width - i);
        out.push(n, ...line.subarray(i, i + n));
        i += n;
      }
    }
  }
  return Uint8Array.from(out);
}
