/** 07 § 7.15 a cabin model of one's own: what its nodes say, and what is wrong with it. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { MemoryPlatform } from '../platform/memory';
import { parseGltf, writeGlb } from '../project/gltf';
import { planeOf, seatLook } from './cabin';
import { cabinProps } from './cabin-look';
import { carOf, hasCenter, hasPassenger, hasSides, setOwnCar } from './cars';
import { placeSeen } from './geometry';
import { modelFileName, OwnCabinReader, useOwnCabin } from './own-cabin';
import { readOwnModel } from './own-model';
import { streetModel } from './street';

const VAN = new Uint8Array(readFileSync(join(__dirname, '../../../../samples/own-cabin/van.glb')));

interface Node {
  name: string;
  translation?: number[];
  rotation?: number[];
  scale?: number[];
  mesh?: number;
  children?: number[];
}
/** A model with one flat square of 1 × 1 m in its xy plane, facing +z. */
function model(nodes: Node[], more: Record<string, unknown> = {}): Uint8Array {
  const points = new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]);
  const order = new Uint16Array([0, 1, 2, 0, 2, 3]);
  const bin = new Uint8Array(60);
  bin.set(new Uint8Array(points.buffer), 0);
  bin.set(new Uint8Array(order.buffer), 48);
  const all = new Set(nodes.map((_, i) => i));
  for (const n of nodes) for (const c of n.children ?? []) all.delete(c);
  return writeGlb(
    {
      asset: { version: '2.0' },
      scenes: [{ nodes: [...all] }],
      nodes,
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
      materials: [{ name: 'IcGlass' }],
      accessors: [
        {
          bufferView: 0,
          componentType: 5126,
          type: 'VEC3',
          count: 4,
          min: [-0.5, -0.5, 0],
          max: [0.5, 0.5, 0],
        },
        { bufferView: 1, componentType: 5123, type: 'SCALAR', count: 6 },
      ],
      bufferViews: [
        { buffer: 0, byteOffset: 0, byteLength: 48 },
        { buffer: 0, byteOffset: 48, byteLength: 12 },
      ],
      buffers: [{ byteLength: 60 }],
      ...more,
    },
    bin,
  );
}
const CLUSTER: Node = {
  name: 'ClusterDisplay',
  mesh: 0,
  translation: [0, 1, -0.7],
  scale: [0.3, 0.1, 1],
};
const EYE: Node = { name: 'DriverEye', translation: [0, 1.25, 0] };

afterEach(() => setOwnCar(null));

describe('07.15 a cabin model of one’s own', () => {
  it('the example: a van with two displays, driver and passenger', () => {
    const { car, yaw, hasEyes } = readOwnModel(VAN);
    expect([yaw, hasEyes]).toEqual([0, true]);
    expect(car.info.modeled.cluster).toEqual([243.8, 91.4]);
    expect(car.info.modeled.center).toEqual([294.5, 165.7]);
    expect(car.info.numbers.cluster).toMatchObject({ ahead: 772, below: 310, tilt: 24 });
    setOwnCar(car);
    expect([hasCenter('own'), hasPassenger('own'), hasSides('own')]).toEqual([true, true, false]);
    const place = { vehicle: 'own', steering: 'left' } as const;
    const seen = placeSeen(seatLook(place, 'driver', 'average').eye, planeOf(place, 'cluster'));
    expect(seen.distance).toBeCloseTo(0.832, 3);
    expect(planeOf(place, 'center').right[2]).toBeGreaterThan(0.1);
  });

  it('gives each display a glass of its own, and leaves the rest as it is', () => {
    const { json } = parseGltf(readOwnModel(model([CLUSTER, EYE])).glb) as {
      json: Record<string, { name: string; mesh?: number; primitives?: { material: number }[] }[]>;
    };
    expect(json['materials']!.map((m) => m.name)).toEqual(['IcGlass_', 'IcGlass']);
    expect(json['meshes']!.map((m) => m.primitives![0]!.material)).toEqual([0, 1]);
    expect(json['nodes']![0]!.mesh).toBe(1);
  });

  it('finds the surface below a node of that name, whatever its case', () => {
    const nodes = [{ name: 'clusterdisplay', children: [1] }, { ...CLUSTER, name: 'Plane' }, EYE];
    expect(readOwnModel(model(nodes)).car.info.modeled.cluster).toEqual([300, 100]);
  });

  it.each([
    ['ahead along +z', [0, 1, 0, 0], [0, 1, 0.7], 180],
    ['ahead along +x', [0, -Math.SQRT1_2, 0, Math.SQRT1_2], [0.7, 1, 0], 90],
    ['ahead along -x', [0, Math.SQRT1_2, 0, Math.SQRT1_2], [-0.7, 1, 0], -90],
  ])('turns a model that looks %s', (_, rotation, translation, yaw) => {
    const read = readOwnModel(model([{ ...CLUSTER, rotation, translation }, EYE]));
    expect(read.yaw).toBe(yaw);
    const { center, right, up } = read.car.info.displays['Ic']!;
    [
      [center, [0, 1, -0.7]],
      [right, [1, 0, 0]],
      [up, [0, 1, 0]],
    ].forEach(([a, b]) => a!.forEach((v, i) => expect(v).toBeCloseTo(b![i]!, 5)));
    expect(read.car.info.numbers.cluster).toMatchObject({ ahead: 700, below: 250, tilt: 0 });
  });

  it('without eyes in the model they are where a sedan has them', () => {
    const { car, hasEyes } = readOwnModel(model([CLUSTER]));
    expect(hasEyes).toBe(false);
    expect(car.info.numbers.cluster).toMatchObject({ ahead: 690, below: 250 });
    expect(car.info.seats['passenger']).toBeUndefined();
  });

  it('knows a compressed surface by its box, if the model says where the eyes are', () => {
    const draco = {
      meshes: [
        {
          primitives: [
            {
              attributes: { POSITION: 0 },
              indices: 1,
              extensions: { KHR_draco_mesh_compression: { bufferView: 0, attributes: {} } },
            },
          ],
        },
      ],
    };
    const { info } = readOwnModel(model([CLUSTER, EYE], draco)).car;
    expect(info.modeled.cluster).toEqual([300, 100]);
    expect(info.displays['Ic']!.right[0]).toBeCloseTo(1, 5);
    expect(() => readOwnModel(model([CLUSTER], draco))).toThrow(/DriverEye/);
  });

  it.each([
    ['no cluster', [EYE], /no node “ClusterDisplay”/],
    ['millimeters', [{ ...CLUSTER, scale: [300, 100, 1] }, EYE], /300 m wide.*in meters/],
    ['a node without a surface', [{ name: 'ClusterDisplay' }, EYE], /has no surface/],
    [
      'a display that lies flat',
      [{ ...CLUSTER, rotation: [-Math.SQRT1_2, 0, 0, Math.SQRT1_2] }, EYE],
      /lies flat/,
    ],
    ['eyes far behind', [CLUSTER, { ...EYE, translation: [0, 1.2, 9] }], /150 to 2500 mm/],
  ])('says what is wrong: %s', (_, nodes, message) => {
    expect(() => readOwnModel(model(nodes))).toThrow(message);
  });

  it('refuses what is no GLB', () => {
    expect(() => readOwnModel(new TextEncoder().encode('{"asset":{"version":"2.0"}}'))).toThrow(
      /GLB/,
    );
    expect(() => readOwnModel(new Uint8Array(4))).toThrow();
  });

  it('nothing in it moves: only its displays open', () => {
    const { info } = readOwnModel(VAN).car;
    const props = cabinProps(info, {
      cluster: { width: 1, height: 1, on: true },
      center: null,
      steering: 'left',
      mood: 'night',
      ambient: 'screens',
      trim: null,
      places: null,
      glow: { cluster: [1, 1, 1], center: [0, 0, 0] },
    });
    expect(props).toEqual({
      castShadow: true,
      receiveShadow: true,
      'material.IcGlass.window': true,
      'material.IviGlass.window': false,
    });
  });

  it('the street around it is a model of its own', () => {
    const { json, bin } = parseGltf(streetModel());
    const { max } = (json['accessors'] as { max: number[] }[])[0]!;
    expect(max[0]).toBe(14);
    const uv = new Float32Array(bin!.buffer.slice(bin!.byteOffset + 73 * 4 * 12), 0, 73 * 8);
    expect([Math.min(...uv), Math.max(...uv)].map((v) => v >= 0 && v <= 1)).toEqual([true, true]);
  });
});

describe('07.15 the file of the model', () => {
  const setup = (picked: Uint8Array = VAN) => {
    const options = {
      files: { '/p/project.hmc.json': '{}', '/files/My Van (2).glb': picked },
      pickFilesResult: ['/files/My Van (2).glb'],
    };
    const platform = new MemoryPlatform(options);
    return { platform, options, reader: new OwnCabinReader(platform, '/p') };
  };

  it('is copied into the design folder, where nothing goes into a vehicle', async () => {
    const { platform, reader } = setup();
    expect(await reader.choose()).toBe('design/cabin/my-van-2.glb');
    expect((await platform.fs.readBinary('/p/design/cabin/my-van-2.glb')).length).toBe(VAN.length);
    expect(useOwnCabin.getState()).toMatchObject({ state: 'ready', version: 1 });
    expect(carOf('own').info.modeled.cluster).toEqual([243.8, 91.4]);
    reader.dispose();
    expect(useOwnCabin.getState().state).toBe('none');
  });

  it('takes the place of the one that is shown, but of no other', async () => {
    const { platform, options, reader } = setup();
    await platform.fs.writeBinaryAtomic('/p/design/cabin/my-van-2.glb', new Uint8Array([1]));
    expect(await reader.choose()).toBe('design/cabin/my-van-2-2.glb');
    options.pickFilesResult = ['/files/my-van-2-2.glb'];
    await platform.fs.writeBinaryAtomic('/files/my-van-2-2.glb', model([CLUSTER, EYE]));
    expect(await reader.choose()).toBe('design/cabin/my-van-2-2.glb');
    expect(useOwnCabin.getState().version).toBe(2);
    expect(carOf('own').info.modeled.cluster).toEqual([300, 100]);
    reader.dispose();
  });

  it('a model that cannot be used changes nothing', async () => {
    const { platform, options, reader } = setup(model([EYE]));
    await expect(reader.choose()).rejects.toThrow(/ClusterDisplay/);
    expect(useOwnCabin.getState().state).toBe('none');
    await expect(platform.fs.readBinary('/p/design/cabin/my-van-2.glb')).rejects.toThrow();
    options.pickFilesResult = [];
    expect(await reader.choose()).toBeNull();
    reader.dispose();
  });

  it('a project whose file is gone says so', async () => {
    const { reader } = setup();
    await reader.open('design/cabin/gone.glb');
    expect(useOwnCabin.getState()).toMatchObject({
      state: 'missing',
      problem: 'The file design/cabin/gone.glb is not in the project folder',
    });
    reader.dispose();
  });

  it('gets a name that works everywhere', () => {
    expect(['C:/x/Kabine Ü.GLB', '/a/___.glb', 'van.glb'].map(modelFileName)).toEqual([
      'kabine.glb',
      'cabin.glb',
      'van.glb',
    ]);
  });
});
