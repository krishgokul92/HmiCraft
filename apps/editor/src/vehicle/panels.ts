/**
 * Common display panels by their visible area (in-vehicle view, 07 § 7.15). The inch number alone is
 * not enough: a usual 7 inch panel with 800 × 480 px has pixels 7.6 % wider than high.
 */
export interface Panel {
  id: string;
  label: string;
  /** Visible area, mm. */
  width: number;
  height: number;
  /** Design px it is usually made for. */
  px: readonly [number, number];
}

export const CLUSTER_PANELS: readonly Panel[] = [
  { id: '4.3', label: '4.3 in, 480 × 272', width: 95.04, height: 53.86, px: [480, 272] },
  { id: '5', label: '5 in, 800 × 480', width: 108, height: 64.8, px: [800, 480] },
  { id: '7w', label: '7 in, 800 × 480', width: 154.08, height: 85.92, px: [800, 480] },
  { id: '7', label: '7 in, 1024 × 600', width: 154.21, height: 85.92, px: [1024, 600] },
  { id: '8', label: '8 in, 1280 × 720', width: 177.1, height: 99.6, px: [1280, 720] },
  { id: '10.25', label: '10.25 in, 1920 × 720', width: 243.8, height: 91.4, px: [1920, 720] },
  { id: '12.3', label: '12.3 in, 1920 × 720', width: 292.03, height: 109.51, px: [1920, 720] },
  { id: '14', label: '14 in, 1920 × 720', width: 333, height: 125, px: [1920, 720] },
];

export const CENTER_PANELS: readonly Panel[] = [
  { id: '8', label: '8 in, 1280 × 720', width: 177.1, height: 99.6, px: [1280, 720] },
  { id: '10.1', label: '10.1 in, 1280 × 800', width: 216.96, height: 135.6, px: [1280, 800] },
  { id: '10.25', label: '10.25 in, 1920 × 720', width: 243.8, height: 91.4, px: [1920, 720] },
  { id: '12.3', label: '12.3 in, 1920 × 720', width: 292.03, height: 109.51, px: [1920, 720] },
  { id: '13.3', label: '13.3 in, 1920 × 1080', width: 294.5, height: 165.7, px: [1920, 1080] },
  { id: '15.4', label: '15.4 in, 1920 × 1200', width: 331.3, height: 207.1, px: [1920, 1200] },
];

export type DisplayRole = 'cluster' | 'center';

export const PANELS: Readonly<Record<DisplayRole, readonly Panel[]>> = {
  cluster: CLUSTER_PANELS,
  center: CENTER_PANELS,
};

export interface Size {
  width: number;
  height: number;
}

/** What the housings of a car take, mm: smallest and largest. */
export type Limits = Readonly<Record<keyof Size, readonly number[]>>;

/** What any vehicle takes; each says itself what fits (`CabinInfo.fits`). */
export const LIMITS: Readonly<Record<DisplayRole, Limits>> = {
  cluster: { width: [85, 340], height: [50, 130] },
  center: { width: [130, 350], height: [70, 220] },
};

const within = ({ width, height }: Size, limits: Limits): boolean =>
  width >= (limits.width[0] ?? 0) &&
  width <= (limits.width[1] ?? Infinity) &&
  height >= (limits.height[0] ?? 0) &&
  height <= (limits.height[1] ?? Infinity);

/** The panels that fit a car. */
export const panelsFor = (role: DisplayRole, limits: Limits): Panel[] =>
  PANELS[role].filter((p) => within(p, limits));

/** The panel with this visible area, if it is one of the list. */
export function panelOf(role: DisplayRole, size: Size): Panel | null {
  return (
    PANELS[role].find(
      (p) => Math.abs(p.width - size.width) < 0.05 && Math.abs(p.height - size.height) < 0.05,
    ) ?? null
  );
}

/** Diagonal in inches. */
export function inches(size: Size): number {
  return Math.hypot(size.width, size.height) / 25.4;
}

/**
 * How much wider than high a design's pixels are on a panel, as a part: 0 when they are square, 0.076
 * for 800 × 480 on the usual 7 inch panel. Round dials become ellipses by this much.
 */
export function pixelStretch(size: Size, design: Size): number {
  return size.width / design.width / (size.height / design.height) - 1;
}

/**
 * The size proposed for a design: the usual panel for its px, else one of its shape that fits. `small`:
 * on two wheels the usual panels are smaller.
 */
export function proposedSize(role: DisplayRole, design: Size, small = false): Size {
  const usual: Record<DisplayRole, string[]> = {
    cluster: small ? ['5'] : ['12.3', '7w'],
    center: ['15.4', '13.3'],
  };
  const same = PANELS[role].filter((p) => p.px[0] === design.width && p.px[1] === design.height);
  const panel = same.find((p) => usual[role].includes(p.id)) ?? same[0];
  if (panel !== undefined) return { width: panel.width, height: panel.height };
  const aspect = design.width / design.height;
  const most = role === 'cluster' ? { width: 292, height: 110 } : { width: 331, height: 207 };
  const width = Math.min(most.width, most.height * aspect);
  return fitted(role, { width, height: width / aspect });
}

/** Within what the housing takes. */
export function fitted(role: DisplayRole, size: Size, limits: Limits = LIMITS[role]): Size {
  const to = (v: number, [low = 0, high = Infinity]: readonly number[]): number =>
    Math.round(Math.min(high, Math.max(low, v)) * 100) / 100;
  return { width: to(size.width, limits.width), height: to(size.height, limits.height) };
}

/**
 * What a car shows of a display that is made for a larger housing: the usual panel of its shape, if one
 * comes near the largest that fits, else the largest of its shape.
 */
export function shownIn(role: DisplayRole, size: Size, limits: Limits): Size {
  if (within(size, limits)) return { width: size.width, height: size.height };
  const { width = 1, height = 1 } = { width: limits.width[1], height: limits.height[1] };
  const k = Math.min(1, width / size.width, height / size.height);
  const shape = size.width / size.height;
  const panel = panelsFor(role, limits)
    .filter((p) => Math.abs(p.width / p.height / shape - 1) < 0.01)
    .filter((p) => p.width <= size.width * k * 1.001 && p.width >= size.width * k * 0.85)
    .sort((a, b) => b.width - a.width)[0];
  if (panel !== undefined) return { width: panel.width, height: panel.height };
  return fitted(role, { width: size.width * k, height: size.height * k }, limits);
}
