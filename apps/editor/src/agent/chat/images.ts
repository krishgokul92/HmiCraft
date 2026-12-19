/** Pictures the user adds to a message: scaled to what Claude can use and re-encoded. */
import { decodePicture, type Picture } from '../../project/svg/picture';
import type { ChatImage } from './engine';

export const MAX_IMAGES = 8;
/** An SVG is drawn at least this large, so that Claude sees its details. */
const SVG_SIDE = 1200;
/** Longest side, in px. Claude sees up to 2,576; a chat with many pictures allows less detail. */
const MAX_SIDE = 2000;
/** Above this, a picture is sent as JPEG. The API takes 10 MB of base64. */
const MAX_PNG = 3_000_000;

export interface AddedImage extends ChatImage {
  name: string;
  /** The file as it was added. */
  original: Uint8Array;
  /** For the preview in the panel. */
  url: string;
}

export function scaledSize(width: number, height: number, vector = false): [number, number] {
  const side = Math.max(width, height, 1);
  const k = Math.min(vector ? Math.max(1, SVG_SIDE / side) : 1, MAX_SIDE / side);
  return [Math.max(1, Math.round(width * k)), Math.max(1, Math.round(height * k))];
}

/** Reads a picture file; throws in plain words when it is none. */
export async function readImage(file: File): Promise<AddedImage> {
  const original = new Uint8Array(await file.arrayBuffer());
  let picture: Picture;
  try {
    picture = await decodePicture(original);
  } catch {
    throw new Error(`${file.name || 'This file'} is not a picture HmiCraft can read.`);
  }
  try {
    const [width, height] = scaledSize(picture.width, picture.height, picture.vector);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const g = canvas.getContext('2d');
    if (g === null) throw new Error('The picture could not be prepared.');
    g.drawImage(picture.source, 0, 0, width, height);
    const encode = (mime: ChatImage['mime']): AddedImage => {
      // JPEG has no transparency; white is what a viewer would show behind it.
      if (mime === 'image/jpeg') {
        g.globalCompositeOperation = 'destination-over';
        g.fillStyle = '#FFFFFF';
        g.fillRect(0, 0, width, height);
      }
      const url = canvas.toDataURL(mime, 0.9);
      const base64 = url.slice(url.indexOf(',') + 1);
      return picture.vector || /^image\/(png|jpeg|webp)$/.test(file.type)
        ? { mime, url, base64, name: fileName(file), original }
        : // The tools read PNG, JPEG, WebP and SVG; other formats are stored as they are sent.
          { mime, url, base64, name: converted(file, mime), original: bytesOf(base64) };
    };
    const png = encode('image/png');
    return png.base64.length <= MAX_PNG ? png : encode('image/jpeg');
  } finally {
    picture.close();
  }
}

const converted = (file: File, mime: ChatImage['mime']): string =>
  `${file.name.replace(/\.[^.]*$/, '') || 'picture'}.${mime === 'image/png' ? 'png' : 'jpg'}`;

const bytesOf = (base64: string): Uint8Array =>
  Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

/** Pasted pictures are all called "image.png"; give them a name of their own. */
function fileName(file: File): string {
  const type = /^image\/(png|jpeg|webp|svg)/.exec(file.type)?.[1];
  const ext = type === 'jpeg' ? 'jpg' : (type ?? 'png');
  return file.name === '' || /^image\.\w+$/i.test(file.name) ? `picture.${ext}` : file.name;
}

/** The pictures in a paste or a drop. */
export function imageFiles(data: DataTransfer | null): File[] {
  return [...(data?.files ?? [])].filter(
    (f) => f.type.startsWith('image/') || /\.svg$/i.test(f.name),
  );
}
