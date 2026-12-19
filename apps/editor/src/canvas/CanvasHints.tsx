/**
 * A quiet tip in the canvas's lower left corner (07 § 7.3): one line, no box, that fits what you
 * do: drawing, nothing selected, a group or an instance selected, inside a group, something else
 * selected. The × hides it, kept on this computer; *Settings › Canvas* brings it back
 * (`useCanvasPrefs`).
 */
import { Fragment } from 'react';

import { useCanvasPrefs } from '../state/canvas-prefs';

const mod = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform) ? '⌘' : 'Ctrl';

/** A tip: parts in pairs of key and words, e.g. `[['Right-click', 'to choose any layer here']]`. */
export type CanvasTip = readonly (readonly [key: string, words: string])[];

export interface TipState {
  /** A tool other than Select is chosen. */
  drawing: boolean;
  /** The types of the selected nodes. */
  selected: readonly string[];
  /** A group was entered (double-click). */
  inGroup: boolean;
  wheelZooms: boolean;
}

/** The tip for what the canvas shows now. */
export function canvasTip(s: TipState): CanvasTip {
  if (s.drawing)
    return [
      ['Drag', 'to draw'],
      ['V', 'to select again'],
    ];
  if (s.selected.length === 0) {
    if (s.inGroup)
      return [
        ['Esc', 'goes back out of the group'],
        ['Right-click', 'to choose any layer here'],
      ];
    return [
      ['Right-click', 'to choose any layer here'],
      s.wheelZooms ? ['Wheel', 'zooms'] : [`${mod}+wheel`, 'zooms'],
    ];
  }
  if (s.selected.length === 1) {
    const type = s.selected[0];
    if (type === 'group')
      return [
        ['Double-click', 'to go inside'],
        ['Alt+click', 'selects what lies below'],
      ];
    if (type === 'instance')
      return [
        ['Double-click', 'opens its component'],
        ['Alt+click', 'selects what lies below'],
      ];
  }
  return [
    ['Alt+click', 'selects what lies below'],
    ['Shift+2', 'zooms to it'],
  ];
}

export function CanvasHints(props: Omit<TipState, 'wheelZooms'>) {
  const shown = useCanvasPrefs((s) => s.hints);
  const wheelZooms = useCanvasPrefs((s) => s.wheelZooms);
  const setHints = useCanvasPrefs((s) => s.setHints);
  if (!shown) return null;
  const tip = canvasTip({ ...props, wheelZooms });
  return (
    <div className="canvas-tip" role="note" aria-label="Canvas tip">
      {tip.map(([key, words], i) => (
        <Fragment key={key}>
          {i > 0 && <span className="canvas-tip-dot"> · </span>}
          <span className="canvas-tip-key">{key}</span> {words}
        </Fragment>
      ))}
      <button
        type="button"
        className="canvas-tip-close"
        title="Hide the tip (Settings › Canvas shows it again)"
        aria-label="Hide the canvas tip"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={() => setHints(false)}
      >
        ×
      </button>
    </div>
  );
}
