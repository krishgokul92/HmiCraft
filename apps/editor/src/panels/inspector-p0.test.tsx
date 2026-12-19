/**
 * Inspector P0 fields (07 § 7.6): the Interaction section (`enabled`, `hitTest`, 02 § 2.6.1),
 * the image `nineSlice` with its slice preview (02 § 2.6.8), per-corner `cornerRadius` and
 * per-side `padding`, and the behavior props (02 § 2.7–2.8): the draggable `value`, bindable to
 * data for a two-way slider (02 § 2.8.2), and the scrollable `scrollX`/`scrollY`.
 */
import { parse } from '@hmicraft/expr';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ProjectSession } from '../project/session';
import { useEditor } from '../state/editor-store';
import { clampNineSlice, compactSides, defaultNineSlice, toVec4 } from '../ui/SidesField';
import { Inspector, type InspectorActions } from './Inspector';

const DOC = 'scr_a';

function setup(children: Record<string, unknown>[], selection: string[]) {
  const docs = [
    {
      id: DOC,
      kind: 'screen',
      path: 'screens/a.screen.json',
      data: { name: 'A', root: { id: 'n_root', type: 'group', name: 'root', children } },
    },
  ];
  const session = {
    store: {
      readOnly: false,
      getDoc: (id: string) => docs.find((d) => d.id === id),
      listDocs: (kind?: string) => docs.filter((d) => !kind || d.kind === kind),
    },
  } as unknown as ProjectSession;
  useEditor.setState({
    session,
    activeDocId: DOC,
    revision: 0,
    pinned: {},
    docViews: { [DOC]: { view: null, selection, scope: null } },
  });
  const actions = {
    setProps: vi.fn(),
    breakCoalescing: vi.fn(),
    renameNode: vi.fn(),
    setNodeField: vi.fn(),
    setParam: vi.fn(),
    openDoc: vi.fn(),
    componentParams: vi.fn(() => ({})),
    components: () => [],
    imageAssets: () => [{ id: 'ast_btn', label: 'images/button.png' }],
    imagePreview: vi.fn((id: string) =>
      id === 'ast_btn' ? { url: 'memory:///button.png', width: 120, height: 48 } : null,
    ),
    setBehavior: vi.fn(),
    exposeAsParam: vi.fn(),
    valueKindSources: () => ({
      tokensFor: () => [],
      stringKeys: () => [],
      addStringKey: vi.fn(),
      checkBinding: (source: string) => {
        const r = parse(source);
        return r.ok ? [] : [r.error.message];
      },
    }),
  };
  render(<Inspector actions={actions as unknown as InspectorActions} />);
  return actions;
}

afterEach(() => {
  cleanup();
  useEditor.setState({ session: null, activeDocId: null, docViews: {}, revision: 0 });
});

const lastEdit = (actions: ReturnType<typeof setup>) => actions.setProps.mock.calls.at(-1)!;
const section = (name: string) => screen.getByRole('heading', { name }).closest('section')!;

describe('07.6 Inspector: Interaction (02 § 2.6.1)', () => {
  it('switches enabled and hitTest, also for several nodes', () => {
    const actions = setup(
      [
        { id: 'n_dim', type: 'rect', name: 'dim' },
        { id: 'n_t', type: 'text', name: 't', props: { hitTest: 'always' } },
      ],
      ['n_dim'],
    );
    const box = section('Interaction');
    const enabled = within(box).getByLabelText('enabled') as HTMLInputElement;
    expect(enabled.checked).toBe(true);
    fireEvent.click(enabled);
    expect(lastEdit(actions).slice(0, 3)).toEqual([
      DOC,
      [{ nodeId: 'n_dim', prop: 'enabled', value: false }],
      'Change enabled',
    ]);
    const hit = within(box).getByLabelText('hitTest') as HTMLSelectElement;
    expect([...hit.options].map((o) => o.value)).toEqual(['auto', 'always', 'never']);
    expect(hit.value).toBe('auto');
    fireEvent.change(hit, { target: { value: 'never' } });
    expect(lastEdit(actions)[1]).toEqual([{ nodeId: 'n_dim', prop: 'hitTest', value: 'never' }]);
    cleanup();
    const both = setup(
      [
        { id: 'n_dim', type: 'rect', name: 'dim' },
        { id: 'n_t', type: 'text', name: 't', props: { hitTest: 'always' } },
      ],
      ['n_dim', 'n_t'],
    );
    const mixed = within(section('Interaction')).getByLabelText('hitTest') as HTMLSelectElement;
    expect(mixed.value).toBe('');
    fireEvent.change(mixed, { target: { value: 'never' } });
    expect(lastEdit(both)[1]).toEqual([
      { nodeId: 'n_dim', prop: 'hitTest', value: 'never' },
      { nodeId: 'n_t', prop: 'hitTest', value: 'never' },
    ]);
  });
});

describe('07.6 Inspector: image nineSlice (02 § 2.6.8)', () => {
  it('turns nine-slice on with insets from the image size, and off again', () => {
    const actions = setup(
      [{ id: 'n_img', type: 'image', name: 'img', props: { source: 'ast_btn' } }],
      ['n_img'],
    );
    const box = section('Image');
    const toggle = within(box).getByLabelText('nineSlice') as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    expect(within(box).getByText('off')).toBeTruthy();
    fireEvent.click(toggle);
    // A quarter of the shorter side (48 px).
    expect(lastEdit(actions)[1]).toEqual([{ nodeId: 'n_img', prop: 'nineSlice', value: 12 }]);
    expect(actions.imagePreview).toHaveBeenCalledWith('ast_btn');
  });

  it('edits per-side insets and previews the slices on the image', () => {
    const actions = setup(
      [
        {
          id: 'n_img',
          type: 'image',
          name: 'img',
          props: { source: 'ast_btn', nineSlice: [10, 20, 30, 40] },
        },
      ],
      ['n_img'],
    );
    const box = section('Image');
    expect((within(box).getByLabelText('nineSlice') as HTMLInputElement).checked).toBe(true);
    const right = within(box).getByLabelText('right') as HTMLInputElement;
    expect(right.value).toBe('20');
    fireEvent.focus(right);
    fireEvent.change(right, { target: { value: '25' } });
    fireEvent.blur(right);
    expect(lastEdit(actions)[1]).toEqual([
      { nodeId: 'n_img', prop: 'nineSlice', value: [10, 25, 30, 40] },
    ]);
    // The preview: the image scaled to fit, with the four lines at the insets.
    const preview = within(box).getByRole('img', { name: 'Nine-slice preview' });
    expect(preview.querySelector('image')?.getAttribute('href')).toBe('memory:///button.png');
    const left = preview.querySelector('[data-edge="left"]')!;
    const scale = Number(preview.getAttribute('width')) / 120;
    expect(Number(left.getAttribute('x1'))).toBeCloseTo(40 * scale);
    // One value for all sides, then off.
    fireEvent.click(within(box).getByRole('button', { name: 'One insets for every side' }));
    expect(lastEdit(actions)[1]).toEqual([{ nodeId: 'n_img', prop: 'nineSlice', value: 10 }]);
    fireEvent.click(within(box).getByLabelText('nineSlice'));
    expect(lastEdit(actions)[1]).toEqual([
      { nodeId: 'n_img', prop: 'nineSlice', value: undefined },
    ]);
  });

  it('keeps slices inside the image and the shorter form for equal sides', () => {
    expect(defaultNineSlice({ width: 120, height: 48 })).toBe(12);
    expect(defaultNineSlice(null)).toBe(8);
    expect(clampNineSlice([30, 100, 30, 100], { width: 120, height: 48 })).toEqual([
      30, 100, 18, 20,
    ]);
    expect(clampNineSlice([-3, 2.4, 5, 6], { width: 120, height: 48 })).toEqual([0, 2, 5, 6]);
    expect(compactSides([4, 4, 4, 4])).toBe(4);
    expect(compactSides([4, 4, 4, 5])).toEqual([4, 4, 4, 5]);
    expect(toVec4(3)).toEqual([3, 3, 3, 3]);
    expect(toVec4([1, 2])).toBeNull();
  });
});

describe('07.6 Inspector: per-corner radius and per-side padding', () => {
  it('splits cornerRadius into four corners and edits one', () => {
    const actions = setup(
      [{ id: 'n_r', type: 'rect', name: 'r', props: { cornerRadius: 8 } }],
      ['n_r'],
    );
    const box = section('Appearance');
    expect((within(box).getByLabelText('cornerRadius') as HTMLInputElement).value).toBe('8');
    fireEvent.click(within(box).getByRole('button', { name: 'cornerRadius per corner' }));
    const tl = within(box).getByLabelText('top-left') as HTMLInputElement;
    expect(tl.value).toBe('8');
    fireEvent.focus(tl);
    fireEvent.change(tl, { target: { value: '12' } });
    fireEvent.blur(tl);
    expect(lastEdit(actions)[1]).toEqual([
      { nodeId: 'n_r', prop: 'cornerRadius', value: [12, 8, 8, 8] },
    ]);
  });

  it('shows four corners for a [tl, tr, br, bl] value and joins them again', () => {
    const actions = setup(
      [{ id: 'n_r', type: 'rect', name: 'r', props: { cornerRadius: [4, 8, 12, 16] } }],
      ['n_r'],
    );
    const box = section('Appearance');
    expect(
      ['top-left', 'top-right', 'bottom-right', 'bottom-left'].map(
        (l) => (within(box).getByLabelText(l) as HTMLInputElement).value,
      ),
    ).toEqual(['4', '8', '12', '16']);
    fireEvent.click(within(box).getByRole('button', { name: 'One cornerRadius for every corner' }));
    expect(lastEdit(actions)[1]).toEqual([{ nodeId: 'n_r', prop: 'cornerRadius', value: 4 }]);
  });

  it('edits stack padding per side ([top, right, bottom, left])', () => {
    const actions = setup(
      [
        {
          id: 'n_s',
          type: 'group',
          name: 's',
          props: { layout: 'stack', padding: [8, 16, 8, 16] },
          children: [],
        },
      ],
      ['n_s'],
    );
    const box = section('Layout');
    const bottom = within(box).getByLabelText('bottom') as HTMLInputElement;
    fireEvent.focus(bottom);
    fireEvent.change(bottom, { target: { value: '24' } });
    fireEvent.blur(bottom);
    expect(lastEdit(actions)[1]).toEqual([
      { nodeId: 'n_s', prop: 'padding', value: [8, 16, 24, 16] },
    ]);
  });
});

describe('07.6 Inspector: behavior props (02 § 2.8)', () => {
  it('a draggable has a value field that can be bound to data (two-way slider)', () => {
    const actions = setup(
      [
        {
          id: 'n_knob',
          type: 'rect',
          name: 'knob',
          behaviors: { draggable: { mode: 'value', axis: 'x', min: 0, max: 100, step: 1 } },
        },
      ],
      ['n_knob'],
    );
    const props = screen.getByLabelText('Draggable props');
    const value = within(props).getByLabelText('value') as HTMLInputElement;
    fireEvent.focus(value);
    fireEvent.change(value, { target: { value: '40' } });
    fireEvent.blur(value);
    expect(lastEdit(actions)[1]).toEqual([{ nodeId: 'n_knob', prop: 'value', value: 40 }]);
    // Bind it: value-kind badge › Binding…
    fireEvent.click(within(props).getByTitle('literal value — click to change'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'ƒ Binding…' }));
    const expr = screen.getByRole('textbox', { name: 'Binding expression' });
    fireEvent.change(expr, { target: { value: 'data.settings.volume' } });
    fireEvent.keyDown(expr, { key: 'Enter' });
    expect(lastEdit(actions)[1]).toEqual([
      { nodeId: 'n_knob', prop: 'value', value: { $bind: 'data.settings.volume' } },
    ]);
  });

  it('a bound value shows its binding; a scrollable has scrollX and scrollY', () => {
    const actions = setup(
      [
        {
          id: 'n_knob',
          type: 'rect',
          name: 'knob',
          props: { value: { $bind: 'data.settings.volume' } },
          behaviors: { draggable: { mode: 'value' } },
        },
        {
          id: 'n_list',
          type: 'group',
          name: 'list',
          behaviors: { scrollable: { axis: 'y' } },
          children: [],
        },
      ],
      ['n_knob'],
    );
    expect(
      within(screen.getByLabelText('Draggable props')).getByText('data.settings.volume'),
    ).toBeTruthy();
    cleanup();
    const list = setup(
      [
        {
          id: 'n_list',
          type: 'group',
          name: 'list',
          behaviors: { scrollable: { axis: 'y' } },
          children: [],
        },
      ],
      ['n_list'],
    );
    const props = screen.getByLabelText('Scrollable props');
    const y = within(props).getByLabelText('scrollY') as HTMLInputElement;
    expect(within(props).getByLabelText('scrollX')).toBeTruthy();
    fireEvent.focus(y);
    fireEvent.change(y, { target: { value: '120' } });
    fireEvent.blur(y);
    expect(lastEdit(list)[1]).toEqual([{ nodeId: 'n_list', prop: 'scrollY', value: 120 }]);
    void actions;
  });

  it('shows no behavior props without the behavior', () => {
    setup([{ id: 'n_r', type: 'rect', name: 'r' }], ['n_r']);
    expect(screen.queryByLabelText('Draggable props')).toBeNull();
    expect(screen.queryByLabelText('value')).toBeNull();
  });
});
