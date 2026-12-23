/**
 * Paint editor (02 § 2.6.2; 07 § 7.6, § 7.16): solid ↔ linear/radial/conic gradients with stop
 * lists, in the Inspector (fills, text and arc colors) and for paint tokens, one undo entry per
 * committed change.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { JsonValue, ProjectStore } from '@hmicraft/model';
import { Inspector, type InspectorActions } from '../panels/Inspector';
import {
  TokenEditor,
  colorTokensFor,
  type TokenActions,
  type TokenDef,
} from '../panels/TokenEditor';
import type { ProjectSession } from '../project/session';
import * as M from '../shell/model-commands';
import { useEditor } from '../state/editor-store';
import { useTimeline } from '../state/timeline-store';
import {
  addStop,
  colorAt,
  dragGeometry,
  paintCss,
  removeStop,
  setStop,
  switchMode,
  type GradientValue,
} from './paint';
import { PaintField } from './PaintEditor';

afterEach(() => {
  cleanup();
  useEditor.setState({ session: null, activeDocId: null, docViews: {}, revision: 0 });
  useTimeline.getState().reset();
});

const LINEAR: GradientValue = {
  type: 'linear',
  angle: 90,
  stops: [
    { at: 0, color: '#FF0000FF' },
    { at: 1, color: '#0000FFFF' },
  ],
};

describe('02.6.2 paint helpers', () => {
  it('previews gradients with the renderer mapping (CSS)', () => {
    // 0 = left→right is CSS 90deg; 90 = top→bottom is CSS 180deg.
    expect(paintCss({ ...LINEAR, angle: 0 })).toBe(
      'linear-gradient(90deg, rgba(255, 0, 0, 1) 0%, rgba(0, 0, 255, 1) 100%)',
    );
    expect(paintCss({ type: 'linear', stops: LINEAR.stops })).toMatch(/^linear-gradient\(180deg/);
    expect(
      paintCss({ type: 'radial', center: [0.25, 0.5], radius: 0.5, stops: LINEAR.stops }),
    ).toBe('radial-gradient(50% 50% at 25% 50%, rgba(255, 0, 0, 1) 0%, rgba(0, 0, 255, 1) 100%)');
    expect(paintCss({ type: 'conic', startAngle: 45, stops: LINEAR.stops })).toMatch(
      /^conic-gradient\(from 45deg at 50% 50%/,
    );
    // Token stops show their resolved color; stops are drawn in position order.
    expect(
      paintCss(
        {
          type: 'linear',
          angle: 0,
          stops: [
            { at: 1, color: { $token: 'color.accent' } },
            { at: 0, color: '#00000000' },
          ],
        },
        (n) => (n === 'color.accent' ? '#3D8BFFFF' : undefined),
      ),
    ).toBe('linear-gradient(90deg, rgba(0, 0, 0, 0) 0%, rgba(61, 139, 255, 1) 100%)');
    expect(paintCss('#FF000080')).toBe('rgba(255, 0, 0, 0.502)');
  });

  it('switches between solid and the gradient types', () => {
    expect(switchMode('#FF0000FF', 'linear')).toEqual({
      type: 'linear',
      angle: 90,
      stops: [
        { at: 0, color: '#FF0000FF' },
        { at: 1, color: '#FF000000' },
      ],
    });
    const radial = switchMode(LINEAR, 'radial') as GradientValue;
    expect(radial).toEqual({
      type: 'radial',
      center: [0.5, 0.5],
      radius: 0.5,
      stops: LINEAR.stops,
    });
    expect(switchMode({ ...radial, center: [0.2, 0.3] }, 'conic')).toEqual({
      type: 'conic',
      center: [0.2, 0.3],
      startAngle: 0,
      stops: LINEAR.stops,
    });
    expect(switchMode(LINEAR, 'solid')).toBe('#FF0000FF');
    expect(
      switchMode(
        { ...LINEAR, stops: [{ at: 0, color: { $token: 'c.a' } }, LINEAR.stops[1]!] },
        'solid',
      ),
    ).toEqual({ $token: 'c.a' });
  });

  it('adds stops without changing the look, keeps two, and drags geometry', () => {
    expect(colorAt(LINEAR.stops, 0.5)).toBe('#800080FF');
    const added = addStop(LINEAR);
    expect(added.index).toBe(2);
    expect(added.gradient.stops[2]).toEqual({ at: 0.5, color: '#800080FF' });
    expect(addStop(added.gradient).gradient.stops[3]!.at).toBe(0.25);
    expect(removeStop(LINEAR, 0)).toBe(LINEAR);
    expect(removeStop(added.gradient, 0).stops).toHaveLength(2);
    expect(setStop(LINEAR, 1, { at: 1.4 }).stops[1]!.at).toBe(1);
    expect(dragGeometry(LINEAR, 1, 0.5, { width: 100, height: 100 }).angle).toBe(0);
    expect(dragGeometry(LINEAR, 0.5, 0, { width: 100, height: 100 }).angle).toBe(270);
    // True angles in a non-square box: the corner of a 2:1 box is at 26.57°.
    expect(dragGeometry(LINEAR, 1, 1, { width: 200, height: 100 }).angle).toBe(27);
    expect(
      dragGeometry({ type: 'radial', stops: LINEAR.stops }, 0.123, 0.9, { width: 1, height: 1 })
        .center,
    ).toEqual([0.12, 0.9]);
  });
});

describe('02.6.2 PaintField', () => {
  it('turns a solid color into a gradient and back, as committed edits', () => {
    const onChange = vi.fn();
    render(<PaintField label="fill" value="#FF0000FF" onChange={onChange} />);
    expect((screen.getByRole('textbox', { name: 'fill' }) as HTMLInputElement).value).toBe(
      '#FF0000FF',
    );
    fireEvent.change(screen.getByRole('combobox', { name: 'fill paint type' }), {
      target: { value: 'radial' },
    });
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'radial', center: [0.5, 0.5], radius: 0.5 }),
      true,
    );
    cleanup();
    render(<PaintField label="fill" value={LINEAR} onChange={onChange} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'fill paint type' }), {
      target: { value: 'solid' },
    });
    expect(onChange).toHaveBeenLastCalledWith('#FF0000FF', true);
  });

  it('edits the stop list: add, remove, position and color (literal or token)', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <PaintField
        label="fill"
        value={LINEAR}
        onChange={onChange}
        colorTokens={[{ name: 'color.accent', resolved: '#3D8BFFFF' }]}
      />,
    );
    const editor = screen.getByRole('group', { name: 'fill gradient editor' });
    expect(within(editor).getByRole('img', { name: 'fill preview' })).toBeTruthy();
    fireEvent.click(within(editor).getByRole('button', { name: '+ Stop' }));
    const added = onChange.mock.lastCall![0] as GradientValue;
    expect(added.stops).toHaveLength(3);
    expect(onChange.mock.lastCall![1]).toBe(true);
    rerender(
      <PaintField
        label="fill"
        value={added}
        onChange={onChange}
        colorTokens={[{ name: 'color.accent', resolved: '#3D8BFFFF' }]}
      />,
    );
    // Rows are listed by position: stop 3 (at 50%) sits between stops 1 and 2.
    const rows = within(screen.getByRole('list', { name: 'fill stops' })).getAllByRole('group');
    expect(rows.map((r) => r.getAttribute('aria-label'))).toEqual(['Stop 1', 'Stop 3', 'Stop 2']);
    const pos = screen.getByRole('textbox', { name: 'Stop 3 position' });
    fireEvent.change(pos, { target: { value: '30' } });
    fireEvent.blur(pos);
    expect((onChange.mock.lastCall![0] as GradientValue).stops[2]!.at).toBe(0.3);
    const hex = screen.getByRole('textbox', { name: 'Stop 1 hex' });
    fireEvent.change(hex, { target: { value: '#00FF00' } });
    fireEvent.blur(hex);
    expect((onChange.mock.lastCall![0] as GradientValue).stops[0]!.color).toBe('#00FF00FF');
    fireEvent.click(screen.getByRole('button', { name: 'Stop 2: use a token' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Stop 2 token' }), {
      target: { value: 'color.accent' },
    });
    expect((onChange.mock.lastCall![0] as GradientValue).stops[1]!.color).toEqual({
      $token: 'color.accent',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Remove stop 3' }));
    expect((onChange.mock.lastCall![0] as GradientValue).stops).toEqual(LINEAR.stops);
  });

  it('keeps two stops, and edits the angle / center / radius / start angle', () => {
    const onChange = vi.fn();
    render(<PaintField label="fill" value={LINEAR} onChange={onChange} />);
    expect(
      (screen.getByRole('button', { name: 'Remove stop 1' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    const angle = screen.getByRole('textbox', { name: 'angle' });
    fireEvent.focus(angle);
    fireEvent.change(angle, { target: { value: '45' } });
    fireEvent.blur(angle);
    expect(onChange).toHaveBeenLastCalledWith({ ...LINEAR, angle: 45 }, true);
    cleanup();
    render(
      <PaintField
        label="fill"
        value={{ type: 'conic', center: [0.5, 0.5], startAngle: 0, stops: LINEAR.stops }}
        onChange={onChange}
      />,
    );
    const start = screen.getByRole('textbox', { name: 'start angle' });
    fireEvent.focus(start);
    fireEvent.change(start, { target: { value: '90' } });
    fireEvent.blur(start);
    expect(onChange.mock.lastCall![0]).toMatchObject({ type: 'conic', startAngle: 90 });
    const cx = screen.getByRole('textbox', { name: 'center x' });
    fireEvent.focus(cx);
    fireEvent.change(cx, { target: { value: '0.25' } });
    fireEvent.blur(cx);
    expect(onChange.mock.lastCall![0]).toMatchObject({ center: [0.25, 0.5] });
  });
});

/** A state group `alert` (states `ok`, `over`) on the home screen, for recording tests. */
const ALERT_GROUP = {
  id: 'sg_alert',
  name: 'alert',
  initial: 'ok',
  states: [{ name: 'ok' }, { name: 'over' }],
};

function project(opts: { stateGroups?: unknown[]; animations?: unknown[] } = {}): ProjectStore {
  const files = [
    {
      path: 'project.hmc.json',
      text: JSON.stringify({
        format: 'hmicraft.project',
        formatVersion: 1,
        id: 'prj_t',
        name: 'T',
        startScreen: 'scr_home',
        locales: ['en-US'],
        defaultLocale: 'en-US',
        themes: ['day', 'night'],
        defaultTheme: 'day',
        deviceProfiles: [{ id: 'dev', name: 'D', width: 800, height: 600, class: 'desktop' }],
      }),
    },
    {
      path: 'themes/tokens.json',
      text: JSON.stringify({
        format: 'hmicraft.tokens',
        formatVersion: 1,
        tokens: {
          'color.accent': { type: 'color', value: '#3D8BFFFF' },
          'color.bg': { type: 'color', values: { day: '#FFFFFFFF', night: '#000000FF' } },
          'paint.hero': { type: 'paint', value: '#112233FF' },
        },
      }),
    },
    {
      path: 'screens/home.screen.json',
      text: JSON.stringify({
        format: 'hmicraft.screen',
        formatVersion: 1,
        id: 'scr_home',
        name: 'Home',
        designSize: [800, 600],
        root: {
          id: 'n_root',
          type: 'group',
          name: 'root',
          children: [
            { id: 'n_box', type: 'rect', name: 'box', props: { fill: '#FF0000FF' } },
            { id: 'n_label', type: 'text', name: 'label', props: { text: 'Hi' } },
          ],
        },
        ...(opts.stateGroups ? { stateGroups: opts.stateGroups } : {}),
        ...(opts.animations ? { animations: opts.animations } : {}),
      }),
    },
  ];
  return M.modelApi.loadProject(files).store;
}

function mountInspector(
  store: ProjectStore,
  selection: string[],
  pin?: { group: string; state: string },
) {
  store.subscribe(() => useEditor.getState().bump());
  act(() =>
    useEditor.setState({
      session: { store } as unknown as ProjectSession,
      activeDocId: 'scr_home',
      pinned: pin ? { scr_home: pin } : {},
      docViews: { scr_home: { view: null, selection, scope: null } },
    }),
  );
  const actions = {
    // Like the editor controller: while a state is pinned, edits are recorded into it.
    setProps: (
      docId: string,
      edits: readonly { nodeId: string; prop: string; value: unknown }[],
      label: string,
      key?: string,
    ) => {
      // Auto-key takes precedence: edits become keys at the playhead (07 § 7.8).
      const tl = useTimeline.getState();
      const animation = tl.autoKey ? (tl.animation[docId] ?? null) : null;
      if (animation !== null) {
        store.apply(
          M.recordAnimationKeys(
            docId,
            animation,
            tl.playhead[docId] ?? 0,
            edits.map((e) => ({ nodeId: e.nodeId, prop: e.prop, value: e.value as JsonValue })),
            key ? { coalesceKey: `key:${key}` } : {},
          ),
        );
        return;
      }
      const p = useEditor.getState().pinned[docId];
      if (p)
        store.apply(
          M.recordPropChanges(
            docId,
            'sg_alert',
            p.state,
            edits.map((e) => ({ nodeId: e.nodeId, prop: e.prop, value: e.value as JsonValue })),
            key ? { coalesceKey: `rec:${key}` } : {},
          ),
        );
      else store.apply(M.setProps(docId, edits, label, key));
    },
    breakCoalescing: () => store.breakCoalescing(),
    renameNode: vi.fn(),
    setBehavior: vi.fn(),
    exposeAsParam: vi.fn(),
    imageAssets: () => [],
    valueKindSources: () => ({
      tokensFor: (t: string) => M.tokensFor(store, t, 'day'),
      stringKeys: () => [],
      addStringKey: vi.fn(),
      checkBinding: () => [],
    }),
  };
  render(<Inspector actions={actions as unknown as InspectorActions} />);
}

const fillOf = (store: ProjectStore, id = 'n_box', prop = 'fill'): unknown =>
  (
    store.getDoc('scr_home')!.data as {
      root: { children: { id: string; props?: Record<string, unknown> }[] };
    }
  ).root.children.find((c) => c.id === id)?.props?.[prop];

describe('07.6 Inspector: gradient fills', () => {
  it('switches a fill to a linear gradient and edits it, one undo entry per committed change', () => {
    const store = project();
    mountInspector(store, ['n_box']);
    expect(screen.queryByText('gradient')).toBeNull();
    const before = store.history().applied;
    fireEvent.change(screen.getByRole('combobox', { name: 'fill paint type' }), {
      target: { value: 'linear' },
    });
    expect(fillOf(store)).toEqual({
      type: 'linear',
      angle: 90,
      stops: [
        { at: 0, color: '#FF0000FF' },
        { at: 1, color: '#FF000000' },
      ],
    });
    expect(store.history().applied).toBe(before + 1);
    // A color-picker gesture: many live updates, one entry.
    const picker = screen.getByLabelText('Stop 2 color');
    fireEvent.change(picker, { target: { value: '#00ff00' } });
    fireEvent.change(picker, { target: { value: '#0000ff' } });
    fireEvent.blur(picker);
    expect((fillOf(store) as GradientValue).stops[1]!.color).toBe('#0000FF00');
    expect(store.history().applied).toBe(before + 2);
    fireEvent.click(screen.getByRole('button', { name: '+ Stop' }));
    expect((fillOf(store) as GradientValue).stops).toHaveLength(3);
    expect(store.history().applied).toBe(before + 3);
    // Stop colors may be color tokens.
    fireEvent.click(screen.getByRole('button', { name: 'Stop 1: use a token' }));
    const tokenSelect = screen.getByRole('combobox', { name: 'Stop 1 token' });
    expect(within(tokenSelect).queryByText(/paint\.hero/)).toBeNull();
    fireEvent.change(tokenSelect, { target: { value: 'color.accent' } });
    expect((fillOf(store) as GradientValue).stops[0]!.color).toEqual({ $token: 'color.accent' });
    expect(store.history().applied).toBe(before + 4);
    act(() => store.undo());
    expect((fillOf(store) as GradientValue).stops[0]!.color).toBe('#FF0000FF');
  });

  it('edits text colors (paint) the same way', () => {
    const store = project();
    mountInspector(store, ['n_label']);
    fireEvent.change(screen.getByRole('combobox', { name: 'color paint type' }), {
      target: { value: 'conic' },
    });
    expect(fillOf(store, 'n_label', 'color')).toMatchObject({ type: 'conic', startAngle: 0 });
    expect(screen.getByRole('group', { name: 'color gradient editor' })).toBeTruthy();
  });

  it('records gradient edits into a pinned state, each edit building on the last (07 § 7.5)', () => {
    const store = project({ stateGroups: [ALERT_GROUP] });
    mountInspector(store, ['n_box'], { group: 'alert', state: 'over' });
    const recorded = (): unknown =>
      (
        store.getDoc('scr_home')!.data.stateGroups as {
          states: { overrides?: { target: string; prop?: string; value: unknown }[] }[];
        }[]
      )[0]!.states[1]!.overrides?.find((o) => o.target === 'n_box' && o.prop === 'fill')?.value;
    const hex = (name: string, value: string) => {
      const box = screen.getByRole('textbox', { name });
      fireEvent.change(box, { target: { value } });
      fireEvent.blur(box);
    };

    // Switching the type records a gradient; the editor then shows the state's gradient.
    fireEvent.change(screen.getByRole('combobox', { name: 'fill paint type' }), {
      target: { value: 'linear' },
    });
    expect(recorded()).toMatchObject({ type: 'linear' });
    expect(screen.getByRole('group', { name: 'fill gradient editor' })).toBeTruthy();
    // Two stop edits and an angle edit: all of them stay.
    hex('Stop 1 hex', '#00FF00FF');
    hex('Stop 2 hex', '#0000FFFF');
    const angle = screen.getByRole('textbox', { name: 'angle' });
    fireEvent.focus(angle);
    fireEvent.change(angle, { target: { value: '0' } });
    fireEvent.blur(angle);
    expect(recorded()).toEqual({
      type: 'linear',
      angle: 0,
      stops: [
        { at: 0, color: '#00FF00FF' },
        { at: 1, color: '#0000FFFF' },
      ],
    });
    // The base design is untouched.
    expect(fillOf(store)).toBe('#FF0000FF');

    // The reset button takes the change out of the state; the base value shows again.
    fireEvent.click(screen.getByRole('button', { name: 'Remove fill from state over' }));
    expect(recorded()).toBeUndefined();
    expect(screen.queryByRole('group', { name: 'fill gradient editor' })).toBeNull();
    expect(screen.getByRole('combobox', { name: 'fill paint type' })).toHaveProperty(
      'value',
      'solid',
    );
  });

  it('shows the base design again once no state is pinned', () => {
    const store = project({
      stateGroups: [
        {
          ...ALERT_GROUP,
          states: [
            { name: 'ok' },
            {
              name: 'over',
              overrides: [{ target: 'n_box', prop: 'fill', value: { ...LINEAR } }],
            },
          ],
        },
      ],
    });
    mountInspector(store, ['n_box'], { group: 'alert', state: 'over' });
    expect(screen.getByRole('group', { name: 'fill gradient editor' })).toBeTruthy();
    act(() => useEditor.getState().setPinned('scr_home', { group: 'alert', state: 'ok' }));
    expect(screen.queryByRole('group', { name: 'fill gradient editor' })).toBeNull();
    act(() => useEditor.getState().setPinned('scr_home', null));
    expect(screen.queryByRole('group', { name: 'fill gradient editor' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Reset fill to default' })).toBeTruthy();
  });

  it('with auto-key, edits a gradient key at the playhead step by step (07 § 7.8)', () => {
    const store = project({ animations: [{ name: 'intro', durationMs: 1000, tracks: [] }] });
    act(() =>
      useTimeline.setState({
        autoKey: true,
        animation: { scr_home: 'intro' },
        playhead: { scr_home: 600 },
      }),
    );
    mountInspector(store, ['n_box']);
    const keys = () =>
      (
        store.getDoc('scr_home')!.data.animations as {
          tracks: { target: string; prop: string; keys: { t: number; v: unknown }[] }[];
        }[]
      )[0]!.tracks.find((t) => t.target === 'n_box' && t.prop === 'fill')?.keys;
    const hex = (name: string, value: string) => {
      const box = screen.getByRole('textbox', { name });
      fireEvent.change(box, { target: { value } });
      fireEvent.blur(box);
    };

    fireEvent.change(screen.getByRole('combobox', { name: 'fill paint type' }), {
      target: { value: 'linear' },
    });
    expect(screen.getByRole('group', { name: 'fill gradient editor' })).toBeTruthy();
    hex('Stop 1 hex', '#00FF00FF');
    hex('Stop 2 hex', '#0000FFFF');
    expect(keys()).toEqual([
      {
        t: 600,
        v: {
          type: 'linear',
          angle: 90,
          stops: [
            { at: 0, color: '#00FF00FF' },
            { at: 1, color: '#0000FFFF' },
          ],
        },
      },
    ]);
    expect(fillOf(store)).toBe('#FF0000FF');

    // Away from the key (no canvas in this test) the field shows the design's value.
    act(() => useTimeline.getState().setPlayhead('scr_home', 0));
    expect(screen.queryByRole('group', { name: 'fill gradient editor' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Remove fill key/ })).toBeNull();
    act(() => useTimeline.getState().setPlayhead('scr_home', 600));
    expect(screen.getByRole('group', { name: 'fill gradient editor' })).toBeTruthy();
    // The reset button removes the key at the playhead.
    fireEvent.click(screen.getByRole('button', { name: 'Remove fill key at 600 ms' }));
    expect(keys()).toBeUndefined();
  });

  it('keeps strokes (color props) as plain colors', () => {
    const store = project();
    mountInspector(store, ['n_box']);
    expect(screen.queryByRole('combobox', { name: 'stroke paint type' })).toBeNull();
  });
});

describe('07.16 token editor: gradient paint tokens', () => {
  it('edits a paint token in a dialog with color-token stops, one undo entry per change', () => {
    const store = project();
    store.subscribe(() => useEditor.getState().bump());
    act(() => useEditor.setState({ session: { store } as unknown as ProjectSession }));
    const tokens = () =>
      (store.getDoc('tokens')!.data as unknown as { tokens: Record<string, TokenDef> }).tokens;
    const actions: TokenActions = {
      tokensDoc: () => ({ tokens: tokens() }),
      themes: () => ['day', 'night'],
      setTokenValue: (name, theme, value, coalesceKey) =>
        store.apply(
          M.setTokenValue(
            name,
            theme,
            value as JsonValue | undefined,
            coalesceKey === undefined ? {} : { coalesceKey },
          ),
        ),
      breakCoalescing: () => store.breakCoalescing(),
      addToken: vi.fn(),
      renameToken: vi.fn(),
      deleteToken: vi.fn(),
      tokenUsers: () => [],
      tokenUsages: () => [],
      revealProblem: vi.fn(),
    };
    render(<TokenEditor actions={actions} />);
    expect(screen.queryByRole('button', { name: /Edit paint: color\.accent/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Edit paint: paint.hero — night' }));
    const dialog = screen.getByRole('dialog', { name: 'paint.hero — night' });
    const before = store.history().applied;
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'paint paint type' }), {
      target: { value: 'linear' },
    });
    expect(tokens()['paint.hero']!.values?.['night']).toEqual({
      type: 'linear',
      angle: 90,
      stops: [
        { at: 0, color: '#112233FF' },
        { at: 1, color: '#11223300' },
      ],
    });
    expect(store.history().applied).toBe(before + 1);
    const angle = within(dialog).getByRole('textbox', { name: 'angle' });
    fireEvent.focus(angle);
    fireEvent.change(angle, { target: { value: '0' } });
    fireEvent.blur(angle);
    expect(tokens()['paint.hero']!.values?.['night']).toMatchObject({ angle: 0 });
    expect(store.history().applied).toBe(before + 2);
    // Stop tokens resolve in the edited theme.
    expect(colorTokensFor(tokens(), 'night', ['day', 'night'])).toEqual([
      { name: 'color.accent', resolved: '#3D8BFFFF' },
      { name: 'color.bg', resolved: '#000000FF' },
    ]);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
