/**
 * What the window keeps an eye on for all fields and panels, because the browser alone does it in
 * another way (07 § 7.6, § 7.18):
 *
 * - Typed text counts before the next press does anything. A browser lets go of a field only after
 *   the press was heard: a number typed for one key would go to the key that was pressed.
 * - Undo in a field stays in that field. A browser has one undo for all fields of the page: with
 *   nothing left to take back it would go on in the field that was used before, for whatever that
 *   field shows by now.
 * - The panel that had the focus last. When what had it is gone (a deleted key, a closed popup) or
 *   was left with Enter, the page itself has the focus, but the keys are still that panel's.
 */
import { flushSync } from 'react-dom';

import { holdsText } from '../ui/commit-field';

type TextElement = HTMLInputElement | HTMLTextAreaElement;

/** The field that was typed in last: that is what the browser's undo is about. */
interface Typing {
  field: TextElement;
  /** Its text before the first key. */
  before: string;
  /** Its text after the last one. Another text was put there by the program. */
  now: string;
  /** Steps that were taken back and can be done again. */
  undone: number;
}

let typing: Typing | null = null;
let lastPanel: Element | null = null;

/** True when the browser can take back something typed in the field, or with `redo` do it again. */
export function hasTyped(t: EventTarget | null, redo = false): boolean {
  if (typing === null || typing.field !== t || typing.field.value !== typing.now) return false;
  return redo ? typing.undone > 0 : typing.now !== typing.before;
}

/**
 * Runs `act` as soon as no typed text waits in a field. For what comes from elsewhere, as Claude
 * showing a layer: a number that is being typed belongs to the layer that was selected until then.
 * A message to Claude belongs to no layer.
 */
export function afterTyping(act: () => void): void {
  const field = document.activeElement;
  if (!holdsText(field) || !hasTyped(field) || field.closest('.chat-panel') !== null) act();
  else field.addEventListener('blur', () => setTimeout(act), { once: true });
}

/** What had the focus last, or was pressed: something in a panel or its tab. Null elsewhere. */
export const lastPlace = (): Element | null => (lastPanel?.isConnected === true ? lastPanel : null);

function notePlace(t: Element): void {
  const place = t.closest('[data-keys], [role="tab"], [role="tabpanel"]');
  // A popup or a menu belongs to the place that it was opened from.
  if (place !== null || !t.closest('[role="dialog"], [role="menu"], [role="menubar"]'))
    lastPanel = place;
}

/** A press on a scroll bar: the browser leaves the focus where it is. */
function onScrollBar(e: PointerEvent, t: Element): boolean {
  if (t.scrollHeight <= t.clientHeight && t.scrollWidth <= t.clientWidth) return false;
  const r = t.getBoundingClientRect();
  return (
    e.clientX >= r.left + t.clientLeft + t.clientWidth ||
    e.clientY >= r.top + t.clientTop + t.clientHeight
  );
}

function onPress(e: PointerEvent): void {
  const t = e.target;
  if (!(t instanceof Element)) return;
  notePlace(t);
  const field = document.activeElement;
  if (!holdsText(field) || field.contains(t) || onScrollBar(e, t)) return;
  // Suggestions and the like: a press there leaves the field open.
  if (t.closest('[data-keeps-focus]')) return;
  flushSync(() => field.blur());
}

function onFocus(e: FocusEvent): void {
  if (e.target instanceof Element) notePlace(e.target);
}

function onBeforeInput(e: InputEvent): void {
  const t = e.target;
  if (e.inputType === 'historyUndo' || e.inputType === 'historyRedo') {
    if (!hasTyped(t, e.inputType === 'historyRedo')) e.preventDefault();
  } else if (
    (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) &&
    (typing?.field !== t || t.value !== typing.now)
  )
    typing = { field: t, before: t.value, now: t.value, undone: 0 };
}

function onInput(e: Event): void {
  if (typing === null || typing.field !== e.target) return;
  const type = (e as InputEvent).inputType;
  // The small arrows of a number field: the browser cannot take them back.
  if (!type) typing = null;
  else {
    typing.now = typing.field.value;
    if (type === 'historyUndo') typing.undone++;
    else if (type === 'historyRedo') typing.undone--;
    else typing.undone = 0;
  }
}

/** Watches the window while a project is open; gives the function that ends it. */
export function watchFocus(): () => void {
  window.addEventListener('pointerdown', onPress, true);
  window.addEventListener('focusin', onFocus, true);
  window.addEventListener('beforeinput', onBeforeInput, true);
  window.addEventListener('input', onInput, true);
  return () => {
    window.removeEventListener('pointerdown', onPress, true);
    window.removeEventListener('focusin', onFocus, true);
    window.removeEventListener('beforeinput', onBeforeInput, true);
    window.removeEventListener('input', onInput, true);
    typing = null;
    lastPanel = null;
  };
}
