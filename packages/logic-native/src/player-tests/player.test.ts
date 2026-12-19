import { performance } from 'node:perf_hooks';

import { describe, expect, it } from 'vitest';

import type { Bundle } from '@hmicraft/runtime-core';
import {
  bundle,
  component,
  device,
  flushAsync,
  loadPlayer,
  node,
  project,
  screen,
  stringsDoc,
  tokensDoc,
} from './test-utils';

const P = (id: string): string => `root/scr_main@0/${id}`;

function simpleScreen(): Bundle {
  return bundle([
    screen(
      'scr_main',
      node('n_root', 'group', {}, [
        node('n_a', 'rect', { x: 10, y: 20, width: 30, height: 40 }),
        node('n_t', 'text', { x: 0, y: 100, text: 'Hello', fontSize: 20 }),
        node('n_g', 'group', { x: 100, y: 100 }, [
          node('n_b', 'rect', { x: 5, y: 5, width: 10, height: 10 }),
        ]),
      ]),
      { designSize: [1000, 600] },
    ),
  ]);
}

describe('05.16 design mode: the root document instance', () => {
  it('05.1 instantiates project.startScreen at root/<id>@0, at the device size', () => {
    const { player, backend } = loadPlayer(simpleScreen());
    player.step(16);
    expect(player.rootInstancePath()).toBe('root/scr_main@0');
    expect(player.snapshot()).toMatchObject({ t: 16, screens: ['root/scr_main@0'] });
    expect(player.getLayoutBox(P('n_root'))).toEqual({ x: 0, y: 0, width: 1000, height: 600 });
    const root = backend.getNode(backend.root ?? -1);
    expect(root?.type).toBe('group');
    expect(root?.size).toEqual({ width: 1000, height: 600 });
  });

  it('09.3 options.rootDocId shows a component at its authored size, at the origin', () => {
    const b = bundle([
      screen('scr_main', node('n_root', 'group')),
      component('cmp_btn', node('n_root', 'group', { width: 200, height: 64 })),
    ]);
    const { player } = loadPlayer(b, { rootDocId: 'cmp_btn' });
    expect(player.rootInstancePath()).toBe('root/cmp_btn@0');
    expect(player.getLayoutBox('root/cmp_btn@0/n_root')).toEqual({
      x: 0,
      y: 0,
      width: 200,
      height: 64,
    });
  });

  it('05.14 a missing or unsupported root document shows nothing and logs an error', () => {
    const missing = loadPlayer(simpleScreen(), { rootDocId: 'scr_nope' });
    expect(missing.player.rootInstancePath()).toBeNull();
    expect(missing.traces.map((t) => t.kind)).toEqual(['error']);
    const tokens = loadPlayer(bundle([tokensDoc({})]), { rootDocId: 'tokens' });
    expect(tokens.player.rootInstancePath()).toBeNull();
  });

  it('05.10 an unknown theme or locale logs an error and uses the project default', () => {
    const b = bundle([
      screen('scr_main', node('n_root', 'group', {}, [node('n_t', 'text', { text: { $t: 'k' } })])),
      stringsDoc('en-US', { k: 'Hello' }),
    ]);
    const { player, traces } = loadPlayer(b, { theme: 'dusk', locale: 'fr-FR' });
    expect(traces.map((t) => (t.detail as { code: string }).code)).toEqual([
      'theme.unknown',
      'locale.unknown',
    ]);
    expect(player.getDisplayedValue(P('n_t'), 'text')?.value).toBe('Hello');
  });

  it('09.3 play-mode methods exist and do nothing yet', () => {
    const { player, backend } = loadPlayer(simpleScreen());
    player.step(16);
    backend.clearCalls();
    player.dispatch({ type: 'pointerDown', x: 1, y: 1, t: 0 });
    player.control({ type: 'pause' });
    player.control({ type: 'timeScale', value: 2 });
    player.pinState('root/scr_main@0', 'g', 's');
    player.scrubAnimation('root/scr_main@0', 'intro', 100);
    player.setDataOverride('data.x', 1);
    player.setClock(() => 123);
    expect(player.step(16)).toEqual({ t: 32, layoutNodes: 0, renderUpdates: 0 });
    expect(backend.callsOf('updateNode')).toEqual([]);
  });

  it('05.3 dt is clamped to [0, 100]', () => {
    const { player } = loadPlayer(simpleScreen());
    expect(player.step(250).t).toBe(100);
    expect(player.step(-5).t).toBe(100);
    expect(player.step(Number.NaN).t).toBe(100);
  });
});

describe('05.14 placeholders', () => {
  it('05.14 missing documents (also a missing scene) become labelled placeholders', () => {
    const b = bundle([
      screen(
        'scr_main',
        node('n_root', 'group', {}, [
          node('n_inst', 'instance', { x: 10, y: 10 }, undefined, { component: 'cmp_nope' }),
          node('n_rep', 'repeater', {}, undefined, { template: 'cmp_nope' }),
          node('n_host', 'navigator', { initialScreen: 'scr_other' }),
          node('n_vp', 'viewport3d', {}, undefined, { scene: 's3d_car' }),
          node('n_path', 'path', { d: 'M0 0 L10 10' }),
        ]),
      ),
    ]);
    const { player, backend, traces } = loadPlayer(b);
    player.step(16);
    const labels = backend
      .callsOf('createNode')
      .filter((c) => c.type === 'placeholder')
      .map((c) => backend.getNode(c.id)?.label);
    expect(labels).toEqual([
      'instance: cmp_nope',
      'repeater: cmp_nope',
      'navigator: scr_other',
      'viewport3d: s3d_car',
    ]);
    // 02.6.7 path (P1) is a rendered node type with its own props
    const path = backend.callsOf('createNode').find((c) => c.type === 'path');
    expect(backend.getNode(path?.id ?? -1)?.props['d']).toBe('M0 0 L10 10');
    // design mode shows the placeholder without logging (05.14)
    expect(traces).toEqual([]);
    // a missing component has no size to hug
    expect(player.getLayoutBox(P('n_inst'))).toEqual({ x: 10, y: 10, width: 0, height: 0 });
    // 02.6.12: a navigator fills its parent
    expect(player.getLayoutBox(P('n_host'))).toEqual({ x: 0, y: 0, width: 1000, height: 600 });
    expect(player.getLayoutBox(P('n_vp'))).toEqual({ x: 0, y: 0, width: 640, height: 360 });
    // placeholders only get the common render props
    const inst = backend.getNode(backend.callsOf('createNode')[1]?.id ?? -1);
    expect(Object.keys(inst?.props ?? {})).not.toContain('component');
  });

  it('05.14 play mode logs a missing component', () => {
    const b = bundle([
      screen(
        'scr_main',
        node('n_root', 'group', {}, [
          node('n_inst', 'instance', {}, undefined, { component: 'cmp_nope' }),
        ]),
      ),
    ]);
    const { traces } = loadPlayer(b, { mode: 'play' });
    expect(traces).toEqual([
      expect.objectContaining({
        kind: 'error',
        path: P('n_inst'),
        detail: expect.objectContaining({ code: 'component.missing' }),
      }),
    ]);
  });

  it('an unknown node type is a placeholder with a warning', () => {
    const b = bundle([
      screen('scr_main', node('n_root', 'group', {}, [node('n_x', 'sparkle', { x: 5 })])),
    ]);
    const { player, backend, traces } = loadPlayer(b);
    player.step(16);
    expect(traces.map((t) => (t.detail as { code: string }).code)).toEqual(['node.unknownType']);
    expect(player.getLayoutBox(P('n_x'))?.x).toBe(5);
    expect(backend.callsOf('createNode')[1]?.type).toBe('placeholder');
  });

  it('05.4.3 grid layout (P1) ignores child x/y; an invalid bound track warns once', () => {
    const b = bundle([
      screen(
        'scr_main',
        node('n_root', 'group', {}, [
          node(
            'n_grid',
            'group',
            { layout: 'grid', x: 10, y: 10, gridColumns: { $bind: "['40', 'wide']" } },
            [node('n_a', 'rect', { x: 5, y: 5, width: 10, height: 10 })],
          ),
        ]),
      ),
    ]);
    const { player, traces } = loadPlayer(b);
    player.step(16);
    player.applyDocChange({
      type: 'docPatch',
      docId: 'scr_main',
      ops: [{ op: 'replace', path: '/root/children/0/props/x', value: 20 }],
    });
    player.step(16);
    expect(player.getLayoutBox(P('n_a'))).toEqual({ x: 0, y: 0, width: 10, height: 10 });
    expect(player.getLayoutBox(P('n_grid'))).toEqual({ x: 20, y: 10, width: 40, height: 10 });
    expect(traces).toEqual([
      expect.objectContaining({
        kind: 'warning',
        path: P('n_grid'),
        detail: expect.objectContaining({ code: 'layout.invalidTrack' }),
      }),
    ]);
  });
});

describe('09.4 retained-mode sync', () => {
  it('09.4 creates the tree at load and sends full state on the first step only', () => {
    const { player, backend } = loadPlayer(simpleScreen());
    expect(backend.callsOf('createNode').map((c) => c.type)).toEqual([
      'group',
      'rect',
      'text',
      'group',
      'rect',
    ]);
    expect(backend.callsOf('setRoot')).toHaveLength(1);
    expect(backend.callsOf('updateNode')).toEqual([]);
    const first = player.step(16);
    expect(first.renderUpdates).toBe(5);
    expect(first.layoutNodes).toBe(5);
    expect(backend.callsOf('render')).toHaveLength(1);
    const again = player.step(16);
    expect(again).toEqual({ t: 32, layoutNodes: 0, renderUpdates: 0 });
  });

  it('09.4 sends resolved render props, size, transform and visible, never layout-only props', () => {
    const { player, backend } = loadPlayer(simpleScreen());
    player.step(16);
    const rect = backend.callsOf('updateNode')[1]?.update;
    expect(rect?.size).toEqual({ width: 30, height: 40 });
    expect(rect?.transform).toEqual([1, 0, 0, 1, 10, 20]);
    expect(rect?.visible).toBe(true);
    expect(rect?.props).toMatchObject({ fill: '#D9D9D9FF', opacity: 1, cornerRadius: 0 });
    for (const p of ['x', 'y', 'width', 'height', 'constraintH', 'rotation', 'visible']) {
      expect(rect?.props).not.toHaveProperty(p);
    }
    const text = backend.callsOf('updateNode')[2]?.update;
    expect(text?.props).toMatchObject({ text: 'Hello', fontFamily: 'Inter', wrap: 'word' });
  });

  it('09.4 a prop change sends only that prop', () => {
    const { player, backend } = loadPlayer(simpleScreen());
    player.step(16);
    backend.clearCalls();
    const r = player.applyDocChange({
      type: 'docPatch',
      docId: 'scr_main',
      ops: [{ op: 'add', path: '/root/children/0/props/fill', value: '#FF0000FF' }],
    });
    expect(r).toEqual({ ok: true, rebuilt: false });
    expect(player.getDisplayedValue(P('n_a'), 'fill')).toEqual({
      value: '#FF0000FF',
      layer: 'authored',
    });
    expect(player.step(16)).toMatchObject({ layoutNodes: 0, renderUpdates: 1 });
    expect(backend.callsOf('updateNode')).toEqual([
      { method: 'updateNode', id: 2, update: { props: { fill: '#FF0000FF' } } },
    ]);
    expect(backend.measureCount).toBe(0);
  });

  it('09.4 a position change re-lays out one node and sends only its transform', () => {
    const { player, backend } = loadPlayer(simpleScreen());
    player.step(16);
    backend.clearCalls();
    player.applyDocChange({
      type: 'docPatch',
      docId: 'scr_main',
      ops: [{ op: 'replace', path: '/root/children/0/props/x', value: 15 }],
    });
    expect(player.step(16)).toMatchObject({ layoutNodes: 1, renderUpdates: 1 });
    expect(backend.callsOf('updateNode')[0]?.update).toEqual({
      transform: [1, 0, 0, 1, 15, 20],
    });
  });

  it('02.4 a rotation change sends only the transform, without layout', () => {
    const { player, backend } = loadPlayer(simpleScreen());
    player.step(16);
    backend.clearCalls();
    player.applyDocChange({
      type: 'docPatch',
      docId: 'scr_main',
      ops: [{ op: 'add', path: '/root/children/0/props/rotation', value: 180 }],
    });
    expect(player.step(16)).toMatchObject({ layoutNodes: 0, renderUpdates: 1 });
    // 180° about the center (25, 40): the box corner (10, 20) lands on (40, 60)
    expect(backend.callsOf('updateNode')[0]?.update).toEqual({
      transform: [-1, 0, 0, -1, 40, 60],
    });
  });

  it('05.4.1 a change inside a hug group re-lays out the group', () => {
    const { player, backend } = loadPlayer(simpleScreen());
    player.step(16);
    backend.clearCalls();
    player.applyDocChange({
      type: 'docPatch',
      docId: 'scr_main',
      ops: [{ op: 'replace', path: '/root/children/2/children/0/props/width', value: 50 }],
    });
    const stats = player.step(16);
    expect(stats.layoutNodes).toBe(2);
    expect(player.getLayoutBox(P('n_g'))).toEqual({ x: 100, y: 100, width: 55, height: 15 });
    expect(backend.callsOf('updateNode').map((c) => c.id)).toEqual([5, 4]);
  });

  it('05.4 toggling visible excludes and restores the node in layout', () => {
    const { player, backend } = loadPlayer(simpleScreen());
    player.step(16);
    const hide = player.applyDocChange({
      type: 'docPatch',
      docId: 'scr_main',
      ops: [{ op: 'add', path: '/root/children/2/children/0/props/visible', value: false }],
    });
    expect(hide.ok).toBe(true);
    player.step(16);
    expect(player.getLayoutBox(P('n_b'))).toBeNull();
    expect(player.getWorldBox(P('n_b'))).toBeNull();
    expect(player.getLayoutBox(P('n_g'))).toEqual({ x: 100, y: 100, width: 0, height: 0 });
    expect(backend.getNode(5)?.visible).toBe(false);
    player.applyDocChange({
      type: 'docPatch',
      docId: 'scr_main',
      ops: [{ op: 'remove', path: '/root/children/2/children/0/props/visible' }],
    });
    player.step(16);
    expect(player.getLayoutBox(P('n_g'))).toEqual({ x: 100, y: 100, width: 15, height: 15 });
    expect(backend.getNode(5)?.visible).toBe(true);
  });

  it('09.4 two runs produce identical backend call logs (05.15)', () => {
    const run = () => {
      const { player, backend } = loadPlayer(simpleScreen());
      player.step(16);
      player.applyDocChange({
        type: 'docPatch',
        docId: 'scr_main',
        ops: [{ op: 'replace', path: '/root/children/1/props/text', value: 'Changed text' }],
      });
      player.step(16);
      return JSON.stringify(backend.calls);
    };
    expect(run()).toBe(run());
  });
});

describe('05.16 editor-hidden nodes', () => {
  const b = bundle([
    screen(
      'scr_main',
      node('n_root', 'group', {}, [
        node('n_h', 'rect', { x: 0, y: 0 }, undefined, { editor: { hidden: true } }),
      ]),
    ),
  ]);

  it('04.1 design mode renders editor.hidden nodes invisible but lays them out', () => {
    const { player, backend } = loadPlayer(b);
    player.step(16);
    expect(backend.getNode(2)?.visible).toBe(false);
    expect(player.getLayoutBox(P('n_h'))).toEqual({ x: 0, y: 0, width: 100, height: 100 });
    expect(player.pick(50, 50)).toEqual([P('n_root')]);
  });

  it('04.1 play mode ignores editor metadata', () => {
    const { player, backend } = loadPlayer(b, { mode: 'play' });
    player.step(16);
    expect(backend.getNode(2)?.visible).toBe(true);
    expect(player.pick(50, 50)).toEqual([P('n_h'), P('n_root')]);
  });

  it('04.1 toggling editor.hidden updates visibility only', () => {
    const { player, backend } = loadPlayer(b);
    player.step(16);
    backend.clearCalls();
    player.applyDocChange({
      type: 'docPatch',
      docId: 'scr_main',
      ops: [{ op: 'replace', path: '/root/children/0/editor/hidden', value: false }],
    });
    expect(player.step(16)).toMatchObject({ layoutNodes: 0, renderUpdates: 1 });
    expect(backend.callsOf('updateNode')[0]?.update).toEqual({ visible: true });
  });
});

describe('07.3 picking and world boxes', () => {
  it('05.7.1 picks top-most first and skips content outside a clip', () => {
    const b = bundle([
      screen(
        'scr_main',
        node('n_root', 'group', {}, [
          node('n_back', 'rect', { x: 0, y: 0, width: 200, height: 200 }),
          node('n_clip', 'group', { x: 0, y: 0, width: 50, height: 50, clip: true }, [
            node('n_big', 'rect', { x: 0, y: 0, width: 300, height: 300 }),
          ]),
        ]),
      ),
    ]);
    const { player } = loadPlayer(b);
    expect(player.pick(10, 10)).toEqual([P('n_big'), P('n_clip'), P('n_back'), P('n_root')]);
    expect(player.pick(100, 100)).toEqual([P('n_back'), P('n_root')]);
    expect(player.pick(-5, -5)).toEqual([]);
  });

  it('returns null or empty for unknown paths', () => {
    const { player } = loadPlayer(simpleScreen());
    expect(player.getLayoutBox('root/scr_main@0/n_nope')).toBeNull();
    expect(player.getWorldBox('nope')).toBeNull();
    expect(player.getDisplayedValue(P('n_a'), 'nope')).toBeUndefined();
    expect(player.getDisplayedValue('nope', 'x')).toBeUndefined();
  });
});

describe('08.3 applyDocChange', () => {
  it('08.3 adds, removes and reorders children in place, keeping kept nodes', () => {
    const { player, backend } = loadPlayer(simpleScreen());
    player.step(16);
    backend.clearCalls();
    const r = player.applyDocChange({
      type: 'docPatch',
      docId: 'scr_main',
      ops: [
        { op: 'remove', path: '/root/children/1' },
        { op: 'add', path: '/root/children/0', value: node('n_new', 'ellipse', { x: 1, y: 2 }) },
      ],
    });
    expect(r).toEqual({ ok: true, rebuilt: false });
    expect(backend.callsOf('createNode')).toEqual([
      { method: 'createNode', id: 6, type: 'ellipse' },
    ]);
    expect(backend.callsOf('setChildren')).toEqual([
      { method: 'setChildren', id: 1, children: [6, 2, 4] },
    ]);
    expect(backend.callsOf('removeNode')).toEqual([{ method: 'removeNode', id: 3 }]);
    const stats = player.step(16);
    expect(stats.layoutNodes).toBe(1);
    expect(stats.renderUpdates).toBe(1);
    expect(player.getLayoutBox(P('n_new'))).toEqual({ x: 1, y: 2, width: 100, height: 100 });
    expect(player.getLayoutBox(P('n_t'))).toBeNull();
    expect(backend.violations).toEqual([]);
  });

  it('08.3 a node whose type changes is rebuilt under the same path', () => {
    const { player, backend } = loadPlayer(simpleScreen());
    player.step(16);
    backend.clearCalls();
    player.applyDocChange({
      type: 'docPatch',
      docId: 'scr_main',
      ops: [{ op: 'replace', path: '/root/children/0/type', value: 'ellipse' }],
    });
    player.step(16);
    expect(backend.callsOf('createNode')[0]?.type).toBe('ellipse');
    expect(backend.callsOf('removeNode')).toEqual([{ method: 'removeNode', id: 2 }]);
    expect(player.getLayoutBox(P('n_a'))).toEqual({ x: 10, y: 20, width: 30, height: 40 });
    expect(backend.violations).toEqual([]);
  });

  it('08.3 a failing patch changes nothing and reports the error', () => {
    const { player, backend } = loadPlayer(simpleScreen());
    player.step(16);
    backend.clearCalls();
    const r = player.applyDocChange({
      type: 'docPatch',
      docId: 'scr_main',
      ops: [
        { op: 'replace', path: '/root/children/0/props/x', value: 99 },
        { op: 'remove', path: '/root/children/9' },
      ],
    });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/out of range/);
    player.step(16);
    expect(player.getLayoutBox(P('n_a'))?.x).toBe(10);
    expect(player.applyDocChange({ type: 'docPatch', docId: 'scr_nope', ops: [] }).ok).toBe(false);
    expect(player.applyDocChange({ type: 'docSet', doc: { format: 'nope' } }).ok).toBe(false);
    expect(player.applyDocChange({ type: 'docRemove', docId: 'prj_test' }).ok).toBe(false);
  });

  it('08.3 replacing the root node with another id rebuilds the instance', () => {
    const { player, backend } = loadPlayer(simpleScreen());
    player.step(16);
    const r = player.applyDocChange({
      type: 'docPatch',
      docId: 'scr_main',
      ops: [{ op: 'replace', path: '/root', value: node('n_other', 'group') }],
    });
    expect(r).toEqual({ ok: true, rebuilt: true });
    player.step(16);
    expect(player.getLayoutBox(P('n_other'))).not.toBeNull();
    expect(player.getLayoutBox(P('n_root'))).toBeNull();
    expect(backend.nodeCount).toBe(1);
    expect(backend.violations).toEqual([]);
  });

  it('08.3 docSet diffs the new document; docRemove clears the root; docSet restores it', () => {
    const b = simpleScreen();
    const { player, backend } = loadPlayer(b);
    player.step(16);
    backend.clearCalls();
    const doc = screen(
      'scr_main',
      node('n_root', 'group', {}, [
        node('n_a', 'rect', { x: 10, y: 20, width: 30, height: 40, opacity: 0.5 }),
        node('n_t', 'text', { x: 0, y: 100, text: 'Hello', fontSize: 20 }),
        node('n_g', 'group', { x: 100, y: 100 }, [
          node('n_b', 'rect', { x: 5, y: 5, width: 10, height: 10 }),
        ]),
      ]),
      { designSize: [1000, 600] },
    );
    expect(player.applyDocChange({ type: 'docSet', doc })).toEqual({ ok: true, rebuilt: false });
    player.step(16);
    expect(backend.callsOf('updateNode')).toEqual([
      { method: 'updateNode', id: 2, update: { props: { opacity: 0.5 } } },
    ]);
    expect(player.applyDocChange({ type: 'docRemove', docId: 'scr_main' })).toEqual({
      ok: true,
      rebuilt: false,
    });
    expect(player.rootInstancePath()).toBeNull();
    expect(backend.nodeCount).toBe(0);
    expect(backend.root).toBeNull();
    expect(player.applyDocChange({ type: 'docSet', doc })).toEqual({ ok: true, rebuilt: true });
    player.step(16);
    expect(player.getLayoutBox(P('n_b'))).toEqual({ x: 5, y: 5, width: 10, height: 10 });
    expect(backend.violations).toEqual([]);
  });

  it('05.4.1 changing designSize re-lays out against the new reference', () => {
    const b = bundle([
      screen(
        'scr_main',
        node('n_root', 'group', {}, [
          node('n_r', 'rect', { x: 100, y: 0, width: 10, height: 10, constraintH: 'right' }),
        ]),
        { designSize: [1000, 600] },
      ),
    ]);
    const { player } = loadPlayer(b);
    expect(player.getLayoutBox(P('n_r'))?.x).toBe(100);
    player.applyDocChange({
      type: 'docPatch',
      docId: 'scr_main',
      ops: [{ op: 'replace', path: '/designSize', value: [800, 600] }],
    });
    expect(player.getLayoutBox(P('n_r'))?.x).toBe(300);
  });

  it('02.10 a tokens change re-resolves token users only', () => {
    const b = bundle([
      tokensDoc({ 'color.a': { type: 'color', value: '#111111FF' } }),
      screen(
        'scr_main',
        node('n_root', 'group', {}, [
          node('n_tok', 'rect', { fill: { $token: 'color.a' } }),
          node('n_lit', 'rect', { fill: '#222222FF' }),
        ]),
      ),
    ]);
    const { player, backend } = loadPlayer(b);
    player.step(16);
    backend.clearCalls();
    const r = player.applyDocChange({
      type: 'docPatch',
      docId: 'tokens',
      ops: [{ op: 'replace', path: '/tokens/color.a/value', value: '#333333FF' }],
    });
    expect(r.ok).toBe(true);
    expect(player.getDisplayedValue(P('n_tok'), 'fill')?.value).toBe('#333333FF');
    player.step(16);
    expect(backend.callsOf('updateNode')).toEqual([
      { method: 'updateNode', id: 2, update: { props: { fill: '#333333FF' } } },
    ]);
    player.applyDocChange({ type: 'docRemove', docId: 'tokens' });
    expect(player.getDisplayedValue(P('n_tok'), 'fill')).toEqual({
      value: '#D9D9D9FF',
      layer: 'default',
    });
  });

  it('02.11 a strings change re-resolves translations and re-measures text', () => {
    const b = bundle([
      stringsDoc('en-US', { 'home.title': 'Home' }),
      screen(
        'scr_main',
        node('n_root', 'group', {}, [
          node('n_t', 'text', { text: { $t: 'home.title' }, fontSize: 20 }),
        ]),
      ),
    ]);
    const { player } = loadPlayer(b);
    expect(player.getLayoutBox(P('n_t'))?.width).toBe(44);
    player.applyDocChange({
      type: 'docPatch',
      docId: 'strings:en-US',
      ops: [{ op: 'replace', path: '/strings/home.title', value: 'Homepage' }],
    });
    expect(player.getDisplayedValue(P('n_t'), 'text')?.value).toBe('Homepage');
    expect(player.getLayoutBox(P('n_t'))?.width).toBe(88);
  });

  it('02.6.10 a component change resizes its hug instances', () => {
    const b = bundle([
      screen(
        'scr_main',
        node('n_root', 'group', {}, [
          node('n_i', 'instance', {}, undefined, { component: 'cmp_c' }),
        ]),
      ),
      component('cmp_c', node('n_root', 'group', { width: 50, height: 20 })),
    ]);
    const { player } = loadPlayer(b);
    expect(player.getLayoutBox(P('n_i'))?.width).toBe(50);
    player.applyDocChange({
      type: 'docPatch',
      docId: 'cmp_c',
      ops: [{ op: 'replace', path: '/root/props/width', value: 80 }],
    });
    expect(player.getLayoutBox(P('n_i'))?.width).toBe(80);
  });

  it('08.3 a project change is a full restart', () => {
    const b = bundle(
      [screen('scr_main', node('n_root', 'group')), screen('scr_two', node('n_root', 'group'))],
      { project: project() },
    );
    const { player, backend } = loadPlayer(b);
    player.step(16);
    const r = player.applyDocChange({
      type: 'docPatch',
      docId: 'prj_test',
      ops: [{ op: 'replace', path: '/startScreen', value: 'scr_two' }],
    });
    expect(r).toEqual({ ok: true, rebuilt: true });
    expect(player.rootInstancePath()).toBe('root/scr_two@0');
    expect(backend.nodeCount).toBe(1);
    expect(backend.violations).toEqual([]);
  });

  // Timing on a shared machine: per-batch CPU time of this thread and wall time, medians, and up
  // to two retries for a run starved even of CPU time. The incremental checks are exact.
  it(
    '09.5 a prop change on a 2,000-node screen is incremental (under 5 ms on average)',
    {
      retry: 2,
      timeout: 60_000,
    },
    () => {
      const groups = [];
      for (let g = 0; g < 40; g++) {
        const kids = [];
        for (let i = 0; i < 49; i++) {
          kids.push(
            i % 7 === 0
              ? node(`n_t${g}_${i}`, 'text', { x: i * 10, y: 0, text: `Label ${i}`, fontSize: 14 })
              : node(`n_r${g}_${i}`, 'rect', { x: i * 10, y: 0, width: 8, height: 8 }),
          );
        }
        groups.push(node(`n_g${g}`, 'group', { x: 0, y: g * 20, width: 900, height: 18 }, kids));
      }
      const b = bundle([screen('scr_main', node('n_root', 'group', {}, groups))]);
      const { player, backend } = loadPlayer(b);
      player.step(16);
      expect(backend.nodeCount).toBe(2001);
      backend.clearCalls();
      /** CPU ms of this thread (Windows counts it in 15.6 ms ticks: batches are long enough). */
      const cpuMs = (): number => {
        const u = process.threadCpuUsage?.() ?? process.cpuUsage();
        return (u.user + u.system) / 1000;
      };
      const median = (xs: readonly number[]): number =>
        [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] as number;
      let rounds = 0;
      let layoutNodes = 0;
      let renderUpdates = 0;
      let failed = 0;
      /** One edit (fill and x of one rect) and one step. */
      const edit = (): void => {
        const k = rounds++;
        const g = k % 40;
        const i = 1 + (k % 6);
        const result = player.applyDocChange({
          type: 'docPatch',
          docId: 'scr_main',
          ops: [
            { op: 'add', path: `/root/children/${g}/children/${i}/props/fill`, value: '#FF0000FF' },
            { op: 'replace', path: `/root/children/${g}/children/${i}/props/x`, value: k },
          ],
        });
        if (!result.ok) failed++;
        const stats = player.step(16);
        layoutNodes += stats.layoutNodes;
        renderUpdates += stats.renderUpdates;
      };
      for (let k = 0; k < 20; k++) edit(); // warm-up (JIT)
      const wall: number[] = [];
      const cpu: number[] = [];
      for (let b = 0; b < 7; b++) {
        const w0 = performance.now();
        const c0 = cpuMs();
        for (let k = 0; k < 30; k++) edit();
        wall.push((performance.now() - w0) / 30);
        cpu.push((cpuMs() - c0) / 30);
      }
      expect(failed).toBe(0);
      expect(layoutNodes).toBe(rounds);
      expect(renderUpdates).toBe(rounds);
      expect(backend.measureCount).toBe(0);
      // At the limit a batch of 30 edits takes 150 ms: several CPU clock ticks.
      const avgMs = Math.min(median(wall), median(cpu));
      expect(avgMs, `ms per edit: wall ${median(wall)}, cpu ${median(cpu)}`).toBeLessThan(5);
    },
  );
});

describe('05.14 assets', () => {
  const withAssets = (): Bundle =>
    bundle(
      [
        screen(
          'scr_main',
          node('n_root', 'group', {}, [
            node('n_img', 'image', { source: 'ast_logo', width: 'hug', height: 'hug' }),
            node('n_missing', 'image', { source: 'ast_gone' }),
            node('n_t', 'text', { text: 'Hi', fontFamily: 'Roboto', fontSize: 20 }),
          ]),
        ),
      ],
      {
        assets: [
          { id: 'ast_logo', kind: 'image', url: 'logo.png', meta: { kind: 'image' }, hash: '' },
          { id: 'ast_gone', kind: 'image', url: 'gone.png', meta: { kind: 'image' }, hash: '' },
          {
            id: 'ast_font',
            kind: 'font',
            url: 'r.ttf',
            meta: { kind: 'font', family: 'Roboto' },
            hash: '',
          },
          { id: 'ast_glb', kind: 'model', url: 'car.glb', meta: { kind: 'model' }, hash: '' },
        ],
      },
    );

  it('05.14 loads image, font and model assets; a failed image is traced and keeps its source', async () => {
    const { player, backend, traces } = loadPlayer(
      withAssets(),
      {},
      {
        failAssets: ['ast_gone'],
        imageSizes: { ast_logo: [64, 32] },
      },
    );
    expect(backend.callsOf('loadAsset').map((c) => c.asset.id)).toEqual([
      'ast_logo',
      'ast_gone',
      'ast_font',
      // M5: models load too (05 § 5.12)
      'ast_glb',
    ]);
    // before the image loads, a hug image has no natural size
    expect(player.getLayoutBox(P('n_img'))).toEqual({ x: 0, y: 0, width: 0, height: 0 });
    await flushAsync();
    expect(traces.map((t) => [t.kind, (t.detail as { code: string; id: string }).code])).toEqual([
      ['asset', 'asset.loaded'],
      ['asset', 'asset.failed'],
      ['asset', 'asset.loaded'],
      ['asset', 'asset.loaded'],
    ]);
    player.step(16);
    expect(player.getLayoutBox(P('n_img'))).toEqual({ x: 0, y: 0, width: 64, height: 32 });
    expect(player.getDisplayedValue(P('n_missing'), 'source')?.value).toBe('ast_gone');
    expect(backend.getNode(3)?.props['source']).toBe('ast_gone');
  });

  it('05.4.4 text is measured again when fonts finish loading', async () => {
    const { player, backend } = loadPlayer(withAssets());
    player.step(16);
    const before = backend.measureCount;
    expect(before).toBeGreaterThan(0);
    await flushAsync();
    const stats = player.step(16);
    expect(backend.measureCount).toBeGreaterThan(before);
    expect(stats.layoutNodes).toBeGreaterThanOrEqual(1);
  });

  it('ignores asset results that arrive after a reload or dispose', async () => {
    const { player, traces } = loadPlayer(withAssets());
    player.dispose();
    await flushAsync();
    expect(traces).toEqual([]);
  });
});

describe('05.14 the player never throws', () => {
  it('survives garbage input', () => {
    const player = loadPlayer(simpleScreen()).player;
    const broken = loadPlayer({} as Bundle);
    expect(broken.traces.map((t) => t.kind)).toEqual(['error']);
    expect(broken.player.step(16).t).toBe(16);
    expect(broken.player.pick(1, 1)).toEqual([]);
    expect(broken.player.applyDocChange({ type: 'docRemove', docId: 'x' }).ok).toBe(false);
    expect(
      player.applyDocChange({
        type: 'docPatch',
        docId: 'scr_main',
        ops: [{ op: 'move', path: '/a' }],
      } as never).ok,
    ).toBe(false);
    const listenerThrows = loadPlayer(simpleScreen(), { rootDocId: 'scr_nope' });
    listenerThrows.player.onTrace(() => {
      throw new Error('listener');
    });
    expect(() =>
      listenerThrows.player.load(simpleScreen(), {
        mode: 'design',
        deviceProfile: device(10, 10),
        locale: 'en-US',
        theme: 'day',
        seed: 0,
        backend: listenerThrows.backend,
        rootDocId: 'scr_nope',
      }),
    ).not.toThrow();
  });

  it('dispose removes every render node', () => {
    const { player, backend } = loadPlayer(simpleScreen());
    player.step(16);
    player.dispose();
    expect(backend.nodeCount).toBe(0);
    expect(backend.root).toBeNull();
    expect(backend.violations).toEqual([]);
    expect(player.step(16).renderUpdates).toBe(0);
  });

  it('load replaces the previous tree', () => {
    const { player, backend } = loadPlayer(simpleScreen());
    player.step(16);
    player.load(simpleScreen(), {
      mode: 'design',
      deviceProfile: device(1000, 600),
      locale: 'en-US',
      theme: 'day',
      seed: 0,
      backend,
    });
    player.step(16);
    expect(backend.nodeCount).toBe(5);
    expect(backend.violations).toEqual([]);
  });
});
