/**
 * What is known about the view from the seats (07 § 7.15): what covers the displays of an arrangement,
 * and the texts the running prototype shows. The stage and the design canvas fill it, the panel, the
 * canvas and the Problems list read it.
 */
import type { ShownText } from '@hmicraft/protocol';
import { create } from 'zustand';

import { isOwn, ownNumber, type VehicleId } from './cars';
import type { VehiclePlan } from './displays';
import { INTER_CAPS, mirroredCover, type Cover } from './numbers';
import type { CapHeights } from './seen';
import type { DisplayRole, Size } from './panels';
import type { Places } from './places';
import type { Eyes, Seat } from './vehicle-store';

/** From where a display is looked at. The passenger is of average height. */
export type Viewpoint = Eyes | 'passenger';
export const VIEWPOINTS: readonly Viewpoint[] = ['average', 'short', 'tall', 'passenger'];
export const viewpointOf = (seat: Seat, eyes: Eyes): Viewpoint =>
  seat === 'driver' ? eyes : 'passenger';

export interface Arrangement {
  vehicle: VehicleId;
  cluster: Size;
  center: Size | null;
  /** Null: everything is where it was measured. */
  places: Places | null;
}

/** The same car with displays of the same sizes at the same places: the same things cover them. */
export const arrangementKey = ({ vehicle, cluster, center, places }: Arrangement): string => {
  const size = (d: Size): string => `${d.width}x${d.height}`;
  const car = isOwn(vehicle) ? `own-${ownNumber()}` : vehicle;
  const at = places === null ? '' : ` ${JSON.stringify(places)}`;
  return `${car} ${size(cluster)} ${center === null ? '-' : size(center)}${at}`;
};

type Covers = Partial<Record<`${DisplayRole} ${Viewpoint}`, Cover>>;

interface SeenState {
  /** By arrangement, with the driver on the left. */
  covers: Readonly<Record<string, Covers>>;
  /** The texts on the displays of the running view. */
  texts: Partial<Record<DisplayRole, readonly ShownText[]>>;
  /** Letter heights of the project's fonts. */
  caps: CapHeights;
  setCover(key: string, role: DisplayRole, from: Viewpoint, cover: Cover): void;
}

export const useSeen = create<SeenState>()((set) => ({
  covers: {},
  texts: {},
  caps: () => INTER_CAPS,
  setCover: (key, role, from, cover) =>
    set((s) => ({
      covers: { ...s.covers, [key]: { ...s.covers[key], [`${role} ${from}`]: cover } },
    })),
}));

/** What is still to be measured for an arrangement. */
export function missingCovers(at: Arrangement): { role: DisplayRole; from: Viewpoint }[] {
  const known = useSeen.getState().covers[arrangementKey(at)] ?? {};
  const roles: DisplayRole[] = at.center === null ? ['cluster'] : ['cluster', 'center'];
  return VIEWPOINTS.flatMap((from) => roles.map((role) => ({ role, from }))).filter(
    ({ role, from }) => known[`${role} ${from}`] === undefined,
  );
}

const mirrored = new WeakMap<Cover, Cover>();

/** What covers a display in this car, as it is seen: also with the driver on the right. */
export function coverOf(
  covers: SeenState['covers'],
  plan: Pick<VehiclePlan, 'vehicle' | 'steering' | 'cluster' | 'center' | 'places'>,
  role: DisplayRole,
  from: Viewpoint,
): Cover | null {
  const cover = covers[arrangementKey(plan)]?.[`${role} ${from}`] ?? null;
  if (cover === null || plan.steering === 'left') return cover;
  const known = mirrored.get(cover) ?? mirroredCover(cover);
  mirrored.set(cover, known);
  return known;
}
