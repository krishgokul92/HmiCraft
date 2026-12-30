/**
 * The street around a cabin model of one's own (07 § 7.15): a wall around the eyes that carries the street
 * pictures, as the cabins of HmiCraft have it (`tools/cabins/outside.py`), closed above and below for a
 * model without a roof or a floor.
 */
import { writeGlb } from '../project/gltf';

/** Width of the picture in degrees, and the height of its horizon. */
const SPAN = 172;
const HORIZON = 0.476;
/** The street pictures, px. */
const PICTURE = { width: 2164, height: 727 };
const RADIUS = 14;
const STEPS = 72;

/** A model with one material, `Street`, whose picture the view chooses. The eyes are in its middle. */
export function streetModel(): Uint8Array {
  const perPx = (RADIUS * SPAN * Math.PI) / 180 / PICTURE.width;
  const up = HORIZON * PICTURE.height * perPx;
  const down = (1 - HORIZON) * PICTURE.height * perPx;
  const points: number[] = [];
  const uv: number[] = [];
  const order: number[] = [];
  for (let i = 0; i <= STEPS; i++) {
    const a = -180 + (360 * i) / STEPS;
    const [x, z] = [
      RADIUS * Math.sin((a * Math.PI) / 180),
      -RADIUS * Math.cos((a * Math.PI) / 180),
    ];
    // Behind the driver the picture is mirrored.
    const across = a / SPAN + 0.5;
    const u = across < 0 ? -across : across > 1 ? 2 - across : across;
    points.push(0, up * 2.2, 0, x, up, z, x, -down, z, 0, -down * 1.1, 0);
    uv.push(u, 0.01, u, 0, u, 1, u, 0.99);
    if (i === STEPS) break;
    for (const row of [0, 1, 2]) {
      const [p, q] = [i * 4 + row, (i + 1) * 4 + row];
      order.push(p, p + 1, q + 1, p, q + 1, q);
    }
  }
  const count = points.length / 3;
  const bin = new Uint8Array(points.length * 4 + uv.length * 4 + order.length * 2);
  new Float32Array(bin.buffer, 0, points.length).set(points);
  new Float32Array(bin.buffer, points.length * 4, uv.length).set(uv);
  new Uint16Array(bin.buffer, (points.length + uv.length) * 4, order.length).set(order);
  const views = [points.length * 4, uv.length * 4, order.length * 2];
  const json = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: 'Street', mesh: 0 }],
    meshes: [
      { primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2, material: 0 }] },
    ],
    materials: [
      {
        name: 'Street',
        doubleSided: true,
        pbrMetallicRoughness: { baseColorTexture: { index: 0 } },
        extensions: { KHR_materials_unlit: {} },
      },
    ],
    extensionsUsed: ['KHR_materials_unlit'],
    textures: [{ source: 0, sampler: 0 }],
    samplers: [{ wrapS: 33071, wrapT: 33071, minFilter: 9987, magFilter: 9729 }],
    images: [{ uri: WHITE }],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        type: 'VEC3',
        count,
        min: [-RADIUS, -down * 1.1, -RADIUS],
        max: [RADIUS, up * 2.2, RADIUS],
      },
      { bufferView: 1, componentType: 5126, type: 'VEC2', count },
      { bufferView: 2, componentType: 5123, type: 'SCALAR', count: order.length },
    ],
    bufferViews: views.map((byteLength, i) => ({
      buffer: 0,
      byteOffset: views.slice(0, i).reduce((s, v) => s + v, 0),
      byteLength,
    })),
    buffers: [{ byteLength: bin.length }],
  };
  return writeGlb(json, bin);
}

/** One white pixel: the picture of the light takes its place. */
const WHITE =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC';
