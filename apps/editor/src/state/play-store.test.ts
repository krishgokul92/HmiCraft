import { beforeEach, describe, expect, it } from 'vitest';

import { bucketOf, formatPlayTime } from '../panels/ConsolePanel';
import { CONSOLE_LIMIT, usePlay } from './play-store';

describe('07.15 Play state and Console', () => {
  beforeEach(() => usePlay.getState().stop());

  it('starts, restarts and stops a run', () => {
    const p = usePlay.getState();
    p.start('scr_settings');
    const first = usePlay.getState().runId;
    expect(usePlay.getState()).toMatchObject({ status: 'starting', startScreen: 'scr_settings' });
    usePlay.getState().setPaused(true);
    usePlay.getState().restart();
    expect(usePlay.getState()).toMatchObject({
      runId: first + 1,
      paused: false,
      status: 'starting',
    });
    usePlay.getState().stop();
    expect(usePlay.getState().status).toBe('stopped');
    // Restart does nothing while stopped.
    usePlay.getState().restart();
    expect(usePlay.getState()).toMatchObject({ status: 'stopped', runId: first + 1 });
  });

  it('keeps the most recent Console entries', () => {
    usePlay.getState().start(null);
    const many = Array.from({ length: CONSOLE_LIMIT + 10 }, (_, i) => ({
      t: i,
      kind: 'log' as const,
      message: `m${i}`,
    }));
    usePlay.getState().addEntries(many);
    const entries = usePlay.getState().entries;
    expect(entries).toHaveLength(CONSOLE_LIMIT);
    expect(entries[0]!.message).toBe('m10');
    // A new run clears the Console.
    usePlay.getState().start(null);
    expect(usePlay.getState().entries).toHaveLength(0);
  });

  it('buckets entries by level first, then kind, and formats virtual time', () => {
    expect(bucketOf({ id: 1, t: 0, kind: 'action', level: 'error', message: '' })).toBe('error');
    expect(bucketOf({ id: 1, t: 0, kind: 'log', level: 'warn', message: '' })).toBe('warn');
    expect(bucketOf({ id: 1, t: 0, kind: 'nav', message: '' })).toBe('nav');
    expect(bucketOf({ id: 1, t: 0, kind: 'dropped', message: '' })).toBe('log');
    expect(formatPlayTime(61_234.4)).toBe('01:01.234');
    expect(formatPlayTime(-5)).toBe('00:00.000');
  });
});
