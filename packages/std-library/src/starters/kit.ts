/**
 * Small builders for the documents of the starter templates and lessons: nodes, bindings,
 * triggers, gauges and screens in HmiCraft's own JSON (02, 03). Everything here is plain data;
 * nothing is checked until the model loads the project (templates.test.ts).
 */
import type { JsonObject, JsonValue } from '../json';
import { ICONS, type Icon, type IconName } from './icons';

export type Json = JsonObject;
type Value = JsonValue;

// ---- values ----------------------------------------------------------------------------------

export const tok = (name: string): Json => ({ $token: name });
export const t = (key: string, args?: Json): Json => (args ? { $t: key, args } : { $t: key });
/**
 * A binding. `fallback` is what a device shows while it has no value for the expression, so it
 * must not look like one: `--` in a text, the start of the scale for a needle, an arc or a bar.
 */
export const bind = (expr: string, fallback?: Value): Json =>
  fallback === undefined ? { $bind: expr } : { $bind: expr, fallback };

/** A linear gradient: 0 = left to right, 90 = top to bottom (02 § 2.6.2). */
export const linear = (angle: number, ...stops: [number, Value][]): Json => ({
  type: 'linear',
  angle,
  stops: stops.map(([at, color]) => ({ at, color })),
});
export const radial = (
  center: [number, number],
  radius: number,
  ...stops: [number, Value][]
): Json => ({
  type: 'radial',
  center,
  radius,
  stops: stops.map(([at, color]) => ({ at, color })),
});
export const conic = (startAngle: number, ...stops: [number, Value][]): Json => ({
  type: 'conic',
  center: [0.5, 0.5],
  startAngle,
  stops: stops.map(([at, color]) => ({ at, color })),
});

// ---- nodes -----------------------------------------------------------------------------------

/** Node id → readable name: `n_speedValue` → `speedValue`. */
const nameOf = (id: string): string => id.replace(/^n_/, '');

export const group = (id: string, props: Json, children: Json[] = [], extra: Json = {}): Json => ({
  id,
  type: 'group',
  name: nameOf(id),
  props,
  ...(children.length > 0 ? { children } : {}),
  ...extra,
});
export const rect = (id: string, props: Json, extra: Json = {}): Json => ({
  id,
  type: 'rect',
  name: nameOf(id),
  props,
  ...extra,
});
export const ellipse = (id: string, props: Json, extra: Json = {}): Json => ({
  id,
  type: 'ellipse',
  name: nameOf(id),
  props,
  ...extra,
});
export const text = (id: string, props: Json, extra: Json = {}): Json => ({
  id,
  type: 'text',
  name: nameOf(id),
  props,
  ...extra,
});
export const arc = (id: string, props: Json, extra: Json = {}): Json => ({
  id,
  type: 'arc',
  name: nameOf(id),
  props,
  ...extra,
});
export const path = (id: string, props: Json, extra: Json = {}): Json => ({
  id,
  type: 'path',
  name: nameOf(id),
  props,
  ...extra,
});
export const inst = (
  id: string,
  component: string,
  props: Json,
  params: Json = {},
  extra: Json = {},
): Json => ({ id, type: 'instance', name: nameOf(id), component, params, props, ...extra });
export const navigatorNode = (id: string, props: Json): Json => ({
  id,
  type: 'navigator',
  name: nameOf(id),
  props,
});

/**
 * An icon of `icons.ts` as a path node, `size` px square. Outline icons are stroked in `color`;
 * filled icons are filled with it.
 */
export function icon(
  id: string,
  name: IconName,
  x: number,
  y: number,
  size: number,
  color: Value,
  more: Json = {},
): Json {
  const i: Icon = ICONS[name];
  const stroke = i.filled !== true;
  return path(id, {
    x,
    y,
    width: size,
    height: size,
    d: i.d,
    viewBox: [0, 0, 24, 24],
    fill: stroke ? null : color,
    ...(stroke
      ? { stroke: color, strokeWidth: i.weight ?? 1.8, lineCap: 'round', lineJoin: 'round' }
      : {}),
    ...more,
  });
}

// ---- behavior --------------------------------------------------------------------------------

export const on = (event: string, actions: Json[], extra: Json = {}): Json => ({
  on: event,
  ...extra,
  do: actions,
});
export const navigate = (to: string, extra: Json = {}): Json => ({
  action: 'navigate',
  to,
  ...extra,
});
export const setData = (dataPath: string, value: Value, extra: Json = {}): Json => ({
  action: 'setData',
  path: dataPath,
  value,
  ...extra,
});
export const setState = (groupName: string, state: string): Json => ({
  action: 'setState',
  group: groupName,
  state,
});
export const ifThen = (when: string, then: Json[], otherwise?: Json[]): Json =>
  otherwise === undefined
    ? { action: 'if', when, then }
    : { action: 'if', when, then, else: otherwise };
export const key = (t: number, v: Value, easing?: string): Json =>
  easing === undefined ? { t, v } : { t, v, easing };
export const track = (target: string, prop: string, keys: Json[]): Json => ({ target, prop, keys });
export const pressable: Json = { pressable: {} };

/** A state group whose state follows expressions (03 § 3.4). */
export function autoGroup(
  id: string,
  name: string,
  states: { name: string; when?: string; overrides: Json[] }[],
  transitionMs = 200,
): Json {
  const withRule = states.filter((s) => s.when !== undefined);
  const fallback = states.find((s) => s.when === undefined) ?? states[0];
  return {
    id,
    name,
    initial: fallback?.name ?? '',
    states: states.map((s) => ({ name: s.name, overrides: s.overrides })),
    transition: { durationMs: transitionMs, easing: 'easeOutCubic' },
    auto: withRule.map((s) => ({ when: s.when ?? '', state: s.name })),
    autoElse: fallback?.name ?? '',
  };
}
export const set = (target: string, prop: string, value: Value): Json => ({ target, prop, value });

// ---- documents -------------------------------------------------------------------------------

export function screen(
  id: string,
  name: string,
  size: [number, number],
  background: Value,
  children: Json[],
  extra: Json = {},
): Json {
  return {
    format: 'hmicraft.screen',
    formatVersion: 1,
    id,
    name,
    designSize: size,
    ...extra,
    root: { id: 'n_root', type: 'group', name: 'root', props: { fill: background }, children },
  };
}

export function component(
  id: string,
  name: string,
  size: [number, number],
  params: Json,
  children: Json[],
  extra: Json = {},
): Json {
  return {
    format: 'hmicraft.component',
    formatVersion: 1,
    id,
    name,
    params,
    ...extra,
    root: {
      id: 'n_root',
      type: 'group',
      name: 'root',
      props: { width: size[0], height: size[1] },
      children,
    },
  };
}

/** A data source document (02 § 2.13). */
export const dataDoc = (id: string, name: string, fields: Json): Json => ({
  format: 'hmicraft.data',
  formatVersion: 1,
  id,
  name,
  fields,
});
export const value = (type: string, v: Value, extra: Json = {}): Json => ({
  kind: 'value',
  type,
  value: v,
  ...extra,
});
/** A generated number that moves in Play; `designValue` is what the canvas shows. */
export const signal = (
  wave: string,
  min: number,
  max: number,
  periodMs: number,
  designValue: number,
  extra: Json = {},
): Json => ({ kind: 'signal', type: 'number', wave, min, max, periodMs, designValue, ...extra });

// ---- gauges ----------------------------------------------------------------------------------

/** The point at `deg` (0 = 12 o'clock, clockwise) on a circle. */
export function polar(cx: number, cy: number, r: number, deg: number): [number, number] {
  const a = (deg * Math.PI) / 180;
  return [cx + r * Math.sin(a), cy - r * Math.cos(a)];
}

/**
 * Tick marks of a dial: a rotated group per tick around (cx, cy), each holding one bar `length`
 * long whose outer end is at `radius`.
 */
export function ticks(
  id: string,
  cx: number,
  cy: number,
  radius: number,
  from: number,
  to: number,
  count: number,
  bar: { width: number; length: number; color: Value; majorEvery?: number; majorLength?: number },
): Json {
  const children: Json[] = [];
  for (let i = 0; i <= count; i++) {
    const deg = from + ((to - from) * i) / count;
    const major = bar.majorEvery !== undefined && i % bar.majorEvery === 0;
    const length = major ? (bar.majorLength ?? bar.length * 1.8) : bar.length;
    const width = major ? bar.width * 1.6 : bar.width;
    children.push(
      group(
        `${id}${i}`,
        {
          x: cx - radius,
          y: cy - radius,
          width: radius * 2,
          height: radius * 2,
          rotation: round2(deg),
          hitTest: 'never',
        },
        [
          rect(`${id}${i}b`, {
            x: round2(radius - width / 2),
            y: 0,
            width,
            height: length,
            cornerRadius: width / 2,
            fill: bar.color,
            opacity: major ? 1 : 0.55,
          }),
        ],
      ),
    );
  }
  return group(id, { width: 'hug', height: 'hug', hitTest: 'never' }, children);
}

/** Numbers around a dial, centered on their point. */
export function dialNumbers(
  id: string,
  cx: number,
  cy: number,
  radius: number,
  values: { deg: number; label: string }[],
  style: Json,
): Json[] {
  const box = 80;
  return values.map(({ deg, label }, i) => {
    const [x, y] = polar(cx, cy, radius, deg);
    return text(`${id}${i}`, {
      x: round2(x - box / 2),
      y: round2(y - box / 4),
      width: box,
      height: box / 2,
      text: label,
      alignH: 'center',
      alignV: 'middle',
      ...style,
    });
  });
}

/** `mapRange` of an expression onto an arc's angles, as a binding. */
export const angleOf = (expr: string, min: number, max: number, from: number, to: number) =>
  `mapRange(${expr}, ${min}, ${max}, ${from}, ${to}, true)`;

export const round2 = (n: number): number => Math.round(n * 100) / 100;

/** A clock text, `HH:mm`, that shows 10:24 on the canvas (06 § 6.3). */
export const clock = (id: string, props: Json): Json =>
  text(id, {
    text: bind("formatTime(time.now, 'HH:mm')", '10:24'),
    tabularNumbers: true,
    ...props,
  });

/** Blinks at 1.5 Hz while `when` holds, else stays at `off` opacity. */
export const blink = (when: string, off = 0.12): Json =>
  bind(`${when} && floor(time.ms / 333) % 2 == 0 ? 1 : ${off}`, off);
