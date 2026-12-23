/**
 * Inspector P1 layout and input (07 § 7.6): the grid track editors and stack-only props hidden
 * for grids (02 § 2.6.3), a grid child's cell placement (05 § 5.4.3), the pressable's swipe
 * toggle and the scrollable's snap settings (02 § 2.8.1, 02 § 2.8.3), and the canvas grid lines
 * (07 § 7.3).
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { gridFeedback } from '../canvas/grid-lines';
import type { ProjectSession } from '../project/session';
import { useEditor } from '../state/editor-store';
import { BehaviorsSection, snapFor, snapModeOf, withKey } from './BehaviorsSection';
import { layoutPropShown, parseTrackInput, trackList } from './GridSection';
import { Inspector, type InspectorActions } from './Inspector';

const DOC = 'scr_a';

function setup(selection: string[]) {
  const docs = [
    {
      id: DOC,
      kind: 'screen',
      path: 'screens/a.screen.json',
      data: {
        name: 'A',
        root: {
          id: 'n_root',
          type: 'group',
          name: 'root',
          children: [
            {
              id: 'n_grid',
              type: 'group',
              name: 'grid',
              props: { layout: 'grid', gridColumns: ['100', '1fr'] },
              children: [
                { id: 'n_a', type: 'rect', name: 'a', props: { gridColumn: 2 } },
                { id: 'n_b', type: 'rect', name: 'b' },
              ],
            },
            {
              id: 'n_bound',
              type: 'group',
              name: 'bound',
              props: { layout: 'grid', gridColumns: { $bind: "['1fr']" } },
            },
          ],
        },
      },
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
    imageAssets: () => [],
    setBehavior: vi.fn(),
    exposeAsParam: vi.fn(),
    valueKindSources: () => ({
      tokensFor: () => [],
      stringKeys: () => [],
      addStringKey: vi.fn(),
      checkBinding: () => [],
    }),
  };
  render(<Inspector actions={actions as unknown as InspectorActions} />);
  return { actions };
}

afterEach(() => {
  cleanup();
  useEditor.setState({ session: null, activeDocId: null, docViews: {}, revision: 0 });
});

describe('07.6 Inspector: grid layout (P1)', () => {
  it('edits the column and row tracks; stack-only props are hidden', () => {
    const { actions } = setup(['n_grid']);
    expect(screen.queryByLabelText('direction')).toBeNull();
    expect(screen.queryByLabelText('justifyContent')).toBeNull();
    expect(screen.getByLabelText('gap')).toBeTruthy();
    const columns = screen.getByRole('group', { name: 'Columns' });
    const second = within(columns).getByLabelText('Columns 2') as HTMLInputElement;
    expect(second.value).toBe('1fr');
    fireEvent.focus(second);
    fireEvent.change(second, { target: { value: '2 FR' } });
    fireEvent.blur(second);
    expect(actions.setProps).toHaveBeenLastCalledWith(
      DOC,
      [{ nodeId: 'n_grid', prop: 'gridColumns', value: ['100', '2fr'] }],
      'Change gridColumns',
      expect.any(String),
    );
    // An invalid track is not committed.
    fireEvent.focus(second);
    fireEvent.change(second, { target: { value: 'wide' } });
    expect(second.className).toContain('invalid');
    fireEvent.blur(second);
    expect(actions.setProps).toHaveBeenCalledTimes(1);
    fireEvent.click(within(columns).getByTitle('Remove columns 1'));
    expect(actions.setProps).toHaveBeenLastCalledWith(
      DOC,
      [{ nodeId: 'n_grid', prop: 'gridColumns', value: ['1fr'] }],
      'Change gridColumns',
      expect.any(String),
    );
    const rows = screen.getByRole('group', { name: 'Rows' });
    fireEvent.click(within(rows).getByRole('button', { name: '+' }));
    expect(actions.setProps).toHaveBeenLastCalledWith(
      DOC,
      [{ nodeId: 'n_grid', prop: 'gridRows', value: ['1fr'] }],
      'Change gridRows',
      expect.any(String),
    );
  });

  it('a bound track list shows as a field, not the editor', () => {
    setup(['n_bound']);
    expect(screen.queryByRole('group', { name: 'Columns' })).toBeNull();
    expect(screen.getByText("['1fr']")).toBeTruthy();
  });

  it('a grid child edits its cell: line (auto or a number) and spans', () => {
    const { actions } = setup(['n_a']);
    expect(screen.getByRole('heading', { name: 'Grid cell' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Layout child' })).toBeNull();
    const column = screen.getByLabelText('column') as HTMLInputElement;
    expect(column.value).toBe('2');
    fireEvent.click(screen.getByLabelText('column auto'));
    expect(actions.setProps).toHaveBeenLastCalledWith(
      DOC,
      [{ nodeId: 'n_a', prop: 'gridColumn', value: undefined }],
      'Change gridColumn',
      expect.any(String),
    );
    expect((screen.getByLabelText('row auto') as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByLabelText('row auto'));
    expect(actions.setProps).toHaveBeenLastCalledWith(
      DOC,
      [{ nodeId: 'n_a', prop: 'gridRow', value: 1 }],
      'Change gridRow',
      expect.any(String),
    );
    expect(screen.getByLabelText('gridColumnSpan')).toBeTruthy();
  });

  it('helpers: tracks typed by the user, lists, layout props', () => {
    expect(parseTrackInput(' 120px ')).toBe('120');
    expect(parseTrackInput('1 FR')).toBe('1fr');
    expect(parseTrackInput('Auto')).toBe('auto');
    expect(parseTrackInput('-1')).toBeNull();
    expect(trackList(undefined)).toEqual([]);
    expect(trackList(['1fr'])).toEqual(['1fr']);
    expect(trackList({ $bind: 'x' })).toBeNull();
    expect(layoutPropShown('direction', 'grid')).toBe(false);
    expect(layoutPropShown('gap', 'grid')).toBe(true);
    expect(layoutPropShown('direction', 'stack')).toBe(true);
  });
});

describe('07.6 Inspector: behaviors (P1 swipe, snap)', () => {
  const node = (behaviors: Record<string, unknown>) => ({
    id: 'n_x',
    type: 'rect',
    name: 'x',
    behaviors,
  });

  it('pressable: swipe is off unless set, and unchecking removes it', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <BehaviorsSection
        node={node({ pressable: { longPressMs: 500 } })}
        readOnly={false}
        onChange={onChange}
      />,
    );
    const swipe = screen.getByRole('checkbox', { name: 'Swipe (P1)' }) as HTMLInputElement;
    expect(swipe.checked).toBe(false);
    fireEvent.click(swipe);
    expect(onChange).toHaveBeenLastCalledWith('pressable', { longPressMs: 500, swipe: true });
    rerender(
      <BehaviorsSection
        node={node({ pressable: { longPressMs: 500, swipe: true } })}
        readOnly={false}
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getByRole('checkbox', { name: 'Swipe (P1)' }));
    expect(onChange).toHaveBeenLastCalledWith('pressable', { longPressMs: 500 });
  });

  it('draggable: a range below zero, and an empty field takes the number out', () => {
    const onChange = vi.fn();
    render(
      <BehaviorsSection
        node={node({ draggable: { mode: 'value', axis: 'x', min: 0, max: 1 } })}
        readOnly={false}
        onChange={onChange}
      />,
    );
    const type = (label: string, text: string) => {
      const field = screen.getByRole('spinbutton', { name: label });
      fireEvent.change(field, { target: { value: text } });
      fireEvent.blur(field);
    };
    type('Min', '-40');
    expect(onChange).toHaveBeenLastCalledWith('draggable', {
      mode: 'value',
      axis: 'x',
      min: -40,
      max: 1,
    });
    type('Max', '');
    expect(onChange).toHaveBeenLastCalledWith('draggable', { mode: 'value', axis: 'x', min: 0 });
  });

  it('scrollable: snap none, every n px, or children', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <BehaviorsSection
        node={node({ scrollable: { axis: 'y' } })}
        readOnly={false}
        onChange={onChange}
      />,
    );
    const snap = screen.getByLabelText('Snap') as HTMLSelectElement;
    expect(snap.value).toBe('none');
    fireEvent.change(snap, { target: { value: 'interval' } });
    expect(onChange).toHaveBeenLastCalledWith('scrollable', { axis: 'y', snap: { interval: 100 } });
    rerender(
      <BehaviorsSection
        node={node({ scrollable: { axis: 'y', snap: { interval: 100 } } })}
        readOnly={false}
        onChange={onChange}
      />,
    );
    const interval = screen.getByLabelText('Snap interval');
    onChange.mockClear();
    // One edit, when the field is left: not an interval of 6 px on the way to 64.
    fireEvent.change(interval, { target: { value: '6' } });
    fireEvent.change(interval, { target: { value: '64' } });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.blur(interval);
    expect(onChange.mock.calls).toEqual([['scrollable', { axis: 'y', snap: { interval: 64 } }]]);
    fireEvent.change(screen.getByLabelText('Snap'), { target: { value: 'none' } });
    expect(onChange).toHaveBeenLastCalledWith('scrollable', { axis: 'y' });
    expect(snapModeOf('children')).toBe('children');
    expect(snapFor('interval', { interval: 30 })).toEqual({ interval: 30 });
    expect(withKey({ a: 1 }, 'a', undefined)).toEqual({});
  });
});

describe('07.3 canvas grid lines (P1)', () => {
  it('draws track edges across the grid and shades the gaps', () => {
    const fb = gridFeedback({
      columns: [
        { start: 10, size: 90 },
        { start: 110, size: 90 },
      ],
      rows: [{ start: 10, size: 30 }],
    });
    expect(fb.lines).toEqual([
      { from: [10, 10], to: [10, 40] },
      { from: [100, 10], to: [100, 40] },
      { from: [110, 10], to: [110, 40] },
      { from: [200, 10], to: [200, 40] },
      { from: [10, 10], to: [200, 10] },
      { from: [10, 40], to: [200, 40] },
    ]);
    expect(fb.gaps).toEqual([[100, 10, 10, 30]]);
    expect(gridFeedback(null)).toEqual({ lines: [], gaps: [] });
    expect(gridFeedback({ columns: [{ start: 0, size: 10 }], rows: [] }).lines).toEqual([]);
  });
});
