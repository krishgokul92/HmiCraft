import { describe, expect, it } from 'vitest';

import type { Bundle } from '@hmicraft/runtime-core';
import { bundle, component, loadPlayer, node, screen } from './test-utils';

type Json = Record<string, unknown>;

const S = 'root/scr_main@0';

function dataDoc(id: string, name: string, fields: Json): Json {
  return { format: 'hmicraft.data', formatVersion: 1, id, name, fields };
}

/** A button component: 200 × 64, a background filling it and a label bound to `param.label`. */
function button(extra: Json = {}): Json {
  return component(
    'cmp_btn',
    node('n_root', 'group', { width: 200, height: 64 }, [
      node('n_bg', 'rect', { width: 'fill', height: 'fill' }),
      node('n_label', 'text', {
        x: 10,
        y: 20,
        text: { $bind: 'param.label' },
        fontSize: 20,
      }),
      node('n_dot', 'rect', { x: 180, y: 10, width: 10, height: 10, constraintH: 'right' }),
    ]),
    { params: { label: { type: 'text', default: 'Button' } }, ...extra },
  );
}

function withScreen(children: Json[], docs: Json[] = [button()]): Bundle {
  return bundle([screen('scr_main', node('n_root', 'group', {}, children)), ...docs]);
}

const inst = (id: string, props: Json = {}, extra: Json = {}): Json =>
  node(id, 'instance', props, undefined, { component: 'cmp_btn', ...extra });

describe('02.6.10 instances', () => {
  it('02.6.10 a hug instance takes the component root size; paths go inside (05.17)', () => {
    const { player, backend } = loadPlayer(withScreen([inst('n_btn', { x: 30, y: 40 })]));
    player.step(16);
    expect(player.getLayoutBox(`${S}/n_btn`)).toEqual({ x: 30, y: 40, width: 200, height: 64 });
    expect(player.getLayoutBox(`${S}/n_btn/n_root`)).toEqual({
      x: 0,
      y: 0,
      width: 200,
      height: 64,
    });
    expect(player.getLayoutBox(`${S}/n_btn/n_bg`)).toEqual({ x: 0, y: 0, width: 200, height: 64 });
    expect(player.getWorldBox(`${S}/n_btn/n_dot`)).toEqual([
      [210, 50],
      [220, 50],
      [220, 60],
      [210, 60],
    ]);
    expect(player.pick(215, 55)).toEqual([
      `${S}/n_btn/n_dot`,
      `${S}/n_btn/n_bg`,
      `${S}/n_btn/n_root`,
      `${S}/n_btn`,
      `${S}/n_root`,
    ]);
    // the instance is a group render node whose child is the component root
    const instNode = backend.getNode(backend.callsOf('createNode')[1]?.id ?? -1);
    expect(instNode?.type).toBe('group');
    expect(instNode?.children).toHaveLength(1);
    expect(backend.violations).toEqual([]);
  });

  it('02.9 params use the component default unless the instance supplies a value', () => {
    const { player } = loadPlayer(
      withScreen([
        inst('n_a'),
        inst('n_b', { y: 100 }, { params: { label: 'OK' } }),
        inst('n_c', { y: 200 }, { params: { label: { $bind: "'Hi ' + param.who" } } }),
      ]),
    );
    expect(player.getDisplayedValue(`${S}/n_a/n_label`, 'text')).toEqual({
      value: 'Button',
      layer: 'authored',
    });
    expect(player.getDisplayedValue(`${S}/n_b/n_label`, 'text')?.value).toBe('OK');
    // evaluated in the parent's scope: the screen has no param "who" → null → "Hi "
    expect(player.getDisplayedValue(`${S}/n_c/n_label`, 'text')?.value).toBe('Hi ');
    // 05.4.4: "OK" = 2 × 11
    expect(player.getLayoutBox(`${S}/n_b/n_label`)?.width).toBe(22);
  });

  it('02.6.10 a resized instance resizes the component root; children follow constraints', () => {
    const { player } = loadPlayer(withScreen([inst('n_btn', { width: 300, height: 'hug' })]));
    expect(player.getLayoutBox(`${S}/n_btn`)).toEqual({ x: 0, y: 0, width: 300, height: 64 });
    expect(player.getLayoutBox(`${S}/n_btn/n_root`)).toEqual({
      x: 0,
      y: 0,
      width: 300,
      height: 64,
    });
    expect(player.getLayoutBox(`${S}/n_btn/n_bg`)?.width).toBe(300);
    // constraintH right: x + Δ = 180 + 100
    expect(player.getLayoutBox(`${S}/n_btn/n_dot`)?.x).toBe(280);
    expect(player.getLayoutBox(`${S}/n_btn/n_label`)?.x).toBe(10);
  });

  it('05.4.1 a component root’s reference follows hot reload; a fill root takes its instance’s reference size', () => {
    const b = bundle([
      screen(
        'scr_main',
        node('n_root', 'group', {}, [
          node('n_i', 'instance', { width: 300, height: 50 }, undefined, { component: 'cmp_c' }),
        ]),
      ),
      component(
        'cmp_c',
        node('n_root', 'group', { width: 200, height: 50 }, [
          node('n_r', 'rect', { x: 180, width: 20, height: 20, constraintH: 'right' }),
        ]),
      ),
    ]);
    const { player } = loadPlayer(b);
    const rx = (): number | undefined => player.getLayoutBox(`${S}/n_i/n_r`)?.x;
    const setRootWidth = (value: unknown): void => {
      player.applyDocChange({
        type: 'docPatch',
        docId: 'cmp_c',
        ops: [{ op: 'replace', path: '/root/props/width', value }],
      });
    };
    // reference 200, actual 300
    expect(rx()).toBe(280);
    // the root is laid out again by its instance, against its new authored size
    setRootWidth(250);
    expect(rx()).toBe(230);
    // a fill root: the instance's size at the screen's reference size (300), Δ = 0
    setRootWidth('fill');
    expect(player.getLayoutBox(`${S}/n_i/n_root`)?.width).toBe(300);
    expect(rx()).toBe(180);
  });

  it('02.6.10 a fill instance takes its parent size', () => {
    const { player } = loadPlayer(
      withScreen([
        node('n_box', 'group', { width: 500, height: 100 }, [inst('n_btn', { width: 'fill' })]),
      ]),
    );
    expect(player.getLayoutBox(`${S}/n_btn`)).toEqual({ x: 0, y: 0, width: 500, height: 64 });
    expect(player.getLayoutBox(`${S}/n_btn/n_dot`)?.x).toBe(480);
  });

  it('02.9 nested instances, params passed down through param.*', () => {
    const card = component(
      'cmp_card',
      node('n_root', 'group', { width: 400, height: 200 }, [
        node('n_ok', 'instance', { x: 100, y: 100 }, undefined, {
          component: 'cmp_btn',
          params: { label: { $bind: 'param.action' } },
        }),
      ]),
      { params: { action: { type: 'text', default: 'Go' } } },
    );
    const { player } = loadPlayer(
      withScreen(
        [
          node('n_card', 'instance', { x: 50 }, undefined, {
            component: 'cmp_card',
            params: { action: 'Save' },
          }),
        ],
        [button(), card],
      ),
    );
    expect(player.getDisplayedValue(`${S}/n_card/n_ok/n_label`, 'text')?.value).toBe('Save');
    expect(player.getWorldBox(`${S}/n_card/n_ok/n_root`)?.[0]).toEqual([150, 100]);
    // 05.17: the instance path of the inner instance is a node path in the outer one
    expect(player.getLayoutBox(`${S}/n_card/n_ok`)).toEqual({
      x: 100,
      y: 100,
      width: 200,
      height: 64,
    });
  });

  it('02.9 recursion (direct or indirect) becomes a placeholder plus a trace', () => {
    const a = component(
      'cmp_a',
      node('n_root', 'group', { width: 100, height: 50 }, [
        node('n_b', 'instance', {}, undefined, { component: 'cmp_b' }),
      ]),
    );
    const b = component(
      'cmp_b',
      node('n_root', 'group', { width: 80, height: 40 }, [
        node('n_a', 'instance', {}, undefined, { component: 'cmp_a' }),
        node('n_self', 'instance', { y: 10 }, undefined, { component: 'cmp_b' }),
      ]),
    );
    const { player, backend, traces } = loadPlayer(
      withScreen([node('n_top', 'instance', {}, undefined, { component: 'cmp_a' })], [a, b]),
    );
    player.step(16);
    expect(traces.map((t) => [t.path, (t.detail as { code: string }).code])).toEqual([
      [`${S}/n_top/n_b/n_a`, 'component.recursive'],
      [`${S}/n_top/n_b/n_self`, 'component.recursive'],
    ]);
    const labels = backend
      .callsOf('createNode')
      .filter((c) => c.type === 'placeholder')
      .map((c) => backend.getNode(c.id)?.label);
    expect(labels).toEqual(['instance: cmp_a (recursive)', 'instance: cmp_b (recursive)']);
    // a recursive placeholder hugs its component root's authored size
    expect(player.getLayoutBox(`${S}/n_top/n_b/n_a`)).toEqual({
      x: 0,
      y: 0,
      width: 100,
      height: 50,
    });
  });

  it('02.9 a component change updates every instance', () => {
    const { player, backend } = loadPlayer(withScreen([inst('n_a'), inst('n_b', { y: 100 })]));
    player.step(16);
    backend.clearCalls();
    const r = player.applyDocChange({
      type: 'docPatch',
      docId: 'cmp_btn',
      ops: [
        { op: 'add', path: '/root/children/0/props/fill', value: '#FF0000FF' },
        { op: 'replace', path: '/params/label/default', value: 'Tap' },
      ],
    });
    expect(r).toEqual({ ok: true, rebuilt: false });
    expect(player.getDisplayedValue(`${S}/n_a/n_bg`, 'fill')?.value).toBe('#FF0000FF');
    expect(player.getDisplayedValue(`${S}/n_b/n_bg`, 'fill')?.value).toBe('#FF0000FF');
    expect(player.getDisplayedValue(`${S}/n_b/n_label`, 'text')?.value).toBe('Tap');
    player.step(16);
    // nothing was rebuilt
    expect(backend.callsOf('createNode')).toEqual([]);
    // a new root size resizes hug instances
    player.applyDocChange({
      type: 'docPatch',
      docId: 'cmp_btn',
      ops: [{ op: 'replace', path: '/root/props/width', value: 240 }],
    });
    expect(player.getLayoutBox(`${S}/n_b`)?.width).toBe(240);
    // removing the component turns instances into placeholders; adding it back restores them
    player.applyDocChange({ type: 'docRemove', docId: 'cmp_btn' });
    player.step(16);
    expect(player.getLayoutBox(`${S}/n_a/n_bg`)).toBeNull();
    player.applyDocChange({ type: 'docSet', doc: button() });
    player.step(16);
    expect(player.getLayoutBox(`${S}/n_a/n_bg`)).toEqual({ x: 0, y: 0, width: 200, height: 64 });
    expect(backend.violations).toEqual([]);
  });

  it('02.6.10 changing the params or the component of an instance', () => {
    const other = component('cmp_other', node('n_root', 'group', { width: 30, height: 30 }));
    const { player, backend } = loadPlayer(withScreen([inst('n_a')], [button(), other]));
    player.step(16);
    player.applyDocChange({
      type: 'docPatch',
      docId: 'scr_main',
      ops: [{ op: 'add', path: '/root/children/0/params', value: { label: 'New' } }],
    });
    expect(player.getDisplayedValue(`${S}/n_a/n_label`, 'text')?.value).toBe('New');
    player.applyDocChange({
      type: 'docPatch',
      docId: 'scr_main',
      ops: [{ op: 'replace', path: '/root/children/0/component', value: 'cmp_other' }],
    });
    expect(player.getLayoutBox(`${S}/n_a`)).toEqual({ x: 0, y: 0, width: 30, height: 30 });
    expect(player.getLayoutBox(`${S}/n_a/n_label`)).toBeNull();
    player.step(16);
    expect(backend.violations).toEqual([]);
  });

  it('05.4.2 a hug instance in a stack is sized by its component; a hug component root hugs', () => {
    const chip = component(
      'cmp_chip',
      node('n_root', 'group', { layout: 'stack', direction: 'row', padding: 5, gap: 5 }, [
        node('n_icon', 'rect', { width: 20, height: 20 }),
        node('n_text', 'text', { text: { $bind: 'param.text' }, fontSize: 20 }),
      ]),
      { params: { text: { type: 'string', default: 'abc' } } },
    );
    const { player } = loadPlayer(
      withScreen(
        [
          node('n_list', 'group', { layout: 'stack', gap: 10 }, [
            inst('n_btn'),
            node('n_chip', 'instance', {}, undefined, { component: 'cmp_chip' }),
            node('n_chip2', 'instance', {}, undefined, {
              component: 'cmp_chip',
              params: { text: 'abcdef' },
            }),
          ]),
        ],
        [button(), chip],
      ),
    );
    // chip: 5 + 20 + 5 + 33 + 5 = 68 wide, 5 + 24 + 5 = 34 high
    expect(player.getLayoutBox(`${S}/n_chip`)).toEqual({ x: 0, y: 74, width: 68, height: 34 });
    expect(player.getLayoutBox(`${S}/n_chip2`)).toEqual({ x: 0, y: 118, width: 101, height: 34 });
    expect(player.getLayoutBox(`${S}/n_chip2/n_text`)).toEqual({
      x: 30,
      y: 5,
      width: 66,
      height: 24,
    });
    expect(player.getLayoutBox(`${S}/n_list`)).toEqual({ x: 0, y: 0, width: 200, height: 152 });
  });
});

describe('02.6.11 repeaters (design mode)', () => {
  const row = component(
    'cmp_row',
    node('n_root', 'group', { width: 300, height: 40 }, [
      node('n_title', 'text', { text: { $bind: 'param.title' }, fontSize: 20 }),
    ]),
    { params: { title: { type: 'string', default: 'Title' }, n: { type: 'integer', default: 0 } } },
  );
  const media = (tracks: unknown[]): Json =>
    dataDoc('ds_media', 'media', {
      tracks: { kind: 'value', type: 'list', value: tracks },
    });
  const list = (extra: Json = {}, props: Json = {}): Json =>
    node(
      'n_list',
      'repeater',
      { items: { $bind: 'data.media.tracks' }, gap: 10, ...props },
      undefined,
      {
        template: 'cmp_row',
        itemParams: { title: { $bind: 'item.title' }, n: { $bind: 'index * 10' } },
        ...extra,
      },
    );

  it('02.6.11 items from design data; itemParams with item and index; stack column default', () => {
    const tracks = [{ title: 'One' }, { title: 'Two' }];
    const { player } = loadPlayer(withScreen([list()], [row, media(tracks)]));
    expect(player.getDisplayedValue(`${S}/n_list[0]/n_title`, 'text')?.value).toBe('One');
    expect(player.getDisplayedValue(`${S}/n_list[1]/n_title`, 'text')?.value).toBe('Two');
    expect(player.getLayoutBox(`${S}/n_list[1]/n_root`)).toEqual({
      x: 0,
      y: 50,
      width: 300,
      height: 40,
    });
    expect(player.getLayoutBox(`${S}/n_list`)).toEqual({ x: 0, y: 0, width: 300, height: 90 });
  });

  it('05.17 itemKey gives the path key; identity follows the key when the list changes', () => {
    const tracks = [
      { id: 'a', title: 'One' },
      { id: 'b', title: 'Two' },
    ];
    const { player, backend } = loadPlayer(
      withScreen([list({ itemKey: 'item.id' })], [row, media(tracks)]),
    );
    player.step(16);
    expect(player.getDisplayedValue(`${S}/n_list[b]/n_title`, 'text')?.value).toBe('Two');
    const created = backend.callsOf('createNode').length;
    player.applyDocChange({
      type: 'docPatch',
      docId: 'ds_media',
      ops: [
        {
          op: 'replace',
          path: '/fields/tracks/value',
          value: [
            { id: 'b', title: 'Two!' },
            { id: 'c', title: 'Three' },
            { id: 'a', title: 'One' },
          ],
        },
      ],
    });
    player.step(16);
    // only "c" is new (root + title)
    expect(backend.callsOf('createNode').length).toBe(created + 2);
    expect(player.getDisplayedValue(`${S}/n_list[b]/n_title`, 'text')?.value).toBe('Two!');
    expect(player.getLayoutBox(`${S}/n_list[b]/n_root`)?.y).toBe(0);
    expect(player.getLayoutBox(`${S}/n_list[a]/n_root`)?.y).toBe(100);
    expect(backend.violations).toEqual([]);
  });

  it('05.14 a warning that names another key in every frame does not go on for ever', () => {
    const { player, traces } = loadPlayer(
      withScreen([list({ itemKey: 'item.id' })], [row, media([])]),
      { mode: 'play' },
    );
    for (let i = 0; i < 100; i++) {
      player.setDataOverride('data.media.tracks', [
        { id: `k${i}`, title: 'One' },
        { id: `k${i}`, title: 'Two' },
      ]);
      player.step(16);
    }
    expect(player.getDisplayedValue(`${S}/n_list[1]/n_title`, 'text')?.value).toBe('Two');
    const warnings = traces.filter((t) => t.kind === 'warning');
    expect(warnings.map((t) => (t.detail as { code: string }).code)).toEqual(
      Array.from({ length: 20 }, () => 'repeater.duplicateKey'),
    );
  });

  it('05.16 an empty list shows three ghost items with default params at reduced opacity', () => {
    const { player, backend } = loadPlayer(withScreen([list()], [row, media([])]));
    player.step(16);
    for (const i of [0, 1, 2]) {
      expect(player.getDisplayedValue(`${S}/n_list[${i}]/n_title`, 'text')?.value).toBe('Title');
    }
    expect(player.getLayoutBox(`${S}/n_list[2]/n_root`)?.y).toBe(100);
    // the displayed value is unchanged; only the render opacity marks the ghost
    expect(player.getDisplayedValue(`${S}/n_list[0]/n_root`, 'opacity')?.value).toBe(1);
    const rootIds = backend
      .callsOf('updateNode')
      .filter((c) => c.update.props?.['opacity'] === 0.5 /* GHOST_OPACITY */)
      .map((c) => c.id);
    expect(rootIds).toHaveLength(3);
    // play mode shows nothing for an empty list
    const play = loadPlayer(withScreen([list()], [row, media([])]), { mode: 'play' });
    expect(play.player.getLayoutBox(`${S}/n_list[0]/n_root`)).toBeNull();
    expect(play.player.getLayoutBox(`${S}/n_list`)).toEqual({ x: 0, y: 0, width: 0, height: 0 });
  });

  it('02.6.11 a literal list, absolute layout and a missing template', () => {
    const { player, backend } = loadPlayer(
      withScreen(
        [
          node('n_lit', 'repeater', { items: ['x', 'y'], layout: 'absolute' }, undefined, {
            template: 'cmp_row',
            itemParams: { title: { $bind: 'item' } },
          }),
          node('n_bad', 'repeater', { y: 300 }, undefined, { template: 'cmp_gone' }),
        ],
        [row],
      ),
    );
    player.step(16);
    // absolute: both item roots at the origin
    expect(player.getLayoutBox('root/scr_main@0/n_lit[1]/n_root')).toEqual({
      x: 0,
      y: 0,
      width: 300,
      height: 40,
    });
    expect(player.getDisplayedValue(`${S}/n_lit[1]/n_title`, 'text')?.value).toBe('y');
    expect(backend.getNode(backend.callsOf('createNode').at(-1)?.id ?? -1)?.label).toBe(
      'repeater: cmp_gone',
    );
  });
});

describe('02.6.12 navigator nodes (design mode)', () => {
  const inner = screen(
    'scr_inner',
    node('n_root', 'group', {}, [
      node('n_bar', 'rect', { x: 0, y: 0, width: 800, height: 50, constraintH: 'leftRight' }),
      node('n_btn', 'rect', {
        x: 700,
        y: 500,
        width: 100,
        height: 100,
        constraintH: 'right',
        constraintV: 'bottom',
      }),
    ]),
    { designSize: [800, 600] },
  );

  it('02.6.12 the initial screen takes the navigator node size; paths n_host/<screenId>@0/…', () => {
    const { player } = loadPlayer(
      withScreen(
        [
          node('n_host', 'navigator', {
            x: 100,
            y: 50,
            width: 400,
            height: 300,
            initialScreen: 'scr_inner',
          }),
        ],
        [inner],
      ),
    );
    expect(player.getLayoutBox(`${S}/n_host/scr_inner@0/n_root`)).toEqual({
      x: 0,
      y: 0,
      width: 400,
      height: 300,
    });
    // Δ = (−400, −300) against the designSize 800 × 600
    expect(player.getLayoutBox(`${S}/n_host/scr_inner@0/n_bar`)).toEqual({
      x: 0,
      y: 0,
      width: 400,
      height: 50,
    });
    expect(player.getLayoutBox(`${S}/n_host/scr_inner@0/n_btn`)).toEqual({
      x: 300,
      y: 200,
      width: 100,
      height: 100,
    });
    expect(player.getWorldBox(`${S}/n_host/scr_inner@0/n_btn`)?.[0]).toEqual([400, 250]);
    expect(player.getDisplayedValue(`${S}/n_host`, 'clip')?.value).toBe(true);
  });

  it('02.6.12 a fill navigator node fills its parent; a hug one takes the design size', () => {
    const { player } = loadPlayer(
      withScreen(
        [
          node('n_fill', 'navigator', { initialScreen: 'scr_inner' }),
          node('n_hug', 'navigator', { width: 'hug', height: 'hug', initialScreen: 'scr_inner' }),
        ],
        [inner],
      ),
    );
    expect(player.getLayoutBox(`${S}/n_fill/scr_inner@0/n_root`)).toEqual({
      x: 0,
      y: 0,
      width: 1000,
      height: 600,
    });
    expect(player.getLayoutBox(`${S}/n_hug`)).toEqual({ x: 0, y: 0, width: 800, height: 600 });
  });

  it('02.6.12 a screen showing itself is a placeholder; initialScreen changes rebuild', () => {
    const loop = screen(
      'scr_loop',
      node('n_root', 'group', {}, [node('n_host', 'navigator', { initialScreen: 'scr_loop' })]),
    );
    const { player, traces } = loadPlayer(
      withScreen([node('n_host', 'navigator', { initialScreen: 'scr_loop' })], [inner, loop]),
    );
    expect(traces.map((t) => [t.path, (t.detail as { code: string }).code])).toEqual([
      [`${S}/n_host/scr_loop@0/n_host`, 'component.recursive'],
    ]);
    player.applyDocChange({
      type: 'docPatch',
      docId: 'scr_main',
      ops: [{ op: 'replace', path: '/root/children/0/props/initialScreen', value: 'scr_inner' }],
    });
    expect(player.getLayoutBox(`${S}/n_host/scr_inner@0/n_bar`)?.width).toBe(1000);
    expect(player.getLayoutBox(`${S}/n_host/scr_loop@0/n_root`)).toBeNull();
  });
});

describe('05.14 hosts never throw', () => {
  it('05.14 malformed host fields become placeholders or empty lists, with traces', () => {
    const row = component('cmp_row', node('n_root', 'group', { width: 10, height: 10 }));
    const b = bundle([
      screen(
        'scr_main',
        node('n_root', 'group', {}, [
          node('n_i', 'instance', {}, undefined, { component: 42, params: 'nope' }),
          node('n_r', 'repeater', { items: { $bind: '1 / 0' } }, undefined, {
            template: 'cmp_row',
            itemKey: 'item.(',
          }),
          node('n_k', 'repeater', { items: [1, 2] }, undefined, {
            template: 'cmp_row',
            itemKey: 'item.(',
            itemParams: { x: { $bind: 'nope' } },
          }),
          node('n_h', 'navigator', { initialScreen: 'cmp_row' }),
        ]),
      ),
      row,
    ]);
    const { player, backend, traces } = loadPlayer(b);
    expect(() => player.step(16)).not.toThrow();
    // items in error → [] → three ghosts in design mode
    expect(player.getLayoutBox(`${S}/n_r[2]/n_root`)).toEqual({
      x: 0,
      y: 20,
      width: 10,
      height: 10,
    });
    // a bad itemKey falls back to the index
    expect(player.getLayoutBox(`${S}/n_k[1]/n_root`)).toEqual({
      x: 0,
      y: 10,
      width: 10,
      height: 10,
    });
    // a navigator node needs a screen
    expect(backend.getNode(backend.callsOf('createNode').at(-1)?.id ?? -1)?.label).toBe(
      'navigator: cmp_row',
    );
    expect(traces.map((t) => (t.detail as { code: string }).code)).toEqual([
      'expr.divideByZero',
      'expr.syntax',
    ]);
    player.dispose();
    expect(backend.violations).toEqual([]);
  });
});
