/**
 * Tools for SVG drawings (11 § 11.13): look at the layers of a file and bring them, or some of
 * them, into a document as nodes with their names.
 */
import { collectNodeNames, isJsonObject, type JsonObject, type JsonValue } from '@hmicraft/model';

import type { NodeData } from '../project/nodes';
import {
  layerName,
  readSvgLayers,
  walkLayers,
  type SvgLayer,
  type SvgLayers,
} from '../project/svg/layers';
import { missingFonts, projectFonts, summary, svgNodes } from '../project/svg/nodes';
import { decodePicture, isSvg } from '../project/svg/picture';
import { REFERENCES } from './design-folder';
import { resolveDoc } from './edits';
import type { ArgSchema } from './json-args';
import { canvasOf } from './references';
import { encodeCanvas } from './render';
import { ToolError, textResult, type AgentHost, type Tool } from './tool-types';
import { projectPath, runEdit } from './tools-edit';
import { imageContent } from './tools-view';

const FILE: ArgSchema = {
  type: 'string',
  description:
    'An SVG file: the name of a reference (an SVG the user added), or a path in the project folder, e.g. import/dial.svg',
};
const ASSET: ArgSchema = { type: 'string', description: 'Or an SVG image asset: its id' };

/** Most lines of an outline. */
const MAX_LINES = 400;

interface Source {
  name: string;
  text: string;
}

/** The SVG text a call names: a reference, a file of the project, an asset, or given as text. */
async function sourceOf(host: AgentHost, args: Record<string, unknown>): Promise<Source> {
  const { file, asset, text } = args as { file?: string; asset?: string; text?: string };
  if ([file, asset, text].filter((v) => v !== undefined).length !== 1)
    throw new ToolError('Give one of "file", "asset" or "text"');
  if (text !== undefined) return { name: 'drawing', text };
  let bytes: Uint8Array;
  let path: string;
  if (asset !== undefined) {
    const doc = host.store.getDoc(asset);
    if (doc?.kind !== 'asset') throw new ToolError(`No asset "${asset}"`);
    path = doc.path.replace(/\.meta\.json$/, '');
    bytes = await host.readProjectFile(path);
  } else {
    path = projectPath(file!);
    const inReferences = `${REFERENCES}/${path}`;
    bytes = await host
      .readProjectFile(path.includes('/') ? path : inReferences)
      .catch(() => host.readProjectFile(path.includes('/') ? inReferences : path))
      .catch(() => {
        throw new ToolError(`There is no file "${file!}" in the project folder or the references`);
      });
  }
  if (!isSvg(bytes)) throw new ToolError(`${path} is not an SVG file`);
  return { name: path.slice(path.lastIndexOf('/') + 1), text: new TextDecoder().decode(bytes) };
}

function read(source: Source, scale = 1): SvgLayers {
  try {
    return readSvgLayers(source.text, scale);
  } catch (e) {
    throw new ToolError(`${source.name}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

const paintText = (v: unknown): string =>
  isJsonObject(v)
    ? `${String(v['type'])} gradient ${(v['stops'] as { color: string }[]).map((s) => s.color).join(' → ')}`
    : String(v);

/** One layer in a line: type, name, place and what it looks like. */
function layerLine(l: SvgLayer): string {
  const p = l.props;
  const look: string[] = [];
  if (typeof p['text'] === 'string') look.push(JSON.stringify(p['text'].slice(0, 60)));
  if (typeof p['fontSize'] === 'number') look.push(`${p['fontSize']} px`);
  if (p['color'] !== undefined) look.push(paintText(p['color']));
  if (p['fill'] !== undefined && p['fill'] !== null) look.push(`fill ${paintText(p['fill'])}`);
  if (p['stroke'] !== undefined && p['stroke'] !== null)
    look.push(`stroke ${paintText(p['stroke'])} ${String(p['strokeWidth'])} px`);
  for (const k of ['opacity', 'blendMode', 'blur', 'glow'])
    if (p[k] !== undefined) look.push(`${k} ${String(p[k])}`);
  if (p['clip'] === true) look.push('clips');
  if (p['visible'] === false) look.push('hidden');
  const size = l.type === 'text' ? '' : ` ${String(p['width'])}×${String(p['height'])}`;
  return `${l.type} ${l.name}${l.named ? '' : ' (no name)'} at ${String(p['x'])}, ${String(p['y'])}${size}${look.length > 0 ? `: ${look.join(', ')}` : ''}`;
}

/** The layers as indented lines, the groups before their parts when not all fit. */
function outline(layers: readonly SvgLayer[], depth: number): string[] {
  const out: string[] = [];
  let left = 0;
  const visit = (l: SvgLayer, level: number): void => {
    if (out.length >= MAX_LINES) {
      left += [...walkLayers([l])].length;
      return;
    }
    const kids = l.children ?? [];
    const more = level >= depth && kids.length > 0;
    out.push(
      `${'  '.repeat(level)}${layerLine(l)}${more ? ` (+${[...walkLayers(kids)].length} in it)` : ''}`,
    );
    if (!more) for (const c of kids) visit(c, level + 1);
  };
  for (const l of layers) visit(l, 0);
  if (left > 0) out.push(`… and ${left} more; ask for one "layer", or a smaller "depth"`);
  return out;
}

/** A layer by its name in the file or as a node name, with its place in the drawing. */
function findLayer(drawing: SvgLayers, wanted: string): SvgLayer {
  const name = layerName(wanted);
  const hits: SvgLayer[] = [];
  const visit = (l: SvgLayer, x: number, y: number): void => {
    const at = { x: x + Number(l.props['x']), y: y + Number(l.props['y']) };
    if (l.name === wanted || l.name === name) hits.push({ ...l, props: { ...l.props, ...at } });
    for (const c of l.children ?? []) visit(c, at.x, at.y);
  };
  for (const l of drawing.layers) visit(l, 0, 0);
  const hit = hits[0];
  if (hit === undefined) {
    const names = [
      ...new Set([...walkLayers(drawing.layers)].filter((l) => l.named).map((l) => l.name)),
    ];
    throw new ToolError(
      `No layer "${wanted}". ${names.length === 0 ? 'The layers of this file have no names.' : `Named layers: ${names.slice(0, 60).join(', ')}`}`,
    );
  }
  if (hits.length > 1) throw new ToolError(`${hits.length} layers are named "${wanted}"`);
  return hit;
}

/** The drawing as Claude sees it: up to 1,568 px on its longest side. */
async function pictureOf(source: Source): Promise<ReturnType<typeof imageContent>> {
  const picture = await decodePicture(new TextEncoder().encode(source.text));
  try {
    const k = 1200 / Math.max(picture.width, picture.height, 1);
    const canvas = canvasOf(picture.width * k, picture.height * k);
    const g = canvas.getContext('2d');
    if (g === null) throw new Error('This browser cannot draw a 2D canvas');
    g.drawImage(picture.source, 0, 0, canvas.width, canvas.height);
    return imageContent(await encodeCanvas(canvas));
  } finally {
    picture.close();
  }
}

export const svgTools: readonly Tool[] = [
  {
    name: 'read_svg',
    title: 'Look at an SVG drawing',
    description:
      'Shows an SVG file and its layers: name, type, place and looks of every group, shape and text. Use it when the user gives you an SVG, before import_svg. Names are written as import_svg gives them to the nodes.',
    inputSchema: {
      type: 'object',
      properties: {
        file: FILE,
        asset: ASSET,
        layer: { type: 'string', description: 'Only this layer and what is in it' },
        depth: {
          type: 'integer',
          minimum: 0,
          description: 'Levels of groups to open. Default: all',
        },
        picture: { type: 'boolean', description: 'false: only the list' },
      },
      additionalProperties: false,
    },
    run: async (host, args) => {
      const source = await sourceOf(host, args);
      const drawing = read(source);
      const wanted = args['layer'] as string | undefined;
      const layers = wanted === undefined ? drawing.layers : [findLayer(drawing, wanted)];
      const missing = missingFonts(drawing, projectFonts(host.store.listDocs('asset')));
      const lines = [
        `${source.name}: ${drawing.width}×${drawing.height} px, ${drawing.count === 0 ? 'nothing in it' : summary(drawing)}. Positions are px in the group around them.`,
        ...outline(layers, (args['depth'] as number | undefined) ?? 99),
        ...(missing.length > 0 ? [`Fonts the project does not have: ${missing.join(', ')}`] : []),
        ...drawing.warnings.map((w) => `Not kept: ${w}`),
      ];
      const text = textResult(lines.join('\n'));
      if (args['picture'] === false) return text;
      try {
        return { content: [await pictureOf(source), ...text.content] };
      } catch {
        return text;
      }
    },
  },
  {
    name: 'import_svg',
    title: 'Import SVG layers',
    edits: true,
    description: `Puts an SVG drawing into a screen or component as nodes: its groups become groups with their names, shapes become rect, ellipse and path nodes with their gradients, texts become text nodes, pictures inside it become assets. One edit, one Undo. Then bind, animate and recolor the named parts like any other node.
- Without "layers": the whole drawing in one group. With "layers": only these, each as a node of its own.
- For a part that is used more than once or has its own logic (a gauge, a button), create a component and import its layers there.
- A needle turns around its pivot: set pivotX and pivotY (shares of its box, also outside 0–1) to the hub before you bind rotation.
- An icon that only changes its color is fine as a path; a drawing nobody will animate is lighter as an image (import_asset).`,
    inputSchema: {
      type: 'object',
      properties: {
        file: FILE,
        asset: ASSET,
        text: { type: 'string', description: 'Or the content of an SVG you write yourself' },
        doc: { type: 'string', description: 'Screen or component: id or unique name' },
        parent: { type: 'string', description: 'Group to put it into. Default: the root' },
        layers: {
          type: 'array',
          minItems: 1,
          maxItems: 200,
          items: { type: 'string' },
          description: 'Names of the layers to take. Default: all',
        },
        x: {
          type: 'number',
          description: 'Where its top left corner goes. Default: where the drawing has it',
        },
        y: { type: 'number' },
        width: {
          type: 'number',
          minimum: 1,
          description: 'Width the whole drawing would get; it keeps its shape. Default: its own',
        },
        name: { type: 'string', description: 'Name of the group. Default: the file name' },
      },
      required: ['doc'],
      additionalProperties: false,
    },
    run: async (host, args) => {
      if (host.store.readOnly) throw new ToolError('The project is read-only');
      const source = await sourceOf(host, args);
      const wide = args['width'] as number | undefined;
      const scale = wide === undefined ? 1 : wide / Math.max(read(source).width, 0.001);
      const drawing = read(source, scale);
      if (drawing.count === 0) throw new ToolError(`There is nothing to import in ${source.name}`);
      const doc = resolveDoc(host.store, args['doc'] as string);
      if (doc.kind !== 'screen' && doc.kind !== 'component')
        throw new ToolError('"doc" is a screen or a component');

      const wanted = args['layers'] as string[] | undefined;
      const taken = wanted?.map((w) => findLayer(drawing, w));
      const part: SvgLayers = taken === undefined ? drawing : { ...drawing, layers: taken };
      // Only the pictures that are needed, each once.
      const needed = new Set([...walkLayers(part.layers)].flatMap((l) => l.image ?? []));
      const images: (string | null)[] = [];
      for (const [i, image] of drawing.images.entries())
        images.push(needed.has(i) ? await host.importAsset(image.name, image.bytes) : null);

      const fonts = projectFonts(host.store.listDocs('asset'));
      let n = 0;
      const given = args['name'] as string | undefined;
      const group = svgNodes(
        part,
        layerName(given ?? source.name.replace(/\.svg$/i, '')) || 'drawing',
        {
          // `edit_project` gives nodes without an id a new one.
          newId: () => `n_svg${++n}`,
          taken: collectNodeNames(doc.data as JsonObject),
          images,
          fonts,
        },
      );
      const nodes = taken === undefined ? [group] : (group.children ?? []);
      const [x, y] = [args['x'], args['y']] as (number | undefined)[];
      const left = Math.min(...nodes.map((o) => Number(o.props?.['x'] ?? 0)));
      const top = Math.min(...nodes.map((o) => Number(o.props?.['y'] ?? 0)));
      const strip = (o: JsonValue): JsonValue => {
        const { id: _id, children, ...rest } = o as JsonObject;
        return { ...rest, ...(Array.isArray(children) ? { children: children.map(strip) } : {}) };
      };
      const placed = nodes.map((o): NodeData => {
        const own = o.props ?? {};
        const at = {
          x: Number(own['x'] ?? 0) + (x === undefined ? 0 : x - left),
          y: Number(own['y'] ?? 0) + (y === undefined ? 0 : y - top),
        };
        return { ...o, props: { ...own, ...at } };
      });
      const result = runEdit(
        host,
        [
          {
            op: 'add_nodes',
            doc: doc.id,
            ...(args['parent'] === undefined ? {} : { parent: args['parent'] as string }),
            nodes: placed.map((o) => strip(o as unknown as JsonValue) as JsonObject),
          },
        ],
        `Import ${source.name}`,
        false,
      );
      const missing = missingFonts(part, fonts);
      const notes = [
        `Imported ${taken === undefined ? summary(drawing) : `${nodes.map((o) => o.name).join(', ')} (${summary(part)})`}. Positions are px in the group around them.`,
        ...outline(placed.map(layerOf), 4).slice(0, 80),
        ...(missing.length > 0
          ? [`Fonts the project does not have, so the standard one is used: ${missing.join(', ')}`]
          : []),
        ...drawing.warnings.map((w) => `Not kept: ${w}`),
      ];
      return { ...result, content: [...textResult(notes.join('\n')).content, ...result.content] };
    },
  },
];

/** A node as a line of the outline. */
const layerOf = (node: NodeData): SvgLayer => ({
  type: node.type as SvgLayer['type'],
  name: node.name,
  named: true,
  props: { x: 0, y: 0, ...node.props },
  ...(node.children ? { children: node.children.map(layerOf) } : {}),
});
