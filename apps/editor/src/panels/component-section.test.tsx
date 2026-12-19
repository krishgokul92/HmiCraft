/**
 * Component section (07 § 7.13, 02 § 2.9): every param type the schema allows, an enum param
 * with its values (regression: adding one threw), the editor of each default type (vectors,
 * corners, insets, size, paint, asset and document pickers, list table, object entries; one undo
 * step per committed edit), and declaring typed event args so that `emit` args validate instead
 * of `ref.unknownEventArg`.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ImagePicker } from '../assets/ImagePicker';
import type { EditorController } from '../shell/editor-controller';
import { useEditor } from '../state/editor-store';
import { behaviorFiles, closeController, openController } from './behavior-fixture';
import { ComponentSection } from './ComponentSection';
import { PARAM_TYPES } from './param-types';

let controller: EditorController | null = null;

afterEach(() => {
  cleanup();
  closeController(controller);
  controller = null;
});

function Harness({ c, docId }: { c: EditorController; docId: string }) {
  useEditor((s) => s.revision);
  const data = c.session.store.getDoc(docId)!.data;
  return (
    <ComponentSection
      docId={docId}
      params={(data.params ?? {}) as Record<string, { type?: string }>}
      events={Array.isArray(data.events) ? (data.events as { name: string }[]) : []}
      readOnly={false}
      actions={c}
    />
  );
}

async function open(docId: string, files = behaviorFiles()) {
  controller = await openController(docId, files);
  const c = controller;
  render(<Harness c={c} docId={docId} />);
  const store = c.session.store;
  return {
    c,
    store,
    data: () => store.getDoc(docId)!.data as Record<string, unknown>,
    params: () => store.getDoc(docId)!.data.params as Record<string, Record<string, unknown>>,
    steps: () => store.history().applied,
    errors: () =>
      store
        .validate()
        .filter((p) => p.severity === 'error')
        .map((p) => `${p.code} ${p.docId ?? ''}${p.path}`),
  };
}

describe('07.13 params', () => {
  it('adds an enum param with values instead of throwing (regression)', async () => {
    const t = await open('cmp_dialog');
    fireEvent.change(screen.getByRole('textbox', { name: 'New param name' }), {
      target: { value: 'size' },
    });
    fireEvent.change(screen.getByRole('combobox', { name: 'New param type' }), {
      target: { value: 'enum' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add param' }));
    expect(t.params()['size']).toEqual({
      type: 'enum',
      values: ['option1', 'option2'],
      default: 'option1',
    });
    expect(t.errors()).toEqual([]);
    // A taken name is a toast, not a crash.
    expect(() => t.c.addParam('cmp_dialog', 'size', 'text')).not.toThrow();
  });

  it('offers every property type, each with a default that validates', async () => {
    const t = await open('cmp_dialog');
    const options = [
      ...(screen.getByRole('combobox', { name: 'New param type' }) as HTMLSelectElement).options,
    ].map((o) => o.value);
    expect(options.sort()).toEqual([...PARAM_TYPES].sort());
    expect(PARAM_TYPES).toHaveLength(17);
    act(() => {
      for (const type of PARAM_TYPES) t.c.addParam('cmp_dialog', `p_${type}`, type);
    });
    expect(Object.keys(t.params())).toHaveLength(2 + PARAM_TYPES.length);
    expect(t.errors()).toEqual([]);
  });

  it('edits enum values in one step and keeps the default one of them', async () => {
    const t = await open('cmp_button');
    const values = screen.getByRole('textbox', { name: 'Values of variant' });
    const before = t.steps();
    fireEvent.change(values, { target: { value: 'primary, secondary, ghost' } });
    fireEvent.blur(values);
    expect(t.params()['variant']).toEqual({
      type: 'enum',
      values: ['primary', 'secondary', 'ghost'],
      default: 'primary',
    });
    expect(t.steps()).toBe(before + 1);
    const again = screen.getByRole('textbox', { name: 'Values of variant' });
    fireEvent.change(again, { target: { value: 'secondary, ghost' } });
    fireEvent.blur(again);
    expect(t.params()['variant']).toEqual({
      type: 'enum',
      values: ['secondary', 'ghost'],
      default: 'secondary',
    });
    // The default is picked from the values.
    fireEvent.change(screen.getByRole('combobox', { name: 'variant default' }), {
      target: { value: 'ghost' },
    });
    expect(t.params()['variant']!['default']).toBe('ghost');
    expect(t.errors()).toEqual([]);
  });
});

/** The fixture plus an image asset, for the asset picker. */
function withImage() {
  const files = behaviorFiles();
  files['assets/images/logo.png.meta.json'] = {
    format: 'hmicraft.asset',
    formatVersion: 1,
    id: 'ast_logo',
    kind: 'image',
    stats: { width: 64, height: 32 },
  };
  return files;
}

describe('07.13 param defaults by type (02 § 2.2)', () => {
  /** Commits a text in an input, as a designer does (focus, type, blur). */
  function commit(input: HTMLElement, value: string) {
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value } });
    fireEvent.blur(input);
  }
  const group = (name: string) => screen.getByRole('group', { name: `${name} default` });

  it('vectors have X/Y(/Z) fields; numbers commit once', async () => {
    const t = await open('cmp_dialog');
    act(() => {
      t.c.addParam('cmp_dialog', 'offset', 'vec2');
      t.c.addParam('cmp_dialog', 'pos', 'vec3');
    });
    const before = t.steps();
    commit(within(group('offset')).getByRole('textbox', { name: 'X' }), '4');
    commit(within(group('offset')).getByRole('textbox', { name: 'Y' }), '16/2');
    expect(t.params()['offset']).toEqual({ type: 'vec2', default: [4, 8] });
    expect(within(group('offset')).queryByRole('textbox', { name: 'Z' })).toBeNull();
    commit(within(group('pos')).getByRole('textbox', { name: 'Z' }), '2.5');
    expect(t.params()['pos']).toEqual({ type: 'vec3', default: [0, 0, 2.5] });
    expect(t.steps()).toBe(before + 3);
    // Committing the same value again is not an edit.
    commit(within(group('pos')).getByRole('textbox', { name: 'Z' }), '2.5');
    expect(t.steps()).toBe(before + 3);
    expect(t.errors()).toEqual([]);
  });

  it('corners and insets use the corner and side fields; size has its mode', async () => {
    const t = await open('cmp_dialog');
    act(() => {
      t.c.addParam('cmp_dialog', 'radius', 'corners');
      t.c.addParam('cmp_dialog', 'pad', 'insets');
      t.c.addParam('cmp_dialog', 'w', 'size');
    });
    commit(within(group('radius')).getByRole('textbox', { name: 'default' }), '12');
    expect(t.params()['radius']!['default']).toBe(12);
    fireEvent.click(within(group('radius')).getByRole('button', { name: 'default per corner' }));
    commit(within(group('radius')).getByRole('textbox', { name: 'top-left' }), '4');
    expect(t.params()['radius']!['default']).toEqual([4, 12, 12, 12]);
    fireEvent.click(within(group('pad')).getByRole('button', { name: 'default per side' }));
    commit(within(group('pad')).getByRole('textbox', { name: 'bottom' }), '8');
    expect(t.params()['pad']!['default']).toEqual([0, 0, 8, 0]);
    fireEvent.change(within(group('w')).getByRole('combobox', { name: 'default mode' }), {
      target: { value: 'fill' },
    });
    expect(t.params()['w']!['default']).toBe('fill');
    fireEvent.change(within(group('w')).getByRole('combobox', { name: 'default mode' }), {
      target: { value: 'fixed' },
    });
    commit(within(group('w')).getByRole('textbox', { name: 'default' }), '240');
    expect(t.params()['w']!['default']).toBe(240);
    expect(t.errors()).toEqual([]);
  });

  it('a paint default can be a gradient, edited with the paint editor', async () => {
    const t = await open('cmp_dialog');
    act(() => t.c.addParam('cmp_dialog', 'bg', 'paint'));
    const before = t.steps();
    fireEvent.change(within(group('bg')).getByRole('combobox', { name: 'default paint type' }), {
      target: { value: 'linear' },
    });
    const paint = t.params()['bg']!['default'] as { type?: string; stops?: unknown[] };
    expect(paint.type).toBe('linear');
    expect(paint.stops!.length).toBeGreaterThanOrEqual(2);
    expect(t.steps()).toBe(before + 1);
    fireEvent.change(within(group('bg')).getByRole('combobox', { name: 'default paint type' }), {
      target: { value: 'solid' },
    });
    expect(typeof t.params()['bg']!['default']).toBe('string');
    expect(t.errors()).toEqual([]);
  });

  it('assetRef and docRef defaults are picked from the project', async () => {
    const t = await open('cmp_dialog', withImage());
    render(<ImagePicker />);
    act(() => {
      t.c.addParam('cmp_dialog', 'icon', 'assetRef');
      t.c.addParam('cmp_dialog', 'target', 'docRef');
    });
    const icon = screen.getByRole('combobox', { name: 'icon default' }) as HTMLSelectElement;
    // Assets by kind, as in the Assets panel.
    expect([...icon.querySelectorAll('optgroup')].map((g) => g.label)).toEqual([
      'Images',
      'Models',
    ]);
    fireEvent.change(icon, { target: { value: 'ast_car' } });
    expect(t.params()['icon']!['default']).toBe('ast_car');
    fireEvent.change(icon, { target: { value: '' } });
    expect(t.params()['icon']!['default']).toBeNull();
    // Choose an image… opens the image picker.
    fireEvent.click(screen.getByRole('button', { name: 'Choose an image for icon' }));
    const picker = await screen.findByRole('dialog', { name: 'Choose an image' });
    fireEvent.click(within(picker).getByRole('option', { name: 'logo.png' }));
    await vi.waitFor(() => expect(t.params()['icon']!['default']).toBe('ast_logo'));
    const target = screen.getByRole('combobox', { name: 'target default' }) as HTMLSelectElement;
    expect([...target.querySelectorAll('optgroup')].map((g) => g.label)).toEqual([
      'Screens',
      'Components',
      '3D scenes',
    ]);
    fireEvent.change(target, { target: { value: 'scr_nowPlaying' } });
    expect(t.params()['target']!['default']).toBe('scr_nowPlaying');
    fireEvent.change(target, { target: { value: 's3d_car' } });
    expect(t.params()['target']!['default']).toBe('s3d_car');
    expect(t.errors()).toEqual([]);
  });

  it('a list default is edited in the table editor, an object default as entries', async () => {
    const t = await open('cmp_dialog');
    act(() => {
      t.c.addParam('cmp_dialog', 'tracks', 'list');
      t.c.addParam('cmp_dialog', 'meta', 'object');
    });
    const before = t.steps();
    fireEvent.click(screen.getByRole('button', { name: 'Edit tracks default items' }));
    const dialog = screen.getByRole('dialog', { name: 'Items of tracks (default)' });
    fireEvent.click(within(dialog).getByRole('button', { name: '+ Item' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '+ Item' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(t.params()['tracks']!['default']).toHaveLength(2);
    expect(screen.getByText('2 items')).toBeTruthy();
    expect(t.steps()).toBe(before + 1);
    fireEvent.click(screen.getByRole('button', { name: '+ Entry' }));
    expect(t.params()['meta']!['default']).toEqual({ key1: '' });
    commit(screen.getByRole('textbox', { name: 'meta default key1' }), 'Hello');
    expect(t.params()['meta']!['default']).toEqual({ key1: 'Hello' });
    expect(t.steps()).toBe(before + 3);
    expect(t.errors()).toEqual([]);
  });
});

describe('07.13 event args', () => {
  it('declares typed args, so emit args validate', async () => {
    const files = behaviorFiles();
    const dialog = files['components/dialog.component.json'] as Record<string, unknown>;
    dialog['events'] = [{ name: 'closed' }];
    dialog['triggers'] = [
      { on: 'created', do: [{ action: 'emit', event: 'closed', args: { reason: 'tap' } }] },
    ];
    const t = await open('cmp_dialog', files);
    const unknownArgs = () => t.errors().filter((e) => e.startsWith('ref.unknownEventArg'));
    expect(unknownArgs()).toHaveLength(1);
    const args = screen.getByRole('group', { name: 'Args of closed' });
    fireEvent.change(within(args).getByRole('textbox', { name: 'New arg of closed' }), {
      target: { value: 'reason' },
    });
    fireEvent.change(within(args).getByRole('combobox', { name: 'New arg type of closed' }), {
      target: { value: 'enum' },
    });
    const before = t.steps();
    fireEvent.click(within(args).getByRole('button', { name: '+ Arg' }));
    expect(t.steps()).toBe(before + 1);
    expect(t.data()['events']).toEqual([
      { name: 'closed', args: { reason: { type: 'enum', values: ['option1', 'option2'] } } },
    ]);
    const values = within(args).getByRole('textbox', { name: 'Values of closed.reason' });
    fireEvent.change(values, { target: { value: 'tap, timeout' } });
    fireEvent.blur(values);
    expect(t.data()['events']).toEqual([
      { name: 'closed', args: { reason: { type: 'enum', values: ['tap', 'timeout'] } } },
    ]);
    expect(unknownArgs()).toEqual([]);
    // Retype, rename and remove.
    fireEvent.change(within(args).getByRole('combobox', { name: 'Type of closed arg reason' }), {
      target: { value: 'string' },
    });
    const name = within(args).getByRole('textbox', { name: 'Name of closed arg reason' });
    fireEvent.change(name, { target: { value: 'why' } });
    fireEvent.blur(name);
    expect(t.data()['events']).toEqual([{ name: 'closed', args: { why: { type: 'string' } } }]);
    fireEvent.click(within(args).getByRole('button', { name: 'Remove closed arg why' }));
    expect(t.data()['events']).toEqual([{ name: 'closed' }]);
    expect(unknownArgs()).toHaveLength(1);
  });
});
