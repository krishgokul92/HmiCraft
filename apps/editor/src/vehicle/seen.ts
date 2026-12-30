/**
 * From the texts and covers of a view (`seen-store.ts`) to what the panel and the Problems list say
 * about them (07 § 7.15).
 */
import type { ShownText } from '@hmicraft/protocol';

import { planeOf, seatLook } from './cabin';
import { carName, isCycle, peopleOf } from './cars';
import type { VehicleDisplayPlan, VehiclePlan } from './displays';
import { placeSeen } from './geometry';
import {
  coveredPart,
  fontSizeFor,
  letterAngle,
  MOST_DOWN,
  READABLE,
  readingOf,
  type Cover,
  type Reading,
  type SeenDisplay,
} from './numbers';
import type { DisplayRole } from './panels';
import type { Eyes, Seat } from './vehicle-store';

export const displayOf = (plan: VehiclePlan, role: DisplayRole): VehicleDisplayPlan | null =>
  role === 'cluster' ? plan.cluster : plan.center;

export const NAMES: Readonly<Record<DisplayRole, string>> = {
  cluster: 'cluster',
  center: 'center screen',
};

/** A display as the formulas need it. */
export const seenDisplay = (plan: VehiclePlan, d: VehicleDisplayPlan): SeenDisplay => ({
  plane: planeOf(plan, d.role),
  meters: [d.width / 1000, d.height / 1000],
  design: { width: d.device.width, height: d.device.height },
});

/** Capital letters of a font family as a part of the font size. */
export type CapHeights = (family: string) => number;

export interface TextNumbers extends ShownText {
  /** How high its capital letters appear, arcminutes. */
  angle: number;
  reading: Reading;
  /** The covered part of it, 0 to 1. */
  covered: number;
}

/** From this part on, a text counts as covered. */
export const COVERED = 0.4;

export const isCovered = (t: Pick<TextNumbers, 'covered'>): boolean => t.covered >= COVERED;

/** The texts of a display with their numbers, the hardest to read first: covered ones, then small ones. */
export function textNumbers(
  plan: VehiclePlan,
  d: VehicleDisplayPlan,
  texts: readonly ShownText[],
  cover: Cover | null,
  seat: Seat,
  eyes: Eyes,
  caps: CapHeights,
): TextNumbers[] {
  const { eye } = seatLook(plan, seat, eyes);
  const seen = seenDisplay(plan, d);
  return texts
    .map((t) => {
      const angle = letterAngle(eye, seen, t, caps(t.family));
      const covered = cover === null ? 0 : coveredPart(cover, t.quad, seen.design);
      return { ...t, angle, reading: readingOf(angle), covered };
    })
    .sort((a, b) => Number(isCovered(b)) - Number(isCovered(a)) || a.angle - b.angle);
}

export const hardToRead = (t: TextNumbers): boolean =>
  t.reading === 'tooSmall' || t.reading === 'small' || isCovered(t);

/** Font sizes for a display, px: the smallest one, an acceptable and a good one. */
export function fontSizes(
  plan: VehiclePlan,
  d: VehicleDisplayPlan,
  seat: Seat,
  eyes: Eyes,
  caps: CapHeights,
): Record<keyof typeof READABLE, number> {
  const { eye } = seatLook(plan, seat, eyes);
  const seen = seenDisplay(plan, d);
  const size = (arcmin: number): number =>
    Math.ceil(fontSizeFor(arcmin, eye, seen, caps('Inter')) - 0.05);
  return {
    smallest: size(READABLE.smallest),
    acceptable: size(READABLE.acceptable),
    good: size(READABLE.good),
  };
}

// ---------------------------------------------------------------------------------- findings

/** Something the Problems list says about a node, or about the arrangement (no node). */
export interface Finding {
  code: 'vehicle.smallText' | 'vehicle.coveredText' | 'vehicle.lookingDown';
  path: string;
  /** What the text says or is called. */
  label: string;
  message: string;
}

const half = (v: number): string => (Math.round(v * 2) / 2).toString();
/** Rounded down: less than a limit never reads as the limit. */
const below = (v: number): string => (Math.floor(v * 2) / 2).toString();

/**
 * What crosses a limit for an average driver. `label`: the name of a text, which must not change
 * with its value.
 */
export function findingsOf(
  plan: VehiclePlan,
  texts: Partial<Record<DisplayRole, readonly ShownText[]>>,
  coverOf: (role: DisplayRole) => Cover | null,
  caps: CapHeights,
  label: (t: ShownText) => string,
): Finding[] {
  const car = carName(plan.vehicle);
  const cycle = isCycle(plan.vehicle);
  const { driver } = peopleOf(plan.vehicle);
  const out: Finding[] = [];
  for (const role of ['cluster', 'center'] as const) {
    const d = displayOf(plan, role);
    if (d === null) continue;
    const name = NAMES[role];
    const { down } = placeSeen(seatLook(plan, 'driver', 'average').eye, planeOf(plan, role));
    if (down > MOST_DOWN && !cycle) {
      out.push({
        code: 'vehicle.lookingDown',
        path: '',
        label: name,
        message: `The middle of the ${name} lies ${Math.round(down)}° below the horizon for an average driver (${car}); it should be ${MOST_DOWN}° at most.`,
      });
    }
    const list = textNumbers(plan, d, texts[role] ?? [], coverOf(role), 'driver', 'average', caps);
    // Of several instances of a component, the one that is hardest to read counts (`noteFindings`).
    for (const t of list.sort((x, y) => x.angle - y.angle)) {
      const says = label(t);
      if (t.reading === 'tooSmall') {
        const needs = Math.ceil((t.size * READABLE.smallest) / t.angle);
        out.push({
          code: 'vehicle.smallText',
          path: t.path,
          label: says,
          message: `“${says}” on the ${name} is too small to read from the ${driver}'s seat (${car}): its letters appear ${below(t.angle)} arcminutes high, ${READABLE.smallest} is the least. It is drawn at ${half(t.size)} px and needs ${needs} px.`,
        });
      }
      if (isCovered(t)) {
        out.push({
          code: 'vehicle.coveredText',
          path: t.path,
          label: says,
          message: `“${says}” on the ${name} is mostly covered for an average ${driver} (${car})${cycle ? '' : ', by the steering wheel or the housing'}.`,
        });
      }
    }
  }
  return out;
}
