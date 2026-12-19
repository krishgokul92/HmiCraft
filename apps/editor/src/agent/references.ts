/** Pictures of the reference tools (11 § 11.8): decoding, coordinates, crops and comparisons. */
import type { DeviceProfile } from '@hmicraft/schema';

import { decodePicture } from '../project/svg/picture';
import type { DesignFolder, Reference } from './design-folder';
import {
  cutOut,
  difference,
  differenceMap,
  type Box,
  type Difference,
  type Pixels,
} from './pixels';
import { MAX_IMAGE_SIDE, encodeCanvas, type AgentImage } from './render';
import { ToolError } from './tool-types';

/** A picture's shape fits the display when the two differ by less than this. */
const SAME_SHAPE = 0.02;
const MAX_ENLARGE = 4;

/** A decoded reference and how its pixels lie on the display. */
export interface Placed {
  reference: Reference;
  canvas: HTMLCanvasElement;
  pixels: Pixels;
  /** The part of the picture that shows the screen, in its own pixels. */
  area: Box;
  /** Size of that part in the coordinates the tools speak: the display's, or the picture's. */
  width: number;
  height: number;
  /** The coordinates are the display's. */
  onDisplay: boolean;
}

let cache: { key: string; canvas: HTMLCanvasElement; pixels: Pixels } | null = null;

function context(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const g = canvas.getContext('2d', { willReadFrequently: true });
  if (g === null) throw new Error('This browser cannot draw a 2D canvas');
  return g;
}

export function canvasOf(width: number, height: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(width));
  c.height = Math.max(1, Math.round(height));
  return c;
}

export function pixelsOf(canvas: HTMLCanvasElement): Pixels {
  const { data, width, height } = context(canvas).getImageData(0, 0, canvas.width, canvas.height);
  return { data, width, height };
}

/** How a picture lies on a display. Pure, so it can be tested without pictures. */
export function place(
  reference: Reference,
  device: Pick<DeviceProfile, 'width' | 'height'>,
  area: Box | undefined,
): Omit<Placed, 'canvas' | 'pixels'> {
  if (area !== undefined) {
    const { x, y, width, height } = area;
    if (
      !(width >= 8 && height >= 8) ||
      x < 0 ||
      y < 0 ||
      x + width > reference.width + 1 ||
      y + height > reference.height + 1
    )
      throw new ToolError(
        `"area" is [x, y, width, height] inside the picture, which is ${reference.width}×${reference.height}`,
      );
    return { reference, area, width: device.width, height: device.height, onDisplay: true };
  }
  const whole = { x: 0, y: 0, width: reference.width, height: reference.height };
  const shape = reference.width / reference.height / (device.width / device.height);
  return Math.abs(shape - 1) < SAME_SHAPE
    ? { reference, area: whole, width: device.width, height: device.height, onDisplay: true }
    : {
        reference,
        area: whole,
        width: reference.width,
        height: reference.height,
        onDisplay: false,
      };
}

/** Finds a reference by its name, or the only one there is. */
export async function findReference(
  folder: DesignFolder,
  name: string | undefined,
): Promise<Reference> {
  const all = await folder.references();
  if (all.length === 0)
    throw new ToolError(
      'There is no reference picture. The user can add one in the Claude panel or put it into design/references/.',
    );
  if (name === undefined && all.length === 1) return all[0]!;
  const wanted = name?.replace(/^design\/references\//, '').toLowerCase();
  const hit =
    wanted === undefined
      ? undefined
      : (all.find((r) => r.name.toLowerCase() === wanted) ??
        all.find((r) => r.name.toLowerCase().startsWith(`${wanted}.`)));
  if (hit === undefined)
    throw new ToolError(
      `${name === undefined ? 'Give "name"' : `No reference "${name}"`}. References: ${all.map((r) => r.name).join(', ')}`,
    );
  return hit;
}

export async function loadReference(
  folder: DesignFolder,
  reference: Reference,
  device: Pick<DeviceProfile, 'width' | 'height'>,
  area: Box | undefined,
): Promise<Placed> {
  const placed = place(reference, device, area);
  const bytes = await folder.readReference(reference.name);
  const key = `${reference.name}:${bytes.length}:${bytes[bytes.length >> 1] ?? 0}`;
  if (cache?.key !== key) {
    const picture = await decodePicture(bytes).catch(() => {
      throw new ToolError(`${reference.name} cannot be read as a picture`);
    });
    // The size the reference is listed with: an SVG's own size can have fractions.
    const canvas = canvasOf(reference.width, reference.height);
    context(canvas).drawImage(picture.source, 0, 0, canvas.width, canvas.height);
    picture.close();
    cache = { key, canvas, pixels: pixelsOf(canvas) };
  }
  return { ...placed, canvas: cache.canvas, pixels: cache.pixels };
}

/** A point in the tools' coordinates, in pixels of the picture. */
export function toPicture(
  p: Omit<Placed, 'canvas' | 'pixels'>,
  x: number,
  y: number,
): [number, number] {
  return [p.area.x + (x * p.area.width) / p.width, p.area.y + (y * p.area.height) / p.height];
}

export function boxToPicture(p: Omit<Placed, 'canvas' | 'pixels'>, b: Box): Box {
  const [x, y] = toPicture(p, b.x, b.y);
  return {
    x,
    y,
    width: (b.width * p.area.width) / p.width,
    height: (b.height * p.area.height) / p.height,
  };
}

export function boxFromPicture(p: Omit<Placed, 'canvas' | 'pixels'>, b: Box): Box {
  return {
    x: ((b.x - p.area.x) * p.width) / p.area.width,
    y: ((b.y - p.area.y) * p.height) / p.area.height,
    width: (b.width * p.width) / p.area.width,
    height: (b.height * p.height) / p.area.height,
  };
}

/** A round step that gives a picture of this length about eight lines. */
export function gridStep(length: number): number {
  const raw = length / 8;
  const power = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 5, 10].map((k) => k * power).find((s) => s >= raw) ?? raw;
}

/** A region of the reference, enlarged, with grid lines labelled in the tools' coordinates. */
export async function cropImage(p: Placed, region: Box, grid: boolean): Promise<AgentImage> {
  const source = boxToPicture(p, region);
  const scale = Math.min(MAX_ENLARGE, MAX_IMAGE_SIDE / Math.max(source.width, source.height));
  const out = canvasOf(source.width * scale, source.height * scale);
  const g = context(out);
  g.imageSmoothingQuality = 'high';
  g.drawImage(
    p.canvas,
    source.x,
    source.y,
    source.width,
    source.height,
    0,
    0,
    out.width,
    out.height,
  );
  if (grid) {
    const kx = out.width / region.width;
    const ky = out.height / region.height;
    const step = gridStep(Math.max(region.width, region.height));
    g.font = '600 15px sans-serif';
    g.textBaseline = 'top';
    const line = (x0: number, y0: number, x1: number, y1: number): void => {
      for (const [color, width] of [
        ['#000000A0', 3],
        ['#FF40C0', 1],
      ] as const) {
        g.strokeStyle = color;
        g.lineWidth = width;
        g.beginPath();
        g.moveTo(x0, y0);
        g.lineTo(x1, y1);
        g.stroke();
      }
    };
    const label = (text: string, x: number, y: number): void => {
      g.fillStyle = '#000000C0';
      g.fillRect(x, y, g.measureText(text).width + 6, 18);
      g.fillStyle = '#FF80D8';
      g.fillText(text, x + 3, y + 2);
    };
    const ticks = (from: number, length: number): number[] => {
      const list: number[] = [];
      for (let v = Math.ceil(from / step) * step; v < from + length; v += step) list.push(v);
      return list;
    };
    for (const v of ticks(region.x, region.width))
      line((v - region.x) * kx, 0, (v - region.x) * kx, out.height);
    for (const v of ticks(region.y, region.height))
      line(0, (v - region.y) * ky, out.width, (v - region.y) * ky);
    const text = (v: number): string => String(Math.round(v * 100) / 100);
    for (const v of ticks(region.x, region.width)) label(text(v), (v - region.x) * kx + 2, 0);
    for (const v of ticks(region.y, region.height)) label(text(v), 0, (v - region.y) * ky + 2);
  }
  return encodeCanvas(out);
}

export interface Comparison {
  image: AgentImage;
  result: Difference;
}

/**
 * Reference, screen and difference map in one picture: below each other for wide regions, side by
 * side for tall ones. `screen` shows the region at one canvas px per design px.
 */
export async function compareImages(
  p: Placed,
  screen: HTMLCanvasElement,
  region: Box,
): Promise<Comparison> {
  const { width, height } = screen;
  const reference = canvasOf(width, height);
  const source = boxToPicture(p, region);
  const g = context(reference);
  g.imageSmoothingQuality = 'high';
  g.drawImage(p.canvas, source.x, source.y, source.width, source.height, 0, 0, width, height);
  const a = pixelsOf(reference);
  const b = pixelsOf(screen);
  const map = canvasOf(width, height);
  const m = differenceMap(a, b);
  context(map).putImageData(
    new ImageData(m.data as Uint8ClampedArray<ArrayBuffer>, width, height),
    0,
    0,
  );

  const gap = 6;
  const across = height > width;
  const full = across ? [width * 3 + gap * 2, height] : [width, height * 3 + gap * 2];
  const scale = Math.min(1.5, MAX_IMAGE_SIDE / Math.max(...full));
  const sheet = canvasOf(full[0]! * scale, full[1]! * scale);
  const s = context(sheet);
  s.imageSmoothingQuality = 'high';
  s.fillStyle = '#FF40C0';
  s.fillRect(0, 0, sheet.width, sheet.height);
  [reference, screen, map].forEach((c, i) => {
    const offset = i * ((across ? width : height) + gap) * scale;
    s.drawImage(c, across ? offset : 0, across ? 0 : offset, width * scale, height * scale);
  });
  return {
    image: await encodeCanvas(sheet),
    result: difference(a, b, Math.max(8, Math.max(width, height) / 130)),
  };
}

/** A region of the reference at its own resolution as a PNG file. */
export async function cutPicture(
  p: Placed,
  region: Box,
  background: 'keep' | 'remove',
): Promise<{ bytes: Uint8Array; width: number; height: number }> {
  const source = boxToPicture(p, region);
  const [x0, y0] = [Math.round(source.x), Math.round(source.y)];
  const out = canvasOf(
    Math.round(source.x + source.width) - x0,
    Math.round(source.y + source.height) - y0,
  );
  const g = context(out);
  g.drawImage(p.canvas, -x0, -y0);
  if (background === 'remove') {
    const cut = cutOut(pixelsOf(out));
    g.putImageData(
      new ImageData(cut.data as Uint8ClampedArray<ArrayBuffer>, cut.width, cut.height),
      0,
      0,
    );
  }
  const blob = await new Promise<Blob | null>((done) => out.toBlob(done, 'image/png'));
  if (blob === null) throw new Error('The picture could not be encoded');
  return { bytes: new Uint8Array(await blob.arrayBuffer()), width: out.width, height: out.height };
}
