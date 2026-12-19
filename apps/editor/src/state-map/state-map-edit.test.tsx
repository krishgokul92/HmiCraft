/**
 * Editing on the State map (07 § 7.22, stage 2): groups and states named in place, arrows and
 * their causes, rules, links across documents, deleting, F2, and boxes that keep their place.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  buildStateMap,
  classifyDocument,
  loadProject,
  removeState,
  removeStateGroup,
  renameState,
  renameStateGroup,
  setAutoElse,
  setAutoRules,
  setInitialState,
  type ProjectStore,
  type StateLink,
  type Store,
} from '@hmicraft/model';

import { DRIVE_DEMO_FILES, DRIVE_DEMO_ROOT } from '../platform/drive-demo';
import type { ProjectSession } from '../project/session';
import { useEditor } from '../state/editor-store';
import { layoutDoc, layoutProject, type Measure } from './layout';
import {
  addGroup,
  addRule,
  addStateTo,
  arcId,
  arrowItems,
  changeArrow,
  commitRename,
  deleteSelected,
  drawArrow,
  moveRule,
  readData,
  shareState,
  type StateMapActions,
} from './map-actions';
import { useStateMap } from './map-store';
import type { MapScene } from './model';
import { docScene, projectScene } from './scene';
import { StateMapView } from './StateMapView';

function demo(): Store {
  const files = Object.entries(DRIVE_DEMO_FILES)
    .map(([p, text]) => ({ path: p.slice(DRIVE_DEMO_ROOT.length + 1), text }))
    .filter((f) => classifyDocument(f.path) !== null);
  return loadProject(files).store;
}

/** The controller's map actions, on a plain store. */
function actionsFor(store: Store): StateMapActions {
  const apply = (cmd: Parameters<ProjectStore['apply']>[0]) => {
    store.apply(cmd);
    useEditor.getState().bump();
  };
  return {
    runMapEdit: (make) => {
      try {
        apply(make());
        return true;
      } catch {
        return false;
      }
    },
    readMapPlaces: () => Promise.resolve(null),
    writeMapPlaces: vi.fn(),
    renameState: (d, g, f, t) => apply(renameState(d, g, f, t)),
    renameStateGroup: (d, g, n) => apply(renameStateGroup(d, g, n)),
    removeState: (d, g, n) => apply(removeState(d, g, n)),
    removeStateGroup: (d, g) => apply(removeStateGroup(d, g)),
    setInitialState: (d, g, n) => apply(setInitialState(d, g, n)),
    setAutoRules: (d, g, r) => apply(setAutoRules(d, g, r)),
    setAutoElse: (d, g, s) => apply(setAutoElse(d, g, s)),
    setGroupDuration: vi.fn(),
    exprServices: () => null as never,
    triggerSources: () => ({
      screens: [],
      components: [],
      themes: [],
      locales: [],
      dataPaths: ['data.vehicle.speed'],
    }),
    componentEvents: () => [],
  };
}

let store: Store;
const map = () => buildStateMap(store);
const idOf = (name: string) => map().docs.find((d) => d.name === name)!.id;
const group = (doc: string, name: string) => map().groups.get(`${idOf(doc)}#${name}`)!;
const sel = () => useStateMap.getState().selected;

beforeEach(() => {
  store = demo();
  useEditor.setState({ session: { store } as unknown as ProjectSession, revision: 1 });
  useStateMap.setState({
    actions: actionsFor(store),
    selected: null,
    rename: null,
    focusRule: false,
    places: {},
    views: {},
    scope: 'doc',
    docId: null,
  });
});
afterEach(() => cleanup());

describe('groups and states', () => {
  it('a new group and a new state are named in place', () => {
    const np = idOf('Now Playing');
    addGroup(np);
    expect(useStateMap.getState().rename).toEqual({ group: `${np}#group` });
    commitRename(group('Now Playing', 'group'), undefined, 'art');
    expect(group('Now Playing', 'art').states.map((s) => s.name)).toEqual(['normal', 'active']);
    addStateTo(group('Now Playing', 'art'));
    expect(sel()).toEqual({ kind: 'state', group: `${np}#art`, state: 'state3' });
    commitRename(group('Now Playing', 'art'), 'state3', 'hidden');
    expect(group('Now Playing', 'art').states.map((s) => s.name)).toEqual([
      'normal',
      'active',
      'hidden',
    ]);
    // An unchanged or empty name keeps the old one.
    commitRename(group('Now Playing', 'art'), 'hidden', '  ');
    expect(group('Now Playing', 'art').states.at(-1)!.name).toBe('hidden');
  });

  it('Delete removes the selected state, rule or group; one state always stays', () => {
    const g = group('Now Playing', 'playback');
    useStateMap.getState().select({ kind: 'state', group: g.key, state: 'paused' });
    deleteSelected(map(), null);
    expect(group('Now Playing', 'playback').states.map((s) => s.name)).toEqual(['playing']);
    useStateMap.getState().select({ kind: 'state', group: g.key, state: 'playing' });
    deleteSelected(map(), null);
    expect(group('Now Playing', 'playback').states.map((s) => s.name)).toEqual(['playing']);
    useStateMap.getState().select({ kind: 'group', group: g.key });
    deleteSelected(map(), null);
    expect(map().groups.has(g.key)).toBe(false);
    store.undo();
    expect(map().groups.has(g.key)).toBe(true);
  });
});

describe('arrows', () => {
  it('drawn after 1 s, then changed to a click, a data change, and from any state', () => {
    const g = group('Now Playing', 'playback');
    drawArrow(g, 'paused', 'playing');
    expect(sel()).toEqual({ kind: 'edge', edge: arcId(g.key, 'paused', 'playing') });
    const scene = (): MapScene => ({
      scope: 'doc',
      docId: g.docId,
      scene: docScene(map(), g.docId, []),
    });
    const arc = () =>
      (scene().scene as ReturnType<typeof docScene>).frames[0]!.arcs.find(
        (a) => a.from === 'paused' && a.to === 'playing' && a.links.some((l) => !l.cycle),
      )!;
    expect(arc().labels).toContain('after 1 s');
    let [item] = arrowItems(
      map(),
      arc().links.filter((l) => !l.cycle),
    );
    expect(item!.spec).toMatchObject({
      from: 'paused',
      to: 'playing',
      cause: { kind: 'time', ms: 1000 },
    });

    changeArrow(item!, {
      ...item!.spec!,
      cause: { kind: 'pointer', nodeId: 'n_art', event: 'click' },
    });
    [item] = arrowItems(
      map(),
      arc().links.filter((l) => !l.cycle),
    );
    expect(item!.spec!.cause).toEqual({ kind: 'pointer', nodeId: 'n_art', event: 'click' });
    expect(arc().labels).toContain('art · click');

    changeArrow(item!, {
      ...item!.spec!,
      from: null,
      cause: { kind: 'data', path: 'data.vehicle.speed' },
    });
    const stub = docScene(map(), g.docId, []).frames[0]!.stubs.find((s) => s.to === 'playing')!;
    expect(stub.labels).toEqual(['vehicle.speed changes']);
    expect(sel()).toEqual({ kind: 'edge', edge: stub.id });

    // Delete removes the trigger; undo brings it back.
    deleteSelected(map(), scene());
    expect(docScene(map(), g.docId, []).frames[0]!.stubs).toEqual([]);
    store.undo();
    expect(docScene(map(), g.docId, []).frames[0]!.stubs).toHaveLength(1);
  });

  it('a timed arrow is drawn as the arrow, not also as on-enter actions', () => {
    const g = group('Now Playing', 'playback');
    drawArrow(g, 'paused', 'playing');
    expect(docScene(map(), g.docId, []).frames[0]!.effects).toEqual([]);
  });
});

describe('rules and links across documents', () => {
  it('a new rule waits as false; rules reorder', () => {
    const g = group('Shell', 'gear');
    addRule(g);
    expect(group('Shell', 'gear').rules.at(-1)).toMatchObject({ when: 'false', state: 'P' });
    expect(useStateMap.getState().focusRule).toBe(true);
    moveRule(group('Shell', 'gear'), 3, 0);
    expect(group('Shell', 'gear').rules.map((r) => r.when)[0]).toBe('false');
  });

  it('a group writes its state to a text value, not to a number', () => {
    const g = group('Now Playing', 'playback');
    shareState(map(), g, 'data.vehicle.speed');
    expect(map().links.some((l) => l.kind === 'write' && l.site === g.docId)).toBe(false);
    shareState(map(), g, 'data.vehicle.gear');
    const t = [...map().triggers.values()].find(
      (x) => x.docId === g.docId && x.on === 'stateEntered',
    );
    expect(t?.actions).toEqual([
      {
        action: 'setData',
        path: 'data.vehicle.gear',
        value: { $bind: 'event.state', fallback: 'playing' },
      },
    ]);
  });

  it('reacting to a value: a rule in an automatic group, a trigger in a manual one', () => {
    readData(map(), 'data.vehicle.gear', group('Shell', 'speedMode'));
    expect(group('Shell', 'speedMode').rules.at(-1)).toEqual(
      expect.objectContaining({ when: "data.vehicle.gear == 'P'", state: 'warning' }),
    );
    readData(map(), 'data.vehicle.speed', group('Now Playing', 'playback'));
    const set = map().links.find(
      (l): l is StateLink =>
        l.kind === 'state' && l.group === group('Now Playing', 'playback').key && !l.cycle,
    );
    expect(map().triggers.get(set!.trigger)?.cause).toBe('vehicle.speed changes');
  });
});

describe('moved boxes', () => {
  const measure: Measure = (id) =>
    id.startsWith('doc:')
      ? { w: 230, h: 140 }
      : id.startsWith('data:')
        ? { w: 180, h: 44 }
        : { w: 140, h: 46 };

  it('stay where they were put, in both scopes', () => {
    const scene = projectScene(map(), false);
    const id = `doc:${idOf('Home')}`;
    expect(layoutProject(scene, measure, { [`p:${id}`]: { x: -500, y: 40 } }).pos.get(id)).toEqual({
      x: -500,
      y: 40,
    });
    const np = idOf('Now Playing');
    const sid = `s:${np}#playback:paused`;
    const doc = docScene(map(), np, []);
    const layout = layoutDoc(doc, measure, { [sid]: { x: 300, y: 260 } });
    const frame = layout.frames.get(`f:${np}#playback`)!;
    expect(layout.pos.get(sid)).toEqual({ x: 300, y: frame.y + 260 });
    expect(frame.h).toBeGreaterThan(260 + 46);
  });

  it('are kept through the controller, and Arrange forgets them', async () => {
    vi.useFakeTimers();
    const write = useStateMap.getState().actions!.writeMapPlaces as ReturnType<typeof vi.fn>;
    useStateMap.getState().setPlace('p:doc:x', { x: 10.4, y: 20.6 });
    vi.advanceTimersByTime(500);
    expect(write).toHaveBeenLastCalledWith({
      format: 'hmicraft.stateMap',
      formatVersion: 1,
      places: { 'p:doc:x': { x: 10, y: 21 } },
    });
    useStateMap.getState().resetPlaces('p:');
    vi.advanceTimersByTime(500);
    expect(write).toHaveBeenLastCalledWith({
      format: 'hmicraft.stateMap',
      formatVersion: 1,
      places: {},
    });
    vi.useRealTimers();
  });
});

describe('the tab', () => {
  it('F2 names in place, Delete removes, double-click in a group adds a state', () => {
    const np = idOf('Now Playing');
    useStateMap.setState({ docId: np });
    render(<StateMapView />);
    const area = screen.getByLabelText('State map');
    act(() =>
      useStateMap.getState().select({ kind: 'state', group: `${np}#playback`, state: 'paused' }),
    );
    fireEvent.keyDown(area, { key: 'F2' });
    const input = screen.getByLabelText('Name') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'stopped' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(group('Now Playing', 'playback').states.map((s) => s.name)).toEqual([
      'playing',
      'stopped',
    ]);

    fireEvent.keyDown(area, { key: 'Delete' });
    expect(group('Now Playing', 'playback').states.map((s) => s.name)).toEqual(['playing']);

    const frame = document.querySelector(`[data-frame="${np}#playback"]`)!;
    fireEvent.doubleClick(frame);
    expect(group('Now Playing', 'playback').states.map((s) => s.name)).toEqual([
      'playing',
      'state2',
    ]);
    expect(screen.getByLabelText('Name')).toBeTruthy();
  });

  it('a read-only project shows no handles and ignores Delete', () => {
    const readOnly = Object.create(store) as Store;
    Object.defineProperty(readOnly, 'readOnly', { value: true });
    useEditor.setState({ session: { store: readOnly } as unknown as ProjectSession });
    const np = idOf('Now Playing');
    useStateMap.setState({ docId: np });
    render(<StateMapView />);
    expect(document.querySelector('[data-handle]')).toBeNull();
    act(() =>
      useStateMap.getState().select({ kind: 'state', group: `${np}#playback`, state: 'paused' }),
    );
    fireEvent.keyDown(screen.getByLabelText('State map'), { key: 'Delete' });
    expect(group('Now Playing', 'playback').states).toHaveLength(2);
  });
});
