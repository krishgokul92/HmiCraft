/**
 * The CAN bus while the prototype plays (07 § 7.23): the bus log from Play's snapshots (08 § 8.3
 * `includeCan`, four times a second), each message's simulated flag, the newest frame of every
 * id, and what the tab can ask of the player. "Hold" keeps the picture. Nothing here reaches the
 * project.
 */
import { create } from 'zustand';

/** A frame of the bus log (08 § 8.3 `snapshot.can.frames`). */
export interface LiveFrame {
  seq: number;
  t: number;
  dir: 'sim' | 'in' | 'out';
  id: number;
  extended: boolean;
  data: string;
}

export interface LiveMessage {
  source: string;
  name: string;
  id: number;
  simulated: boolean;
  /** Its time limit is over: fields of it have no value (05 § 5.9.1). */
  silent?: boolean;
  frames: number;
}

/** A recorded frame to replay: `t` in ms from its start. */
export interface ReplayFrame {
  t: number;
  id: number;
  extended?: boolean;
  data: string;
}

/** What the tab asks of the running player (08 § 8.3 `canFrame`, `canReplay`, `canSimulate`). */
export interface CanPlayActions {
  frame(frame: { id: number; extended?: boolean; data: string }): void;
  replay(frames: readonly ReplayFrame[] | null, speed: number, loop: boolean): void;
  simulate(source: string, message: string, on: boolean): void;
}

export interface ReplayInfo {
  name: string;
  frames: readonly ReplayFrame[];
  skipped: number;
  speed: number;
  loop: boolean;
}

/** Frames the editor keeps, as the player does (05 § 5.9.1). */
export const LOG_SIZE = 500;

interface CanLiveStore {
  /** A run is connected and reports its bus. */
  running: boolean;
  /** The newest log number taken in: the next snapshot asks for frames after it. */
  seq: number;
  frames: readonly LiveFrame[];
  messages: readonly LiveMessage[];
  /** The newest frame of each id, by `messageKey`, also after it left the log. */
  latest: Readonly<Record<string, LiveFrame>>;
  hold: boolean;
  replay: ReplayInfo | null;
  actions: CanPlayActions | null;
  update(can: {
    seq: number;
    frames: readonly LiveFrame[];
    messages: readonly LiveMessage[];
  }): void;
  setHold(on: boolean): void;
  setReplay(replay: ReplayInfo | null): void;
  connect(actions: CanPlayActions): void;
  clear(): void;
}

const key = (f: { id: number; extended: boolean }) => `${f.extended ? 'x' : 's'}${f.id}`;

export const useCanLive = create<CanLiveStore>((set, get) => ({
  running: false,
  seq: 0,
  frames: [],
  messages: [],
  latest: {},
  hold: false,
  replay: null,
  actions: null,
  update(can) {
    const s = get();
    if (s.hold) return;
    const fresh = can.frames.filter((f) => f.seq > s.seq);
    if (fresh.length === 0 && s.running && sameMessages(s.messages, can.messages)) {
      if (can.seq !== s.seq) set({ seq: can.seq });
      return;
    }
    const latest = { ...s.latest };
    for (const f of fresh) latest[key(f)] = f;
    const frames = [...s.frames, ...fresh];
    set({
      running: true,
      seq: Math.max(s.seq, can.seq),
      frames: frames.length > LOG_SIZE ? frames.slice(frames.length - LOG_SIZE) : frames,
      messages: sameMessages(s.messages, can.messages) ? s.messages : can.messages,
      latest,
    });
  },
  setHold(on) {
    set({ hold: on });
  },
  setReplay(replay) {
    set({ replay });
  },
  connect(actions) {
    set({ actions });
  },
  clear() {
    set({
      running: false,
      seq: 0,
      frames: [],
      messages: [],
      latest: {},
      hold: false,
      replay: null,
      actions: null,
    });
  },
}));

function sameMessages(a: readonly LiveMessage[], b: readonly LiveMessage[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (m, i) =>
        m.source === b[i]!.source &&
        m.name === b[i]!.name &&
        m.simulated === b[i]!.simulated &&
        m.silent === b[i]!.silent &&
        m.frames === b[i]!.frames,
    )
  );
}
