import { describe, expect, it } from 'vitest';
import { canSignalBytes, checkCan } from './can-checks';
import {
  canBytes,
  canDecode,
  canEncode,
  canExtract,
  canHex,
  canInsert,
  canValueText,
} from './can-codec';
import { parseCanLog } from './can-logs';
import {
  canLinksOf,
  fieldForSignal,
  importCanCatalog,
  importCanCatalogNew,
  removeCanCatalog,
  setDataFieldCan,
} from './can-commands';
import { setDataFieldKind } from './data-commands';
import { fieldNameOf, parseDbc, type CanMessageDef } from './dbc';
import { loadProject, type Store } from './store';
import { applyWithUndoCheck, goldenDemoFiles } from './test-utils';
import type { JsonObject } from './types';

/** A small catalog written for these tests, using the parts of the format we read. */
const DBC = `VERSION ""

NS_ :
\tCM_
\tBA_DEF_
\tVAL_

BS_:

BU_: Body Cluster

BO_ 291 VehicleStatus: 8 Body
 SG_ VehSpd_Kph : 0|16@1+ (0.01,0) [0|655.35] "km/h" Cluster
 SG_ Gear : 16|3@1+ (1,0) [0|7] "" Cluster
 SG_ OutsideTemp : 24|8@1- (0.5,-10) [-74|53.5] "degC" Cluster
 SG_ ABS_Active : 32|1@1+ (1,0) [0|1] "" Cluster

BO_ 2566913790 BatteryInfo: 8 Body
 SG_ Voltage : 7|16@0+ (0.001,0) [0|65.535] "V" Cluster
 SG_ Current : 39|32@1- (1,0) [0|0] "A" Cluster

BO_ 512 Diag: 4 Body
 SG_ Page M : 0|8@1+ (1,0) [0|255] "" Cluster
 SG_ Odometer m1 : 8|24@1+ (1,0) [0|16777215] "km" Cluster
 SG_ TripA m2 : 8|16@1+ (0.1,0) [0|6553.5] "km" Cluster

BO_ 1024 Wide: 32 Body
 SG_ Big : 0|8@1+ (1,0) [0|0] "" Cluster

BO_ 3221225472 VECTOR__INDEPENDENT_SIG_MSG: 0 Vector__XXX
 SG_ Lost : 0|8@1+ (1,0) [0|0] "" Vector__XXX

CM_ BO_ 291 "Vehicle state, sent by the body computer";
CM_ SG_ 291 VehSpd_Kph "Speed shown to the driver.
Two lines.";
BA_DEF_ BO_ "GenMsgCycleTime" INT 0 10000;
BA_DEF_ BO_  "VFrameFormat" ENUM  "StandardCAN","ExtendedCAN","reserved","J1939PG","reserved","reserved","reserved","reserved","reserved","reserved","reserved","reserved","reserved","reserved","StandardCAN_FD","ExtendedCAN_FD";
BA_ "GenMsgCycleTime" BO_ 291 100;
BA_ "GenMsgCycleTime" BO_ 2566913790 1000;
BA_ "VFrameFormat" BO_ 1024 14;
VAL_ 291 Gear 0 "P" 1 "R" 2 "N" 3 "D" ;
SIG_VALTYPE_ 2566913790 Current : 1;
`;

function golden(): Store {
  return loadProject(goldenDemoFiles()).store;
}

const dataOf = (store: Store, id = 'ds_vehicle01'): JsonObject => store.getDoc(id)?.data ?? {};
const codes = (store: Store): string[] =>
  store
    .validate()
    .filter((p) => p.code.startsWith('semantic.can'))
    .map((p) => `${p.severity} ${p.code} ${p.path}`);

describe('parseDbc', () => {
  const { messages, warnings } = parseDbc(DBC);

  it('reads messages with ids, lengths, cycle times and comments', () => {
    expect(warnings).toEqual([]);
    expect(messages.map((m) => [m.name, m.id, m.extended ?? false, m.length, m.cycleMs])).toEqual([
      ['VehicleStatus', 291, false, 8, 100],
      ['BatteryInfo', 0x18fffefe, true, 8, 1000],
      ['Diag', 512, false, 4, undefined],
      ['Wide', 1024, false, 32, undefined],
    ]);
    expect(messages[0]!.comment).toBe('Vehicle state, sent by the body computer');
    expect(messages[3]!.fd).toBe(true);
  });

  it('reads signals: bits, order, sign, scaling, range, unit, values, comments', () => {
    const [speed, gear, temp, abs] = parseDbc(DBC).messages[0]!.signals;
    expect(speed).toEqual({
      name: 'VehSpd_Kph',
      start: 0,
      length: 16,
      factor: 0.01,
      min: 0,
      max: 655.35,
      unit: 'km/h',
      comment: 'Speed shown to the driver.\nTwo lines.',
    });
    expect(gear).toEqual({
      name: 'Gear',
      start: 16,
      length: 3,
      min: 0,
      max: 7,
      values: { '0': 'P', '1': 'R', '2': 'N', '3': 'D' },
    });
    expect(temp).toMatchObject({ signed: true, factor: 0.5, offset: -10, unit: 'degC' });
    expect(abs).toEqual({ name: 'ABS_Active', start: 32, length: 1, min: 0, max: 1 });
  });

  it('reads big-endian, float and multiplexed signals, and skips signals of no message', () => {
    const battery = messages[1]!;
    expect(battery.signals[0]).toMatchObject({ name: 'Voltage', start: 7, byteOrder: 'big' });
    expect(battery.signals[1]).toMatchObject({
      name: 'Current',
      valueType: 'float32',
      signed: true,
    });
    expect(battery.signals[1]!.min).toBeUndefined();
    const diag = messages[2]!;
    expect(diag.signals.map((s) => [s.name, s.multiplexer ?? false, s.multiplexValue])).toEqual([
      ['Page', true, undefined],
      ['Odometer', false, 1],
      ['TripA', false, 2],
    ]);
    expect(messages.some((m) => m.signals.some((s) => s.name === 'Lost'))).toBe(false);
  });

  it('reports lines it cannot read', () => {
    const r = parseDbc('BO_ 1 A: 8 X\n SG_ Broken : nonsense\n');
    expect(r.messages[0]!.signals).toEqual([]);
    expect(r.warnings).toEqual(['line 2: a signal could not be read; skipped']);
  });

  it('makes field names from signal names', () => {
    expect(fieldNameOf('VehSpd_Kph')).toBe('vehSpdKph');
    expect(fieldNameOf('ABS_Active')).toBe('absActive');
    expect(fieldNameOf('Gear')).toBe('gear');
    expect(fieldNameOf('2ndGear')).toBe('s2ndGear');
  });
});

describe('fieldForSignal', () => {
  const [speed, gear, temp, abs] = parseDbc(DBC).messages[0]!.signals;
  it('picks the type a signal gives', () => {
    expect(fieldForSignal(speed!)).toEqual({ kind: 'value', type: 'number', value: 0 });
    expect(fieldForSignal(gear!)).toEqual({ kind: 'value', type: 'string', value: 'P' });
    expect(fieldForSignal(temp!)).toEqual({ kind: 'value', type: 'number', value: -10 });
    expect(fieldForSignal(abs!)).toEqual({ kind: 'value', type: 'boolean', value: false });
    expect(fieldForSignal({ name: 'n', start: 0, length: 8 })).toEqual({
      kind: 'value',
      type: 'integer',
      value: 0,
    });
  });
});

describe('canSignalBytes', () => {
  it('counts bytes in both orders', () => {
    expect(canSignalBytes(0, 16, false)).toEqual([0, 1]);
    expect(canSignalBytes(7, 16, true)).toEqual([0, 1]);
    expect(canSignalBytes(7, 12, true)).toEqual([0, 1]);
    expect(canSignalBytes(3, 4, true)).toEqual([0, 0]);
    expect(canSignalBytes(60, 8, false)).toEqual([7, 8]);
  });
});

describe('importCanCatalog', () => {
  const { messages } = parseDbc(DBC);

  it('brings in picked messages, links existing fields and makes new ones; undo restores', () => {
    const store = golden();
    applyWithUndoCheck(
      store,
      importCanCatalog('ds_vehicle01', messages, {
        catalog: 'vehicle.dbc',
        picks: [
          { message: 'VehicleStatus', signal: 'VehSpd_Kph', field: 'speed' },
          { message: 'VehicleStatus', signal: 'Gear', field: 'gearName' },
        ],
      }),
    );
    const data = dataOf(store);
    const can = data['can'] as JsonObject;
    expect(can['catalog']).toBe('vehicle.dbc');
    expect((can['messages'] as JsonObject[]).map((m) => m['name'])).toEqual(['VehicleStatus']);
    const fields = data['fields'] as JsonObject;
    expect((fields['speed'] as JsonObject)['can']).toEqual({
      message: 'VehicleStatus',
      signal: 'VehSpd_Kph',
    });
    expect((fields['speed'] as JsonObject)['kind']).toBe('signal');
    expect(fields['gearName']).toEqual({
      kind: 'value',
      type: 'string',
      value: 'P',
      can: { message: 'VehicleStatus', signal: 'Gear' },
    });
    expect(codes(store)).toEqual([]);
    expect([...canLinksOf(data).keys()]).toEqual(['speed', 'gearName']);
  });

  it('importing again updates its messages and keeps the others and the links', () => {
    const store = golden();
    store.apply(
      importCanCatalog('ds_vehicle01', messages, {
        catalog: 'vehicle.dbc',
        picks: [
          { message: 'VehicleStatus', signal: 'Gear', field: 'gearName' },
          { message: 'Diag', signal: 'Odometer', field: 'odo' },
        ],
      }),
    );
    const changed = parseDbc(
      DBC.replace('BA_ "GenMsgCycleTime" BO_ 291 100;', 'BA_ "GenMsgCycleTime" BO_ 291 50;'),
    ).messages.filter((m) => m.name !== 'Diag');
    store.apply(importCanCatalog('ds_vehicle01', changed, { catalog: 'vehicle-2.dbc', picks: [] }));
    const can = dataOf(store)['can'] as JsonObject;
    expect(can['catalog']).toBe('vehicle-2.dbc');
    const list = can['messages'] as JsonObject[];
    expect(list.map((m) => [m['name'], m['cycleMs']])).toEqual([
      ['VehicleStatus', 50],
      ['Diag', undefined],
    ]);
    expect(codes(store)).toEqual([]);
  });

  it('unlinks the fields of unchecked signals in the same step', () => {
    const store = golden();
    store.apply(
      importCanCatalog('ds_vehicle01', messages, {
        picks: [
          { message: 'VehicleStatus', signal: 'Gear', field: 'gearName' },
          { message: 'VehicleStatus', signal: 'VehSpd_Kph', field: 'speed' },
        ],
      }),
    );
    applyWithUndoCheck(
      store,
      importCanCatalog('ds_vehicle01', messages, {
        picks: [{ message: 'VehicleStatus', signal: 'Gear', field: 'gearName' }],
        unlink: ['speed'],
      }),
    );
    expect([...canLinksOf(dataOf(store)).keys()]).toEqual(['gearName']);
  });

  it('refuses picks the file does not have', () => {
    expect(() =>
      importCanCatalog('ds_vehicle01', messages, {
        picks: [{ message: 'Nope', signal: 'X', field: 'x' }],
      }),
    ).toThrow('No CAN message "Nope"');
    expect(() =>
      importCanCatalog('ds_vehicle01', messages, {
        picks: [{ message: 'Diag', signal: 'X', field: 'x' }],
      }),
    ).toThrow('has no signal "X"');
    expect(() =>
      importCanCatalog('ds_vehicle01', messages, {
        picks: [{ message: 'Diag', signal: 'Page', field: 'bad-name' }],
      }),
    ).toThrow('not a valid field name');
  });

  it('links and unlinks one field; the link survives a kind change; removing the catalog drops links', () => {
    const store = golden();
    store.apply(
      importCanCatalog('ds_vehicle01', messages, {
        picks: [{ message: 'VehicleStatus', signal: 'VehSpd_Kph', field: 'speed' }],
      }),
    );
    store.apply(setDataFieldKind('ds_vehicle01', 'speed', 'value'));
    expect(((dataOf(store)['fields'] as JsonObject)['speed'] as JsonObject)['can']).toEqual({
      message: 'VehicleStatus',
      signal: 'VehSpd_Kph',
    });
    applyWithUndoCheck(store, setDataFieldCan('ds_vehicle01', 'speed', null));
    expect(((dataOf(store)['fields'] as JsonObject)['speed'] as JsonObject)['can']).toBeUndefined();
    store.apply(
      setDataFieldCan('ds_vehicle01', 'speed', { message: 'VehicleStatus', signal: 'Nope' }),
    );
    expect(codes(store)).toEqual(['error semantic.canUnknownSignal /fields/speed/can']);
    applyWithUndoCheck(store, removeCanCatalog('ds_vehicle01'));
    expect(dataOf(store)['can']).toBeUndefined();
    expect(canLinksOf(dataOf(store)).size).toBe(0);
    expect(codes(store)).toEqual([]);
  });
});

describe('checkCan', () => {
  it('reports bad catalogs and links', () => {
    const data: JsonObject = {
      fields: {
        a: { kind: 'value', type: 'number', value: 0, can: { message: 'M', signal: 'S' } },
        b: { kind: 'value', type: 'number', value: 0, can: { message: 'M', signal: 'S' } },
        c: { kind: 'value', type: 'color', value: '#000000', can: { message: 'M', signal: 'S' } },
        d: { kind: 'value', type: 'number', value: 0, can: { message: 'Q', signal: 'S' } },
        e: { kind: 'value', type: 'number', value: 0, can: { message: 'M', signal: 'Z' } },
      },
      can: {
        messages: [
          {
            name: 'M',
            id: 4000,
            length: 2,
            signals: [
              { name: 'S', start: 0, length: 8 },
              { name: 'S', start: 8, length: 16 },
              { name: 'F', start: 0, length: 16, valueType: 'float32' },
            ],
          },
          { name: 'M', id: 4000, length: 12, signals: [] },
        ],
      },
    };
    expect(checkCan(data).map((p) => `${p.severity} ${p.code} ${p.at.join('/')}`)).toEqual([
      'error semantic.canIdRange can/messages/0/id',
      'error semantic.canDuplicateSignal can/messages/0/signals/1/name',
      'error semantic.canSignalOutside can/messages/0/signals/1/start',
      'error semantic.canSignalOutside can/messages/0/signals/2/start',
      'error semantic.canDuplicateMessage can/messages/1/name',
      'error semantic.canDuplicateMessage can/messages/1/id',
      'error semantic.canIdRange can/messages/1/id',
      'error semantic.canSignalOutside can/messages/1/length',
      'warning semantic.canSharedSignal fields/b/can',
      'error semantic.canFieldType fields/c/can',
      'warning semantic.canSharedSignal fields/c/can',
      'error semantic.canUnknownSignal fields/d/can',
      'error semantic.canUnknownSignal fields/e/can',
    ]);
  });
});

describe('canDecode and canEncode (as the player, 05 § 5.9.1)', () => {
  const bits: CanMessageDef = {
    name: 'Bits',
    id: 419369524,
    extended: true,
    length: 8,
    signals: [
      { name: 'Big12', start: 7, length: 12, byteOrder: 'big' },
      { name: 'Signed8', start: 16, length: 8, signed: true },
      { name: 'Float', start: 24, length: 32, valueType: 'float32' },
      { name: 'Flag', start: 56, length: 1 },
    ],
  };
  const mux: CanMessageDef = {
    name: 'Mux',
    id: 512,
    length: 2,
    signals: [
      { name: 'Sel', start: 0, length: 8, multiplexer: true },
      { name: 'A', start: 8, length: 8, multiplexValue: 1 },
      { name: 'B', start: 8, length: 8, multiplexValue: 2, factor: 0.5 },
    ],
  };
  const status: CanMessageDef = {
    name: 'Status',
    id: 291,
    length: 3,
    signals: [
      { name: 'Speed', start: 0, length: 16, factor: 0.1, unit: 'km/h' },
      { name: 'Gear', start: 16, length: 3, values: { '0': 'P', '1': 'R', '2': 'N', '3': 'D' } },
    ],
  };
  const climate: CanMessageDef = {
    name: 'Climate',
    id: 801,
    length: 2,
    signals: [
      { name: 'Temp', start: 0, length: 8, factor: 0.5, offset: -40 },
      { name: 'Gear', start: 8, length: 3, values: { '0': 'P', '3': 'D' } },
    ],
  };
  const values = (m: CanMessageDef, hex: string) =>
    Object.fromEntries(
      canDecode(m, canBytes(hex)!).map((d) => [d.signal.name, d.label ?? d.value]),
    );

  it('decodes the frames of the conformance fixtures to the same values', () => {
    expect(values(bits, 'abc0f60000604001')).toEqual({
      Big12: 2748,
      Signed8: -10,
      Float: 3.5,
      Flag: 1,
    });
    expect(values(mux, '0105')).toEqual({ Sel: 1, A: 5 });
    expect(values(mux, '0214')).toEqual({ Sel: 2, B: 10 });
    expect(values(status, 'e80303')).toEqual({ Speed: 100, Gear: 'D' });
  });

  it('encodes as the player sends', () => {
    expect(canHex(canEncode(status, { Speed: 1, Gear: 'N' }))).toBe('0a0002');
    expect(canHex(canEncode(climate, { Temp: 21.5, Gear: 'D' }))).toBe('7b03');
    expect(canHex(canEncode(mux, { Sel: 2, B: 10 }))).toBe('0214');
    expect(canHex(canEncode(bits, { Big12: 2748, Signed8: -10, Float: 3.5, Flag: true }))).toBe(
      'abc0f60000604001',
    );
    // Out of range is kept at the edge; unknown names send 0.
    expect(canHex(canEncode(status, { Speed: -5, Gear: 'X' }))).toBe('000000');
    expect(canHex(canEncode(status, { Speed: 1e9 }))).toBe('ffff00');
  });

  it('shows values with their unit or name', () => {
    const [speed, gear] = canDecode(status, canBytes('2222 03')!);
    expect(canValueText(speed!)).toBe('873.8 km/h');
    expect(canValueText(gear!)).toBe('D (3)');
    expect(canBytes('0g')).toBeNull();
    expect(canBytes('abc')).toBeNull();
  });

  it('writes and reads back any bits in both byte orders', () => {
    for (const big of [false, true]) {
      for (let start = 0; start < 64; start += 5) {
        for (const length of [1, 7, 12, 33, 64]) {
          const data = new Uint8Array(8).fill(0xa5);
          if (canExtract(data, start, length, big) === null) continue;
          const v = 0x9e3779b97f4a7c15n & ((1n << BigInt(length)) - 1n);
          canInsert(data, start, length, big, v);
          expect(canExtract(data, start, length, big)).toBe(v);
        }
      }
    }
  });
});

describe('parseCanLog', () => {
  it('reads candump -L logs', () => {
    const log = parseCanLog(
      [
        '(1436509052.249713) vcan0 123#0A0002',
        '(1436509052.259713) vcan0 18FFFEFE#9C015100',
        '(1436509052.269713) vcan0 123#R',
        '(1436509052.279713) vcan0 20000080#0000000000000000',
        '(1436509052.289713) vcan0 400##1' + '00'.repeat(12),
        'nonsense',
      ].join('\n'),
      'drive.log',
    );
    expect(log.format).toBe('candump');
    expect(log.frames).toEqual([
      { t: 0, id: 0x123, extended: false, data: '0a0002' },
      { t: 10, id: 0x18fffefe, extended: true, data: '9c015100' },
      { t: 40, id: 0x400, extended: false, data: '00'.repeat(12) },
    ]);
    expect(log.skipped).toBe(3);
  });

  it('reads candump logs without -L', () => {
    const log = parseCanLog('(100.5)  can0  123   [3]  0A 00 02\n  can0  3B0   [2]  00 01\n');
    expect(log.frames.map((f) => [f.id, f.data])).toEqual([
      [0x123, '0a0002'],
      [0x3b0, '0001'],
    ]);
  });

  it('reads Vector ASCII logs, classic and CAN FD', () => {
    const log = parseCanLog(
      [
        'date Wed Jun 4 10:00:00.000 am 2025',
        'base hex  timestamps absolute',
        'Begin Triggerblock',
        '   0.000000 Start of measurement',
        '   1.000000 1  123             Rx   d 3 0A 00 02  Length = 0 BitCount = 0',
        '   1.100000 1  18FFFEFEx       Rx   d 4 9C 01 51 00',
        '   1.200000 1  123             Rx   r',
        '   1.300000 1  ErrorFrame',
        '   1.400000 CANFD   1 Rx        400  Wide                             1 0 9 12 00 01 02 03 04 05 06 07 08 09 0a 0b  0 0 0',
        'End TriggerBlock',
      ].join('\n'),
      'drive.asc',
    );
    expect(log.format).toBe('asc');
    expect(log.frames).toEqual([
      { t: 0, id: 0x123, extended: false, data: '0a0002' },
      { t: 100, id: 0x18fffefe, extended: true, data: '9c015100' },
      { t: 400, id: 0x400, extended: false, data: '000102030405060708090a0b' },
    ]);
    expect(log.skipped).toBe(2);
  });
});

describe('importCanCatalogNew', () => {
  it('makes the data source and imports in one undo step', () => {
    const store = golden();
    const cmd = importCanCatalogNew('bus', parseDbc(DBC).messages, {
      catalog: 'vehicle.dbc',
      picks: [{ message: 'VehicleStatus', signal: 'Gear', field: 'gear' }],
    });
    applyWithUndoCheck(store, cmd);
    const doc = store.getDoc(cmd.result.docId)!;
    expect(doc.data['name']).toBe('bus');
    expect((doc.data['fields'] as JsonObject)['gear']).toMatchObject({
      type: 'string',
      value: 'P',
    });
    expect(codes(store)).toEqual([]);
  });
});
