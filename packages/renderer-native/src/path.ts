/**
 * Path props for the engine, as the deploy tool prepares them: `d` becomes a list of numbers (0
 * move, 1 line, 2 quad, 3 cubic, 4 close, each with its coordinates), and the view box is always
 * there (02 § 2.6.7: without one, the bounds of the path).
 */
import { parsePathData, pathBounds } from '@hmicraft/schema';

const OPS = { M: 0, L: 1, Q: 2, C: 3, Z: 4 } as const;

export function pathProps(d: unknown, viewBox: unknown): { commands: number[]; viewBox: number[] } {
  const { commands } = parsePathData(typeof d === 'string' ? d : '');
  const out = commands.flatMap((c) => {
    const { op, ...at } = c;
    return [OPS[op], ...(Object.values(at) as number[])];
  });
  if (
    Array.isArray(viewBox) &&
    viewBox.length === 4 &&
    viewBox.every((v) => typeof v === 'number')
  ) {
    return { commands: out, viewBox: viewBox as number[] };
  }
  const b = pathBounds(commands);
  return { commands: out, viewBox: b === null ? [0, 0, 1, 1] : [b.x, b.y, b.width, b.height] };
}
