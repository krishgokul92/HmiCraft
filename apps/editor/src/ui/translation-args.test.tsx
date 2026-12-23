/**
 * Args of translated values (02 § 2.3: `{"$t": key, "args": {…}}`, 02 § 2.11 placeholders) in
 * the value-kind badge (07 § 7.6): picking a key whose text has placeholders asks for their args,
 * each a literal text or a binding; "Translation args…" edits them later.
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { parse } from '@hmicraft/expr';
import { argRows, argsFromRows, placeholdersOf } from './TranslationArgs';
import { ValueKindBadge, type ValueKindSources } from './value-kind';

afterEach(cleanup);

const sources: ValueKindSources = {
  checkBinding: (source) => {
    const r = parse(source);
    return r.ok ? [] : [r.error.message];
  },
  tokensFor: () => [],
  stringKeys: () => [
    { key: 'home.range', text: 'Range {km} km' },
    { key: 'home.title', text: 'Home' },
    { key: 'media.trackCount', text: '{n, plural, one {# track} other {# tracks}}' },
  ],
  addStringKey: vi.fn(),
};

function badge(value: unknown) {
  const onSet = vi.fn();
  render(
    <ValueKindBadge value={value} propType="text" displayed="x" sources={sources} onSet={onSet} />,
  );
  return onSet;
}

function pickKey(key: string) {
  fireEvent.click(screen.getByRole('button', { name: /•|文|ƒ|◆/ }));
  fireEvent.click(screen.getByRole('menuitem', { name: '文 Translated…' }));
  fireEvent.click(screen.getByText(key));
}

describe('02.11 placeholders of a string', () => {
  it('finds {name} and plural blocks, once each, in order', () => {
    expect(placeholdersOf('Range {km} km')).toEqual(['km']);
    expect(placeholdersOf('{n, plural, one {# track} other {# tracks}}')).toEqual(['n']);
    expect(placeholdersOf('{a} and {b} and {a}')).toEqual(['a', 'b']);
    // A malformed plural block: only plain {name} placeholders are filled.
    expect(placeholdersOf('{n, plural, one {x}} {m}')).toEqual(['x', 'm']);
    expect(placeholdersOf('{n, plural, =0 {none} other {{who} has #}}')).toEqual(['n', 'who']);
    expect(placeholdersOf('Home')).toEqual([]);
  });

  it('builds args from rows: empty rows are left out, binding fields are kept', () => {
    const rows = argRows(['km', 'unit'], {
      km: { $bind: 'data.range', fallback: 0 },
      extra: 5,
      tok: { $token: 'x' },
    });
    expect(rows.map((r) => [r.name, r.kind, r.text, r.inText])).toEqual([
      ['km', 'binding', 'data.range', true],
      ['unit', 'literal', '', true],
      ['extra', 'literal', '5', false],
      ['tok', 'other', '{"$token":"x"}', false],
    ]);
    expect(argsFromRows(rows)).toEqual({
      km: { $bind: 'data.range', fallback: 0 },
      extra: 5,
      tok: { $token: 'x' },
    });
  });
});

describe('02.3 $t args in the value-kind badge', () => {
  it('a key without placeholders is set at once, as before', () => {
    const onSet = badge('Home');
    pickKey('home.title');
    expect(onSet).toHaveBeenCalledWith({ $t: 'home.title' });
    expect(screen.queryByRole('group', { name: 'Translation args' })).toBeNull();
  });

  it('a key with placeholders asks for its args: a binding', () => {
    const onSet = badge('Range');
    pickKey('home.range');
    expect(onSet).not.toHaveBeenCalled();
    const editor = screen.getByRole('group', { name: 'Translation args' });
    expect(within(editor).getByText('Range {km} km')).toBeTruthy();
    fireEvent.change(within(editor).getByRole('combobox', { name: 'km kind' }), {
      target: { value: 'binding' },
    });
    const expr = within(editor).getByRole('textbox', { name: 'km expression' });
    fireEvent.change(expr, { target: { value: 'formatNumber(data.vehicle.rangeKm' } });
    expect(editor.querySelector('.error')).not.toBeNull();
    expect(
      (within(editor).getByRole('button', { name: 'Apply' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.change(expr, { target: { value: 'formatNumber(data.vehicle.rangeKm)' } });
    fireEvent.click(within(editor).getByRole('button', { name: 'Apply' }));
    expect(onSet).toHaveBeenCalledWith({
      $t: 'home.range',
      args: { km: { $bind: 'formatNumber(data.vehicle.rangeKm)' } },
    });
  });

  it('a literal arg, and no args at all when every row is empty', () => {
    const onSet = badge('n');
    pickKey('media.trackCount');
    const editor = screen.getByRole('group', { name: 'Translation args' });
    fireEvent.click(within(editor).getByRole('button', { name: 'Apply' }));
    expect(onSet).toHaveBeenLastCalledWith({ $t: 'media.trackCount' });
  });

  it('edits the args of a translated value later, keeping and removing args', () => {
    const onSet = badge({ $t: 'home.range', args: { km: 412, old: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: '文' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '文 Translation args…' }));
    const editor = screen.getByRole('group', { name: 'Translation args' });
    const km = within(editor).getByRole('textbox', { name: 'km value' }) as HTMLInputElement;
    expect(km.value).toBe('412');
    // `old` is not in the text: it can be removed.
    fireEvent.click(within(editor).getByRole('button', { name: 'Remove arg old' }));
    fireEvent.keyDown(km, { key: 'Enter' });
    expect(onSet).toHaveBeenCalledWith({ $t: 'home.range', args: { km: 412 } });
  });

  it('New key… with placeholders in the text goes on to the args', () => {
    const add = vi.fn(() => true);
    const onSet = vi.fn();
    vi.spyOn(window, 'prompt').mockReturnValue('home.speedLabel');
    render(
      <ValueKindBadge
        value="Speed {v}"
        propType="text"
        displayed="Speed {v}"
        sources={{ ...sources, addStringKey: add }}
        onSet={onSet}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '•' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '文 Translated…' }));
    fireEvent.click(screen.getByRole('button', { name: 'New key…' }));
    expect(add).toHaveBeenCalledWith('home.speedLabel', 'Speed {v}');
    expect(onSet).toHaveBeenCalledWith({ $t: 'home.speedLabel' });
    const editor = screen.getByRole('group', { name: 'Translation args' });
    fireEvent.change(within(editor).getByRole('textbox', { name: 'v value' }), {
      target: { value: '88' },
    });
    fireEvent.click(within(editor).getByRole('button', { name: 'Apply' }));
    expect(onSet).toHaveBeenLastCalledWith({ $t: 'home.speedLabel', args: { v: '88' } });
    vi.restoreAllMocks();
  });
});
