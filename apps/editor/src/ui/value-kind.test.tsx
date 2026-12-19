/**
 * P1 `smoothMs` (02 § 2.3, 05 § 5.2) in the editor: the binding editor of the value-kind badge
 * (07 § 7.6) has a "Smooth (ms)" field, and re-applying a binding from the badge or from a binding
 * preset keeps every field the binding had (`fallback`, `smoothMs`, …) instead of rewriting it as
 * `{ $bind, fallback }`. Binding overrides of states get the same field in the States panel.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { parse } from '@hmicraft/expr';
import type { JsonValue, ProjectStore } from '@hmicraft/model';
import { StatesPanel, type StatesActions } from '../panels/StatesPanel';
import type { ProjectSession } from '../project/session';
import * as M from '../shell/model-commands';
import { useEditor } from '../state/editor-store';
import { ValueKindBadge, parseSmooth, rebind, smoothOf, type ValueKindSources } from './value-kind';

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
  addStringKey: () => {},
  stateGroups: () => [{ name: 'mode', states: ['a', 'b'] }],
};

const SMOOTHED = { $bind: 'data.vehicle.speed', fallback: 0, smoothMs: 150 };

function badge(value: unknown, extra: { smoothable?: boolean } = {}) {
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
    expect(rebind(12, 3, 'x', 200)).toEqual({ $bind: 'x', fallback: 12, smoothMs: 200 });
    expect(rebind(SMOOTHED, 0, 'y', null)).toEqual({ $bind: 'y', fallback: 0 });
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
