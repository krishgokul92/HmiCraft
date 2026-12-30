/** The numbers of one's own vehicle: where wheel and displays are for its driver (07 § 7.15). */
import { NumInput } from '../ui/fields';
import { Choice } from './Choice';
import { carName, carOf, isCycle, isOwn, peopleOf } from './cars';
import type { VehiclePlan } from './displays';
import {
  eyesFromSeat,
  measuredPlaces,
  placeLimits,
  SEAT_BACKS,
  shownPlaces,
  withSeatBack,
  type PlaceField,
  type PlaceName,
  type Places,
  type Range,
} from './places';
import { useVehicle, type MeasuredFrom } from './vehicle-store';

const NAMES: Readonly<Record<PlaceName, string>> = {
  cluster: 'Cluster',
  wheel: 'Wheel',
  center: 'Center',
};
const LONG: Readonly<Record<PlaceName, string>> = {
  cluster: 'instrument cluster',
  wheel: 'steering wheel',
  center: 'center screen',
};
const FIELDS: readonly PlaceField[] = ['ahead', 'below', 'side', 'tilt', 'turn', 'diameter'];
const WORDS: Readonly<Record<PlaceField, readonly [string, string]>> = {
  ahead: ['Ahead', 'to its middle, forward, mm'],
  below: ['Below', 'to its middle, down, mm'],
  side: ['To the side', 'toward the middle of the car, mm'],
  tilt: ['Tilt °', 'how far the upper edge leans forward, degrees'],
  turn: ['Turned °', 'toward the driver, degrees'],
  diameter: ['Across', 'its diameter, mm'],
};

const tidy = (v: number): number => Math.round(v * 10) / 10;

/** How the numbers are typed: from the eyes, or from the seat reference point in front of and below them. */
function scale(field: PlaceField, from: MeasuredFrom, seatBack: number | undefined) {
  const { behind, above } = eyesFromSeat(seatBack);
  if (from === 'eyes' || (field !== 'ahead' && field !== 'below'))
    return { shown: tidy, stored: tidy, flipped: false };
  // Down from the eyes is up from the seat.
  return field === 'ahead'
    ? {
        shown: (v: number) => tidy(v - behind),
        stored: (v: number) => tidy(v + behind),
        flipped: false,
      }
    : {
        shown: (v: number) => tidy(above - v),
        stored: (v: number) => tidy(above - v),
        flipped: true,
      };
}

/** What a cabin cannot show, because something is in the way there. */
function misfit(plan: VehiclePlan, places: Places): string | null {
  const shown = shownPlaces(plan.vehicle, places);
  for (const name of ['cluster', 'wheel', 'center'] as const) {
    const [a, b] = [places[name], shown[name]];
    if (a === undefined || b === undefined || (name === 'center' && plan.center === null)) continue;
    if (name === 'center' && carOf(plan.vehicle).info.builtIn === true) continue;
    const side = (p: object): number => ('side' in p ? Number(p.side) : 0);
    const off = Math.hypot(a.ahead - b.ahead, a.below - b.below, side(a) - side(b));
    if (off > 0.5)
      return `There is no room for the ${LONG[name]} where the numbers have it: the ${carName(plan.vehicle)} shows it ${Math.round(off)} mm away.`;
  }
  return null;
}

export function PlacesTable({
  plan,
  readOnly,
  change,
}: {
  plan: VehiclePlan;
  readOnly: boolean;
  change(plan: VehiclePlan, label: string): void;
}) {
  const from = useVehicle((s) => s.from);
  const set = useVehicle((s) => s.set);
  const { vehicle, places } = plan;
  const { driver } = peopleOf(vehicle);
  const simple = isCycle(vehicle) || isOwn(vehicle);
  const title = 'Numbers of your own vehicle';
  const heading = (
    <h4>
      {isOwn(vehicle) ? 'Place of the eyes' : 'Own numbers'}
      <label
        className="vehicle-switch"
        title={`Type in where the displays${simple ? ' are' : ' and the wheel are'} in a vehicle of your own`}
      >
        <input
          type="checkbox"
          role="switch"
          aria-label={title}
          checked={places !== null}
          disabled={readOnly}
          onChange={(e) =>
            change(
              { ...plan, places: e.target.checked ? measuredPlaces(vehicle) : null },
              e.target.checked ? 'Use numbers of my own' : 'Use the measured numbers',
            )
          }
        />
      </label>
    </h4>
  );
  if (places === null) {
    return (
      <section aria-label={title}>
        {heading}
        <p className="vehicle-hint">
          {isOwn(vehicle)
            ? `As in the model. Switch it on to type in where the ${driver} looks from.`
            : `As measured on real vehicles. Switch it on to type in those of yours.`}
        </p>
      </section>
    );
  }
  const own = measuredPlaces(vehicle);
  const limits = placeLimits(vehicle, places);
  const names = (['cluster', 'wheel', 'center'] as const).filter(
    (n) => limits[n] !== undefined && (n !== 'center' || plan.center !== null),
  );
  const seat = !simple && from === 'seat';
  const commit = (name: PlaceName, field: PlaceField, value: number): void =>
    change(
      { ...plan, places: { ...places, [name]: { ...own[name], ...places[name], [field]: value } } },
      `Change where the ${LONG[name]} is`,
    );
  const cell = (name: PlaceName, field: PlaceField) => {
    const range: Range | undefined = limits[name]?.[field];
    const at = { ...own[name], ...places[name] } as Partial<Record<PlaceField, number>>;
    const value = at[field];
    if (range === undefined || value === undefined) return null;
    const { shown, stored, flipped } = scale(field, seat ? 'seat' : 'eyes', places.seatBack);
    const [a, b] = [shown(range[0]), shown(range[1])];
    const [min, max] = flipped ? [b, a] : [a, b];
    const word = seat && field === 'below' ? 'above the seat point' : WORDS[field][1];
    return (
      <NumInput
        label={`${NAMES[name]}: ${word}, ${min} to ${max}`}
        value={shown(value)}
        min={min}
        max={max}
        step={field === 'tilt' || field === 'turn' ? 1 : 5}
        disabled={readOnly}
        onCommit={(v) =>
          commit(name, field, stored(v ?? shown(own[name]?.[field as 'ahead'] ?? 0)))
        }
      />
    );
  };
  const problem = misfit(plan, places);
  return (
    <section aria-label={title}>
      {heading}
      {!simple && (
        <div className="vehicle-row">
          <span>From the</span>
          <Choice<MeasuredFrom>
            label="Measured from"
            value={from}
            options={[
              ['eyes', 'Eyes'],
              ['seat', 'Seat'],
            ]}
            onChange={(next) => set({ from: next })}
          />
        </div>
      )}
      <table className="vehicle-places">
        <thead>
          <tr>
            <th scope="col">mm</th>
            {names.map((n) => (
              <th key={n} scope="col">
                {simple ? 'Display' : NAMES[n]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {FIELDS.filter((f) => names.some((n) => limits[n]?.[f] !== undefined)).map((field) => (
            <tr key={field}>
              <th scope="row">{seat && field === 'below' ? 'Above' : WORDS[field][0]}</th>
              {names.map((n) => (
                <td key={n}>{cell(n, field)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {seat && (
        <label className="vehicle-row">
          <span>Seat back °</span>
          <NumInput
            label={`How far the seat back leans, ${SEAT_BACKS.join(' to ')} degrees`}
            value={places.seatBack ?? 25}
            min={SEAT_BACKS[0]}
            max={SEAT_BACKS[1]}
            step={1}
            disabled={readOnly}
            onCommit={(v = 25) =>
              change({ ...plan, places: withSeatBack(places, v) }, 'Change the seat back')
            }
          />
        </label>
      )}
      {problem !== null && (
        <p className="vehicle-hint" role="note">
          {problem}
        </p>
      )}
      <p className="vehicle-hint">
        {seat
          ? `From the seat reference point (SgRP) to the middle of each. The eyes of an average driver are ${Math.round(eyesFromSeat(places.seatBack).above)} mm above and ${Math.round(eyesFromSeat(places.seatBack).behind)} mm behind it.`
          : `From the eyes of an average ${driver} to the middle of ${simple ? 'the display' : 'each'}.`}
      </p>
    </section>
  );
}
