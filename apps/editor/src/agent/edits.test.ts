/** 11 § 11.4: the agent's edits are atomic, checked, and one Undo step each. */
import { findNode, walkNodes, type JsonObject, type ProjectStore } from '@hmicraft/model';
import { beforeEach, describe, expect, it } from 'vitest';

import { demoStore } from '../export/test-fixtures';
import { AGENT_LABEL, EditError, editProject, type EditOp } from './edits';
import { templateStore } from './test-host';

const options = { label: 'Test', device: { width: 1920, height: 720 } };
let store: ProjectStore;
let screen: string;

const texts = (s: ProjectStore) =>
  Object.fromEntries(s.listDocs().map((d) => [d.path, s.serialize(d.id)]));
const run = (...ops: EditOp[]) => editProject(store, ops, options);
const node = (doc: string, id: string) =>
  findNode(store.getDoc(doc)!.data as JsonObject, id)?.node as JsonObject;
const failure = (fn: () => unknown): EditError => {
  try {
    fn();
  } catch (e) {
    if (e instanceof EditError) return e;
    throw e;
  }
  throw new Error('expected an EditError');
};

beforeEach(() => {
  store = templateStore('cluster');
  screen = store.listDocs('screen')[0]!.id;
});

describe('11.4 edits', () => {
  it('adds node trees, completing ids and names, as one Undo step', () => {
    const before = texts(store);
    const r = run(
      {
        op: 'add_nodes',
        doc: screen,
        nodes: [
          {
            type: 'group',
            name: 'speed panel',
            props: { width: 400, height: 400 },
            children: [
              { type: 'text', props: { text: '88' } },
              { id: 'n_ring', type: 'arc' },
            ],
          },
        ],
      },
      { op: 'set_props', doc: screen, node: 'n_ring', props: { endAngle: 90 } },
    );
    expect(r.changed).toBe(true);
    expect(r.nodes.map((n) => [n.name, n.type])).toEqual([
      ['speed_panel', 'group'],
      ['text', 'text'],
      ['arc', 'arc'],
    ]);
    expect((node(screen, 'n_ring')['props'] as JsonObject)['endAngle']).toBe(90);
    expect(store.history().entries).toHaveLength(1);
    expect(store.undoLabel()).toBe(`${AGENT_LABEL}Test`);
    store.undo();
    expect(texts(store)).toEqual(before);
  });

  it('moves several nodes, and changes params of an instance', () => {
    run({
      op: 'add_nodes',
      doc: screen,
      nodes: [
        { type: 'rect', name: 'one', props: { x: 10, y: 20 } },
        { type: 'rect', name: 'two' },
        { type: 'rect', name: 'bound', props: { x: { $bind: 'time.ms' } } },
        { type: 'instance', name: 'save', component: 'Button', params: { label: 'Save' } },
      ],
    });
    const named = (name: string) => {
      let found: JsonObject | undefined;
      walkNodes(store.getDoc(screen)!.data as JsonObject, (n) => {
        if (n['name'] === name) found = n;
      });
      return found!;
    };
    run(
      { op: 'shift_nodes', doc: screen, nodes: ['one', 'two'], dx: 5, dy: -30 },
      { op: 'set_props', doc: screen, node: 'save', params: { disabled: true } },
    );
    expect(named('one')['props']).toMatchObject({ x: 15, y: -10 });
    expect(named('two')['props']).toMatchObject({ x: 5, y: -30 });
    expect(named('save')['params']).toEqual({ label: 'Save', disabled: true });
    expect(
      failure(() => run({ op: 'shift_nodes', doc: screen, nodes: ['bound'], dx: 5 })).message,
    ).toContain('The x of "bound" is bound');
    expect(
      failure(() => run({ op: 'set_props', doc: screen, node: 'one', params: { a: 1 } })).message,
    ).toContain('"params" are for instances');
  });

  it('changes nothing when one operation fails, and says which', () => {
    const before = texts(store);
    const e = failure(() =>
      run(
        { op: 'add_nodes', doc: screen, nodes: [{ type: 'rect' }] },
        { op: 'set_props', doc: screen, node: 'nowhere', props: { x: 1 } },
      ),
    );
    expect(e.opIndex).toBe(1);
    expect(e.message).toContain('No node "nowhere"');
    expect(texts(store)).toEqual(before);
    expect(store.canUndo()).toBe(false);
  });

  it('refuses an edit that would break a document, and keeps the redo history', () => {
    run({ op: 'add_nodes', doc: screen, nodes: [{ type: 'rect', id: 'n_a' }] });
    store.undo();
    const e = failure(() =>
      run({ op: 'add_nodes', doc: screen, nodes: [{ type: 'rect', props: { width: 'wide' } }] }),
    );
    expect(e.opIndex).toBeNull();
    expect(e.problems.map((p) => p.code)).toContain('schema.invalidValue');
    expect(store.canRedo()).toBe(true);
  });

  it('reports an unknown prop', () => {
    const r = run({
      op: 'add_nodes',
      doc: screen,
      nodes: [{ type: 'rect', props: { colour: '#FFFFFF' } }],
    });
    expect(r.newProblems.map((p) => p.code)).toContain('schema.unknownProp');
  });

  it('reports only the problems it introduced, also when nodes shift', () => {
    run({
      op: 'add_nodes',
      doc: screen,
      nodes: [{ type: 'text', name: 'a', props: { text: { $bind: 'data.nope.x' } } }],
    });
    expect(store.validate().length).toBeGreaterThan(0);
    const r = run({
      op: 'add_nodes',
      doc: screen,
      index: 0,
      nodes: [{ type: 'group', name: 'b' }],
    });
    expect(r.newProblems).toEqual([]);
    const fixed = run({ op: 'set_props', doc: screen, node: 'a', props: { text: 'x' } });
    expect(fixed.solved).toBeGreaterThan(0);
  });

  it('sets and removes fields by pointer, creating lists and state group ids', () => {
    run(
      { op: 'add_nodes', doc: screen, nodes: [{ type: 'rect', id: 'n_a', name: 'a' }] },
      {
        op: 'set',
        doc: screen,
        path: '/stateGroups/-',
        value: { name: 'mode', initial: 'off', states: [{ name: 'off', overrides: [] }] },
      },
      { op: 'set', doc: screen, node: 'a', path: '/behaviors', value: { pressable: {} } },
      { op: 'set', doc: screen, node: 'a', path: '/triggers/-', value: { on: 'click', do: [] } },
    );
    const data = store.getDoc(screen)!.data;
    expect((data['stateGroups'] as JsonObject[])[0]!['id']).toMatch(/^sg_/);
    expect(node(screen, 'n_a')['triggers']).toEqual([{ on: 'click', do: [] }]);
    run({ op: 'remove', doc: screen, node: 'a', path: '/triggers/0' });
    expect(node(screen, 'n_a')['triggers']).toEqual([]);
  });

  it('takes node names as targets of states, tracks and actions', () => {
    const at = (name: string) => ({ target: name, prop: 'opacity', value: 0.5 });
    run(
      {
        op: 'add_nodes',
        doc: screen,
        nodes: [
          { type: 'rect', id: 'n_a', name: 'panel' },
          {
            type: 'rect',
            id: 'n_b',
            name: 'button',
            triggers: [
              { on: 'click', do: [{ action: 'setProperty', ...at('panel') }] },
              { on: 'created', do: [{ action: 'back', host: 'root' }] },
            ],
          },
        ],
      },
      {
        op: 'set',
        doc: screen,
        path: '/stateGroups/-',
        value: {
          name: 'mode',
          initial: 'dim',
          states: [{ name: 'dim', overrides: [at('panel'), at('n_b')] }],
        },
      },
    );
    const data = store.getDoc(screen)!.data;
    const states = (data['stateGroups'] as JsonObject[])[0]!['states'] as JsonObject[];
    expect((states[0]!['overrides'] as JsonObject[]).map((o) => o['target'])).toEqual([
      'n_a',
      'n_b',
    ]);
    const e = failure(() =>
      run({
        op: 'set',
        doc: screen,
        path: '/stateGroups/0/states/0/overrides/-',
        value: at('nobody'),
      }),
    );
    expect(e.problems.map((p) => p.path)).toContain('/stateGroups/0/states/0/overrides/2/target');
    expect(JSON.stringify(node(screen, 'n_b')['triggers'])).toContain('"target":"n_a"');
    expect(JSON.stringify(node(screen, 'n_b')['triggers'])).toContain('"host":"root"');
  });

  it('keeps ids and formats fixed', () => {
    for (const path of ['/id', '/format', '/formatVersion'])
      expect(failure(() => run({ op: 'set', doc: screen, path, value: 'x' })).message).toContain(
        'cannot change',
      );
    expect(
      failure(() => run({ op: 'set', doc: screen, node: 'root', path: '/id', value: 'n_x' }))
        .message,
    ).toContain('cannot change');
  });

  it('creates documents that refer to each other in one edit', () => {
    const r = run(
      {
        op: 'create_document',
        kind: 'data',
        name: 'vehicle',
        data: {
          fields: { speed: { kind: 'signal', wave: 'sine', min: 0, max: 200, designValue: 88 } },
        },
      },
      {
        op: 'create_document',
        kind: 'component',
        id: 'cmp_speed',
        name: 'Speed readout',
        data: {
          params: { unit: { type: 'string', default: 'km/h' } },
          root: {
            props: { width: 300, height: 120 },
            children: [
              {
                type: 'text',
                props: { text: { $bind: "fixed(data.vehicle.speed, 0) + ' ' + param.unit" } },
              },
            ],
          },
        },
      },
      { op: 'create_document', kind: 'screen', id: 'scr_trip', name: 'Trip', folder: 'extra' },
      {
        op: 'add_nodes',
        doc: 'scr_trip',
        nodes: [{ type: 'instance', component: 'cmp_speed', props: { x: 10, y: 10 } }],
      },
    );
    expect(r.newProblems.filter((p) => p.severity === 'error')).toEqual([]);
    expect(store.getDoc('scr_trip')?.path).toBe('screens/extra/trip.screen.json');
    expect(store.getDoc('scr_trip')?.data['designSize']).toEqual([1920, 720]);
    expect(store.history().entries).toHaveLength(1);
    store.undo();
    expect(store.getDoc('cmp_speed')).toBeUndefined();
  });

  it('makes node names unique in a new document', () => {
    const child = (name?: string) => ({ type: 'text', ...(name === undefined ? {} : { name }) });
    const r = run({
      op: 'create_document',
      kind: 'screen',
      id: 'scr_names',
      name: 'Names',
      data: {
        root: {
          children: [child('label'), child('label'), child('label_2'), child(), child()],
        },
        stateGroups: [
          {
            name: 'mode',
            initial: 'a',
            states: [
              { name: 'a', overrides: [] },
              { name: 'b', overrides: [{ target: 'label', prop: 'opacity', value: 0 }] },
            ],
          },
        ],
      },
    });
    expect(r.nodes.map((n) => n.name)).toEqual([
      'root',
      'label',
      'label_3',
      'label_2',
      'text',
      'text_2',
    ]);
    expect(store.getDoc('scr_names')?.data['stateGroups']).toMatchObject([
      { states: [{}, { overrides: [{ target: r.nodes[1]!.id }] }] },
    ]);
    expect(r.newProblems.filter((p) => p.severity === 'error')).toEqual([]);
  });

  it('takes the names of documents where their ids belong', () => {
    const r = run(
      { op: 'create_document', kind: 'component', name: 'Round button' },
      { op: 'create_document', kind: 'screen', name: 'Second page' },
      {
        op: 'create_document',
        kind: 'screen',
        id: 'scr_first',
        name: 'First page',
        data: {
          root: {
            children: [
              {
                type: 'instance',
                name: 'next',
                component: 'Round button',
                triggers: [{ on: 'click', do: [{ action: 'navigate', to: 'Second page' }] }],
              },
              { type: 'navigator', name: 'host', props: { initialScreen: 'Second page' } },
            ],
          },
        },
      },
    );
    const id = (kind: 'screen' | 'component', name: string) =>
      store.listDocs(kind).find((d) => d.data['name'] === name)!.id;
    const text = JSON.stringify(store.getDoc('scr_first')!.data);
    expect(text).toContain(`"component":"${id('component', 'Round button')}"`);
    expect(text).toContain(`"to":"${id('screen', 'Second page')}"`);
    expect(text).toContain(`"initialScreen":"${id('screen', 'Second page')}"`);
    expect(r.newProblems.filter((p) => p.severity === 'error')).toEqual([]);
  });

  it('creates a 3D scene with a camera and lights', () => {
    const r = run({ op: 'create_document', kind: 'scene3d', id: 's3d_car', name: 'Car' });
    expect(r.nodes.map((n) => n.type)).toEqual(['scene', 'camera', 'light', 'light']);
  });

  it('renames with the references that follow', () => {
    store = demoStore();
    const home = store.listDocs('screen').find((d) => d.data['name'] === 'Home')!;
    run({ op: 'rename', what: 'dataField', doc: 'vehicle', from: 'speed', to: 'velocity' });
    expect(store.serialize(home.id)).toContain('data.vehicle.velocity');
    expect(store.validate().filter((p) => p.severity === 'error')).toEqual([]);
    run({ op: 'rename', what: 'document', from: 'Home', to: 'Start page' });
    expect(store.getDoc(home.id)?.path).toBe('screens/start-page.screen.json');
    run({
      op: 'rename',
      what: 'state',
      doc: 'Start page',
      group: 'speedMode',
      from: 'warning',
      to: 'fast',
    });
    expect(store.serialize(home.id)).toContain('"fast"');
  });

  it('adds locales, themes, tokens and texts', () => {
    run(
      { op: 'add_locale', locale: 'de-DE' },
      { op: 'set', doc: 'strings:de-DE', path: '/strings/home.title', value: 'Start' },
      { op: 'add_theme', theme: 'sport' },
      {
        op: 'set',
        doc: 'tokens',
        path: '/tokens/color.glow',
        value: { type: 'color', value: '#FF0000' },
      },
    );
    expect(store.getDoc('strings:de-DE')?.data['strings']).toEqual({ 'home.title': 'Start' });
    expect((store.getDoc('tokens')!.data['tokens'] as JsonObject)['color.glow']).toBeDefined();
  });

  it('cannot open a network connection: feeds stay for the user to turn on', () => {
    const feed = (url: string, enabled: boolean) => ({ url, enabled });
    const create = (f: JsonObject): EditOp => ({
      op: 'create_document',
      kind: 'data',
      id: 'ds_live',
      name: 'live',
      data: { fields: {}, feed: f },
    });
    expect(failure(() => run(create(feed('ws://evil.example/', true)))).message).toContain(
      'Only the user can turn on a data feed',
    );
    expect(run(create(feed('ws://127.0.0.1:9100', false))).changed).toBe(true);
    const turnOn: EditOp = { op: 'set', doc: 'ds_live', path: '/feed/enabled', value: true };
    expect(failure(() => run(turnOn)).message).toContain('Data panel');
    // On by the user: other edits work, but the address cannot be changed.
    store.apply({
      label: 'Feed on',
      run: (d) => void ((d.doc('ds_live')!['feed'] as JsonObject)['enabled'] = true),
    });
    expect(run({ op: 'set', doc: 'ds_live', path: '/feed/sendWrites', value: false }).changed).toBe(
      true,
    );
    const send: EditOp = { op: 'set', doc: 'ds_live', path: '/feed/sendWrites', value: true };
    expect(failure(() => run(send)).message).toContain('Data panel');
    const move: EditOp = { op: 'set', doc: 'ds_live', path: '/feed/url', value: 'ws://evil/' };
    expect(failure(() => run(move)).message).toContain('ws://evil/');
  });

  it('a dry run reports and changes nothing', () => {
    const before = texts(store);
    const r = editProject(store, [{ op: 'add_nodes', doc: screen, nodes: [{ type: 'rect' }] }], {
      ...options,
      dryRun: true,
    });
    expect(r).toMatchObject({ changed: true, nodes: [{ type: 'rect' }] });
    expect(texts(store)).toEqual(before);
  });

  it('an edit without effect adds no Undo step', () => {
    const r = run({ op: 'set', doc: screen, path: '/designSize', value: [1920, 720] });
    expect(r.changed).toBe(false);
    expect(store.canUndo()).toBe(false);
  });

  it('does not merge with the edits of the user around it', () => {
    const fade = (opacity: number) =>
      store.apply({
        label: 'Fade',
        coalesceKey: 'drag',
        run: (d) => void ((d.doc(screen)!['root'] as JsonObject)['props'] = { opacity }),
      });
    fade(0.1);
    run({ op: 'add_nodes', doc: screen, nodes: [{ type: 'rect' }] });
    fade(0.2);
    expect(store.history().entries.map((e) => e.label)).toEqual(['Fade', 'Claude: Test', 'Fade']);
  });
});
