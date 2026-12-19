/**
 * The helpers of the player tests (moved from `runtime-core` with today's logic, Docs/plans/
 * native-engine.md stage 7e): in-memory bundles from `runtime-core`, and a player on the C++
 * logic over a `NullRenderBackend`.
 */
import {
  NullRenderBackend,
  type Bundle,
  type NullBackendOptions,
  type Player,
  type PlayerOptions,
  type TraceEntry,
} from '@hmicraft/runtime-core';
import { device } from '@hmicraft/runtime-core/test-utils';

import { createPlayer } from '../node';

export * from '@hmicraft/runtime-core/test-utils';

/** A player loaded on a `NullRenderBackend`, with its trace. */
export interface TestPlayer {
  player: Player;
  backend: NullRenderBackend;
  traces: TraceEntry[];
}

/** Loads a bundle in design mode on a fresh `NullRenderBackend`. */
export function loadPlayer(
  b: Bundle,
  options: Partial<Omit<PlayerOptions, 'backend'>> = {},
  backendOptions: NullBackendOptions = {},
): TestPlayer {
  const backend = new NullRenderBackend(backendOptions);
  const player = createPlayer();
  const traces: TraceEntry[] = [];
  player.onTrace((e) => traces.push(e));
  player.load(b, {
    mode: 'design',
    deviceProfile: device(1000, 600),
    locale: 'en-US',
    theme: 'day',
    seed: 0,
    ...options,
    backend,
  });
  return { player, backend, traces };
}
