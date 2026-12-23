/**
 * Canvas gestures while a state is pinned (07 § 7.5) or auto-key is on (07 § 7.8), and on layers
 * whose values come from a binding or a token (07 § 7.3): every gesture starts from the value that
 * is recorded where its edits go, writes only what it changes, and leaves bindings alone. On the
 * real engine, with the context the canvas view gives its controller.
 */
import { afterEach, describe, expect, it } from 'vitest';

import {
  closeCanvas,
  layer,
  MODE,
  openCanvas,
  vehicleWith,
  type CanvasBench,
} from './canvas-fixture';

afterEach(closeCanvas);

const A = layer('rect', 'a', { x: 100, y: 100, width: 100, height: 100 });
const B = layer('rect', 'b', { x: 500, y: 300, width: 100, height: 100 });
const handle = (h: 'e' | 's' | 'se' | 'n' | 'w' | 'nw') =>
  ({ target: { kind: 'handle', handle: h } }) as const;

describe('07.5 gestures while a state is pinned', () => {
  const pinned = async (...children: unknown[]): Promise<CanvasBench> => {
    const b = await openCanvas(vehicleWith(children, { stateGroups: [MODE] }));
    b.pin('on');
    return b;
  };

  it('a second drag goes on from the first, and so do the arrow keys', async () => {
    const b = await pinned(A);
    b.drag([150, 150], [350, 150]);
    expect(b.overrides('on')).toEqual({ 'n_a.x': 300 });
    b.drag([350, 150], [360, 170]);
    expect(b.overrides('on')).toEqual({ 'n_a.x': 310, 'n_a.y': 120 });
    for (let i = 0; i < 3; i++) b.canvas.nudge(1, 0);
    b.canvas.nudge(0, -10);
    expect(b.shown('n_a', 'x', 'y')).toEqual([313, 110]);
    // The design stays as it was.
    expect(b.props('n_a')).toEqual(A.props);
  });

  it('a drag back to its start leaves what was there, and nothing where there was nothing', async () => {
    const b = await pinned(A);
    b.canvas.pointerDown({
      screen: [150, 150],
      button: 0,
      shift: false,
      alt: false,
      ctrl: false,
      target: { kind: 'canvas' },
    });
    for (const x of [200, 300, 150])
      b.canvas.pointerMove({
        screen: [x, 150],
        button: 0,
        shift: false,
        alt: false,
        ctrl: false,
        target: { kind: 'canvas' },
      });
    b.canvas.pointerUp({
      screen: [150, 150],
      button: 0,
      shift: false,
      alt: false,
      ctrl: false,
      target: { kind: 'canvas' },
    });
    expect(b.overrides('on')).toEqual({});
  });

  it('a second resize, turn and pivot go on from the first', async () => {
    const b = await pinned(A);
    b.select('n_a');
    b.drag([200, 200], [300, 300], handle('se'));
    b.drag([300, 300], [310, 320], handle('se'));
    expect(b.overrides('on')).toEqual({ 'n_a.width': 210, 'n_a.height': 220 });
    // The left edge: the right one stays where the state has it, at 310.
    b.drag([100, 200], [80, 200], handle('w'));
    expect(b.shown('n_a', 'x', 'width')).toEqual([80, 230]);

    b.drag([195, 60], [345, 210], { target: { kind: 'rotate' } });
    const first = b.overrides('on')['n_a.rotation'] as number;
    expect(first).toBeCloseTo(90, 0);
    b.drag([345, 210], [195, 360], { target: { kind: 'rotate' } });
    expect(b.overrides('on')['n_a.rotation']).toBeCloseTo(180, 0);
    expect(b.props('n_a')).toEqual(A.props);
  });

  it('aligning takes the places of the state', async () => {
    const b = await pinned(A, B);
    b.drag([550, 350], [850, 350]);
    b.select('n_a', 'n_b');
    b.canvas.align('left');
    expect([b.shown('n_a', 'x'), b.shown('n_b', 'x')]).toEqual([[100], [100]]);
  });

  it('Leave guide is recorded: the layer stays where it is, off the guide', async () => {
    const line = layer('path', 'line', { x: 0, y: 200, width: 300, height: 1, d: 'M0 0 H300' });
    const dot = { width: 20, height: 20, guide: 'n_line', guideProgress: 0.5 };
    const b = await pinned(line, layer('rect', 'dot', dot));
    b.select('n_dot');
    expect(b.canvas.canLeaveGuide()).toBe(true);
    b.canvas.leaveGuide();
    expect(b.overrides('on')).toEqual({ 'n_dot.guide': null, 'n_dot.x': 140, 'n_dot.y': 190.5 });
    expect(b.engine.guideOf('n_dot')).toBeNull();
    expect(b.canvas.canLeaveGuide()).toBe(false);
    expect(b.props('n_dot')).toEqual(dot);
    // The other state still has it on the guide.
    b.pin('off');
    expect(b.engine.guideOf('n_dot')).not.toBeNull();
    expect(b.canvas.canLeaveGuide()).toBe(true);
  });

  it('a layer that scales with its group follows the pointer in the size of the state', async () => {
    const inner = { x: 50, y: 20, width: 40, height: 40, constraintH: 'scale' };
    const group = layer(
      'group',
      'g',
      { x: 0, y: 0, width: 200, height: 100 },
      { children: [layer('rect', 'c', inner)] },
    );
    const b = await pinned(group);
    b.select('n_g');
    b.drag([200, 50], [400, 50], handle('e'));
    expect(b.overrides('on')).toEqual({ 'n_g.width': 400 });
    const left = () => b.engine.worldQuad('n_c')![0][0];
    const from = left();
    b.canvas.doubleClick([from + 10, 30]);
    expect(b.selection()).toEqual(['n_c']);
    b.drag([from + 10, 30], [from + 40, 30]);
    expect(left() - from).toBeCloseTo(30, 6);
  });

  it('one gesture is one undo step', async () => {
    const b = await pinned(A);
    b.drag([150, 150], [350, 150]);
    b.drag([350, 150], [450, 250]);
    b.c.undo();
    expect(b.overrides('on')).toEqual({ 'n_a.x': 300 });
    b.c.undo();
    expect(b.overrides('on')).toEqual({});
  });
});

describe('07.8 gestures with auto-key on', () => {
  const keyed = async (t: number) => {
    const intro = {
      name: 'intro',
      durationMs: 1000,
      tracks: [
        {
          target: 'n_a',
          prop: 'x',
          keys: [
            { t: 0, v: 100 },
            { t: 1000, v: 900 },
          ],
        },
      ],
    };
    const b = await openCanvas(vehicleWith([A], { animations: [intro] }));
    b.autoKey('intro', t);
    return b;
  };

  it('a drag at a key goes on from its value', async () => {
    const b = await keyed(1000);
    b.drag([950, 150], [960, 150]);
    expect(b.keys('intro')).toEqual({
      'n_a.x': [
        [0, 100],
        [1000, 910],
      ],
    });
  });

  it('a drag between two keys goes on from what the canvas shows there', async () => {
    const b = await keyed(500);
    expect(b.shown('n_a', 'x')).toEqual([500]);
    b.drag([550, 150], [560, 150]);
    expect(b.keys('intro')['n_a.x']).toEqual([
      [0, 100],
      [500, 510],
      [1000, 900],
    ]);
  });

  it('a drag back to its start sets no key', async () => {
    const b = await keyed(500);
    b.canvas.nudge(1, 0);
    b.select('n_a');
    b.canvas.nudge(1, 0);
    expect(b.keys('intro')['n_a.x']).toHaveLength(3);
    b.c.undo();
    expect(b.keys('intro')['n_a.x']).toHaveLength(2);
  });
});

describe('07.3 gestures leave bindings and tokens alone', () => {
  const bind = (source: string, fallback: unknown) => ({ $bind: source, fallback });

  it('a drag moves the free axis; the bound one stays, and the canvas says so', async () => {
    const y = bind('300 + 100', 400);
    const b = await openCanvas(vehicleWith([layer('rect', 'a', { ...A.props, y })]));
    b.drag([150, 450], [250, 452]);
    expect(b.props('n_a')).toEqual({ ...A.props, x: 200, y });
    expect(b.toasts()).toEqual([]);
    b.drag([250, 450], [250, 550]);
    expect(b.props('n_a')).toEqual({ ...A.props, x: 200, y });
    expect(b.toasts()).toEqual(['"a" keeps its y: a binding sets it. Change it in the Inspector.']);
  });

  it('of several layers, the free ones move', async () => {
    const x = bind('300 + 100', 400);
    const b = await openCanvas(
      vehicleWith([layer('rect', 'a', { ...A.props, x }), layer('rect', 'b', B.props)]),
    );
    b.select('n_a', 'n_b');
    b.drag([450, 150], [480, 190]);
    expect(b.props('n_a')).toEqual({ ...A.props, x, y: 140 });
    expect(b.props('n_b')).toMatchObject({ x: 530, y: 340 });
  });

  it('a drag only of the bottom edge keeps a bound width', async () => {
    const width = bind('200', 200);
    const b = await openCanvas(
      vehicleWith([layer('rect', 'bar', { x: 500, y: 100, width, height: 20 })]),
    );
    b.select('n_bar');
    b.drag([600, 120], [600, 130], handle('s'));
    expect(b.props('n_bar')).toEqual({ x: 500, y: 100, width, height: 30 });
    // The corner: only the height follows.
    b.drag([700, 130], [750, 140], handle('se'));
    expect(b.props('n_bar')).toEqual({ x: 500, y: 100, width, height: 40 });
    expect(b.toasts()).toEqual([
      '"bar" keeps its width: a binding sets it. Change it in the Inspector.',
    ]);
  });

  it('a token turns nothing and moves nothing, arrow keys and alignment included', async () => {
    const b = await openCanvas(
      vehicleWith([
        layer('rect', 'a', { ...A.props, x: { $token: 'motion.fast' }, rotation: bind('10', 0) }),
        layer('rect', 'b', B.props),
      ]),
    );
    const before = b.props('n_a');
    b.select('n_a');
    b.canvas.nudge(1, 0);
    b.canvas.nudge(1, 0);
    b.drag([200, 60], [345, 210], { target: { kind: 'rotate' } });
    b.select('n_a', 'n_b');
    b.canvas.align('right');
    expect(b.props('n_a')).toEqual(before);
    expect(b.toasts()).toEqual([
      '"a" keeps its x: a token sets it. Change it in the Inspector.',
      '"a" keeps its rotation: a binding sets it. Change it in the Inspector.',
    ]);
  });

  it('a hug text dragged by its right edge keeps the height that hugs its lines', async () => {
    const b = await openCanvas(
      vehicleWith([layer('text', 't', { x: 700, y: 700, text: 'Hello' })]),
    );
    b.select('n_t');
    const box = b.engine.layoutBox('n_t')!;
    const right = 700 + box.width;
    const middle = 700 + box.height / 2;
    b.drag([right, middle], [right + 60, middle], handle('e'));
    expect(b.props('n_t')).toEqual({
      x: 700,
      y: 700,
      text: 'Hello',
      width: Math.round(box.width + 60),
    });
  });
});
