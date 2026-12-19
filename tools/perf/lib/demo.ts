/**
 * Facts about the golden demo (`samples/drive-demo`) the Play measurements need, read from its
 * files (the demo is generated and changes): the device size, the start screen and every screen
 * with its name (Play measures each page with "Play from here").
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export interface DemoScreen {
  id: string;
  name: string;
  /** Short name used in result ids (`play.vehicle`). */
  key: string;
}

export interface DemoInfo {
  dir: string;
  width: number;
  height: number;
  startScreen: string | null;
  screens: DemoScreen[];
  /** Documents and nodes, for the report. */
  documents: number;
  nodes: number;
}

type Json = Record<string, unknown>;

function files(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...files(full));
    else out.push(full);
  }
  return out;
}

function countNodes(n: unknown): number {
  if (typeof n !== 'object' || n === null) return 0;
  const children = (n as Json)['children'];
  return (
    1 + (Array.isArray(children) ? children.reduce((a: number, c) => a + countNodes(c), 0) : 0)
  );
}

export function demoInfo(dir: string): DemoInfo {
  if (!existsSync(join(dir, 'project.hmc.json')))
    throw new Error(`No golden demo at ${dir} (project.hmc.json missing)`);
  const project = JSON.parse(readFileSync(join(dir, 'project.hmc.json'), 'utf8')) as Json;
  const profiles = (project['deviceProfiles'] as Json[] | undefined) ?? [];
  const active =
    profiles.find((p) => p['id'] === project['activeDeviceProfile']) ?? profiles[0] ?? {};
  const screens: DemoScreen[] = [];
  let documents = 0;
  let nodes = 0;
  for (const path of files(dir)) {
    if (!path.endsWith('.json')) continue;
    let doc: Json;
    try {
      doc = JSON.parse(readFileSync(path, 'utf8')) as Json;
    } catch {
      continue;
    }
    if (typeof doc['format'] !== 'string') continue;
    documents++;
    nodes += countNodes(doc['root']);
    if (doc['format'] === 'hmicraft.screen' && typeof doc['id'] === 'string') {
      const name = typeof doc['name'] === 'string' ? doc['name'] : doc['id'];
      screens.push({
        id: doc['id'],
        name,
        key:
          name
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '') || doc['id'],
      });
    }
  }
  const startScreen = typeof project['startScreen'] === 'string' ? project['startScreen'] : null;
  // The start screen first, then the rest by file order (stable: sorted paths).
  screens.sort((a, b) =>
    a.id === startScreen ? -1 : b.id === startScreen ? 1 : a.name.localeCompare(b.name),
  );
  return {
    dir,
    width: Number(active['width'] ?? 1920),
    height: Number(active['height'] ?? 1080),
    startScreen,
    screens,
    documents,
    nodes,
  };
}
