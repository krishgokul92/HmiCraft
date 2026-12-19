/**
 * The 3D scene editor tab (07 § 7.14): a design-mode player showing the scene full-frame
 * through the editor camera (perspective, ground grid, axes), an SVG overlay with selection
 * boxes, the marquee, the transform gizmo, the View-through-camera aspect frame and an axis
 * triad, a toolbar and the stats bar. Right-click opens the editor's context menu (07 § 7.3) on
 * the node under the pointer. Interaction logic lives in `SceneController`.
 */
import type { DeviceProfile } from '@hmicraft/schema';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';

import type { CanvasActions } from '../canvas/controller';
import type { EngineDeps } from '../canvas/engine';
import { rootNode } from '../project/nodes';
import { docView, useEditor } from '../state/editor-store';
import { usePlay } from '../state/play-store';
import { useLiveEdit } from '../play/live-edit';
import { useTransitionPreview } from '../state/state-preview';
import { useTimeline, type TimelineState } from '../state/timeline-store';
import { AspectFrame, AxisTriad, Gizmo, Marquee, SelectionBoxes, handleOf } from './GizmoOverlay';
import type { GizmoHandle, GizmoMode } from './gizmo-math';
import { assetOptions, cameraNodes, type NewNodeKind } from './scene-nodes';
import { SceneController } from './scene-controller';
import { SceneEngine } from './scene-engine';
import { registerSceneEngine, registerSceneView, notifySceneInfoChanged } from './scene-registry';
import { selectedPart, useScene3d } from './scene-store';
import { budgetStatus, formatCount, formatMB } from './stats';
import type { Rect } from './orbit';
import type { Bounds3D, RenderStats3D } from './player3d';
import { ASSET_DRAG_TYPE, assetHost } from '../assets/asset-controller';
import './scene3d.css';

export interface SceneViewProps {
  docId: string;
  deps: EngineDeps;
  actions: CanvasActions;
  device(): DeviceProfile;
}

/**
 * Debounce of the size check after a resize. The engine lays the scene out at the new size at
 * once through `Player.setDeviceProfile`; a player without it is reloaded here instead.
 */
const RESIZE_RELOAD_MS = 150;
const STATS_MS = 500;

const GIZMO_BUTTONS: { mode: GizmoMode; label: string; key: string; glyph: string }[] = [
  { mode: 'move', label: 'Move', key: 'W', glyph: '✥' },
  { mode: 'rotate', label: 'Rotate', key: 'E', glyph: '⟳' },
  { mode: 'scale', label: 'Scale', key: 'R', glyph: '⤢' },
];

const ADD_ITEMS: { kind: NewNodeKind; label: string }[] = [
  { kind: 'group3d', label: 'Group' },
  { kind: 'camera', label: 'Camera (from view)' },
  { kind: 'directional', label: 'Directional light' },
  { kind: 'point', label: 'Point light' },
  { kind: 'spot', label: 'Spot light' },
  { kind: 'ambient', label: 'Ambient light' },
];

export function SceneView({ docId, deps, actions, device }: SceneViewProps) {
  const session = useEditor((s) => s.session);
  useEditor((s) => s.revision);
  const selection = useEditor((s) => docView(s, docId).selection);
  const readOnly = useEditor((s) => s.session?.store.readOnly ?? true);
  const pin = useEditor((s) => s.pinned[docId] ?? null);
  const gizmo = useScene3d((s) => s.gizmo);
  const space = useScene3d((s) => s.space);
  const aids = useScene3d((s) => s.aids);
  const look = useScene3d((s) => s.look);
  const editorCamera = useScene3d((s) => s.camera[docId]);
  const throughId = useScene3d((s) => s.viewThrough[docId] ?? null);
  const frameSource = useScene3d((s) => s.frameSource[docId] ?? 0);
  const part = useScene3d((s) => selectedPart(s.part[docId], selection));

  const areaRef = useRef<HTMLDivElement>(null);
  const canvasHostRef = useRef<HTMLDivElement>(null);
  const [engine, setEngine] = useState<SceneEngine | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [size, setSize] = useState({ width: 1, height: 1 });
  const [, setTick] = useState(0);
  const [stats, setStats] = useState<RenderStats3D | null>(null);
  const [active, setActive] = useState<GizmoHandle | null>(null);
  const [marquee, setMarquee] = useState<Rect | null>(null);

  // Engine lifecycle.
  useEffect(() => {
    const host = canvasHostRef.current;
    const area = areaRef.current;
    if (!session || !host || !area) return;
    const e = new SceneEngine(session.store, docId, deps, device, () => {
      const st = useEditor.getState();
      return { theme: st.previewTheme, locale: st.previewLocale };
    });
    let alive = true;
    const rect = area.getBoundingClientRect();
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height);
    setSize({ width: w, height: h });
    void e.init(host, w, h, window.devicePixelRatio || 1).then(
      () => {
        if (!alive) return;
        setEngine(e);
        registerSceneEngine(docId, e);
      },
      (err: unknown) => {
        if (alive) setFailure(err instanceof Error ? err.message : String(err));
      },
    );
    let lastInfo = 0;
    const off = e.onFrame(() => {
      setTick((t) => t + 1);
      // Model info appears when assets finish loading: let panels re-read it now and then.
      const now = performance.now();
      if (now - lastInfo > 250) {
        lastInfo = now;
        notifySceneInfoChanged();
      }
    });
    let timer: ReturnType<typeof setTimeout> | null = null;
    const ro = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      if (width < 1 || height < 1) return;
      setSize({ width, height });
      e.resize(width, height, window.devicePixelRatio || 1);
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => e.syncSize(), RESIZE_RELOAD_MS);
    });
    ro.observe(area);
    return () => {
      alive = false;
      off();
      ro.disconnect();
      if (timer !== null) clearTimeout(timer);
      registerSceneEngine(docId, null);
      useScene3d.getState().clearPreviewing(docId);
      e.dispose();
      setEngine(null);
    };
  }, [session, docId, deps, device]);

  const controller = useMemo(
    () =>
      engine
        ? new SceneController(
            docId,
            engine,
            actions,
            () => engine.viewportSize(),
            (t) => setMarquee(t.marquee),
          )
        : null,
    [engine, docId, actions],
  );

  useEffect(() => {
    if (!controller) return;
    registerSceneView(docId, controller);
    return () => registerSceneView(docId, null);
  }, [controller, docId]);

  // Pinned states and the Timeline playhead (07 § 7.14: as for 2D documents).
  const lastPin = useRef<{ group: string; state: string } | null>(null);
  useEffect(() => {
    if (!engine) return;
    const prev = lastPin.current;
    if (prev && prev.group !== pin?.group) engine.pinState(prev.group, null);
    if (pin) engine.pinState(pin.group, pin.state);
    lastPin.current = pin;
  }, [engine, pin]);

  // Alt-click in the States panel previews a transition (07 § 7.5).
  useTransitionPreview(docId, engine);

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

  // Previewing another theme or locale reloads the player (it loaded with the current ones).
  const previewTheme = useEditor((s) => s.previewTheme);
  const previewLocale = useEditor((s) => s.previewLocale);
  const loadedPreview = useRef<string | null>(null);
  useEffect(() => {
    if (!engine) return;
    const key = `${previewTheme ?? ''}|${previewLocale ?? ''}`;
    if (loadedPreview.current !== null && loadedPreview.current !== key) engine.reload();
    loadedPreview.current = key;
  }, [engine, previewTheme, previewLocale]);

  useEffect(() => {
    engine?.setAids(aids);
  }, [engine, aids]);

  useEffect(() => {
    engine?.setLook(look);
  }, [engine, look]);
  const lookSource = look ? (engine?.lookSource() ?? null) : null;

  // The camera the scene renders through.
  const effective = controller?.effectiveCamera() ?? null;
  const cameraKey = effective ? JSON.stringify(effective) : '';
  useEffect(() => {
    if (engine && effective) engine.setCamera(effective);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by value
  }, [engine, cameraKey]);

  // Frames the scene's models once when it opens without a remembered camera (they load async).
  const autoFramed = useRef(editorCamera !== undefined);
  useEffect(() => {
    if (!controller || autoFramed.current) return;
    // A camera set before the models loaded is the user's: keep it.
    if (useScene3d.getState().camera[docId] !== undefined || controller.frameModels())
      autoFramed.current = true;
  });

  // Stats bar.
  useEffect(() => {
    if (!engine) return;
    const read = () => setStats(engine.renderStats());
    read();
    const t = setInterval(read, STATS_MS);
    return () => clearInterval(t);
  }, [engine]);

  // Wheel zooms; non-passive so the page does not scroll.
  useEffect(() => {
    const area = areaRef.current;
    if (!area || !controller) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      controller.wheel(e.deltaY);
    };
    area.addEventListener('wheel', onWheel, { passive: false });
    return () => area.removeEventListener('wheel', onWheel);
  }, [controller]);

  const pointer = (e: ReactPointerEvent<SVGSVGElement>, handle: GizmoHandle | null) => {
    const r = areaRef.current!.getBoundingClientRect();
    return {
      x: e.clientX - r.left,
      y: e.clientY - r.top,
      button: e.button,
      shift: e.shiftKey,
      alt: e.altKey,
      ctrl: e.ctrlKey || e.metaKey,
      handle,
    };
  };

  // ---- overlay ------------------------------------------------------------------------------
  const doc = session?.store.getDoc(docId);
  const root = rootNode(doc);
  const view = controller?.view() ?? null;
  const cams = cameraNodes(root);
  const throughNode = throughId ? (cams.find((c) => c.id === throughId) ?? null) : null;
  const frame = controller?.frame() ?? null;
  // Scans the screens for viewports of this scene: only while viewing through a camera.
  const aspects = throughNode ? (controller?.aspects() ?? []) : [];

  const boxes: { key: string; bounds: Bounds3D; part: boolean }[] = [];
  if (engine && view) {
    if (part) {
      const b = engine.bounds(part.nodeId, part.name);
      if (b) boxes.push({ key: `part:${part.name}`, bounds: b, part: true });
    }
    for (const id of selection) {
      if (id === root?.id) continue;
      const b = engine.bounds(id);
      if (b) boxes.push({ key: id, bounds: b, part: false });
    }
  }
  const gizmoAt = !readOnly && controller ? controller.gizmoFrame() : null;
  const modelAssets = session ? assetOptions(session.store.listDocs('asset'), 'model') : [];
  const budget = budgetStatus(stats, device().limits);
  const has3d = engine?.has3d() ?? true;

  return (
    <div className={`scene-host${pin ? ' recording' : ''}`} tabIndex={-1} data-doc={docId}>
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
      <div className="scene-toolbar" role="toolbar" aria-label="Scene tools">
        {GIZMO_BUTTONS.map((b) => (
          <button
            key={b.mode}
            type="button"
            className={gizmo === b.mode ? 'on' : ''}
            aria-pressed={gizmo === b.mode}
            title={`${b.label} (${b.key})`}
            aria-label={b.label}
            onClick={() => useScene3d.getState().setGizmo(b.mode)}
          >
            {b.glyph}
          </button>
        ))}
        <button
          type="button"
          title="Gizmo space: world or local axes (Q)"
          aria-label={`Gizmo space: ${space}`}
          onClick={() => controller?.toggleSpace()}
        >
          {space === 'world' ? 'World' : 'Local'}
        </button>
        <span className="sep" />
        <button
          type="button"
          className={aids.grid ? 'on' : ''}
          aria-pressed={aids.grid}
          title="Ground grid"
          onClick={() => useScene3d.getState().setAids({ grid: !aids.grid })}
        >
          Grid
        </button>
        <button
          type="button"
          className={aids.axes ? 'on' : ''}
          aria-pressed={aids.axes}
          title="World axes"
          onClick={() => useScene3d.getState().setAids({ axes: !aids.axes })}
        >
          Axes
        </button>
        <button
          type="button"
          className={look ? 'on' : ''}
          aria-pressed={look}
          title={
            lookSource
              ? `Viewport look: tone mapping, exposure and bloom of ${lookSource.source}`
              : look
                ? 'Viewport look: no viewport shows this scene (defaults)'
                : 'Viewport look: off (ACES, exposure 1, no bloom)'
          }
          onClick={() => useScene3d.getState().setLook(!look)}
        >
          Look
        </button>
        <button
          type="button"
          title="Frame selection (F)"
          onClick={() => controller?.frameSelection()}
        >
          Frame
        </button>
        <span className="sep" />
        <label className="scene-select" title="View through camera (Ctrl+Alt+C)">
          <span>View</span>
          <select
            aria-label="View through camera"
            value={throughNode?.id ?? ''}
            onChange={(e) => controller?.viewThrough(e.target.value || null)}
          >
            <option value="">Editor camera</option>
            {cams.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        {throughNode && aspects.length > 1 && (
          <select
            aria-label="Frame aspect"
            value={Math.min(frameSource, aspects.length - 1)}
            onChange={(e) => useScene3d.getState().setFrameSource(docId, Number(e.target.value))}
          >
            {aspects.map((a, i) => (
              <option key={a.label} value={i}>
                {a.label}
              </option>
            ))}
          </select>
        )}
        <span className="sep" />
        <select
          aria-label="Add node"
          value=""
          disabled={readOnly || !controller}
          onChange={(e) => {
            const v = e.target.value;
            if (v.startsWith('model:')) controller?.addNode('model', v.slice(6));
            else if (v) controller?.addNode(v as NewNodeKind);
          }}
        >
          <option value="">Add…</option>
          {ADD_ITEMS.map((a) => (
            <option key={a.kind} value={a.kind}>
              {a.label}
            </option>
          ))}
          <optgroup label="Model">
            {modelAssets.length === 0 && (
              <option value="" disabled>
                No glTF assets imported
              </option>
            )}
            {modelAssets.map((m) => (
              <option key={m.id} value={`model:${m.id}`}>
                {m.label}
              </option>
            ))}
          </optgroup>
        </select>
      </div>
      <div
        className="scene-area"
        ref={areaRef}
        onDragOver={(e) => {
          const types = e.dataTransfer.types;
          if (readOnly || !(types.includes(ASSET_DRAG_TYPE) || types.includes('Files'))) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
        }}
        onDrop={(e) => {
          // 07 § 7.11: dropping a glTF on a scene creates a model node (OS files are imported).
          const assetId = e.dataTransfer.getData(ASSET_DRAG_TYPE);
          const files = [...(e.dataTransfer.files ?? [])];
          if (readOnly || !controller || (!assetId && files.length === 0)) return;
          e.preventDefault();
          void assetHost()?.dropOnScene(assetId ? { assetId } : { files }, (id) =>
            controller.addNode('model', id),
          );
        }}
      >
        <div className="canvas-layer" ref={canvasHostRef} />
        {failure && (
          <p className="canvas-failure" role="alert">
            The 3D view could not start: {failure}.
            {/webgl/i.test(failure) ? ' HmiCraft needs WebGL2.' : ''}
          </p>
        )}
        {!has3d && (
          <p className="scene-notice" role="status">
            3D rendering is not available in this build yet. The scene tree, Inspector, States and
            Timeline still work.
          </p>
        )}
        <svg
          className="scene-overlay"
          width={size.width}
          height={size.height}
          onPointerDown={(e) => {
            if (!controller) return;
            e.currentTarget.setPointerCapture?.(e.pointerId);
            (e.currentTarget.closest('.scene-host') as HTMLElement | null)?.focus();
            const handle = e.button === 0 && !e.altKey ? handleOf(e.target) : null;
            setActive(handle);
            controller.pointerDown(pointer(e, handle));
            if (e.button === 1) e.preventDefault();
          }}
          onPointerMove={(e) => controller?.pointerMove(pointer(e, null))}
          onPointerUp={(e) => {
            setActive(null);
            controller?.pointerUp(pointer(e, null));
          }}
          onPointerCancel={() => {
            setActive(null);
            controller?.cancelGesture();
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            if (!controller || controller.busy()) return;
            const r = areaRef.current!.getBoundingClientRect();
            controller.selectAt(e.clientX - r.left, e.clientY - r.top);
            useEditor.getState().setContextMenu({ x: e.clientX, y: e.clientY });
          }}
        >
          {view && frame && throughNode && (
            <AspectFrame
              width={size.width}
              height={size.height}
              frame={frame}
              label={`${throughNode.name} · ${
                aspects[Math.min(frameSource, aspects.length - 1)]?.label ?? '16:9'
              }`}
            />
          )}
          {view && <SelectionBoxes view={view} boxes={boxes} />}
          {view && gizmoAt && (
            <Gizmo view={view} frame={gizmoAt} mode={gizmo} space={space} active={active} />
          )}
          {marquee && <Marquee rect={marquee} />}
          {view && aids.axes && (
            <AxisTriad
              view={view}
              at={[48, size.height - 48]}
              onAlign={(axis, negative) => controller?.alignView(axis, negative)}
            />
          )}
        </svg>
      </div>
      <div className="scene-stats" role="status" aria-label="Scene stats">
        <span>Triangles {stats ? formatCount(stats.triangles) : '—'}</span>
        <span>Draw calls {stats ? stats.drawCalls : '—'}</span>
        <span>Textures {stats ? formatMB(stats.textureMB) : '—'}</span>
        <span className={`budget budget-${budget.level}`} title={budget.details.join('\n')}>
          ● {budget.label}
          {device().name ? ` (${device().name})` : ''}
        </span>
        <span className="scene-hint">
          Alt+drag or middle-drag orbits · Shift+middle pans · wheel zooms · drag selects ·
          Ctrl+click selects a part
        </span>
      </div>
      <SceneKeys docId={docId} controller={controller} />
    </div>
  );
}

/** Keyboard handling while this scene is the active document (07 § 7.14, § 7.18). */
function SceneKeys({ docId, controller }: { docId: string; controller: SceneController | null }) {
  useEffect(() => {
    if (!controller) return;
    const ours = (e: KeyboardEvent) => {
      if (useEditor.getState().activeDocId !== docId) return false;
      // While Play runs its keys go to the prototype, unless live edit keeps the design editable.
      if (usePlay.getState().status !== 'stopped' && !useLiveEdit.getState().on) return false;
      const t = e.target as HTMLElement | null;
      return !(
        t &&
        (t.tagName === 'INPUT' ||
          t.tagName === 'TEXTAREA' ||
          t.tagName === 'SELECT' ||
          t.isContentEditable)
      );
    };
    // Gizmo and frame keys run in the capture phase and stop there, so they do not also reach
    // the editor's 2D tool shortcuts on window (R = rectangle, F = frame).
    const onLetter = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || !ours(e)) return;
      const k = e.key.toLowerCase();
      if (k === 'w') controller.setGizmo('move');
      else if (k === 'e') controller.setGizmo('rotate');
      else if (k === 'r') controller.setGizmo('scale');
      else if (k === 'q') controller.toggleSpace();
      else if (k === 'f') controller.frameSelection();
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    // The rest bubble like the 2D canvas keys, so panels that handle them first (e.g. the
    // Timeline's Delete) keep them.
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !ours(e)) return;
      const ctrl = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (ctrl && e.altKey && (e.code === 'KeyC' || k === 'c')) controller.toggleViewThrough();
      else if (k === 'delete' || k === 'backspace') controller.deleteSelection();
      else if (k === 'escape') controller.escape();
      else if (ctrl && !e.altKey && k === 'd') controller.duplicateSelection();
      else if (ctrl && !e.altKey && k === 'a') controller.selectAll();
      else if (ctrl && !e.altKey && k === 'c') controller.copy();
      else if (ctrl && !e.altKey && k === 'x') controller.cut();
      else if (ctrl && !e.altKey && k === 'v') controller.paste(e.shiftKey);
      else if (ctrl && !e.altKey && k === 'g') {
        if (e.shiftKey) controller.ungroup();
        else controller.group();
      } else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onLetter, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onLetter, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [controller, docId]);
  return null;
}
