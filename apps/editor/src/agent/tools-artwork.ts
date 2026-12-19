/** The tool that makes pictures by rule: maps, covers, skylines, materials (11 § 11.12). */
import { DEFAULT_COLORS, drawPicture, PICTURE_KINDS, type PictureKind } from './artwork/draw';
import { firstTurn, type Point } from './artwork/street-map';
import type { ArgSchema } from './json-args';
import { encodeCanvas } from './render';
import { ToolError, type Tool, type ToolContent } from './tool-types';

const COLOR = /^#[0-9A-Fa-f]{6}([0-9A-Fa-f]{2})?$/;
const SHARE: ArgSchema = { type: 'number', minimum: 0, maximum: 1 };
const MAX_SIDE = 4096;
/** Longest side of the picture Claude gets to see. */
const PREVIEW_SIDE = 1000;

const DEFAULT_CENTER: Readonly<Record<PictureKind, Point>> = {
  map: [0.5, 0.66],
  landscape: [0.62, 0.5],
  skyline: [0.5, 1],
  aurora: [0.5, 0.5],
  rays: [0.5, 0.5],
  dust: [0.5, 0.5],
  brushed: [0.5, 0.5],
  carbon: [0.5, 0.5],
};

function png(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => {
      if (b === null) reject(new Error('The picture could not be encoded'));
      else void b.arrayBuffer().then((a) => resolve(new Uint8Array(a)), reject);
    }, 'image/png'),
  );
}

/** The picture on mid gray (so light and dark parts of a see-through one show), made smaller. */
function preview(canvas: HTMLCanvasElement, seeThrough: boolean): HTMLCanvasElement {
  const k = Math.min(1, PREVIEW_SIDE / Math.max(canvas.width, canvas.height));
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(canvas.width * k));
  out.height = Math.max(1, Math.round(canvas.height * k));
  const g = out.getContext('2d');
  if (g === null) throw new Error('This browser cannot draw a 2D canvas');
  g.fillStyle = seeThrough ? '#05070B' : '#808080';
  g.fillRect(0, 0, out.width, out.height);
  g.drawImage(canvas, 0, 0, out.width, out.height);
  return out;
}

export const artworkTools: readonly Tool[] = [
  {
    name: 'make_picture',
    title: 'Make a picture',
    edits: true,
    description: [
      'Draws a picture by rule and imports it as an image asset, for what nodes cannot draw well. Kinds, with the meaning of "colors" in order:',
      '- map: streets of an invented town seen from above or leaning back ("tilt"). Colors: land, streets, water; streets come out darker than given, so choose them bright. Also returns a route as path data, to lay over it as a glowing path node.',
      '- landscape: sky, sun and hills, for covers and backgrounds. Colors: high sky, low sky, sun, ground.',
      '- skyline: a town at night, transparent background. Colors: houses, windows.',
      '- aurora: veils of light, for covers and ambience. Colors: background, then light from dark to bright.',
      '- rays: streaks of light out of "center", transparent. Colors: any number.',
      '- dust: sparks, transparent. Colors: any number.',
      '- brushed: brushed metal. Colors: dark, bright. - carbon: woven fiber. Colors: the two directions.',
      'With "preview" you only see it and nothing is imported: try another "seed" or colors first. It cannot draw cars, people or things: for a car use add_from_library, for the rest ask the user for a picture or a 3D model.',
    ].join('\n'),
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: [...PICTURE_KINDS] },
        as: { type: 'string', description: 'Name of the asset, e.g. "town-map"' },
        width: { type: 'integer', minimum: 16, maximum: MAX_SIDE },
        height: { type: 'integer', minimum: 16, maximum: MAX_SIDE },
        colors: { type: 'array', items: { type: 'string' }, maxItems: 8 },
        seed: { type: 'integer', minimum: 0, description: 'Another number, another picture' },
        amount: { ...SHARE, description: 'How much detail: side streets, rays, sparks, windows' },
        center: {
          type: 'array',
          items: SHARE,
          minItems: 2,
          maxItems: 2,
          description:
            'Share of width and height: the car on a map, the sun, the middle of the rays',
        },
        tilt: {
          type: 'number',
          minimum: 0,
          maximum: 65,
          description: 'map: 0 from above, 50 for a view ahead. Default: 45',
        },
        turn: { type: 'number', description: 'map: degrees the streets are turned. Default: 30' },
        scale: {
          type: 'number',
          minimum: 0.3,
          maximum: 5,
          description: 'Size of blocks, houses or fibers. Default: 1',
        },
        buildings: { type: 'boolean', description: 'map: houses as 3D blocks' },
        route: {
          type: 'array',
          items: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
          maxItems: 20,
          description:
            'map: corners of the route after the car, [x, y] in px of the picture. Default: an invented one',
        },
        preview: { type: 'boolean', description: 'Only look; import nothing' },
      },
      required: ['kind', 'width', 'height'],
      additionalProperties: false,
    },
    run: async (host, args) => {
      const kind = args['kind'] as PictureKind;
      const look = args['preview'] === true;
      const colors = (args['colors'] as string[] | undefined) ?? [];
      const bad = colors.find((c) => !COLOR.test(c));
      if (bad !== undefined) throw new ToolError(`"${bad}" is no color; use #RRGGBB`);
      const as = ((args['as'] as string | undefined) ?? kind).replace(/\.png$/i, '');
      if (!/^[A-Za-z0-9][A-Za-z0-9 _-]{0,60}$/.test(as))
        throw new ToolError('"as" is a short name of letters, digits, spaces, - and _');
      if (!look && host.store.readOnly) throw new ToolError('The project is read-only');
      const number = (key: string, fallback: number): number =>
        (args[key] as number | undefined) ?? fallback;
      const picture = drawPicture({
        kind,
        width: args['width'] as number,
        height: args['height'] as number,
        colors,
        seed: number('seed', 1),
        amount: number('amount', 0.6),
        center: (args['center'] as Point | undefined) ?? DEFAULT_CENTER[kind],
        tilt: number('tilt', 45),
        turn: number('turn', 30),
        scale: number('scale', 1),
        buildings: args['buildings'] === true,
        through: args['route'] as Point[] | undefined,
      });
      const { width, height } = picture.canvas;
      const seeThrough = kind === 'rays' || kind === 'dust' || kind === 'skyline';
      const shown = await encodeCanvas(preview(picture.canvas, seeThrough));
      const lines: string[] = [];
      if (look) {
        lines.push(
          `Only a preview, ${width}×${height}. Colors: ${(colors.length > 0 ? colors : DEFAULT_COLORS[kind]).join(', ')}. Call again without "preview" to import it.`,
        );
      } else {
        const id = await host.importAsset(`${as}.png`, await png(picture.canvas));
        lines.push(`Imported as ${id}, ${width}×${height}. Show it with an image node.`);
      }
      if (picture.route !== undefined)
        lines.push(
          `Route, from the car on (path node with the size of the picture, viewBox [0, 0, ${width}, ${height}]): ${picture.route}`,
        );
      const turn = picture.route === undefined ? null : firstTurn(picture.route);
      if (turn !== null) lines.push(`Its first turn goes ${turn}; let the turn arrow agree.`);
      const content: ToolContent[] = [
        { type: 'text', text: lines.join('\n') },
        { type: 'image', data: shown.base64, mimeType: shown.mime },
      ];
      return { content };
    },
  },
];
