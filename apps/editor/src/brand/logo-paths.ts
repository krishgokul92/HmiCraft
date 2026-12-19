/**
 * The HmiCraft logo as vector shapes. The mark is the C of the name drawn as a side gauge: a
 * solid arc, a lit end and a needle. `ink` shapes take the text color, `lit` ones the accent.
 */
export interface LogoShape {
  tone: 'ink' | 'lit';
  d: string;
  /** Stroke width; without it the shape is filled. */
  stroke?: number;
}

/** The mark in a 96 x 96 box. */
export const MARK: readonly LogoShape[] = [
  { tone: 'ink', d: 'M73.78,76.34A37 37 0 1 1 30.39,16.62', stroke: 16.5 },
  { tone: 'lit', d: 'M34.95,14.2A37 37 0 0 1 74.76,20.5', stroke: 16.5 },
  { tone: 'lit', d: 'M46.39,44.26L67.36,29.99L68.61,31.28L53.61,51.74Z' },
  { tone: 'lit', d: 'M41.5,48a8.5,8.5 0 1 1 17,0a8.5,8.5 0 1 1 -17,0Z' },
];

/** The mark for 32 px and less: a heavier arc and a shorter needle. */
export const MARK_SMALL: readonly LogoShape[] = [
  { tone: 'ink', d: 'M72.5,74.81A35 35 0 1 1 31.45,18.32', stroke: 18 },
  { tone: 'lit', d: 'M38.61,14.91A35 35 0 0 1 73.42,21.99', stroke: 18 },
  { tone: 'lit', d: 'M45.48,43.32L65.56,31.72L66.81,33.02L54.52,52.68Z' },
  { tone: 'lit', d: 'M41,48a9,9 0 1 1 18,0a9,9 0 1 1 -18,0Z' },
];

/** The name, 100 units high: each letter with its x position. */
export const WORDMARK: readonly { x: number; shapes: readonly LogoShape[] }[] = [
  {
    x: 0,
    shapes: [
      { tone: 'ink', d: 'M8.5,0L8.5,100M69.5,0L69.5,100', stroke: 17 },
      { tone: 'ink', d: 'M8.5,50L69.5,50', stroke: 17 },
    ],
  },
  {
    x: 89,
    shapes: [
      {
        tone: 'ink',
        d: 'M8.5,28L8.5,100M8.5,36.5L69.5,36.5C92.9,36.5 99.5,43.1 99.5,66.5L99.5,100M54,36.5L54,100',
        stroke: 17,
      },
    ],
  },
  {
    x: 208,
    shapes: [
      { tone: 'ink', d: 'M0,0h17v17h-17z' },
      { tone: 'ink', d: 'M8.5,28L8.5,100', stroke: 17 },
    ],
  },
  {
    x: 236,
    shapes: [
      { tone: 'ink', d: 'M76.35,81.41A41 41 0 1 1 29.5,14.49', stroke: 18 },
      { tone: 'lit', d: 'M33.98,12.26A41 41 0 0 1 77.43,19.53', stroke: 18 },
      { tone: 'lit', d: 'M46.39,46.26L69.88,29.55L71.13,30.85L53.61,53.74Z' },
      { tone: 'lit', d: 'M41,50a9,9 0 1 1 18,0a9,9 0 1 1 -18,0Z' },
    ],
  },
  { x: 331, shapes: [{ tone: 'ink', d: 'M8.5,28L8.5,100M8.5,36.5L44,36.5', stroke: 17 }] },
  {
    x: 384,
    shapes: [
      {
        tone: 'ink',
        d: 'M5.95,36.5L29.5,36.5C52.9,36.5 59.5,43.1 59.5,66.5L59.5,100M59.5,61.8L23.35,61.8C11.77,61.8 8.5,65.07 8.5,76.65L8.5,76.65C8.5,88.23 11.77,91.5 23.35,91.5L59.5,91.5',
        stroke: 17,
      },
    ],
  },
  {
    x: 463,
    shapes: [
      {
        tone: 'ink',
        d: 'M18.5,100L18.5,28.28C18.5,12.85 22.85,8.5 38.28,8.5L38.28,8.5C53.71,8.5 58.06,12.85 58.06,28.28L58.06,61.56C58.06,84.91 64.65,91.5 88,91.5L88,91.5',
        stroke: 17,
      },
      { tone: 'ink', d: 'M0,36.5L88,36.5', stroke: 17 },
    ],
  },
];
export const WORDMARK_WIDTH = 551;
