/** Tools for reference pictures and for what Claude remembers (11 § 11.8, § 11.9). */
import { isJsonObject, type JsonObject, type JsonValue } from '@hmicraft/model';

import { resolveDoc } from './edits';
import type { ArgSchema } from './json-args';
import { BRIEF_SECTIONS, changeNote } from './memory';
import {
  colorAt,
  contentBox,
  hex,
  palette,
  scanLine,
  shift,
  type Box,
  type Run,
  type Spot,
} from './pixels';
import {
  boxFromPicture,
  boxToPicture,
  compareImages,
  cropImage,
  cutPicture,
  findReference,
  loadReference,
  toPicture,
  type Placed,
} from './references';
import { drawRegion } from './render';
import { ToolError, nameOf, textResult, type AgentHost, type Tool } from './tool-types';
import { LOOK, imageContent, lookOf } from './tools-view';

const NUMBER: ArgSchema = { type: 'number' };
const POINT: ArgSchema = { type: 'array', items: NUMBER, minItems: 2, maxItems: 2 };
const BOX: ArgSchema = { type: 'array', items: NUMBER, minItems: 4, maxItems: 4 };

const NAME: ArgSchema = {
  type: 'string',
  description: 'File name in design/references/; not needed when there is only one',
};
const AREA: ArgSchema = {
  ...BOX,
  description:
    'Part of the picture that shows the screen, [x, y, width, height] in pixels of the picture. Only when the picture has another shape than the display or shows more than the screen.',
};

const round = (n: number): number => Math.round(n * 10) / 10;

function boxOf(v: unknown, what: string): Box | undefined {
  if (v === undefined) return undefined;
  const [x, y, width, height] = v as [number, number, number, number];
  if (!(width > 0 && height > 0))
    throw new ToolError(`"${what}" needs a width and a height above 0`);
  return { x, y, width, height };
}

async function placed(host: AgentHost, args: Record<string, unknown>): Promise<Placed> {
  const reference = await findReference(host.design, args['name'] as string | undefined);
  const { device = host.device() } = lookOf(host, args);
  return loadReference(host.design, reference, device, boxOf(args['area'], 'area'));
}

/** Says what the coordinates are; everything else depends on that. */
function frameLine(p: Placed): string {
  const { name, width, height } = p.reference;
  return p.onDisplay
    ? `${name} (${width}×${height}). Positions are design px of the display, ${p.width}×${p.height}.`
    : `${name}. Positions are pixels of the picture, ${width}×${height}: it has another shape than the display. Give "area" to work in the display's px.`;
}

function regionOf(p: Placed, v: unknown): Box {
  const region = boxOf(v, 'region') ?? { x: 0, y: 0, width: p.width, height: p.height };
  const x = Math.max(0, region.x);
  const y = Math.max(0, region.y);
  const width = Math.min(p.width, region.x + region.width) - x;
  const height = Math.min(p.height, region.y + region.height) - y;
  if (width < 1 || height < 1)
    throw new ToolError(`"region" lies outside the picture, which is ${p.width}×${p.height} here`);
  return { x, y, width, height };
}

/** One place of a comparison, with what to change where that can be told. */
function spotText(s: Spot, region: Box): string {
  const at = (b: Box): string => boxText({ ...b, x: b.x + region.x, y: b.y + region.y });
  const share = `${Math.max(1, Math.round(s.changed * 100))} % of its pixels differ`;
  if (s.reference === null || s.actual === null) return `  ${at(s.box)}: ${share}`;
  const [dx, dy, dw, dh] = shift(s.reference, s.actual);
  const change = (
    [
      [dx, 'right', 'left'],
      [dy, 'down', 'up'],
      [dw, 'wider', 'narrower'],
      [dh, 'taller', 'lower'],
    ] as const
  ).flatMap(([px, more, less]) => (px === 0 ? [] : [`${Math.abs(px)} px ${px > 0 ? more : less}`]));
  return `  ${at(s.actual)}: ${
    change.length === 0
      ? `right place and size, but ${share}: look at color, weight and content`
      : `should be ${change.join(', ')}`
  }`;
}

const boxText = (b: Box): string =>
  `x ${round(b.x)}, y ${round(b.y)}, width ${round(b.width)}, height ${round(b.height)}`;

function runsText(runs: readonly Run[], at: (t: number) => string): string {
  const shown = runs.slice(0, 60).map((r) => {
    const start = hex(r.start);
    const end = hex(r.end);
    return `  ${at(r.from)} to ${at(r.to)}: ${start === end ? start : `${start} → ${end}`}`;
  });
  return `${shown.join('\n')}${runs.length > 60 ? `\n  … ${runs.length - 60} more; take a shorter line` : ''}`;
}

export const designTools: readonly Tool[] = [
  {
    name: 'view_reference',
    title: 'Look at the reference',
    description:
      'Shows a reference picture (design/references/) the user wants you to follow, or a region of it enlarged up to 4×. "grid" draws labelled lines to read positions by. Look at the whole picture first, then at every part you are going to build.',
    inputSchema: {
      type: 'object',
      properties: {
        name: NAME,
        region: { ...BOX, description: 'Part to enlarge: [x, y, width, height]' },
        grid: { type: 'boolean', description: 'Draw a grid with coordinates' },
        area: AREA,
        device: LOOK['device']!,
      },
      additionalProperties: false,
    },
    run: async (host, args) => {
      const p = await placed(host, args);
      const region = regionOf(p, args['region']);
      const image = await cropImage(p, region, args['grid'] === true);
      return {
        content: [
          imageContent(image),
          { type: 'text', text: `${frameLine(p)} This shows ${boxText(region)}.` },
        ],
      };
    },
  },
  {
    name: 'measure_reference',
    title: 'Measure the reference',
    description:
      'Exact colors and positions from a reference picture; never estimate them by eye. "lines": where each color starts and ends along a line, e.g. across a card to get its edges, across a bar to get its length. "points": the color at points. "regions": for each, its main colors and the box around its content, e.g. the exact box of a text or an icon you enclose loosely. Put everything you want to know into one call.',
    inputSchema: {
      type: 'object',
      properties: {
        name: NAME,
        points: { type: 'array', items: POINT, maxItems: 40, description: '[[x, y], …]' },
        lines: {
          type: 'array',
          items: BOX,
          maxItems: 12,
          description: '[[x1, y1, x2, y2], …], usually horizontal or vertical',
        },
        regions: {
          type: 'array',
          items: BOX,
          maxItems: 40,
          description: '[[x, y, width, height], …]',
        },
        area: AREA,
        device: LOOK['device']!,
      },
      additionalProperties: false,
    },
    run: async (host, args) => {
      const points = (args['points'] ?? []) as [number, number][];
      const lines = (args['lines'] ?? []) as [number, number, number, number][];
      const regions = (args['regions'] ?? []) as [number, number, number, number][];
      if (points.length === 0 && lines.length === 0 && regions.length === 0)
        throw new ToolError('Give "points", "lines" or "regions"');
      const p = await placed(host, args);
      const out = [frameLine(p)];
      for (const [x, y] of points) {
        const [px, py] = toPicture(p, x, y);
        out.push(`[${x}, ${y}]: ${hex(colorAt(p.pixels, px, py))}`);
      }
      for (const [x1, y1, x2, y2] of lines) {
        const from = toPicture(p, x1, y1);
        const to = toPicture(p, x2, y2);
        const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
        if (length < 1)
          throw new ToolError(`The line [${[x1, y1, x2, y2].join(', ')}] has no length`);
        const at = (t: number): string => {
          const k = t / length;
          const x = round(x1 + (x2 - x1) * k);
          const y = round(y1 + (y2 - y1) * k);
          return y1 === y2 ? `x ${x}` : x1 === x2 ? `y ${y}` : `[${x}, ${y}]`;
        };
        out.push(
          `Line [${x1}, ${y1}] to [${x2}, ${y2}]:`,
          runsText(scanLine(p.pixels, from, to), at),
        );
      }
      for (const r of regions) {
        const region = regionOf(p, r);
        const inner = boxToPicture(p, region);
        const content = contentBox(p.pixels, inner);
        out.push(
          `Region ${boxText(region)}:`,
          `  Colors: ${palette(p.pixels, inner)
            .filter((s) => s.share >= 0.002)
            .map((s) => `${hex(s.color)} ${Math.round(s.share * 1000) / 10} %`)
            .join(', ')}`,
          content === null
            ? '  Nothing but background.'
            : `  Content: ${boxText(boxFromPicture(p, content))}`,
        );
      }
      return textResult(out.join('\n'));
    },
  },
  {
    name: 'compare_reference',
    title: 'Compare with the reference',
    description:
      'Draws a screen and puts it below the reference, with a map of the differences (red) at the bottom, a score, and for each place that differs how far to move or resize it. Show the screen as the picture does: give the same values in "data", the same states and theme. Compare after each larger step, fix what is worst, and compare "region" by region until only differences you want are left.',
    inputSchema: {
      type: 'object',
      properties: {
        name: NAME,
        doc: { type: 'string', description: 'The screen. Default: the open one.' },
        region: { ...BOX, description: 'Compare only this part, enlarged: [x, y, width, height]' },
        states: {
          type: 'object',
          additionalProperties: { type: 'string' },
          description: 'State group → state',
        },
        data: { type: 'object', description: 'Values to show, e.g. {"data.vehicle.speed": 88}' },
        area: AREA,
        ...LOOK,
      },
      additionalProperties: false,
    },
    run: async (host, args) => {
      const ref = (args['doc'] as string | undefined) ?? host.view().activeDocId;
      if (ref === null) throw new ToolError('No document is open; give "doc"');
      const doc = resolveDoc(host.store, ref);
      if (doc.kind !== 'screen')
        throw new ToolError(`${doc.id} is no screen; compare whole screens`);
      const p = await placed(host, args);
      if (!p.onDisplay) throw new ToolError(`${frameLine(p)} A comparison needs "area".`);
      const region = regionOf(p, args['region']);
      const { canvas, warnings } = await drawRegion(
        host,
        {
          docId: doc.id,
          ...lookOf(host, args),
          ...(isJsonObject(args['states'] as JsonValue)
            ? { states: args['states'] as Record<string, string> }
            : {}),
          ...(isJsonObject(args['data'] as JsonValue) ? { data: args['data'] as JsonObject } : {}),
        },
        region,
      );
      const { image, result } = await compareImages(p, canvas, region);
      const wide = region.width >= region.height;
      const real = result.spots.filter((s) => !s.edgesOnly);
      const smooth = result.spots.length - real.length;
      return {
        content: [
          imageContent(image),
          {
            type: 'text',
            text: [
              `${nameOf(doc.data as JsonObject)} against ${p.reference.name}, ${boxText(region)}. ${wide ? 'From the top' : 'From the left'}: reference, screen, difference.`,
              `Score ${result.score.toFixed(1)} of 100; ${(result.changed * 100).toFixed(1)} % of the pixels look different.`,
              ...(real.length > 0
                ? [
                    `What differs, largest first${real.length > 12 ? ` (12 of ${real.length})` : ''}:`,
                    ...real.slice(0, 12).map((s) => spotText(s, region)),
                  ]
                : ['Nothing is in another place or has another size or color.']),
              ...(smooth > 0
                ? [
                    `${smooth} more place${smooth === 1 ? ' differs' : 's differ'} only in how edges are smoothed; leave them.`,
                  ]
                : []),
              ...warnings.slice(0, 10),
            ].join('\n'),
          },
        ],
      };
    },
  },
  {
    name: 'picture_from_reference',
    title: 'Cut a picture from the reference',
    edits: true,
    description:
      'Cuts a region out of a reference picture and imports it as an image asset. Only for what cannot be drawn: photos, renderings, logos, map backgrounds. Never for texts, icons, gauges, buttons or panels: build those from nodes, so they stay sharp and can change. "background": "remove" makes a plain background transparent.',
    inputSchema: {
      type: 'object',
      properties: {
        name: NAME,
        region: { ...BOX, description: '[x, y, width, height]' },
        as: { type: 'string', description: 'Name of the asset, e.g. "car-top-view"' },
        background: { type: 'string', enum: ['keep', 'remove'], description: 'Default: keep' },
        area: AREA,
        device: LOOK['device']!,
      },
      required: ['region', 'as'],
      additionalProperties: false,
    },
    run: async (host, args) => {
      if (host.store.readOnly) throw new ToolError('The project is read-only');
      const as = (args['as'] as string).replace(/\.png$/i, '');
      if (!/^[A-Za-z0-9][A-Za-z0-9 _-]{0,60}$/.test(as))
        throw new ToolError('"as" is a short name of letters, digits, spaces, - and _');
      const p = await placed(host, args);
      const region = regionOf(p, args['region']);
      const cut = await cutPicture(p, region, args['background'] === 'remove' ? 'remove' : 'keep');
      const id = await host.importAsset(`${as}.png`, cut.bytes);
      return textResult(
        `Imported as ${id}, ${cut.width}×${cut.height}. Show it with an image node at ${boxText(region)}.`,
      );
    },
  },
  {
    name: 'remember',
    title: 'Remember',
    edits: true,
    description: `Keeps a note for later chats. "project": the design brief (design/brief.md), for what the user decided about this design and why; sections ${BRIEF_SECTIONS.map((s) => `"${s}"`).join(', ')}, or your own. "user": wishes that hold in every project of this user. One short sentence per note. Not for what the project's documents already say, for passing details, or for keys, passwords and personal data. "replaces" takes a part of an old note that no longer holds; with an empty note, the old one is removed.`,
    inputSchema: {
      type: 'object',
      properties: {
        about: { type: 'string', enum: ['project', 'user'] },
        section: { type: 'string', description: 'Default: "Decisions"' },
        note: { type: 'string', description: 'The note; "" to only remove one' },
        replaces: { type: 'string', description: 'A part of the old note, unique in the text' },
      },
      required: ['about', 'note'],
      additionalProperties: false,
    },
    run: async (host, args) => {
      const about = args['about'] as 'project' | 'user';
      const change = {
        section:
          (args['section'] as string | undefined) ?? (about === 'user' ? 'Wishes' : 'Decisions'),
        note: args['note'] as string,
        replaces: args['replaces'] as string | undefined,
      };
      if (about === 'user') {
        host.userNotes.write(changeNote(host.userNotes.read(), change, 'user'));
        return textResult('Noted for every project of this user.');
      }
      if (host.store.readOnly) throw new ToolError('The project is read-only');
      await host.design.writeBrief(changeNote(await host.design.brief(), change, 'project'));
      return textResult('Noted in design/brief.md.');
    },
  },
];
