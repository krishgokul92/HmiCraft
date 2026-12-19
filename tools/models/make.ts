/**
 * Writes the 3D models of the standard library (07 § 7.13):
 * node --experimental-strip-types tools/models/make.ts [folder]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildCar, CARS } from './car.ts';
import { drive } from './drive.ts';
import { cyclist, motorcycle, pedestrian, truck } from './others.ts';
import { marks, road } from './road.ts';
import { stage } from './stage.ts';
import { hdr, STUDIOS } from './studio.ts';

const out =
  process.argv[2] ??
  fileURLToPath(new URL('../../packages/std-library/assets/models/', import.meta.url));
/** Cars to look at closely, and cars that drive in the traffic of others. */
const FINE = ['sedan', 'suv', 'sport'];
const TRAFFIC = ['sedan', 'suv', 'compact', 'van'];
mkdirSync(out, { recursive: true });
for (const spec of CARS)
  for (const fine of [true, false]) {
    if (!(fine ? FINE : TRAFFIC).includes(spec.name)) continue;
    const { bytes, triangles } = buildCar(spec, fine);
    const name = fine ? spec.name : `${spec.name}-traffic`;
    writeFileSync(join(out, `${name}.glb`), bytes);
    console.log(name, Math.round(bytes.length / 1024), 'KB', triangles, 'triangles');
  }
for (const [name, build] of Object.entries({ truck, motorcycle, cyclist, pedestrian })) {
  const { bytes, triangles } = build();
  writeFileSync(join(out, `${name}.glb`), bytes);
  console.log(name, Math.round(bytes.length / 1024), 'KB', triangles, 'triangles');
}
for (const [name, build] of Object.entries({ road, marks, stage })) {
  const bytes = build();
  writeFileSync(join(out, `${name}.glb`), bytes);
  console.log(name, Math.round(bytes.length / 1024), 'KB');
}
for (const studio of STUDIOS) {
  const bytes = hdr(studio);
  writeFileSync(join(out, `${studio.name}.hdr`), bytes);
  console.log(studio.name, Math.round(bytes.length / 1024), 'KB');
}
writeFileSync(join(out, 'drive.csv'), drive());
