import { describe, expect, it } from 'vitest';
import { setProps } from './commands';
import {
  addDataField,
  createDataSource,
  removeDataField,
  renameDataField,
  renameDataSource,
  setDataFieldKind,
  setDesignValue,
  setSignalParams,
  updateDataField,
} from './data-commands';
import { setDocField } from './commands';
import { addTrigger } from './logic-commands';
import { loadProject, type Store } from './store';
import { applyWithUndoCheck, goldenDemoFiles } from './test-utils';
import { findNode } from './tree';
import type { JsonObject, JsonValue } from './types';

function golden(): Store {
  return loadProject(goldenDemoFiles()).store;
}

const data = (store: Store, id: string): JsonObject => store.getDoc(id)?.data ?? {};
const fields = (store: Store, id = 'ds_vehicle01'): JsonObject =>
  (data(store, id)['fields'] ?? {}) as JsonObject;
const prop = (store: Store, docId: string, nodeId: string, name: string): JsonValue | undefined =>
  (findNode(data(store, docId), nodeId)?.node['props'] as JsonObject | undefined)?.[name];
const docTriggers = (store: Store, docId: string): JsonObject[] =>
  (data(store, docId)['triggers'] ?? []) as JsonObject[];
const errors = (store: Store): string[] =>
  store
    .validate()
    .filter((p) => p.severity === 'error')
    .map((p) => `${p.code} ${p.file ?? ''}${p.path}`);

/** Golden demo plus a `doors` object field and references to it. */
function withDoors(): Store {
  const store = golden();
  store.apply(
    addDataField('ds_vehicle01', 'doors', {
      kind: 'object',
      fields: { frontLeft: { kind: 'value', type: 'boolean', value: false } },
    }),
  );
  store.apply(
    setProps('scr_home', [
      { nodeId: 'n_logo', prop: 'visible', value: { $bind: 'data.vehicle.doors.frontLeft' } },
      {
        nodeId: 'n_logo',
        prop: 'opacity',
        value: { $bind: "data['vehicle'].doors['frontLeft'] ? 1 : 0.5" },
      },
    ]),
  );
  store.apply(
    addTrigger('scr_home', null, {
      on: 'dataChanged',
      path: 'data.vehicle.doors',
      do: [{ action: 'setData', path: 'data.vehicle.doors.frontLeft', op: 'toggle' }],
    }),
  );
  store.apply(addTrigger('scr_home', null, { on: 'dataChanged', path: 'data.vehicle.speed' }));
  return store;
}

describe('02.13 / 07.10 data fields', () => {
  it('07.10 adds fields at the root and inside object fields, at an index', () => {
    const store = withDoors();
    expect(errors(store)).toEqual([]);
    const cmd = addDataField(
      'ds_vehicle01',
      'odometer',
      { kind: 'value', type: 'number', value: 12000 },
      { index: 1 },
    );
    applyWithUndoCheck(store, cmd);
    expect(cmd.label).toBe('Add data field odometer');
    expect(Object.keys(fields(store))).toEqual(['speed', 'odometer', 'gear', 'rangeKm', 'doors']);
    applyWithUndoCheck(
      store,
      addDataField('ds_vehicle01', 'doors.rearLeft', {
        kind: 'value',
        type: 'boolean',
        value: true,
      }),
    );
    expect((fields(store)['doors'] as JsonObject)['fields']).toEqual({
      frontLeft: { kind: 'value', type: 'boolean', value: false },
      rearLeft: { kind: 'value', type: 'boolean', value: true },
    });
    expect(errors(store)).toEqual([]);
  });

  it('02.13 rejects bad definitions, names and places', () => {
    const store = withDoors();
    const num = { kind: 'value', type: 'number', value: 1 };
    expect(() => addDataField('ds_vehicle01', '1x', num)).toThrow(/not a valid field name/);
    expect(() => store.apply(addDataField('ds_vehicle01', 'gear', num))).toThrow(/already exists/);
    expect(() => addDataField('ds_vehicle01', 'x', { kind: 'list' })).toThrow(
      /Unknown data field kind/,
    );
    expect(() => addDataField('ds_vehicle01', 'x', { kind: 'value', type: 'number' })).toThrow(
      /needs "value"/,
    );
    expect(() => addDataField('ds_vehicle01', 'x', { ...num, min: 0 })).toThrow(/has no "min"/);
    expect(() => addDataField('ds_vehicle01', 'x', { kind: 'signal', wave: 'noise' })).toThrow(
      /Unknown wave/,
    );
    expect(() => store.apply(addDataField('ds_vehicle01', 'gear.x', num))).toThrow(
      /not an object field/,
    );
    expect(() => store.apply(addDataField('scr_home', 'x', num))).toThrow(/not a data source/);
  });

  it('02.13 renames a field and rewrites data paths project-wide', () => {
    const store = withDoors();
    const cmd = renameDataField('ds_vehicle01', 'speed', 'velocity');
    applyWithUndoCheck(store, cmd);
    expect(cmd.label).toBe('Rename data field speed to velocity');
    expect(Object.keys(fields(store))).toEqual(['velocity', 'gear', 'rangeKm', 'doors']);
    expect(prop(store, 'scr_home', 'n_valueArc', 'endAngle')).toEqual({
      $bind: 'mapRange(data.vehicle.velocity, 0, 240, -135, 135, true)',
      fallback: -135,
    });
    expect(prop(store, 'scr_home', 'n_speedText', 'text')).toEqual({
      $bind:
        "fixed(data.settings.units == 'mph' ? data.vehicle.velocity * 0.621371 : data.vehicle.velocity, 0)",
    });
    const auto = (data(store, 'scr_home')['stateGroups'] as JsonObject[])[0]?.['auto'];
    expect(auto).toEqual([{ when: 'data.vehicle.velocity > 120', state: 'warning' }]);
    expect(docTriggers(store, 'scr_home')[2]?.['path']).toBe('data.vehicle.velocity');
    expect(errors(store)).toEqual([]);
    expect(() => store.apply(renameDataField('ds_vehicle01', 'velocity', 'gear'))).toThrow(
      /already exists/,
    );
    expect(() => store.apply(renameDataField('ds_vehicle01', 'nope', 'x'))).toThrow(
      /No data field/,
    );
    expect(store.apply(renameDataField('ds_vehicle01', 'gear', 'gear'))).toBeNull();
  });

  it('07.25 renames the field in the buttons of the client demo', () => {
    const store = golden();
    const id = store.listDocs('project')[0]!.id;
    const button = { kind: 'number', name: 'Speed', path: 'data.vehicle.speed', min: 0, max: 200 };
    const demo = { groups: [{ name: 'Car', controls: [button] }] };
    store.apply(setDocField(id, '/settings/clientDemo', demo, {}));
    applyWithUndoCheck(store, renameDataField('ds_vehicle01', 'speed', 'velocity'));
    expect(data(store, id)['settings']).toMatchObject({
      clientDemo: { groups: [{ controls: [{ path: 'data.vehicle.velocity' }] }] },
    });
  });

  it('02.13 renames nested fields: member and index steps, setData paths and filters', () => {
    const store = withDoors();
    applyWithUndoCheck(store, renameDataField('ds_vehicle01', 'doors.frontLeft', 'fl'));
    expect(prop(store, 'scr_home', 'n_logo', 'visible')).toEqual({
      $bind: 'data.vehicle.doors.fl',
    });
    expect(prop(store, 'scr_home', 'n_logo', 'opacity')).toEqual({
      $bind: "data['vehicle'].doors['fl'] ? 1 : 0.5",
    });
    const changed = docTriggers(store, 'scr_home')[1];
    expect(changed?.['path']).toBe('data.vehicle.doors');
    expect(changed?.['do']).toEqual([
      { action: 'setData', path: 'data.vehicle.doors.fl', op: 'toggle' },
    ]);
    applyWithUndoCheck(store, renameDataField('ds_vehicle01', 'doors', 'cabin'));
    expect(prop(store, 'scr_home', 'n_logo', 'opacity')).toEqual({
      $bind: "data['vehicle'].cabin['fl'] ? 1 : 0.5",
    });
    expect(docTriggers(store, 'scr_home')[1]).toEqual({
      on: 'dataChanged',
      path: 'data.vehicle.cabin',
      do: [{ action: 'setData', path: 'data.vehicle.cabin.fl', op: 'toggle' }],
    });
    expect(errors(store)).toEqual([]);
  });

  it('02.13 renames a data source (and moves its file) with its references', () => {
    const store = golden();
    const cmd = renameDataSource('ds_media01', 'music', { path: 'data/music.data.json' });
    const texts = applyWithUndoCheck(store, cmd);
    expect(cmd.label).toBe('Rename data source media to music');
    expect(store.getDoc('ds_media01')?.path).toBe('data/music.data.json');
    expect(texts['data/music.data.json']).toContain('"name": "music"');
    const list = findNode(data(store, 'scr_media'), 'n_list')?.node ?? {};
    expect((list['props'] as JsonObject)['items']).toEqual({ $bind: 'data.music.tracks' });
    expect((list['itemParams'] as JsonObject)['selected']).toEqual({
      $bind: 'index == data.music.currentIndex',
    });
    expect((list['triggers'] as JsonObject[])[0]?.['do']).toEqual([
      { action: 'setData', path: 'data.music.currentIndex', value: { $bind: 'event.index' } },
    ]);
    expect(prop(store, 'scr_media', 'n_count', 'text')).toEqual({
      $t: 'media.trackCount',
      args: { n: { $bind: 'count(data.music.tracks)' } },
    });
    expect(errors(store)).toEqual([]);
    expect(() => store.apply(renameDataSource('ds_media01', 'vehicle'))).toThrow(/already exists/);
    expect(() => renameDataSource('ds_media01', 'a.b')).toThrow(/not a valid/);
  });

  it('removes a field; references are left for validation', () => {
    const store = withDoors();
    const cmd = removeDataField('ds_vehicle01', 'doors.frontLeft');
    applyWithUndoCheck(store, cmd);
    expect(cmd.label).toBe('Delete data field frontLeft');
    expect((fields(store)['doors'] as JsonObject)['fields']).toEqual({});
    expect(errors(store)).toContain(
      'ref.unknownDataPath screens/home.screen.json/triggers/1/do/0/path',
    );
    expect(() => store.apply(removeDataField('ds_vehicle01', 'nope'))).toThrow(/No data field/);
  });

  it('07.10 updates a field definition; writable true is the default', () => {
    const store = golden();
    const cmd = updateDataField('ds_vehicle01', 'rangeKm', { value: 500, writable: false });
    applyWithUndoCheck(store, cmd);
    expect(cmd.label).toBe('Change data field rangeKm');
    expect(fields(store)['rangeKm']).toEqual({
      kind: 'value',
      type: 'number',
      value: 500,
      writable: false,
    });
    applyWithUndoCheck(store, updateDataField('ds_vehicle01', 'rangeKm', { writable: true }));
    expect(fields(store)['rangeKm']).toEqual({ kind: 'value', type: 'number', value: 500 });
    expect(() => updateDataField('ds_vehicle01', 'rangeKm', { kind: 'signal' })).toThrow(
      /setDataFieldKind/,
    );
    expect(() => updateDataField('ds_vehicle01', 'rangeKm', { fields: {} })).toThrow(
      /field commands/,
    );
    expect(() => store.apply(updateDataField('ds_vehicle01', 'rangeKm', { min: 1 }))).toThrow(
      /has no "min"/,
    );
    expect(() =>
      store.apply(updateDataField('ds_vehicle01', 'rangeKm', { value: undefined })),
    ).toThrow(/needs "value"/);
  });

  it('05.9 changes signal parameters and design values', () => {
    const store = golden();
    const cmd = setSignalParams('ds_vehicle01', 'speed', {
      wave: 'triangle',
      max: 200,
      phase: 0.25,
      periodMs: undefined,
    });
    applyWithUndoCheck(store, cmd);
    expect(cmd.label).toBe('Change signal speed');
    expect(fields(store)['speed']).toEqual({
      kind: 'signal',
      type: 'number',
      wave: 'triangle',
      min: 0,
      max: 200,
      phase: 0.25,
    });
    expect(() => store.apply(setSignalParams('ds_vehicle01', 'gear', { min: 1 }))).toThrow(
      /not a signal/,
    );
    const dv = setDesignValue('ds_vehicle01', 'speed', 60);
    applyWithUndoCheck(store, dv);
    expect(dv.label).toBe('Change design value of speed');
    expect((fields(store)['speed'] as JsonObject)['designValue']).toBe(60);
    applyWithUndoCheck(store, setDesignValue('ds_vehicle01', 'speed', undefined));
    expect((fields(store)['speed'] as JsonObject)['designValue']).toBeUndefined();
    expect(errors(store)).toEqual([]);
  });

  it('02.13 changes kinds between value, signal and sequence, keeping the design value', () => {
    const store = golden();
    const toSignal = setDataFieldKind('ds_vehicle01', 'rangeKm', 'signal');
    applyWithUndoCheck(store, toSignal);
    expect(toSignal.label).toBe('Make rangeKm a signal');
    expect(fields(store)['rangeKm']).toEqual({ kind: 'signal', wave: 'sine', min: 0, max: 840 });
    applyWithUndoCheck(store, setDataFieldKind('ds_vehicle01', 'rangeKm', 'value'));
    expect(fields(store)['rangeKm']).toEqual({ kind: 'value', type: 'number', value: 420 });
    applyWithUndoCheck(store, setDataFieldKind('ds_vehicle01', 'speed', 'value'));
    expect(fields(store)['speed']).toEqual({ kind: 'value', type: 'number', value: 90 });
    applyWithUndoCheck(store, setDataFieldKind('ds_media01', 'currentIndex', 'signal'));
    expect(fields(store, 'ds_media01')['currentIndex']).toEqual({
      kind: 'signal',
      wave: 'sine',
      min: -1,
      max: 1,
      integer: true,
    });
    expect(() => store.apply(setDataFieldKind('ds_vehicle01', 'gear', 'signal'))).toThrow(
      /string value cannot/,
    );
    expect(() => store.apply(setDataFieldKind('ds_vehicle01', 'rangeKm', 'sequence'))).toThrow(
      /needs "source"/,
    );
    applyWithUndoCheck(
      store,
      setDataFieldKind('ds_vehicle01', 'rangeKm', 'sequence', {
        defaults: { source: 'ast_trip', column: 'km', loop: true },
      }),
    );
    expect(fields(store)['rangeKm']).toEqual({
      kind: 'sequence',
      source: 'ast_trip',
      column: 'km',
      loop: true,
    });
    expect(store.apply(setDataFieldKind('ds_vehicle01', 'rangeKm', 'sequence'))).toBeNull();
    store.apply(addDataField('ds_vehicle01', 'doors', { kind: 'object', fields: {} }));
    expect(() => store.apply(setDataFieldKind('ds_vehicle01', 'doors', 'value'))).toThrow(
      /object field/,
    );
  });
});

describe('02.13 / 07.12 data sources', () => {
  it('07.12 creates a data source with a free file path and fields, in one undo entry', () => {
    const store = golden();
    const cmd = createDataSource({
      name: 'climate',
      fields: {
        cabinC: { kind: 'value', type: 'number', value: 21 },
        fan: {
          kind: 'object',
          fields: { on: { kind: 'value', type: 'boolean', value: false } },
        },
      },
    });
    const texts = applyWithUndoCheck(store, cmd);
    expect(cmd.label).toBe('New data source climate');
    expect(cmd.result.docId).toMatch(/^ds_/);
    expect(cmd.result.path).toBe('data/climate.data.json');
    expect(JSON.parse(texts['data/climate.data.json'] ?? '{}')).toEqual({
      format: 'hmicraft.data',
      formatVersion: 1,
      id: cmd.result.docId,
      name: 'climate',
      fields: {
        cabinC: { kind: 'value', type: 'number', value: 21 },
        fan: { kind: 'object', fields: { on: { kind: 'value', type: 'boolean', value: false } } },
      },
    });
    expect(store.getDoc(cmd.result.docId)?.kind).toBe('data');
    expect(errors(store)).toEqual([]);
  });

  it('02.13 a new source is empty by default; the file name avoids taken paths', () => {
    const store = golden();
    const first = createDataSource({ name: 'tripData', id: 'ds_trip0001' });
    store.apply(first);
    expect(first.result).toEqual({ docId: 'ds_trip0001', path: 'data/trip-data.data.json' });
    expect(data(store, 'ds_trip0001')['fields']).toEqual({});
    // A second source whose name maps to the same file name gets a suffix.
    const second = createDataSource({ name: 'trip_data' });
    store.apply(second);
    expect(second.result.path).toBe('data/trip-data-2.data.json');
    expect(errors(store)).toEqual([]);
  });

  it('02.13 refuses bad names, taken names and ids, bad fields and paths', () => {
    const store = golden();
    expect(() => createDataSource({ name: 'my data' })).toThrow(/not a valid data source name/);
    expect(() => store.apply(createDataSource({ name: 'vehicle' }))).toThrow(/already exists/);
    expect(() => createDataSource({ name: 'x', id: 'scr_abc12345' })).toThrow(/not a data/);
    expect(() => store.apply(createDataSource({ name: 'x', id: 'ds_vehicle01' }))).toThrow(
      /already used/,
    );
    expect(() =>
      createDataSource({ name: 'x', fields: { a: { kind: 'value', type: 'enum', value: 'a' } } }),
    ).toThrow(/Unknown value type/);
    expect(() =>
      createDataSource({
        name: 'x',
        fields: { 'a-b': { kind: 'value', type: 'number', value: 1 } },
      }),
    ).toThrow(/not a valid field name/);
    expect(() => createDataSource({ name: 'x', path: 'screens/x.data.json' })).toThrow(
      /not a data source path/,
    );
    const nested = createDataSource({ name: 'x', path: 'data/sub/x.data.json' });
    store.apply(nested);
    expect(nested.result.path).toBe('data/sub/x.data.json');
  });
});
