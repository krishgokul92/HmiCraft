/**
 * Scenes 1 → 2 (04 § 4.5): directional lights and spotlights shine from their node along its −Z
 * axis; the step turns and moves them so that they light the scene as before, when the lamp sat
 * 1 m above the node (+Y) and aimed at the point 1 m in front of it (−Z).
 */
import { describe, expect, it } from 'vitest';

import { defaultMigrations, migrateDocument } from './migrate';
import { aimLampsFromTheirNode, lampPosition, lampRotation } from './migrate-lamps';
import type { JsonObject, JsonValue } from './types';

type Vec3 = [number, number, number];
const DEG = Math.PI / 180;

/** Applies the XYZ Euler rotation (degrees) to a vector, as three.js does: Rx · Ry · Rz · v. */
function rotate([x, y, z]: Vec3, v: Vec3): Vec3 {
  const rz: Vec3 = [
    v[0] * Math.cos(z * DEG) - v[1] * Math.sin(z * DEG),
    v[0] * Math.sin(z * DEG) + v[1] * Math.cos(z * DEG),
    v[2],
  ];
  const ry: Vec3 = [
    rz[0] * Math.cos(y * DEG) + rz[2] * Math.sin(y * DEG),
    rz[1],
    -rz[0] * Math.sin(y * DEG) + rz[2] * Math.cos(y * DEG),
  ];
  return [
    ry[0],
    ry[1] * Math.cos(x * DEG) - ry[2] * Math.sin(x * DEG),
    ry[1] * Math.sin(x * DEG) + ry[2] * Math.cos(x * DEG),
  ];
}

function unit(v: Vec3): Vec3 {
  const l = Math.hypot(...v);
  return [v[0] / l, v[1] / l, v[2] / l];
}

/** Where the lamp was and where it shone, in format 1. */
function before(position: Vec3, rotation: Vec3, scale: Vec3 = [1, 1, 1]) {
  const at = rotate(rotation, [0, scale[1], 0]);
  const aim = rotate(rotation, [0, 0, -scale[2]]);
  return {
    from: [position[0] + at[0], position[1] + at[1], position[2] + at[2]] as Vec3,
    along: unit([aim[0] - at[0], aim[1] - at[1], aim[2] - at[2]]),
  };
}

/** Where the lamp is and where it shines, in format 2. */
function after(position: Vec3, rotation: Vec3) {
  return { from: position, along: rotate(rotation, [0, 0, -1]) };
}

function close(a: readonly number[], b: readonly number[], digits = 3): void {
  a.forEach((v, i) => expect(v).toBeCloseTo(b[i] as number, digits));
}

function scene(children: JsonValue[], extra: JsonObject = {}): JsonObject {
  return {
    format: 'hmicraft.scene3d',
    formatVersion: 1,
    id: 's3d_x',
    name: 'X',
    root: { id: 'n_scene', type: 'scene', name: 'scene', children },
    ...extra,
  };
}

function light(id: string, props: JsonObject): JsonObject {
  return { id, type: 'light', name: id.slice(2), props };
}

function lightsOf(doc: JsonObject): Record<string, JsonObject> {
  const root = doc['root'] as JsonObject;
  return Object.fromEntries(
    (root['children'] as JsonObject[]).map((c) => [c['id'] as string, c['props'] as JsonObject]),
  );
}

describe('04.5 scenes 1 → 2: lamps shine from their node', () => {
  it.each<[Vec3, Vec3]>([
    [
      [0, 0, 0],
      [-52, 32, 0],
    ],
    [
      [1, 2, 3],
      [-58, 150, 0],
    ],
    [
      [0, 3, 0.3],
      [-90, 0, 0],
    ],
    [
      [-2, 0.5, 4],
      [10, -70, 35],
    ],
    [
      [0, 0, 0],
      [0, 0, 0],
    ],
  ])('a lamp at %j turned %j lights as before', (position, rotation) => {
    const old = before(position, rotation);
    const now = after(lampPosition(position, rotation), lampRotation(rotation));
    close(now.from, old.from, 2);
    close(now.along, old.along);
  });

  it('a scaled lamp: its old aim was bent by the Y and Z scale', () => {
    const doc = aimLampsFromTheirNode(
      scene([light('n_sun', { rotation: [-30, 20, 0], position: [1, 0, 0], scale: [1, 2, 0.5] })]),
    );
    const p = lightsOf(doc)['n_sun'] as JsonObject;
    const old = before([1, 0, 0], [-30, 20, 0], [1, 2, 0.5]);
    const now = after(p['position'] as Vec3, p['rotation'] as Vec3);
    close(now.from, old.from, 2);
    close(now.along, old.along);
  });

  it('directional (also without kind) and spot lights change; point and ambient lights keep theirs', () => {
    const r = migrateDocument(
      'scene3d',
      scene([
        light('n_a', { rotation: [-50, 30, 0] }),
        light('n_b', { kind: 'spot', position: [0, 3, 0], rotation: [-90, 0, 0] }),
        light('n_c', { kind: 'point', position: [0, 3, 0], rotation: [-90, 0, 0] }),
        light('n_d', { kind: 'ambient' }),
        light('n_e', {}),
      ]),
      defaultMigrations,
    );
    expect(r.status).toBe('migrated');
    expect(r.data['formatVersion']).toBe(2);
    const l = lightsOf(r.data);
    expect(l['n_a']).toEqual({
      position: [0, 0.64, -0.77],
      rotation: [-99.1066, 20.7048, 22.2077],
    });
    expect(l['n_b']).toEqual({ kind: 'spot', position: [0, 3, -1], rotation: [-135, 0, 0] });
    expect(l['n_c']).toEqual({ kind: 'point', position: [0, 3, 0], rotation: [-90, 0, 0] });
    expect(l['n_d']).toEqual({ kind: 'ambient' });
    // No rotation: it pointed along −Z and shone 45° below it.
    expect(l['n_e']).toEqual({ position: [0, 1, 0], rotation: [-45, 0, 0] });
  });

  it('a rotation from a binding or token cannot be converted and is kept', () => {
    const bound = { $bind: 'param.turn' };
    const doc = aimLampsFromTheirNode(scene([light('n_a', { rotation: bound })]));
    expect(lightsOf(doc)['n_a']).toEqual({ rotation: bound });
  });

  it('state overrides and animation keys of rotation and position are converted', () => {
    const doc = aimLampsFromTheirNode(
      scene([light('n_sun', { rotation: [-50, 30, 0] })], {
        stateGroups: [
          {
            id: 'sg_t',
            name: 'time',
            initial: 'day',
            states: [
              { name: 'day' },
              {
                name: 'dusk',
                overrides: [
                  { target: 'n_sun', prop: 'rotation', value: [-10, 80, 0] },
                  { target: 'n_sun', prop: 'position', value: [0, 2, 0] },
                  { target: 'n_sun', prop: 'intensity', value: 0.5 },
                ],
              },
            ],
          },
        ],
        animations: [
          {
            name: 'sweep',
            durationMs: 1000,
            tracks: [
              {
                target: 'n_sun',
                prop: 'rotation',
                keys: [
                  { t: 0, v: [-50, 30, 0] },
                  { t: 1000, v: [-50, 90, 0] },
                ],
              },
              { target: 'n_sun', prop: 'position', keys: [{ t: 1000, v: [1, 0, 0] }] },
            ],
          },
        ],
      }),
    );
    const groups = doc['stateGroups'] as JsonObject[];
    const dusk = ((groups[0] as JsonObject)['states'] as JsonObject[])[1] as JsonObject;
    const [rotation, position, intensity] = dusk['overrides'] as JsonObject[];
    expect(rotation?.['value']).toEqual(lampRotation([-10, 80, 0]));
    expect(position?.['value']).toEqual(lampPosition([0, 2, 0], [-10, 80, 0]));
    expect(intensity?.['value']).toBe(0.5);
    const tracks = ((doc['animations'] as JsonObject[])[0] as JsonObject)['tracks'] as JsonObject[];
    const keys = (tracks[0] as JsonObject)['keys'] as JsonObject[];
    expect(keys.map((k) => k['v'])).toEqual([
      lampRotation([-50, 30, 0]),
      lampRotation([-50, 90, 0]),
    ]);
    // The position key goes with the rotation key at the same time.
    const moved = ((tracks[1] as JsonObject)['keys'] as JsonObject[])[0] as JsonObject;
    expect(moved['v']).toEqual(lampPosition([1, 0, 0], [-50, 90, 0]));
  });

  it('a scene without lamps is unchanged, and the input is never changed', () => {
    const input = scene([light('n_d', { kind: 'ambient' })]);
    const frozen = JSON.stringify(input);
    expect(aimLampsFromTheirNode(input)).toEqual(input);
    aimLampsFromTheirNode(scene([light('n_a', { rotation: [-50, 30, 0] })]));
    expect(JSON.stringify(input)).toBe(frozen);
  });
});
