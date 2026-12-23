/**
 * The reference frames of a kit's check (Docs/plans/deployment-and-can.md § 3.5): one for every
 * screen of the project, and how much a frame may differ on another system.
 */
import { isDeviceName, type JsonObject, type JsonValue } from '@hmicraft/model';

import { cName } from './contract';

export interface KitFrame {
  /** The screen's id; the picture's name comes from `title`. */
  screen: string;
  title: string;
  width: number;
  height: number;
  /** The screen shows a 3D view: graphics chips draw the edges of 3D models differently. */
  view3d?: boolean;
}

/** `time.now` of the reference frames: 15 January 2026, 09:41 UTC (as the golden pictures). */
const KIT_CLOCK_MS = Date.UTC(2026, 0, 15, 9, 41, 0);
/** Logic steps before a reference frame: 1.5 s at 60 frames a second. */
const KIT_FRAME_STEPS = 90;

/**
 * Pixels of a square of 16 × 16 that may differ, and by how much. Measured on 112 frames of our
 * templates, demos and test projects with the graphics chips of two makers: in 2D no pixel was
 * more than 16 of 255 apart; in 3D up to 6 pixels of a square were more than 32 apart, and one
 * more than 64 (with a browser's software graphics up to 23 and 18: lines of single pixels along
 * a car's edges). Against that, of 1,945 visible changes to 17 designs (an element taken away, a
 * digit changed) the limit of 2D finds every digit and all but seven thin lines; the limit of 3D
 * finds 87 %, and lets thin lines and the digits of very small labels pass.
 */
const SQUARE_2D = { size: 16, step: 32, pixels: 12 };
const SQUARE_3D = { size: 16, step: 64, pixels: 32 };

/** What a person does; everything else may happen by itself before a frame is drawn. */
const GESTURES: ReadonlySet<string> = new Set([
  ...['press', 'release', 'click', 'longPress', 'cancel', 'hoverEnter', 'hoverLeave', 'swipe'],
  ...['dragStart', 'drag', 'dragEnd', 'valueChanged', 'scroll', 'scrollEnd'],
  ...['focusIn', 'focusOut', 'keyDown', 'keyUp'],
]);

interface Shown {
  view3d: boolean;
  /** Screens and components it shows, or opens by itself. */
  documents: Set<string>;
  /** It opens a screen that only the running project knows. */
  anyScreen: boolean;
}

function shownBy(data: Readonly<JsonObject>): Shown {
  const out: Shown = { view3d: false, documents: new Set(), anyScreen: false };
  const document = (v: JsonValue | undefined): void => {
    if (typeof v === 'string') out.documents.add(v);
    else if (v !== undefined && v !== null) out.anyScreen = true;
  };
  const visit = (v: JsonValue | undefined): void => {
    if (Array.isArray(v)) {
      for (const item of v) visit(item);
      return;
    }
    if (typeof v !== 'object' || v === null) return;
    const o = v as JsonObject;
    if (Array.isArray(o['do']) && typeof o['on'] === 'string' && GESTURES.has(o['on'])) return;
    if (o['type'] === 'viewport3d') out.view3d = true;
    if (o['type'] === 'instance' || o['action'] === 'openOverlay') document(o['component']);
    if (o['type'] === 'repeater') document(o['template']);
    if (o['type'] === 'navigator')
      document((o['props'] as JsonObject | undefined)?.['initialScreen']);
    if (o['action'] === 'navigate') document(o['to']);
    for (const item of Object.values(o)) visit(item);
  };
  visit(data as JsonObject);
  return out;
}

/** Every screen of the project as a frame of `size`; `docs` are all its documents. */
export function kitFrames(
  docs: readonly { kind: string; id: string; data: Readonly<JsonObject> }[],
  size: { width: number; height: number },
): KitFrame[] {
  const screens = docs.filter((d) => d.kind === 'screen');
  const shown = new Map(
    docs
      .filter((d) => d.kind === 'screen' || d.kind === 'component')
      .map((d) => [d.id, shownBy(d.data)]),
  );
  const has3d = (start: string): boolean => {
    const seen = new Set([start]);
    for (const id of seen) {
      const s = shown.get(id);
      if (s === undefined) continue;
      if (s.view3d) return true;
      for (const next of s.documents) seen.add(next);
      if (s.anyScreen) for (const next of screens) seen.add(next.id);
    }
    return false;
  };
  return screens.map((d) => ({
    screen: d.id,
    title: typeof d.data['name'] === 'string' ? d.data['name'] : d.id,
    width: size.width,
    height: size.height,
    view3d: has3d(d.id),
  }));
}

/** Frame names: the screen's title in lower case with `-`, unique. */
export function frameNames(frames: readonly KitFrame[]): string[] {
  const used = new Set<string>();
  return frames.map((f) => {
    const title = cName(f.title, 'screen').replace(/_/g, '-');
    const base = isDeviceName(title) ? `${title}-screen` : title;
    let name = base;
    for (let i = 2; used.has(name); i++) name = `${base}-${i}`;
    used.add(name);
    return name;
  });
}

/** `data/check/frames.txt`, which `native/player/common/check.h` describes. */
export function framesTxt(
  frames: readonly KitFrame[],
  settings: { device: string; theme: string; locale: string },
): string {
  const names = frameNames(frames);
  const lines = [
    '# The reference frames of the check (app --check), written by HmiCraft. HmiCraft drew them',
    '# from the package with a fixed clock; the app draws them again and compares.',
    `clock ${KIT_CLOCK_MS}`,
    `step ${1000 / 60}`,
  ];
  if (settings.device !== '') lines.push(`device ${settings.device}`);
  if (settings.theme !== '') lines.push(`theme ${settings.theme}`);
  if (settings.locale !== '') lines.push(`locale ${settings.locale}`);
  lines.push(
    '# At most 2 % of the pixels more than 4 of 255 apart, and 0.2 % more than 16 apart.',
    'limit 4 2',
    'limit 16 0.2',
    '# And in no square, wherever it lies, more than so many pixels further apart: a warning lamp',
    '# or a digit is small for a whole screen, but not for its square. Side, step of 255, pixels;',
    '# for the frames below it. Frames with a 3D view get more room, for the edges of the models.',
  );
  let last: typeof SQUARE_2D | undefined;
  frames.forEach((f, i) => {
    const square = f.view3d === true ? SQUARE_3D : SQUARE_2D;
    if (square !== last) lines.push(`square ${square.size} ${square.step} ${square.pixels}`);
    last = square;
    lines.push(`frame ${names[i]} ${f.screen} ${f.width} ${f.height} 1 ${KIT_FRAME_STEPS}`);
  });
  return `${lines.join('\n')}\n`;
}
