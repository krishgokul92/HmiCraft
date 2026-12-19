/**
 * Play Inspect in 3D (07 § 7.15, 08 § 8.3 `picked`) on runtime-core's NullRenderBackend, with the
 * scene of the `3d-pick-events` conformance fixture: a car of three part boxes in a 400 × 200
 * viewport, seen from 10 m on +Z.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildBundle, loadProject } from '@hmicraft/model';
import { NullRenderBackend, type Player } from '@hmicraft/runtime-core';
import { createPlayer } from '@hmicraft/logic-native/node';
import type { DeviceProfile } from '@hmicraft/schema';
import { describe, expect, it } from 'vitest';

import { inspect3d, inspectQuad } from './inspect3d';

const FIXTURE = fileURLToPath(new URL('../../../conformance/3d-pick-events/', import.meta.url));
const VP = 'root/scr_main@0/n_vp';
const CAR = `${VP}/n_car`;

function listFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? listFiles(join(dir, e.name)) : [join(dir, e.name)],
  );
}

function start(): Player {
  const files = listFiles(FIXTURE)
    .map((f) => relative(FIXTURE, f).replace(/\\/g, '/'))
    .filter((f) => !['fixture.json', 'script.json', 'expected.json'].includes(f))
    .map((path) => ({ path, text: readFileSync(join(FIXTURE, path), 'utf8') }));
  const store = loadProject(files).store;
  const meta = JSON.parse(readFileSync(join(FIXTURE, 'fixture.json'), 'utf8')) as {
    backend: ConstructorParameters<typeof NullRenderBackend>[0];
  };
  const project = store.listDocs('project')[0]?.data ?? {};
  const device = (project['deviceProfiles'] as unknown as DeviceProfile[])[0] as DeviceProfile;
  const player = createPlayer();
  player.load(buildBundle(store, { assetUrl: (d) => `asset://localhost/${d.path}` }), {
    mode: 'play',
    deviceProfile: device,
    locale: 'en-US',
    theme: 'day',
    seed: 0,
    backend: new NullRenderBackend(meta.backend),
  });
  return player;
}

describe('07.15 Play Inspect in 3D', () => {
  it('a tap on a viewport picks the glTF part, then its model; elsewhere nothing 3D', async () => {
    const player = start();
    await new Promise((r) => setTimeout(r, 0));
    player.step(16);
    expect(inspect3d(player, VP, 210, 100)).toEqual([`${CAR}#DoorL`, CAR]);
    expect(inspect3d(player, VP, 200, 100)).toEqual([`${CAR}#Body`, CAR]);
    // Outside the car, and taps whose inspected node is not a viewport.
    expect(inspect3d(player, VP, 20, 20)).toEqual([]);
    expect(inspect3d(player, 'root/scr_main@0/n_root', 210, 100)).toEqual([]);
    expect(inspect3d(player, null, 210, 100)).toEqual([]);
  });

  it('outlines 3D nodes by their projected bounds, 2D nodes by their world box', async () => {
    const player = start();
    await new Promise((r) => setTimeout(r, 0));
    player.step(16);
    expect(inspectQuad(player, VP)).toEqual([
      [0, 0],
      [400, 0],
      [400, 200],
      [0, 200],
    ]);
    const car = inspectQuad(player, CAR);
    const door = inspectQuad(player, `${CAR}#DoorL`);
    expect(car).not.toBeNull();
    expect(door).not.toBeNull();
    if (car === null || door === null) return;
    // The car is centered; its 1 m box seen from 9.5–10.5 m with a 45° field of view.
    const [[cx0, cy0], , [cx1, cy1]] = car;
    expect((cx0 + cx1) / 2).toBeCloseTo(200, 6);
    expect((cy0 + cy1) / 2).toBeCloseTo(100, 6);
    const near = 200 / (2 * 9.5 * Math.tan(Math.PI / 8));
    expect(cx1 - cx0).toBeCloseTo(near, 6);
    // DoorL (x 0.25…0.5) lies right of the center, inside the car's outline.
    expect(door[0][0]).toBeGreaterThan(200);
    expect(door[1][0]).toBeCloseTo(cx1, 6);
    expect(inspectQuad(player, `${VP}/n_nope`)).toBeNull();
  });
});
