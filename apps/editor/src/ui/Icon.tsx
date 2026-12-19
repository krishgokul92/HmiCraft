/** Line icons of the app shell, 20 x 20, in the current text color. */
const ICONS = {
  folder:
    'M2.5 5.5A1.5 1.5 0 0 1 4 4h3.6l2 2.2H16a1.5 1.5 0 0 1 1.5 1.5v7A1.5 1.5 0 0 1 16 16.2H4a1.5 1.5 0 0 1-1.5-1.5z',
  templates:
    'M3.5 3h13a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM3.5 11.5h4a1 1 0 0 1 1 1V16a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1v-3.5a1 1 0 0 1 1-1zM12 11.5h4.5a1 1 0 0 1 1 1V16a1 1 0 0 1-1 1H12a1 1 0 0 1-1-1v-3.5a1 1 0 0 1 1-1z',
  sample:
    'M4 3.5h12A1.5 1.5 0 0 1 17.5 5v10a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 15V5A1.5 1.5 0 0 1 4 3.5zM8.3 7.2v5.6l4.6-2.8z',
  cube: 'M10 2.3l6.8 3.8v7.8L10 17.7l-6.8-3.8V6.1zM3.2 6.1L10 10l6.8-3.9M10 10v7.7',
  book: 'M10 5.2C8.5 4 6 3.7 2.5 3.9v11.7c3.5-.2 6 .1 7.5 1.3 1.5-1.2 4-1.5 7.5-1.3V3.9C14 3.7 11.5 4 10 5.2zM10 5.2v11.7',
  settings:
    'M7.3 10a2.7 2.7 0 1 0 5.4 0 2.7 2.7 0 1 0-5.4 0M10 2.5v2.2M10 15.3v2.2M2.5 10h2.2M15.3 10h2.2M4.7 4.7l1.5 1.5M13.8 13.8l1.5 1.5M15.3 4.7l-1.5 1.5M6.2 13.8l-1.5 1.5',
  info: 'M2.5 10a7.5 7.5 0 1 0 15 0 7.5 7.5 0 1 0-15 0M10 9.2v4.3M10 6.5v.1',
  search: 'M3.5 8.8a5.3 5.3 0 1 0 10.6 0 5.3 5.3 0 1 0-10.6 0M12.8 12.8l4 4',
  grid: 'M3 3h5.5v5.5H3zM11.5 3H17v5.5h-5.5zM3 11.5h5.5V17H3zM11.5 11.5H17V17h-5.5z',
  list: 'M3 5h14M3 10h14M3 15h14',
  arrow: 'M4 10h12M11 5l5 5-5 5',
  picture:
    'M4 3.5h12A1.5 1.5 0 0 1 17.5 5v10a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 15V5A1.5 1.5 0 0 1 4 3.5zM5.6 8a1.4 1.4 0 1 0 2.8 0 1.4 1.4 0 1 0-2.8 0M3 14.5l4.5-3.7 3 2.3 3-3 4 3.7',
  save: 'M4 3h9.5L17 6.5V16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM6.5 3v4.5h6V3M6 17v-5.5h8V17',
  undo: 'M7 4.5L3.5 8 7 11.5M4 8h8a4 4 0 0 1 0 8H9',
  redo: 'M13 4.5L16.5 8 13 11.5M16 8H8a4 4 0 0 0 0 8h3',
  select: 'M5 3l10.5 7.2-4.7 1-2.3 4.6z',
  rect: 'M3.5 5h13v10.5h-13z',
  ellipse: 'M3.5 10a6.5 6.5 0 1 0 13 0 6.5 6.5 0 1 0-13 0',
  arc: 'M4.7 14.5a7 7 0 1 1 10.6 0M10 10.5l3.2-3.2',
  text: 'M4.5 5.5V4h11v1.5M10 4v12M7.8 16h4.4',
  frame: 'M6 2.5v15M14 2.5v15M2.5 6h15M2.5 14h15',
  path: 'M4 16C5.5 6.5 14.5 13.5 16 4M2.7 16a1.3 1.3 0 1 0 2.6 0 1.3 1.3 0 1 0-2.6 0M14.7 4a1.3 1.3 0 1 0 2.6 0 1.3 1.3 0 1 0-2.6 0',
  snap: 'M5 3.5v6a5 5 0 0 0 10 0v-6M5 6.5h3M12 6.5h3M8 3.5v6a2 2 0 0 0 4 0v-6M5 3.5h3M12 3.5h3',
  phone:
    'M7 2.5h6A1.5 1.5 0 0 1 14.5 4v12a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.5 16V4A1.5 1.5 0 0 1 7 2.5zM9 15h2',
  link: 'M8.5 11.5a3 3 0 0 0 4.3 0l2.7-2.7a3 3 0 0 0-4.3-4.3L10 5.7M11.5 8.5a3 3 0 0 0-4.3 0L4.5 11.2a3 3 0 0 0 4.3 4.3L10 14.3',
  claude: 'M10 2.8v14.4M2.8 10h14.4M4.9 4.9l10.2 10.2M15.1 4.9L4.9 15.1',
  play: 'M6.5 4.2v11.6L15.5 10z',
  stop: 'M5.5 5.5h9v9h-9z',
  more: 'M4.5 10h.01M10 10h.01M15.5 10h.01',
  pin: 'M7 3h6l-.8 5.2 2.3 2.8h-9l2.3-2.8zM10 11v6',
  plus: 'M10 4v12M4 10h12',
  check: 'M4.5 10.5l3.7 3.7 7.3-8',
  chevron: 'M8 5.5l4.5 4.5L8 14.5',
  close: 'M5 5l10 10M15 5L5 15',
  fit: 'M3 7.5V3h4.5M12.5 3H17v4.5M17 12.5V17h-4.5M7.5 17H3v-4.5',
  shield: 'M10 2.5l6 2.2v4.6c0 3.9-2.5 6.9-6 8.2-3.5-1.3-6-4.3-6-8.2V4.7zM7.3 9.9l1.9 1.9 3.6-3.9',
  missing:
    'M2.5 5.5A1.5 1.5 0 0 1 4 4h3.6l2 2.2H16a1.5 1.5 0 0 1 1.5 1.5v7A1.5 1.5 0 0 1 16 16.2H4a1.5 1.5 0 0 1-1.5-1.5zM8 9.5l4 4M12 9.5l-4 4',
} as const;

export type IconName = keyof typeof ICONS;

/** Shapes that are solid rather than lines. */
const SOLID: ReadonlySet<IconName> = new Set(['play', 'stop']);

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill={SOLID.has(name) ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={name === 'more' ? 2.4 : 1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={ICONS[name]} />
    </svg>
  );
}
