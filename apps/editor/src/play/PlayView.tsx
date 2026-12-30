/**
 * The Play tab (07 § 7.15): transport controls, time scale and debug toggles above the stage
 * that hosts the sandboxed player iframe (08 § 8.1). The iframe and its protocol session are
 * attached by `attachPlayer`, which the protocol integration provides.
 */
import { useEffect, useMemo, useRef, useState } from 'react';

import { useEditor } from '../state/editor-store';
import { TIME_SCALES, usePlay, type PlayOptions } from '../state/play-store';
import { hasPassenger, isOpen } from '../vehicle/cars';
import { Choice } from '../vehicle/Choice';
import type { VehiclePlan } from '../vehicle/displays';
import { useOtherProjects } from '../vehicle/other-projects';
import { useOwnCabin } from '../vehicle/own-cabin';
import type { VehicleHost } from '../vehicle/vehicle-host';
import { VehiclePanel } from '../vehicle/VehiclePanel';
import { VehicleStage, type PictureRequest } from '../vehicle/VehicleStage';
import { useVehicle, type Seat } from '../vehicle/vehicle-store';
import { FeedQuestion } from './FeedQuestion';
import { LiveEditToggle } from './LiveEditToggle';

/** Mounts a running prototype into `stage`; returns a cleanup. Set by the Play integration. */
export type PlayerAttach = (stage: HTMLDivElement, runId: number) => () => void;

const TOGGLES: readonly { key: keyof PlayOptions; label: string; title: string }[] = [
  {
    key: 'inspect',
    label: 'Inspect',
    title: 'Pick nodes on the Play canvas instead of interacting',
  },
  { key: 'showTouches', label: 'Touches', title: 'Show touches' },
  { key: 'layoutBounds', label: 'Bounds', title: 'Show layout bounds' },
  { key: 'perfHud', label: 'Perf', title: 'Performance HUD' },
  {
    key: 'redrawFlashes',
    label: '3D flashes',
    title: '3D redraw flashes: outline each 3D viewport when it draws its scene again',
  },
];

export function PlayView({
  attach,
  vehicle,
}: {
  attach: PlayerAttach | null;
  /** The in-vehicle view. Absent: Play has only the flat view. */
  vehicle?: VehicleHost;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const runId = usePlay((s) => s.runId);
  const status = usePlay((s) => s.status);
  const error = usePlay((s) => s.error);
  const paused = usePlay((s) => s.paused);
  const timeScale = usePlay((s) => s.timeScale);
  const options = usePlay((s) => s.options);
  /** "Not now" holds until Play stops: the view closes then. */
  const [later, setLater] = useState(false);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || !attach) return;
    return attach(stage, runId);
  }, [attach, runId]);

  useEditor((s) => s.revision);
  // What the plan is made of besides the project: a model of one's own, other projects.
  useOwnCabin((s) => s.version);
  useOtherProjects((s) => s.projects);
  const inVehicle = useVehicle((s) => s.on) && vehicle !== undefined && attach !== null;
  const seat = useVehicle((s) => s.seat);
  const panel = useVehicle((s) => s.panel);
  const setVehicle = useVehicle((s) => s.set);
  const [picture, setPicture] = useState<PictureRequest | null>(null);
  // The same object while nothing in it changed: the stage draws only then.
  const planned = inVehicle ? JSON.stringify(vehicle.plan()) : null;
  const plan = useMemo(
    () => (planned === null ? null : (JSON.parse(planned) as VehiclePlan)),
    [planned],
  );

  const play = usePlay.getState();
  return (
    <div className={`play-view${plan !== null && panel ? ' with-vehicle-panel' : ''}`}>
      <div className="panel-toolbar play-toolbar" role="toolbar" aria-label="Play controls">
        <button
          type="button"
          className="secondary small-btn"
          title={paused ? 'Resume' : 'Pause'}
          onClick={() => play.setPaused(!paused)}
        >
          {paused ? '▶ Resume' : '❚❚ Pause'}
        </button>
        <button
          type="button"
          className="secondary small-btn"
          title="Step one frame"
          disabled={!paused}
          onClick={() => window.dispatchEvent(new CustomEvent('hmicraft:play-step'))}
        >
          ⇥ Step
        </button>
        <button
          type="button"
          className="secondary small-btn"
          title="Restart"
          onClick={() => play.restart()}
        >
          ↻ Restart
        </button>
        <label title="Time scale">
          Speed{' '}
          <select
            value={timeScale}
            aria-label="Time scale"
            onChange={(e) => play.setTimeScale(Number(e.target.value))}
          >
            {TIME_SCALES.map((s) => (
              <option key={s} value={s}>
                {s}×
              </option>
            ))}
          </select>
        </label>
        {TOGGLES.map((t) => (
          <label key={t.key} title={t.title}>
            <input
              type="checkbox"
              checked={options[t.key]}
              onChange={(e) => play.setOption(t.key, e.target.checked)}
            />{' '}
            {t.label}
          </label>
        ))}
        <LiveEditToggle />
        {vehicle !== undefined && (
          <Choice<'flat' | 'vehicle'>
            label="View"
            value={inVehicle ? 'vehicle' : 'flat'}
            options={[
              ['flat', 'Flat'],
              ['vehicle', 'In vehicle'],
            ]}
            onChange={(v) => setVehicle({ on: v === 'vehicle' })}
          />
        )}
        {inVehicle && (
          <>
            <Choice<Seat>
              label="Seat"
              value={plan === null || hasPassenger(plan.vehicle) ? seat : 'driver'}
              options={
                plan !== null && isOpen(plan.vehicle)
                  ? [
                      ['driver', 'Rider'],
                      ['passenger', 'Beside it'],
                    ]
                  : [
                      ['driver', 'Driver'],
                      ...(plan === null || hasPassenger(plan.vehicle)
                        ? [['passenger', 'Passenger'] as const]
                        : []),
                    ]
              }
              onChange={(next) => setVehicle({ seat: next })}
            />
            <button
              type="button"
              className="secondary small-btn"
              aria-expanded={panel}
              title="Displays, eyes and light of the in-vehicle view"
              onClick={() => setVehicle({ panel: !panel })}
            >
              Vehicle…
            </button>
          </>
        )}
        <span className="spacer" />
        <span className={`play-status ${status}`}>{statusText(status, error)}</span>
      </div>
      {!later && <FeedQuestion onLater={() => setLater(true)} />}
      <div className="play-stage" ref={stageRef}>
        {!attach && (
          <p className="panel-empty">The Play runtime is not available in this build yet.</p>
        )}
        {plan !== null && vehicle !== undefined && (
          <VehicleStage plan={plan} host={vehicle} onReady={setPicture} />
        )}
        {status === 'notResponding' && (
          <div className="play-alert" role="alert">
            Prototype stopped responding.{' '}
            <button type="button" onClick={() => play.restart()}>
              Restart
            </button>
          </div>
        )}
      </div>
      {plan !== null && panel && vehicle !== undefined && (
        <VehiclePanel
          plan={plan}
          screens={vehicle.screens()}
          readOnly={vehicle.readOnly()}
          change={(next, label) => vehicle.change(next, label)}
          files={vehicle}
          savePicture={
            picture === null ? null : () => vehicle.savePicture(() => picture.take(), seat)
          }
        />
      )}
    </div>
  );
}

function statusText(status: string, error: string | null): string {
  switch (status) {
    case 'starting':
      return 'Starting…';
    case 'running':
      return 'Running';
    case 'notResponding':
      return 'Not responding';
    case 'failed':
      return `Failed${error ? `: ${error}` : ''}`;
    default:
      return '';
  }
}
