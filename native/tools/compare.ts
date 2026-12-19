/**
 * Compares two pictures of each scene and puts them side by side.
 *
 *   node native/tools/compare.ts <left> <right> <scene>...
 *
 * <left> and <right>: `today`, `today.gpu`, `windows`, `web` or `web.gpu` (native/out/record and
 * native/out/pictures). Writes native/out/compare/<scene>.<left>-<right>.png: left, right, and the
 * difference 8 times as strong.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { compareImages, decodePng, encodePng, type Rgba } from '../../tools/golden/lib/images.ts';

const OUT = resolve(import.meta.dirname, '../out');

function load(scene: string, kind: string): Rgba {
  const png = join(OUT, 'record', `${scene}.${kind}.png`);
  if (existsSync(png)) return decodePng(readFileSync(png));
  const raw = readFileSync(join(OUT, 'pictures', `${scene}.${kind}.rgba`));
  return { width: raw.readInt32LE(0), height: raw.readInt32LE(4), data: raw.subarray(8) };
}

const [left = '', right = '', ...scenes] = process.argv.slice(2);
mkdirSync(join(OUT, 'compare'), { recursive: true });
for (const scene of scenes) {
  const a = load(scene, left);
  const b = load(scene, right);
  if (a.width !== b.width || a.height !== b.height) {
    console.log(`${scene}: ${a.width} × ${a.height} and ${b.width} × ${b.height}`);
    continue;
  }
  const n = a.width * a.height;
  const steps = [0, 0, 0, 0]; // pixels that differ by more than 0, 1, 4 and 16 of 255
  let worst = 0;
  let sum = 0;
  const sheet = Buffer.alloc((a.width * 3 + 20) * a.height * 4, 0x80);
  for (let y = 0; y < a.height; y++) {
    for (let x = 0; x < a.width; x++) {
      const i = (y * a.width + x) * 4;
      let most = 0;
      for (let c = 0; c < 3; c++) {
        const d = Math.abs(a.data[i + c]! - b.data[i + c]!);
        most = Math.max(most, d);
        sum += d;
        const row = y * (a.width * 3 + 20);
        sheet[(row + x) * 4 + c] = a.data[i + c]!;
        sheet[(row + a.width + 10 + x) * 4 + c] = b.data[i + c]!;
        sheet[(row + 2 * a.width + 20 + x) * 4 + c] = Math.min(255, d * 8);
      }
      for (const at of [0, a.width + 10, 2 * a.width + 20]) {
        sheet[(y * (a.width * 3 + 20) + at + x) * 4 + 3] = 255;
      }
      [0, 1, 4, 16].forEach((limit, k) => most > limit && steps[k]!++);
      worst = Math.max(worst, most);
    }
  }
  const match = compareImages(a, b, 0.1);
  const share = (k: number): string => `${((100 * k) / n).toFixed(3)} %`;
  console.log(
    `${scene.padEnd(22)} visibly different ${share(match.diffPixels)}; differ at all ${share(steps[0]!)}, ` +
      `by > 1 ${share(steps[1]!)}, > 4 ${share(steps[2]!)}, > 16 ${share(steps[3]!)}; ` +
      `largest ${worst}, mean ${(sum / n / 3).toFixed(4)}`,
  );
  const width = a.width * 3 + 20;
  for (let i = 3; i < sheet.length; i += 4) sheet[i] = 255;
  writeFileSync(
    join(OUT, 'compare', `${scene}.${left}-${right}.png`),
    encodePng({ width, height: a.height, data: sheet }),
  );
}
