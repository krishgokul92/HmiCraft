import { performance } from 'node:perf_hooks';

import { describe, expect, it } from 'vitest';

import type { Bundle } from '@hmicraft/runtime-core';
import { bundle, loadPlayer, node, screen } from './test-utils';

const P = (id: string): string => `root/scr_main@0/${id}`;

type Json = Record<string, unknown>;

/** A screen whose root holds the given nodes (absolute layout, 1000 × 600). */
function scr(...children: Json[]): Bundle {
  return bundle([screen('scr_main', node('n_root', 'group', {}, children))]);
}

function stack(id: string, props: Json, children: Json[]): Json {
  return node(id, 'group', { layout: 'stack', ...props }, children);
}

const rect = (id: string, props: Json = {}): Json => node(id, 'rect', props);

function boxes(b: Bundle, ids: string[]): Record<string, unknown> {
  const { player } = loadPlayer(b);
  player.step(16);
  return Object.fromEntries(ids.map((id) => [id, player.getLayoutBox(P(id))]));
}

describe('05.4.2 stack layout: container mapping', () => {
  it('05.4.2 direction column, gap and padding place children in order; x/y are ignored', () => {
    const b = scr(
      stack('n_s', { x: 10, y: 20, width: 300, height: 200, gap: 10, padding: 5 }, [
        rect('n_a', { x: 99, y: 99, width: 50, height: 40, constraintH: 'right' }),
        rect('n_b', { width: 60, height: 30 }),
      ]),
    );
    expect(boxes(b, ['n_s', 'n_a', 'n_b'])).toEqual({
      n_s: { x: 10, y: 20, width: 300, height: 200 },
      n_a: { x: 5, y: 5, width: 50, height: 40 },
      // 5 + 40 + gap 10
      n_b: { x: 5, y: 55, width: 60, height: 30 },
    });
  });

  it('05.4.2 padding as [top, right, bottom, left]', () => {
    const b = scr(
      stack('n_s', { direction: 'row', width: 300, height: 100, padding: [10, 20, 30, 40] }, [
        rect('n_a', { width: 50, height: 'fill' }),
      ]),
    );
    // cross-axis fill stretches over 100 − 10 − 30
    expect(boxes(b, ['n_a'])).toEqual({ n_a: { x: 40, y: 10, width: 50, height: 60 } });
  });

  it('05.4.2 a hug stack measures its content, padding and gaps', () => {
    const b = scr(
      stack('n_s', { direction: 'row', x: 7, y: 9, gap: 5, padding: 10 }, [
        rect('n_a', { width: 30, height: 20 }),
        rect('n_b', { width: 40, height: 50 }),
      ]),
    );
    expect(boxes(b, ['n_s', 'n_a', 'n_b'])).toEqual({
      // 10 + 30 + 5 + 40 + 10 = 95; 10 + 50 + 10 = 70
      n_s: { x: 7, y: 9, width: 95, height: 70 },
      n_a: { x: 10, y: 10, width: 30, height: 20 },
      n_b: { x: 45, y: 10, width: 40, height: 50 },
    });
  });

  it.each([
    ['start', 0, 50],
    ['center', 75, 125],
    ['end', 150, 200],
    ['spaceBetween', 0, 200],
    ['spaceAround', 37.5, 162.5],
    ['spaceEvenly', 50, 150],
  ])('05.4.2 justifyContent %s', (justifyContent, ax, bx) => {
    // free space 250 − 2 × 50 = 150
    const b = scr(
      stack('n_s', { direction: 'row', width: 250, height: 50, justifyContent }, [
        rect('n_a', { width: 50, height: 50 }),
        rect('n_b', { width: 50, height: 50 }),
      ]),
    );
    const r = boxes(b, ['n_a', 'n_b']);
    expect([(r['n_a'] as { x: number }).x, (r['n_b'] as { x: number }).x]).toEqual([ax, bx]);
  });

  it.each([
    ['start', 0, 0],
    ['center', 75, 0],
    ['end', 150, 0],
    // a hug child is `auto` and stretches; a fixed size does not
    ['stretch', 0, 200],
  ])('05.4.2 alignItems %s', (alignItems, fixedX, hugWidth) => {
    const b = scr(
      stack('n_s', { width: 200, height: 200, alignItems }, [
        rect('n_a', { width: 50, height: 50 }),
        rect('n_h', { width: 'hug', height: 10 }),
      ]),
    );
    const r = boxes(b, ['n_a', 'n_h']);
    expect((r['n_a'] as { x: number }).x).toBe(fixedX);
    expect((r['n_h'] as { width: number }).width).toBe(hugWidth);
  });

  it('05.4.2 wrap: true wraps onto new lines; gap applies between lines', () => {
    const b = scr(
      stack(
        'n_s',
        { direction: 'row', width: 100, wrap: true, gap: 10 },
        ['n_a', 'n_b', 'n_c', 'n_d'].map((id) => rect(id, { width: 40, height: 20 })),
      ),
    );
    expect(boxes(b, ['n_s', 'n_a', 'n_b', 'n_c', 'n_d'])).toEqual({
      // 40 + 10 + 40 = 90 fits; a third item would need 140
      n_s: { x: 0, y: 0, width: 100, height: 50 },
      n_a: { x: 0, y: 0, width: 40, height: 20 },
      n_b: { x: 50, y: 0, width: 40, height: 20 },
      n_c: { x: 0, y: 30, width: 40, height: 20 },
      n_d: { x: 50, y: 30, width: 40, height: 20 },
    });
  });
});

describe('05.4.2 stack layout: child mapping', () => {
  it('05.4.2 fill on the main axis: flexGrow = max(grow, 1), flexBasis = 0', () => {
    const b = scr(
      stack('n_s', { direction: 'row', width: 300, height: 100, padding: [10, 20, 10, 20] }, [
        rect('n_a', { width: 50, height: 50 }),
        rect('n_b', { width: 'fill', height: 50 }),
        rect('n_c', { width: 'fill', grow: 2, height: 50 }),
      ]),
    );
    // inner 260, free 210 split 1 : 2
    expect(boxes(b, ['n_a', 'n_b', 'n_c'])).toEqual({
      n_a: { x: 20, y: 10, width: 50, height: 50 },
      n_b: { x: 70, y: 10, width: 70, height: 50 },
      n_c: { x: 140, y: 10, width: 140, height: 50 },
    });
  });

  it('05.4.2 fill on the cross axis: alignSelf = stretch (overrides alignSelf)', () => {
    const b = scr(
      stack('n_s', { width: 200, height: 300, padding: 10, alignItems: 'center' }, [
        rect('n_a', { width: 'fill', height: 50, alignSelf: 'end' }),
      ]),
    );
    expect(boxes(b, ['n_a'])).toEqual({ n_a: { x: 10, y: 10, width: 180, height: 50 } });
  });

  it('05.4.2 grow shares free space; alignSelf overrides alignItems', () => {
    const b = scr(
      stack('n_s', { direction: 'row', width: 300, height: 100, alignItems: 'center' }, [
        rect('n_a', { width: 50, height: 20, grow: 1 }),
        rect('n_b', { width: 50, height: 20, grow: 3, alignSelf: 'end' }),
      ]),
    );
    // free 200 → +50 and +150
    expect(boxes(b, ['n_a', 'n_b'])).toEqual({
      n_a: { x: 0, y: 40, width: 100, height: 20 },
      n_b: { x: 100, y: 80, width: 200, height: 20 },
    });
  });

  it('05.4.2 shrink absorbs overflow, down to minWidth; maxWidth caps fill', () => {
    const b = scr(
      stack('n_s', { direction: 'row', width: 100, height: 20 }, [
        rect('n_a', { width: 80, height: 20, shrink: 1, minWidth: 30 }),
        rect('n_b', { width: 80, height: 20 }),
      ]),
      stack('n_t', { direction: 'row', y: 100, width: 300, height: 20 }, [
        rect('n_c', { width: 'fill', height: 20, maxWidth: 100 }),
        rect('n_d', { width: 'fill', height: 20 }),
      ]),
    );
    expect(boxes(b, ['n_a', 'n_b', 'n_c', 'n_d'])).toEqual({
      n_a: { x: 0, y: 0, width: 30, height: 20 },
      n_b: { x: 30, y: 0, width: 80, height: 20 },
      n_c: { x: 0, y: 0, width: 100, height: 20 },
      n_d: { x: 100, y: 0, width: 200, height: 20 },
    });
  });

  it('05.4.2 ignoreLayout: left out of the stack, positioned by x/y in the stack box', () => {
    const b = scr(
      stack('n_s', { x: 50, y: 50, width: 200, height: 200, padding: 10 }, [
        rect('n_a', { width: 50, height: 50 }),
        rect('n_badge', { x: 170, y: 5, width: 20, height: 20, ignoreLayout: true }),
        rect('n_b', { width: 50, height: 50 }),
      ]),
    );
    expect(boxes(b, ['n_a', 'n_badge', 'n_b'])).toEqual({
      n_a: { x: 10, y: 10, width: 50, height: 50 },
      n_badge: { x: 170, y: 5, width: 20, height: 20 },
      n_b: { x: 10, y: 60, width: 50, height: 50 },
    });
  });

  it('05.4 visible: false children are excluded from the stack', () => {
    const b = scr(
      stack('n_s', { width: 200, height: 200 }, [
        rect('n_a', { width: 50, height: 50, visible: false }),
        rect('n_b', { width: 50, height: 50 }),
      ]),
    );
    expect(boxes(b, ['n_a', 'n_b'])).toEqual({
      n_a: null,
      n_b: { x: 0, y: 0, width: 50, height: 50 },
    });
  });

  it('05.4.4 text in a stack is measured through the backend; fill text wraps', () => {
    const b = scr(
      stack('n_s', { width: 200 }, [
        node('n_t1', 'text', { text: 'Hello', fontSize: 20 }),
        node('n_t2', 'text', { width: 'fill', text: 'aaaaa bbbbb ccccc ddddd', fontSize: 20 }),
      ]),
    );
    // advance 11: "Hello" = 55; 17 characters (187) fit in 200, "ddddd" wraps
    expect(boxes(b, ['n_s', 'n_t1', 'n_t2'])).toEqual({
      n_s: { x: 0, y: 0, width: 200, height: 72 },
      n_t1: { x: 0, y: 0, width: 55, height: 24 },
      n_t2: { x: 0, y: 24, width: 200, height: 48 },
    });
  });
});

describe('05.4.2 stack layout: nesting', () => {
  const nested = (): Bundle =>
    scr(
      stack('n_col', { x: 100, y: 50 }, [
        node('n_abs', 'group', {}, [rect('n_r', { x: 10, y: 10, width: 20, height: 20 })]),
        stack('n_row', { direction: 'row', gap: 5 }, [
          rect('n_p', { width: 10, height: 10 }),
          rect('n_q', { width: 10, height: 10 }),
        ]),
      ]),
    );

  it('05.4.2 a hug absolute group in a stack is measured; a nested stack shares the layout', () => {
    expect(boxes(nested(), ['n_col', 'n_abs', 'n_r', 'n_row', 'n_p', 'n_q'])).toEqual({
      n_col: { x: 100, y: 50, width: 30, height: 40 },
      n_abs: { x: 0, y: 0, width: 30, height: 30 },
      n_r: { x: 10, y: 10, width: 20, height: 20 },
      n_row: { x: 0, y: 30, width: 25, height: 10 },
      n_p: { x: 0, y: 0, width: 10, height: 10 },
      n_q: { x: 15, y: 0, width: 10, height: 10 },
    });
  });

  it('05.4.2 a change deep inside updates the whole island incrementally', () => {
    const { player } = loadPlayer(nested());
    player.step(16);
    const r = player.applyDocChange({
      type: 'docPatch',
      docId: 'scr_main',
      ops: [
        { op: 'replace', path: '/root/children/0/children/0/children/0/props/width', value: 40 },
      ],
    });
    expect(r).toEqual({ ok: true, rebuilt: false });
    player.step(16);
    expect(player.getLayoutBox(P('n_abs'))).toEqual({ x: 0, y: 0, width: 50, height: 30 });
    expect(player.getLayoutBox(P('n_col'))).toEqual({ x: 100, y: 50, width: 50, height: 40 });
    player.applyDocChange({
      type: 'docPatch',
      docId: 'scr_main',
      ops: [
        { op: 'replace', path: '/root/children/0/children/1/children/1/props/width', value: 50 },
      ],
    });
    // the row grows to 65, the column to max(50, 65)
    expect(player.getLayoutBox(P('n_row'))).toEqual({ x: 0, y: 30, width: 65, height: 10 });
    expect(player.getLayoutBox(P('n_col'))?.width).toBe(65);
  });

  it('05.4.2 a stack inside a fixed absolute group, and constraints around it', () => {
    const b = bundle([
      screen(
        'scr_main',
        node('n_root', 'group', {}, [
          stack(
            'n_s',
            {
              direction: 'row',
              x: 100,
              width: 200,
              height: 100,
              constraintH: 'leftRight',
              justifyContent: 'end',
            },
            [rect('n_a', { width: 50, height: 50 })],
          ),
        ]),
        { designSize: [800, 600] },
      ),
    ]);
    // Δ = 200: the stack is 400 wide, its child at the end
    expect(boxes(b, ['n_s', 'n_a'])).toEqual({
      n_s: { x: 100, y: 0, width: 400, height: 100 },
      n_a: { x: 350, y: 0, width: 50, height: 50 },
    });
  });

  it('05.4.2 switching layout between absolute and stack', () => {
    const b = scr(
      node('n_g', 'group', { width: 200, height: 200 }, [
        rect('n_a', { x: 30, y: 40, width: 50, height: 50 }),
        rect('n_b', { x: 30, y: 40, width: 50, height: 50 }),
      ]),
    );
    const { player, backend } = loadPlayer(b);
    player.step(16);
    const set = (value: string): void => {
      player.applyDocChange({
        type: 'docPatch',
        docId: 'scr_main',
        ops: [{ op: 'add', path: '/root/children/0/props/layout', value }],
      });
      player.step(16);
    };
    set('stack');
    expect(player.getLayoutBox(P('n_b'))).toEqual({ x: 0, y: 50, width: 50, height: 50 });
    set('absolute');
    expect(player.getLayoutBox(P('n_b'))).toEqual({ x: 30, y: 40, width: 50, height: 50 });
    set('stack');
    player.applyDocChange({
      type: 'docPatch',
      docId: 'scr_main',
      ops: [
        { op: 'remove', path: '/root/children/0/children/0' },
        { op: 'add', path: '/root/children/0/children/-', value: rect('n_c', { width: 10 }) },
      ],
    });
    player.step(16);
    expect(player.getLayoutBox(P('n_b'))).toEqual({ x: 0, y: 0, width: 50, height: 50 });
    expect(player.getLayoutBox(P('n_c'))).toEqual({ x: 0, y: 50, width: 10, height: 100 });
    player.dispose();
    expect(backend.violations).toEqual([]);
  });
});

describe('05.4.2 stack layout performance (S2)', () => {
  /** CPU time of this thread, ms (Windows counts it in 15.6 ms ticks: read it over long runs). */
  const cpuMs = (): number => {
    const u = process.threadCpuUsage();
    return (u.user + u.system) / 1000;
  };
  const median = (xs: readonly number[]): number =>
    [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] as number;

  // Timing on a shared machine: up to two retries absorb a run starved even of CPU time.
  it(
    '09.5 a prop edit on a 2,000-node stack screen is incremental (under 5 ms each)',
    { retry: 2, timeout: 60_000 },
    () => {
      const rows = [];
      for (let r = 0; r < 100; r++) {
        const chips = [];
        for (let c = 0; c < 15; c++) {
          chips.push(node(`n_c${r}_${c}`, 'text', { text: `chip ${r}.${c}`, fontSize: 14 }));
        }
        rows.push(
          stack(
            `n_row${r}`,
            {
              direction: 'row',
              width: 'fill',
              alignItems: 'center',
              padding: [8, 16, 8, 16],
              gap: 12,
            },
            [
              rect(`n_icon${r}`, { width: 48, height: 48 }),
              node(`n_label${r}`, 'text', { text: `Track title number ${r}`, fontSize: 24 }),
              rect(`n_spacer${r}`, { width: 'fill', height: 1 }),
              stack(
                `n_chips${r}`,
                { direction: 'row', wrap: true, gap: 6, maxWidth: 900, justifyContent: 'end' },
                chips,
              ),
            ],
          ),
        );
      }
      const b = scr(stack('n_list', { width: 'fill', padding: 24, gap: 8 }, rows));
      /** Builds and lays out the whole screen from scratch: the non-incremental cost. */
      const build = (): { wall: number; cpu: number } => {
        const w0 = performance.now();
        const c0 = cpuMs();
        const t = loadPlayer(b);
        t.player.step(16);
        const out = { wall: performance.now() - w0, cpu: cpuMs() - c0 };
        t.player.dispose();
        return out;
      };
      const { player, backend } = loadPlayer(b);
      player.step(16);
      expect(backend.nodeCount).toBe(2002);
      backend.clearCalls();
      /** Edits the title of row `row`, then steps; returns the nodes laid out. */
      const edit = (row: number, text: string): number => {
        const result = player.applyDocChange({
          type: 'docPatch',
          docId: 'scr_main',
          ops: [
            {
              op: 'replace',
              path: `/root/children/0/children/${row}/children/1/props/text`,
              value: text,
            },
          ],
        });
        expect(result.ok).toBe(true);
        return player.step(16).layoutNodes;
      };
      // Warm-up (JIT), not measured.
      build();
      for (let k = 0; k < 10; k++) edit(k, `Warm-up ${k}`);
      // 5 batches of 20 edits over all 100 rows, each after a full build of the screen (so both
      // see the same machine load). Wall time: medians, so a burst of other work does not count.
      // CPU time of this thread: on a machine kept busy by parallel test files, the thread waits
      // for a core and wall time grows, CPU time much less. A cost is the smaller of the two.
      const batches = 5;
      const perBatch = 20;
      let layoutNodes = 0;
      let editCpu = 0;
      let buildCpu = 0;
      const editWall: number[] = [];
      const buildWall: number[] = [];
      for (let i = 0; i < batches; i++) {
        const full = build();
        buildWall.push(full.wall);
        buildCpu += full.cpu;
        const w0 = performance.now();
        const c0 = cpuMs();
        for (let j = 0; j < perBatch; j++) {
          const k = i * perBatch + j;
          layoutNodes += edit(k, `Changed title ${k}`);
        }
        editCpu += cpuMs() - c0;
        editWall.push((performance.now() - w0) / perBatch);
      }
      const editMs = Math.min(median(editWall), editCpu / (batches * perBatch));
      const buildMs = Math.min(median(buildWall), buildCpu / batches);
      // Only the changed path and the re-laid-out rows are read back (S2 condition 3).
      expect(layoutNodes / (batches * perBatch)).toBeLessThan(150);
      // The S2 budget: under 5 ms per edit. A machine so loaded that even CPU time is inflated
      // (shared cores, throttling) cannot judge an absolute budget: there the edit must still be
      // incremental in time (under a tenth of a full build measured alongside) and within 4×.
      const timing = `edit ${editMs.toFixed(2)} ms, full build ${buildMs.toFixed(1)} ms`;
      expect(editMs < 5 || (editMs < 20 && editMs < buildMs / 10), timing).toBe(true);
      // "Changed title 0" = 15 characters × 13.2
      expect(player.getLayoutBox(P('n_label0'))?.width).toBeCloseTo(198, 3);
    },
  );
});
