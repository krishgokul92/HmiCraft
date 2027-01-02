/**
 * The client's logo for the client demo (07 § 7.25): a picture in `design/client/` of the project
 * folder. It is no asset of the project, so nothing of it goes into a vehicle.
 */
import { basename, joinPath } from '../platform/paths';
import type { PlatformServices } from '../platform/types';
import { ASSET_MIME } from '../project/asset-bytes';

export const LOGO_FOLDER = 'design/client';
const EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'svg'];
/** It travels inside the demo and inside every result. */
const MOST_BYTES = 2 * 1024 * 1024;

const extensionOf = (name: string): string => /\.(\w+)$/.exec(name)?.[1]?.toLowerCase() ?? '';

/** `My Logo (2).PNG` as a file name that works everywhere. */
export function logoFileName(name: string): string {
  const stem = basename(name)
    .replace(/\.\w+$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `${stem === '' ? 'logo' : stem}.${extensionOf(name)}`;
}

/** True for a file that the schema allows: nothing outside the folder is ever read. */
const isLogoFile = (file: string): boolean =>
  new RegExp(`^${LOGO_FOLDER}/[a-z0-9-]+\\.(${EXTENSIONS.join('|')})$`).test(file);

/** The logo as a data URL; null if it is not in the project folder. */
export async function readLogo(
  platform: PlatformServices,
  root: string,
  file: string,
): Promise<string | null> {
  if (!isLogoFile(file)) return null;
  const bytes = await platform.fs.readBinary(joinPath(root, file)).catch(() => null);
  if (bytes === null) return null;
  const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], {
    type: ASSET_MIME[extensionOf(file)] ?? '',
  });
  return new Promise((done) => {
    const reader = new FileReader();
    reader.onload = () => done(reader.result as string);
    reader.onerror = () => done(null);
    reader.readAsDataURL(blob);
  });
}

/**
 * Asks for a picture and puts it into the project folder, never in place of another one. Null if
 * nothing was chosen.
 */
export async function chooseLogo(platform: PlatformServices, root: string): Promise<string | null> {
  const [picked] = await platform.dialogs.pickFiles([{ name: 'Picture', extensions: EXTENSIONS }]);
  if (picked === undefined) return null;
  if (!EXTENSIONS.includes(extensionOf(picked)))
    throw new Error(`A logo is a picture: ${EXTENSIONS.join(', ')}`);
  const bytes = await platform.fs.readBinary(picked);
  if (bytes.length > MOST_BYTES)
    throw new Error(`${basename(picked)} is larger than ${MOST_BYTES / 1048576} MB`);
  const name = logoFileName(picked);
  for (let n = 1; ; n++) {
    const file = `${LOGO_FOLDER}/${n === 1 ? name : name.replace(/(\.\w+)$/, `-${n}$1`)}`;
    const there = await platform.fs.readBinary(joinPath(root, file)).catch(() => null);
    if (there === null) {
      await platform.fs.writeBinaryAtomic(joinPath(root, file), bytes);
      return file;
    }
    if (there.length === bytes.length && there.every((b, i) => b === bytes[i])) return file;
  }
}
