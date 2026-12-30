/**
 * Measures what covers the displays (07 § 7.15): with the cabin of the in-vehicle view while it stands
 * still, or apart from it for the design canvas (07 § 7.3).
 */
import { createNativeBackend } from '@hmicraft/renderer-native';
import { NATIVE_ENGINE_FILES } from '@hmicraft/renderer-native/files';

import { Cabin } from './cabin';
import type { Rgb } from './cabin-look';
import {
  arrangementKey,
  missingCovers,
  useSeen,
  type Arrangement,
  type Viewpoint,
} from './seen-store';
import type { Cover } from './numbers';
import type { Eyes, Seat } from './vehicle-store';

const BLACK: Rgb = [0, 0, 0];
const NOTHING: Cover = { cols: 0, rows: 0, cells: [] };

export const personAt = (from: Viewpoint): [Seat, Eyes] =>
  from === 'passenger' ? ['passenger', 'average'] : ['driver', from];

/** Measures the next missing thing; false when there was none. */
export function measureOne(cabin: Cabin, at: Arrangement): boolean {
  const [next] = missingCovers(at);
  if (next === undefined) return false;
  const cover = cabin.cover(next.role, ...personAt(next.from)) ?? NOTHING;
  useSeen.getState().setCover(arrangementKey(at), next.role, next.from, cover);
  return true;
}

/** The measurements on their way, by arrangement. */
const running = new Map<string, Promise<void>>();

export function measureApart(at: Arrangement): Promise<void> {
  const key = arrangementKey(at);
  const now = running.get(key);
  if (now !== undefined) return now;
  const work = measure(at).finally(() => running.delete(key));
  running.set(key, work);
  return work;
}

/** With a cabin without light in a canvas nobody sees, which is put away after it. */
async function measure(at: Arrangement): Promise<void> {
  if (missingCovers(at).length === 0) return;
  const backend = await createNativeBackend({
    width: 1200,
    height: 680,
    resolution: 1,
    background: '#00000000',
    missingImage: 'transparent',
    // Its light and street are not loaded: nobody looks at it.
    logger: { warn: () => undefined },
    files: NATIVE_ENGINE_FILES,
  });
  let cabin: Cabin | null = null;
  try {
    cabin = await Cabin.create(backend, at.vehicle);
    cabin.arrange({
      cluster: { ...at.cluster, on: true },
      center: at.center === null ? null : { ...at.center, on: true },
      steering: 'left',
      mood: 'day',
      ambient: 'off',
      trim: null,
      places: at.places,
      glow: { cluster: BLACK, center: BLACK },
    });
    while (measureOne(cabin, at)) await new Promise((done) => setTimeout(done, 0));
  } finally {
    if (cabin !== null) cabin.dispose();
    else backend.dispose();
  }
}
