/**
 * SVG parts of the scene tab overlay (07 § 7.14): the transform gizmo, selection boxes, the
 * marquee, the View-through-camera aspect frame and the axis triad. Gizmo parts carry
 * `data-gizmo` and `data-axis` so pointer handlers can tell which handle was hit.
 */
import type { Vector3 } from 'three';

import {
  GIZMO_PX,
  boxPath,
  ellipsePoints,
  gizmoLayout,
  planeAxes,
  polylinePath,
  project,
  ringBasis,
  triad,
  worldAxes,
  AXES,
  type Axis,
  type GizmoHandle,
  type GizmoMode,
  type GizmoSpace,
  type ScreenPoint,
} from './gizmo-math';
import type { Rect } from './orbit';
import type { Bounds3D, View3D } from './player3d';

/** Reads the gizmo handle an event target belongs to. */
export function handleOf(el: EventTarget | null): GizmoHandle | null {
  const d = (el as Element | null)?.closest?.('[data-gizmo]') as SVGElement | HTMLElement | null;
  const kind = d?.dataset.gizmo;
  const axis = d?.dataset.axis as Axis | undefined;
  if (kind === 'center') return { kind: 'center' };
  if ((kind === 'axis' || kind === 'plane') && axis && AXES.includes(axis)) return { kind, axis };
  return null;
}

function line(a: ScreenPoint, b: ScreenPoint): string {
  return `M${a[0].toFixed(1)},${a[1].toFixed(1)}L${b[0].toFixed(1)},${b[1].toFixed(1)}`;
}

/**
 * The transform gizmo at a node. In local space (always for scale) its axes are the node's local
 * axes, which a non-uniformly scaled, rotated parent skews; rotate rings are then the ellipses
 * the node's points move on.
 */
export function Gizmo({
  view,
  frame,
  mode,
  space,
  active,
}: {
  view: View3D;
  frame: {
    position: Vector3;
    axes: Readonly<Record<Axis, Vector3>>;
    basis: Readonly<Record<Axis, Vector3>>;
  };
  mode: GizmoMode;
  space: GizmoSpace;
  /** The handle being dragged, highlighted. */
  active: GizmoHandle | null;
}) {
  const local = mode === 'scale' || space === 'local';
  const axes = local ? frame.axes : worldAxes();
  const basis = local ? frame.basis : axes;
  const origin = frame.position;
  const layout = gizmoLayout(view, origin, axes);
  if (!layout) return null;
  const o = layout.origin;
  const isActive = (h: GizmoHandle) =>
    active !== null &&
    active.kind === h.kind &&
    (h.kind === 'center' || (active.kind !== 'center' && active.axis === h.axis));
  const cls = (base: string, h: GizmoHandle) => `${base}${isActive(h) ? ' active' : ''}`;

  if (mode === 'rotate') {
    return (
      <g className="gizmo rotate" aria-label="Rotate gizmo">
        <circle
          className={cls('g-view-ring', { kind: 'center' })}
          data-gizmo="center"
          cx={o[0]}
          cy={o[1]}
          r={GIZMO_PX * 1.15}
        />
        {AXES.map((a) => {
          const [u, w] = ringBasis(basis, a);
          const d = polylinePath(ellipsePoints(view, origin, u, w, layout.length * 0.9, 72));
          return (
            <g
              key={a}
              data-gizmo="axis"
              data-axis={a}
              className={cls(`g-ring g-${a}`, { kind: 'axis', axis: a })}
            >
              <path className="g-hit" d={d} />
              <path className="g-stroke" d={d} />
            </g>
          );
        })}
      </g>
    );
  }

  return (
    <g className={`gizmo ${mode}`} aria-label={mode === 'move' ? 'Move gizmo' : 'Scale gizmo'}>
      {mode === 'move' &&
        AXES.map((n) => {
          const [a, b] = planeAxes(n);
          const L = layout.length;
          const pts = [
            [0.2, 0.2],
            [0.42, 0.2],
            [0.42, 0.42],
            [0.2, 0.42],
          ].map(([u, w]) =>
            project(
              view,
              origin
                .clone()
                .add(axes[a].clone().multiplyScalar(u! * L))
                .add(axes[b].clone().multiplyScalar(w! * L)),
            ),
          );
          if (pts.some((p) => p === null)) return null;
          return (
            <polygon
              key={`p${n}`}
              className={cls(`g-plane g-${n}`, { kind: 'plane', axis: n })}
              data-gizmo="plane"
              data-axis={n}
              points={pts.map((p) => `${p!.x.toFixed(1)},${p!.y.toFixed(1)}`).join(' ')}
            />
          );
        })}
      {AXES.map((a) => {
        const tip = layout.tips[a];
        if (!tip) return null;
        const d = line(o, tip);
        return (
          <g
            key={a}
            data-gizmo="axis"
            data-axis={a}
            className={cls(`g-axis g-${a}`, { kind: 'axis', axis: a })}
          >
            <path className="g-hit" d={d} />
            <path className="g-stroke" d={d} />
            {mode === 'move' ? (
              <circle className="g-tip" cx={tip[0]} cy={tip[1]} r={5} />
            ) : (
              <rect className="g-tip" x={tip[0] - 4.5} y={tip[1] - 4.5} width={9} height={9} />
            )}
          </g>
        );
      })}
      {mode === 'move' ? (
        <circle
          className={cls('g-center', { kind: 'center' })}
          data-gizmo="center"
          cx={o[0]}
          cy={o[1]}
          r={6}
        />
      ) : (
        <rect
          className={cls('g-center', { kind: 'center' })}
          data-gizmo="center"
          x={o[0] - 6}
          y={o[1] - 6}
          width={12}
          height={12}
        />
      )}
    </g>
  );
}

export function SelectionBoxes({
  view,
  boxes,
}: {
  view: View3D;
  boxes: readonly { key: string; bounds: Bounds3D; part: boolean }[];
}) {
  return (
    <g className="selection-boxes">
      {boxes.map((b) => (
        <path
          key={b.key}
          className={b.part ? 'sel-box part' : 'sel-box'}
          d={boxPath(view, b.bounds.min, b.bounds.max)}
        />
      ))}
    </g>
  );
}

/** The marquee being dragged (07 § 7.3). */
export function Marquee({ rect }: { rect: Rect }) {
  return (
    <rect className="scene-marquee" x={rect.x} y={rect.y} width={rect.width} height={rect.height} />
  );
}

/** Darkens the area outside the viewport-aspect frame while viewing through a camera. */
export function AspectFrame({
  width,
  height,
  frame,
  label,
}: {
  width: number;
  height: number;
  frame: Rect;
  label: string;
}) {
  const f = frame;
  return (
    <g className="aspect-frame" aria-label="Camera frame">
      <path
        className="af-mask"
        fillRule="evenodd"
        d={`M0,0H${width}V${height}H0Z M${f.x},${f.y}h${f.width}v${f.height}h${-f.width}Z`}
      />
      <rect className="af-border" x={f.x} y={f.y} width={f.width} height={f.height} />
      <text className="af-label" x={f.x + 6} y={f.y - 5}>
        {label}
      </text>
    </g>
  );
}

const TRIAD_PX = 26;

/** Orientation triad (07 § 7.14 axis gizmo); clicking an axis looks along it (Shift: from −). */
export function AxisTriad({
  view,
  at,
  onAlign,
}: {
  view: View3D;
  at: ScreenPoint;
  onAlign(axis: Axis, negative: boolean): void;
}) {
  return (
    <g className="axis-triad" aria-label="View axes">
      <circle className="triad-bg" cx={at[0]} cy={at[1]} r={TRIAD_PX + 12} />
      {triad(view, TRIAD_PX).map((t) => {
        const end: ScreenPoint = [at[0] + t.dx, at[1] + t.dy];
        return (
          <g
            key={t.axis}
            className={`triad-axis g-${t.axis}${t.depth > 0.2 ? ' away' : ''}`}
            role="button"
            aria-label={`View from +${t.axis.toUpperCase()}`}
            onPointerDown={(e) => {
              e.stopPropagation();
              onAlign(t.axis, e.shiftKey);
            }}
          >
            <path className="g-stroke" d={line(at, end)} />
            <circle cx={end[0]} cy={end[1]} r={8} />
            <text x={end[0]} y={end[1] + 3.5} textAnchor="middle">
              {t.axis.toUpperCase()}
            </text>
          </g>
        );
      })}
    </g>
  );
}
