/**
 * Synthetic projects for large-project scaling: a copy of the golden demo plus generated screens
 * of mixed 2D nodes (rects, ellipses, arcs, texts in nested groups, some bindings), written to a
 * scratch folder. Deterministic (seeded).
 */
import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface SyntheticSpec {
  /** Short name, e.g. `S`. */
  name: string;
  screens: number;
  nodesPerScreen: number;
}

export const SCALING_SPECS: readonly SyntheticSpec[] = [
  { name: 'S', screens: 10, nodesPerScreen: 500 },
  { name: 'M', screens: 40, nodesPerScreen: 500 },
  { name: 'L', screens: 100, nodesPerScreen: 1000 },
];

type Json = Record<string, unknown>;

function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    // xorshift32
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 0x1_0000_0000;
  };
}

const ID_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

function makeId(prefix: string, r: () => number, taken: Set<string>): string {
  for (;;) {
    let s = '';
    for (let i = 0; i < 10; i++) s += ID_CHARS[Math.floor(r() * ID_CHARS.length)];
    const id = `${prefix}_${s}`;
    if (!taken.has(id)) {
      taken.add(id);
      return id;
    }
  }
}

/** A screen of `count` nodes (root included): groups of 4–8 shapes laid out in a grid. */
export function generateScreen(id: string, name: string, count: number, seed: number): Json {
  const r = rng(seed);
  const ids = new Set<string>();
  let made = 1;
  const children: Json[] = [];
  const cols = 12;
  let g = 0;
  while (made < count) {
    const gx = (g % cols) * 160;
    const gy = Math.floor(g / cols) * 90;
    g++;
    const group: Json = {
      id: makeId('n', r, ids),
      type: 'group',
      name: `group_${g}`,
      props: { x: gx % 1920, y: gy % 1080, width: 150, height: 80 },
      children: [] as Json[],
    };
    made++;
    const n = 4 + Math.floor(r() * 5);
    for (let i = 0; i < n && made < count; i++) {
      const kind = ['rect', 'rect', 'ellipse', 'text', 'text', 'arc'][Math.floor(r() * 6)]!;
      const props: Json = {
        x: Math.round(r() * 120),
        y: Math.round(r() * 60),
        width: 10 + Math.round(r() * 40),
        height: 10 + Math.round(r() * 20),
      };
      if (kind === 'rect' || kind === 'ellipse')
        props['fill'] = r() < 0.5 ? '#3A86FFFF' : { $token: 'color.accent' };
      if (kind === 'text') {
        props['text'] =
          r() < 0.7 ? `Label ${made}` : { $bind: 'fixed(data.vehicle.speed, 0)', fallback: '0' };
        props['fontSize'] = 12 + Math.round(r() * 12);
        delete props['height'];
      }
      if (kind === 'arc') props['endAngle'] = { $bind: 'data.vehicle.speed', fallback: 90 };
      if (r() < 0.2) props['opacity'] = Math.round(r() * 100) / 100;
      (group['children'] as Json[]).push({
        id: makeId('n', r, ids),
        type: kind,
        name: `${kind}_${made}`,
        props,
      });
      made++;
    }
    children.push(group);
  }
  return {
    format: 'hmicraft.screen',
    formatVersion: 1,
    id,
    name,
    designSize: [1920, 1080],
    root: { id: 'n_root', type: 'group', name: 'root', children },
  };
}

/** Writes `<dir>` = the golden demo + `spec.screens` generated screens. Returns the folder. */
export function writeSyntheticProject(demoDir: string, dir: string, spec: SyntheticSpec): string {
  cpSync(demoDir, dir, { recursive: true });
  mkdirSync(join(dir, 'screens', 'generated'), { recursive: true });
  for (let i = 0; i < spec.screens; i++) {
    const n = String(i + 1).padStart(3, '0');
    const doc = generateScreen(
      `scr_gen${spec.name}${n}`,
      `Gen ${n}`,
      spec.nodesPerScreen,
      1000 + i,
    );
    writeFileSync(
      join(dir, 'screens', 'generated', `gen-${n}.screen.json`),
      `${JSON.stringify(doc, null, 2)}\n`,
    );
  }
  return dir;
}
