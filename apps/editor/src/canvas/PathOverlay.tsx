/**
 * Canvas overlay of the Path tool and point editing (07 § 7.3, P1): the pen draft (path,
 * anchors, handles) and, for one selected `path` node, its anchors as drag targets
 * (`data-target="pathPoint"`). Drawn in the overlay SVG in screen px.
 */
import { formatPathData, transformPath } from '@hmicraft/schema';

import type { NodeData } from '../project/nodes';
import { editStartsNow } from '../state/recording';
import type { CanvasEngine } from './engine';
import { apply } from './geometry';
import type { PathDraftView } from './path-editing';
import { pathAnchors } from './path-tool';
import { designToScreen, type ViewState } from './viewport';

export function PathOverlay({
  view,
  draft,
  engine,
  selected,
  editable,
}: {
  view: ViewState;
  draft: PathDraftView | null | undefined;
  engine: CanvasEngine | null;
  /** The single selected node, if any. */
  selected: NodeData | null;
  editable: boolean;
}) {
  const toScreen = (p: readonly [number, number]) => designToScreen(view, p);
  let anchors: React.ReactNode = null;
  if (editable && !draft && engine && selected?.type === 'path') {
    // The path that dragging a point changes: a pinned state's or a key's, else the design's.
    const starts = editStartsNow(engine.docId, (id, prop) => engine.displayed(id, prop));
    const d = starts.value(selected, 'd');
    const box = engine.layoutBox(selected.id);
    const world = engine.worldMatrix(selected.id);
    if (typeof d === 'string' && box && world) {
      const viewBox = starts.value(selected, 'viewBox') ?? null;
      const pts = pathAnchors(d, viewBox, box.width, box.height);
      anchors = (
        <g className="path-anchors">
          {pts.map((a) => {
            const [x, y] = toScreen(apply(world, a.at));
            return (
              <rect
                key={a.index}
                className="path-anchor"
                data-target="pathPoint"
                data-index={a.index}
                x={x - 3.5}
                y={y - 3.5}
                width={7}
                height={7}
              >
                <title>Drag to move this point</title>
              </rect>
            );
          })}
        </g>
      );
    }
  }
  if (!draft) return anchors;
  const s = view.scale;
  const d = formatPathData(transformPath(draft.commands, [s, 0, 0, s, view.x, view.y]), 2);
  return (
    <g className="path-draft">
      <path d={d} className="path-draft-line" fill="none" />
      {draft.handles.map(([a, b], i) => {
        const [x1, y1] = toScreen(a);
        const [x2, y2] = toScreen(b);
        return (
          <g key={`h${i}`} className="path-handle">
            <line x1={x1} y1={y1} x2={x2} y2={y2} />
            <circle cx={x2} cy={y2} r={3} />
          </g>
        );
      })}
      {draft.anchors.map((a, i) => {
        const [x, y] = toScreen(a);
        return (
          <rect
            key={`a${i}`}
            className={i === 0 && draft.closing ? 'path-anchor closing' : 'path-anchor'}
            x={x - 3.5}
            y={y - 3.5}
            width={7}
            height={7}
          />
        );
      })}
    </g>
  );
}
