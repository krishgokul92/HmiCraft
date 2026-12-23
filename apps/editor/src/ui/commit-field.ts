/**
 * Fields take over what was typed when they are left. Keys that act on the whole project while a
 * field is open (Ctrl+S, F5, closing the window) use this first, so that the value counts.
 */

/** Inputs without text. All others have an undo, a clipboard and arrow keys of their own. */
const NO_TEXT = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);

/** True for a field that is typed in; the others (checkbox, color…) report each change at once. */
export function holdsText(t: EventTarget | null): t is HTMLElement {
  if (t instanceof HTMLInputElement) return !NO_TEXT.has(t.type);
  return (
    t instanceof HTMLTextAreaElement || (t instanceof HTMLElement && t.isContentEditable === true)
  );
}

/**
 * Takes over the text of the field that has the focus, as if the user had left it, and gives the
 * focus back. A field marked `data-enter-only` drops its text when it is left: it stays as it is.
 */
export function commitActiveField(): void {
  const el = document.activeElement;
  if (!holdsText(el) || el.dataset['enterOnly'] !== undefined) return;
  el.blur();
  // After the page is drawn again: a rename field, for one, is gone then.
  setTimeout(() => {
    if (el.isConnected && document.activeElement === document.body)
      el.focus({ preventScroll: true });
  });
}
