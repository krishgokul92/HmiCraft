/**
 * Fields that take over their text when they are left (07 § 7.6). A value can change while such a
 * field has the focus and nothing is typed in it: a file changed on disk, an undo, Claude. Leaving
 * the field must not put the old value back.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CommitNumber, CommitText } from '../panels/DataFieldForms';
import { GridTracksField } from '../panels/GridSection';
import { ColorField, FieldRow, NumberField, TextField } from './fields';

afterEach(cleanup);

interface Case {
  name: string;
  field(value: string, take: (v: unknown) => void): ReactNode;
  /** The value at first, the one that comes in, and what is typed. */
  values: [string, string, string];
}

const CASES: Case[] = [
  {
    name: 'NumberField',
    field: (v, take) => <NumberField label="f" value={Number(v)} onChange={take} />,
    values: ['10', '20', '30'],
  },
  {
    name: 'TextField',
    field: (v, take) => <TextField label="f" value={v} onChange={take} />,
    values: ['one', 'two', 'three'],
  },
  {
    name: 'TextField with lines',
    field: (v, take) => <TextField label="f" value={v} multiline onChange={take} />,
    values: ['one', 'two', 'three'],
  },
  {
    name: 'ColorField',
    field: (v, take) => <ColorField label="f" value={v} onChange={take} />,
    values: ['#112233FF', '#445566FF', '#778899FF'],
  },
  {
    name: 'CommitText',
    field: (v, take) => <CommitText label="f" value={v} disabled={false} onCommit={take} />,
    values: ['one', 'two', 'three'],
  },
  {
    name: 'CommitNumber',
    field: (v, take) => (
      <CommitNumber label="f" value={Number(v)} disabled={false} onCommit={take} />
    ),
    values: ['10', '20', '30'],
  },
  {
    name: 'GridTracksField',
    field: (v, take) => <GridTracksField label="f" value={[v]} disabled={false} onChange={take} />,
    values: ['10', '1fr', 'auto'],
  },
];

describe.each(CASES)('07.6 $name', ({ field, values: [first, second, typed] }) => {
  const setup = () => {
    const take = vi.fn();
    const { rerender } = render(field(first, take));
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: /^f( 1)?$/ });
    input.focus();
    return { take, input, change: (v: string) => rerender(field(v, take)) };
  };

  it('follows a change from elsewhere while it only has the focus', () => {
    const { take, input, change } = setup();
    change(second);
    expect(input.value).toBe(second);
    input.blur();
    expect(take).not.toHaveBeenCalled();
    expect(input.value).toBe(second);
  });

  it('what is being typed stays, and counts', () => {
    const { take, input, change } = setup();
    fireEvent.change(input, { target: { value: typed } });
    change(second);
    expect(input.value).toBe(typed);
    input.blur();
    expect(take).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(take.mock.calls[0])).toContain(typed);
  });

  it('Escape drops what was typed', () => {
    const { take, input } = setup();
    fireEvent.change(input, { target: { value: typed } });
    fireEvent.keyDown(input, { key: 'Escape' });
    input.blur();
    expect(take).not.toHaveBeenCalled();
    expect(input.value).toBe(first);
  });
});

describe('07.6 a press on the name of a field', () => {
  it('goes to its checkbox, but presses no button', () => {
    const remove = vi.fn();
    render(
      <>
        <FieldRow label="shadow">
          <button type="button" onClick={remove}>
            Remove
          </button>
        </FieldRow>
        <FieldRow label="visible">
          <input type="checkbox" />
        </FieldRow>
      </>,
    );
    fireEvent.click(screen.getByText('shadow'));
    expect(remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Remove'));
    expect(remove).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText('visible'));
    expect(screen.getByRole<HTMLInputElement>('checkbox').checked).toBe(true);
  });
});
