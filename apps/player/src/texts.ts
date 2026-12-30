/**
 * The texts that a display shows now, for the numbers from the driver's seat (07 § 7.15): where
 * their lines are and how large their letters are drawn, in design px of the device.
 */
import type { ShownText } from '@hmicraft/protocol';
import type { Player, RenderBackend, TextStyle } from '@hmicraft/runtime-core';

import type { PlacedNode } from './bounds';

/** At most this many per display. */
const LIMIT = 400;
/** Texts fainter than this are taken for hidden (screens and cards that fade in and out). */
const FAINT = 0.12;
/** Steps in which a text shrinks to its box, as the engine does it (05 § 5.4.4). */
const SHRINK_STEP = 0.5;

type Corner = readonly [number, number];

/** The largest size at which the text fits its box. */
function shrunk(full: number, smallest: number, fits: (size: number) => boolean): number {
  if (fits(full)) return full;
  let low = 0;
  let high = Math.max(0, Math.floor((full - smallest) / SHRINK_STEP + 1e-9));
  // `high` steps are the most the engine takes, whether it fits then or not.
  while (low + 1 < high) {
    const middle = (low + high) >> 1;
    if (fits(full - middle * SHRINK_STEP)) high = middle;
    else low = middle;
  }
  return full - high * SHRINK_STEP;
}

export function shownTexts(
  player: Player,
  backend: Pick<RenderBackend, 'measureText'>,
  device: { width: number; height: number },
  nodes: readonly PlacedNode[],
): ShownText[] {
  const opacities = new Map<number, number>();
  /** How much is seen through a node and all it lies in. Asked for the way to a text only. */
  const opacityOf = (at: number): number => {
    const known = opacities.get(at);
    const n = nodes[at];
    if (known !== undefined || n === undefined) return known ?? 1;
    const around = opacityOf(n.parent);
    const own = around < FAINT ? 1 : player.getDisplayedValue(n.path, 'opacity')?.value;
    const seen = around * (typeof own === 'number' && Number.isFinite(own) ? own : 1);
    opacities.set(at, seen);
    return seen;
  };
  const out: ShownText[] = [];
  for (const [index, { path, node }] of nodes.entries()) {
    if (node['type'] !== 'text' || out.length >= LIMIT) continue;
    const seen = opacityOf(index);
    if (seen < FAINT) continue;
    const value = (prop: string): unknown => player.getDisplayedValue(path, prop)?.value;
    const number = (prop: string, none: number): number => {
      const v = value(prop);
      return typeof v === 'number' && Number.isFinite(v) ? v : none;
    };
    const content = value('text');
    const text = typeof content === 'string' ? content : '';
    const size = number('fontSize', 16);
    if (text.trim() === '' || size <= 0) continue;
    const color = value('color');
    if (typeof color === 'string' && /^#[0-9a-f]{8}$/i.test(color)) {
      if ((parseInt(color.slice(7), 16) / 255) * seen < FAINT) continue;
    }
    const world = player.getWorldBox(path);
    const box = player.getLayoutBox(path);
    if (world === null || box === null || !(box.width > 0) || !(box.height > 0)) continue;

    const named = value('fontFamily');
    const family = typeof named === 'string' ? named : 'Inter';
    const style: TextStyle = {
      fontFamily: family,
      fontSize: size,
      fontWeight: number('fontWeight', 400),
      fontStyle: value('fontStyle') === 'italic' ? 'italic' : 'normal',
      lineHeight: number('lineHeight', 1.2),
      letterSpacing: number('letterSpacing', 0),
      tabularNumbers: value('tabularNumbers') === true,
    };
    const wide = value('wrap') === 'word' ? box.width + 0.01 : null;
    const lines = (at: number) => backend.measureText({ ...style, fontSize: at }, text, wide);
    const drawn =
      value('overflow') === 'shrink'
        ? shrunk(size, number('minFontSize', 8), (at) => {
            const m = lines(at);
            return m.width <= box.width + 0.01 && m.height <= box.height + 0.01;
          })
        : size;
    const m = lines(drawn);

    // Around the lines, not the box: a box may be much wider than its text.
    const wideIn = Math.min(1, m.width / box.width);
    const highIn = Math.min(1, m.height / box.height);
    const before = (align: unknown, part: number): number =>
      align === 'center' || align === 'middle'
        ? (1 - part) / 2
        : align === 'right' || align === 'bottom'
          ? 1 - part
          : 0;
    const u0 = before(value('alignH'), wideIn);
    const v0 = before(value('alignV'), highIn);
    const [tl, tr, , bl] = world;
    const at = (u: number, v: number): Corner => [
      tl[0] + (tr[0] - tl[0]) * u + (bl[0] - tl[0]) * v,
      tl[1] + (tr[1] - tl[1]) * u + (bl[1] - tl[1]) * v,
    ];
    const [x, y] = at(u0 + wideIn / 2, v0 + highIn / 2);
    if (x < 0 || y < 0 || x > device.width || y > device.height) continue;
    const scale = Math.hypot(bl[0] - tl[0], bl[1] - tl[1]) / box.height;
    if (!(scale > 0)) continue;
    out.push({
      path,
      text: text.length > 80 ? `${text.slice(0, 79)}…` : text,
      size: drawn * scale,
      family,
      quad: [at(u0, v0), at(u0 + wideIn, v0), at(u0 + wideIn, v0 + highIn), at(u0, v0 + highIn)],
    });
  }
  return out;
}
