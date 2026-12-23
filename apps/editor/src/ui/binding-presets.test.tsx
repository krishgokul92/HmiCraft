/** Binding presets (10 § 10.4, P1): Map range…, Format number…, Switch on state…. */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { check, parse } from '@hmicraft/expr';
import {
  BindingPresetDialog,
  formatNumberExpr,
  literalFor,
  mapRangeExpr,
  numberExpr,
  presetsFor,
  quoteExpr,
  switchStateExpr,
  type PresetSources,
} from './BindingPresets';
import { ValueKindBadge, type ValueKindSources } from './value-kind';

afterEach(cleanup);

const GROUPS = [
  { name: 'speedMode', states: ['normal', 'warning', 'danger'] },
  { name: 'tab', states: ['home'] },
];

/** Sources that check bindings for syntax and against a tiny scope. */
const sources: PresetSources & ValueKindSources = {
  checkBinding: (source) => {
    const r = parse(source);
    if (!r.ok) return [r.error.message];
    // No scope here: only syntax, arity and type errors count.
    return check(source, { roots: {} })
      .filter((d) => d.severity === 'error' && d.code !== 'expr.unknownName')
      .map((d) => d.message);
  },
  stateGroups: () => GROUPS,
  tokensFor: () => [],
  stringKeys: () => [],
  addStringKey: () => true,
};

const parses = (source: string): boolean => parse(source).ok;

describe('10.4 binding presets: expressions', () => {
  it('offers presets by prop type', () => {
    expect(presetsFor('number')).toEqual(['mapRange', 'switchState']);
    expect(presetsFor('text')).toEqual(['formatNumber', 'switchState']);
    expect(presetsFor('color')).toEqual(['switchState']);
    expect(presetsFor('list')).toEqual([]);
  });

  it('writes literals the expression grammar accepts', () => {
    expect(numberExpr(-135)).toBe('-135');
    expect(numberExpr(0.5)).toBe('0.5');
    expect(numberExpr(1e-7)).toBe('0.0000001');
    expect(numberExpr(2e21)).toBe('2000000000000000000000');
    expect(() => numberExpr(Number.NaN)).toThrow();
    expect(quoteExpr("it's \\ok\n")).toBe("'it\\'s \\\\ok\\n'");
    for (const s of [numberExpr(-1e-7), quoteExpr("a'b\\c\td")]) expect(parses(s)).toBe(true);
    expect(literalFor('12.5', 'number')).toBe('12.5');
    expect(literalFor('x', 'number')).toBeUndefined();
    expect(literalFor('hug', 'size')).toBe("'hug'");
    expect(literalFor('true', 'boolean')).toBe('true');
    expect(literalFor('#FF0000FF', 'color')).toBe("'#FF0000FF'");
    expect(literalFor('Hello', 'text')).toBe("'Hello'");
  });

  it('builds Map range, Format number and Switch on state', () => {
    const map = mapRangeExpr({
      input: ' data.vehicle.speed ',
      inMin: 0,
      inMax: 240,
      outMin: -135,
      outMax: 135,
      clamp: true,
    });
    expect(map).toBe('mapRange(data.vehicle.speed, 0, 240, -135, 135, true)');
    expect(
      mapRangeExpr({ input: 'a + b', inMin: 0, inMax: 1, outMin: 0, outMax: 10, clamp: false }),
    ).toBe('mapRange(a + b, 0, 1, 0, 10)');
    const fmt = formatNumberExpr({
      input: 'data.ev.rangeKm',
      decimals: 1,
      grouping: true,
      prefix: '',
      suffix: ' km',
    });
    expect(fmt).toBe("formatNumber(data.ev.rangeKm, 1) + ' km'");
    expect(
      formatNumberExpr({ input: 'x', decimals: 0, grouping: false, prefix: '≈ ', suffix: '' }),
    ).toBe("'≈ ' + formatNumber(x, 0, false)");
    const sw = switchStateExpr('speedMode', [
      { state: 'normal', value: "'#FFFFFFFF'" },
      { state: 'warning', value: "'#FFB547FF'" },
      { state: 'danger', value: "'#FF6B5EFF'" },
    ]);
    expect(sw).toBe(
      "state.speedMode == 'normal' ? '#FFFFFFFF' : state.speedMode == 'warning' ? '#FFB547FF' : '#FF6B5EFF'",
    );
    expect(switchStateExpr('only', [{ state: 'a', value: '1' }])).toBe('1');
    for (const e of [map, fmt, sw]) expect(parses(e)).toBe(true);
  });
});

describe('10.4 binding presets: dialogs', () => {
  it('Map range… fills a mapRange call from the form and applies it', () => {
    const onApply = vi.fn();
    render(
      <BindingPresetDialog
        kind="mapRange"
        propType="number"
        sources={sources}
        displayed={135}
        onApply={onApply}
        onCancel={() => {}}
      />,
    );
    const dialog = screen.getByRole('dialog', { name: 'Map range' });
    const apply = within(dialog).getByRole('button', { name: 'Apply' });
    expect((apply as HTMLButtonElement).disabled).toBe(true);
    expect(within(dialog).getByText('Enter the input expression.')).toBeTruthy();
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Input expression' }), {
      target: { value: 'data.vehicle.speed' },
    });
    fireEvent.change(within(dialog).getByRole('spinbutton', { name: 'Input to' }), {
      target: { value: '240' },
    });
    fireEvent.change(within(dialog).getByRole('spinbutton', { name: 'Output from' }), {
      target: { value: '-135' },
    });
    expect(within(dialog).getByLabelText('Expression').textContent).toBe(
      'mapRange(data.vehicle.speed, 0, 240, -135, 135, true)',
    );
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /Keep the output/ }));
    fireEvent.click(apply);
    expect(onApply).toHaveBeenCalledWith('mapRange(data.vehicle.speed, 0, 240, -135, 135)');
  });

  it('Map range… refuses an empty input range', () => {
    render(
      <BindingPresetDialog
        kind="mapRange"
        propType="number"
        sources={sources}
        input="data.x"
        onApply={() => {}}
        onCancel={() => {}}
      />,
    );
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Input to' }), {
      target: { value: '0' },
    });
    expect(screen.getByText('The input range needs two different ends.')).toBeTruthy();
  });

  it('Format number… shows check errors and applies prefix, decimals and suffix', () => {
    const onApply = vi.fn();
    render(
      <BindingPresetDialog
        kind="formatNumber"
        propType="text"
        sources={sources}
        input="data.ev.rangeKm"
        onApply={onApply}
        onCancel={() => {}}
      />,
    );
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Decimals' }), {
      target: { value: '1' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'Text after' }), {
      target: { value: ' km' },
    });
    fireEvent.click(screen.getByRole('checkbox', { name: /Group thousands/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(onApply).toHaveBeenCalledWith("formatNumber(data.ev.rangeKm, 1, false) + ' km'");
    // A broken input does not apply.
    fireEvent.change(screen.getByRole('textbox', { name: 'Input expression' }), {
      target: { value: 'data.ev.rangeKm +' },
    });
    expect(screen.getByRole('button', { name: 'Apply' }).hasAttribute('disabled')).toBe(true);
  });

  it('Switch on state… asks one value per state of the chosen group', () => {
    const onApply = vi.fn();
    const onCancel = vi.fn();
    render(
      <BindingPresetDialog
        kind="switchState"
        propType="number"
        sources={sources}
        displayed={1}
        onApply={onApply}
        onCancel={onCancel}
      />,
    );
    expect(screen.getByRole('combobox', { name: 'State group' })).toBeTruthy();
    expect(screen.getByText('(and anything else)')).toBeTruthy();
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Value in warning' }), {
      target: { value: '0.5' },
    });
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Value in danger' }), {
      target: { value: '' },
    });
    expect(screen.getByText('Enter a number for danger.')).toBeTruthy();
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Value in danger' }), {
      target: { value: '0' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(onApply).toHaveBeenCalledWith(
      "state.speedMode == 'normal' ? 1 : state.speedMode == 'warning' ? 0.5 : 0",
    );
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onCancel).toHaveBeenCalled();
  });

  it('Switch on state… explains when the document has no state groups', () => {
    render(
      <BindingPresetDialog
        kind="switchState"
        propType="color"
        sources={{ ...sources, stateGroups: () => [] }}
        onApply={() => {}}
        onCancel={() => {}}
      />,
    );
    expect(screen.getByText(/no state groups/)).toBeTruthy();
  });
});

describe('10.4 binding presets from the value-kind badge (07 § 7.6)', () => {
  it('lists the presets for the prop type and writes a binding with the old value as fallback', () => {
    const onSet = vi.fn();
    render(
      <ValueKindBadge
        value={0.8}
        propType="number"
        displayed={0.8}
        sources={sources}
        onSet={onSet}
      />,
    );
    fireEvent.click(screen.getByTitle('literal value — click to change'));
    const items = screen.getAllByRole('menuitem').map((m) => m.textContent);
    expect(items).toContain('ƒ Map range…');
    expect(items).toContain('ƒ Switch on state…');
    expect(items).not.toContain('ƒ Format number…');
    fireEvent.click(screen.getByRole('menuitem', { name: 'ƒ Map range…' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Input expression' }), {
      target: { value: 'data.ev.soc' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(onSet).toHaveBeenCalledWith({
      $bind: 'mapRange(data.ev.soc, 0, 100, 0, 0.8, true)',
      fallback: 0.8,
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('starts Map range… from the current binding', () => {
    const onSet = vi.fn();
    render(
      <ValueKindBadge
        value={{ $bind: 'data.vehicle.speed', fallback: 0 }}
        propType="number"
        displayed={0}
        sources={sources}
        onSet={onSet}
      />,
    );
    fireEvent.click(screen.getByTitle('binding value — click to change'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'ƒ Map range…' }));
    expect(
      (screen.getByRole('textbox', { name: 'Input expression' }) as HTMLInputElement).value,
    ).toBe('data.vehicle.speed');
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(onSet).toHaveBeenCalledWith({
      $bind: 'mapRange(data.vehicle.speed, 0, 100, 0, 1, true)',
      fallback: 0,
    });
  });
});
