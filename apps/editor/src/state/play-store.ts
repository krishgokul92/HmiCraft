/**
 * Play mode state (07 § 7.15): whether a prototype is running, its controls and options, the
 * Console entries and the latest performance numbers. Not saved; Stop clears the run.
 */
import { create } from 'zustand';

export type PlayStatus = 'stopped' | 'starting' | 'running' | 'notResponding' | 'failed';

export type ConsoleKind =
  'log' | 'event' | 'trigger' | 'action' | 'state' | 'nav' | 'data' | 'dropped';

export interface ConsoleEntry {
  id: number;
  /** Virtual time of the prototype, ms. */
  t: number;
  kind: ConsoleKind;
  level?: 'info' | 'warn' | 'error';
  message: string;
  docId?: string;
  nodeId?: string;
}

export interface PlayOptions {
  showTouches: boolean;
  layoutBounds: boolean;
  inspect: boolean;
  perfHud: boolean;
  /** 07 § 7.15 "3D redraw flashes": outline each 3D viewport when it draws its scene again. */
  redrawFlashes: boolean;
}

export interface PerfSample {
  fps: number;
  frameP50: number;
  frameP95: number;
  drawCalls: number;
  triangles: number;
  textureMB: number;
  bindings: number;
}

/** A displayed value and the layer it comes from (05 § 5.2). */
export interface LiveValue {
  value: unknown;
  layer: 'default' | 'authored' | 'runtime' | 'state' | 'animation';
}

/** The node last picked on the Play canvas (Inspect), with its editor location if known. */
export interface PickedNode {
  path: string;
  docId?: string;
  nodeId?: string;
  /** glTF part of a picked model (`path` ends in `#<part>`, 07 § 7.15 Inspect in 3D). */
  part?: string;
}

/** The Console keeps the most recent entries only. */
export const CONSOLE_LIMIT = 5000;

export const TIME_SCALES = [0.1, 0.25, 0.5, 1, 2] as const;

interface PlayState {
  status: PlayStatus;
  /** Screen the run starts at; null = the project's start screen. */
  startScreen: string | null;
  /** Increments on every start and restart, so the Play view can rebuild. */
  runId: number;
  paused: boolean;
  timeScale: number;
  /** The waves, CSV files and the simulated bus stand in for the car (05 § 5.9). */
  simulation: boolean;
  options: PlayOptions;
  perf: PerfSample | null;
  entries: readonly ConsoleEntry[];
  error: string | null;
  /** Latest live data values by path, polled while the Data panel is visible. */
  liveData: Readonly<Record<string, unknown>>;
  /** Active Data-panel overrides by path (runtime only, 07 § 7.10). */
  dataOverrides: Readonly<Record<string, unknown>>;
  /** Node picked with Inspect; the Inspector shows its live values. */
  picked: PickedNode | null;
  /** Live displayed values of `picked` by prop, polled while running. */
  liveValues: Readonly<Record<string, LiveValue>> | null;
  /** P1: the run's external data feeds and their connection state (08 § 8.5, 07 § 7.10). */
  feeds: readonly FeedInfo[];

  start(startScreen: string | null): void;
  restart(): void;
  stop(): void;
  setStatus(status: PlayStatus, error?: string): void;
  setPaused(paused: boolean): void;
  setTimeScale(scale: number): void;
  setSimulation(on: boolean): void;
  setOption<K extends keyof PlayOptions>(key: K, value: PlayOptions[K]): void;
  setPerf(perf: PerfSample | null): void;
  addEntries(entries: readonly Omit<ConsoleEntry, 'id'>[]): void;
  clearConsole(): void;
  setLiveData(values: Readonly<Record<string, unknown>>): void;
  /** `null` clears the override. */
  setDataOverride(path: string, value: unknown): void;
  setPicked(picked: PickedNode | null): void;
  setLiveValues(values: Readonly<Record<string, LiveValue>> | null): void;
  setFeeds(feeds: readonly FeedInfo[]): void;
}

/** A feed as the player reports it (`snapshot.feeds`, 08 § 8.5). */
export interface FeedInfo {
  source: string;
  url: string;
  state: 'connecting' | 'open' | 'closed';
  error?: string;
  received: number;
  rejected: number;
  sent: number;
}

let entrySeq = 0;

export const usePlay = create<PlayState>()((set) => ({
  status: 'stopped',
  startScreen: null,
  runId: 0,
  paused: false,
  timeScale: 1,
  simulation: true,
  options: {
    showTouches: false,
    layoutBounds: false,
    inspect: false,
    perfHud: false,
    redrawFlashes: false,
  },
  perf: null,
  entries: [],
  error: null,
  liveData: {},
  dataOverrides: {},
  picked: null,
  liveValues: null,
  feeds: [],

  start: (startScreen) =>
    set((s) => ({
      status: 'starting',
      startScreen,
      runId: s.runId + 1,
      paused: false,
      simulation: true,
      perf: null,
      error: null,
      entries: [],
      liveData: {},
      dataOverrides: {},
      picked: null,
      liveValues: null,
      feeds: [],
    })),
  restart: () =>
    set((s) =>
      s.status === 'stopped'
        ? {}
        : {
            status: 'starting',
            runId: s.runId + 1,
            paused: false,
            perf: null,
            error: null,
            picked: null,
            liveValues: null,
            feeds: [],
          },
    ),
  stop: () =>
    set({
      status: 'stopped',
      paused: false,
      simulation: true,
      perf: null,
      error: null,
      liveData: {},
      dataOverrides: {},
      picked: null,
      liveValues: null,
      feeds: [],
    }),
  setStatus: (status, error) => set({ status, error: error ?? null }),
  setPaused: (paused) => set({ paused }),
  setTimeScale: (timeScale) => set({ timeScale }),
  setSimulation: (simulation) => set({ simulation }),
  setOption: (key, value) => set((s) => ({ options: { ...s.options, [key]: value } })),
  setPerf: (perf) => set({ perf }),
  addEntries: (list) =>
    set((s) => {
      if (list.length === 0) return {};
      const added = list.map((e) => ({ ...e, id: ++entrySeq }));
      const all = [...s.entries, ...added];
      return { entries: all.length > CONSOLE_LIMIT ? all.slice(all.length - CONSOLE_LIMIT) : all };
    }),
  clearConsole: () => set({ entries: [] }),
  setLiveData: (values) => set((s) => ({ liveData: { ...s.liveData, ...values } })),
  setDataOverride: (path, value) =>
    set((s) => {
      const dataOverrides = { ...s.dataOverrides };
      if (value === null) delete dataOverrides[path];
      else dataOverrides[path] = value;
      return { dataOverrides };
    }),
  setPicked: (picked) => set({ picked, liveValues: null }),
  setLiveValues: (liveValues) => set({ liveValues }),
  setFeeds: (feeds) => set({ feeds }),
}));
