/**
 * Writes the section `MODL` (12.10). `native/core/include/artz/model.h` reads it in place and checks
 * every byte of it that matters.
 *
 * Everything is little endian. A number that refers to nothing is `0xFFFFFFFF`. The parts follow
 * each other in this order, each at the next multiple of 16:
 *
 * ```text
 * header       128 bytes, see `writeModel`
 * nodes        64 each   name:u32 parent:u32 mesh:u32 skin:u32
 *                        position:f32×3 rotation:f32×4 scale:f32×3 drawOrder:f32 0:u32
 * meshes       16 each   firstPart:u32 parts:u32 joints:u32 triangles:u32
 * parts        40 each   vertexSet:u32 indexSet:u32 material:u32 0:u32 boxMin:f32×3 boxMax:f32×3
 * vertex sets  48 each   offset:u32 count:u32 stride:u32 joints:u32
 *                        8 × (type:u8 normalized:u8 size:u8 offset:u8)
 * index sets   16 each   offset:u32 count:u32 limit:u32 bytes:u32
 * materials   144 each   see `writeMaterial`
 * textures     36 each   picture:u32 coordinates:u8 wrapS:u8 wrapT:u8 magnify:u8 minify:u8 0:u8×3
 *                        transform:f32×6
 * skins        16 each   firstJoint:u32 joints:u32 matrices:u32 0:u32
 * joints        4 each   node:u32
 * clips        16 each   name:u32 duration:f32 firstChannel:u32 channels:u32
 * channels     16 each   node:u32 path:u8 interpolation:u8 0:u16 timeline:u32 values:u32
 * timelines     8 each   first:u32 count:u32
 * numbers       4 each   f32
 * texts                  as in 12.3
 * vertices               the vertex sets, each at a multiple of 16
 * indices                the index sets, each at a multiple of 16
 * ```
 */
import { MAX_SECTION_BYTES, ModelError } from './model-error';
import { BYTE } from './model-gltf';
import { TEXTURE_USES, type Material, type TextureReference } from './model-material';
import { srgbByte } from './model-math';
import { ATTRIBUTES, type Box, type Part, type VertexSet } from './model-mesh';
import type { Clips, SceneNode, Skin } from './model-scene';
import { TextTable } from './tables';
import { Writer } from './writer';

/** Version of the section. The engine refuses any other one. */
export const MODEL_VERSION = 1;

const NONE = 0xffffffff;
const ALPHA_MODES = ['opaque', 'mask', 'blend'] as const;

export interface ModelMesh {
  parts: Part[];
}

/** Everything that goes into the section. Numbers refer to places in these lists. */
export interface ModelContent {
  scale: number;
  box: Box;
  triangles: number;
  nodes: readonly (Omit<SceneNode, 'weights'> & { mesh: number | null; skin: number | null })[];
  shownNodes: number;
  meshes: readonly ModelMesh[];
  vertexSets: readonly VertexSet[];
  indexSets: readonly { values: Uint32Array; largest: number }[];
  materials: readonly Material[];
  pictureCount: number;
  skins: readonly Skin[];
  clips: Clips;
}

/** A number as 32 bits hold it: too large ones become the largest. */
function single(v: number): number {
  const f = Math.fround(v);
  return Number.isFinite(f) ? f : Math.sign(v) * 3.4028234663852886e38;
}

class SectionWriter extends Writer {
  number(v: number | null): void {
    this.u32(v ?? NONE);
  }

  floats(list: readonly number[]): void {
    for (const v of list) this.f32(single(v));
  }
}

/** Records of one kind. */
interface Table {
  count: number;
  out: SectionWriter;
}

function table<T>(
  items: readonly T[],
  write: (out: SectionWriter, item: T, i: number) => void,
): Table {
  const out = new SectionWriter();
  items.forEach((item, i) => write(out, item, i));
  return { count: items.length, out };
}

function writeMaterial(out: SectionWriter, m: Material, name: number, textures: number[]): void {
  out.u32(name);
  out.u8(ALPHA_MODES.indexOf(m.alphaMode));
  out.u8(m.doubleSided ? 1 : 0);
  out.u8(m.unlit ? 1 : 0);
  out.u8(0);
  out.floats(m.baseColor);
  out.floats([m.metallic, m.roughness]);
  out.floats(m.emissive);
  out.floats([m.emissiveStrength, m.normalScale, m.occlusionStrength, m.alphaCutoff]);
  out.floats([m.clearcoat, m.clearcoatRoughness, m.clearcoatNormalScale]);
  out.floats([m.ior, m.specular]);
  out.floats(m.specularColor);
  // What transitions of `material.<name>.baseColor` and `.emissive` start from (02 § 2.14.2).
  for (const color of [m.baseColor, m.emissive]) {
    for (let k = 0; k < 3; k++) out.u8(srgbByte(color[k] as number));
    out.u8(255);
  }
  for (const t of textures) out.u32(t);
  out.u32(0);
}

export function writeModel(content: ModelContent): Uint8Array {
  const texts = new TextTable();
  const nameNumber = (name: string | null): number | null =>
    name === null ? null : texts.add(name);
  const numbers = new SectionWriter();
  const addNumbers = (list: Float32Array): number => {
    const first = numbers.size / 4;
    for (const v of list) numbers.f32(v);
    return first;
  };

  const nodes = table(content.nodes, (out, n) => {
    out.number(nameNumber(n.name));
    out.number(n.parent);
    out.number(n.mesh);
    out.number(n.skin);
    out.floats(n.transform.position);
    out.floats(n.transform.rotation);
    out.floats(n.transform.scale);
    out.floats([n.drawOrder]);
    out.u32(0);
  });

  const allParts = content.meshes.flatMap((m) => m.parts);
  let firstPart = 0;
  const meshes = table(content.meshes, (out, { parts }) => {
    out.u32(firstPart);
    out.u32(parts.length);
    const joints = parts.map((p) => (content.vertexSets[p.vertices] as VertexSet).joints);
    out.u32(Math.max(0, ...joints));
    out.u32(parts.reduce((sum, p) => sum + p.triangles, 0));
    firstPart += parts.length;
  });

  // Parts without a material get one that has no name, the last one.
  const bare = allParts.some((p) => p.material === null);
  const parts = table(allParts, (out, p) => {
    const { box } = content.vertexSets[p.vertices] as VertexSet;
    out.u32(p.vertices);
    out.u32(p.indices);
    out.u32(p.material ?? content.materials.length - 1);
    out.u32(0);
    out.floats(box.min);
    out.floats(box.max);
  });
  if (bare && content.materials[content.materials.length - 1]?.name !== null) {
    throw new Error('the default material is missing');
  }

  const vertices = new Writer();
  const vertexSets = table(content.vertexSets, (out, v) => {
    vertices.align(16);
    out.u32(vertices.size);
    out.u32(v.count);
    out.u32(v.stride);
    out.u32(v.joints);
    for (const name of ATTRIBUTES) {
      const place = v.places.get(name);
      out.u8(place === undefined ? 0 : place.type - BYTE);
      out.u8(place?.normalized === true ? 1 : 0);
      out.u8(place?.size ?? 0);
      out.u8(place?.offset ?? 0);
    }
    vertices.bytes(v.bytes);
  });

  const indices = new Writer();
  const indexSets = table(content.indexSets, (out, { values, largest }) => {
    indices.align(16);
    // 65535 stays free: WebGL takes it for the start of a new strip.
    const small = largest < 0xffff;
    out.u32(indices.size);
    out.u32(values.length);
    out.u32(largest + 1);
    out.u32(small ? 2 : 4);
    const data = small ? Uint16Array.from(values) : values;
    indices.bytes(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
  });

  const allTextures: TextureReference[] = [];
  const materials = table(content.materials, (out, m) => {
    const used = TEXTURE_USES.map((use) => {
      const texture = m.textures[use];
      return texture === undefined ? NONE : allTextures.push(texture) - 1;
    });
    writeMaterial(out, m, nameNumber(m.name) ?? NONE, used);
  });
  const textures = table(allTextures, (out, t) => {
    out.u32(t.picture);
    for (const b of [t.coordinates, t.wrapS, t.wrapT, t.magnify, t.minify, 0, 0, 0]) out.u8(b);
    out.floats(t.transform);
  });

  // The key times come first among the numbers, so the engine can check them in one go.
  const timelines = table(content.clips.timelines, (out, times) => {
    out.u32(addNumbers(times));
    out.u32(times.length);
  });
  const allJoints = content.skins.flatMap((s) => s.joints);
  let firstJoint = 0;
  const skins = table(content.skins, (out, { joints, matrices }) => {
    out.u32(firstJoint);
    out.u32(joints.length);
    out.u32(addNumbers(matrices));
    out.u32(0);
    firstJoint += joints.length;
  });
  const joints = table(allJoints, (out, node) => out.u32(node));
  const allChannels = content.clips.clips.flatMap((c) => c.channels);
  let firstChannel = 0;
  const clips = table(content.clips.clips, (out, c) => {
    out.number(nameNumber(c.name));
    out.f32(c.duration);
    out.u32(firstChannel);
    out.u32(c.channels.length);
    firstChannel += c.channels.length;
  });
  const channels = table(allChannels, (out, c) => {
    out.u32(c.node);
    out.u8(c.path);
    out.u8(c.interpolation);
    out.u16(0);
    out.u32(c.timeline);
    out.u32(addNumbers(c.values));
  });

  const textBlock = texts.build();
  const out = new SectionWriter();
  for (const c of 'HCMO') out.u8(c.charCodeAt(0));
  out.u32(MODEL_VERSION);
  out.floats([content.scale]);
  out.u32(content.triangles);
  out.floats(content.box.min);
  out.floats(content.box.max);
  out.u32(nodes.count);
  out.u32(content.shownNodes);
  for (const t of [meshes, parts, vertexSets, indexSets, materials, textures]) out.u32(t.count);
  out.u32(content.pictureCount);
  for (const t of [skins, joints, clips, channels, timelines]) out.u32(t.count);
  out.u32(numbers.size / 4);
  out.u32(textBlock.length);
  out.u32(vertices.size);
  out.u32(indices.size);
  out.align(128);

  const blocks = [
    ...[nodes, meshes, parts, vertexSets, indexSets, materials, textures].map((t) => t.out),
    ...[skins, joints, clips, channels, timelines].map((t) => t.out),
    numbers,
    { size: textBlock.length, finish: () => textBlock },
    vertices,
    indices,
  ];
  if (blocks.reduce((sum, b) => sum + b.size, 0) > MAX_SECTION_BYTES) {
    throw new ModelError('it is too large');
  }
  for (const b of blocks) {
    out.align(16);
    out.bytes(b.finish());
  }
  return out.finish();
}
