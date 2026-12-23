/**
 * The binding editor of the value-kind badge (07 § 7.6). "Smooth (ms)" sets P1 `smoothMs` (02 §
 * 2.3, 05 § 5.2) and "Without a value" the `fallback`, worked out from the expression. Re-applying
 * a binding from the badge or from a binding preset keeps every field the binding had instead of
 * rewriting it as `{ $bind, fallback }`. Binding overrides of states get the smoothing in the
 * States panel.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { parse } from '@hmicraft/expr';
import type { JsonValue, ProjectStore } from '@hmicraft/model';
import { StatesPanel, type StatesActions } from '../panels/StatesPanel';
import type { ProjectSession } from '../project/session';
import * as M from '../shell/model-commands';
import { useEditor } from '../state/editor-store';
import {
  ValueKindBadge,
  parseFallback,
  parseSmooth,
  placePopup,
  rebind,
  smoothOf,
  type ValueKindSources,
} from './value-kind';

afterEach(() => {
  cleanup();
  useEditor.setState({ session: null, activeDocId: null });
});

const sources: ValueKindSources = {
  checkBinding: (source) => {
    const r = parse(source);
    return r.ok ? [] : [r.error.message];
  },
  tokensFor: () => [],
  stringKeys: () => [],
  addStringKey: () => true,
  stateGroups: () => [{ name: 'mode', states: ['a', 'b'] }],
};

const SMOOTHED = { $bind: 'data.vehicle.speed', fallback: 0, smoothMs: 150 };

function badge(
  value: unknown,
  extra: Partial<Omit<Parameters<typeof ValueKindBadge>[0], 'value' | 'onSet'>> = {},
) {
  const onSet = vi.fn();
  render(
    <ValueKindBadge
      value={value}
      propType="number"
      displayed={0}
      sources={sources}
      onSet={onSet}
      {...extra}
    />,
  );
  return onSet;
}

function openBindingEditor(kind: string) {
  fireEvent.click(screen.getByTitle(`${kind} value — click to change`));
  fireEvent.click(screen.getByRole('menuitem', { name: 'ƒ Binding…' }));
}

const exprBox = () => screen.getByRole('textbox', { name: 'Binding expression' });
const smoothBox = () => screen.getByRole('spinbutton', { name: 'Smooth (ms)' }) as HTMLInputElement;
const noValueBox = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Without a value' });
const type = (box: HTMLElement, value: string) => fireEvent.change(box, { target: { value } });

describe('02.3 rebind keeps binding fields', () => {
  it('replaces only the expression of a binding', () => {
    expect(rebind(SMOOTHED, 5, 'round(data.vehicle.speed)')).toEqual({
      $bind: 'round(data.vehicle.speed)',
      fallback: 0,
      smoothMs: 150,
    });
    // Fields this editor does not know about survive too.
    expect(rebind({ $bind: 'a', future: [1] }, 0, 'b')).toEqual({ $bind: 'b', future: [1] });
  });

  it('keeps a literal as the fallback, and sets or removes smoothMs on request', () => {
    expect(rebind(12, 3, 'x')).toEqual({ $bind: 'x', fallback: 12 });
    expect(rebind(undefined, 3, 'x')).toEqual({ $bind: 'x', fallback: 3 });
    expect(rebind({ $token: 'radius.m' }, 12, 'x')).toEqual({ $bind: 'x' });
    expect(rebind(12, 3, 'x', { smoothMs: 200 })).toEqual({
      $bind: 'x',
      fallback: 12,
      smoothMs: 200,
    });
    expect(rebind(SMOOTHED, 0, 'y', { smoothMs: null })).toEqual({ $bind: 'y', fallback: 0 });
    expect(smoothOf(SMOOTHED)).toBe(150);
    expect(smoothOf(150)).toBeUndefined();
    expect(parseSmooth('')).toBeNull();
    expect(parseSmooth('0')).toBeNull();
    expect(parseSmooth(' 80 ')).toBe(80);
    expect(parseSmooth('-1')).toBe('invalid');
    expect(parseSmooth('fast')).toBe('invalid');
  });
});

describe('07.6 binding editor: Smooth (ms)', () => {
  it('re-editing the expression keeps fallback and smoothMs (no silent data loss)', () => {
    const onSet = badge(SMOOTHED);
    openBindingEditor('binding');
    expect((exprBox() as HTMLInputElement).value).toBe('data.vehicle.speed');
    expect(smoothBox().value).toBe('150');
    fireEvent.change(exprBox(), { target: { value: 'data.vehicle.speed * 2' } });
    fireEvent.keyDown(exprBox(), { key: 'Enter' });
    expect(onSet).toHaveBeenCalledWith({
      $bind: 'data.vehicle.speed * 2',
      fallback: 0,
      smoothMs: 150,
    });
  });

  it('sets, changes and removes smoothMs from the field', () => {
    const onSet = badge(42);
    openBindingEditor('literal');
    expect(smoothBox().value).toBe('');
    fireEvent.change(exprBox(), { target: { value: 'data.a' } });
    fireEvent.change(smoothBox(), { target: { value: '120' } });
    fireEvent.keyDown(smoothBox(), { key: 'Enter' });
    expect(onSet).toHaveBeenLastCalledWith({ $bind: 'data.a', fallback: 42, smoothMs: 120 });
    cleanup();

    const onSet2 = badge(SMOOTHED);
    openBindingEditor('binding');
    fireEvent.change(smoothBox(), { target: { value: '' } });
    fireEvent.keyDown(exprBox(), { key: 'Enter' });
    expect(onSet2).toHaveBeenLastCalledWith({ $bind: 'data.vehicle.speed', fallback: 0 });
  });

  it('refuses a negative smoothing time', () => {
    const onSet = badge(SMOOTHED);
    openBindingEditor('binding');
    fireEvent.change(smoothBox(), { target: { value: '-5' } });
    fireEvent.keyDown(exprBox(), { key: 'Enter' });
    expect(onSet).not.toHaveBeenCalled();
    expect(screen.getByText(/Smooth must be a number of milliseconds/)).toBeTruthy();
  });

  it('hides the field where smoothing has no effect, unless the binding already has it', () => {
    badge({ $bind: 'param.x' }, { smoothable: false });
    openBindingEditor('binding');
    expect(screen.queryByRole('spinbutton', { name: 'Smooth (ms)' })).toBeNull();
    cleanup();
    badge(SMOOTHED, { smoothable: false });
    openBindingEditor('binding');
    expect(smoothBox().value).toBe('150');
  });

  it('a binding preset applied over a smoothed binding keeps smoothMs and the fallback', () => {
    const onSet = badge(SMOOTHED);
    fireEvent.click(screen.getByTitle('binding value — click to change'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'ƒ Map range…' }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(onSet).toHaveBeenCalledWith({
      $bind: 'mapRange(data.vehicle.speed, 0, 100, 0, 1, true)',
      fallback: 0,
      smoothMs: 150,
    });
  });
});

describe('07.6 binding editor: Without a value', () => {
  /** Like the editor: `data.live` can be without a value, everything else has one. */
  const live: ValueKindSources = {
    ...sources,
    withoutValue: ({ param }, source) => {
      if (!source.includes('data.live')) return undefined;
      if (param) return {};
      return { fallback: source.includes('fixed') ? '--' : source.includes('135') ? -135 : 0 };
    },
  };
  const place = { docId: 'scr_home', nodeId: 'n_a', prop: 'text' };

  it('a text that can be without a value gets dashes, not the number that was drawn', () => {
    const onSet = badge('88', { propType: 'text', sources: live, place, smoothable: false });
    openBindingEditor('literal');
    expect(noValueBox().value).toBe('');
    type(exprBox(), 'fixed(data.live, 0)');
    expect(noValueBox().value).toBe('--');
    fireEvent.keyDown(exprBox(), { key: 'Enter' });
    expect(onSet).toHaveBeenCalledWith({ $bind: 'fixed(data.live, 0)', fallback: '--' });
  });

  it('an expression that always has a value keeps the literal', () => {
    const onSet = badge('88', { propType: 'text', sources: live, place });
    openBindingEditor('literal');
    type(exprBox(), 'data.settings.name');
    expect(noValueBox().value).toBe('88');
    fireEvent.keyDown(noValueBox(), { key: 'Enter' });
    expect(onSet).toHaveBeenCalledWith({ $bind: 'data.settings.name', fallback: '88' });
  });

  it('what is typed counts; empty means none', () => {
    const onSet = badge(12, { sources: live, place });
    openBindingEditor('literal');
    type(exprBox(), 'data.live');
    expect(noValueBox().value).toBe('0');
    type(noValueBox(), 'none');
    expect(screen.getByText(/Without a value must be a number, or empty/)).toBeTruthy();
    fireEvent.keyDown(noValueBox(), { key: 'Enter' });
    expect(onSet).not.toHaveBeenCalled();
    type(noValueBox(), '-5');
    // The expression goes on; the value stays.
    type(exprBox(), 'data.live * 135');
    fireEvent.keyDown(noValueBox(), { key: 'Enter' });
    expect(onSet).toHaveBeenLastCalledWith({ $bind: 'data.live * 135', fallback: -5 });
    cleanup();

    const onSet2 = badge(SMOOTHED);
    openBindingEditor('binding');
    expect(noValueBox().value).toBe('0');
    type(noValueBox(), '');
    fireEvent.keyDown(exprBox(), { key: 'Enter' });
    expect(onSet2).toHaveBeenCalledWith({ $bind: 'data.vehicle.speed', smoothMs: 150 });
  });

  it('follows a new expression until somebody chose another value', () => {
    const map = 'mapRange(data.live, 0, 240, -135, 135)';
    const onSet = badge({ $bind: 'data.live', fallback: 0 }, { sources: live, place });
    openBindingEditor('binding');
    type(exprBox(), map);
    expect(noValueBox().value).toBe('-135');
    fireEvent.keyDown(exprBox(), { key: 'Enter' });
    expect(onSet).toHaveBeenLastCalledWith({ $bind: map, fallback: -135 });
    cleanup();

    const chosen = badge({ $bind: 'data.live', fallback: 7 }, { sources: live, place });
    openBindingEditor('binding');
    type(exprBox(), map);
    fireEvent.keyDown(exprBox(), { key: 'Enter' });
    expect(chosen).toHaveBeenLastCalledWith({ $bind: map, fallback: 7 });
    cleanup();

    const none = badge({ $bind: 'data.live' }, { sources: live, place });
    openBindingEditor('binding');
    type(exprBox(), map);
    fireEvent.keyDown(exprBox(), { key: 'Enter' });
    expect(none).toHaveBeenLastCalledWith({ $bind: map });
    cleanup();

    const preset = badge({ $bind: 'data.live', fallback: 0 }, { sources: live, place });
    fireEvent.click(screen.getByTitle('binding value — click to change'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'ƒ Map range…' }));
    type(screen.getByRole('spinbutton', { name: 'Output from' }), '-135');
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(preset).toHaveBeenLastCalledWith({
      $bind: 'mapRange(data.live, 0, 100, -135, 1, true)',
      fallback: -135,
    });
  });

  it('a param that is bound gets no fallback: the component shows its own', () => {
    const onSet = badge(88, { sources: live, place: { ...place, prop: 'value', param: true } });
    openBindingEditor('literal');
    type(exprBox(), 'data.live');
    expect(noValueBox().value).toBe('');
    fireEvent.keyDown(exprBox(), { key: 'Enter' });
    expect(onSet).toHaveBeenCalledWith({ $bind: 'data.live' });
  });

  it('a list for a boolean, no field for a type it cannot type', () => {
    const onSet = badge(true, {
      propType: 'boolean',
      sources: { ...live, withoutValue: () => ({ fallback: false }) },
      place: { ...place, prop: 'visible' },
    });
    openBindingEditor('literal');
    type(exprBox(), 'data.live > 5');
    const box = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Without a value' });
    expect(box.value).toBe('false');
    type(box, 'true');
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onSet).toHaveBeenCalledWith({ $bind: 'data.live > 5', fallback: true });
    cleanup();
    badge([1, 2, 3], { propType: 'vec3', sources: live, place });
    openBindingEditor('literal');
    type(exprBox(), 'data.live');
    expect(screen.queryByRole('textbox', { name: 'Without a value' })).toBeNull();
  });

  it('reads the field by the type of the prop', () => {
    expect(parseFallback('', 'text')).toEqual({});
    expect(parseFallback(' -- ', 'text')).toEqual({ fallback: ' -- ' });
    expect(parseFallback(' -12.5 ', 'number')).toEqual({ fallback: -12.5 });
    expect(parseFallback('2.6', 'integer')).toEqual({ fallback: 3 });
    expect(parseFallback('hug', 'size')).toEqual({ fallback: 'hug' });
    expect(parseFallback('hug', 'number')).toBeNull();
    expect(parseFallback('#fff', 'color')).toEqual({ fallback: '#FFFFFFFF' });
    expect(parseFallback('red', 'paint')).toBeNull();
    expect(parseFallback('', 'boolean')).toEqual({});
  });
});

describe('07.6 the popup of the value-kind badge', () => {
  /** An element that measures as if it stood at this place of the window. */
  function boxAt(left: number, top: number, width: number, height: number): HTMLElement {
    const el = document.createElement('div');
    el.getBoundingClientRect = () => new DOMRect(left, top, width, height);
    return el;
  }
  const W = window.innerWidth;
  const H = window.innerHeight;

  it('stands under its badge', () => {
    const popup = boxAt(0, 0, 200, 150);
    placePopup(popup, boxAt(300, 100, 20, 20));
    expect(popup.style.left).toBe('300px');
    expect(popup.style.top).toBe('124px');
    expect(popup.style.bottom).toBe('auto');
    expect(popup.style.maxHeight).toBe(`${H - 128}px`);
  });

  it('stays inside the window beside an Inspector at its right edge', () => {
    const popup = boxAt(0, 0, 268, 150);
    placePopup(popup, boxAt(W - 100, 100, 20, 20));
    expect(popup.style.left).toBe(`${W - 272}px`);
  });

  it('opens upward where there is more room above, and is no taller than that room', () => {
    const popup = boxAt(0, 0, 200, 150);
    placePopup(popup, boxAt(300, H - 40, 20, 20));
    expect(popup.style.top).toBe('auto');
    expect(popup.style.bottom).toBe('44px');
    expect(popup.style.maxHeight).toBe(`${H - 48}px`);
  });

  it('Esc closes the menu and the picker, and nothing behind them hears it', () => {
    badge(42);
    const heard = vi.fn();
    window.addEventListener('keydown', heard);
    const opener = screen.getByTitle('literal value — click to change');
    fireEvent.click(opener);
    fireEvent.keyDown(opener, { key: 'Escape' });
    expect(screen.queryByRole('menuitem')).toBeNull();
    fireEvent.click(opener);
    fireEvent.click(screen.getByRole('menuitem', { name: '◆ Token…' }));
    fireEvent.keyDown(screen.getByPlaceholderText('Search tokens'), { key: 'Escape' });
    expect(screen.queryByPlaceholderText('Search tokens')).toBeNull();
    expect(heard).not.toHaveBeenCalled();
    // With nothing open, Esc goes on to the canvas (it clears the selection there).
    fireEvent.keyDown(opener, { key: 'Escape' });
    expect(heard).toHaveBeenCalledTimes(1);
    window.removeEventListener('keydown', heard);
  });

  it('tokens show their color, gradients too', () => {
    render(
      <ValueKindBadge
        value={{ type: 'solid', color: '#FF0000FF' }}
        propType="paint"
        displayed="#FF0000FF"
        sources={{
          ...sources,
          tokensFor: () => [
            { name: 'color.accent', type: 'color', resolved: '#12345680' },
            {
              name: 'paint.sky',
              type: 'paint',
              resolved: {
                type: 'linear',
                angle: 90,
                stops: [
                  { at: 0, color: '#000000FF' },
                  { at: 1, color: { $token: 'color.accent' } },
                ],
              },
            },
          ],
        }}
        onSet={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByTitle('literal value — click to change'));
    fireEvent.click(screen.getByRole('menuitem', { name: '◆ Token…' }));
    const inks = [...document.querySelectorAll<HTMLElement>('.vk-picker .swatch > span')];
    expect(inks).toHaveLength(2);
    expect(inks[0]!.style.background).toContain('rgba(18, 52, 86');
    expect(inks[1]!.style.background).toContain('linear-gradient');
  });
});

describe('05.2 smoothMs of binding overrides in the States panel', () => {
  function project(): ProjectStore {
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
          deviceProfiles: [{ id: 'dev', name: 'D', width: 800, height: 600, class: 'desktop' }],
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
            children: [{ id: 'n_needle', type: 'rect', name: 'needle' }],
          },
          stateGroups: [
            {
              id: 'sg_mode',
              name: 'mode',
              initial: 'idle',
              states: [
                { name: 'idle' },
                {
                  name: 'live',
                  overrides: [
                    {
                      target: 'n_needle',
                      prop: 'rotation',
                      value: { $bind: 'data.v.speed', fallback: 0, smoothMs: 150 },
                    },
                  ],
                },
              ],
            },
          ],
        }),
      },
    ];
    return M.modelApi.loadProject(files).store;
  }

  it('edits smoothMs of a binding override in one undo step, keeping its other fields', () => {
    const store = project();
    store.subscribe(() => useEditor.getState().bump());
    act(() =>
      useEditor.setState({
        session: { store } as unknown as ProjectSession,
        activeDocId: 'scr_home',
      }),
    );
    const stub = () => {};
    const actions = {
      setStateOverrideValue: (docId, groupId, state, o, value) =>
        store.apply(
          M.recordPropChanges(docId, groupId, state, [
            { nodeId: o.target, prop: o.prop ?? '', value: value as JsonValue },
          ]),
        ),
      exprServices: () => ({ complete: () => null }),
    } as Partial<StatesActions>;
    for (const k of [
      'addStateGroup',
      'renameStateGroup',
      'removeStateGroup',
      'moveStateGroup',
      'setGroupDuration',
      'addState',
      'renameState',
      'removeState',
      'setInitialState',
      'setAutoRules',
      'setAutoElse',
      'removeStateOverride',
      'addStateTrigger',
    ] as const)
      (actions as Record<string, unknown>)[k] = stub;
    render(<StatesPanel actions={actions as StatesActions} />);
    const box = screen.getByRole('spinbutton', {
      name: 'Smooth (ms) for needle.rotation in live',
    }) as HTMLInputElement;
    expect(box.value).toBe('150');
    const before = store.history().applied;
    fireEvent.change(box, { target: { value: '300' } });
    fireEvent.blur(box);
    const override = () =>
      (
        store.getDoc('scr_home')!.data.stateGroups as {
          states: { overrides?: { value: unknown }[] }[];
        }[]
      )[0]!.states[1]!.overrides![0]!.value;
    expect(override()).toEqual({ $bind: 'data.v.speed', fallback: 0, smoothMs: 300 });
    expect(store.history().applied).toBe(before + 1);
    fireEvent.change(box, { target: { value: '' } });
    fireEvent.blur(box);
    expect(override()).toEqual({ $bind: 'data.v.speed', fallback: 0 });
  });
});
