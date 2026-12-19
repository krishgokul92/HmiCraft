/**
 * The State map (07 § 7.22) on the Drive Demo sample: what each scope draws, where it goes, and
 * what the Inspector says about a selection.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { buildStateMap, classifyDocument, loadProject, stateMapProblems } from '@hmicraft/model';

import { DRIVE_DEMO_FILES, DRIVE_DEMO_ROOT } from '../platform/drive-demo';
import type { ProjectSession } from '../project/session';
import { useEditor } from '../state/editor-store';
import { actionWords, timeWords } from './describe';
import { boundsOf, layoutDoc, layoutProject, type Box, type Measure, type Size } from './layout';
import { useStateMap } from './map-store';
import { docScene, projectScene, rulesWords } from './scene';
import { StateMapDetails } from './StateMapDetails';
import { StateMapView } from './StateMapView';

function demoStore() {
  const files = Object.entries(DRIVE_DEMO_FILES)
    .map(([p, text]) => ({ path: p.slice(DRIVE_DEMO_ROOT.length + 1), text }))
    .filter((f) => classifyDocument(f.path) !== null);
  return loadProject(files).store;
}

const store = demoStore();
const map = buildStateMap(store);
const problems = stateMapProblems(map);
const idOf = (name: string) => map.docs.find((d) => d.name === name)!.id;

/** Fixed sizes, as the tab's estimates would give. */
const measure: Measure = (id): Size => {
  if (id.startsWith('doc:')) return { w: 230, h: 140 };
  if (id.startsWith('data:')) return { w: 180, h: 44 };
  if (id.startsWith('g:') || id.startsWith('t:')) return { w: 230, h: 48, top: 40 };
  if (id.startsWith('r:')) return { w: 420, h: 36 };
  if (id.startsWith('s:')) return { w: 140, h: 46 };
  return { w: 230, h: 56 };
};

const overlap = (a: Box, b: Box) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe('state map words', () => {
  it('times, rule lists and actions', () => {
    expect([0, 250, 1000, 1500, 5000].map(timeWords)).toEqual([
      'instantly',
      '250 ms',
      '1 s',
      '1.5 s',
      '5 s',
    ]);
    expect([rulesWords([0]), rulesWords([3, 0, 1, 2]), rulesWords([0, 2])]).toEqual([
      'rule 1',
      'rules 1–4',
      'rules 1, 3',
    ]);
    const name = (id: string) => (id === 'cmp_stdToast' ? 'Toast' : id);
    expect(actionWords({ action: 'openOverlay', component: 'cmp_stdToast' }, name)).toBe(
      'open Toast',
    );
    expect(actionWords({ action: 'setData', path: 'data.a.b', op: 'toggle' }, name)).toBe(
      'flip data.a.b',
    );
    expect(
      actionWords(
        { action: 'setData', path: 'data.vehicle.gear', value: { $bind: 'event.state' } },
        name,
      ),
    ).toBe('write data.vehicle.gear = event.state');
    expect(
      actionWords({ action: 'setState', group: 'paint', state: 'red', target: 'n_viewport' }, name),
    ).toBe('set paint of n_viewport to red');
  });
});

describe('whole project scene of the Drive Demo', () => {
  const scene = projectScene(map, false);
  const card = (name: string) => scene.cards.find((c) => c.doc.name === name);
  const edge = (from: string, to: string) =>
    scene.edges.filter((e) => e.from.box === from && e.to.box === to);

  it('shows the screens and the 3D scene, not shared components', () => {
    for (const n of ['Settings', 'Shell', 'Home', 'Vehicle', 'Car', 'Now Playing', 'Toast'])
      expect(card(n), n).toBeDefined();
    expect(card('Button')).toBeUndefined();
    expect(projectScene(map, true).cards.some((c) => c.doc.name === 'Button')).toBe(true);
  });

  it('Shell writes the gear on enter; Home reads it in rules 1–4', () => {
    const [w] = edge(`doc:${idOf('Shell')}`, 'data:data.vehicle.gear');
    expect(w).toMatchObject({
      kind: 'write',
      label: 'on enter',
      from: { row: `g:${idOf('Shell')}#gear` },
    });
    const [r] = edge('data:data.vehicle.gear', `doc:${idOf('Home')}`);
    expect(r).toMatchObject({
      kind: 'read',
      label: 'rules 1–4',
      to: { row: `g:${idOf('Home')}#gear` },
    });
  });

  it('Vehicle sets the Car states; Shell opens the Toast', () => {
    const sets = edge(`doc:${idOf('Vehicle')}`, `doc:${idOf('Car')}`);
    expect(sets.map((e) => e.label).sort()).toEqual([
      'sets black',
      'sets blue',
      'sets green',
      'sets red',
      'sets silver',
      'sets view',
    ]);
    expect(edge(`doc:${idOf('Shell')}`, `doc:${idOf('Toast')}`)).toMatchObject([
      { kind: 'open', label: 'opens' },
    ]);
    expect(card('Vehicle')!.rows.map((r) => r.trigger?.cause)).toContain('cameraPresets · changed');
  });

  it('lays out without overlaps, each box right of what drives it', () => {
    const layout = layoutProject(scene, measure);
    const boxes = [...scene.cards.map((c) => c.id), ...scene.pills.map((p) => p.id)].map((id) => ({
      id,
      ...layout.pos.get(id)!,
      ...measure(id),
    }));
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++)
        expect(overlap(boxes[i]!, boxes[j]!), `${boxes[i]!.id} / ${boxes[j]!.id}`).toBe(false);
    const x = (id: string) => layout.pos.get(id)!.x;
    expect(x(`doc:${idOf('Settings')}`)).toBeLessThan(x('data:data.settings.speedSource'));
    expect(x('data:data.settings.speedSource')).toBeLessThan(x(`doc:${idOf('Shell')}`));
    expect(x(`doc:${idOf('Shell')}`)).toBeLessThan(x('data:data.vehicle.gear'));
    expect(x('data:data.vehicle.gear')).toBeLessThan(x(`doc:${idOf('Home')}`));
    // The same project gives the same picture.
    expect([...layoutProject(scene, measure).pos]).toEqual([...layout.pos]);
    expect(layout.bounds).toEqual(boundsOf(boxes));
  });
});

describe('one document scene', () => {
  it('Now Playing: the play button cycles playback both ways', () => {
    const [f] = docScene(map, idOf('Now Playing'), problems).frames;
    expect(f!.group.name).toBe('playback');
    expect(f!.arcs.map((a) => [a.from, a.to, a.labels])).toEqual([
      ['playing', 'paused', ['play · activated (cycles)']],
      ['paused', 'playing', ['play · activated (cycles)']],
    ]);
    expect(f!.states.map((s) => [s.state.name, s.start])).toEqual([
      ['playing', true],
      ['paused', false],
    ]);
  });

  it('Car: each paint is set from any state by Vehicle', () => {
    const paint = docScene(map, idOf('Car'), problems).frames.find(
      (f) => f.group.name === 'paint',
    )!;
    expect(paint.stubs.map((s) => [s.to, s.labels])).toEqual([
      ['red', ['Vehicle: swatch1 · click']],
      ['blue', ['Vehicle: swatch2 · click']],
      ['silver', ['Vehicle: swatch3 · click']],
      ['black', ['Vehicle: swatch4 · click']],
      ['green', ['Vehicle: swatch5 · click']],
    ]);
  });

  it('Shell: rules with otherwise, on-enter actions, and the same-rules note', () => {
    const scene = docScene(map, idOf('Shell'), problems);
    const [speed, gear] = scene.frames;
    expect(gear!.rules.map((r) => [r.index, r.state])).toEqual([
      [0, 'P'],
      [1, 'R'],
      [2, 'N'],
      [-1, 'D'],
    ]);
    expect(gear!.effects.map((e) => [e.state, e.lines])).toEqual([
      [null, ['write data.vehicle.gear = event.state']],
    ]);
    expect(speed!.effects.map((e) => [e.state, e.lines])).toEqual([['warning', ['open Toast']]]);
    // In the order the rules choose them: warning (rule 1), then normal (otherwise).
    expect(speed!.states.map((s) => s.state.name)).toEqual(['warning', 'normal']);
    expect(speed!.notes).toEqual(['Group "speedMode" has the same rules as Home › speedMode']);
    // Rules left of states, actions right of them; frames apart.
    const layout = layoutDoc(scene, measure);
    const at = (id: string) => layout.pos.get(id)!;
    expect(at(gear!.rules[0]!.id).x).toBeLessThan(at(gear!.states[0]!.id).x);
    expect(at(gear!.states[0]!.id).x).toBeLessThan(at(gear!.effects[0]!.id).x);
    const [a, b] = [...layout.frames.values()];
    expect(overlap(a!, b!)).toBe(false);
  });
});

describe('the State map tab and the Inspector', () => {
  beforeEach(() => {
    useEditor.setState({
      session: { store } as unknown as ProjectSession,
      revision: 1,
      activeDocId: idOf('Shell'),
      problems: [],
    });
    useStateMap.setState({
      scope: 'project',
      selected: null,
      views: {},
      docId: null,
      showAll: false,
    });
  });
  afterEach(() => cleanup());

  it('selecting a data value shows who writes and reads it', () => {
    render(
      <>
        <StateMapView />
        <div data-testid="inspector">
          <StateMapDetails />
        </div>
      </>,
    );
    fireEvent.click(screen.getByText('vehicle.gear'));
    const ins = within(screen.getByTestId('inspector'));
    expect(ins.getByText('data.vehicle.gear')).toBeTruthy();
    expect(ins.getByText('Shell: enters gear')).toBeTruthy();
    expect(ins.getByText('Home · gear')).toBeTruthy();
  });

  it('double-clicking a card shows that document; a state shows what sets it', () => {
    render(
      <>
        <StateMapView />
        <div data-testid="inspector">
          <StateMapDetails />
        </div>
      </>,
    );
    fireEvent.doubleClick(screen.getByText('Car', { selector: 'header' }));
    expect(useStateMap.getState()).toMatchObject({ scope: 'doc', docId: idOf('Car') });
    fireEvent.click(screen.getByText('red', { selector: 'b' }));
    const ins = within(screen.getByTestId('inspector'));
    expect(ins.getByText('Vehicle: swatch1 · click → paint = red')).toBeTruthy();
    // Back to the whole project.
    act(() => fireEvent.click(screen.getByRole('radio', { name: 'Whole project' })));
    expect(useStateMap.getState().scope).toBe('project');
  });
});
