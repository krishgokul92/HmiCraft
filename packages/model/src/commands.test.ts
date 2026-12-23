import { describe, expect, it } from 'vitest';
import {
  createDocument,
  deleteDocument,
  duplicateDocument,
  duplicateNodes,
  groupNodes,
  insertNode,
  moveNodes,
  removeNodes,
  renameDocument,
  renameNode,
  setDocField,
  setNodeEditorFlags,
  setProps,
  ungroupNodes,
} from './commands';
import { createSeededRng, generateId, isValidId, uniqueName, type Rng } from './ids';
import { deepEqual } from './json';
import { kebabCase } from './paths';
import { loadProject, type Store } from './store';
import { setStateOverride } from './state-commands';
import {
  applyDocPatches,
  applyWithUndoCheck,
  baseProjectFiles,
  generateScreen,
  goldenDemoFiles,
  screenFile,
} from './test-utils';
import { findNode, nodePointer, walkNodes } from './tree';
import type { Command, JsonObject, StoreChange } from './types';

function homeScreen(): JsonObject {
  return {
    format: 'hmicraft.screen',
    formatVersion: 1,
    id: 'scr_home',
    name: 'Home',
    root: {
      id: 'n_root',
      type: 'group',
      name: 'root',
      children: [
        { id: 'n_a', type: 'rect', name: 'a', props: { x: 10, y: 20 } },
        {
          id: 'n_g',
          type: 'group',
          name: 'g',
          props: { x: 100 },
          children: [
            { id: 'n_c', type: 'rect', name: 'c' },
            {
              id: 'n_d',
              type: 'text',
              name: 'd',
              triggers: [
                {
                  on: 'click',
                  do: [{ action: 'setProperty', target: 'n_c', prop: 'x', value: 1 }],
                },
              ],
            },
          ],
        },
        { id: 'n_b', type: 'ellipse', name: 'b' },
      ],
    },
    stateGroups: [
      {
        id: 'sg_s',
        name: 's',
        initial: 'on',
        states: [{ name: 'on', overrides: [{ target: 'n_c', prop: 'x', value: 5 }] }],
      },
    ],
  };
}

function setup(): Store {
  return loadProject(baseProjectFiles([screenFile(homeScreen())])).store;
}

const root = (store: Store, docId = 'scr_home'): JsonObject => store.getDoc(docId)?.data ?? {};
const childIds = (store: Store, nodeId: string): string[] =>
  ((findNode(root(store), nodeId)?.node['children'] as JsonObject[] | undefined) ?? []).map((n) =>
    String(n['id']),
  );
const nodeOf = (store: Store, nodeId: string): JsonObject | undefined =>
  findNode(root(store), nodeId)?.node;

describe('04.2 ids and 02.5 names', () => {
  it('04.2 generated ids are a prefix plus 10 base62 characters; a seeded RNG repeats them', () => {
    const id = generateId('n', createSeededRng(1));
    expect(id).toMatch(/^n_[A-Za-z0-9]{10}$/);
    expect(generateId('n', createSeededRng(1))).toBe(id);
    expect(generateId('scr')).toMatch(/^scr_[A-Za-z0-9]{10}$/);
    expect(isValidId('scr_home', 'scr')).toBe(true);
    expect(isValidId('scr_home', 'cmp')).toBe(false);
    expect(isValidId('n_' + 'a'.repeat(33))).toBe(false);
  });

  it.each([
    ['Speed Gauge', 'speed-gauge'],
    ['speedGauge2', 'speed-gauge2'],
    ['  Côté / 1 ', 'c-t-1'],
    ['速度', 'untitled'],
    // Windows keeps these names for devices, whatever comes after the dot.
    ['AUX', 'aux-1'],
    ['Com1', 'com1-1'],
    ['Auxiliary', 'auxiliary'],
  ])('04.1 the file of "%s" is called %s', (name, file) => {
    expect(kebabCase(name)).toBe(file);
  });

  it('02.5 duplicate names get a numeric suffix', () => {
    const taken = new Set(['button', 'button_2', 'x_9']);
    expect(uniqueName('button', (n) => taken.has(n))).toBe('button_3');
    expect(uniqueName('button_2', (n) => taken.has(n))).toBe('button_3');
    expect(uniqueName('x_9', (n) => taken.has(n))).toBe('x_10');
    expect(uniqueName('free', (n) => taken.has(n))).toBe('free');
  });

  it('tree helpers find nodes and their pointers', () => {
    const store = setup();
    expect(nodePointer(root(store), 'n_d')).toBe('/root/children/1/children/1');
    const order: string[] = [];
    walkNodes(root(store), (n) => {
      order.push(String(n['id']));
    });
    expect(order).toEqual(['n_root', 'n_a', 'n_g', 'n_c', 'n_d', 'n_b']);
  });
});

describe('09.3 command library', () => {
  it('insertNode adds a node at an index and suffixes a duplicate name', () => {
    const store = setup();
    const change = store.apply(
      insertNode('scr_home', 'n_root', { id: 'n_new', type: 'rect', name: 'a' }, 1),
    );
    expect(change?.label).toBe('Add a');
    expect(childIds(store, 'n_root')).toEqual(['n_a', 'n_new', 'n_g', 'n_b']);
    expect(nodeOf(store, 'n_new')?.['name']).toBe('a_2');
    expect(change?.patches).toEqual([
      { docId: 'scr_home', op: 'add', path: '/root/children/1', value: nodeOf(store, 'n_new') },
    ]);
    expect(() =>
      store.apply(insertNode('scr_home', 'n_root', { id: 'n_a', type: 'rect', name: 'z' })),
    ).toThrow(/already used/);
    expect(() =>
      store.apply(insertNode('scr_home', 'n_a', { id: 'n_z', type: 'rect', name: 'z' })),
    ).toThrow(/cannot have children/);
    expect(() =>
      insertNode('scr_home', 'n_root', { id: 'bad', type: 'rect', name: 'z' }),
    ).toThrow();
  });

  it('removeNodes removes subtrees, once each', () => {
    const store = setup();
    const change = store.apply(removeNodes('scr_home', ['n_c', 'n_g', 'n_b']));
    expect(change?.label).toBe('Delete 2 nodes');
    expect(childIds(store, 'n_root')).toEqual(['n_a']);
    expect(() => store.apply(removeNodes('scr_home', ['n_root']))).toThrow(/root/);
    store.undo();
    expect(store.serialize('scr_home')).toBe(setup().serialize('scr_home'));
  });

  it('moveNodes reorders (index among the current children) and reparents with positions', () => {
    const store = setup();
    store.apply(moveNodes('scr_home', ['n_a'], 'n_root', 3));
    expect(childIds(store, 'n_root')).toEqual(['n_g', 'n_b', 'n_a']);
    store.apply(moveNodes('scr_home', ['n_b', 'n_a'], 'n_root', 0));
    expect(childIds(store, 'n_root')).toEqual(['n_b', 'n_a', 'n_g']);
    const change = store.apply(
      moveNodes('scr_home', ['n_a', 'n_b'], 'n_g', 1, { n_a: { x: 1, y: 2 } }),
    );
    expect(change?.label).toBe('Move 2 nodes');
    expect(childIds(store, 'n_g')).toEqual(['n_c', 'n_b', 'n_a', 'n_d']);
    expect(nodeOf(store, 'n_a')?.['props']).toEqual({ x: 1, y: 2 });
    expect(() => store.apply(moveNodes('scr_home', ['n_g'], 'n_g'))).toThrow(/into itself/);
    expect(store.apply(moveNodes('scr_home', ['n_c'], 'n_g', 0))).toBeNull();
  });

  it('setProps sets and removes props; removing the last prop removes props', () => {
    const store = setup();
    const change = store.apply(
      setProps('scr_home', [
        { nodeId: 'n_a', prop: 'x', value: undefined },
        { nodeId: 'n_a', prop: 'y', value: undefined },
        { nodeId: 'n_b', prop: 'fill', value: { $token: 'color.surface' } },
      ]),
    );
    expect(change?.label).toBe('Change props');
    expect(nodeOf(store, 'n_a')?.['props']).toBeUndefined();
    expect(nodeOf(store, 'n_b')?.['props']).toEqual({ fill: { $token: 'color.surface' } });
    expect(
      setProps('scr_home', [{ nodeId: 'n_a', prop: 'x', value: 1 }], { coalesceKey: 'k' })
        .coalesceKey,
    ).toBe('k');
  });

  it('renameNode validates identifiers and suffixes duplicates', () => {
    const store = setup();
    expect(() => renameNode('scr_home', 'n_a', '1bad')).toThrow(/not a valid node name/);
    expect(() => renameNode('scr_home', 'n_a', 'has space')).toThrow();
    store.apply(renameNode('scr_home', 'n_a', 'b'));
    expect(nodeOf(store, 'n_a')?.['name']).toBe('b_2');
    expect(store.apply(renameNode('scr_home', 'n_a', 'b_2'))).toBeNull();
  });

  it('setNodeEditorFlags sets and clears editor flags', () => {
    const store = setup();
    expect(
      store.apply(setNodeEditorFlags('scr_home', ['n_a', 'n_b'], { locked: true, color: 'red' }))
        ?.label,
    ).toBe('Lock 2 nodes');
    expect(nodeOf(store, 'n_a')?.['editor']).toEqual({ locked: true, color: 'red' });
    store.apply(setNodeEditorFlags('scr_home', ['n_a'], { locked: false, color: null }));
    expect(nodeOf(store, 'n_a')?.['editor']).toBeUndefined();
  });

  it('setDocField sets any field by JSON Pointer, creating parents', () => {
    const store = setup();
    store.apply(setDocField('scr_home', '/editor/guides', { x: [120], y: [] }));
    store.apply(setDocField('scr_home', '/editor/guides/x/-', 960));
    store.apply(setDocField('scr_home', '/designSize', [1280, 720]));
    expect(root(store)['editor']).toEqual({ guides: { x: [120, 960], y: [] } });
    expect(root(store)['designSize']).toEqual([1280, 720]);
    store.apply(setDocField('scr_home', '/editor/guides/x/0', undefined));
    expect(root(store)['editor']).toEqual({ guides: { x: [960], y: [] } });
    expect(store.apply(setDocField('scr_home', '/missing/deep', undefined))).toBeNull();
    expect(() => setDocField('scr_home', '', 1)).toThrow();
  });

  it('createDocument, renameDocument and deleteDocument check paths and ids', () => {
    const store = setup();
    const data = {
      format: 'hmicraft.component',
      formatVersion: 1,
      id: 'cmp_x',
      name: 'X',
      root: { id: 'n_root', type: 'group', name: 'root' },
    };
    expect(
      store.apply(createDocument({ kind: 'component', path: 'components/x.component.json', data }))
        ?.label,
    ).toBe('New component');
    expect(() =>
      store.apply(createDocument({ kind: 'component', path: 'components/y.component.json', data })),
    ).toThrow(/already used/);
    expect(() =>
      store.apply(
        createDocument({
          kind: 'component',
          path: 'screens/y.screen.json',
          data: { ...data, id: 'cmp_y' },
        }),
      ),
    ).toThrow(/not a valid path/);
    expect(() => store.apply(renameDocument('cmp_x', 'screens/home.screen.json'))).toThrow();
    store.apply(renameDocument('cmp_x', 'components/ui/x2.component.json', { name: 'X2' }));
    expect(store.getDoc('cmp_x')?.path).toBe('components/ui/x2.component.json');
    expect(store.getDoc('cmp_x')?.data['name']).toBe('X2');
    expect(store.apply(deleteDocument('cmp_x'))?.label).toBe('Delete X2');
    expect(store.getDoc('cmp_x')).toBeUndefined();
  });

  it('04.2 duplicateNodes assigns new ids and rewrites references inside the copy', () => {
    const store = setup();
    const cmd = duplicateNodes('scr_home', ['n_g', 'n_a'], {
      rng: createSeededRng(3),
      offset: { x: 10, y: 10 },
    });
    store.apply(cmd);
    expect(cmd.label).toBe('Duplicate 2 nodes');
    const [newA, newG] = cmd.result.newIds;
    expect(childIds(store, 'n_root')).toEqual(['n_a', newA, 'n_g', newG, 'n_b']);
    expect(nodeOf(store, newA ?? '')?.['name']).toBe('a_2');
    expect(nodeOf(store, newA ?? '')?.['props']).toEqual({ x: 20, y: 30 });
    const copy = nodeOf(store, newG ?? '');
    const [c2, d2] = (copy?.['children'] as JsonObject[]).map((n) => n);
    expect(c2?.['name']).toBe('c_2');
    expect(c2?.['id']).not.toBe('n_c');
    const action = ((d2?.['triggers'] as JsonObject[])[0]?.['do'] as JsonObject[])[0];
    expect(action?.['target']).toBe(c2?.['id']);
  });

  it('groupNodes wraps nodes at the topmost one; ungroupNodes takes them out again', () => {
    const store = setup();
    store.apply(setProps('scr_home', [{ nodeId: 'n_b', prop: 'x', value: 40 }]));
    const before = store.serialize('scr_home');
    const cmd = groupNodes('scr_home', ['n_b', 'n_a'], { rng: createSeededRng(9) });
    store.apply(cmd);
    const gid = cmd.result.groupId;
    expect(childIds(store, 'n_root')).toEqual(['n_g', gid]);
    expect(childIds(store, gid)).toEqual(['n_a', 'n_b']);
    expect(nodeOf(store, gid)).toMatchObject({ type: 'group', name: 'group', props: { x: 10 } });
    expect(nodeOf(store, 'n_a')?.['props']).toEqual({ y: 20 });
    expect(nodeOf(store, 'n_b')?.['props']).toEqual({ x: 30 });
    store.apply(ungroupNodes('scr_home', [gid]));
    expect(childIds(store, 'n_root')).toEqual(['n_g', 'n_a', 'n_b']);
    expect(nodeOf(store, 'n_a')?.['props']).toEqual({ x: 10, y: 20 });
    expect(nodeOf(store, 'n_b')?.['props']).toEqual({ x: 40 });
    expect(() => store.apply(ungroupNodes('scr_home', ['n_a']))).toThrow(/not an inner group/);
    expect(() => store.apply(groupNodes('scr_home', ['n_a', 'n_c']))).toThrow(/same parent/);
    expect(() => store.apply(groupNodes('scr_home', ['n_root']))).toThrow(/root/);
    store.undo();
    store.undo();
    expect(store.serialize('scr_home')).toBe(before);
  });

  it('duplicateDocument copies with new ids, rewritten node references and a free path', () => {
    const store = setup();
    const cmd = duplicateDocument('scr_home', { rng: createSeededRng(5) });
    store.apply(cmd);
    const copy = store.getDoc(cmd.result.docId);
    expect(copy?.path).toBe('screens/home-copy.screen.json');
    expect(copy?.data['name']).toBe('Home copy');
    expect(isValidId(cmd.result.docId, 'scr')).toBe(true);
    const rootCopy = copy?.data['root'] as JsonObject;
    expect(rootCopy['id']).not.toBe('n_root');
    const ids: string[] = [];
    walkNodes(copy?.data ?? {}, (n) => {
      ids.push(String(n['id']));
    });
    expect(ids.some((id) => ['n_a', 'n_c', 'n_g'].includes(id))).toBe(false);
    const sg = (copy?.data['stateGroups'] as JsonObject[])[0] as {
      states: { overrides: { target: string }[] }[];
    };
    expect(ids).toContain(sg.states[0]?.overrides[0]?.target);
    const again = duplicateDocument('scr_home', { rng: createSeededRng(6) });
    store.apply(again);
    expect(again.result.path).toBe('screens/home-copy-2.screen.json');
    expect(() => store.apply(duplicateDocument('tokens'))).toThrow(/cannot be duplicated/);
    expect(store.validate([cmd.result.docId]).filter((p) => p.severity === 'error')).toEqual([]);
  });
});

// ---- 100 random commands -----------------------------------------------------------------------

function pick<T>(rng: Rng, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)] as T;
}

interface NodeInfo {
  id: string;
  type: string;
  path: readonly (string | number)[];
}

function nodesOf(store: Store, docId: string): NodeInfo[] {
  const out: NodeInfo[] = [];
  walkNodes(store.getDoc(docId)?.data ?? {}, (n, loc) => {
    out.push({ id: String(n['id']), type: String(n['type']), path: loc.path });
  });
  return out;
}

function randomCommand(store: Store, rng: Rng, step: number): Command {
  const screens = store.listDocs('screen').map((d) => d.id);
  const docId = pick(rng, screens);
  const nodes = nodesOf(store, docId);
  const inner = nodes.filter((n) => n.path.length > 1);
  const groups = nodes.filter((n) => n.type === 'group');
  const kind = pick(rng, [
    'setProps',
    'setProps',
    'setProps',
    'drag',
    'insert',
    'remove',
    'move',
    'rename',
    'flags',
    'field',
    'duplicate',
    'group',
    'ungroup',
    'createDoc',
    'renameDoc',
    'deleteDoc',
    'duplicateDoc',
  ]);
  const someNode = (): NodeInfo => pick(rng, inner.length > 0 ? inner : nodes);
  switch (kind) {
    case 'setProps':
      return setProps(docId, [
        {
          nodeId: someNode().id,
          prop: pick(rng, ['x', 'y', 'opacity', 'rotation', 'width']),
          value: rng() < 0.15 ? undefined : Math.round(rng() * 1e5) / 100,
        },
      ]);
    case 'drag': {
      const id = someNode().id;
      return setProps(docId, [{ nodeId: id, prop: 'x', value: Math.round(rng() * 1000) }], {
        coalesceKey: `drag:${id}`,
      });
    }
    case 'insert':
      return insertNode(
        docId,
        pick(rng, groups).id,
        { id: generateId('n', rng), type: pick(rng, ['rect', 'text', 'group']), name: 'item' },
        Math.floor(rng() * 4),
      );
    case 'remove':
      return removeNodes(docId, [someNode().id]);
    case 'move': {
      const n = someNode();
      const target = pick(rng, groups);
      return moveNodes(
        docId,
        [n.id],
        target.id,
        Math.floor(rng() * 5),
        rng() < 0.5 ? { [n.id]: { x: step, y: 1 } } : undefined,
      );
    }
    case 'rename':
      return renameNode(docId, someNode().id, pick(rng, ['a', 'b', 'item', 'item_2', 'x_y']));
    case 'flags':
      return setNodeEditorFlags(docId, [someNode().id], {
        locked: rng() < 0.5,
        hidden: rng() < 0.5,
      });
    case 'field':
      return pick(rng, [
        setDocField(docId, '/editor/guides/x', [Math.round(rng() * 100)]),
        setDocField(docId, '/designSize', [1920, Math.round(rng() * 1000) + 1]),
        setDocField('strings:en-US', `/strings/k${step}`, `v${step}`),
      ]);
    case 'duplicate':
      return duplicateNodes(docId, [someNode().id], { rng });
    case 'group': {
      const siblings = nodes.filter((n) => n.path.length === 3);
      return groupNodes(
        docId,
        siblings.slice(0, 2).map((n) => n.id),
        { rng, boxes: {} },
      );
    }
    case 'ungroup':
      return ungroupNodes(
        docId,
        [pick(rng, groups.filter((g) => g.path.length > 1).concat(groups)).id],
        {},
      );
    case 'createDoc':
      return createDocument({
        kind: 'data',
        path: `data/d${step}.data.json`,
        data: {
          format: 'hmicraft.data',
          formatVersion: 1,
          id: `ds_s${step}`,
          name: `d${step}`,
          fields: {},
        },
      });
    case 'renameDoc':
      return renameDocument(docId, `screens/s${step}.screen.json`);
    case 'deleteDoc': {
      const data = store.listDocs('data');
      return data.length > 0 ? deleteDocument(pick(rng, data).id) : deleteDocument('strings:de-DE');
    }
    default:
      return duplicateDocument(docId, { rng });
  }
}

type Texts = Map<string, string>;

function texts(store: Store): Texts {
  return new Map(store.listDocs().map((d) => [`${d.id}@${d.path}`, store.serialize(d.id)]));
}

function plainDocs(store: Store): Map<string, JsonObject> {
  return new Map(
    store
      .listDocs()
      .map((d) => [
        d.id,
        structuredClone({ kind: d.kind, path: d.path, data: d.data }) as JsonObject,
      ]),
  );
}

describe('07.17 100 undo/redo steps round-trip exactly', () => {
  // Heavy: a longer timeout keeps full parallel runs on a loaded machine from timing out.
  it(
    'applies 100 random commands, undoes all of them, then redoes all of them',
    { timeout: 30_000 },
    () => {
      const rng = createSeededRng(20261210);
      const files = baseProjectFiles(
        [screenFile(generateScreen(40, rng, 'scr_home')), screenFile(homeScreen(), 'second')].map(
          (f, i) =>
            i === 5 ? { path: f.path, text: f.text.replace('"scr_home"', '"scr_second"') } : f,
        ),
      );
      const { store } = loadProject(files);
      const mirror = plainDocs(store);
      store.subscribe((c: StoreChange) => applyDocPatches(mirror, c.patches));
      const initial = texts(store);
      const initialData = plainDocs(store);

      let applied = 0;
      let attempts = 0;
      const verbs = new Set<string>();
      while (applied < 100 && attempts < 2000) {
        attempts++;
        if (rng() < 0.1) store.breakCoalescing();
        let cmd: Command;
        try {
          cmd = randomCommand(store, rng, attempts);
        } catch {
          continue;
        }
        try {
          if (store.apply(cmd) !== null) {
            applied++;
            verbs.add(cmd.label.split(' ')[0] ?? '');
          }
        } catch {
          // Invalid random arguments (e.g. moving a node into itself): the state is unchanged.
        }
        expect(mirror).toEqual(plainDocs(store));
      }
      expect(applied).toBe(100);
      // Every kind of command took part.
      expect([...verbs].sort()).toEqual([
        'Add',
        'Change',
        'Delete',
        'Duplicate',
        'Group',
        'Lock',
        'Move',
        'New',
        'Rename',
        'Ungroup',
        'Unlock',
      ]);
      const final = texts(store);
      const finalData = plainDocs(store);
      expect(final).not.toEqual(initial);

      let undos = 0;
      while (store.canUndo()) {
        store.undo();
        undos++;
      }
      expect(undos).toBeGreaterThan(50);
      expect(texts(store)).toEqual(initial);
      expect(deepEqual([...plainDocs(store)], [...initialData])).toBe(true);
      expect(mirror).toEqual(initialData);
      expect(store.dirtyDocs()).toEqual([]);

      while (store.canRedo()) store.redo();
      expect(texts(store)).toEqual(final);
      expect(deepEqual([...plainDocs(store)], [...finalData])).toBe(true);
      expect(mirror).toEqual(finalData);
    },
  );
});

describe('03.4 node removal and state overrides', () => {
  const overrides = (store: Store): string[] => {
    const groups = (store.getDoc('scr_home')?.data['stateGroups'] ?? []) as JsonObject[];
    return groups.flatMap((g) =>
      (g['states'] as JsonObject[]).flatMap((s) =>
        ((s['overrides'] ?? []) as JsonObject[]).map(
          (o) => `${String(s['name'])}:${String(o['target'])}.${String(o['prop'] ?? o['param'])}`,
        ),
      ),
    );
  };
  function golden(): Store {
    const store = loadProject(goldenDemoFiles()).store;
    store.apply(
      setStateOverride('scr_home', 'sg_speedMode', 'warning', 'n_gauge', { prop: 'opacity' }, 0.5),
    );
    store.breakCoalescing();
    return store;
  }

  it('03.4 deleting nodes removes the overrides of the whole subtree in the same undo entry', () => {
    const store = golden();
    expect(overrides(store)).toEqual(['warning:n_valueArc.color', 'warning:n_gauge.opacity']);
    applyWithUndoCheck(store, removeNodes('scr_home', ['n_gauge']));
    expect(overrides(store)).toEqual([]);
    expect(
      store
        .validate()
        .filter((p) => p.path.includes('/overrides/'))
        .map((p) => p.code),
    ).toEqual([]);
    store.undo();
    expect(overrides(store)).toEqual(['warning:n_valueArc.color', 'warning:n_gauge.opacity']);
  });

  it('03.4 ungrouping removes the group’s own overrides; its children keep theirs', () => {
    const store = golden();
    applyWithUndoCheck(store, ungroupNodes('scr_home', ['n_gauge']));
    expect(overrides(store)).toEqual(['warning:n_valueArc.color']);
  });
});
