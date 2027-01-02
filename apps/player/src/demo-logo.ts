/** The client's logo in a client demo (07 § 7.25). */
import type { DemoList } from './demo-panel';

/** Logos whose ground is known, by their data URL. */
const plates = new Map<string, boolean>();

/** A dark logo without a ground of its own cannot be seen on the dark bar: it gets a light plate. */
export function needsPlate(rgba: ArrayLike<number>): boolean {
  let [light, solid] = [0, 0];
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    const a = rgba[i + 3]! / 255;
    light += ((0.2126 * rgba[i]! + 0.7152 * rgba[i + 1]! + 0.0722 * rgba[i + 2]!) / 255) * a;
    solid += a;
  }
  // A picture that fills its box brings its own ground. One that cannot be read: to be safe.
  if (solid > (rgba.length / 4) * 0.98) return false;
  return solid === 0 || light / solid < 0.5;
}

/** Whether `img`, which is loaded, needs the plate. */
function measure(img: HTMLImageElement): boolean {
  const canvas = img.ownerDocument.createElement('canvas');
  const size = 48;
  canvas.width = size;
  canvas.height = size;
  const paint = canvas.getContext('2d', { willReadFrequently: true });
  if (paint === null) return true;
  try {
    paint.drawImage(img, 0, 0, size, size);
    return needsPlate(paint.getImageData(0, 0, size, size).data);
  } catch {
    return true;
  }
}

/** The logo, with its plate as soon as it is known whether it needs one. */
export function logoImage(doc: Document, src: string): HTMLImageElement {
  const img = doc.createElement('img');
  img.alt = '';
  const show = (): void => {
    const plate = plates.get(src) ?? measure(img);
    plates.set(src, plate);
    img.className = plate ? 'plate' : '';
  };
  img.addEventListener('load', show);
  img.src = src;
  return img;
}

/** The logo for the result of the demo. */
export function logoOf(list: DemoList): { src: string; plate: boolean } | null {
  return list.logo === undefined ? null : { src: list.logo, plate: plates.get(list.logo) ?? true };
}
