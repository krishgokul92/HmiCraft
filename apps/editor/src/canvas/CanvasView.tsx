/**
 * The design canvas of one document (07 § 7.3): the PixiJS canvas rendered by a design-mode
 * player, an SVG overlay for selection, handles, guides and previews, and rulers.
 */
import type React from 'react';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';

import { findNode, rootNode, type NodeData } from '../project/nodes';
import { useCanvasPrefs } from '../state/canvas-prefs';
import { docView, useEditor } from '../state/editor-store';
import { pickedTarget, usePickTarget } from '../state/pick-target';
import { useTransitionPreview } from '../state/state-preview';
import { useTimeline, type TimelineState } from '../state/timeline-store';
import {
  CanvasController,
  type CanvasContext,
  type PointerInfo,
  type PointerTarget,
  type Transient,
} from './controller';
import { CanvasEngine, type EngineDeps } from './engine';
import { gridFeedback } from './grid-lines';
import { add, apply as applyMat, scale as scaleVec, sub, type Quad, type Vec2 } from './geometry';
import { DOC_DRAG_TYPE, registerController, registerEngine } from './registry';
import { ASSET_DRAG_TYPE, assetHost } from '../assets/asset-controller';
import { SceneView } from '../scene3d/SceneView';
import { Ruler, RULER_SIZE } from './Ruler';
import { HANDLES, handlePoint, type Handle } from './transform';
import { CanvasHints } from './CanvasHints';
import { CanvasMinimap } from './Minimap';
import { GuideOverlay } from './GuideOverlay';
import { PathOverlay } from './PathOverlay';
import { designToScreen, fitView, type ViewState } from './viewport';
import type { CanvasActions } from './controller';
import type { DeviceProfile } from '@hmicraft/schema';

export interface CanvasViewProps {
  docId: string;
  deps: EngineDeps;
  actions: CanvasActions;
  device(): DeviceProfile;
  pickImage(): Promise<string | null>;
}

const ROTATE_OFFSET = 24;

function toScreenQuad(v: ViewState, q: Quad): Quad {
  return [
    designToScreen(v, q[0]),
    designToScreen(v, q[1]),
    designToScreen(v, q[2]),
    designToScreen(v, q[3]),
  ];
}

function poly(q: Quad): string {
  return q.map((p) => `${p[0]},${p[1]}`).join(' ');
}

/** Screen position of a handle on a screen-space quad. */
/** Point at normalized (u, v) of a box drawn as a quad (corners TL, TR, BR, BL). */
function quadPoint(q: Quad, u: number, v: number): Vec2 {
  const top = add(q[0], scaleVec(sub(q[1], q[0]), u));
  const bottom = add(q[3], scaleVec(sub(q[2], q[3]), u));
  return add(top, scaleVec(sub(bottom, top), v));
}

const ALIGN_BUTTONS: {
  title: string;
  glyph: string;
  run: (c: CanvasController) => void;
  min: number;
}[] = [
  { title: 'Align left', glyph: '⇤', run: (c) => c.align('left'), min: 2 },
  { title: 'Align horizontal centers', glyph: '↔', run: (c) => c.align('center'), min: 2 },
  { title: 'Align right', glyph: '⇥', run: (c) => c.align('right'), min: 2 },
  { title: 'Align top', glyph: '⤒', run: (c) => c.align('top'), min: 2 },
  { title: 'Align vertical centers', glyph: '↕', run: (c) => c.align('middle'), min: 2 },
  { title: 'Align bottom', glyph: '⤓', run: (c) => c.align('bottom'), min: 2 },
  { title: 'Distribute horizontally', glyph: '⋯', run: (c) => c.distribute('x'), min: 3 },
  { title: 'Distribute vertically', glyph: '⋮', run: (c) => c.distribute('y'), min: 3 },
  { title: 'Match width', glyph: 'W', run: (c) => c.matchSize('width'), min: 2 },
  { title: 'Match height', glyph: 'H', run: (c) => c.matchSize('height'), min: 2 },
];

function handleOnQuad(q: Quad, h: Handle): Vec2 {
  const [u, v] = handlePoint(h, 1, 1);
  const top = add(q[0], scaleVec(sub(q[1], q[0]), u));
  const bottom = add(q[3], scaleVec(sub(q[2], q[3]), u));
  return add(top, scaleVec(sub(bottom, top), v));
}

/** A document tab: scene3d documents open in the 3D scene editor (07 § 7.14), others in 2D. */
export function CanvasView(props: CanvasViewProps) {
  const kind = useEditor((s) => s.session?.store.getDoc(props.docId)?.kind);
  return kind === 'scene3d' ? (
    <SceneView
      docId={props.docId}
      deps={props.deps}
      actions={props.actions}
      device={props.device}
    />
  ) : (
    <CanvasView2D {...props} />
  );
}

function CanvasView2D({ docId, deps, actions, device, pickImage }: CanvasViewProps) {
  const session = useEditor((s) => s.session);
  const revision = useEditor((s) => s.revision);
  const dv = useEditor((s) => docView(s, docId));
  const tool = useEditor((s) => s.tool);
  const areaRef = useRef<HTMLDivElement>(null);
  const readOnly = useEditor((s) => s.session?.store.readOnly ?? true);
  /** In-place text editing (07 § 7.3). */
  const [editing, setEditing] = useState<{ id: string; value: string } | null>(null);
  const canvasHostRef = useRef<HTMLDivElement>(null);
  const [engine, setEngine] = useState<CanvasEngine | null>(null);
  const [frameTick, setFrameTick] = useState(0);
  const [transient, setTransient] = useState<Transient>({});
  const [size, setSize] = useState({ width: 1, height: 1 });
  const [failure, setFailure] = useState<string | null>(null);

  // Engine lifecycle.
  useEffect(() => {
    const canvasHost = canvasHostRef.current;
    const area = areaRef.current;
    if (!session || !canvasHost || !area) return;
    const e = new CanvasEngine(session.store, docId, deps, device, () => {
      const st = useEditor.getState();
      return { theme: st.previewTheme, locale: st.previewLocale };
    });
    let alive = true;
    const rect = area.getBoundingClientRect();
    void e
      .init(
        canvasHost,
        Math.max(1, rect.width),
        Math.max(1, rect.height),
        window.devicePixelRatio || 1,
      )
      .then(
        () => {
          if (!alive) return;
          setEngine(e);
          registerEngine(docId, e);
          const st = useEditor.getState();
          const existing = docView(st, docId).view;
          const frame = e.frameRect();
          if (existing) e.setView(existing);
          else if (frame)
            st.setView(docId, fitView(frame, { width: rect.width, height: rect.height }));
        },
        (err: unknown) => {
          if (alive) setFailure(err instanceof Error ? err.message : String(err));
        },
      );
    const off = e.onFrame(() => setFrameTick((t) => t + 1));
    const ro = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      setSize({ width, height });
      e.resize(Math.max(1, width), Math.max(1, height), window.devicePixelRatio || 1);
    });
    ro.observe(area);
    return () => {
      alive = false;
      off();
      ro.disconnect();
      registerEngine(docId, null);
      e.dispose();
      setEngine(null);
    };
  }, [session, docId, deps, device]);

  useEffect(() => {
    if (engine && dv.view) engine.setView(dv.view);
  }, [engine, dv.view]);

  // Pinned state (07 § 7.5): the engine shows its overrides; switching groups unpins the old one.
  const pin = useEditor((s) => s.pinned[docId] ?? null);
  const lastPin = useRef<{ group: string; state: string } | null>(null);
  useEffect(() => {
    if (!engine) return;
    const prev = lastPin.current;
    if (prev && prev.group !== pin?.group) engine.pinState(prev.group, null);
    if (pin) engine.pinState(pin.group, pin.state);
    lastPin.current = pin;
  }, [engine, pin]);

  // Alt-click in the States panel previews a transition on the canvas (07 § 7.5).
  useTransitionPreview(docId, engine);

  // Timeline (07 § 7.8): while an animation is shown, the canvas shows it at the playhead
  // (05 § 5.16 scrubbing). A subscription, not a selector: preview playback moves the playhead
  // every frame and must not re-render this view.
  useEffect(() => {
    if (!engine) return;
    const apply = (s: TimelineState) =>
      engine.scrub(s.animation[docId] ?? null, s.playhead[docId] ?? 0);
    apply(useTimeline.getState());
    return useTimeline.subscribe((s, prev) => {
      if (
        s.animation[docId] !== prev.animation[docId] ||
        s.playhead[docId] !== prev.playhead[docId]
      )
        apply(s);
    });
  }, [engine, docId]);

  // Previewing another theme or locale reloads the player with new options.
  const previewTheme = useEditor((s) => s.previewTheme);
  const previewLocale = useEditor((s) => s.previewLocale);
  useEffect(() => {
    engine?.reload();
  }, [engine, previewTheme, previewLocale]);

  const controller = useMemo(() => {
    if (!engine) return null;
    const st = () => useEditor.getState();
    const ctx: CanvasContext = {
      engine,
      doc: () => rootNode(st().session?.store.getDoc(docId)),
      guides: () => {
        const g = (
          st().session?.store.getDoc(docId)?.data as
            { editor?: { guides?: { x?: number[]; y?: number[] } } } | undefined
        )?.editor?.guides;
        return { x: [...(g?.x ?? [])], y: [...(g?.y ?? [])] };
      },
      getView: () => docView(st(), docId).view ?? { scale: 1, x: 0, y: 0 },
      setView: (v) => st().setView(docId, v),
      selection: () => docView(st(), docId).selection,
      setSelection: (ids) => st().setSelection(docId, ids),
      scope: () => docView(st(), docId).scope,
      setScope: (id) => st().setScope(docId, id),
      tool: () => st().tool,
      setTool: (t) => st().setTool(t),
      snapping: () => st().snapping,
      grid: () => (st().grid.snap ? st().grid.size : null),
      actions,
      onTransient: (t) => setTransient((prev) => ({ ...prev, ...t })),
      pickImage,
      imageSize: (id) => {
        const s = st().session?.store.getDoc(id)?.data.stats as
          { width?: unknown; height?: unknown } | undefined;
        return typeof s?.width === 'number' && typeof s.height === 'number'
          ? { width: s.width, height: s.height }
          : null;
      },
      openDoc: (id) => {
        if (st().session?.store.getDoc(id)) st().openDoc(id);
      },
      editText: (id) => {
        const n = findNode(rootNode(st().session?.store.getDoc(docId)), id)?.node;
        const text = n?.props?.text;
        if (text === undefined || typeof text === 'string') setEditing({ id, value: text ?? '' });
        else st().toast('This text is a token, translation or binding: edit it in the Inspector.');
      },
    };
    return new CanvasController(ctx);
  }, [engine, docId, actions, pickImage]);

  useEffect(() => {
    if (!controller) return;
    registerController(docId, controller);
    return () => registerController(docId, null);
  }, [controller, docId]);

  const view = dv.view ?? { scale: 1, x: 0, y: 0 };

  const info = (
    e: {
      clientX: number;
      clientY: number;
      button: number;
      shiftKey: boolean;
      altKey: boolean;
      ctrlKey: boolean;
      metaKey: boolean;
    },
    target: PointerTarget,
  ): PointerInfo => {
    const r = areaRef.current!.getBoundingClientRect();
    return {
      screen: [e.clientX - r.left, e.clientY - r.top],
      button: e.button,
      shift: e.shiftKey,
      alt: e.altKey,
      ctrl: e.ctrlKey || e.metaKey,
      target,
    };
  };

  const targetOf = (el: EventTarget | null): PointerTarget => {
    const d = (el as Element | null)?.closest?.('[data-target]') as HTMLElement | SVGElement | null;
    const t = d?.dataset.target;
    if (t === 'rotate') return { kind: 'rotate' };
    if (t === 'pivot') return { kind: 'pivot' };
    if (t === 'handle') return { kind: 'handle', handle: d!.dataset.handle as Handle };
    if (t === 'guide')
      return { kind: 'guide', axis: d!.dataset.axis as 'x' | 'y', index: Number(d!.dataset.index) };
    if (t === 'pathPoint') return { kind: 'pathPoint', index: Number(d!.dataset.index) };
    return { kind: 'canvas' };
  };

  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!controller) return;
    // The Triggers panel's target eyedropper (07 § 7.7) takes this click instead of selecting.
    const pick = usePickTarget.getState().request;
    if (pick && pick.docId === docId && e.button === 0 && engine) {
      const d = controller.designPoint(info(e, { kind: 'canvas' }).screen);
      const path = pickedTarget(engine.pickPaths(d[0], d[1]), docId, pick.accepts);
      if (path !== null) pick.onPick(path);
      usePickTarget.getState().cancel();
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    areaRef.current?.parentElement?.focus();
    controller.pointerDown(info(e, targetOf(e.target)));
  };
  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!controller) return;
    const pi = info(e, { kind: 'canvas' });
    controller.pointerMove(pi);
    const d = controller.designPoint(pi.screen);
    useEditor.getState().setCursor([Math.round(d[0]), Math.round(d[1])]);
  };
  const onPointerUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    const r = areaRef.current?.getBoundingClientRect();
    const overRuler = r ? e.clientX < r.left || e.clientY < r.top : false;
    const axisTarget: PointerTarget = overRuler
      ? { kind: 'ruler', axis: e.clientY < (r?.top ?? 0) ? 'y' : 'x' }
      : { kind: 'canvas' };
    controller?.pointerUp(info(e, axisTarget));
  };

  // Wheel: zooms at the pointer (or scrolls, see `useCanvasPrefs`). Must be non-passive to
  // prevent page zoom.
  useEffect(() => {
    const area = areaRef.current;
    if (!area || !controller) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = area.getBoundingClientRect();
      controller.wheel(
        [e.clientX - r.left, e.clientY - r.top],
        e.deltaX,
        e.deltaY,
        { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey, alt: e.altKey },
        useCanvasPrefs.getState().wheelZooms,
      );
    };
    area.addEventListener('wheel', onWheel, { passive: false });
    return () => area.removeEventListener('wheel', onWheel);
  }, [controller]);

  // ---- overlay content ----------------------------------------------------------------------
  void revision;
  void frameTick;
  const doc = session?.store.getDoc(docId);
  const root = rootNode(doc);
  const guides = (doc?.data as { editor?: { guides?: { x?: number[]; y?: number[] } } } | undefined)
    ?.editor?.guides;
  const quads: { id: string; q: Quad }[] = [];
  if (engine) {
    for (const id of dv.selection) {
      const q = engine.worldQuad(id);
      if (q) quads.push({ id, q: toScreenQuad(view, q) });
    }
  }
  const hoverQuad =
    engine && transient.hover && !dv.selection.includes(transient.hover)
      ? engine.worldQuad(transient.hover)
      : null;
  const single = quads.length === 1 && dv.selection[0] !== root?.id ? quads[0]!.q : null;
  const scopeQuad = engine && dv.scope ? engine.worldQuad(dv.scope) : null;
  let rotateAt: Vec2 | null = null;
  let topMid: Vec2 | null = null;
  let pivotAt: Vec2 | null = null;
  if (single) {
    const pn = findNode(root, dv.selection[0]!)?.node;
    const pxv = typeof pn?.props?.pivotX === 'number' ? pn.props.pivotX : 0.5;
    const pyv = typeof pn?.props?.pivotY === 'number' ? pn.props.pivotY : 0.5;
    pivotAt = quadPoint(single, pxv, pyv);
    topMid = handleOnQuad(single, 'n');
    const center = handleOnQuad(single, 's');
    const up = sub(topMid, center);
    const len = Math.hypot(up[0], up[1]) || 1;
    rotateAt = add(topMid, scaleVec(up, ROTATE_OFFSET / len));
  }

  // Stack feedback (07 § 7.3): padding and gaps of a selected stack container.
  let stackOverlay: React.ReactNode = null;
  const stackSel =
    single && dv.selection.length === 1 ? findNode(root, dv.selection[0]!)?.node : null;
  if (
    engine &&
    stackSel &&
    (stackSel.props?.layout === 'stack' ||
      (stackSel.type === 'repeater' && stackSel.props?.layout === undefined))
  ) {
    const m = engine.worldMatrix(stackSel.id);
    const box = engine.layoutBox(stackSel.id);
    if (m && box) {
      const pad = stackSel.props?.padding;
      const [pt, pr, pb, pl] =
        typeof pad === 'number'
          ? [pad, pad, pad, pad]
          : Array.isArray(pad) && pad.length === 4
            ? (pad as number[])
            : [0, 0, 0, 0];
      const toScreen = (x: number, y: number) => designToScreen(view, applyMat(m, [x, y]));
      const rectPoly = (x: number, y: number, w: number, h: number) =>
        [toScreen(x, y), toScreen(x + w, y), toScreen(x + w, y + h), toScreen(x, y + h)]
          .map((p) => p.join(','))
          .join(' ');
      const parts: React.ReactNode[] = [];
      if (pt! > 0)
        parts.push(
          <polygon key="pt" className="stack-pad" points={rectPoly(0, 0, box.width, pt!)} />,
        );
      if (pb! > 0)
        parts.push(
          <polygon
            key="pb"
            className="stack-pad"
            points={rectPoly(0, box.height - pb!, box.width, pb!)}
          />,
        );
      if (pl! > 0)
        parts.push(
          <polygon
            key="pl"
            className="stack-pad"
            points={rectPoly(0, pt!, pl!, box.height - pt! - pb!)}
          />,
        );
      if (pr! > 0)
        parts.push(
          <polygon
            key="pr"
            className="stack-pad"
            points={rectPoly(box.width - pr!, pt!, pr!, box.height - pt! - pb!)}
          />,
        );
      const row = stackSel.props?.direction === 'row';
      const kids = (stackSel.children ?? [])
        .filter((c) => c.props?.ignoreLayout !== true)
        .map((c) => engine.layoutBox(c.id))
        .filter((b): b is NonNullable<typeof b> => b !== null);
      for (let i = 0; i + 1 < kids.length; i++) {
        const a = kids[i]!;
        const b = kids[i + 1]!;
        if (row && b.x > a.x + a.width)
          parts.push(
            <polygon
              key={`g${i}`}
              className="stack-gap"
              points={rectPoly(a.x + a.width, pt!, b.x - a.x - a.width, box.height - pt! - pb!)}
            />,
          );
        if (!row && b.y > a.y + a.height)
          parts.push(
            <polygon
              key={`g${i}`}
              className="stack-gap"
              points={rectPoly(pl!, a.y + a.height, box.width - pl! - pr!, b.y - a.y - a.height)}
            />,
          );
      }
      stackOverlay = <g className="stack-overlay">{parts}</g>;
    }
  }

  // P1 grid feedback (05 § 5.4.3): track lines and gaps of a selected grid container.
  let gridOverlay: React.ReactNode = null;
  if (engine && stackSel && stackSel.props?.layout === 'grid') {
    const m = engine.worldMatrix(stackSel.id);
    const fb = gridFeedback(engine.gridTracks(stackSel.id));
    if (m && (fb.lines.length > 0 || fb.gaps.length > 0)) {
      const toScreen = (x: number, y: number) => designToScreen(view, applyMat(m, [x, y]));
      gridOverlay = (
        <g className="grid-overlay">
          {fb.gaps.map(([x, y, w, h], i) => (
            <polygon
              key={`g${i}`}
              className="stack-gap"
              points={[
                toScreen(x, y),
                toScreen(x + w, y),
                toScreen(x + w, y + h),
                toScreen(x, y + h),
              ]
                .map((p) => p.join(','))
                .join(' ')}
            />
          ))}
          {fb.lines.map((l, i) => {
            const [x1, y1] = toScreen(l.from[0], l.from[1]);
            const [x2, y2] = toScreen(l.to[0], l.to[1]);
            return <line key={`l${i}`} className="grid-line" x1={x1} y1={y1} x2={x2} y2={y2} />;
          })}
        </g>
      );
    }
  }

  return (
    <div
      className={`canvas-host tool-${tool}${pin ? ' recording' : ''}`}
      tabIndex={-1}
      data-doc={docId}
    >
      {pin && (
        <div className="recording-banner" role="status">
          ● Recording: {pin.group} = {pin.state}
          <button
            type="button"
            className="link-btn"
            onClick={() => useEditor.getState().setPinned(docId, null)}
          >
            Stop
          </button>
        </div>
      )}
      {/* Dragging from the top ruler creates a horizontal guide (a y value), and vice versa. */}
      <Ruler
        axis="x"
        view={view}
        length={size.width}
        guides={guides?.x ?? []}
        onStartGuide={(e) => controller?.pointerDown(info(e, { kind: 'ruler', axis: 'y' }))}
      />
      <Ruler
        axis="y"
        view={view}
        length={size.height}
        guides={guides?.y ?? []}
        onStartGuide={(e) => controller?.pointerDown(info(e, { kind: 'ruler', axis: 'x' }))}
      />
      <div className="ruler-corner" style={{ width: RULER_SIZE, height: RULER_SIZE }} />
      <div
        className="canvas-area"
        ref={areaRef}
        onDragOver={(e) => {
          const types = e.dataTransfer.types;
          if (
            types.includes(DOC_DRAG_TYPE) ||
            (!readOnly && (types.includes(ASSET_DRAG_TYPE) || types.includes('Files')))
          ) {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
          }
        }}
        onDrop={(e) => {
          // 07 § 7.11: OS files are imported; images become image nodes, a glTF offers a scene.
          const assetId = e.dataTransfer.getData(ASSET_DRAG_TYPE);
          const files = [...(e.dataTransfer.files ?? [])];
          if (!readOnly && controller && (assetId || files.length > 0)) {
            e.preventDefault();
            const r = areaRef.current!.getBoundingClientRect();
            void assetHost()?.dropOnCanvas(docId, assetId ? { assetId } : { files }, [
              e.clientX - r.left,
              e.clientY - r.top,
            ]);
            return;
          }
          const raw = e.dataTransfer.getData(DOC_DRAG_TYPE);
          if (!raw || !controller) return;
          e.preventDefault();
          const d = JSON.parse(raw) as { docId: string; kind: string; name: string };
          if (d.docId === docId) return; // a document cannot contain itself
          const r = areaRef.current!.getBoundingClientRect();
          const at: Vec2 = [e.clientX - r.left, e.clientY - r.top];
          controller.insertDocument(
            d.kind === 'screen' ? 'navigator' : d.kind === 'scene3d' ? 'viewport3d' : 'instance',
            d.docId,
            d.name,
            at,
          );
        }}
      >
        <div className="canvas-layer" ref={canvasHostRef} />
        {failure && (
          <p className="canvas-failure" role="alert">
            The canvas could not start: {failure}.
            {/webgl/i.test(failure) ? ' HmiCraft needs WebGL2.' : ''}
          </p>
        )}
        <svg
          className="overlay"
          width={size.width}
          height={size.height}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onPointerLeave={() => useEditor.getState().setCursor(null)}
          onDoubleClick={(e) => controller?.doubleClick(info(e, { kind: 'canvas' }).screen)}
          onContextMenu={(e) => {
            e.preventDefault();
            if (!controller) return;
            const screen = info(e, { kind: 'canvas' }).screen;
            controller.selectAt(screen);
            // Everything drawn under the pointer, to pick from (07 § 7.3 "Select layer").
            const selected = docView(useEditor.getState(), docId).selection;
            const layers = controller.layersAt(screen).map((l) => ({
              ...l,
              selected: selected.includes(l.id),
              select: () => controller.selectLayer(l.id),
            }));
            useEditor.getState().setContextMenu({ x: e.clientX, y: e.clientY, layers });
          }}
        >
          {(guides?.x ?? []).map((g, i) => {
            const x = designToScreen(view, [g, 0])[0];
            return (
              <line
                key={`gx${i}`}
                className="ruler-guide"
                data-target="guide"
                data-axis="x"
                data-index={i}
                x1={x}
                x2={x}
                y1={0}
                y2={size.height}
              />
            );
          })}
          {(guides?.y ?? []).map((g, i) => {
            const y = designToScreen(view, [0, g])[1];
            return (
              <line
                key={`gy${i}`}
                className="ruler-guide"
                data-target="guide"
                data-axis="y"
                data-index={i}
                x1={0}
                x2={size.width}
                y1={y}
                y2={y}
              />
            );
          })}
          {transient.guidePreview && (
            <line
              className="ruler-guide preview"
              {...(transient.guidePreview.axis === 'x'
                ? {
                    x1: designToScreen(view, [transient.guidePreview.value, 0])[0],
                    x2: designToScreen(view, [transient.guidePreview.value, 0])[0],
                    y1: 0,
                    y2: size.height,
                  }
                : {
                    y1: designToScreen(view, [0, transient.guidePreview.value])[1],
                    y2: designToScreen(view, [0, transient.guidePreview.value])[1],
                    x1: 0,
                    x2: size.width,
                  })}
            />
          )}
          <GuideOverlay view={view} engine={engine} selection={dv.selection} />
          {scopeQuad && <polygon className="scope" points={poly(toScreenQuad(view, scopeQuad))} />}
          {hoverQuad && <polygon className="hover" points={poly(toScreenQuad(view, hoverQuad))} />}
          {quads.map(({ id, q }) => (
            <polygon key={id} className="selection" points={poly(q)} />
          ))}
          {single && topMid && rotateAt && (
            <g>
              <line
                className="rotate-stem"
                x1={topMid[0]}
                y1={topMid[1]}
                x2={rotateAt[0]}
                y2={rotateAt[1]}
              />
              <circle
                className="rotate-handle"
                data-target="rotate"
                cx={rotateAt[0]}
                cy={rotateAt[1]}
                r={5}
              />
              {pivotAt && (
                <g className="pivot" data-target="pivot">
                  <title>Pivot: Alt+drag to move it</title>
                  <circle cx={pivotAt[0]} cy={pivotAt[1]} r={4} />
                  <line x1={pivotAt[0] - 7} y1={pivotAt[1]} x2={pivotAt[0] + 7} y2={pivotAt[1]} />
                  <line x1={pivotAt[0]} y1={pivotAt[1] - 7} x2={pivotAt[0]} y2={pivotAt[1] + 7} />
                </g>
              )}
              {HANDLES.map((h) => {
                const p = handleOnQuad(single, h);
                return (
                  <rect
                    key={h}
                    className={`handle h-${h}`}
                    data-target="handle"
                    data-handle={h}
                    x={p[0] - 4}
                    y={p[1] - 4}
                    width={8}
                    height={8}
                  />
                );
              })}
            </g>
          )}
          {(transient.snapGuides ?? []).map((g, i) => {
            const a =
              g.axis === 'x'
                ? designToScreen(view, [g.value, g.from])
                : designToScreen(view, [g.from, g.value]);
            const b =
              g.axis === 'x'
                ? designToScreen(view, [g.value, g.to])
                : designToScreen(view, [g.to, g.value]);
            return (
              <line key={`s${i}`} className="snap-guide" x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} />
            );
          })}
          {(transient.spacing ?? []).flatMap((h, i) =>
            h.spans.map(([lo, hi], j) => {
              const a = designToScreen(view, h.axis === 'x' ? [lo, h.at] : [h.at, lo]);
              const b = designToScreen(view, h.axis === 'x' ? [hi, h.at] : [h.at, hi]);
              return (
                <line
                  key={`sp${i}-${j}`}
                  className="spacing-hint"
                  x1={a[0]}
                  y1={a[1]}
                  x2={b[0]}
                  y2={b[1]}
                />
              );
            }),
          )}
          {stackOverlay}
          {gridOverlay}
          {transient.stackInsert && (
            <line
              className="stack-insert"
              x1={designToScreen(view, transient.stackInsert.from)[0]}
              y1={designToScreen(view, transient.stackInsert.from)[1]}
              x2={designToScreen(view, transient.stackInsert.to)[0]}
              y2={designToScreen(view, transient.stackInsert.to)[1]}
            />
          )}
          {transient.marquee && (
            <MarqueeRect view={view} r={transient.marquee} className="marquee" />
          )}
          {transient.drawPreview && (
            <MarqueeRect view={view} r={transient.drawPreview} className="draw-preview" />
          )}
          <PathOverlay
            view={view}
            draft={transient.pathDraft}
            engine={engine}
            selected={
              dv.selection.length === 1 ? (findNode(root, dv.selection[0]!)?.node ?? null) : null
            }
            editable={!readOnly}
          />
        </svg>
        {!readOnly && controller && dv.selection.length >= 2 && (
          <div className="align-bar" role="toolbar" aria-label="Alignment">
            {ALIGN_BUTTONS.map((b) => (
              <button
                key={b.title}
                title={b.title}
                aria-label={b.title}
                disabled={dv.selection.length < b.min}
                onClick={() => b.run(controller)}
              >
                {b.glyph}
              </button>
            ))}
          </div>
        )}
        {editing && engine && (
          <TextEditBox
            quad={engine.worldQuad(editing.id)}
            view={view}
            initial={editing.value}
            onDone={(value) => {
              setEditing(null);
              if (value !== null && value !== editing.value)
                actions.setProps([{ nodeId: editing.id, prop: 'text', value }], 'Edit text');
              areaRef.current?.parentElement?.focus();
            }}
          />
        )}
        <CanvasHints
          drawing={tool !== 'select'}
          selected={dv.selection.map((id) => findNode(root, id)?.node.type ?? '')}
          inGroup={dv.scope !== null && dv.scope !== root?.id}
        />
        <CanvasMinimap
          docId={docId}
          engine={engine}
          controller={controller}
          selection={dv.selection}
          view={view}
          size={size}
          deps={deps}
          device={device}
        />
      </div>
      <CanvasKeys docId={docId} controller={controller} root={root} />
    </div>
  );
}

/** A textarea over a text node for in-place editing: Enter commits, Shift+Enter breaks, Esc cancels. */
function TextEditBox({
  quad,
  view,
  initial,
  onDone,
}: {
  quad: Quad | null;
  view: ViewState;
  initial: string;
  onDone(value: string | null): void;
}) {
  const [value, setValue] = useState(initial);
  const done = useRef(false);
  if (!quad) return null;
  const pts = quad.map((p) => designToScreen(view, p));
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  const finish = (v: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(v);
  };
  return (
    <textarea
      className="text-edit"
      aria-label="Edit text"
      autoFocus
      style={{
        left,
        top,
        width: Math.max(60, Math.max(...xs) - left),
        height: Math.max(24, Math.max(...ys) - top),
      }}
      value={value}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => finish(value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') finish(null);
        else if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          finish(value);
        }
      }}
    />
  );
}

function MarqueeRect({
  view,
  r,
  className,
}: {
  view: ViewState;
  r: { x: number; y: number; width: number; height: number };
  className: string;
}) {
  const p = designToScreen(view, [r.x, r.y]);
  return (
    <rect
      className={className}
      x={p[0]}
      y={p[1]}
      width={r.width * view.scale}
      height={r.height * view.scale}
    />
  );
}

/** Keyboard handling while this canvas's document is active (07 § 7.3, § 7.18). */
function CanvasKeys({
  docId,
  controller,
  root,
}: {
  docId: string;
  controller: CanvasController | null;
  root: NodeData | null;
}) {
  useEffect(() => {
    if (!controller) return;
    const onKey = (e: KeyboardEvent) => {
      if (useEditor.getState().activeDocId !== docId) return;
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === 'INPUT' ||
          t.tagName === 'TEXTAREA' ||
          t.tagName === 'SELECT' ||
          t.isContentEditable)
      )
        return;
      const ctrl = e.ctrlKey || e.metaKey;
      if (e.type === 'keyup') {
        if (e.code === 'Space') controller.spaceDown = false;
        return;
      }
      // P1 Path tool: Enter/Escape finish, Backspace removes the last anchor while drawing.
      if (!ctrl && controller.pathKey(e.key)) {
        e.preventDefault();
        return;
      }
      const step = e.shiftKey ? 10 : 1;
      let handled = true;
      if (e.code === 'Space') controller.spaceDown = true;
      else if (e.key === 'ArrowLeft') controller.nudge(-step, 0);
      else if (e.key === 'ArrowRight') controller.nudge(step, 0);
      else if (e.key === 'ArrowUp') controller.nudge(0, -step);
      else if (e.key === 'ArrowDown') controller.nudge(0, step);
      else if (e.key === 'Delete' || e.key === 'Backspace') controller.deleteSelection();
      else if (e.key === 'Escape') {
        // Esc clears the selection, then leaves the scope; once nothing is left, it unpins (07 § 7.5).
        const st = useEditor.getState();
        const dv = docView(st, docId);
        if (dv.selection.length === 0 && dv.scope === null && st.pinned[docId])
          st.setPinned(docId, null);
        else controller.escape();
      } else if (ctrl && e.key.toLowerCase() === 'a') controller.selectAll();
      else if (ctrl && e.key.toLowerCase() === 'd') controller.duplicateSelection();
      else if (ctrl && e.altKey && e.key.toLowerCase() === 'k')
        controller.createComponentFromSelection();
      else if (ctrl && e.key.toLowerCase() === 'c') controller.copy();
      else if (ctrl && e.key.toLowerCase() === 'x') controller.cut();
      else if (ctrl && e.key.toLowerCase() === 'v') controller.paste(e.shiftKey);
      else if (ctrl && e.key.toLowerCase() === 'g') {
        if (e.shiftKey) controller.ungroup();
        else controller.group();
      } else if (ctrl && (e.key === ']' || e.code === 'BracketRight'))
        controller.reorder(e.shiftKey ? Infinity : 1);
      else if (ctrl && (e.key === '[' || e.code === 'BracketLeft'))
        controller.reorder(e.shiftKey ? -Infinity : -1);
      else if (ctrl && e.key.toLowerCase() === 'l') controller.toggleFlag('locked');
      else if (ctrl && e.shiftKey && e.key.toLowerCase() === 'h') controller.toggleFlag('hidden');
      else if (ctrl && e.key === '0') controller.fit();
      else if (!ctrl && e.shiftKey && e.code === 'Digit2') controller.zoomToSelection();
      else if (!ctrl && e.shiftKey && e.code === 'Digit1') controller.showAll();
      else if (ctrl && e.key === '1') controller.zoom100();
      else if (ctrl && (e.key === '=' || e.key === '+')) controller.zoomStep(1);
      else if (ctrl && e.key === '-') controller.zoomStep(-1);
      else handled = false;
      if (handled) e.preventDefault();
      if (e.key.startsWith('Arrow') && !e.repeat) return;
    };
    const onKeyUpNudge = (e: KeyboardEvent) => {
      if (e.key.startsWith('Arrow')) useEditor.getState().session?.store.breakCoalescing();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    window.addEventListener('keyup', onKeyUpNudge);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
      window.removeEventListener('keyup', onKeyUpNudge);
    };
  }, [controller, docId, root]);
  return null;
}
