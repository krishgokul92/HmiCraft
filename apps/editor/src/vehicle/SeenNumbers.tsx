/** How well the displays can be seen from the seat, beside the in-vehicle view (07 § 7.15). */
import { useState } from 'react';

import { usePlay } from '../state/play-store';
import { planeOf, seatLook } from './cabin';
import { isCycle, isOpen, peopleOf } from './cars';
import type { VehicleDisplayPlan, VehiclePlan } from './displays';
import { placeSeen } from './geometry';
import { coveredShare, MOST_DOWN, READABLE, type Cover } from './numbers';
import { inches, panelOf } from './panels';
import { displayOf, fontSizes, hardToRead, isCovered, textNumbers, type TextNumbers } from './seen';
import { coverOf, useSeen, viewpointOf } from './seen-store';
import { useVehicleLink } from './vehicle-link';
import type { Eyes, Seat } from './vehicle-store';

/** Hard to read texts that are listed at first. */
const FEW = 5;
const EYES: readonly Eyes[] = ['short', 'average', 'tall'];

export function percent(cover: Cover | null): string {
  if (cover === null || cover.cells.length === 0) return '…';
  const share = coveredShare(cover) * 100;
  return share > 0 && share < 0.5 ? '<1 %' : `${Math.round(share)} %`;
}

/** `other`: the text is in another project, whose nodes the Inspector does not know. */
function TextRow({ text, other }: { text: TextNumbers; other: boolean }) {
  const connection = useVehicleLink((s) => s.connection);
  const covered = isCovered(text);
  const small = text.reading === 'tooSmall' || text.reading === 'small';
  const needs = Math.ceil((text.size * READABLE.smallest) / text.angle);
  const good = Math.ceil((text.size * READABLE.acceptable) / text.angle);
  const px = Math.round(text.size * 2) / 2;
  // Rounded down: what reads as the limit has reached it.
  const angle = Math.floor(text.angle);
  return (
    <li>
      <button
        type="button"
        title={[
          ...(small
            ? [
                text.reading === 'tooSmall'
                  ? `Drawn at ${px} px: at least ${needs} px, better ${good} px`
                  : `Drawn at ${px} px: better ${good} px`,
              ]
            : []),
          ...(covered ? [`${Math.round(text.covered * 100)} % of it is covered`] : []),
          ...(other ? [] : ['Click to see it in the Inspector']),
        ].join('. ')}
        disabled={other}
        onMouseEnter={() => connection?.highlight(text.path)}
        onMouseLeave={() => connection?.highlight(usePlay.getState().picked?.path ?? null)}
        onClick={() => connection?.pick(text.path)}
      >
        <span className="vehicle-text">{text.text}</span>
        <span className={text.reading === 'tooSmall' || covered ? 'bad' : 'poor'}>
          {covered ? 'covered' : `${angle}′`}
        </span>
      </button>
    </li>
  );
}

function DisplayNumbers({
  plan,
  display: d,
  seat,
  eyes,
}: {
  plan: VehiclePlan;
  display: VehicleDisplayPlan;
  seat: Seat;
  eyes: Eyes;
}) {
  const { covers, texts, caps } = useSeen();
  const [all, setAll] = useState(false);
  const at = placeSeen(seatLook(plan, seat, eyes).eye, planeOf(plan, d.role));
  const down = Math.round(at.down);
  // The limit is one for cars: over a handlebar one looks down further, and nobody has set one.
  const low = !isCycle(plan.vehicle) && down > MOST_DOWN;
  const sizes = fontSizes(plan, d, seat, eyes, caps);
  const cover = (from: Parameters<typeof coverOf>[3]): Cover | null =>
    coverOf(covers, plan, d.role, from);
  const list = textNumbers(
    plan,
    d,
    texts[d.role] ?? [],
    cover(viewpointOf(seat, eyes)),
    seat,
    eyes,
    caps,
  );
  const hard = list.filter(hardToRead);
  return (
    <div className="vehicle-numbers">
      <h5>{d.role === 'cluster' ? 'Cluster' : 'Center screen'}</h5>
      <dl>
        <dt>Size</dt>
        <dd>
          {panelOf(d.role, d)?.id.replace(/w$/, '') ?? inches(d).toFixed(1)} in,{' '}
          {Math.round(d.width)} × {Math.round(d.height)} mm
        </dd>
        <dt>Distance</dt>
        <dd>{Math.round(at.distance * 100)} cm</dd>
        <dt>Looking down</dt>
        <dd
          className={low ? 'bad' : ''}
          title={`From the horizon to its middle${isCycle(plan.vehicle) ? '' : `; ${MOST_DOWN}° at most`}`}
        >
          {down}°{low && `, ${MOST_DOWN}° at most`}
        </dd>
        <dt>Covered</dt>
        <dd
          title={`By ${isCycle(plan.vehicle) ? '' : 'the steering wheel and '}everything${isCycle(plan.vehicle) ? '' : ' else'} in the way`}
        >
          {seat === 'passenger' ? (
            percent(cover('passenger'))
          ) : (
            <span className="vehicle-covers">
              {EYES.map((e) => (
                <span key={e} className={e === eyes ? 'now' : ''}>
                  {percent(cover(e))} <small>{e}</small>
                </span>
              ))}
            </span>
          )}
        </dd>
        {d.screen !== null && (
          <>
            <dt>Font size</dt>
            <dd
              title={`Capital letters of ${READABLE.smallest}, ${READABLE.acceptable} and ${READABLE.good} arcminutes`}
            >
              {sizes.smallest} px at least, {sizes.acceptable} px fine, {sizes.good} px good
            </dd>
          </>
        )}
      </dl>
      {list.length > 0 &&
        (hard.length === 0 ? (
          <p className="vehicle-hint">All texts on it can be read from here.</p>
        ) : (
          <>
            <p className="vehicle-hint">
              {hard.length === 1 ? '1 text is' : `${hard.length} texts are`} hard to read from here:
            </p>
            <ul aria-label="Hard to read">
              {(all ? hard : hard.slice(0, FEW)).map((t) => (
                <TextRow key={t.path} text={t} other={d.project !== undefined} />
              ))}
            </ul>
            {hard.length > FEW && (
              <button type="button" className="secondary small-btn" onClick={() => setAll(!all)}>
                {all ? 'Show fewer' : `Show all ${hard.length}`}
              </button>
            )}
          </>
        ))}
    </div>
  );
}

export function Numbers({ plan, seat, eyes }: { plan: VehiclePlan; seat: Seat; eyes: Eyes }) {
  const people = peopleOf(plan.vehicle);
  const title =
    seat === 'passenger' && isOpen(plan.vehicle)
      ? `Seen by ${people.passenger}`
      : `Seen from the ${people[seat]}'s seat`;
  return (
    <section aria-label={title}>
      <h4>{title}</h4>
      {(['cluster', 'center'] as const).map((role) => {
        const d = displayOf(plan, role);
        return d && <DisplayNumbers key={role} plan={plan} display={d} seat={seat} eyes={eyes} />;
      })}
      <p className="vehicle-hint">
        ′ is the height of capital letters as an angle: {READABLE.smallest}′ is the least,{' '}
        {READABLE.good}′ is good. A design aid, not a proof for an approval.
      </p>
    </section>
  );
}
