import { describe, expect, it } from 'vitest';
import { setDocField } from './commands';
import {
  addEvent,
  addParam,
  createComponentFromSelection,
  exposeAsParam,
  removeEvent,
  removeParam,
  renameParam,
  setEventArgs,
  updateParam,
} from './component-commands';
import { renameParamInExpression } from './expr-rewrite';
import { createSeededRng } from './ids';
import { loadProject, type Store } from './store';
import { applyWithUndoCheck, goldenDemoFiles } from './test-utils';
import { findNode } from './tree';
import type { JsonObject } from './types';

function golden(): Store {
  return loadProject(goldenDemoFiles()).store;
}

const data = (store: Store, id: string): JsonObject => store.getDoc(id)?.data ?? {};
const nodeOf = (store: Store, docId: string, nodeId: string): JsonObject | undefined =>
  findNode(data(store, docId), nodeId)?.node;
const errors = (store: Store): string[] =>
  store
    .validate()
    .filter((p) => p.severity === 'error')
    .map((p) => `${p.code} ${p.file ?? ''}${p.path}`);

describe('07.13 create component from selection', () => {
  it('07.13 needs measured boxes when a size is not numeric (hug text) and uses them', () => {
    const store = golden();
    expect(() =>
      store.apply(createComponentFromSelection('scr_home', ['n_gear'], { name: 'Gear' })),
    ).toThrow(/pass boxes/);
    const cmd = createComponentFromSelection('scr_home', ['n_gear', 'n_range'], {
      name: 'Trip info',
      id: 'cmp_trip',
      rng: createSeededRng(7),
      boxes: {
        n_gear: { x: 1500, y: 40, width: 300, height: 60 },
        n_range: { x: 1500, y: 120, width: 200, height: 40 },
      },
    });
    const texts = applyWithUndoCheck(store, cmd);
    expect(cmd.label).toBe('Create component Trip info');
    expect(cmd.result.componentId).toBe('cmp_trip');
    expect(store.getDoc('cmp_trip')?.path).toBe('components/trip-info.component.json');
    const comp = data(store, 'cmp_trip');
    expect(comp['root']).toEqual({
      id: 'n_root',
      type: 'group',
      name: 'root',
      props: { width: 300, height: 120 },
      children: [
        {
          id: 'n_gear',
          type: 'text',
          name: 'gear',
          props: { text: { $bind: 'data.vehicle.gear' }, fontSize: 48 },
        },
        {
          id: 'n_range',
          type: 'text',
          name: 'range',
          props: {
            y: 80,
            text: { $bind: "format('{0} km', formatNumber(data.vehicle.rangeKm))" },
            fontSize: { $token: 'text.caption' },
          },
        },
      ],
    });
    const inst = nodeOf(store, 'scr_home', cmd.result.instanceId);
    expect(inst).toEqual({
      id: cmd.result.instanceId,
      type: 'instance',
      name: 'tripInfo',
      component: 'cmp_trip',
      props: { x: 1500, y: 40 },
    });
    // At the topmost selected node's place: children were gauge, clock, gear, range, logo, btn.
    const kids = (data(store, 'scr_home')['root'] as JsonObject)['children'] as JsonObject[];
    expect(kids.map((k) => k['id'])).toEqual([
      'n_gauge',
      'n_clock',
      cmd.result.instanceId,
      'n_logo',
      'n_themeBtn',
    ]);
    expect(texts['components/trip.component.json']).toBeUndefined();
    expect(texts['components/trip-info.component.json']).toContain('"id": "cmp_trip"');
    expect(errors(store)).toEqual([]);
    expect(store.canUndo()).toBe(true);
    store.undo();
    expect(store.getDoc('cmp_trip')).toBeUndefined();
    expect(nodeOf(store, 'scr_home', 'n_gear')).toBeDefined();
  });

  it('07.13 computes the size from numbers (props.json defaults for missing sizes)', () => {
    const store = golden();
    const cmd = createComponentFromSelection('scr_home', ['n_logo', 'n_gauge'], {
      name: 'Panel',
      id: 'cmp_panel',
      rng: createSeededRng(1),
    });
    applyWithUndoCheck(store, cmd);
    const root = data(store, 'cmp_panel')['root'] as JsonObject;
    // gauge (640, 240, 400×400), logo (40, 960, 128×64) → (40, 240) 1000×784.
    expect(root['props']).toEqual({ width: 1000, height: 784 });
    const children = root['children'] as JsonObject[];
    expect(
      children.map((c) => [
        c['id'],
        (c['props'] as JsonObject)['x'],
        (c['props'] as JsonObject)['y'],
      ]),
    ).toEqual([
      ['n_gauge', 600, undefined],
      ['n_logo', undefined, 720],
    ]);
    expect(nodeOf(store, 'scr_home', cmd.result.instanceId)?.['props']).toEqual({ x: 40, y: 240 });
  });

  it('07.13 action targets elsewhere reach into the instance; overrides of moved nodes dangle', () => {
    const store = golden();
    store.apply(
      setDocField('scr_home', '/root/triggers', [
        {
          on: 'click',
          do: [{ action: 'setProperty', target: 'n_valueArc', prop: 'opacity', value: 0.5 }],
        },
      ]),
    );
    const cmd = createComponentFromSelection('scr_home', ['n_gauge'], {
      name: 'Gauge',
      id: 'cmp_gauge',
      rng: createSeededRng(3),
    });
    applyWithUndoCheck(store, cmd);
    const action = ((data(store, 'scr_home')['root'] as JsonObject)['triggers'] as JsonObject[])[0];
    expect((action?.['do'] as JsonObject[])[0]?.['target']).toBe(
      `${cmd.result.instanceId}/n_valueArc`,
    );
    expect(errors(store)).toEqual([
      'anim.unknownTarget screens/home.screen.json/animations/0/tracks/0/target',
      'ref.unknownNode screens/home.screen.json/stateGroups/0/states/1/overrides/0/target',
    ]);
  });

  it('07.13 rejects non-siblings, the root and scene documents', () => {
    const store = golden();
    expect(() =>
      store.apply(createComponentFromSelection('scr_home', ['n_track', 'n_clock'], { name: 'X' })),
    ).toThrow(/sibling/);
    expect(() =>
      store.apply(createComponentFromSelection('scr_home', ['n_root'], { name: 'X' })),
    ).toThrow(/root/);
    expect(() =>
      store.apply(createComponentFromSelection('s3d_car', ['n_car'], { name: 'X' })),
    ).toThrow(/scene3d/);
  });

  it('07.13 the same seed gives the same ids (deterministic)', () => {
    const run = (): { componentId: string; instanceId: string } => {
      const store = golden();
      const cmd = createComponentFromSelection('scr_home', ['n_logo'], {
        name: 'Logo',
        rng: createSeededRng(42),
      });
      store.apply(cmd);
      return cmd.result;
    };
    expect(run()).toEqual(run());
  });
});

describe('02.9 params', () => {
  it('02.9 addParam, updateParam and removeParam, with undo/redo', () => {
    const store = golden();
    applyWithUndoCheck(store, addParam('cmp_toast', 'icon', { type: 'assetRef', default: null }));
    expect(data(store, 'cmp_toast')['params']).toEqual({
      message: { type: 'text', default: '' },
      icon: { type: 'assetRef', default: null },
    });
    applyWithUndoCheck(
      store,
      updateParam('cmp_toast', 'icon', { default: 'ast_logo', description: 'Icon' }),
    );
    expect((data(store, 'cmp_toast')['params'] as JsonObject)['icon']).toEqual({
      type: 'assetRef',
      default: 'ast_logo',
      description: 'Icon',
    });
    applyWithUndoCheck(store, updateParam('cmp_toast', 'icon', { description: undefined }));
    applyWithUndoCheck(store, removeParam('cmp_toast', 'icon'));
    expect(Object.keys(data(store, 'cmp_toast')['params'] as JsonObject)).toEqual(['message']);
    expect(() => store.apply(addParam('cmp_toast', 'message', { type: 'text' }))).toThrow(/exists/);
    expect(() => addParam('cmp_toast', '1bad', { type: 'text' })).toThrow(/valid/);
    expect(() => addParam('cmp_toast', 'kind', { type: 'enum' })).toThrow(/values/);
    expect(() => store.apply(addParam('ds_vehicle01', 'x', { type: 'text' }))).toThrow();
    expect(() => store.apply(updateParam('cmp_toast', 'message', { type: 'bogus' }))).toThrow(
      /type/,
    );
  });

  it('02.9 renameParam rewrites param reads on the expr AST and every place that passes it', () => {
    expect(
      renameParamInExpression(
        "param.label + ' ' + param['label'] + 'param.label'",
        'label',
        'title',
      ),
    ).toBe("param.title + ' ' + param['title'] + 'param.label'");
    expect(
      renameParamInExpression('data.param.label + param.labels', 'label', 'title'),
    ).toBeUndefined();
    expect(renameParamInExpression('param.label +', 'label', 'title')).toBeUndefined();

    const store = golden();
    store.apply(
      setDocField('scr_home', '/stateGroups/0/states/0/overrides/-', {
        target: 'n_themeBtn',
        param: 'label',
        value: 'Theme',
      }),
    );
    store.apply(
      setDocField('scr_home', '/triggers/-', {
        on: 'created',
        do: [
          {
            action: 'openOverlay',
            component: 'cmp_button',
            params: { label: 'Hi', variant: 'primary' },
          },
        ],
      }),
    );
    const texts = applyWithUndoCheck(store, renameParam('cmp_button', 'label', 'text'));
    expect(Object.keys(data(store, 'cmp_button')['params'] as JsonObject)).toEqual([
      'text',
      'variant',
    ]);
    expect(texts['components/button.component.json']).toContain('"$bind": "param.text"');
    expect(nodeOf(store, 'scr_home', 'n_themeBtn')?.['params']).toEqual({
      text: { $t: 'home.toggleTheme' },
      variant: 'secondary',
    });
    expect(nodeOf(store, 'scr_settings', 'n_en')?.['params']).toEqual({ text: 'EN' });
    expect(texts['screens/home.screen.json']).toContain('"param": "text"');
    expect(texts['screens/home.screen.json']).toContain(
      '"params": { "text": "Hi", "variant": "primary" }',
    );
    expect(errors(store)).toEqual([]);
    expect(() => store.apply(renameParam('cmp_button', 'text', 'variant'))).toThrow(/exists/);
    expect(() => store.apply(renameParam('cmp_button', 'nope', 'x'))).toThrow(/No param/);
  });

  it('02.9 renameParam on a scene renames viewport3d params; on a repeater template, itemParams', () => {
    const store = golden();
    applyWithUndoCheck(store, renameParam('s3d_car', 'paint', 'bodyColor'));
    expect(nodeOf(store, 'scr_vehicle', 'n_vp')?.['params']).toEqual({ bodyColor: '#1E5BB0FF' });
    applyWithUndoCheck(store, renameParam('cmp_trackRow', 'title', 'name'));
    expect(Object.keys(nodeOf(store, 'scr_media', 'n_list')?.['itemParams'] as JsonObject)).toEqual(
      ['name', 'artist', 'selected'],
    );
    expect(errors(store)).toEqual([]);
  });

  it('07.13 exposeAsParam declares a param from the current value and binds the prop', () => {
    const store = golden();
    applyWithUndoCheck(store, exposeAsParam('cmp_toast', 'n_bg', 'fill', 'background'));
    expect((data(store, 'cmp_toast')['params'] as JsonObject)['background']).toEqual({
      type: 'paint',
      default: { $token: 'color.danger' },
    });
    expect((nodeOf(store, 'cmp_toast', 'n_text')?.['props'] as JsonObject)['text']).toEqual({
      $bind: 'param.message',
    });
    expect((nodeOf(store, 'cmp_toast', 'n_bg')?.['props'] as JsonObject)['fill']).toEqual({
      $bind: 'param.background',
    });
    // A prop at its default takes the props.json default; enums carry their values.
    applyWithUndoCheck(store, exposeAsParam('cmp_toast', 'n_text', 'alignH', 'align'));
    expect((data(store, 'cmp_toast')['params'] as JsonObject)['align']).toEqual({
      type: 'enum',
      values: ['left', 'center', 'right'],
      default: 'left',
    });
    expect(() => store.apply(exposeAsParam('cmp_toast', 'n_text', 'text', 'again'))).toThrow(
      /bound/,
    );
    expect(() => store.apply(exposeAsParam('cmp_toast', 'n_text', 'fontSize', 'message'))).toThrow(
      /exists/,
    );
    expect(errors(store)).toEqual([]);
  });

  it('07.13 exposeAsParam works for keyed props of 3D scenes', () => {
    const store = golden();
    store.apply(setDocField('s3d_car', '/root/children/0/props/material.Paint.roughness', 0.3));
    applyWithUndoCheck(
      store,
      exposeAsParam('s3d_car', 'n_car', 'material.Paint.roughness', 'roughness'),
    );
    expect((data(store, 's3d_car')['params'] as JsonObject)['roughness']).toEqual({
      type: 'number',
      default: 0.3,
    });
    expect(errors(store)).toEqual([]);
  });
});

describe('02.9 events', () => {
  it('07.13 addEvent and removeEvent', () => {
    const store = golden();
    applyWithUndoCheck(store, addEvent('cmp_toast', 'closed', { reason: { type: 'string' } }));
    expect(data(store, 'cmp_toast')['events']).toEqual([
      { name: 'closed', args: { reason: { type: 'string' } } },
    ]);
    applyWithUndoCheck(store, addEvent('cmp_toast', 'tapped'));
    expect(() => store.apply(addEvent('cmp_toast', 'tapped'))).toThrow(/exists/);
    expect(() => store.apply(addEvent('scr_home', 'x'))).toThrow(/screen/);
    applyWithUndoCheck(store, removeEvent('cmp_toast', 'closed'));
    applyWithUndoCheck(store, removeEvent('cmp_toast', 'tapped'));
    expect(data(store, 'cmp_toast')['events']).toBeUndefined();
    expect(() => store.apply(removeEvent('cmp_toast', 'tapped'))).toThrow(/No event/);
  });

  it('07.13 setEventArgs declares typed args so emit args validate', () => {
    const store = golden();
    applyWithUndoCheck(store, addEvent('cmp_toast', 'closed'));
    // An emit of an undeclared arg is ref.unknownEventArg until the arg is declared.
    const root = (data(store, 'cmp_toast')['root'] as JsonObject)['id'] as string;
    store.apply({
      label: 'emit',
      run(draft) {
        const node = findNode(draft.doc('cmp_toast')!, root)!.node;
        node['triggers'] = [
          { on: 'click', do: [{ action: 'emit', event: 'closed', args: { reason: 'tap' } }] },
        ];
      },
    });
    const unknownArg = () =>
      store.validate().filter((p) => p.code === 'ref.unknownEventArg' && p.docId === 'cmp_toast');
    expect(unknownArg()).toHaveLength(1);
    applyWithUndoCheck(
      store,
      setEventArgs('cmp_toast', 'closed', {
        reason: { type: 'enum', values: ['tap', 'timeout'] },
      }),
    );
    expect(data(store, 'cmp_toast')['events']).toEqual([
      { name: 'closed', args: { reason: { type: 'enum', values: ['tap', 'timeout'] } } },
    ]);
    expect(unknownArg()).toHaveLength(0);
    applyWithUndoCheck(store, setEventArgs('cmp_toast', 'closed', {}));
    expect(data(store, 'cmp_toast')['events']).toEqual([{ name: 'closed' }]);
    expect(() => setEventArgs('cmp_toast', 'closed', { 'bad name': { type: 'string' } })).toThrow(
      /valid arg name/,
    );
    expect(() => setEventArgs('cmp_toast', 'closed', { a: { type: 'nope' } })).toThrow(
      /Unknown arg type/,
    );
    expect(() => setEventArgs('cmp_toast', 'closed', { a: { type: 'enum', values: [] } })).toThrow(
      /distinct strings/,
    );
    expect(() => store.apply(setEventArgs('cmp_toast', 'missing', {}))).toThrow(/No event/);
    expect(() => store.apply(setEventArgs('scr_home', 'x', {}))).toThrow(/screen/);
  });
});
