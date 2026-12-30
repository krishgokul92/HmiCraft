/**
 * Looks at the texts of the running displays from time to time, for the numbers beside the view and
 * for the Problems list (07 § 7.15).
 */
import type { ShownText } from '@hmicraft/protocol';
import { useEffect } from 'react';

import type { VehiclePlan } from './displays';
import type { DisplayRole } from './panels';
import { useSeen } from './seen-store';
import type { VehicleHost } from './vehicle-host';
import { useVehicleLink } from './vehicle-link';

const FIRST_MS = 500;
const EVERY_MS = 1500;

export type SeenTexts = Partial<Record<DisplayRole, readonly ShownText[]>>;

/** The texts that stand where they stood the last time: not those of a screen that comes or goes. */
export function standing(now: SeenTexts, before: SeenTexts): SeenTexts {
  const near = (a: number, b: number): boolean => Math.abs(a - b) <= 1 + Math.abs(b) * 0.005;
  const out: SeenTexts = {};
  for (const role of ['cluster', 'center'] as const) {
    const old = new Map((before[role] ?? []).map((t) => [t.path, t]));
    out[role] = (now[role] ?? []).filter((t) => {
      const o = old.get(t.path);
      if (o === undefined || Math.abs(o.size - t.size) > t.size * 0.01) return false;
      // The upper edge: numbers get wider and narrower while they count.
      return near(t.quad[0]?.[1] ?? 0, o.quad[0]?.[1] ?? 0);
    });
  }
  return out;
}

export function useWatchedTexts(plan: VehiclePlan, host: VehicleHost): void {
  const connection = useVehicleLink((s) => s.connection);
  useEffect(() => {
    if (connection === null) return;
    let stopped = false;
    let before: SeenTexts = {};
    let timer: ReturnType<typeof setTimeout>;
    const look = async (): Promise<void> => {
      try {
        const [{ displays }, caps] = await Promise.all([connection.texts(), host.capHeights()]);
        if (stopped) return;
        const texts: SeenTexts = {};
        const ofThis: SeenTexts = {};
        connection.roles.forEach((role, i) => {
          if (role === null) return;
          texts[role] = displays[i] ?? [];
          if (connection.others[i] !== true) ofThis[role] = texts[role];
        });
        useSeen.setState({ texts, caps });
        // The Problems list is about this project.
        host.note(plan, standing(ofThis, before), caps, connection.where);
        before = texts;
      } catch {
        // The page is busy or gone: the next look tells.
      }
      if (!stopped) timer = setTimeout(() => void look(), EVERY_MS);
    };
    timer = setTimeout(() => void look(), FIRST_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
      useSeen.setState({ texts: {} });
    };
  }, [connection, plan, host]);
}
