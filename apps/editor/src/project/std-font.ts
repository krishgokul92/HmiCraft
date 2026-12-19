/**
 * Copies the bundled Inter font (07 § 7.2: every template includes it) into a project folder.
 * Best effort: without it, text falls back to the system font and nothing else breaks.
 */
import { STD_FONT_PATH } from '@hmicraft/std-library';
import interUrl from '@hmicraft/std-library/assets/fonts/InterVariable.woff2?url';

import { joinPath } from '../platform/paths';
import type { PlatformServices } from '../platform/types';

export async function installStdFont(
  platform: PlatformServices,
  projectRoot: string,
): Promise<boolean> {
  try {
    const res = await fetch(interUrl);
    if (!res.ok) return false;
    const bytes = new Uint8Array(await res.arrayBuffer());
    await platform.fs.writeBinaryAtomic(joinPath(projectRoot, STD_FONT_PATH), bytes);
    return true;
  } catch {
    return false;
  }
}
