/** Larger parts more than one starter uses: a round dial with a needle, a bar, a chip. */
import {
  angleOf,
  arc,
  bind,
  dialNumbers,
  ellipse,
  group,
  linear,
  rect,
  text,
  ticks,
  tok,
  type Json,
} from './kit';

export interface DialSpec {
  /** Prefix of every node id. */
  id: string;
  cx: number;
  cy: number;
  radius: number;
  /** The value as an expression, and its range. */
  expr: string;
  designValue: number;
  min: number;
  max: number;
  /** Numbers on the dial: every `labelEvery` from `min`, shown divided by `labelDivide`. */
  labelEvery: number;
  labelDivide?: number;
  /** From this value on, the dial's edge is red. */
  redFrom?: number;
  sweep?: number;
  /** Color of the value arc and the needle. */
  color: Json | string;
}

/** A round dial: track, red zone, ticks, numbers, a value arc, a needle and its hub. */
export function dial(s: DialSpec): Json[] {
  const sweep = s.sweep ?? 135;
  const { id, cx, cy, radius: r } = s;
  const box = { x: cx - r, y: cy - r, width: r * 2, height: r * 2 };
  const angle = angleOf(s.expr, s.min, s.max, -sweep, sweep);
  const designAngle = -sweep + ((s.designValue - s.min) / (s.max - s.min)) * sweep * 2;
  const labels: { deg: number; label: string }[] = [];
  for (let v = s.min; v <= s.max + 1e-9; v += s.labelEvery) {
    labels.push({
      deg: -sweep + ((v - s.min) / (s.max - s.min)) * sweep * 2,
      label: String(Math.round(v / (s.labelDivide ?? 1))),
    });
  }
  const steps = Math.round((s.max - s.min) / s.labelEvery);
  const parts: Json[] = [
    ellipse(`${id}Face`, {
      ...box,
      fill: {
        type: 'radial',
        center: [0.5, 0.5],
        radius: 0.5,
        stops: [
          { at: 0, color: tok('dial.faceCenter') },
          { at: 1, color: tok('dial.faceEdge') },
        ],
      },
      stroke: tok('color.divider'),
      strokeWidth: 2,
    }),
    arc(`${id}Track`, {
      ...box,
      startAngle: -sweep,
      endAngle: sweep,
      thickness: 4,
      color: tok('color.track'),
    }),
  ];
  if (s.redFrom !== undefined) {
    parts.push(
      arc(`${id}Red`, {
        ...box,
        startAngle: -sweep + ((s.redFrom - s.min) / (s.max - s.min)) * sweep * 2,
        endAngle: sweep,
        thickness: 10,
        color: tok('color.danger'),
      }),
    );
  }
  parts.push(
    arc(`${id}Value`, {
      ...box,
      startAngle: -sweep,
      endAngle: bind(angle, Math.round(designAngle)),
      thickness: 10,
      color: s.color,
      glow: 16,
    }),
    ticks(`${id}Tick`, cx, cy, r - 16, -sweep, sweep, steps * 5, {
      width: 2,
      length: 10,
      color: tok('color.onSurfaceMuted'),
      majorEvery: 5,
      majorLength: 22,
    }),
    ...dialNumbers(`${id}Num`, cx, cy, r - 66, labels, {
      fontSize: 30,
      fontWeight: 500,
      tabularNumbers: true,
      color: tok('color.onSurface'),
    }),
    // The needle turns its box around the dial's center.
    group(
      `${id}Needle`,
      { ...box, rotation: bind(angle, Math.round(designAngle)), hitTest: 'never' },
      [
        rect(`${id}NeedleBar`, {
          x: r - 3,
          y: 26,
          width: 6,
          height: r - 26,
          cornerRadius: 3,
          fill: linear(90, [0, s.color as Json], [1, '#00000000']),
          glow: 12,
        }),
      ],
    ),
    ellipse(`${id}Hub`, {
      x: cx - 22,
      y: cy - 22,
      width: 44,
      height: 44,
      fill: tok('color.surfaceRaised'),
      stroke: tok('color.outline'),
      strokeWidth: 2,
    }),
  );
  return parts;
}

/** A labelled bar: `fraction` is an expression from 0 to 1. */
export function bar(
  id: string,
  x: number,
  y: number,
  width: number,
  label: string,
  fraction: string,
  designFraction: number,
  color: Json | string,
): Json[] {
  return [
    text(`${id}Label`, {
      x,
      y,
      text: label,
      fontSize: 18,
      fontWeight: 600,
      letterSpacing: 2,
      color: tok('color.onSurfaceMuted'),
    }),
    rect(`${id}Track`, {
      x,
      y: y + 32,
      width,
      height: 8,
      cornerRadius: 4,
      fill: tok('color.track'),
    }),
    rect(`${id}Fill`, {
      x,
      y: y + 32,
      width: bind(`${width} * clamp(${fraction}, 0, 1)`, Math.round(width * designFraction)),
      height: 8,
      cornerRadius: 4,
      fill: color,
    }),
  ];
}

/** Dial face colors, added to the tokens of a starter that uses `dial`. */
export const DIAL_TOKENS: Json = {
  'dial.faceCenter': { type: 'color', values: { day: '#FFFFFFFF', night: '#141B25FF' } },
  'dial.faceEdge': { type: 'color', values: { day: '#E6EAF0FF', night: '#080B10FF' } },
};
