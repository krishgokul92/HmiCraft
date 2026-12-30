/**
 * The in-vehicle view over the running prototype (07 § 7.15): draws the cabin, tells the Play page
 * where its displays are seen, and turns the head. The Play page lies below; clicks and touches on a
 * display reach it directly, those beside one come back as `look`.
 */
import type { LookPayload, VehiclePayload } from '@hmicraft/protocol';
import { createNativeBackend, type NativeBackend } from '@hmicraft/renderer-native';
import { NATIVE_ENGINE_FILES } from '@hmicraft/renderer-native/files';
import { useEffect, useRef, useState } from 'react';

import { Cabin, planeOf, seatLook } from './cabin';
import type { CabinState, Rgb } from './cabin-look';
import { isOpen, isOwn } from './cars';
import type { VehiclePlan } from './displays';
import {
  closeLook,
  displayMatrix,
  drawnSize,
  fovFor,
  pitchOf,
  turned,
  type Look,
} from './geometry';
import { measureOne } from './measure';
import { useOwnCabin } from './own-cabin';
import type { DisplayRole } from './panels';
import { composePicture, PICTURE_SIZE } from './picture';
import { displayOf } from './seen';
import { missingCovers } from './seen-store';
import { useWatchedTexts } from './use-watched';
import type { VehicleHost } from './vehicle-host';
import { useVehicleLink, type VehicleConnection } from './vehicle-link';
import { trimOf, useVehicle, type VehiclePrefs } from './vehicle-store';

const BLACK: Rgb = [0, 0, 0];
/** The upper edge of the street around a two-wheeler, degrees above the horizon. */
const STREET_TOP = 25;
/** How long the eyes take to a closer look and back, ms. */
const CLOSER_MS = 160;
/** The head stands still when it did not turn for this long, ms. */
const STANDING_MS = 150;

/** Keys belong to the field that is being filled in. */
const isTyping = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable || target.matches('input:not([type=checkbox]), textarea, select'));

const meters = (d: { width: number; height: number }): [number, number] => [
  d.width / 1000,
  d.height / 1000,
];

/** What the cabin shows for a plan, with the light of the running displays. */
export function cabinState(
  plan: VehiclePlan,
  prefs: VehiclePrefs,
  connection: VehicleConnection | null,
  light: readonly Rgb[],
): CabinState {
  const runs = (role: DisplayRole): boolean => connection?.roles.includes(role) === true;
  const glow = (role: DisplayRole): Rgb =>
    (runs(role) ? light[connection?.roles.indexOf(role) ?? -1] : undefined) ?? BLACK;
  const { cluster, center } = plan;
  return {
    cluster: { width: cluster.width, height: cluster.height, on: runs('cluster') },
    center:
      center === null ? null : { width: center.width, height: center.height, on: runs('center') },
    steering: plan.steering,
    mood: prefs.mood,
    ambient: prefs.ambient,
    trim: trimOf(prefs, plan.vehicle),
    places: plan.places,
    glow: { cluster: glow('cluster'), center: glow('center') },
  };
}

/** The displays as the Play page needs them, for a stage of `width` × `height` CSS px. */
export function displayPayload(
  plan: VehiclePlan,
  connection: VehicleConnection,
  look: Look,
  width: number,
  height: number,
  light: boolean,
  closer = false,
): NonNullable<VehiclePayload> {
  return {
    light,
    ...(closer ? { closer } : {}),
    displays: connection.roles.map((role, i) => {
      const d = role === null ? null : displayOf(plan, role);
      const design = connection.sizes[i];
      if (role === null || d === null || design === undefined) return null;
      const matrix = displayMatrix(look, width, height, planeOf(plan, role), meters(d));
      return matrix === null ? null : { matrix, ...drawnSize(matrix, design) };
    }),
  };
}

/** Turning the head and looking closer; it draws when something moved. */
class Eyes {
  private yaw = 0;
  private pitch = 0;
  /** Part of the seat's view: smaller is closer. */
  private zoom = 1;
  private closer: { role: DisplayRole; from: Look } | null = null;
  private from: Look | null = null;
  private since = 0;

  constructor(
    private plan: VehiclePlan,
    private prefs: VehiclePrefs,
    private readonly moved: () => void,
  ) {}

  set(plan: VehiclePlan, prefs: VehiclePrefs): void {
    if (prefs.seat !== this.prefs.seat || plan.steering !== this.plan.steering) this.reset();
    this.plan = plan;
    this.prefs = prefs;
    this.moved();
  }

  reset(): void {
    this.yaw = this.pitch = 0;
    this.zoom = 1;
    this.moved();
  }

  handle(
    look: LookPayload,
    roles: readonly (DisplayRole | null)[],
    width: number,
    height: number,
  ): void {
    if (look.kind === 'reset') this.reset();
    else if (look.kind === 'drag') {
      const degrees = this.steady(width, height).fov / Math.max(1, height);
      this.yaw = Math.min(120, Math.max(-120, this.yaw - look.dx * degrees));
      this.pitch = Math.max(-60, this.pitch + look.dy * degrees);
      this.pitch = Math.min(60, this.highest(width, height), this.pitch);
    } else if (look.kind === 'zoom') {
      this.zoom = Math.min(1.35, Math.max(0.2, this.zoom * 2 ** (look.delta / 600)));
    } else {
      const role = look.display === null ? null : (roles[look.display] ?? null);
      this.from = this.now(width, height);
      this.since = performance.now();
      this.closer = role === null ? null : { role, from: this.from };
    }
    this.moved();
  }

  private steady(width: number, height: number): Look {
    const seat = seatLook(this.plan, this.prefs.seat, this.prefs.eyes);
    const pitch = Math.min(this.pitch, this.highest(width, height));
    const look = turned(seat, this.yaw, pitch);
    return { ...look, fov: this.fov(look, width, height) };
  }

  private fov(look: Look, width: number, height: number): number {
    return Math.min(110, fovFor(look.fov, width, height) * this.zoom);
  }

  /** How far up the head can turn: no roof hides where the street around a two-wheeler ends. */
  private highest(width: number, height: number): number {
    if (!isOpen(this.plan.vehicle)) return Infinity;
    const seat = seatLook(this.plan, this.prefs.seat, this.prefs.eyes);
    return STREET_TOP - this.fov(seat, width, height) / 2 - pitchOf(seat);
  }

  /** Where the eyes look now. */
  now(width: number, height: number): Look {
    const role = this.closer?.role;
    const display = role === undefined ? null : displayOf(this.plan, role);
    const steady = this.steady(width, height);
    const goal =
      role !== undefined && display !== null
        ? closeLook(
            steady.eye,
            planeOf(this.plan, role),
            meters(display),
            width / Math.max(1, height),
          )
        : steady;
    const t = (performance.now() - this.since) / CLOSER_MS;
    if (this.from === null || t >= 1) {
      this.from = null;
      return goal;
    }
    const k = t * t * (3 - 2 * t);
    const { from } = this;
    const mix = (a: number, b: number): number => a + (b - a) * k;
    return {
      eye: goal.eye,
      target: [
        mix(from.target[0], goal.target[0]),
        mix(from.target[1], goal.target[1]),
        mix(from.target[2], goal.target[2]),
      ],
      fov: mix(from.fov, goal.fov),
    };
  }

  get moving(): boolean {
    return this.from !== null;
  }
}

export interface PictureRequest {
  /** Makes the picture, or throws with what is wrong. */
  take(): Promise<Uint8Array>;
}

interface Props {
  plan: VehiclePlan;
  host: VehicleHost;
  onReady(picture: PictureRequest | null): void;
}

/**
 * The cabin is made anew for another car, and when the graphics context was lost: that takes the
 * stored light with it.
 */
export function VehicleStage(props: Props) {
  const [round, setRound] = useState(0);
  const { plan, host } = props;
  useWatchedTexts(plan, host);
  const own = useOwnCabin();
  useEffect(() => host.prepare(plan), [host, plan]);
  // The displays go back to the flat view with the stage, not between two cars.
  useEffect(() => () => useVehicleLink.getState().connection?.send(null), []);
  if (isOwn(plan.vehicle) && own.state !== 'ready') {
    return own.state === 'missing' ? (
      <div className="play-alert" role="alert">
        Your own model cannot be shown: {own.problem}
      </div>
    ) : (
      <div className="vehicle-note" role="status">
        Loading the cabin…
      </div>
    );
  }
  return (
    <CabinStage
      key={`${plan.vehicle}-${isOwn(plan.vehicle) ? own.version : ''}-${round}`}
      plan={props.plan}
      onReady={props.onReady}
      onLost={() => setRound(round + 1)}
    />
  );
}

function CabinStage({ plan, onReady, onLost }: Omit<Props, 'host'> & { onLost(): void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  /** What the view waits for; null: nothing. */
  const [loading, setLoading] = useState<'cabin' | 'light' | null>('cabin');
  const [ready, setReady] = useState(false);
  const connection = useVehicleLink((s) => s.connection);
  const light = useVehicleLink((s) => s.light);
  const prefs = useVehicle();
  const live = useRef<{ update(p: VehiclePlan, v: VehiclePrefs): void } | null>(null);
  const latest = useRef({ plan, prefs, onReady, onLost });
  latest.current = { plan, prefs, onReady, onLost };

  useEffect(() => {
    const canvas = canvasRef.current;
    const stage = canvas?.parentElement;
    if (!canvas || !stage) return;
    let cabin: Cabin | null = null;
    let backend: NativeBackend | null = null;
    let disposed = false;
    let frame = 0;
    /** What was said last about the displays, and to which run. */
    let sent = '';
    let sentTo: VehicleConnection | null = null;
    let shown: CabinState | null = null;
    let busy = false;
    let closer = false;
    let turnedAt = -Infinity;
    let settle: ReturnType<typeof setTimeout> | undefined;
    const size = (): [number, number] => [
      Math.max(1, stage.clientWidth),
      Math.max(1, stage.clientHeight),
    ];
    /** Tells the running page where its displays are seen, if it does not know yet. */
    const tell = (look: Look, width: number, height: number): void => {
      const { connection: to } = useVehicleLink.getState();
      if (to === null) return;
      const { plan: p, prefs: v } = latest.current;
      const payload = displayPayload(p, to, look, width, height, v.mood !== 'day', closer);
      const key = JSON.stringify(payload);
      if (key === sent && to === sentTo) return;
      sent = key;
      sentTo = to;
      to.send(payload);
    };
    /** Measures one more thing about what covers the displays; the canvas needs drawing after it. */
    const measureNext = (): boolean => {
      if (cabin === null || shown === null || busy) return false;
      const { vehicle } = latest.current.plan;
      const { cluster, center, places } = shown;
      const at = { vehicle, cluster, center, places };
      return measureOne(cabin, at) && missingCovers(at).length > 0;
    };
    const draw = (): void => {
      frame = 0;
      if (disposed) return;
      const [width, height] = size();
      const look = eyes.now(width, height);
      tell(look, width, height);
      // While the head turns every picture counts, a standing one may take longer.
      const turning = eyes.moving || performance.now() - turnedAt < STANDING_MS;
      const more = !turning && measureNext();
      canvas.style.transform = shown?.steering === 'right' ? 'scaleX(-1)' : '';
      cabin?.draw(look, !turning && !more && window.devicePixelRatio < 1.5);
      if (eyes.moving || more) schedule();
      else if (turning) {
        clearTimeout(settle);
        settle = setTimeout(schedule, STANDING_MS);
      }
    };
    const schedule = (): void => {
      if (frame === 0 && !disposed) frame = requestAnimationFrame(draw);
    };
    const eyes = new Eyes(latest.current.plan, latest.current.prefs, schedule);
    /** Shows the newest state; states that come while one is on its way wait together. */
    const refresh = async (): Promise<void> => {
      if (cabin === null || busy) return;
      busy = true;
      try {
        for (;;) {
          const link = useVehicleLink.getState();
          const { plan: p, prefs: v } = latest.current;
          const next = cabinState(p, v, link.connection, link.light);
          if (JSON.stringify(next) === JSON.stringify(shown)) break;
          if (shown !== null && shown.mood !== next.mood) setLoading('light');
          shown = next;
          await cabin.show(next);
          if (disposed) return;
          setLoading(null);
          setReady(true);
          schedule();
        }
      } catch (e) {
        if (!disposed) setProblem(e instanceof Error ? e.message : String(e));
      } finally {
        busy = false;
      }
    };
    const resize = (): void => {
      const [width, height] = size();
      backend?.resize(width, height, window.devicePixelRatio > 0 ? window.devicePixelRatio : 1);
      schedule();
    };
    const onLook = (look: LookPayload): void => {
      const [width, height] = size();
      turnedAt = performance.now();
      eyes.handle(look, useVehicleLink.getState().connection?.roles ?? [], width, height);
    };
    useVehicleLink.setState({ look: onLook });
    // Z reaches the page only while it has the focus: from everywhere else it comes through here.
    const hold = (on: boolean): void => {
      if (on === closer) return;
      closer = on;
      schedule();
    };
    const onKeyDown = (e: KeyboardEvent): void => {
      const plain = !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;
      if (e.key.toLowerCase() === 'z' && plain && !isTyping(e.target)) hold(true);
    };
    const onKeyUp = (e: KeyboardEvent): void => {
      if (e.key.toLowerCase() === 'z') hold(false);
    };
    const onBlur = (): void => hold(false);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);

    const start = async (): Promise<void> => {
      const [width, height] = size();
      try {
        const made = await createNativeBackend({
          canvas,
          width,
          height,
          background: '#00000000',
          missingImage: 'transparent',
          files: NATIVE_ENGINE_FILES,
        });
        if (disposed) {
          made.dispose();
          return;
        }
        backend = made;
        const loaded = await Cabin.create(made, latest.current.plan.vehicle);
        if (disposed) {
          loaded.dispose();
          return;
        }
        cabin = loaded;
        resize();
        await refresh();
        latest.current.onReady({ take: takePicture });
      } catch (e) {
        if (!disposed) setProblem(e instanceof Error ? e.message : String(e));
      }
    };

    const takePicture = async (): Promise<Uint8Array> => {
      const link = useVehicleLink.getState().connection;
      if (cabin === null || backend === null) throw new Error('The cabin is still loading');
      const [w, h] = size();
      const { width, height } = PICTURE_SIZE;
      // As seen now, in the shape of the picture.
      const look = { ...eyes.now(w, h) };
      const payload =
        link === null
          ? null
          : displayPayload(latest.current.plan, link, look, width, height, false);
      const displays = [];
      for (const [i, d] of (payload?.displays ?? []).entries()) {
        if (d === null || link === null) continue;
        displays.push({ matrix: d.matrix, picture: await link.picture(i, d.width, d.height) });
      }
      backend.resize(width, height, 1);
      cabin.draw(look);
      const picture = composePicture(canvas, displays, shown?.steering === 'right');
      try {
        return await picture;
      } finally {
        sent = '';
        resize();
      }
    };

    live.current = {
      update: (p, v) => {
        eyes.set(p, v);
        void refresh();
      },
    };
    // A new run hears of its places before it loads, however busy this page is.
    const offLink = useVehicleLink.subscribe((s, prev) => {
      if (s.connection === prev.connection) return;
      const [width, height] = size();
      tell(eyes.now(width, height), width, height);
    });
    const observer = new ResizeObserver(resize);
    observer.observe(stage);
    const onRestored = (): void => latest.current.onLost();
    canvas.addEventListener('webglcontextrestored', onRestored);
    void start();
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      clearTimeout(settle);
      observer.disconnect();
      offLink();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      live.current = null;
      if (useVehicleLink.getState().look === onLook) useVehicleLink.setState({ look: null });
      latest.current.onReady(null);
      if (cabin !== null) cabin.dispose();
      else backend?.dispose();
    };
  }, []);

  useEffect(() => {
    live.current?.update(plan, prefs);
  }, [plan, prefs, connection, light]);

  return (
    <>
      <canvas
        ref={canvasRef}
        className={`vehicle-cabin${ready ? '' : ' dark'}`}
        aria-hidden="true"
      />
      {loading !== null && problem === null && (
        <div className="vehicle-note" role="status">
          Loading the {loading}…
        </div>
      )}
      {problem !== null && (
        <div className="play-alert" role="alert">
          The in-vehicle view cannot start: {problem}
        </div>
      )}
      {ready && problem === null && (
        <div
          className="vehicle-note hint"
          style={loading !== null ? { visibility: 'hidden' } : undefined}
        >
          Drag beside the screens to look around, hold Z to look closer
        </div>
      )}
    </>
  );
}
