/**
 * Icons of the starter templates and lessons: simple shapes on a 24 × 24 grid, drawn for
 * HmiCraft. Outline icons are stroked (about 1.8 px at 24 px); `filled` ones are filled.
 */
export interface Icon {
  d: string;
  filled?: boolean;
  /** Stroke width at 24 px, if not 1.8. */
  weight?: number;
}

/** Points of a gear with `teeth` teeth around (12, 12), as a closed path. */
function gear(teeth: number, outer: number, inner: number): string {
  const parts: string[] = [];
  const step = (Math.PI * 2) / teeth;
  for (let i = 0; i < teeth; i++) {
    const a = i * step;
    const pts = [
      [a - step * 0.18, outer],
      [a + step * 0.18, outer],
      [a + step * 0.32, inner],
      [a + step * 0.68, inner],
    ];
    for (const [ang, r] of pts) {
      const x = 12 + (r as number) * Math.sin(ang as number);
      const y = 12 - (r as number) * Math.cos(ang as number);
      parts.push(`${parts.length === 0 ? 'M' : 'L'}${x.toFixed(2)} ${y.toFixed(2)}`);
    }
  }
  return `${parts.join(' ')} Z M15 12 A3 3 0 1 1 9 12 A3 3 0 1 1 15 12 Z`;
}

/** Three curved blades around (12, 12). */
function fan(): string {
  const blade = (deg: number): string => {
    const r = (deg * Math.PI) / 180;
    const p = (x: number, y: number): string => {
      const dx = x - 12;
      const dy = y - 12;
      const rx = 12 + dx * Math.cos(r) - dy * Math.sin(r);
      const ry = 12 + dx * Math.sin(r) + dy * Math.cos(r);
      return `${rx.toFixed(2)} ${ry.toFixed(2)}`;
    };
    return `M${p(12, 10)} C${p(9, 6)} ${p(10, 2.5)} ${p(13.5, 3)} C${p(17, 3.5)} ${p(16, 8)} ${p(12, 10)} Z`;
  };
  return `${blade(0)} ${blade(120)} ${blade(240)} M13.6 12 A1.6 1.6 0 1 1 10.4 12 A1.6 1.6 0 1 1 13.6 12 Z`;
}

export const ICONS = {
  turnLeft: { d: 'M2 12 L10 4.5 V9 H21 V15 H10 V19.5 Z', filled: true },
  turnRight: { d: 'M22 12 L14 4.5 V9 H3 V15 H14 V19.5 Z', filled: true },
  lowBeam: {
    d: 'M11 5 C5.5 5 4 9 4 12 C4 15 5.5 19 11 19 Z M14 8 L21 9.5 M14 12 L21 13.5 M14 16 L21 17.5',
  },
  highBeam: {
    d: 'M11 5 C5.5 5 4 9 4 12 C4 15 5.5 19 11 19 Z M14 7 H21 M14 10.3 H21 M14 13.7 H21 M14 17 H21',
  },
  fogLight: {
    d: 'M11 5 C5.5 5 4 9 4 12 C4 15 5.5 19 11 19 Z M14 8 L21 8 M14 12 L21 12 M14 16 L21 16 M17.5 5 C16.5 10 16.5 14 17.5 19',
  },
  battery: { d: 'M3 7.5 H18.5 V16.5 H3 Z M18.5 10.5 H20.5 V13.5 H18.5' },
  bolt: { d: 'M13.5 2 L5 13.5 H11 L10 22 L19 10 H13 Z', filled: true },
  plug: { d: 'M9 3 V8 M15 3 V8 M6.5 8 H17.5 V11.5 A5.5 5.5 0 0 1 6.5 11.5 Z M12 17 V21.5' },
  fuel: {
    d: 'M4 21 V4.5 H13 V21 M2.5 21 H14.5 M4 10 H13 M13 8 L17 11.5 V18 A1.5 1.5 0 0 0 20 18 V9.5 L16.5 6',
  },
  temperature: {
    d: 'M12 14 V5 M9.5 5 A2.5 2.5 0 0 1 14.5 5 V14.6 A4.5 4.5 0 1 1 9.5 14.6 Z M15.5 6 H18 M15.5 9 H18',
  },
  warning: { d: 'M12 3.5 L21.5 20 H2.5 Z M12 9.5 V14 M12 16.8 V17' },
  home: { d: 'M3.5 11 L12 3.5 L20.5 11 M5.5 9.5 V20.5 H18.5 V9.5 M10 20.5 V14.5 H14 V20.5' },
  music: {
    d: 'M9 17.5 V5.5 L20 3.5 V15.5 M9 17.5 A2.75 2.75 0 1 1 3.5 17.5 A2.75 2.75 0 1 1 9 17.5 Z M20 15.5 A2.75 2.75 0 1 1 14.5 15.5 A2.75 2.75 0 1 1 20 15.5 Z',
  },
  fan: { d: fan(), filled: true },
  settings: { d: gear(8, 10, 7.5), weight: 1.6 },
  car: {
    d: 'M3 16 V12.5 L5.5 7.5 H18.5 L21 12.5 V16 Z M6.5 12.5 H17.5 M6 16 V18.5 M18 16 V18.5 M7.5 14.2 H8.5 M15.5 14.2 H16.5',
  },
  lock: { d: 'M5.5 11 H18.5 V20.5 H5.5 Z M8.5 11 V7.5 A3.5 3.5 0 0 1 15.5 7.5 V11 M12 14.5 V17' },
  unlock: { d: 'M5.5 11 H18.5 V20.5 H5.5 Z M8.5 11 V7.5 A3.5 3.5 0 0 1 15.3 6.3 M12 14.5 V17' },
  snowflake: {
    d: 'M12 2.5 V21.5 M3.8 7.25 L20.2 16.75 M3.8 16.75 L20.2 7.25 M9.5 4 L12 6.5 L14.5 4 M9.5 20 L12 17.5 L14.5 20',
  },
  flame: {
    d: 'M12 21.5 C7.5 21.5 5.5 18.3 5.5 15.3 C5.5 11 9 9.3 9 4.5 C11.8 6.3 13 8.6 12.4 11 C13.8 10.1 14.8 8.6 14.8 7 C17.6 9.4 18.5 12.4 18.5 15.3 C18.5 18.8 16.2 21.5 12 21.5 Z',
  },
  turnArrow: { d: 'M7 21 V13 C7 10 8.8 8.5 11.5 8.5 H19 M15 4.5 L19 8.5 L15 12.5', weight: 2.4 },
  straightArrow: { d: 'M12 21 V4 M6.5 9.5 L12 4 L17.5 9.5', weight: 2.4 },
  play: { d: 'M7 4.5 V19.5 L19.5 12 Z', filled: true },
  pause: { d: 'M6.5 4.5 H10 V19.5 H6.5 Z M14 4.5 H17.5 V19.5 H14 Z', filled: true },
  next: { d: 'M5 5 V19 L15 12 Z M16.5 5 H19 V19 H16.5 Z', filled: true },
  previous: { d: 'M19 5 V19 L9 12 Z M5 5 H7.5 V19 H5 Z', filled: true },
  phone: {
    d: 'M5.5 3.5 H9 L11 8.5 L8.6 10 A11 11 0 0 0 14 15.4 L15.5 13 L20.5 15 V18.5 A2 2 0 0 1 18.5 20.5 C10.5 20.5 3.5 13.5 3.5 5.5 A2 2 0 0 1 5.5 3.5 Z',
  },
  pin: {
    d: 'M12 21.5 C12 21.5 18.5 14.8 18.5 9.8 A6.5 6.5 0 0 0 5.5 9.8 C5.5 14.8 12 21.5 12 21.5 Z M14.4 9.8 A2.4 2.4 0 1 1 9.6 9.8 A2.4 2.4 0 1 1 14.4 9.8 Z',
  },
  power: { d: 'M12 3 V11.5 M7 6 A7.8 7.8 0 1 0 17 6', weight: 2.2 },
  bell: { d: 'M6 16.5 V11 A6 6 0 0 1 18 11 V16.5 L19.8 18.5 H4.2 Z M10 21 H14' },
  check: { d: 'M4.5 12.5 L9.5 17.5 L19.5 6.5', weight: 2.4 },
  plus: { d: 'M12 5 V19 M5 12 H19', weight: 2.4 },
  minus: { d: 'M5 12 H19', weight: 2.4 },
  chevronRight: { d: 'M9 5 L16 12 L9 19', weight: 2.2 },
  chevronLeft: { d: 'M15 5 L8 12 L15 19', weight: 2.2 },
  leaf: { d: 'M5 19.5 C5 10.5 11 5 20 4 C20 13 14.5 19 5.5 19 Z M5 19.5 L13.5 11' },
  sun: {
    d: 'M16 12 A4 4 0 1 1 8 12 A4 4 0 1 1 16 12 Z M12 2.5 V4.5 M12 19.5 V21.5 M2.5 12 H4.5 M19.5 12 H21.5 M5.3 5.3 L6.7 6.7 M17.3 17.3 L18.7 18.7 M5.3 18.7 L6.7 17.3 M17.3 6.7 L18.7 5.3',
  },
  moon: { d: 'M19.5 14.5 A8 8 0 1 1 9.5 4.5 A6.5 6.5 0 0 0 19.5 14.5 Z' },
  lane: { d: 'M7 21 L10 3 M17 21 L14 3 M12 20.5 V18.5 M12 14 V12 M12 7.5 V5.5', weight: 2 },
  cruise: {
    d: 'M4.2 17 A8.5 8.5 0 1 1 19.8 17 M12 12.5 L15.5 8 M12 12.5 A0.5 0.5 0 1 1 11.99 12.5',
    weight: 2,
  },
  wind: { d: 'M3 8.5 H14.5 A2.5 2.5 0 1 0 12 6 M3 12.5 H18.5 A2.5 2.5 0 1 1 16 15 M3 16.5 H10' },
  drop: { d: 'M12 3 C12 3 5.5 10.5 5.5 14.5 A6.5 6.5 0 0 0 18.5 14.5 C18.5 10.5 12 3 12 3 Z' },
  seat: {
    d: 'M8 3.5 C6.5 3.5 6 4.5 6.3 6 L7.8 14 H15.5 A2 2 0 0 1 17.5 16 V20.5 M7.8 14 L6 20.5 M11 14 V20.5',
  },
  heart: {
    d: 'M12 20 C12 20 3.5 14.5 3.5 9 A4.5 4.5 0 0 1 12 6.8 A4.5 4.5 0 0 1 20.5 9 C20.5 14.5 12 20 12 20 Z',
  },
  globe: {
    d: 'M21 12 A9 9 0 1 1 3 12 A9 9 0 1 1 21 12 Z M3 12 H21 M12 3 C9 6 9 18 12 21 M12 3 C15 6 15 18 12 21',
  },
  clock: { d: 'M21 12 A9 9 0 1 1 3 12 A9 9 0 1 1 21 12 Z M12 7 V12 L15.5 14' },
  wrench: {
    d: 'M14.5 4 A5 5 0 0 0 9.5 10.5 L3.5 16.5 A2.1 2.1 0 0 0 6.5 19.5 L12.5 13.5 A5 5 0 0 0 19 8.5 L16 11.5 L13 11 L12.5 8 Z',
  },
  stop: { d: 'M6 6 H18 V18 H6 Z', filled: true },
  reset: { d: 'M4.5 12 A7.5 7.5 0 1 0 7 6.4 M4 3.5 V8 H8.5', weight: 2 },
} satisfies Record<string, Icon>;

export type IconName = keyof typeof ICONS;
