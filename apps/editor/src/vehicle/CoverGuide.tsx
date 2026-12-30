/**
 * What the steering wheel covers, on the design canvas (07 § 7.3, § 7.15): hatched for an average
 * driver, with lines for a short and a tall one.
 */
import type { DeviceProfile } from '@hmicraft/schema';
import { useEffect, useId, useMemo, useState } from 'react';

import { designToScreen, type ViewState } from '../canvas/viewport';
import { useEditor } from '../state/editor-store';
import { carName, isOwn, peopleOf } from './cars';
import { screensOf, vehiclePlan, type VehiclePlan } from './displays';
import { percent } from './SeenNumbers';
import { coverOutlines, type Cover } from './numbers';
import { readOwnCabin, useOwnCabin } from './own-cabin';
import { inches, panelOf, type DisplayRole, type Size } from './panels';
import { displayOf, NAMES } from './seen';
import { coverOf, useSeen, type Arrangement } from './seen-store';

/** Which display of the vehicle a screen is for: the one that shows it, else one of its size. */
export function roleOf(
  plan: VehiclePlan,
  screen: string,
  size: Size | undefined,
): DisplayRole | null {
  const roles = (['cluster', 'center'] as const).filter((r) => {
    const d = displayOf(plan, r);
    // The screens of another project are not on this canvas.
    return d !== null && d.project === undefined;
  });
  return (
    roles.find((r) => displayOf(plan, r)?.screen === screen) ??
    roles.find((r) => {
      const device = displayOf(plan, r)?.device;
      return size !== undefined && device?.width === size.width && device.height === size.height;
    }) ??
    null
  );
}

const sizeOf = ({ width, height }: Size): Size => ({ width, height });
const arrangementOf = (plan: VehiclePlan): Arrangement => ({
  vehicle: plan.vehicle,
  cluster: sizeOf(plan.cluster),
  center: plan.center && sizeOf(plan.center),
  places: plan.places,
});

const lines = new WeakMap<Cover, ReturnType<typeof coverOutlines>>();
function outlinesOf(cover: Cover): ReturnType<typeof coverOutlines> {
  const known = lines.get(cover) ?? coverOutlines(cover);
  lines.set(cover, known);
  return known;
}

export function CoverGuide({
  view,
  docId,
  device,
}: {
  view: ViewState;
  docId: string;
  device(): DeviceProfile;
}) {
  const store = useEditor((s) => s.session?.store);
  const revision = useEditor((s) => s.revision);
  const covers = useSeen((s) => s.covers);
  const ownCabin = useOwnCabin();
  const [problem, setProblem] = useState<{ asked: string; message: string } | null>(null);
  const hatch = useId();
  const plan = useMemo(() => {
    void [revision, ownCabin.version];
    return store === undefined ? null : vehiclePlan(store, device());
  }, [store, revision, device, ownCabin.version]);
  const model = plan !== null && isOwn(plan.vehicle) ? plan.model : undefined;
  useEffect(() => {
    if (model !== undefined) readOwnCabin(model);
  }, [model]);
  const waits = model !== undefined && ownCabin.state !== 'ready';
  const own = store && screensOf(store, device()).find((s) => s.id === docId);
  const role = plan === null ? null : roleOf(plan, docId, own);
  /** What has to be measured, as text: the same while nothing in it changed. */
  const asked =
    plan === null || role === null || waits ? null : JSON.stringify(arrangementOf(plan));
  useEffect(() => {
    if (asked === null) return;
    // The engine and the car load only when somebody asks for this.
    import('./measure')
      .then((m) => m.measureApart(JSON.parse(asked) as Arrangement))
      .catch((e: unknown) =>
        setProblem({ asked, message: e instanceof Error ? e.message : String(e) }),
      );
  }, [asked]);

  const display = plan === null || role === null ? null : displayOf(plan, role);
  // The display shows the design at its own size, whatever device the canvas shows it for.
  const { width, height } = display?.device ?? own ?? { width: 0, height: 0 };
  const [left, bottom] = designToScreen(view, [0, height]);
  const note = (text: string) => (
    <text className="cover-note" x={left} y={bottom + 18}>
      {text}
    </text>
  );
  if (plan === null || role === null || display === null) {
    return note('No display of the vehicle has this size: choose its screens in Play, In vehicle.');
  }
  if (waits) {
    return note(ownCabin.problem === null ? 'Reading your own model…' : ownCabin.problem);
  }
  if (problem !== null && problem.asked === asked) {
    return note(`What the wheel covers could not be measured: ${problem.message}`);
  }
  const [average, short, tall] = (['average', 'short', 'tall'] as const).map((from) =>
    coverOf(covers, plan, role, from),
  );
  if (!average || !short || !tall) return note('Measuring what the steering wheel covers…');
  const path = (cover: Cover): string =>
    outlinesOf(cover)
      .map((line) => {
        const at = line.map(([u, v]) =>
          designToScreen(view, [u * width, v * height])
            .map((c) => c.toFixed(1))
            .join(' '),
        );
        return `M${at.join('L')}Z`;
      })
      .join('');
  const size = `${panelOf(role, display)?.id.replace(/w$/, '') ?? inches(display).toFixed(1)} in`;
  return (
    <g className="cover-guide">
      <defs>
        <pattern
          id={hatch}
          width="7"
          height="7"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <line x1="0" y1="0" x2="0" y2="7" />
        </pattern>
      </defs>
      <path d={path(average)} fill={`url(#${hatch})`} />
      <path className="short" d={path(short)} />
      <path className="tall" d={path(tall)} />
      {note(
        `Covered for the ${peopleOf(plan.vehicle).driver} of the ${carName(plan.vehicle)} (${NAMES[role]}, ${size}): average ${percent(average)} (hatched), short ${percent(short)} (dots), tall ${percent(tall)} (dashes)`,
      )}
    </g>
  );
}
