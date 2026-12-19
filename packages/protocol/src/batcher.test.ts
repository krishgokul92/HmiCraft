import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PatchBatcher, type PendingChange } from './batcher';
import { DocRevisions } from './revisions';
import { systemTimers, type Timers } from './timers';
import { TraceLimiter } from './trace-limiter';
import type { TracePayload } from './messages';

const timers: Timers = systemTimers;

describe('PatchBatcher', () => {
  let flushed: (readonly [string, PendingChange][])[];
  let batcher: PatchBatcher;

  beforeEach(() => {
    vi.useFakeTimers();
    flushed = [];
    batcher = new PatchBatcher(timers, 50, (changes) => flushed.push(changes));
  });
  afterEach(() => vi.useRealTimers());

  it('08.3 coalesces ops per document and sends every 50 ms', () => {
    batcher.patch('scr_a', [{ op: 'replace', path: '/root/props/x', value: 1 }]);
    vi.advanceTimersByTime(20);
    batcher.patch('scr_a', [{ op: 'replace', path: '/root/props/x', value: 2 }]);
    batcher.patch('cmp_b', [{ op: 'add', path: '/params/p', value: {} }]);
    expect(flushed).toHaveLength(0);
    vi.advanceTimersByTime(29);
    expect(flushed).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(flushed).toEqual([
      [
        [
          'scr_a',
          {
            kind: 'patch',
            ops: [
              { op: 'replace', path: '/root/props/x', value: 1 },
              { op: 'replace', path: '/root/props/x', value: 2 },
            ],
          },
        ],
        ['cmp_b', { kind: 'patch', ops: [{ op: 'add', path: '/params/p', value: {} }] }],
      ],
    ]);
    vi.advanceTimersByTime(500);
    expect(flushed).toHaveLength(1);
  });

  it('copies ops, so later changes to the caller’s arrays do not leak in', () => {
    const ops = [{ op: 'remove' as const, path: '/a' }];
    batcher.patch('d', ops);
    ops.push({ op: 'remove', path: '/b' });
    batcher.flush();
    expect(flushed[0]).toEqual([['d', { kind: 'patch', ops: [{ op: 'remove', path: '/a' }] }]]);
  });

  it('a set or remove replaces pending ops; ops after a set stay a set', () => {
    batcher.patch('a', [{ op: 'remove', path: '/x' }]);
    batcher.set('a');
    batcher.patch('a', [{ op: 'remove', path: '/y' }]);
    batcher.patch('b', [{ op: 'remove', path: '/x' }]);
    batcher.remove('b');
    batcher.remove('c');
    batcher.patch('c', [{ op: 'add', path: '/z', value: 1 }]);
    batcher.flush();
    expect(flushed[0]).toEqual([
      ['a', { kind: 'set' }],
      ['c', { kind: 'set' }],
      ['b', { kind: 'remove' }],
    ]);
  });

  it('sends sets first, then patches, then removes, each in first-touch order', () => {
    batcher.remove('r1');
    batcher.patch('p1', [{ op: 'remove', path: '/x' }]);
    batcher.set('s1');
    batcher.patch('p2', [{ op: 'remove', path: '/x' }]);
    batcher.set('s2');
    batcher.flush();
    expect(flushed[0]!.map(([id]) => id)).toEqual(['s1', 's2', 'p1', 'p2', 'r1']);
  });

  it('queuePatches groups model patches and maps whole-document ops', () => {
    batcher.queuePatches(
      [
        { docId: 'scr_a', op: 'replace', path: '/root/props/x', value: 3 },
        { docId: 'cmp_new', op: 'add', path: '', value: { kind: 'component', path: 'c.json' } },
        { docId: 'scr_gone', op: 'remove', path: '' },
        { docId: 'scr_a', op: 'remove', path: '/root/children/0' },
        { docId: 'ast_logo', op: 'replace', path: '/meta', value: {} },
        { docId: 'scr_moved', op: 'replace', path: '', value: {} },
      ],
      (id) => !id.startsWith('ast_'),
    );
    batcher.flush();
    expect(flushed[0]).toEqual([
      ['cmp_new', { kind: 'set' }],
      ['scr_moved', { kind: 'set' }],
      [
        'scr_a',
        {
          kind: 'patch',
          ops: [
            { op: 'replace', path: '/root/props/x', value: 3 },
            { op: 'remove', path: '/root/children/0' },
          ],
        },
      ],
      ['scr_gone', { kind: 'remove' }],
    ]);
  });

  it('holds changes while held and schedules them on release', () => {
    batcher.setHeld(true);
    batcher.patch('a', [{ op: 'remove', path: '/x' }]);
    vi.advanceTimersByTime(200);
    batcher.flush();
    expect(flushed).toHaveLength(0);
    batcher.setHeld(false);
    vi.advanceTimersByTime(50);
    expect(flushed).toHaveLength(1);
  });

  it('cancel and clear drop pending work', () => {
    batcher.patch('a', [{ op: 'remove', path: '/x' }]);
    batcher.patch('b', [{ op: 'remove', path: '/x' }]);
    batcher.cancel('a');
    expect(batcher.size).toBe(1);
    batcher.clear();
    vi.advanceTimersByTime(100);
    expect(flushed).toHaveLength(0);
    batcher.patch('c', []);
    expect(batcher.size).toBe(0);
  });
});

describe('DocRevisions', () => {
  it('08.3 applies a patch only when baseRev matches, else asks for one resync', () => {
    const r = new DocRevisions();
    expect(r.checkPatch('a', 0)).toBe('apply');
    r.applied('a', 1);
    expect(r.get('a')).toBe(1);
    expect(r.checkPatch('a', 5)).toBe('resync');
    expect(r.isResyncing('a')).toBe(true);
    expect(r.checkPatch('a', 1)).toBe('ignore');
    r.set('a', 9);
    expect(r.isResyncing('a')).toBe(false);
    expect(r.checkPatch('a', 9)).toBe('apply');
  });

  it('a failed patch asks for a resync once', () => {
    const r = new DocRevisions();
    expect(r.failed('a')).toBe(true);
    expect(r.failed('a')).toBe(false);
    r.remove('a');
    expect(r.isResyncing('a')).toBe(false);
    expect(r.get('a')).toBe(0);
    r.applied('b', 2);
    r.reset();
    expect(r.get('b')).toBe(0);
  });
});

describe('TraceLimiter', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('08.3 sends at most 200 per second and collapses the excess into one dropped entry', () => {
    const out: TracePayload[] = [];
    const limiter = new TraceLimiter((e) => out.push(e), timers);
    for (let i = 0; i < 250; i++) limiter.push({ t: i, kind: 'event', detail: i });
    expect(out).toHaveLength(200);
    expect(out[199]).toEqual({ t: 199, kind: 'event', detail: 199 });
    vi.advanceTimersByTime(999);
    expect(out).toHaveLength(200);
    vi.advanceTimersByTime(1);
    expect(out).toHaveLength(201);
    expect(out[200]).toEqual({ t: 249, kind: 'dropped', count: 50 });
    // A new window starts with the next entry.
    for (let i = 0; i < 200; i++) expect(limiter.push({ t: 1000 + i, kind: 'state' })).toBe(true);
    expect(limiter.push({ t: 2000, kind: 'state' })).toBe(false);
    limiter.flush();
    expect(out.at(-1)).toEqual({ t: 2000, kind: 'dropped', count: 1 });
  });

  it('sends no dropped entry when nothing was dropped, and runs no timer while idle', () => {
    const out: TracePayload[] = [];
    const limiter = new TraceLimiter((e) => out.push(e), timers, 3);
    limiter.push({ t: 0, kind: 'nav' });
    vi.advanceTimersByTime(5000);
    expect(out).toEqual([{ t: 0, kind: 'nav' }]);
    expect(vi.getTimerCount()).toBe(0);
    limiter.push({ t: 1, kind: 'nav' });
    limiter.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });
});
