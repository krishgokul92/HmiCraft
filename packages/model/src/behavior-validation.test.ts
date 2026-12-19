import { describe, expect, it } from 'vitest';
import { setDocField } from './commands';
import { addDataField, updateDataField } from './data-commands';
import { triggerEventsFor } from './event-reach';
import {
  renameDataPathInExpression,
  renameDataPathString,
  renameParamInExpression,
  renameStateGroupInExpression,
  renameStateInExpression,
} from './expr-rewrite';
import { addTrigger } from './logic-commands';
import { quickFixes, removeTriggerFilterFix } from './quick-fixes';
import { loadProject, type Store } from './store';
import { applyWithUndoCheck, goldenDemoFiles } from './test-utils';
import type { JsonObject } from './types';

function golden(): Store {
  return loadProject(goldenDemoFiles()).store;
}

/** `severity code path` of a document's problems. */
const problems = (store: Store, docId: string): string[] =>
  store.validate([docId]).map((p) => `${p.severity} ${p.code} ${p.path}`);

const NEW_CODES = [
  'semantic.invalidTriggerEvent',
  'semantic.filterNotApplicable',
  'semantic.setDataNotWritable',
  'ref.unknownEvent',
  'ref.unknownState',
  'lint.unhandledTimer',
];
const behavior = (store: Store, docId: string): string[] =>
  problems(store, docId).filter((p) => NEW_CODES.some((c) => p.includes(` ${c} `)));

const on = (event: string, extra: JsonObject = {}): JsonObject => ({ on: event, ...extra });

describe('03.1 trigger events reach their triggers (semantic.invalidTriggerEvent, ref.unknownEvent)', () => {
  it('03.1 document events on nodes and node events at document level never fire', () => {
    const store = golden();
    store.apply(addTrigger('scr_home', 'n_gear', on('dataChanged', { path: 'data.vehicle.gear' })));
    store.apply(addTrigger('scr_home', null, on('click')));
    store.apply(addTrigger('scr_home', null, on('pageEnter')));
    store.apply(addTrigger('cmp_button', null, on('pageEnter')));
    store.apply(addTrigger('cmp_button', null, on('created')));
    expect(behavior(store, 'scr_home')).toEqual([
      'warning semantic.invalidTriggerEvent /root/children/2/triggers/0/on',
      'warning semantic.invalidTriggerEvent /triggers/1/on',
    ]);
    expect(behavior(store, 'cmp_button')).toEqual([
      'warning semantic.invalidTriggerEvent /triggers/0/on',
    ]);
    const msg = store
      .validate(['cmp_button'])
      .find((p) => p.code === 'semantic.invalidTriggerEvent');
    expect(msg?.message).toBe('"pageEnter" is raised only for screen documents');
  });

  it('02.8 behavior events need a node below with the behavior; they bubble up', () => {
    const store = golden();
    store.apply(addTrigger('scr_home', 'n_gear', on('valueChanged')));
    store.apply(addTrigger('scr_home', 'n_gauge', on('valueChanged')));
    store.apply(addTrigger('scr_home', 'n_gauge', on('scroll')));
    store.apply(addTrigger('scr_home', 'n_clock', on('hoverEnter')));
    // The Button's root has a click trigger (implied pressable): hover comes out of instances.
    store.apply(addTrigger('scr_home', 'n_themeBtn', on('hoverEnter')));
    store.apply(addTrigger('scr_home', 'n_range', on('click')));
    store.apply(addTrigger('scr_home', 'n_range', on('hoverLeave')));
    expect(behavior(store, 'scr_home')).toEqual([
      'warning semantic.invalidTriggerEvent /root/children/0/triggers/0/on',
      'warning semantic.invalidTriggerEvent /root/children/0/triggers/1/on',
      'warning semantic.invalidTriggerEvent /root/children/1/triggers/0/on',
      'warning semantic.invalidTriggerEvent /root/children/2/triggers/0/on',
    ]);
    // A draggable track (value mode by default) below the gauge: valueChanged reaches the gauge.
    store.apply(
      setDocField('scr_home', '/root/children/0/children/0/behaviors', { draggable: {} }),
    );
    expect(behavior(store, 'scr_home')).toEqual([
      'warning semantic.invalidTriggerEvent /root/children/0/triggers/1/on',
      'warning semantic.invalidTriggerEvent /root/children/1/triggers/0/on',
      'warning semantic.invalidTriggerEvent /root/children/2/triggers/0/on',
    ]);
    const scroll = store
      .validate(['scr_home'])
      .find((p) => p.path === '/root/children/0/triggers/1/on');
    expect(scroll?.message).toBe('"scroll" never reaches this node: nothing here is scrollable');
    expect(scroll?.nodeId).toBe('n_gauge');
  });

  it('02.9 custom events must be declared by a document placed below the node', () => {
    const store = golden();
    store.apply(addTrigger('scr_home', 'n_themeBtn', on('activatd')));
    store.apply(addTrigger('scr_home', 'n_root', on('activated')));
    store.apply(addTrigger('scr_home', 'n_gauge', on('activated')));
    store.apply(addTrigger('cmp_button', null, on('activated')));
    // A navigator node can show any screen: anything may bubble out of it.
    store.apply(addTrigger('scr_shell', 'n_root', on('fooBar')));
    expect(behavior(store, 'scr_home')).toEqual([
      'error ref.unknownEvent /root/children/0/triggers/0/on',
      'error ref.unknownEvent /root/children/5/triggers/1/on',
    ]);
    expect(behavior(store, 'cmp_button')).toEqual(['error ref.unknownEvent /triggers/0/on']);
    expect(behavior(store, 'scr_shell')).toEqual([]);
  });
});

describe('03.2 trigger filters', () => {
  it('03.2 reports filters the event does not take; quick fix *Remove filter*', () => {
    const store = golden();
    store.apply(
      addTrigger('scr_home', 'n_gear', on('click', { key: 'Enter', path: 'data.vehicle.gear' })),
    );
    expect(behavior(store, 'scr_home')).toEqual([
      'warning semantic.filterNotApplicable /root/children/2/triggers/0/key',
      'warning semantic.filterNotApplicable /root/children/2/triggers/0/path',
    ]);
    const problem = store
      .validate(['scr_home'])
      .find((p) => p.code === 'semantic.filterNotApplicable');
    if (problem === undefined) throw new Error('no problem');
    expect(problem.message).toBe('The "key" filter does not apply to "click" triggers');
    expect(quickFixes(store, problem).map((f) => f.title)).toEqual(['Remove filter']);
    const fix = removeTriggerFilterFix(store, problem);
    if (fix === null) throw new Error('no fix');
    applyWithUndoCheck(store, fix);
    expect(fix.label).toBe('Remove key filter');
    expect(behavior(store, 'scr_home')).toEqual([
      'warning semantic.filterNotApplicable /root/children/2/triggers/0/path',
    ]);
    expect(() => store.apply(fix)).toThrow(/changed/);
    expect(removeTriggerFilterFix(store, { ...problem, code: 'ref.unknownNode' })).toBeNull();
  });

  it('03.2 a state filter without a group must name a state of some group', () => {
    const store = golden();
    store.apply(addTrigger('scr_home', null, on('stateEntered', { state: 'nope' })));
    store.apply(addTrigger('scr_home', null, on('stateExited', { state: 'warning' })));
    expect(behavior(store, 'scr_home')).toEqual(['error ref.unknownState /triggers/1/state']);
  });

  it('06.8 expression errors in trigger conditions and action arguments are reported', () => {
    const store = golden();
    store.apply(
      addTrigger('scr_home', null, {
        on: 'created',
        when: 'data.vehicle.speed >',
        do: [{ action: 'log', message: { $bind: 'nope.x' } }],
      }),
    );
    const found = store.validate(['scr_home']).filter((p) => p.code.startsWith('expr.'));
    expect(found.map((p) => p.path)).toEqual([
      '/triggers/1/do/0/message/$bind',
      '/triggers/1/when',
    ]);
  });
});

describe('03.3 actions', () => {
  it('03.3 setData only writes value fields (semantic.setDataNotWritable)', () => {
    const store = golden();
    store.apply(addDataField('ds_vehicle01', 'doors', { kind: 'object', fields: {} }));
    store.apply(updateDataField('ds_vehicle01', 'rangeKm', { writable: false }));
    const set = (path: string): JsonObject => ({ action: 'setData', path, value: 1 });
    store.apply(
      addTrigger('scr_home', null, {
        on: 'created',
        do: [
          set('data.vehicle.speed'),
          set('data.vehicle'),
          set('data.vehicle.rangeKm'),
          set('data.vehicle.doors'),
          set('data.media.tracks.0.title'),
          set('data.media.currentIndex'),
        ],
      }),
    );
    expect(behavior(store, 'scr_home')).toEqual([
      'error semantic.setDataNotWritable /triggers/1/do/0/path',
      'error semantic.setDataNotWritable /triggers/1/do/1/path',
      'error semantic.setDataNotWritable /triggers/1/do/2/path',
      'error semantic.setDataNotWritable /triggers/1/do/3/path',
    ]);
    const messages = store
      .validate(['scr_home'])
      .filter((p) => p.code === 'semantic.setDataNotWritable')
      .map((p) => p.message);
    expect(messages[0]).toBe(
      '"data.vehicle.speed" is a signal field: it is generated and setData cannot write it',
    );
    expect(messages[2]).toBe(
      '"data.vehicle.rangeKm" is read-only (writable: false): setData changes nothing',
    );
  });

  it('03.3 startTimer needs a document timer trigger (lint.unhandledTimer, info)', () => {
    const store = golden();
    store.apply(
      addTrigger('scr_home', 'n_gear', {
        on: 'click',
        do: [
          { action: 'startTimer', name: 'blink', delayMs: 500, repeat: true },
          {
            action: 'if',
            when: 'true',
            then: [{ action: 'startTimer', name: 'other', delayMs: 1 }],
          },
        ],
      }),
    );
    // A timer trigger on a node does not count (and never fires).
    store.apply(addTrigger('scr_home', 'n_gear', on('timer', { timer: 'blink' })));
    expect(behavior(store, 'scr_home')).toEqual([
      'info lint.unhandledTimer /root/children/2/triggers/0/do/0/name',
      'info lint.unhandledTimer /root/children/2/triggers/0/do/1/then/0/name',
      'warning semantic.invalidTriggerEvent /root/children/2/triggers/1/on',
    ]);
    store.apply(addTrigger('scr_home', null, on('timer', { timer: 'blink' })));
    expect(behavior(store, 'scr_home')).toEqual([
      'info lint.unhandledTimer /root/children/2/triggers/0/do/1/then/0/name',
      'warning semantic.invalidTriggerEvent /root/children/2/triggers/1/on',
    ]);
    store.apply(addTrigger('scr_home', null, on('timer')));
    expect(behavior(store, 'scr_home')).toEqual([
      'warning semantic.invalidTriggerEvent /root/children/2/triggers/1/on',
    ]);
  });
});

describe('07.7 event list of the Triggers panel', () => {
  it('07.7 lists the valid events of a node, with custom events of the instanced component', () => {
    const store = golden();
    const names = (docId: string, nodeId: string | null): string[] =>
      triggerEventsFor(store, docId, nodeId).map((e) => e.name);
    expect(names('scr_home', 'n_themeBtn')).toEqual([
      'press',
      'release',
      'click',
      'longPress',
      'cancel',
      'hoverEnter',
      'hoverLeave',
      'activated',
    ]);
    expect(triggerEventsFor(store, 'scr_home', 'n_themeBtn').at(-1)).toEqual({
      name: 'activated',
      custom: true,
      filters: [],
    });
    expect(names('scr_home', 'n_gear')).toEqual([
      'press',
      'release',
      'click',
      'longPress',
      'cancel',
    ]);
    expect(names('scr_media', 'n_list')).toContain('selected');
    // Below a navigator node, every node event (custom ones are not known statically).
    expect(names('scr_shell', 'n_root')).toContain('valueChanged');
    expect(names('scr_shell', null)).toContain('pageEnter');
    expect(names('cmp_button', null)).not.toContain('pageEnter');
    expect(
      triggerEventsFor(store, 'scr_home', null).find((e) => e.name === 'stateEntered')?.filters,
    ).toEqual(['group', 'state']);
    expect(names('ds_media01', null)).toEqual([]);
    expect(names('scr_home', 'n_nope')).toEqual([]);
  });
});

describe('expression rewrites for M3 renames', () => {
  it('06 renames state groups, compared states and data paths on the AST', () => {
    expect(
      renameStateGroupInExpression("state.mode == 'a' && state['mode'] != x.mode", 'mode', 'm'),
    ).toBe("state.m == 'a' && state['m'] != x.mode");
    expect(
      renameStateInExpression(
        "state.mode == 'a' || 'a' != state.mode ? 'a' : 'b'",
        'mode',
        'a',
        "it's",
      ),
    ).toBe("state.mode == 'it\\'s' || 'it\\'s' != state.mode ? 'a' : 'b'");
    expect(renameStateInExpression('state.other == "a"', 'mode', 'a', 'b')).toBeUndefined();
    expect(
      renameDataPathInExpression(
        "data.v.speed + data['v']['speed'].x + data.speed",
        ['v', 'speed'],
        'vel',
      ),
    ).toBe("data.v.vel + data['v']['vel'].x + data.speed");
    expect(renameDataPathInExpression('data.v.speed', ['v'], 'car')).toBe('data.car.speed');
    expect(renameDataPathInExpression('data.v.speed >', ['v'], 'car')).toBeUndefined();
    expect(renameDataPathString('data.v.doors.fl', ['v', 'doors'], 'cabin')).toBe(
      'data.v.cabin.fl',
    );
    expect(renameDataPathString('data.v.door', ['v', 'doors'], 'cabin')).toBeUndefined();
    expect(renameParamInExpression("param.a + param['a'] + param.ab", 'a', 'b')).toBe(
      "param.b + param['b'] + param.ab",
    );
  });
});
