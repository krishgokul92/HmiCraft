import { describe, expect, it } from 'vitest';
import {
  addTrigger,
  duplicateAction,
  insertAction,
  moveAction,
  moveTrigger,
  removeAction,
  removeTrigger,
  replaceAction,
  setActionDisabled,
  updateAction,
  updateTrigger,
  type ActionAddress,
} from './logic-commands';
import { loadProject, type Store } from './store';
import { applyWithUndoCheck, goldenDemoFiles } from './test-utils';
import { findNode } from './tree';
import type { JsonObject, JsonValue } from './types';

function golden(): Store {
  return loadProject(goldenDemoFiles()).store;
}

const data = (store: Store, id: string): JsonObject => store.getDoc(id)?.data ?? {};
const triggers = (store: Store, docId: string, nodeId: string | null): JsonValue => {
  const holder = nodeId === null ? data(store, docId) : findNode(data(store, docId), nodeId)?.node;
  return holder?.['triggers'] ?? null;
};
const errors = (store: Store): string[] =>
  store
    .validate()
    .filter((p) => p.severity === 'error')
    .map((p) => `${p.code} ${p.file ?? ''}${p.path}`);

const log = (message: string): JsonObject => ({ action: 'log', message });

/** scr_home with a document trigger (index 1) holding [a, b, if(then: [c]), d]. */
function withList(): Store {
  const store = golden();
  store.apply(
    addTrigger('scr_home', null, {
      on: 'keyDown',
      key: 'x',
      do: [log('a'), log('b'), { action: 'if', when: 'true', then: [log('c')] }, log('d')],
    }),
  );
  return store;
}

const act = (path: ActionAddress['path'], trigger = 1, nodeId: string | null = null) => ({
  docId: 'scr_home',
  nodeId,
  trigger,
  path,
});

const doList = (store: Store, trigger = 1): JsonValue => {
  const list = triggers(store, 'scr_home', null);
  return Array.isArray(list) ? ((list[trigger] as JsonObject)['do'] ?? null) : null;
};

describe('03.2 / 07.7 trigger commands', () => {
  it('07.7 adds a node trigger with an empty action list, and a document trigger at an index', () => {
    const store = golden();
    const cmd = addTrigger('scr_home', 'n_gauge', { on: 'click' });
    applyWithUndoCheck(store, cmd);
    expect(cmd.label).toBe('Add click trigger');
    expect(cmd.result.index).toBe(0);
    expect(triggers(store, 'scr_home', 'n_gauge')).toEqual([{ on: 'click', do: [] }]);

    const doc = addTrigger('scr_home', null, { on: 'created', bubble: false, do: [log('hi')] }, 0);
    applyWithUndoCheck(store, doc);
    expect(doc.result.index).toBe(0);
    const list = triggers(store, 'scr_home', null) as JsonObject[];
    expect(list.map((t) => t['on'])).toEqual(['created', 'stateEntered']);
    expect(list[0]).toEqual({ on: 'created', do: [{ action: 'log', message: 'hi' }] });
    expect(errors(store)).toEqual([]);
  });

  it('03.2 rejects bad events, unknown actions and documents without triggers', () => {
    const store = golden();
    expect(() => addTrigger('scr_home', null, { on: '1x' })).toThrow(/not a valid event/);
    expect(() => addTrigger('scr_home', null, { on: 'click', do: [{ action: 'jump' }] })).toThrow(
      /Unknown action "jump"/,
    );
    expect(() => store.apply(addTrigger('ds_vehicle01', null, { on: 'created' }))).toThrow(
      /has no triggers/,
    );
    expect(() => store.apply(addTrigger('scr_home', 'n_nope', { on: 'click' }))).toThrow(/No node/);
  });

  it('03.2 changing the event drops filters it does not take; bubble false is the default', () => {
    const store = golden();
    const cmd = updateTrigger(
      { docId: 'scr_shell', nodeId: null, trigger: 0 },
      { on: 'dataChanged', path: 'data.settings.units', bubble: false, when: 'true' },
    );
    applyWithUndoCheck(store, cmd);
    expect(cmd.label).toBe('Change keyDown trigger');
    expect((triggers(store, 'scr_shell', null) as JsonObject[])[0]).toEqual({
      on: 'dataChanged',
      when: 'true',
      path: 'data.settings.units',
      do: [{ action: 'back', host: 'n_pages' }],
    });
    // A filter set in the same change is kept even if it does not apply (validation reports it).
    applyWithUndoCheck(
      store,
      updateTrigger({ docId: 'scr_shell', nodeId: null, trigger: 0 }, { on: 'click', key: 'a' }),
    );
    expect((triggers(store, 'scr_shell', null) as JsonObject[])[0]).toEqual({
      on: 'click',
      when: 'true',
      key: 'a',
      do: [{ action: 'back', host: 'n_pages' }],
    });
    expect(() =>
      updateTrigger({ docId: 'scr_shell', nodeId: null, trigger: 0 }, { on: 'a b' }),
    ).toThrow();
    expect(() =>
      updateTrigger({ docId: 'scr_shell', nodeId: null, trigger: 0 }, { on: undefined }),
    ).toThrow(/not a valid event/);
    expect(() =>
      updateTrigger({ docId: 'scr_shell', nodeId: null, trigger: 0 }, { do: undefined }),
    ).toThrow(/list of actions/);
    expect(() =>
      store.apply(updateTrigger({ docId: 'scr_shell', nodeId: null, trigger: 5 }, { when: 'x' })),
    ).toThrow(/No trigger 5/);
  });

  it('07.17 coalesces typing in a trigger condition into one undo entry', () => {
    const store = golden();
    const ref = { docId: 'scr_home', nodeId: null, trigger: 0 };
    store.apply(updateTrigger(ref, { when: 'd' }, { coalesceKey: 'when' }));
    store.apply(updateTrigger(ref, { when: 'data.vehicle.speed > 1' }, { coalesceKey: 'when' }));
    expect((triggers(store, 'scr_home', null) as JsonObject[])[0]?.['when']).toBe(
      'data.vehicle.speed > 1',
    );
    store.undo();
    expect((triggers(store, 'scr_home', null) as JsonObject[])[0]?.['when']).toBeUndefined();
  });

  it('removes a trigger; an empty triggers array goes', () => {
    const store = golden();
    const cmd = removeTrigger({ docId: 'scr_settings', nodeId: 'n_en', trigger: 0 });
    const texts = applyWithUndoCheck(store, cmd);
    expect(cmd.label).toBe('Delete activated trigger');
    expect(triggers(store, 'scr_settings', 'n_en')).toBeNull();
    expect(texts['screens/settings.screen.json']).not.toContain('"setLocale", "locale": "en-US"');
  });

  it('moves a trigger within its list and to another node or the document', () => {
    const store = golden();
    store.apply(addTrigger('scr_home', null, { on: 'created' }));
    store.apply(addTrigger('scr_home', null, { on: 'themeChanged' }));
    const ons = (): unknown[] =>
      (triggers(store, 'scr_home', null) as JsonObject[]).map((t) => t['on']);
    expect(ons()).toEqual(['stateEntered', 'created', 'themeChanged']);
    // Insertion point before the move: index 3 = after the last.
    applyWithUndoCheck(
      store,
      moveTrigger({ docId: 'scr_home', nodeId: null, trigger: 0 }, { nodeId: null, index: 3 }),
    );
    expect(ons()).toEqual(['created', 'themeChanged', 'stateEntered']);
    expect(
      store.apply(
        moveTrigger({ docId: 'scr_home', nodeId: null, trigger: 0 }, { nodeId: null, index: 1 }),
      ),
    ).toBeNull();
    const cmd = moveTrigger(
      { docId: 'scr_home', nodeId: 'n_themeBtn', trigger: 0 },
      { nodeId: null, index: 0 },
    );
    applyWithUndoCheck(store, cmd);
    expect(cmd.label).toBe('Move activated trigger');
    expect(ons()).toEqual(['activated', 'created', 'themeChanged', 'stateEntered']);
    expect(triggers(store, 'scr_home', 'n_themeBtn')).toBeNull();
    applyWithUndoCheck(
      store,
      moveTrigger({ docId: 'scr_home', nodeId: null, trigger: 0 }, { nodeId: 'n_gauge' }),
    );
    expect((triggers(store, 'scr_home', 'n_gauge') as JsonObject[])[0]?.['on']).toBe('activated');
  });
});

describe('03.3 / 07.7 action commands', () => {
  it('inserts actions into do and into if branches, creating else', () => {
    const store = withList();
    const cmd = insertAction(act([4]), { action: 'wait', ms: 100 });
    applyWithUndoCheck(store, cmd);
    expect(cmd.label).toBe('Add wait action');
    applyWithUndoCheck(store, insertAction(act([2, 'then', 1]), log('c2')));
    applyWithUndoCheck(store, insertAction(act([2, 'else', 0]), log('e')));
    applyWithUndoCheck(store, insertAction(act([0]), { action: 'if', when: 'false' }));
    expect(doList(store)).toEqual([
      { action: 'if', when: 'false', then: [] },
      log('a'),
      log('b'),
      { action: 'if', when: 'true', then: [log('c'), log('c2')], else: [log('e')] },
      log('d'),
      { action: 'wait', ms: 100 },
    ]);
    expect(() => store.apply(insertAction(act([0, 'then', 5]), log('x')))).toThrow(
      /Bad action index/,
    );
    expect(() => store.apply(insertAction(act([1, 'then', 0]), log('x')))).toThrow(/No "if"/);
    expect(() => insertAction(act([0, 'when', 0] as never), log('x'))).toThrow(/Bad action path/);
  });

  it('updates, replaces, duplicates and removes actions; an emptied else goes', () => {
    const store = withList();
    const upd = updateAction(act([0]), { level: 'warn', disabled: false });
    applyWithUndoCheck(store, upd);
    expect(upd.label).toBe('Change log action');
    expect(() => updateAction(act([0]), { action: 'wait' })).toThrow(/replaceAction/);
    applyWithUndoCheck(store, replaceAction(act([1]), { action: 'setTheme', theme: 'day' }));
    applyWithUndoCheck(store, duplicateAction(act([2, 'then', 0])));
    applyWithUndoCheck(store, insertAction(act([2, 'else', 0]), log('e')));
    const rm = removeAction(act([2, 'else', 0]));
    applyWithUndoCheck(store, rm);
    expect(rm.label).toBe('Delete log action');
    expect(doList(store)).toEqual([
      { action: 'log', message: 'a', level: 'warn' },
      { action: 'setTheme', theme: 'day' },
      { action: 'if', when: 'true', then: [log('c'), log('c')] },
      log('d'),
    ]);
    expect(() => store.apply(removeAction(act([9])))).toThrow(/No action/);
  });

  it('03.3 disables and re-enables an action', () => {
    const store = withList();
    const off = setActionDisabled(act([2, 'then', 0]), true);
    applyWithUndoCheck(store, off);
    expect(off.label).toBe('Disable log action');
    expect((doList(store) as JsonObject[])[2]).toEqual({
      action: 'if',
      when: 'true',
      then: [{ action: 'log', message: 'c', disabled: true }],
    });
    expect(store.apply(setActionDisabled(act([2, 'then', 0]), true))).toBeNull();
    applyWithUndoCheck(store, setActionDisabled(act([2, 'then', 0]), false));
    expect((doList(store) as JsonObject[])[2]).toEqual({
      action: 'if',
      when: 'true',
      then: [log('c')],
    });
    expect(errors(store)).toEqual([]);
  });

  it('moves actions within a list, into and out of branches (insertion points before the move)', () => {
    const store = withList();
    applyWithUndoCheck(store, moveAction(act([0]), act([3])));
    expect(doList(store)).toEqual([
      log('b'),
      { action: 'if', when: 'true', then: [log('c')] },
      log('a'),
      log('d'),
    ]);
    // b (index 0) into the if (index 1 before the move).
    applyWithUndoCheck(store, moveAction(act([0]), act([1, 'then', 0])));
    expect(doList(store)).toEqual([
      { action: 'if', when: 'true', then: [log('b'), log('c')] },
      log('a'),
      log('d'),
    ]);
    // c out to the end, then into a new else.
    applyWithUndoCheck(store, moveAction(act([0, 'then', 1]), act([3])));
    applyWithUndoCheck(store, moveAction(act([3]), act([0, 'else', 0])));
    expect(doList(store)).toEqual([
      { action: 'if', when: 'true', then: [log('b')], else: [log('c')] },
      log('a'),
      log('d'),
    ]);
    // Moving the only else action back out removes the else list.
    const cmd = moveAction(act([0, 'else', 0]), act([0]));
    applyWithUndoCheck(store, cmd);
    expect(cmd.label).toBe('Move log action');
    expect(doList(store)).toEqual([
      log('c'),
      { action: 'if', when: 'true', then: [log('b')] },
      log('a'),
      log('d'),
    ]);
    expect(store.apply(moveAction(act([0]), act([1])))).toBeNull();
    expect(() => store.apply(moveAction(act([1]), act([1, 'then', 0])))).toThrow(/into itself/);
  });

  it('moves an action to another trigger of the document', () => {
    const store = withList();
    applyWithUndoCheck(store, moveAction(act([0], 0), act([1], 1)));
    expect((triggers(store, 'scr_home', null) as JsonObject[])[0]?.['do']).toEqual([]);
    expect((doList(store) as JsonObject[]).map((a) => a['action'])).toEqual([
      'log',
      'openOverlay',
      'log',
      'if',
      'log',
    ]);
    expect(() => moveAction(act([0]), { ...act([0]), docId: 'scr_shell' })).toThrow(/one document/);
  });
});
