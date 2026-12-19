/** P1 motion guides in the Inspector (07 § 7.6) and animation layers in the Timeline (07 § 7.8). */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ProjectSession } from '../project/session';
import { useEditor } from '../state/editor-store';
import { useTimeline } from '../state/timeline-store';
import { Inspector, type InspectorActions } from './Inspector';
import { TimelinePanel, type TimelineActions } from './TimelinePanel';

const DOC = 'scr_a';
const sources = {
  tokensFor: () => [],
  stringKeys: () => [],
  addStringKey: vi.fn(),
  checkBinding: () => [],
};

function open(data: Record<string, unknown>, selection: string[] = []) {
  const doc = { id: DOC, kind: 'screen', path: 'screens/a.screen.json', data };
  useEditor.setState({
    session: {
      store: {
        readOnly: false,
        getDoc: (id: string) => (id === DOC ? doc : undefined),
        listDocs: () => [doc],
      },
    } as unknown as ProjectSession,
    activeDocId: DOC,
    revision: 0,
    pinned: {},
    docViews: { [DOC]: { view: null, selection, scope: null } },
  });
}

afterEach(() => {
  cleanup();
  useTimeline.getState().reset();
  useEditor.setState({ session: null, activeDocId: null, docViews: {}, revision: 0 });
});

const rect = (id: string, props: Record<string, unknown> = {}) => ({
  id,
  type: 'rect',
  name: id.slice(2),
  props,
});

describe('07.6 Inspector: motion guide (02 § 2.6.1)', () => {
  function inspector(children: unknown[], selection: string[]) {
    open({ name: 'A', root: { id: 'n_root', type: 'group', name: 'root', children } }, selection);
    const actions = {
      setProps: vi.fn(),
      breakCoalescing: vi.fn(),
      componentParams: () => ({}),
      components: () => [],
      imageAssets: () => [],
      animateAlongGuide: vi.fn(),
      valueKindSources: () => sources,
    };
    render(<Inspector actions={actions as unknown as InspectorActions} />);
    return actions;
  }
  const section = () => screen.getByRole('region', { name: 'Motion guide' });

  it('offers the paths and shapes of the document, without the node itself', () => {
    const actions = inspector(
      [
        { id: 'n_route', type: 'path', name: 'route', props: { d: 'M0 0 H9' } },
        { id: 'n_label', type: 'text', name: 'label', props: { text: 'x' } },
        rect('n_car'),
        {
          id: 'n_g',
          type: 'group',
          name: 'g',
          children: [{ id: 'n_gauge', type: 'arc', name: 'gauge' }],
        },
      ],
      ['n_car'],
    );
    const pick = within(section()).getByLabelText('guide') as HTMLSelectElement;
    expect([...pick.options].map((o) => o.textContent)).toEqual([
      '(none)',
      'route (path)',
      'gauge (arc)',
    ]);
    // Without a guide the other fields would do nothing.
    expect(within(section()).queryByLabelText('guideProgress')).toBeNull();
    fireEvent.change(pick, { target: { value: 'n_gauge' } });
    expect(actions.setProps.mock.calls.at(-1)?.[1]).toEqual([
      { nodeId: 'n_car', prop: 'guide', value: 'n_gauge' },
    ]);
  });

  it('shows place, direction and offset of a guided node and animates it', () => {
    const actions = inspector(
      [
        { id: 'n_route', type: 'path', name: 'route', props: { d: 'M0 0 H9' } },
        rect('n_car', { guide: 'n_route', guideProgress: 0.25 }),
      ],
      ['n_car'],
    );
    const s = within(section());
    expect((s.getByLabelText('guideProgress') as HTMLInputElement).value).toBe('0.25');
    expect((s.getByLabelText('guideRotate') as HTMLInputElement).checked).toBe(true);
    expect(s.getByLabelText('guideOffset')).toBeTruthy();
    fireEvent.click(s.getByRole('button', { name: 'Animate along the guide' }));
    expect(actions.animateAlongGuide).toHaveBeenCalledWith(DOC, ['n_car']);
  });

  it('keeps a guide that is gone visible', () => {
    inspector([rect('n_car', { guide: 'n_old' })], ['n_car']);
    const pick = within(section()).getByLabelText('guide') as HTMLSelectElement;
    expect(pick.selectedOptions[0]?.textContent).toBe('n_old (missing)');
  });
});

describe('07.8 Timeline: animation layers (03 § 3.5)', () => {
  function timeline(animation: Record<string, unknown>, animationLayers?: unknown[]) {
    open({
      root: { id: 'n_root', type: 'group', name: 'root' },
      animations: [{ name: 'go', durationMs: 500, tracks: [], ...animation }],
      ...(animationLayers ? { animationLayers } : {}),
    });
    const actions = {
      setAnimationSettings: vi.fn(),
      addAnimationLayer: vi.fn(() => 'layer1'),
      setAnimationLayer: vi.fn(),
      renameAnimationLayer: vi.fn(),
      removeAnimationLayer: vi.fn(),
      moveAnimationLayer: vi.fn(),
      valueKindSources: () => sources,
      animatableProps: () => [],
      nodeLabel: (_d: string, id: string) => id,
    };
    render(<TimelinePanel actions={actions as unknown as TimelineActions} />);
    return actions;
  }
  const list = () => screen.getByRole('region', { name: 'Animation layers' });

  it('a document without layers explains them and can get one', () => {
    const actions = timeline({});
    expect(list().textContent).toContain('Layers let animations blend');
    expect(screen.queryByLabelText('Layer')).toBeNull();
    fireEvent.click(within(list()).getByRole('button', { name: 'New layer' }));
    expect(actions.addAnimationLayer).toHaveBeenCalledWith(DOC);
  });

  it('lists the top layer first, with blend, weight, order and name', () => {
    const actions = timeline({ layer: 'shake' }, [
      { name: 'sport', weight: { $bind: 'data.car.sport', smoothMs: 200 } },
      { name: 'shake', blend: 'add', weight: 0.5 },
    ]);
    const items = within(list()).getAllByRole('listitem');
    expect(items.map((li) => li.querySelector('.tl-layer-name')?.textContent)).toEqual([
      'shake',
      'sport',
    ]);
    expect(items[0]?.className).toBe('current');
    const [shake, sport] = items.map((li) => within(li));
    expect((shake!.getByLabelText('Weight') as HTMLInputElement).value).toBe('0.5');
    expect(sport!.getByText('data.car.sport ~200 ms')).toBeTruthy();
    fireEvent.change(sport!.getByLabelText('Blend'), { target: { value: 'add' } });
    expect(actions.setAnimationLayer).toHaveBeenLastCalledWith(DOC, 'sport', { blend: 'add' });
    fireEvent.click(sport!.getByRole('button', { name: 'Move sport up' }));
    expect(actions.moveAnimationLayer).toHaveBeenCalledWith(DOC, 'sport', 1);
    expect(
      (sport!.getByRole('button', { name: 'Move sport down' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.click(shake!.getByText('shake'));
    const name = shake!.getByLabelText('Name of layer shake');
    fireEvent.change(name, { target: { value: 'rattle' } });
    fireEvent.blur(name);
    expect(actions.renameAnimationLayer).toHaveBeenCalledWith(DOC, 'shake', 'rattle');
  });

  it('sets layer and fades of the animation', () => {
    const actions = timeline({ fadeOutMs: 120 }, [{ name: 'a' }, { name: 'b' }]);
    const settings = within(screen.getByRole('region', { name: 'Animation settings' }));
    const layer = settings.getByLabelText('Layer') as HTMLSelectElement;
    expect([...layer.options].map((o) => o.value)).toEqual(['(below all layers)', 'a', 'b']);
    fireEvent.change(layer, { target: { value: 'b' } });
    expect(actions.setAnimationSettings.mock.calls.at(-1)?.[2]).toEqual({ layer: 'b' });
    expect((settings.getByLabelText('Fade out') as HTMLInputElement).value).toBe('120');
    const fadeIn = settings.getByLabelText('Fade in');
    fireEvent.focus(fadeIn);
    fireEvent.change(fadeIn, { target: { value: '300' } });
    fireEvent.blur(fadeIn);
    expect(actions.setAnimationSettings.mock.calls.map((c) => c[2])).toContainEqual({
      fadeInMs: 300,
    });
  });
});
