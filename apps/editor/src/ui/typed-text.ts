/**
 * Text that is typed into a field (07 § 7.6). Most fields take it over when they are left; Enter
 * leaves them. Escape drops what was typed: the field shows its value again.
 *
 * With only the focus a field follows its value: what changes from elsewhere in the meantime (a
 * file on disk, an undo) is not put back by leaving the field. Ctrl+Z is the project's then
 * (`data-undo`, `shell/key-target.ts`), and the browser's once something is typed.
 */
import { useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react';

type TextElement = HTMLInputElement | HTMLTextAreaElement;

/** Enter leaves a field of one line, Escape every field. Other keys are the field's own. */
function leaves(e: KeyboardEvent<TextElement>): boolean {
  return (
    e.key === 'Escape' || (e.key === 'Enter' && !(e.currentTarget instanceof HTMLTextAreaElement))
  );
}

/** The text of a field: `shown`, or what was typed in it. Leaving it gives the text to `take`. */
export function useTyped<E extends TextElement = HTMLInputElement>(
  shown: string,
  take: (text: string) => void,
) {
  const [text, setText] = useState<string | null>(null);
  /** The same, for the blur that a key brings: the state is not there yet. */
  const typed = useRef<string | null>(null);
  const type = (next: string | null) => {
    typed.current = next;
    setText(next);
  };
  return {
    value: text ?? shown,
    'data-undo': text === null ? 'project' : undefined,
    // Typed back to what it showed, it is as if nothing was typed.
    onChange: (e: ChangeEvent<E>) => type(e.target.value === shown ? null : e.target.value),
    onBlur: () => {
      const next = typed.current;
      type(null);
      if (next !== null) take(next);
    },
    onKeyDown: (e: KeyboardEvent<E>) => {
      if (!leaves(e)) return;
      if (e.key === 'Escape' && typed.current !== null) {
        // Only the text goes, not the dialog that the field is in.
        e.stopPropagation();
        type(null);
      }
      e.currentTarget.blur();
    },
  };
}

/**
 * The same keys for a field that keeps its text itself (`defaultValue`), as its `onKeyDown`:
 * Escape puts the text back that it came with, and leaving it then changes nothing.
 */
export function leaveByKey(e: KeyboardEvent<HTMLInputElement>): void {
  if (!leaves(e)) return;
  const field = e.currentTarget;
  if (e.key === 'Escape' && field.value !== field.defaultValue) {
    e.stopPropagation();
    field.value = field.defaultValue;
  }
  field.blur();
}

/** What `parse` gives for a text that is not a value yet, such as `-` or `1.` for a number. */
export const UNFINISHED = Symbol('unfinished');

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * A field whose text is stored with every key, as one undo step until it is left (`onChange` with
 * `coalesce`). The text stays as it was typed while it means the stored value: `0.0` is 0, and on
 * the way to `0.05`. Escape puts back the value from before the first key.
 */
export function useTypedLive(
  value: unknown,
  shown: string,
  parse: (text: string) => unknown,
  onChange: (value: unknown, coalesce: boolean) => void,
) {
  const [draft, setDraft] = useState<{ text: string; means: unknown; before: unknown } | null>(
    null,
  );
  // An undo or an edit from elsewhere counts, not the text.
  const typing = draft !== null && same(draft.means, value) ? draft : null;
  return {
    value: typing?.text ?? shown,
    'data-undo': typing === null ? 'project' : undefined,
    onChange: (e: ChangeEvent<HTMLInputElement>) => {
      const text = e.target.value;
      const next = parse(text);
      const before = typing === null ? value : typing.before;
      setDraft({ text, means: next === UNFINISHED ? value : next, before });
      if (next !== UNFINISHED && !same(next, value)) onChange(next, true);
    },
    onBlur: () => setDraft(null),
    onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => {
      if (!leaves(e)) return;
      if (e.key === 'Escape' && typing !== null) {
        e.stopPropagation();
        if (!same(typing.before, value)) onChange(typing.before, true);
      }
      e.currentTarget.blur();
    },
  };
}
