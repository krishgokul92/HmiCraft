/**
 * Where a key press belongs (07 § 7.18). The canvas and the 3D scene hear the keys of the whole
 * window, so that a layer can be nudged right after a click in the toolbar, Layers or the
 * Inspector. Not theirs is what a field, a dialog or another handler takes, and what is pressed in
 * a panel with things of its own to select: Delete on an asset is not meant for the layer.
 */
import { useLiveEdit } from '../play/live-edit';
import { useEditor } from '../state/editor-store';
import { usePlay } from '../state/play-store';
import { holdsText } from '../ui/commit-field';
import { hasTyped, lastPlace } from './focus-watch';

/**
 * The keys that a panel keeps from the canvas (`data-keys` around the panel): all that edit, or
 * only those that delete. A state can be deleted like a layer, but only a layer can be nudged.
 */
export type PanelKeys = 'all' | 'delete';

/** True for every kind of field: also a checkbox and a list use letters, arrows and Space. */
export const isField = (t: EventTarget | null): boolean =>
  holdsText(t) || t instanceof HTMLInputElement || t instanceof HTMLSelectElement;

/** A modal dialog owns the keyboard: nothing changes behind it. */
export const modalOpen = (): boolean =>
  document.querySelector('[role="dialog"][aria-modal="true"]') !== null;

/** A field that shows its value, with nothing typed in it (`data-undo`, `typed-text.ts`). */
export const showsValue = (t: HTMLElement): boolean => t.dataset['undo'] === 'project';

/**
 * True when Ctrl+Z, or with `redo` Ctrl+Y, is the browser's: something typed in the field can be
 * taken back or done again. Else it is the project's.
 */
export const fieldUndoes = (t: EventTarget | null, redo = false): boolean =>
  hasTyped(t, redo) && (redo || !showsValue(t as HTMLElement));

/** The keys that the panel around `t` keeps. */
function panelKeys(t: Element): PanelKeys | null {
  if (t.closest('[role="dialog"], [role="menu"], [role="menubar"]')) return 'all';
  // On its tab or its empty space the panel counts that is shown there.
  const tab = t.closest('[role="tab"]')?.getAttribute('aria-controls');
  const area = tab ? document.getElementById(tab) : t.closest('[role="tabpanel"]');
  const panel = t.closest('[data-keys]') ?? area?.querySelector('[data-keys]');
  return (panel?.getAttribute('data-keys') as PanelKeys | undefined) ?? null;
}

/** True when text outside the canvas is marked: that is what Ctrl+C copies. */
function textMarked(t: Element): boolean {
  if (t.closest('.canvas-host, .scene-host')) return false;
  const marked = window.getSelection();
  return marked !== null && !marked.isCollapsed && marked.toString() !== '';
}

/**
 * What a key press means to the canvas or scene of `docId`: `edit` changes the selected layers,
 * `view` only pans and zooms (the focus is in a panel that keeps its keys), null is not for it.
 */
export function canvasKey(e: KeyboardEvent, docId: string): 'edit' | 'view' | null {
  if (e.defaultPrevented || useEditor.getState().activeDocId !== docId || modalOpen()) return null;
  // While Play runs its keys go to the prototype, unless live edit keeps the design editable.
  if (usePlay.getState().status !== 'stopped' && !useLiveEdit.getState().on) return null;
  const t = e.target;
  const ctrl = e.ctrlKey || e.metaKey;
  if (holdsText(t) || (isField(t) && !ctrl)) return null;
  if (!(t instanceof Element)) return 'edit';
  if (ctrl && /^[cx]$/i.test(e.key) && textMarked(t)) return null;
  // On the page itself when what had the focus is gone or was left: the panel still counts.
  const place = t === document.body ? lastPlace() : t;
  const kept = place === null ? null : panelKeys(place);
  if (kept === 'delete') return e.key === 'Delete' || e.key === 'Backspace' ? 'view' : 'edit';
  return kept === null ? 'edit' : 'view';
}
