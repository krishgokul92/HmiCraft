/**
 * `random()` determinism helpers (06 § 6.5). The evaluator itself only calls
 * `EvalEnv.random(callIndex)`; hosts can use `randomDraw` to implement it exactly as specified.
 */
import { numberToString } from './values';

/** FNV-1a, 32-bit, over the UTF-8 bytes of `text` (lone surrogates encode as U+FFFD). */
export function fnv1a32(text: string): number {
  let hash = 0x811c9dc5;
  const byte = (b: number): void => {
    hash = Math.imul(hash ^ b, 0x01000193) >>> 0;
  };
  for (let i = 0; i < text.length; i++) {
    let cp = text.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        cp = 0x10000 + ((cp - 0xd800) << 10) + (next - 0xdc00);
        i++;
      } else {
        cp = 0xfffd;
      }
    } else if (cp >= 0xdc00 && cp <= 0xdfff) {
      cp = 0xfffd;
    }
    if (cp < 0x80) {
      byte(cp);
    } else if (cp < 0x800) {
      byte(0xc0 | (cp >> 6));
      byte(0x80 | (cp & 63));
    } else if (cp < 0x10000) {
      byte(0xe0 | (cp >> 12));
      byte(0x80 | ((cp >> 6) & 63));
      byte(0x80 | (cp & 63));
    } else {
      byte(0xf0 | (cp >> 18));
      byte(0x80 | ((cp >> 12) & 63));
      byte(0x80 | ((cp >> 6) & 63));
      byte(0x80 | (cp & 63));
    }
  }
  return hash >>> 0;
}

/** The first mulberry32 draw from a 32-bit seed: a number in [0, 1). */
export function mulberry32(seed: number): number {
  const a = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/**
 * One `random()` draw (06 § 6.5): mulberry32 seeded with FNV-1a of
 * `sessionSeed|ownerPath|site|callIndex|evaluationCount`.
 *
 * @param sessionSeed `project.settings.randomSeed` or the player's `seed` option.
 * @param ownerPath global path of the node or instance owning the expression (05 § 5.17).
 * @param site prop key or expression site, e.g. `opacity`, `when`, `itemParams.title`.
 * @param callIndex index of the call within the expression (`EvalEnv.random`'s argument).
 * @param evaluationCount how many times this expression has been evaluated before.
 */
export function randomDraw(
  sessionSeed: string | number,
  ownerPath: string,
  site: string,
  callIndex: number,
  evaluationCount: number,
): number {
  const seed = typeof sessionSeed === 'number' ? numberToString(sessionSeed) : sessionSeed;
  return mulberry32(
    fnv1a32(
      `${seed}|${ownerPath}|${site}|${numberToString(callIndex)}|${numberToString(evaluationCount)}`,
    ),
  );
}
