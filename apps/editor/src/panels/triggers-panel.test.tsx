/**
 * Triggers panel forms (07 § 7.7, 03 § 3.3): action arguments are forms, not JSON. Targets reach
 * into viewports and instances (05 § 5.17), Set state offers the target document's groups, Play
 * clip lists the model's clips, params and event args come from their declarations, transitions
 * use the easing editor, overlays take a position and a backdrop, and dynamic arguments take
 * tokens, translated strings and bindings. Every committed edit is one undo step.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import logic from '@hmicraft/schema/schemas/logic.schema.json' with { type: 'json' };

import type { EditorController } from '../shell/editor-controller';
import { useEditor } from '../state/editor-store';
import { pickedTarget, relativeNodePath, usePickTarget } from '../state/pick-target';
import { behaviorFiles, closeController, openController } from './behavior-fixture';
import { TriggersPanel } from './TriggersPanel';
import { ACTION_DEFS, type ActionData, type Trigger } from './triggers-schema';

let controller: EditorController | null = null;

afterEach(() => {
  cleanup();
  closeController(controller);
  controller = null;
});

/** Opens the fixture with `docId`'s document triggers set to one trigger running `actions`. */
async function mount(
  docId: string,
  file: string,
  actions: ActionData[],
  on = 'created',
  files = behaviorFiles(),
) {
  (files[file] as Record<string, unknown>)['triggers'] = [{ on, do: actions }];
  controller = await openController(docId, files);
  render(<TriggersPanel actions={controller} />);
  const store = controller.session.store;
  return {
    store,
    action: (i = 0) => (store.getDoc(docId)!.data.triggers as unknown as Trigger[])[0]!.do[i]!,
    steps: () => store.history().applied,
    errors: () =>
      store
        .validate([docId])
        .filter((p) => p.severity === 'error' && p.docId === docId)
        .map((p) => `${p.code} ${p.path}`),
  };
}

const args = (label: string) => screen.getByRole('group', { name: `${label} arguments` });
const pickerItem = (text: string) => {
  const li = [...document.querySelectorAll('.vk-picker li')].find((x) =>
    x.textContent?.includes(text),
  );
  if (!li) throw new Error(`No picker item ${text}`);
  return li;
};
/** Opens a value-kind badge menu and chooses an item (`◆ Token…`, `ƒ Binding…`, …). */
const chooseKind = (scope: HTMLElement, item: string, badge = 0) => {
  fireEvent.click(within(scope).getAllByTitle(/value — click to change/)[badge]!);
  fireEvent.click(screen.getByRole('menuitem', { name: item }));
};

/** Types like the user: one key after the other, each behind what the field shows by then. */
const typeKeys = (field: HTMLElement, text: string) => {
  const input = field as HTMLInputElement;
  for (const key of text) fireEvent.change(input, { target: { value: input.value + key } });
};

describe('07.7 numbers are stored as they are typed', () => {
  it.each(['0.05', '1.05', '10.02', '-0.5', '.25'])('Set property: %s', async (text) => {
    const t = await mount('scr_vehicle', 'screens/vehicle.screen.json', [
      { action: 'setProperty', target: 'n_viewport', prop: 'opacity' },
    ]);
    const field = within(args('Set property')).getByRole('textbox', { name: 'value' });
    typeKeys(field, text);
    expect((field as HTMLInputElement).value).toBe(text);
    fireEvent.blur(field);
    expect(t.action()['value']).toBe(Number(text));
    expect(t.steps()).toBe(1);
    expect(t.errors()).toEqual([]);
  });

  it('an empty text is a text; an empty number is no value', async () => {
    const t = await mount('cmp_button', 'components/button.component.json', [
      { action: 'setProperty', target: 'n_label', prop: 'text', value: 'Hi' },
      { action: 'setProperty', target: 'n_label', prop: 'opacity', value: 0.5 },
    ]);
    const clear = (i: number) => {
      const card = screen.getAllByRole('group', { name: 'Set property arguments' })[i]!;
      const value = within(card).getByRole('textbox', { name: 'value' });
      fireEvent.change(value, { target: { value: '' } });
      fireEvent.blur(value);
    };
    clear(0);
    expect(t.action(0)).toHaveProperty('value', '');
    expect(t.errors()).toEqual([]);
    clear(1);
    expect(t.action(1)).not.toHaveProperty('value');
    // Escape would still bring the number back, and an undo does.
    act(() => t.store.undo());
    expect(t.action(1)['value']).toBe(0.5);
  });

  it('Set data: the value is of the type that the field has', async () => {
    const files = behaviorFiles();
    files['data/search.data.json'] = {
      format: 'hmicraft.data',
      formatVersion: 1,
      id: 'dat_search',
      name: 'search',
      fields: {
        text: { kind: 'value', type: 'string', value: 'jazz' },
        count: { kind: 'value', type: 'number', value: 3 },
      },
    };
    const set = (path: string) => ({ action: 'setData', path, value: 'x' });
    const t = await mount(
      'scr_vehicle',
      'screens/vehicle.screen.json',
      [set('data.search.text'), set('data.search.count')],
      'created',
      files,
    );
    const field = (i: number) =>
      within(screen.getAllByRole('group', { name: 'Set data arguments' })[i]!).getByRole(
        'textbox',
        { name: 'value' },
      );
    for (const i of [0, 1]) fireEvent.change(field(i), { target: { value: '12' } });
    expect([t.action(0)['value'], t.action(1)['value']]).toEqual(['12', 12]);
    for (const i of [0, 1]) fireEvent.change(field(i), { target: { value: '' } });
    expect(t.action(0)['value']).toBe('');
    expect(t.action(1)).not.toHaveProperty('value');
    expect(field(1).getAttribute('placeholder')).toBe('(no value)');
    expect(t.errors()).toEqual([]);
  });

  it('a param of Navigate', async () => {
    const t = await mount('scr_vehicle', 'screens/vehicle.screen.json', [
      { action: 'navigate', to: 'scr_nowPlaying' },
    ]);
    const field = within(args('Navigate')).getByRole('textbox', { name: 'params index' });
    typeKeys(field, '10');
    fireEvent.blur(field);
    expect(t.action()['params']).toEqual({ index: 10 });
  });

  it('Escape puts back what was there: a value, a time, a condition, no undo step', async () => {
    const t = await mount('scr_vehicle', 'screens/vehicle.screen.json', [
      { action: 'setProperty', target: 'n_viewport', prop: 'opacity', value: 0.5 },
      { action: 'playAnimation', animation: 'intro' },
    ]);
    const escape = (field: HTMLElement, text: string) => {
      field.focus();
      typeKeys(field, text);
      expect(t.steps()).toBe(1);
      fireEvent.keyDown(field, { key: 'Escape' });
      expect(t.steps()).toBe(0);
      expect(document.activeElement).not.toBe(field);
    };
    escape(within(args('Set property')).getByRole('textbox', { name: 'value' }), '7');
    expect(t.action()['value']).toBe(0.5);
    escape(within(args('Play animation')).getByRole('spinbutton', { name: 'speed' }), '2');
    expect(t.action(1)).toEqual({ action: 'playAnimation', animation: 'intro' });
    escape(screen.getByRole('textbox', { name: 'Condition' }), '1 > 2 ');
    expect(t.store.getDoc('scr_vehicle')!.data.triggers).not.toMatchObject([{ when: '' }]);
  });
});

describe('03.3 playAnimation from (regression)', () => {
  it('saves a time in ms as a number the schema and runtime accept', async () => {
    const t = await mount('scr_vehicle', 'screens/vehicle.screen.json', [
      { action: 'playAnimation', animation: 'intro' },
    ]);
    const card = args('Play animation');
    fireEvent.change(within(card).getByRole('combobox', { name: 'from' }), {
      target: { value: 'ms' },
    });
    const ms = within(card).getByRole('spinbutton', { name: 'from (ms)' });
    fireEvent.change(ms, { target: { value: '500' } });
    fireEvent.blur(ms);
    expect(t.action()).toEqual({ action: 'playAnimation', animation: 'intro', from: 500 });
    expect(t.errors()).toEqual([]);
    fireEvent.change(within(card).getByRole('combobox', { name: 'from' }), {
      target: { value: 'current' },
    });
    expect(t.action()['from']).toBe('current');
  });

  it('shows a time saved as text by older versions and saves it back as a number', async () => {
    const t = await mount('scr_vehicle', 'screens/vehicle.screen.json', [
      { action: 'playAnimation', animation: 'intro', from: '250' },
    ]);
    const ms = within(args('Play animation')).getByRole('spinbutton', { name: 'from (ms)' });
    expect((ms as HTMLInputElement).value).toBe('250');
    fireEvent.change(ms, { target: { value: '300' } });
    fireEvent.blur(ms);
    expect(t.action()['from']).toBe(300);
  });
});

describe('03.3 targets inside viewports and instances', () => {
  it('Set state targets a viewport and offers its scene’s groups and states', async () => {
    const t = await mount('scr_vehicle', 'screens/vehicle.screen.json', [
      { action: 'setState', group: '', state: '' },
    ]);
    const card = args('Set state');
    const target = within(card).getByRole('combobox', { name: 'target' });
    // Only instances and viewports place a document with groups.
    const values = [...(target as HTMLSelectElement).options].map((o) => o.value);
    expect(values).toEqual(['', 'n_viewport', 'n_play']);
    // Without a target, the screen's own groups.
    expect(
      [...(within(card).getByRole('combobox', { name: 'group' }) as HTMLSelectElement).options].map(
        (o) => o.value,
      ),
    ).toEqual(['', 'playback']);
    const before = t.steps();
    fireEvent.change(target, { target: { value: 'n_viewport' } });
    const group = within(card).getByRole('combobox', { name: 'group' }) as HTMLSelectElement;
    expect([...group.options].map((o) => o.value)).toEqual(['', 'view', 'paint']);
    fireEvent.change(group, { target: { value: 'view' } });
    const state = within(card).getByRole('combobox', { name: 'state' }) as HTMLSelectElement;
    expect([...state.options].map((o) => o.value)).toEqual(['', 'front', 'side', 'rear']);
    fireEvent.change(state, { target: { value: 'side' } });
    expect(t.action()).toEqual({
      action: 'setState',
      group: 'view',
      state: 'side',
      target: 'n_viewport',
    });
    expect(t.steps()).toBe(before + 3);
    expect(t.errors()).toEqual([]);
  });

  it('Reset property reaches a camera inside the viewport, with a transition form', async () => {
    const t = await mount('scr_vehicle', 'screens/vehicle.screen.json', [
      { action: 'resetProperty', target: '', prop: '' },
    ]);
    const card = args('Reset property');
    const target = within(card).getByRole('combobox', { name: 'target' }) as HTMLSelectElement;
    const inner = [...target.querySelectorAll('optgroup')].map((g) => g.label);
    expect(inner).toEqual(['⚠ inside viewport (Car)', '⚠ inside play (Button)']);
    fireEvent.change(target, { target: { value: 'n_viewport/n_cam' } });
    // A path into a placed document is marked (03 § 3.3).
    expect(within(card).getByRole('img', { name: 'Reaches into a placed document' })).toBeTruthy();
    fireEvent.change(within(card).getByRole('combobox', { name: 'prop' }), {
      target: { value: 'position' },
    });
    const duration = within(card).getByRole('spinbutton', { name: 'transition duration (ms)' });
    fireEvent.change(duration, { target: { value: '600' } });
    fireEvent.blur(duration);
    const before = t.steps();
    fireEvent.click(within(card).getByRole('button', { name: 'transition easing' }));
    const dialog = screen.getByRole('dialog', { name: 'transition easing' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'easeInOutCubic' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));
    expect(t.steps()).toBe(before + 1);
    expect(t.action()).toEqual({
      action: 'resetProperty',
      target: 'n_viewport/n_cam',
      prop: 'position',
      transition: { durationMs: 600, easing: 'easeInOutCubic' },
    });
    expect(t.errors()).toEqual([]);
  });

  it('Play clip lists models only and their glTF clips', async () => {
    const t = await mount('scr_vehicle', 'screens/vehicle.screen.json', [
      { action: 'playClip', target: '', clip: '' },
    ]);
    const card = args('Play clip');
    const target = within(card).getByRole('combobox', { name: 'target' }) as HTMLSelectElement;
    expect([...target.options].map((o) => o.value)).toEqual(['', 'n_viewport/n_car']);
    fireEvent.change(target, { target: { value: 'n_viewport/n_car' } });
    const clip = within(card).getByRole('combobox', { name: 'clip' }) as HTMLSelectElement;
    expect([...clip.options].map((o) => o.value)).toEqual(['', 'DoorsOpen', 'Wipers']);
    fireEvent.change(clip, { target: { value: 'DoorsOpen' } });
    fireEvent.change(within(card).getByRole('combobox', { name: 'direction' }), {
      target: { value: 'reverse' },
    });
    expect(t.action()).toEqual({
      action: 'playClip',
      target: 'n_viewport/n_car',
      clip: 'DoorsOpen',
      direction: 'reverse',
    });
    expect(t.errors()).toEqual([]);
  });
});

describe('03.6 navigate: params from the screen’s declarations and a transition form', () => {
  it('fills a declared param with a binding and sets kind and duration', async () => {
    const t = await mount(
      'scr_vehicle',
      'screens/vehicle.screen.json',
      [{ action: 'navigate', to: 'scr_nowPlaying' }],
      'created',
    );
    const card = args('Navigate');
    const params = within(card).getByRole('group', { name: 'params of Now Playing' });
    chooseKind(params, 'ƒ Binding…');
    const expr = screen.getByRole('textbox', { name: 'Binding expression' });
    fireEvent.change(expr, { target: { value: 'event.index ' } });
    fireEvent.keyDown(expr, { key: 'Enter' });
    expect(t.action()['params']).toEqual({ index: { $bind: 'event.index', fallback: 0 } });
    fireEvent.change(within(card).getByRole('combobox', { name: 'transition kind' }), {
      target: { value: 'push' },
    });
    const duration = within(card).getByRole('spinbutton', { name: 'transition duration (ms)' });
    fireEvent.change(duration, { target: { value: '350' } });
    fireEvent.blur(duration);
    expect(t.action()['transition']).toEqual({ kind: 'push', durationMs: 350 });
    expect(t.errors()).toEqual([]);
    // Clearing the transition removes it (the project default applies).
    fireEvent.click(within(card).getByRole('button', { name: 'Clear transition' }));
    expect(t.action()['transition']).toBeUndefined();
  });

  it('says when the screen declares no params, and offers to remove undeclared ones', async () => {
    const t = await mount('scr_nowPlaying', 'screens/now-playing.screen.json', [
      { action: 'navigate', to: 'scr_vehicle', params: { index: 1 } },
    ]);
    const params = within(args('Navigate')).getByRole('group', { name: 'params of Vehicle' });
    expect(within(params).getByText('⚠ index')).toBeTruthy();
    fireEvent.click(within(params).getByRole('button', { name: 'Remove params index' }));
    expect(t.action()['params']).toBeUndefined();
    expect(within(args('Navigate')).getByText('Vehicle declares no params.')).toBeTruthy();
  });
});

describe('03.7 openOverlay: params, position and backdrop as forms', () => {
  it('translates a param, picks an enum, places the overlay and sets the backdrop', async () => {
    const t = await mount('scr_vehicle', 'screens/vehicle.screen.json', [
      { action: 'openOverlay', component: 'cmp_dialog' },
    ]);
    const card = args('Open overlay');
    const params = within(card).getByRole('group', { name: 'params of Dialog' });
    chooseKind(params, '文 Translated…', 0);
    fireEvent.click(pickerItem('settings.resetTitle'));
    fireEvent.change(within(params).getByRole('combobox', { name: 'params tone' }), {
      target: { value: 'danger' },
    });
    expect(t.action()['params']).toEqual({ title: { $t: 'settings.resetTitle' }, tone: 'danger' });

    fireEvent.change(within(card).getByRole('combobox', { name: 'position' }), {
      target: { value: 'xy' },
    });
    const x = within(card).getByRole('spinbutton', { name: 'position x' });
    fireEvent.change(x, { target: { value: '40' } });
    fireEvent.blur(x);
    const y = within(card).getByRole('spinbutton', { name: 'position y' });
    fireEvent.change(y, { target: { value: '60' } });
    fireEvent.blur(y);
    expect(t.action()['position']).toEqual({ x: 40, y: 60 });

    const backdrop = within(card).getByRole('combobox', { name: 'backdrop' });
    fireEvent.change(backdrop, { target: { value: 'none' } });
    expect(t.action()['backdrop']).toBeNull();
    fireEvent.change(backdrop, { target: { value: 'token' } });
    fireEvent.change(within(card).getByRole('combobox', { name: 'backdrop token' }), {
      target: { value: 'color.scrim' },
    });
    expect(t.action()['backdrop']).toEqual({ $token: 'color.scrim' });
    fireEvent.change(backdrop, { target: { value: 'color' } });
    const hex = within(card).getByRole('textbox', { name: 'backdrop hex' });
    fireEvent.change(hex, { target: { value: '#11223380' } });
    fireEvent.blur(hex);
    expect(t.action()['backdrop']).toBe('#11223380');
    expect(t.errors()).toEqual([]);
  });
});

describe('03.3 emit args and dynamic arguments', () => {
  it('fills the declared args of the emitted event (no ref.unknownEventArg)', async () => {
    const t = await mount('cmp_button', 'components/button.component.json', [
      { action: 'emit', event: 'activated' },
    ]);
    const form = within(args('Emit event')).getByRole('group', {
      name: 'args of event activated',
    });
    fireEvent.change(within(form).getByRole('textbox', { name: 'args index' }), {
      target: { value: '2' },
    });
    expect(t.action()).toEqual({ action: 'emit', event: 'activated', args: { index: 2 } });
    expect(t.errors()).toEqual([]);
  });

  it('takes a number token for wait.ms and a binding for setTheme.theme', async () => {
    const t = await mount('scr_vehicle', 'screens/vehicle.screen.json', [
      { action: 'wait', ms: 500 },
      { action: 'setTheme', theme: 'day' },
    ]);
    chooseKind(args('Wait'), '◆ Token…');
    fireEvent.click(pickerItem('motion.fast'));
    expect(t.action(0)).toEqual({ action: 'wait', ms: { $token: 'motion.fast' } });
    chooseKind(args('Set theme'), 'ƒ Binding…');
    const expr = screen.getByRole('textbox', { name: 'Binding expression' });
    fireEvent.change(expr, { target: { value: "theme == 'day' ? 'night' : 'day' " } });
    fireEvent.keyDown(expr, { key: 'Enter' });
    expect(t.action(1)).toEqual({
      action: 'setTheme',
      theme: { $bind: "theme == 'day' ? 'night' : 'day'", fallback: 'day' },
    });
    // Back to a literal keeps the fallback.
    chooseKind(args('Set theme'), '• Literal');
    expect(t.action(1)).toEqual({ action: 'setTheme', theme: 'day' });
    expect(t.errors()).toEqual([]);
  });
});

describe('07.7 the action forms match logic.schema.json', () => {
  type Def = { properties?: Record<string, unknown>; required?: string[] };
  const defs = (logic as { $defs: Record<string, Def> }).$defs;
  const schemaActions = (defs['Action'] as { oneOf: { $ref: string }[] }).oneOf.map(
    (r) => defs[r.$ref.split('/').pop()!]!,
  );

  it('offers every action and argument of the schema, and no others', () => {
    const byName = new Map(
      schemaActions.map((d) => [
        (d.properties?.['action'] as { const: string }).const as string,
        d,
      ]),
    );
    expect([...byName.keys()].sort()).toEqual(ACTION_DEFS.map((d) => d.name).sort());
    for (const def of ACTION_DEFS) {
      const s = byName.get(def.name)!;
      const props = Object.keys(s.properties ?? {}).filter(
        (p) => p !== 'action' && p !== 'disabled',
      );
      expect(def.args.map((a) => a.name).sort(), def.name).toEqual(props.sort());
      const required = (s.required ?? []).filter((p) => p !== 'action').sort();
      expect(
        def.args
          .filter((a) => a.required)
          .map((a) => a.name)
          .sort(),
        def.name,
      ).toEqual(required);
    }
  });

  it('lets an argument take tokens or bindings only where the schema does', () => {
    const dynOf = (ref: unknown): string | undefined => {
      const r = (ref as { $ref?: string; anyOf?: { $ref?: string }[] }) ?? {};
      const refs = [r.$ref, ...(r.anyOf ?? []).map((x) => x.$ref)].filter(Boolean).join(' ');
      if (refs.includes('DynNumber')) return 'number';
      if (refs.includes('DynString')) return 'string';
      if (refs.includes('DynBoolean')) return 'boolean';
      if (refs.includes('Binding')) return 'bind';
      return undefined;
    };
    for (const s of schemaActions) {
      const name = (s.properties?.['action'] as { const: string }).const;
      const def = ACTION_DEFS.find((d) => d.name === name)!;
      for (const [prop, ref] of Object.entries(s.properties ?? {})) {
        const arg = def.args.find((a) => a.name === prop);
        if (!arg || arg.kind === 'value' || arg.kind === 'params' || arg.kind === 'eventArgs')
          continue;
        expect(arg.dyn, `${name}.${prop}`).toBe(dynOf(ref));
      }
    }
  });
});

describe('07.7 Document triggers of a 3D scene', () => {
  it('lists the scene’s own models as clip targets', async () => {
    await mount('s3d_car', 'scenes/car.scene3d.json', [{ action: 'stopClip', target: 'n_car' }]);
    act(() => useEditor.setState({ activeDocId: 's3d_car' }));
    const card = args('Stop clip');
    const clip = within(card).getByRole('combobox', { name: 'clip' }) as HTMLSelectElement;
    expect([...clip.options].map((o) => o.textContent)).toEqual([
      '(omitted = every clip)',
      'DoorsOpen',
      'Wipers',
    ]);
  });
});

describe('07.7 target eyedropper', () => {
  it('turns picked player paths into action node paths', () => {
    expect(relativeNodePath('root/scr_vehicle@0/n_play/n_label', 'scr_vehicle')).toBe(
      'n_play/n_label',
    );
    // Repeater items cannot be addressed: the path stops at the repeater.
    expect(relativeNodePath('root/scr_a@0/n_list[3]/n_title', 'scr_a')).toBe('n_list');
    expect(relativeNodePath('root/scr_other@0/n_x', 'scr_a')).toBeNull();
    const placing = (p: string) => p === 'n_play' || p === 'n_viewport';
    // The deepest prefix the argument accepts, from the top-most picked path.
    expect(
      pickedTarget(['root/scr_v@0/n_play/n_label', 'root/scr_v@0/n_root'], 'scr_v', placing),
    ).toBe('n_play');
    expect(pickedTarget(['root/scr_v@0/n_root'], 'scr_v', placing)).toBeNull();
  });

  it('arms from the target field and fills the target with the picked node', async () => {
    const t = await mount('scr_vehicle', 'screens/vehicle.screen.json', [
      { action: 'setProperty', target: '', prop: 'opacity', value: 0.5 },
    ]);
    const card = args('Set property');
    const button = within(card).getByRole('button', { name: 'Pick target on the canvas' });
    fireEvent.click(button);
    const request = usePickTarget.getState().request!;
    expect(request.docId).toBe('scr_vehicle');
    expect(within(card).getByText('Click a node on the canvas · Esc cancels')).toBeTruthy();
    expect(request.accepts('n_play/n_label')).toBe(true);
    act(() => {
      request.onPick('n_play/n_label');
      usePickTarget.getState().cancel();
    });
    expect(t.action()['target']).toBe('n_play/n_label');
    // Esc cancels an armed eyedropper.
    fireEvent.click(within(card).getByRole('button', { name: 'Pick target on the canvas' }));
    expect(usePickTarget.getState().request).not.toBeNull();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(usePickTarget.getState().request).toBeNull();
  });
});
