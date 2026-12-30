/** The settings of the in-vehicle view beside the stage (07 § 7.15). */
import { useState } from 'react';

import { NumInput } from '../ui/fields';
import { Choice } from './Choice';
import {
  CARS,
  carName,
  carOf,
  hasCenter,
  hasPassenger,
  hasSides,
  isCycle,
  isOpen,
  isOwn,
  peopleOf,
  VEHICLES,
  vehicleOf,
  type Steering,
  type Trim,
  type VehicleId,
} from './cars';
import {
  inVehicle,
  sizedFor,
  type Screen,
  type VehicleDisplayPlan,
  type VehiclePlan,
} from './displays';
import { activeDeviceOf, useOtherProjects } from './other-projects';
import { PlacesTable } from './PlacesTable';
import { ProjectChoice } from './ProjectChoice';
import { Numbers } from './SeenNumbers';
import type { VehicleHost } from './vehicle-host';
import {
  fitted,
  inches,
  LIMITS,
  panelOf,
  panelsFor,
  pixelStretch,
  proposedSize,
  type DisplayRole,
  type Size,
} from './panels';
import { trimOf, useVehicle, type Ambient, type Eyes, type Mood } from './vehicle-store';
import './vehicle.css';

interface Props {
  plan: VehiclePlan;
  screens: readonly Screen[];
  readOnly: boolean;
  /** Changes the displays in the project. */
  change(plan: VehiclePlan, label: string): void;
  /** Absent while the cabin loads. */
  savePicture: (() => Promise<void>) | null;
  /** Files from outside the project: a model of one's own, other projects. */
  files: Pick<VehicleHost, 'useModel' | 'otherProjects' | 'pickProject' | 'readProject'>;
}

const TRIMS: Readonly<Record<Trim, string>> = {
  light: 'Light',
  dark: 'Dark',
  cognac: 'Cognac',
  graphite: 'Graphite',
  red: 'Red',
  white: 'White',
  mint: 'Mint',
  yellow: 'Yellow',
  green: 'Green',
};

const LINES: readonly (readonly [string, string])[] = [
  ['screens', 'Color of the screens'],
  ['#ffffff', 'White'],
  ['#ff9a4d', 'Amber'],
  ['#ff3b30', 'Red'],
  ['#4d8dff', 'Blue'],
  ['#35d0ba', 'Turquoise'],
  ['#a45cff', 'Violet'],
  ['off', 'Off'],
];

/** What a car has where it has no center screen. */
const INSTEAD: Readonly<Partial<Record<VehicleId, string>>> = {
  sedan: 'Vents, knobs and a shelf take its place.',
  suv: 'A clock in the wood takes its place.',
  coupe: 'Three round dials take its place.',
};

function DisplaySection({
  vehicle,
  title,
  display,
  screens,
  readOnly,
  change,
  files,
  children,
}: {
  vehicle: VehicleId;
  title: string;
  display: VehicleDisplayPlan;
  screens: readonly Screen[];
  readOnly: boolean;
  change(d: VehicleDisplayPlan, label: string): void;
  files: Props['files'];
  children?: React.ReactNode;
}) {
  const role: DisplayRole = display.role;
  const limits = carOf(vehicle).info.fits[role] ?? LIMITS[role];
  /** The other project whose screens are on the list. */
  const [folder, setFolder] = useState<string | null>(display.project ?? null);
  const [choosing, setChoosing] = useState(false);
  const other = useOtherProjects((s) => (folder === null ? undefined : s.projects[folder]));
  const [widest = 0, highest = 0] = [limits.width[1], limits.height[1]];
  const smaller = !isOwn(vehicle) && display.wanted.width - display.width > 0.05;
  const panel = panelOf(role, display);
  /** "Other size…" was chosen, though the size is still that of a panel. */
  const [custom, setCustom] = useState(false);
  const id = `vehicle-${role}`;
  const stretch = pixelStretch(display, display.device);
  const size = (next: Size): void =>
    change(
      { ...display, ...sizedFor(vehicle, role, fitted(role, next, limits)) },
      `Change the size of the ${title.toLowerCase()}`,
    );
  const show = (s: Screen | null, project: string | undefined): void => {
    const store =
      project === undefined ? undefined : useOtherProjects.getState().projects[project]?.store;
    const { project: _was, version: _read, waits: _waits, ...rest } = display;
    const next: VehicleDisplayPlan = {
      ...rest,
      screen: s?.id ?? null,
      ...(project === undefined || s === null ? {} : { project }),
      ...(s === null || store === undefined
        ? {}
        : { device: { ...activeDeviceOf(store), ...px(s) } }),
    };
    // A display of another shape needs another panel.
    const same =
      s === null || (s.width === display.device.width && s.height === display.device.height);
    change(
      same ? next : { ...next, ...sizedFor(vehicle, role, proposedSize(role, s, isOpen(vehicle))) },
      `Change what the ${title.toLowerCase()} shows`,
    );
  };
  return (
    <section aria-label={title}>
      <h4>
        {title}
        {children}
      </h4>
      <label className="vehicle-row" htmlFor={`${id}-screen`}>
        <span>Shows</span>
        <select
          id={`${id}-screen`}
          value={display.screen === null ? '' : `${display.project ?? ''}|${display.screen}`}
          disabled={readOnly}
          onChange={(e) => {
            const { value } = e.target;
            if (value === OTHER) {
              setChoosing(true);
              return;
            }
            const cut = value.lastIndexOf('|');
            const project = cut > 0 ? value.slice(0, cut) : undefined;
            const list = project === undefined ? screens : (other?.screens ?? []);
            show(list.find((x) => x.id === value.slice(cut + 1)) ?? null, project);
          }}
        >
          <option value="">Nothing (off)</option>
          {screens.map((s) => (
            <option key={s.id} value={`|${s.id}`}>
              {s.name}
            </option>
          ))}
          {folder !== null && (
            <optgroup label={`Project ${other?.name ?? folder}`}>
              {(other?.screens ?? []).map((s) => (
                <option key={s.id} value={`${folder}|${s.id}`}>
                  {s.name}
                </option>
              ))}
              {display.project === folder && display.waits !== undefined && (
                <option value={`${folder}|${display.screen ?? ''}`}>
                  {display.waits === 'loading' ? 'Loading…' : 'Not there'}
                </option>
              )}
            </optgroup>
          )}
          <option value={OTHER}>A screen of another project…</option>
        </select>
      </label>
      {choosing && !readOnly && (
        <ProjectChoice
          files={files}
          onCancel={() => setChoosing(false)}
          onChoose={(next) => {
            setChoosing(false);
            setFolder(next);
            const known = useOtherProjects.getState().projects[next];
            const first = known && firstScreen(known.screens, role);
            if (first) show(first, next);
          }}
        />
      )}
      {display.project !== undefined && display.waits === undefined && (
        <p className="vehicle-hint">From the project “{other?.name ?? display.project}”.</p>
      )}
      {display.waits === 'missing' && display.project !== undefined && (
        <p className="vehicle-hint" role="note">
          The project {display.project} cannot be shown:{' '}
          {other?.problem ?? 'the screen is not in it'}. The display stays off.
        </p>
      )}
      {isOwn(vehicle) ? (
        <p className="vehicle-hint">
          In the model it is {Math.round(display.width)} × {Math.round(display.height)} mm (
          {inches(display).toFixed(1)} in).
        </p>
      ) : (
        <label className="vehicle-row" htmlFor={`${id}-size`}>
          <span>Size</span>
          <select
            id={`${id}-size`}
            value={custom || panel === null ? 'custom' : panel.id}
            disabled={readOnly}
            onChange={(e) => {
              const p = panelsFor(role, limits).find((x) => x.id === e.target.value);
              setCustom(p === undefined);
              if (p !== undefined) size(p);
            }}
          >
            {panelsFor(role, limits).map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
            <option value="custom">Other size…</option>
          </select>
        </label>
      )}
      {!isOwn(vehicle) && (custom || panel === null) && (
        <div className="vehicle-row">
          <span>Visible, mm</span>
          <span className="vehicle-mm">
            <NumInput
              label={`${title}: visible width, ${limits.width.join(' to ')} mm`}
              value={display.width}
              min={limits.width[0]}
              max={widest}
              step={1}
              disabled={readOnly}
              onCommit={(width = display.width) => size({ width, height: display.height })}
            />
            ×
            <NumInput
              label={`${title}: visible height, ${limits.height.join(' to ')} mm`}
              value={display.height}
              min={limits.height[0]}
              max={highest}
              step={1}
              disabled={readOnly}
              onCommit={(height = display.height) => size({ width: display.width, height })}
            />
          </span>
        </div>
      )}
      {smaller && (
        <p className="vehicle-hint" role="note">
          The {carName(vehicle)} takes up to {widest} × {highest} mm here. In another vehicle the
          display has its {inches(display.wanted).toFixed(1)} inches again.
        </p>
      )}
      {Math.abs(stretch) > 0.02 && display.screen !== null && (
        <p className="vehicle-hint" role="note">
          Made for {display.device.width} × {display.device.height} px: on this panel everything is{' '}
          {(Math.abs(stretch) * 100).toFixed(Math.abs(stretch) < 0.1 ? 1 : 0)} %{' '}
          {stretch > 0 ? 'wider' : 'narrower'} than designed.
        </p>
      )}
    </section>
  );
}

/** The last choice of the lists: more to choose from. */
const OTHER = '*other';
const px = ({ width, height }: Size): Size => ({ width, height });

/** Of another project: the screen that fits the display best, else its first one. */
function firstScreen(screens: readonly Screen[], role: DisplayRole): Screen | undefined {
  const wide = (s: Screen): boolean => s.width / s.height >= 2.2;
  return (
    screens.find((s) => !s.board && (role === 'cluster' ? wide(s) : !wide(s))) ??
    screens.find((s) => !s.board) ??
    screens[0]
  );
}

export function VehiclePanel({ plan, screens, readOnly, change, savePicture, files }: Props) {
  const prefs = useVehicle();
  const [saving, setSaving] = useState(false);
  const { vehicle, steering } = plan;
  const car = carOf(vehicle);
  const cycle = isCycle(vehicle);
  const own = isOwn(vehicle);
  const seat = hasPassenger(vehicle) ? prefs.seat : 'driver';
  const trim = trimOf(prefs, vehicle);
  const { driver } = peopleOf(vehicle);
  return (
    <aside className="vehicle-panel" aria-label="In-vehicle view">
      <section aria-label="Vehicle">
        <h4>Vehicle</h4>
        <label className="vehicle-row" htmlFor="vehicle-car">
          <span>Type</span>
          <select
            id="vehicle-car"
            value={vehicle}
            disabled={readOnly}
            onChange={(e) => {
              const next = vehicleOf(e.target.value);
              if (isOwn(next)) void files.useModel(plan, plan.model === undefined);
              else change(inVehicle(plan, next), 'Change the vehicle');
            }}
          >
            {VEHICLES.map((v) => (
              <option key={v} value={v}>
                {CARS[v].label}
              </option>
            ))}
            <option value="own">
              Your own model{plan.model === undefined ? '…' : ` (${plan.model.split('/').pop()})`}
            </option>
          </select>
        </label>
        {own && (
          <button
            type="button"
            className="secondary small-btn"
            disabled={readOnly}
            onClick={() => void files.useModel(plan)}
          >
            Another file…
          </button>
        )}
        {hasSides(vehicle) && (
          <div className="vehicle-row">
            <span>Driver sits</span>
            <Choice<Steering>
              label="The driver sits on the"
              value={steering}
              disabled={readOnly}
              options={[
                ['left', 'Left'],
                ['right', 'Right'],
              ]}
              onChange={(side) =>
                change({ ...plan, steering: side }, 'Change the side of the driver')
              }
            />
          </div>
        )}
      </section>
      <DisplaySection
        vehicle={vehicle}
        title="Instrument cluster"
        display={plan.cluster}
        screens={screens}
        readOnly={readOnly}
        files={files}
        change={(cluster, label) => change({ ...plan, cluster }, label)}
      />
      {hasCenter(vehicle) &&
        (plan.center === null ? (
          <section aria-label="Center screen">
            <h4>
              Center screen
              <CenterSwitch plan={plan} screens={screens} readOnly={readOnly} change={change} />
            </h4>
            <p className="vehicle-hint">{INSTEAD[vehicle] ?? 'It is dark in the model.'}</p>
          </section>
        ) : (
          <DisplaySection
            vehicle={vehicle}
            title="Center screen"
            display={plan.center}
            screens={screens}
            readOnly={readOnly}
            files={files}
            change={(center, label) => change({ ...plan, center }, label)}
          >
            <CenterSwitch plan={plan} screens={screens} readOnly={readOnly} change={change} />
          </DisplaySection>
        ))}
      <PlacesTable plan={plan} readOnly={readOnly} change={change} />
      <section aria-label="Eyes">
        <h4>{`Eyes of the ${driver}`}</h4>
        <Choice<Eyes>
          label={`Eyes of the ${driver}`}
          value={prefs.eyes}
          options={[
            ['short', 'Short'],
            ['average', 'Average'],
            ['tall', 'Tall'],
          ]}
          onChange={(eyes) => prefs.set({ eyes })}
        />
      </section>
      <Numbers plan={plan} seat={seat} eyes={prefs.eyes} />
      <section aria-label="Light">
        <h4>Light</h4>
        <Choice<Mood>
          label="Light"
          value={prefs.mood}
          options={[
            ['day', 'Day'],
            ['dusk', 'Dusk'],
            ['night', 'Night'],
          ]}
          onChange={(mood) => prefs.set({ mood })}
        />
        {prefs.mood !== 'day' && !cycle && !own && (
          <label className="vehicle-row" htmlFor="vehicle-lines">
            <span>Light lines</span>
            <select
              id="vehicle-lines"
              value={prefs.ambient}
              onChange={(e) => prefs.set({ ambient: e.target.value as Ambient })}
            >
              {LINES.map(([id, text]) => (
                <option key={id} value={id}>
                  {text}
                </option>
              ))}
            </select>
          </label>
        )}
      </section>
      {trim !== null && (
        <section aria-label="Trim">
          <h4>Trim</h4>
          <Choice<Trim>
            label="Trim"
            value={trim}
            options={car.trims.map((t) => [t, TRIMS[t]])}
            onChange={(next) => prefs.set({ trims: { ...prefs.trims, [vehicle]: next } })}
          />
        </section>
      )}
      <button
        type="button"
        className="primary"
        disabled={savePicture === null || saving}
        onClick={() => {
          if (savePicture === null) return;
          setSaving(true);
          void savePicture().finally(() => setSaving(false));
        }}
      >
        {saving ? 'Saving…' : 'Save picture…'}
      </button>
    </aside>
  );
}

function CenterSwitch({
  plan,
  screens,
  readOnly,
  change,
}: Pick<Props, 'plan' | 'screens' | 'readOnly' | 'change'>) {
  return (
    <label className="vehicle-switch" title="Whether the car has a center screen">
      <input
        type="checkbox"
        role="switch"
        aria-label="Center screen"
        checked={plan.center !== null}
        disabled={readOnly}
        onChange={(e) => {
          if (!e.target.checked) {
            change({ ...plan, center: null }, 'Take the center screen away');
            return;
          }
          const other = screens.find(
            (s) => s.id !== plan.cluster.screen && s.width / s.height < 2.2 && s.width > 1024,
          );
          const device = other ?? { width: 1920, height: 1200 };
          change(
            {
              ...plan,
              center: {
                role: 'center',
                screen: other?.id ?? null,
                device: {
                  id: 'dev_vehicle_center',
                  name: 'Center screen',
                  width: device.width,
                  height: device.height,
                  class: 'embedded',
                },
                ...sizedFor(plan.vehicle, 'center', proposedSize('center', device)),
              },
            },
            'Add a center screen',
          );
        }}
      />
    </label>
  );
}
