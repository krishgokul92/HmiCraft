import { afterEach, describe, expect, it } from 'vitest';

import type { NodeData } from '../project/nodes';
import {
  clearNodeClipboard,
  nodeClipboard,
  nodeDimension,
  pasteableNodes,
  setNodeClipboard,
} from './node-clipboard';

afterEach(() => clearNodeClipboard());

describe('07.3 node clipboard', () => {
  it('knows 2D from 3D node types', () => {
    expect(nodeDimension('rect')).toBe('2d');
    expect(nodeDimension('group')).toBe('2d');
    expect(nodeDimension('model')).toBe('3d');
    expect(nodeDimension('group3d')).toBe('3d');
    expect(nodeDimension('nope')).toBeNull();
  });

  it('keeps JSON copies, and hands out fresh ones', () => {
    const node: NodeData = { id: 'n_a', type: 'model', name: 'a', props: { position: [1, 2, 3] } };
    setNodeClipboard({ nodes: [node], dimension: '3d', docId: 's3d_a' });
    (node.props!.position as number[])[0] = 9;
    const r = pasteableNodes('3d');
    expect(r?.ok).toBe(true);
    const nodes = r?.ok ? r.entry.nodes : [];
    expect(nodes[0]!.props!.position).toEqual([1, 2, 3]);
    (nodes[0]!.props!.position as number[])[1] = 7;
    expect(nodeClipboard()!.nodes[0]!.props!.position).toEqual([1, 2, 3]);
  });

  it('never mixes 2D and 3D nodes', () => {
    expect(pasteableNodes('2d')).toBeNull();
    setNodeClipboard({ nodes: [{ id: 'n_r', type: 'rect', name: 'r' }], dimension: '2d' });
    expect(pasteableNodes('2d')?.ok).toBe(true);
    expect(pasteableNodes('3d')).toEqual({
      ok: false,
      message: 'The clipboard holds 2D nodes: they cannot be pasted into a 3D scene.',
    });
    setNodeClipboard({ nodes: [{ id: 'n_m', type: 'model', name: 'm' }], dimension: '3d' });
    expect(pasteableNodes('2d')).toMatchObject({ ok: false });
    // A mislabelled entry is judged by its node types too.
    setNodeClipboard({ nodes: [{ id: 'n_m', type: 'model', name: 'm' }], dimension: '2d' });
    expect(pasteableNodes('2d')).toMatchObject({ ok: false });
  });
});
