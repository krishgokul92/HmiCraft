/**
 * The bundled default font (02 § 2.11, 07 § 7.2): Inter 4.1 by The Inter Project Authors,
 * SIL Open Font License 1.1 (see `assets/fonts/Inter-OFL.txt`). The binary lives in
 * `packages/std-library/assets/fonts/InterVariable.woff2`; hosts copy it into new projects.
 */
import type { JsonObject } from './json';

/** Where the font file goes in a project. */
export const STD_FONT_PATH = 'assets/fonts/InterVariable.woff2';

/** The font's asset meta document (written next to the file as `<file>.meta.json`). */
export function stdFontMeta(): JsonObject {
  return {
    format: 'hmicraft.asset',
    formatVersion: 1,
    id: 'ast_stdInter',
    kind: 'font',
    family: 'Inter',
    weight: [100, 900],
    style: 'normal',
  };
}
