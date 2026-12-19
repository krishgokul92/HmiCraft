/**
 * The editor's picking by what is drawn (`pickDrawn`, 07 § 7.3): a click on the corner of a
 * circle, the hole of a ring or arc, the empty area of a group or outside a path's outline does
 * not take the node; `pick` keeps the boxes of 05 § 5.7.1.
 */
import { describe, expect, it } from 'vitest';

import { bundle, loadPlayer, node, screen } from './test-utils';

const P = (id: string): string => `root/scr_main@0/${id}`;

function scene() {
  return bundle([
    screen(
      'scr_main',
      node('n_root', 'group', {}, [
        node('n_disc', 'ellipse', { x: 0, y: 0, width: 100, height: 100, fill: '#FF0000FF' }),
        node('n_ring', 'ellipse', {
          x: 200,
          y: 0,
          width: 100,
          height: 100,
          fill: null,
          stroke: '#FFFFFFFF',
          strokeWidth: 10,
        }),
        node('n_arc', 'arc', {
          x: 400,
          y: 0,
          width: 100,
          height: 100,
          startAngle: 0,
          endAngle: 90,
          thickness: 20,
        }),
        node('n_empty', 'group', { x: 0, y: 200, width: 300, height: 100 }, [
          node('n_dot', 'rect', { x: 10, y: 10, width: 20, height: 20 }),
        ]),
        node('n_tri', 'path', {
          x: 400,
          y: 200,
          width: 100,
          height: 100,
          d: 'M0 0 L100 0 L0 100 Z',
          fill: '#00FF00FF',
        }),
        node('n_frame', 'group', {
          x: 600,
          y: 200,
          width: 100,
          height: 100,
          fill: '#202020FF',
        }),
      ]),
    ),
  ]);
}

describe('07.3 picking by what is drawn', () => {
  const { player } = loadPlayer(scene());
  player.step(16);
  const drawn = (x: number, y: number) => player.pickDrawn(x, y).filter((p) => p !== P('n_root'));
  const boxed = (x: number, y: number) => player.pick(x, y).filter((p) => p !== P('n_root'));

  it('an ellipse by its shape: not its box corners', () => {
    expect(drawn(50, 50)).toEqual([P('n_disc')]);
    expect(drawn(4, 4)).toEqual([]);
    expect(boxed(4, 4)).toEqual([P('n_disc')]);
  });

  it('a ring without fill only on its line, not in its hole', () => {
    expect(drawn(250, 50)).toEqual([]);
    expect(drawn(250, 2)).toEqual([P('n_ring')]);
    expect(boxed(250, 50)).toEqual([P('n_ring')]);
  });

  it('an arc only on its ring segment', () => {
    // 0° to 90°: the upper right quarter, 20 px wide.
    expect(drawn(490, 50)).toEqual([P('n_arc')]);
    expect(drawn(450, 50)).toEqual([]);
    expect(drawn(410, 50)).toEqual([]);
    expect(drawn(450, 95)).toEqual([]);
  });

  it('a group without fill only through its children; a filled one by its box', () => {
    // The group itself draws nothing here (the editor still climbs from the dot to the group).
    expect(drawn(20, 220)).toEqual([P('n_dot')]);
    expect(drawn(200, 250)).toEqual([]);
    expect(boxed(200, 250)).toEqual([P('n_empty')]);
    expect(drawn(650, 250)).toEqual([P('n_frame')]);
  });

  it('a path by its filled outline', () => {
    expect(drawn(420, 220)).toEqual([P('n_tri')]);
    expect(drawn(490, 290)).toEqual([]);
  });
});
