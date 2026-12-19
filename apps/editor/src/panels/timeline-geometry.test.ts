import { describe, expect, it } from 'vitest';

import {
  DEFAULT_PX_PER_MS,
  LANE_PAD_PX,
  LANE_TAIL_PX,
  MAX_PX_PER_MS,
  MIN_PX_PER_MS,
  clampZoom,
  copyKeys,
  dragDelta,
  fitZoom,
  formatMs,
  hitKey,
  isScalable,
  keyId,
  keyMoves,
  laneWidth,
  meanValue,
  pasteKeys,
  pointsInRect,
  rectFrom,
  rulerTicks,
  sameKey,
  scaleValue,
  snapTime,
  tickStep,
  timeToX,
  uniqueKeys,
  updateSelection,
  xToTime,
  zoomAt,
} from './timeline-geometry';

const k = (target: string, prop: string, t: number) => ({ target, prop, t });

describe('07.8 timeline: time ↔ x and zoom', () => {
  it('maps time to lane x with the lane padding and back', () => {
    expect(timeToX(0, 0.2)).toBe(LANE_PAD_PX);
    expect(timeToX(1000, 0.2)).toBe(LANE_PAD_PX + 200);
    expect(xToTime(timeToX(1234, 0.37), 0.37)).toBeCloseTo(1234, 9);
    expect(timeToX(100, 1, 0)).toBe(100);
  });

  it('clamps zoom to the supported range', () => {
    expect(clampZoom(100)).toBe(MAX_PX_PER_MS);
    expect(clampZoom(0)).toBe(MIN_PX_PER_MS);
    expect(clampZoom(Number.NaN)).toBe(DEFAULT_PX_PER_MS);
    expect(clampZoom(0.5)).toBe(0.5);
  });

  it('sizes the lane to the end plus a tail, filling the view', () => {
    expect(laneWidth(1000, 0.2)).toBe(LANE_PAD_PX + 200 + LANE_TAIL_PX);
    expect(laneWidth(1000, 0.2, 2000)).toBe(2000);
  });

  it('fits a duration into a width', () => {
    const z = fitZoom(2000, 1000);
    expect(timeToX(2000, z) + LANE_TAIL_PX).toBeCloseTo(1000, 6);
    expect(fitZoom(0, 1000)).toBe(DEFAULT_PX_PER_MS);
  });

  it('zooms around an anchor, keeping the time under it in place', () => {
    const before = { z: 0.2, scroll: 300 };
    const anchorX = 150;
    const t = xToTime(before.scroll + anchorX, before.z);
    const r = zoomAt(before.z, 2, anchorX, before.scroll);
    expect(r.pxPerMs).toBe(0.4);
    expect(xToTime(r.scrollLeft + anchorX, r.pxPerMs)).toBeCloseTo(t, 9);
    expect(zoomAt(0.2, 0.5, LANE_PAD_PX, 0).scrollLeft).toBe(0);
  });
});

describe('07.8 timeline: ruler', () => {
  it('picks a nice major step at least the label width apart', () => {
    expect(tickStep(0.2)).toEqual({ major: 500, minor: 100 });
    expect(tickStep(2)).toEqual({ major: 50, minor: 10 });
    expect(tickStep(0.01).major).toBe(10_000);
    expect(tickStep(0.25).major * 0.25).toBeGreaterThanOrEqual(64);
  });

  it('makes labelled major ticks and unlabelled minor ticks in a range', () => {
    const ticks = rulerTicks(0.2, 0, 1000);
    expect(ticks.filter((t) => t.major).map((t) => t.label)).toEqual(['0', '500ms', '1s']);
    expect(ticks.map((t) => t.t)).toEqual([0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000]);
    expect(rulerTicks(0.2, -400, 50).at(0)?.t).toBe(0);
    expect(rulerTicks(0.2, 1250, 1600).map((t) => t.t)).toEqual([1200, 1300, 1400, 1500, 1600]);
  });

  it('formats times', () => {
    expect(formatMs(0)).toBe('0');
    expect(formatMs(250)).toBe('250ms');
    expect(formatMs(1000)).toBe('1s');
    expect(formatMs(1250)).toBe('1.25s');
    expect(formatMs(12.4)).toBe('12ms');
  });
});

describe('07.8 timeline: snapping', () => {
  it('snaps to the 10 ms grid', () => {
    expect(snapTime(123, { pxPerMs: 0.2 })).toEqual({ t: 120, to: 'grid' });
    expect(snapTime(126, { pxPerMs: 0.2 })).toEqual({ t: 130, to: 'grid' });
  });

  it('snaps to another key or the playhead within the pixel threshold', () => {
    // 6 px at 0.2 px/ms = 30 ms.
    expect(snapTime(1020, { pxPerMs: 0.2, keys: [1043] })).toEqual({ t: 1043, to: 'key' });
    expect(snapTime(1000, { pxPerMs: 0.2, keys: [1043] })).toEqual({ t: 1000, to: 'grid' });
    expect(snapTime(1020, { pxPerMs: 0.2, playhead: 1045, keys: [1001] })).toEqual({
      t: 1001,
      to: 'key',
    });
    // Ties go to the playhead.
    expect(snapTime(1020, { pxPerMs: 0.2, playhead: 1030, keys: [1010] })).toEqual({
      t: 1030,
      to: 'playhead',
    });
    // The threshold is in pixels: zoomed in, the same distance no longer snaps.
    expect(snapTime(1020, { pxPerMs: 2, keys: [1043] })).toEqual({ t: 1020, to: 'grid' });
  });

  it('only rounds to whole ms when disabled, and never goes below 0', () => {
    expect(snapTime(123.6, { pxPerMs: 0.2, enabled: false, keys: [120] })).toEqual({
      t: 124,
      to: 'none',
    });
    expect(snapTime(-40, { pxPerMs: 0.2 }).t).toBe(0);
  });

  it('computes a drag offset from the grabbed key, stopping keys at 0', () => {
    expect(dragDelta(500, 123, 200, { pxPerMs: 0.2 })).toEqual({ delta: 120, to: 'grid' });
    expect(dragDelta(500, 230, 200, { pxPerMs: 0.2, playhead: 740 })).toEqual({
      delta: 240,
      to: 'playhead',
    });
    expect(dragDelta(500, -450, 200, { pxPerMs: 0.2 })).toEqual({ delta: -200, to: 'none' });
  });
});

describe('07.8 timeline: hit testing, marquee, selection', () => {
  const pts = [
    { ref: 'a', x: 100, y: 11 },
    { ref: 'b', x: 110, y: 11 },
    { ref: 'c', x: 300, y: 33 },
  ];

  it('hits the horizontally nearest key in range', () => {
    expect(hitKey(pts, 103, 11)).toBe('a');
    expect(hitKey(pts, 107, 11)).toBe('b');
    expect(hitKey(pts, 200, 11)).toBeNull();
    expect(hitKey(pts, 300, 11)).toBeNull();
    expect(hitKey(pts, 300, 30)).toBe('c');
  });

  it('finds the keys inside a marquee', () => {
    const r = rectFrom(320, 40, 90, 0);
    expect(r).toEqual({ x0: 90, y0: 0, x1: 320, y1: 40 });
    expect(pointsInRect(pts, r)).toEqual(['a', 'b', 'c']);
    expect(pointsInRect(pts, rectFrom(95, 0, 105, 20))).toEqual(['a']);
  });

  it('identifies keys', () => {
    expect(keyId(k('n1', 'opacity', 10))).toBe(keyId(k('n1', 'opacity', 10)));
    expect(keyId(k('n1', 'opacity', 10))).not.toBe(keyId(k('n1', 'opacity', 20)));
    expect(sameKey(k('a', 'x', 1), k('a', 'x', 1))).toBe(true);
    expect(uniqueKeys([k('a', 'x', 1), k('a', 'x', 1), k('a', 'y', 1)])).toHaveLength(2);
  });

  it('replaces, adds and toggles selections', () => {
    const a = k('n', 'x', 0);
    const b = k('n', 'x', 100);
    const c = k('n', 'y', 100);
    expect(updateSelection([a], [b], 'replace')).toEqual([b]);
    expect(updateSelection([a], [b, a], 'add')).toEqual([a, b]);
    expect(updateSelection([a, b], [b], 'toggle')).toEqual([a]);
    expect(updateSelection([a], [b], 'toggle')).toEqual([a, b]);
    // A summary key (several keys) partly selected: toggling selects the rest.
    expect(updateSelection([b], [b, c], 'toggle')).toEqual([b, c]);
    expect(updateSelection([a, b, c], [b, c], 'toggle')).toEqual([a]);
  });

  it('orders moves so they never land on a key still to move', () => {
    const later = keyMoves([k('n', 'x', 0), k('n', 'x', 100)], 100);
    expect(later.map((m) => [m.fromT, m.toT])).toEqual([
      [100, 200],
      [0, 100],
    ]);
    const earlier = keyMoves([k('n', 'x', 100), k('n', 'x', 50)], -50);
    expect(earlier.map((m) => [m.fromT, m.toT])).toEqual([
      [50, 0],
      [100, 50],
    ]);
    expect(keyMoves([k('n', 'x', 20)], -50)[0]?.toT).toBe(0);
  });
});

describe('07.8 timeline: copy and paste', () => {
  it('copies keys relative to the earliest and pastes them at the playhead', () => {
    const clip = copyKeys([
      { target: 'n1', prop: 'opacity', t: 300, v: 1, easing: 'easeOutCubic' },
      { target: 'n1', prop: 'opacity', t: 200, v: 0 },
      { target: 'n2', prop: 'position', t: 500, v: [1, 2] },
    ]);
    expect(clip.map((c) => c.dt)).toEqual([100, 0, 300]);
    const pasted = pasteKeys(clip, 1000);
    expect(pasted).toEqual([
      { target: 'n1', prop: 'opacity', t: 1100, v: 1, easing: 'easeOutCubic' },
      { target: 'n1', prop: 'opacity', t: 1000, v: 0 },
      { target: 'n2', prop: 'position', t: 1300, v: [1, 2] },
    ]);
    // Values are copies, not shared with the clipboard.
    (pasted[2]!.v as number[])[0] = 99;
    expect(clip[2]!.v).toEqual([1, 2]);
  });

  it('retargets keys copied from one node only', () => {
    const one = copyKeys([{ target: 'n1', prop: 'x', t: 0, v: 1 }]);
    expect(pasteKeys(one, 50, 'n9')[0]?.target).toBe('n9');
    const two = copyKeys([
      { target: 'n1', prop: 'x', t: 0, v: 1 },
      { target: 'n2', prop: 'x', t: 0, v: 1 },
    ]);
    expect(pasteKeys(two, 50, 'n9').map((p) => p.target)).toEqual(['n1', 'n2']);
  });
});

describe('07.8 timeline: value scaling', () => {
  it('scales numbers and numeric vectors around a pivot', () => {
    expect(isScalable(3)).toBe(true);
    expect(isScalable([1, 2])).toBe(true);
    expect(isScalable('#FFFFFFFF')).toBe(false);
    expect(isScalable([1, 'a'])).toBe(false);
    expect(isScalable([])).toBe(false);
    expect(scaleValue(10, 1.5)).toBe(15);
    expect(scaleValue(10, 2, 5)).toBe(15);
    expect(scaleValue([10, 20], 0.5)).toEqual([5, 10]);
    expect(scaleValue([10, 20], 2, [10, 10])).toEqual([10, 30]);
    expect(scaleValue(5, 0.3, 0, true)).toBe(2);
    expect(scaleValue('x', 2)).toBeUndefined();
  });

  it('averages scalable values', () => {
    expect(meanValue([1, 2, 3])).toBe(2);
    expect(
      meanValue([
        [0, 10],
        [2, 20],
      ]),
    ).toEqual([1, 15]);
    expect(meanValue([1, [1, 2]])).toBeNull();
    expect(meanValue([])).toBeNull();
  });
});
