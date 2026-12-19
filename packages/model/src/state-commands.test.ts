import { describe, expect, it } from 'vitest';
import { setProps } from './commands';
import { createSeededRng } from './ids';
import { addTrigger } from './logic-commands';
import {
  addState,
  addStateGroup,
  moveState,
  moveStateGroup,
  recordPropChanges,
  removeState,
  removeStateGroup,
  removeStateOverride,
  renameState,
  renameStateGroup,
  setAutoElse,
  setAutoRules,
  setInitialState,
  setStateGroupTransition,
  setStateOverride,
  setStateTransitionRule,
} from './state-commands';
import { loadProject, type Store } from './store';
import { applyWithUndoCheck, goldenDemoFiles } from './test-utils';
import { findNode } from './tree';
import type { JsonObject, JsonValue } from './types';

const data = (store: Store, id: string): JsonObject => store.getDoc(id)?.data ?? {};
const groups = (store: Store, docId: string): JsonObject[] =>
  (data(store, docId)['stateGroups'] ?? []) as JsonObject[];
const group = (store: Store, docId: string, id: string): JsonObject =>
  groups(store, docId).find((g) => g['id'] === id) ?? {};
const docTriggers = (store: Store, docId: string): JsonObject[] =>
  (data(store, docId)['triggers'] ?? []) as JsonObject[];
const nodeTriggers = (store: Store, docId: string, nodeId: string): JsonObject[] =>
  (findNode(data(store, docId), nodeId)?.node['triggers'] ?? []) as JsonObject[];
const prop = (store: Store, docId: string, nodeId: string, name: string): JsonValue | undefined =>
  (findNode(data(store, docId), nodeId)?.node['props'] as JsonObject | undefined)?.[name];
const errors = (store: Store): string[] =>
  store
    .validate()
    .filter((p) => p.severity === 'error')
    .map((p) => `${p.code} ${p.file ?? ''}${p.path}`);

const GEAR_TEXT = "state.speedMode == 'warning' ? 'W' : state['speedMode']";

/**
 * The golden demo plus references to state groups: in Home (actions, a state trigger without a
 * group filter, a binding) and a `look` group on the Button set from the Shell through an
 * instance.
 */
function fixture(): Store {
  const store = loadProject(goldenDemoFiles()).store;
  store.apply(
    addTrigger('scr_home', null, {
      on: 'keyDown',
      key: 'm',
      do: [
        { action: 'setState', group: 'speedMode', state: 'warning' },
        { action: 'cycleState', group: 'speedMode' },
        {
          action: 'if',
          when: "state.speedMode != 'normal'",
          then: [{ action: 'setState', group: 'speedMode', state: 'normal' }],
        },
      ],
    }),
  );
  store.apply(addTrigger('scr_home', null, { on: 'stateExited', state: 'warning' }));
  store.apply(
    setProps('scr_home', [{ nodeId: 'n_gear', prop: 'text', value: { $bind: GEAR_TEXT } }]),
  );
  store.apply(addStateGroup('cmp_button', 'look', { states: ['idle', 'active'], id: 'sg_look' }));
  store.apply(
    addTrigger('scr_shell', 'n_tabHome', {
      on: 'activated',
      do: [{ action: 'setState', target: 'n_tabHome', group: 'look', state: 'active' }],
    }),
  );
  return store;
}

describe('03.4 / 07.5 state groups', () => {
  it('07.5 adds a group with a generated id, auto-suffixed name and a default state', () => {
    const store = fixture();
    expect(errors(store)).toEqual([]);
    const cmd = addStateGroup('scr_home', 'speedMode', { rng: createSeededRng(3) });
    applyWithUndoCheck(store, cmd);
    expect(cmd.label).toBe('Add state group speedMode_2');
    expect(cmd.result.groupId).toMatch(/^sg_[A-Za-z0-9]{10}$/);
    expect(cmd.result.name).toBe('speedMode_2');
    expect(groups(store, 'scr_home')[1]).toEqual({
      id: cmd.result.groupId,
      name: 'speedMode_2',
      initial: 'default',
      states: [{ name: 'default', overrides: [] }],
    });
    const first = addStateGroup('scr_home', 'tab', {
      states: ['a', 'b'],
      initial: 'b',
      id: 'sg_tab',
      index: 0,
    });
    applyWithUndoCheck(store, first);
    expect(groups(store, 'scr_home').map((g) => g['name'])).toEqual([
      'tab',
      'speedMode',
      'speedMode_2',
    ]);
    expect(group(store, 'scr_home', 'sg_tab')['initial']).toBe('b');
    expect(() => addStateGroup('scr_home', 'a-b')).toThrow(/not a valid/);
    expect(() => addStateGroup('scr_home', 'x', { states: [] })).toThrow(/at least one/);
    expect(() => addStateGroup('scr_home', 'x', { states: ['a', 'a'] })).toThrow(/unique/);
    expect(() => addStateGroup('scr_home', 'x', { initial: 'z' })).toThrow(/No state "z"/);
    expect(() => store.apply(addStateGroup('scr_home', 'x', { id: 'sg_tab' }))).toThrow(/used/);
    expect(() => store.apply(addStateGroup('ds_media01', 'x'))).toThrow(/no state groups/);
  });

  it('03.4 renames a group and its references in the document', () => {
    const store = fixture();
    const cmd = renameStateGroup('scr_home', 'sg_speedMode', 'mode');
    const texts = applyWithUndoCheck(store, cmd);
    expect(cmd.label).toBe('Rename state group speedMode to mode');
    expect(group(store, 'scr_home', 'sg_speedMode')['name']).toBe('mode');
    const [entered, keys] = docTriggers(store, 'scr_home');
    expect(entered?.['group']).toBe('mode');
    expect(keys?.['do']).toEqual([
      { action: 'setState', group: 'mode', state: 'warning' },
      { action: 'cycleState', group: 'mode' },
      {
        action: 'if',
        when: "state.mode != 'normal'",
        then: [{ action: 'setState', group: 'mode', state: 'normal' }],
      },
    ]);
    expect(prop(store, 'scr_home', 'n_gear', 'text')).toEqual({
      $bind: "state.mode == 'warning' ? 'W' : state['mode']",
    });
    expect(texts['screens/home.screen.json']).not.toMatch(/"speedMode"|state\.speedMode/);
    expect(errors(store)).toEqual([]);
    expect(store.apply(renameStateGroup('scr_home', 'sg_speedMode', 'mode'))).toBeNull();
    store.apply(addStateGroup('scr_home', 'other'));
    expect(() => store.apply(renameStateGroup('scr_home', 'sg_speedMode', 'other'))).toThrow(
      /already exists/,
    );
    expect(() => renameStateGroup('scr_home', 'sg_speedMode', '1')).toThrow(/not a valid/);
    expect(() => store.apply(renameStateGroup('scr_home', 'sg_nope', 'x'))).toThrow(/No state/);
  });

  it('03.3 renames the group argument of actions that target an instance of the document', () => {
    const store = fixture();
    applyWithUndoCheck(store, renameStateGroup('cmp_button', 'sg_look', 'appearance'));
    expect(nodeTriggers(store, 'scr_shell', 'n_tabHome')[1]?.['do']).toEqual([
      { action: 'setState', target: 'n_tabHome', group: 'appearance', state: 'active' },
    ]);
    // Home's speedMode references are untouched.
    expect(docTriggers(store, 'scr_home')[0]?.['group']).toBe('speedMode');
    expect(errors(store)).toEqual([]);
  });

  it('removes a group and leaves references for validation', () => {
    const store = fixture();
    const cmd = removeStateGroup('cmp_button', 'sg_look');
    applyWithUndoCheck(store, cmd);
    expect(cmd.label).toBe('Delete state group look');
    expect(data(store, 'cmp_button')['stateGroups']).toBeUndefined();
    expect(errors(store)).toEqual([
      'ref.unknownStateGroup screens/shell.screen.json/root/children/0/triggers/1/do/0/group',
    ]);
  });

  it('03.4 reorders groups (priority) and states (cycle order)', () => {
    const store = fixture();
    store.apply(addStateGroup('scr_home', 'b', { id: 'sg_b' }));
    store.apply(addStateGroup('scr_home', 'c', { id: 'sg_c' }));
    const cmd = moveStateGroup('scr_home', 'sg_speedMode', 3);
    applyWithUndoCheck(store, cmd);
    expect(cmd.label).toBe('Move state group speedMode');
    expect(groups(store, 'scr_home').map((g) => g['id'])).toEqual(['sg_b', 'sg_c', 'sg_speedMode']);
    expect(store.apply(moveStateGroup('scr_home', 'sg_b', 1))).toBeNull();
    applyWithUndoCheck(store, moveStateGroup('scr_home', 'sg_speedMode', 0));
    expect(groups(store, 'scr_home').map((g) => g['id'])).toEqual(['sg_speedMode', 'sg_b', 'sg_c']);
    applyWithUndoCheck(store, moveState('scr_home', 'sg_speedMode', 'warning', 0));
    expect(
      (group(store, 'scr_home', 'sg_speedMode')['states'] as JsonObject[]).map((s) => s['name']),
    ).toEqual(['warning', 'normal']);
  });

  it('adds states, optionally copying overrides', () => {
    const store = fixture();
    const cmd = addState('scr_home', 'sg_speedMode', 'critical', { copyFrom: 'warning', index: 1 });
    applyWithUndoCheck(store, cmd);
    expect(cmd.label).toBe('Add state critical');
    expect(group(store, 'scr_home', 'sg_speedMode')['states']).toEqual([
      { name: 'normal', overrides: [] },
      {
        name: 'critical',
        overrides: [{ target: 'n_valueArc', prop: 'color', value: { $token: 'color.danger' } }],
      },
      {
        name: 'warning',
        overrides: [{ target: 'n_valueArc', prop: 'color', value: { $token: 'color.danger' } }],
      },
    ]);
    expect(() => store.apply(addState('scr_home', 'sg_speedMode', 'normal'))).toThrow(/already/);
    expect(() => addState('scr_home', 'sg_speedMode', '')).toThrow(/non-empty/);
    expect(() =>
      store.apply(addState('scr_home', 'sg_speedMode', 'x', { copyFrom: 'nope' })),
    ).toThrow(/no state "nope"/);
  });

  it('03.4 renames a state and its references', () => {
    const store = fixture();
    store.apply(
      setStateTransitionRule('scr_home', 'sg_speedMode', 'warning', '*', { durationMs: 600 }),
    );
    store.apply(setAutoElse('scr_home', 'sg_speedMode', 'warning'));
    const cmd = renameState('scr_home', 'sg_speedMode', 'warning', 'alert');
    applyWithUndoCheck(store, cmd);
    expect(cmd.label).toBe('Rename state warning to alert');
    const g = group(store, 'scr_home', 'sg_speedMode');
    expect((g['states'] as JsonObject[]).map((s) => s['name'])).toEqual(['normal', 'alert']);
    expect(g['initial']).toBe('normal');
    expect(g['autoElse']).toBe('alert');
    expect(g['transitions']).toEqual([{ from: 'alert', to: '*', durationMs: 600 }]);
    expect(g['auto']).toEqual([{ when: 'data.vehicle.speed > 120', state: 'alert' }]);
    const [entered, keys, exited] = docTriggers(store, 'scr_home');
    expect(entered?.['state']).toBe('alert');
    expect(exited?.['state']).toBe('alert');
    expect((keys?.['do'] as JsonObject[])[0]).toEqual({
      action: 'setState',
      group: 'speedMode',
      state: 'alert',
    });
    expect(prop(store, 'scr_home', 'n_gear', 'text')).toEqual({
      $bind: "state.speedMode == 'alert' ? 'W' : state['speedMode']",
    });
    expect(errors(store)).toEqual([]);
    expect(() => store.apply(renameState('scr_home', 'sg_speedMode', 'alert', 'normal'))).toThrow(
      /already has/,
    );
    expect(() => store.apply(renameState('scr_home', 'sg_speedMode', 'nope', 'x'))).toThrow(
      /no state "nope"/,
    );
  });

  it('03.4 a state filter without group is renamed only when no other group has the state', () => {
    const store = fixture();
    store.apply(addStateGroup('scr_home', 'other', { states: ['warning'] }));
    applyWithUndoCheck(store, renameState('scr_home', 'sg_speedMode', 'warning', 'alert'));
    expect(docTriggers(store, 'scr_home')[2]?.['state']).toBe('warning');
  });

  it('03.3 renames literal setState states in actions that target an instance', () => {
    const store = fixture();
    applyWithUndoCheck(store, renameState('cmp_button', 'sg_look', 'active', 'on'));
    expect(nodeTriggers(store, 'scr_shell', 'n_tabHome')[1]?.['do']).toEqual([
      { action: 'setState', target: 'n_tabHome', group: 'look', state: 'on' },
    ]);
    expect(errors(store)).toEqual([]);
  });

  it('03.4 removing a state keeps the group consistent and leaves other references', () => {
    const store = fixture();
    store.apply(
      setStateTransitionRule('scr_home', 'sg_speedMode', 'warning', '*', { durationMs: 600 }),
    );
    store.apply(
      setStateTransitionRule('scr_home', 'sg_speedMode', '*', 'normal', { durationMs: 100 }),
    );
    store.apply(setAutoElse('scr_home', 'sg_speedMode', 'warning'));
    const cmd = removeState('scr_home', 'sg_speedMode', 'warning');
    applyWithUndoCheck(store, cmd);
    expect(cmd.label).toBe('Delete state warning');
    expect(group(store, 'scr_home', 'sg_speedMode')).toEqual({
      id: 'sg_speedMode',
      name: 'speedMode',
      initial: 'normal',
      states: [{ name: 'normal', overrides: [] }],
      transition: { durationMs: 250, easing: 'easeOutCubic' },
      transitions: [{ from: '*', to: 'normal', durationMs: 100 }],
    });
    expect(errors(store).filter((e) => e.startsWith('ref.unknownState '))).toHaveLength(3);
    expect(() => store.apply(removeState('scr_home', 'sg_speedMode', 'normal'))).toThrow(
      /at least one/,
    );
    // Removing the initial state moves `initial` to the first remaining one.
    applyWithUndoCheck(store, removeState('cmp_button', 'sg_look', 'idle'));
    expect(group(store, 'cmp_button', 'sg_look')['initial']).toBe('active');
  });

  it('03.4 sets the initial state, the default transition and from→to rules', () => {
    const store = fixture();
    applyWithUndoCheck(store, setInitialState('scr_home', 'sg_speedMode', 'warning'));
    expect(group(store, 'scr_home', 'sg_speedMode')['initial']).toBe('warning');
    expect(() => store.apply(setInitialState('scr_home', 'sg_speedMode', 'x'))).toThrow();
    applyWithUndoCheck(
      store,
      setStateGroupTransition('scr_home', 'sg_speedMode', { durationMs: 400, delayMs: 50 }),
    );
    expect(group(store, 'scr_home', 'sg_speedMode')['transition']).toEqual({
      durationMs: 400,
      delayMs: 50,
    });
    applyWithUndoCheck(store, setStateGroupTransition('scr_home', 'sg_speedMode', undefined));
    expect(group(store, 'scr_home', 'sg_speedMode')['transition']).toBeUndefined();
    expect(() => setStateGroupTransition('scr_home', 'sg_speedMode', { kind: 'fade' })).toThrow(
      /Unknown transition field/,
    );

    const rules = (): JsonValue | undefined =>
      group(store, 'scr_home', 'sg_speedMode')['transitions'];
    applyWithUndoCheck(
      store,
      setStateTransitionRule('scr_home', 'sg_speedMode', 'warning', '*', { durationMs: 600 }),
    );
    applyWithUndoCheck(
      store,
      setStateTransitionRule('scr_home', 'sg_speedMode', '*', 'normal', { durationMs: 100 }),
    );
    // An existing pair keeps its place…
    applyWithUndoCheck(
      store,
      setStateTransitionRule('scr_home', 'sg_speedMode', 'warning', '*', {
        durationMs: 300,
        easing: 'linear',
      }),
    );
    expect(rules()).toEqual([
      { from: 'warning', to: '*', durationMs: 300, easing: 'linear' },
      { from: '*', to: 'normal', durationMs: 100 },
    ]);
    // …unless an index is given (insertion point before the move).
    applyWithUndoCheck(
      store,
      setStateTransitionRule(
        'scr_home',
        'sg_speedMode',
        'warning',
        '*',
        { durationMs: 300 },
        { index: 2 },
      ),
    );
    expect(rules()).toEqual([
      { from: '*', to: 'normal', durationMs: 100 },
      { from: 'warning', to: '*', durationMs: 300 },
    ]);
    const rm = setStateTransitionRule('scr_home', 'sg_speedMode', '*', 'normal', undefined);
    applyWithUndoCheck(store, rm);
    expect(rm.label).toBe('Remove transition * → normal');
    applyWithUndoCheck(
      store,
      setStateTransitionRule('scr_home', 'sg_speedMode', 'warning', '*', undefined),
    );
    expect(rules()).toBeUndefined();
    expect(() =>
      store.apply(setStateTransitionRule('scr_home', 'sg_speedMode', 'x', '*', {})),
    ).toThrow(/no state "x"/);
    expect(errors(store)).toEqual([]);
  });

  it('03.4 sets auto rules and the auto fallback', () => {
    const store = fixture();
    const cmd = setAutoRules('scr_home', 'sg_speedMode', [
      { when: 'data.vehicle.speed > 160', state: 'warning' },
      { when: 'data.vehicle.speed < 10', state: 'normal' },
    ]);
    applyWithUndoCheck(store, cmd);
    expect(group(store, 'scr_home', 'sg_speedMode')['auto']).toEqual([
      { when: 'data.vehicle.speed > 160', state: 'warning' },
      { when: 'data.vehicle.speed < 10', state: 'normal' },
    ]);
    applyWithUndoCheck(store, setAutoElse('scr_home', 'sg_speedMode', 'warning'));
    expect(group(store, 'scr_home', 'sg_speedMode')['autoElse']).toBe('warning');
    applyWithUndoCheck(store, setAutoElse('scr_home', 'sg_speedMode', undefined));
    expect(group(store, 'scr_home', 'sg_speedMode')['autoElse']).toBeUndefined();
    applyWithUndoCheck(store, setAutoRules('scr_home', 'sg_speedMode', []));
    expect(group(store, 'scr_home', 'sg_speedMode')['auto']).toBeUndefined();
    // No longer automatic: setState on it is no longer a warning.
    expect(store.validate().filter((p) => p.code === 'semantic.setStateOnAutoGroup')).toEqual([]);
    expect(() =>
      setAutoRules('scr_home', 'sg_speedMode', [{ when: '', state: 'normal' }]),
    ).toThrow();
    expect(() =>
      store.apply(setAutoRules('scr_home', 'sg_speedMode', [{ when: 'true', state: 'x' }])),
    ).toThrow(/no state "x"/);
    expect(() => store.apply(setAutoElse('scr_home', 'sg_speedMode', 'x'))).toThrow();
  });
});

describe('07.5 recording: state overrides', () => {
  const overrides = (store: Store, state: string): JsonValue | undefined =>
    ((group(store, 'scr_home', 'sg_speedMode')['states'] as JsonObject[]).find(
      (s) => s['name'] === state,
    ) ?? {})['overrides'];

  it('03.4 upserts and removes prop and param overrides', () => {
    const store = fixture();
    const cmd = setStateOverride(
      'scr_home',
      'sg_speedMode',
      'warning',
      'n_speedText',
      { prop: 'fontWeight' },
      700,
    );
    applyWithUndoCheck(store, cmd);
    expect(cmd.label).toBe('Change fontWeight in state warning');
    applyWithUndoCheck(
      store,
      setStateOverride(
        'scr_home',
        'sg_speedMode',
        'warning',
        'n_valueArc',
        { prop: 'color' },
        '#FFAA00FF',
      ),
    );
    applyWithUndoCheck(
      store,
      setStateOverride(
        'scr_home',
        'sg_speedMode',
        'warning',
        'n_themeBtn',
        { param: 'variant' },
        'primary',
      ),
    );
    expect(overrides(store, 'warning')).toEqual([
      { target: 'n_valueArc', prop: 'color', value: '#FFAA00FF' },
      { target: 'n_speedText', prop: 'fontWeight', value: 700 },
      { target: 'n_themeBtn', param: 'variant', value: 'primary' },
    ]);
    expect(
      store.apply(
        setStateOverride(
          'scr_home',
          'sg_speedMode',
          'warning',
          'n_speedText',
          { prop: 'fontWeight' },
          700,
        ),
      ),
    ).toBeNull();
    expect(() =>
      store.apply(
        setStateOverride('scr_home', 'sg_speedMode', 'warning', 'n_gear', { param: 'x' }, 1),
      ),
    ).toThrow(/instance or viewport3d/);
    expect(() =>
      store.apply(
        setStateOverride('scr_home', 'sg_speedMode', 'warning', 'n_nope', { prop: 'x' }, 1),
      ),
    ).toThrow(/No node/);
    expect(() =>
      store.apply(setStateOverride('scr_home', 'sg_speedMode', 'nope', 'n_gear', { prop: 'x' }, 1)),
    ).toThrow(/no state "nope"/);
    expect(errors(store)).toEqual([]);

    const rm = removeStateOverride('scr_home', 'sg_speedMode', 'warning', 'n_themeBtn', {
      param: 'variant',
    });
    applyWithUndoCheck(store, rm);
    expect(rm.label).toBe('Remove variant override from state warning');
    expect(overrides(store, 'warning')).toHaveLength(2);
    expect(() =>
      store.apply(
        removeStateOverride('scr_home', 'sg_speedMode', 'warning', 'n_themeBtn', {
          param: 'variant',
        }),
      ),
    ).toThrow(/does not override/);
  });

  it('07.5 records setProps-shaped edits as overrides of the pinned state (params detected)', () => {
    const store = fixture();
    const cmd = recordPropChanges('scr_home', 'sg_speedMode', 'normal', [
      { nodeId: 'n_valueArc', prop: 'thickness', value: 24 },
      { nodeId: 'n_themeBtn', prop: 'x', value: 50 },
      { nodeId: 'n_themeBtn', prop: 'label', value: 'Theme' },
      { nodeId: 'n_themeBtn', prop: 'variant', value: 'primary', param: true },
    ]);
    applyWithUndoCheck(store, cmd);
    expect(cmd.label).toBe('Change props in state normal');
    expect(overrides(store, 'normal')).toEqual([
      { target: 'n_valueArc', prop: 'thickness', value: 24 },
      { target: 'n_themeBtn', prop: 'x', value: 50 },
      { target: 'n_themeBtn', param: 'label', value: 'Theme' },
      { target: 'n_themeBtn', param: 'variant', value: 'primary' },
    ]);
    // The authored values are untouched.
    expect(prop(store, 'scr_home', 'n_valueArc', 'thickness')).toBe(18);
    expect(errors(store)).toEqual([]);
    // `undefined` (reset) removes the override.
    const reset = recordPropChanges('scr_home', 'sg_speedMode', 'normal', [
      { nodeId: 'n_themeBtn', prop: 'x', value: undefined },
    ]);
    applyWithUndoCheck(store, reset);
    expect(reset.label).toBe('Change x in state normal');
    expect(overrides(store, 'normal')).toHaveLength(3);
  });

  it('07.17 a recorded drag coalesces into one undo entry', () => {
    const store = fixture();
    const drag = (x: number) =>
      recordPropChanges(
        'scr_home',
        'sg_speedMode',
        'warning',
        [{ nodeId: 'n_gauge', prop: 'x', value: x }],
        {
          coalesceKey: 'drag:n_gauge',
        },
      );
    store.breakCoalescing();
    store.apply(drag(650));
    store.apply(drag(700));
    expect(overrides(store, 'warning')).toEqual([
      { target: 'n_valueArc', prop: 'color', value: { $token: 'color.danger' } },
      { target: 'n_gauge', prop: 'x', value: 700 },
    ]);
    store.undo();
    expect(overrides(store, 'warning')).toEqual([
      { target: 'n_valueArc', prop: 'color', value: { $token: 'color.danger' } },
    ]);
  });
});
