/**
 * The State map tab (07 § 7.22): the project's state machines as boxes and arrows, for the
 * whole project or one document. Selecting shows details in the Inspector; double-clicking a
 * document card shows its states, double-clicking a state opens the document on the canvas with
 * that state pinned.
 *
 * Editing (stage 2): drag from a state's handle to another state for an arrow, from a rule's
 * handle to a state to re-point it, from a group row to a data value to share the state, from a
 * data value to a group to react to it; drag a rule's number to reorder; double-click empty space
 * in a group for a new state; Delete removes, F2 renames; boxes can be moved.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';

import { Minimap, type MapShape } from '../canvas/Minimap';
import { fitView, pan, wheelZoom, type ViewState } from '../canvas/viewport';
import { useLiveEdit } from '../play/live-edit';
import { useCanvasPrefs } from '../state/canvas-prefs';
import { useEditor } from '../state/editor-store';
import { usePlay } from '../state/play-store';
import { DocView } from './doc-view';
import {
  boundsOf,
  layoutDoc,
  layoutProject,
  type Box,
  type DocLayout,
  type Measure,
  type ProjectLayout,
  type Size,
  HEADER,
} from './layout';
import {
  addGroup,
  deleteSelected,
  drawArrow,
  moveRule,
  readData,
  setRule,
  shareState,
} from './map-actions';
import { useMapLive, usePlayLive } from './live';
import { Legend, LiveContext, PlayContext } from './map-parts';
import { useStateMap, viewKey, type MapSel } from './map-store';
import { useMapDoc, useMapModel, useMapScene, type MapModel } from './model';
import { ProjectView } from './project-view';

/** Sizes before the boxes are measured. */
function estimate(id: string): Size {
  if (id.startsWith('doc:')) return { w: 230, h: 120 };
  if (id.startsWith('data:')) return { w: 180, h: 44 };
  if (id.startsWith('g:') || id.startsWith('t:')) return { w: 230, h: 48, top: 32 };
  if (id.startsWith('r:')) return { w: 420, h: 34 };
  if (id.startsWith('s:')) return { w: 140, h: 46 };
  if (id.startsWith('e:')) return { w: 230, h: 56 };
  return { w: 100, h: 40 };
}

const DEFAULT_VIEW: ViewState = { x: 40, y: 40, scale: 1 };

type Gesture =
  | { kind: 'pan'; x: number; y: number; v: ViewState; moved: boolean }
  | {
      kind: 'move';
      id: string;
      origin: { x: number; y: number };
      x: number;
      y: number;
      moved: boolean;
    }
  | { kind: 'connect'; source: string[]; p1: [number, number] }
  | { kind: 'reorder'; group: string; index: number };

interface Live {
  move?: { id: string; x: number; y: number };
  line?: { p1: [number, number]; p2: [number, number] };
  over?: string | null;
  reorder?: { group: string; from: number; to: number };
}

/** True if a connection from `src` may end on `dst` (handle and drop keys, split on `|`). */
function dropOk(src: readonly string[], dst: readonly string[], model: MapModel): boolean {
  if (src[0] === 'state' && dst[0] === 'state')
    return src[1] === dst[1] && src[2] !== dst[2] && model.map.groups.get(src[1]!)?.auto === false;
  if (src[0] === 'rule' && dst[0] === 'state') return src[1] === dst[1];
  if (src[0] === 'row' && dst[0] === 'pill') return true;
  if (src[0] === 'pill' && dst[0] === 'row') return true;
  return false;
}

/** Makes the connection the user drew. */
function connect(src: readonly string[], dst: readonly string[], model: MapModel): void {
  const map = model.map;
  if (src[0] === 'state') {
    const g = map.groups.get(src[1]!);
    if (g) drawArrow(g, src[2]!, dst[2]!);
  } else if (src[0] === 'rule') {
    const g = map.groups.get(src[1]!);
    if (g) setRule(g, Number(src[2]), { state: dst[2]! });
  } else if (src[0] === 'row') {
    const g = map.groups.get(src[1]!);
    if (g) shareState(map, g, dst[1]!);
  } else if (src[0] === 'pill') {
    const g = map.groups.get(dst[1]!);
    if (g) readData(map, src[1]!, g);
  }
}

/** Measured box sizes, kept outside React so measuring right after drawing re-lays out at once. */
function createSizeStore() {
  let sizes: ReadonlyMap<string, Size> = new Map();
  const subs = new Set<() => void>();
  return {
    get: (): ReadonlyMap<string, Size> => sizes,
    subscribe: (fn: () => void): (() => void) => {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    measure(root: HTMLElement): void {
      const next = readSizes(root);
      if (sameSizes(sizes, next)) return;
      sizes = next;
      for (const fn of subs) fn();
    },
  };
}

/** Sizes of the drawn boxes, and of card rows with their place in the card. */
function readSizes(root: HTMLElement): Map<string, Size> {
  const out = new Map<string, Size>();
  root.querySelectorAll<HTMLElement>('[data-mid]').forEach((el) => {
    out.set(
      el.dataset['mid']!,
      el.dataset['row'] !== undefined
        ? { w: el.offsetWidth, h: el.offsetHeight, top: el.offsetTop }
        : { w: el.offsetWidth, h: el.offsetHeight },
    );
  });
  return out;
}

function sameSizes(a: ReadonlyMap<string, Size>, b: ReadonlyMap<string, Size>): boolean {
  if (a.size !== b.size) return false;
  for (const [id, s] of b) if (!same(a.get(id), s)) return false;
  return true;
}

function same(a: Size | undefined, b: Size): boolean {
  return (
    a !== undefined &&
    Math.abs(a.w - b.w) < 0.5 &&
    Math.abs(a.h - b.h) < 0.5 &&
    Math.abs((a.top ?? 0) - (b.top ?? 0)) < 0.5
  );
}

/** The view that shows `b`, never larger than 100%. */
function viewFor(b: Box, area: HTMLElement, padding = 40): ViewState {
  const size = { width: area.clientWidth, height: area.clientHeight };
  const v = fitView({ x: b.x, y: b.y, width: b.w, height: b.h }, size, padding);
  const scale = Math.min(v.scale, 1);
  const x = (size.width - b.w * scale) / 2 - b.x * scale;
  const tall = b.h * scale > size.height - 2 * padding;
  const y = tall ? padding - b.y * scale : (size.height - b.h * scale) / 2 - b.y * scale;
  return { x, y, scale };
}

export function StateMapView() {
  const model = useMapModel();
  const scene = useMapScene(model);
  const docId = useMapDoc(model);
  const scope = useStateMap((s) => s.scope);
  const showAll = useStateMap((s) => s.showAll);
  const selected = useStateMap((s) => s.selected);
  const key = viewKey(scope, docId);
  const view = useStateMap((s) => s.views[key]);
  const wheelZooms = useCanvasPrefs((s) => s.wheelZooms);
  const places = useStateMap((s) => s.places);
  const rename = useStateMap((s) => s.rename);
  const actions = useStateMap((s) => s.actions);
  const readOnly = useEditor((s) => s.session?.store.readOnly ?? true);
  // While the prototype plays, the design is read only unless live edit is on (07 § 7.15).
  const play = usePlayLive();
  const playing = usePlay((s) => s.status !== 'stopped');
  const liveEdit = useLiveEdit((s) => s.on);
  const editable = actions !== null && !readOnly && (!playing || liveEdit);

  // "This document" follows the active document when it changes.
  const activeDocId = useEditor((s) => s.activeDocId);
  const lastActive = useRef(activeDocId);
  useEffect(() => {
    if (activeDocId === lastActive.current) return;
    lastActive.current = activeDocId;
    if (activeDocId !== null) useStateMap.getState().followDoc(activeDocId);
  }, [activeDocId]);

  const contentRef = useRef<HTMLDivElement>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const [sizeStore] = useState(createSizeStore);
  const sizes = useSyncExternalStore(sizeStore.subscribe, sizeStore.get);
  const measure: Measure = useCallback((id) => sizes.get(id) ?? estimate(id), [sizes]);
  const layout = useMemo((): ProjectLayout | DocLayout | null => {
    if (scene === null) return null;
    if (scene.scope === 'project') return layoutProject(scene.scene, measure, places);
    return scene.scene === null ? null : layoutDoc(scene.scene, measure, places);
  }, [scene, measure, places]);

  // A box being moved is drawn where the pointer takes it.
  const [live, setLive] = useState<Live>({});
  const shown = useMemo(() => {
    if (layout === null || live.move === undefined) return layout;
    const pos = new Map(layout.pos);
    pos.set(live.move.id, { x: live.move.x, y: live.move.y });
    return { ...layout, pos };
  }, [layout, live.move]);

  const keyRef = useRef(key);
  useLayoutEffect(() => {
    keyRef.current = key;
  });
  const currentView = useCallback(
    (): ViewState => useStateMap.getState().views[keyRef.current] ?? DEFAULT_VIEW,
    [],
  );
  const setView = useCallback(
    (v: ViewState) => useStateMap.getState().setView(keyRef.current, v),
    [],
  );
  const fitTo = useCallback(
    (b: Box | null, padding?: number) => {
      const area = areaRef.current;
      if (b && area && area.clientWidth > 0) setView(viewFor(b, area, padding));
    },
    [setView],
  );

  // The minimap (07 § 7.22): the map's size, and its boxes and groups as shapes.
  const [areaSize, setAreaSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const el = areaRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([entry]) => {
      if (entry) setAreaSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const mapShapes = useMemo((): MapShape[] => {
    if (shown === null) return [];
    const out: MapShape[] = [];
    // A document's map has group frames; the project's has none.
    const frames = (shown as Partial<DocLayout>).frames;
    for (const f of frames?.values() ?? [])
      out.push({ x: f.x, y: f.y, width: f.w, height: f.h, kind: 'group' });
    for (const [id, p] of shown.pos) {
      const s = measure(id);
      out.push({ x: p.x, y: p.y, width: s.w, height: s.h, kind: 'box' });
    }
    return out;
  }, [shown, measure]);

  // Boxes are measured once drawn (before the screen shows them: the layout follows at once),
  // and again when their size changes later, as when a font arrives.
  useLayoutEffect(() => {
    if (contentRef.current) sizeStore.measure(contentRef.current);
  });
  const observer = useRef<ResizeObserver | null>(null);
  const observed = useRef(new Set<Element>());
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return;
    const seen = observed.current;
    const ro = new ResizeObserver(() => {
      if (contentRef.current) sizeStore.measure(contentRef.current);
    });
    observer.current = ro;
    return () => {
      ro.disconnect();
      seen.clear();
      observer.current = null;
    };
  }, [sizeStore]);
  useLayoutEffect(() => {
    const ro = observer.current;
    const root = contentRef.current;
    if (!ro || !root) return;
    const now = new Set(root.querySelectorAll('[data-mid]'));
    for (const el of observed.current) {
      if (!now.has(el)) {
        ro.unobserve(el);
        observed.current.delete(el);
      }
    }
    for (const el of now) {
      if (!observed.current.has(el)) {
        ro.observe(el);
        observed.current.add(el);
      }
    }
  });
  // The first time a scope shows, once its boxes are measured, everything fits.
  useEffect(() => {
    if (layout === null || view !== undefined) return;
    if ([...layout.pos.keys()].every((id) => sizes.has(id))) fitTo(layout.bounds);
  }, [layout, sizes, view, fitTo]);

  useEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const p: [number, number] = [e.clientX - r.left, e.clientY - r.top];
      const v = currentView();
      const side = e.shiftKey && e.deltaX === 0 ? e.deltaY : e.deltaX;
      const down = e.shiftKey && e.deltaX === 0 ? 0 : e.deltaY;
      const zooms = useCanvasPrefs.getState().wheelZooms;
      if (e.ctrlKey || (zooms && !e.shiftKey && !e.altKey)) setView(wheelZoom(v, e.deltaY, p));
      else setView(pan(v, -side, -down));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [currentView, setView]);

  /** A point of the screen, in map units. */
  const toContent = (cx: number, cy: number): [number, number] => {
    const r = areaRef.current!.getBoundingClientRect();
    const v = currentView();
    return [(cx - r.left - v.x) / v.scale, (cy - r.top - v.y) / v.scale];
  };
  const gesture = useRef<Gesture | null>(null);
  const suppressClick = useRef(false);
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    useStateMap.getState().setFront(true);
    if (e.button !== 0 && e.button !== 1) return;
    const t = e.target as HTMLElement;
    if (t.closest('input, select, textarea, button')) return;
    const area = e.currentTarget;
    // The map takes the keyboard (Delete, F2, Shift+2) whatever is pressed on it.
    area.focus({ preventScroll: true });
    if (e.button === 0 && editable && layout !== null && model !== null) {
      const handle = t.closest<HTMLElement>('[data-handle]');
      if (handle) {
        e.preventDefault();
        area.setPointerCapture?.(e.pointerId);
        const r = handle.getBoundingClientRect();
        const p1 = toContent(r.left + r.width / 2, r.top + r.height / 2);
        gesture.current = { kind: 'connect', source: handle.dataset['handle']!.split('|'), p1 };
        setLive({ line: { p1, p2: p1 }, over: null });
        return;
      }
      const reorder = t.closest<HTMLElement>('[data-reorder]');
      if (reorder) {
        e.preventDefault();
        area.setPointerCapture?.(e.pointerId);
        const [group, index] = reorder.dataset['reorder']!.split('|');
        gesture.current = { kind: 'reorder', group: group!, index: Number(index) };
        setLive({ reorder: { group: group!, from: Number(index), to: Number(index) } });
        return;
      }
      const box = t.closest<HTMLElement>('[data-move]');
      const origin = box ? layout.pos.get(box.dataset['move']!) : undefined;
      if (box && origin) {
        gesture.current = {
          kind: 'move',
          id: box.dataset['move']!,
          origin,
          x: e.clientX,
          y: e.clientY,
          moved: false,
        };
        return;
      }
    }
    if (t.closest('[data-hit]')) return;
    // The pointer is only held once it moves: a click or double-click still reaches its target
    // (a double-click in a group adds a state).
    gesture.current = { kind: 'pan', x: e.clientX, y: e.clientY, v: currentView(), moved: false };
    areaRef.current?.focus();
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g) return;
    if (g.kind === 'pan') {
      const dx = e.clientX - g.x;
      const dy = e.clientY - g.y;
      if (!g.moved && Math.abs(dx) + Math.abs(dy) > 3) {
        g.moved = true;
        e.currentTarget.setPointerCapture?.(e.pointerId);
      }
      if (g.moved) setView(pan(g.v, dx, dy));
    } else if (g.kind === 'move') {
      const dx = e.clientX - g.x;
      const dy = e.clientY - g.y;
      if (!g.moved && Math.abs(dx) + Math.abs(dy) > 4) {
        g.moved = true;
        e.currentTarget.setPointerCapture?.(e.pointerId);
      }
      if (!g.moved) return;
      const s = currentView().scale;
      setLive({ move: { id: g.id, x: g.origin.x + dx / s, y: g.origin.y + dy / s } });
    } else if (g.kind === 'connect' && model !== null) {
      const p2 = toContent(e.clientX, e.clientY);
      const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
      const drop = el?.closest<HTMLElement>('[data-drop]')?.dataset['drop'] ?? null;
      const ok = drop !== null && dropOk(g.source, drop.split('|'), model);
      setLive({ line: { p1: g.p1, p2 }, over: ok ? drop : null });
    } else if (g.kind === 'reorder' && model !== null && layout !== null) {
      const group = model.map.groups.get(g.group);
      if (!group) return;
      const [, y] = toContent(e.clientX, e.clientY);
      let to = g.index;
      let best = Infinity;
      group.rules.forEach((_, i) => {
        const p = layout.pos.get(`r:${g.group}:${i}`);
        if (!p) return;
        const d = Math.abs(p.y + measure(`r:${g.group}:${i}`).h / 2 - y);
        if (d < best) {
          best = d;
          to = i;
        }
      });
      setLive({ reorder: { group: g.group, from: g.index, to } });
    }
  };
  const onPointerUp = () => {
    const g = gesture.current;
    gesture.current = null;
    if (!g) return;
    if (g.kind === 'pan') {
      if (!g.moved) useStateMap.getState().select(null);
    } else if (g.kind === 'move') {
      if (g.moved && live.move) {
        suppressClick.current = true;
        keepPlace(g.id, live.move);
      }
    } else if (g.kind === 'connect') {
      if (live.over && model !== null) connect(g.source, live.over.split('|'), model);
    } else if (g.kind === 'reorder' && model !== null) {
      const group = model.map.groups.get(g.group);
      const to = live.reorder?.to ?? g.index;
      if (group && to !== g.index) moveRule(group, g.index, to);
    }
    setLive({});
  };
  /** Keeps where a box was put: map units, a state from its frame's corner. */
  const keepPlace = (id: string, at: { x: number; y: number }) => {
    const store = useStateMap.getState();
    if (id.startsWith('s:') && layout !== null && 'frames' in layout) {
      const group = id.slice(2, id.lastIndexOf(':'));
      const frame = layout.frames.get(`f:${group}`);
      if (!frame) return;
      store.setPlace(id, { x: Math.max(10, at.x), y: Math.max(HEADER + 10, at.y - frame.y) });
    } else {
      store.setPlace(`p:${id}`, at);
    }
  };

  const selectionBox = (): Box | null => {
    if (layout === null || selected === null) return null;
    const frames = 'frames' in layout ? layout.frames : undefined;
    const boxes = selectedBoxes(selected, scene).flatMap((id): Box[] => {
      const frame = frames?.get(id);
      if (frame) return [frame];
      const p = layout.pos.get(id);
      return p ? [{ ...p, ...measure(id) }] : [];
    });
    return boxes.length > 0 ? boundsOf(boxes) : null;
  };

  const onKeyDown = (e: ReactKeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, select, textarea')) return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && model !== null && editable) {
      e.preventDefault();
      e.stopPropagation();
      deleteSelected(model.map, scene);
      return;
    }
    if (e.key === 'F2' && editable) {
      const sel = useStateMap.getState().selected;
      e.preventDefault();
      if (sel?.kind === 'state')
        useStateMap.getState().setRename({ group: sel.group, state: sel.state });
      else if (sel?.kind === 'group') useStateMap.getState().setRename({ group: sel.group });
      return;
    }
    if (e.shiftKey && e.code === 'Digit1') {
      e.preventDefault();
      if (layout) fitTo(layout.bounds);
    } else if (e.shiftKey && e.code === 'Digit2') {
      e.preventDefault();
      fitTo(selectionBox(), 80);
    } else if (e.key === 'Escape') {
      if (gesture.current) {
        gesture.current = null;
        setLive({});
      } else useStateMap.getState().select(null);
    }
  };
  const moved =
    scope === 'project'
      ? Object.keys(places).some((k) => k.startsWith('p:'))
      : Object.keys(places).some((k) => k.startsWith(`s:${docId ?? ''}#`));

  const v = view ?? DEFAULT_VIEW;
  const docs = model?.map.docs.filter((d) => d.groups.length > 0) ?? [];
  return (
    <div className="sm-root" onPointerDownCapture={() => useStateMap.getState().setFront(true)}>
      <div className="sm-bar">
        <span className="sm-seg" role="radiogroup" aria-label="What the map shows">
          <button
            type="button"
            role="radio"
            aria-checked={scope === 'doc'}
            className={scope === 'doc' ? 'on' : ''}
            onClick={() => useStateMap.getState().setScope('doc')}
          >
            This document
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={scope === 'project'}
            className={scope === 'project' ? 'on' : ''}
            onClick={() => useStateMap.getState().setScope('project')}
          >
            Whole project
          </button>
        </span>
        {scope === 'doc' && (
          <select
            aria-label="Document"
            value={docId ?? ''}
            onChange={(e) => useStateMap.getState().showDoc(e.target.value)}
          >
            {docId !== null && !docs.some((d) => d.id === docId) && (
              <option value={docId}>
                {model?.map.docs.find((d) => d.id === docId)?.name ?? docId}
              </option>
            )}
            {docs.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        )}
        {scope === 'doc' && editable && docId !== null && (
          <button
            type="button"
            title="A new state group, named in place"
            onClick={() => addGroup(docId)}
          >
            + Group
          </button>
        )}
        <span className="spacer" />
        {scope === 'project' && (
          <label
            className="sm-check"
            title="Also components placed in several places, and components nothing links to"
          >
            <input
              type="checkbox"
              checked={showAll}
              onChange={(e) => useStateMap.getState().setShowAll(e.target.checked)}
            />
            All components
          </label>
        )}
        {play.on && (
          <>
            <span
              className={`sm-live${play.hold ? '' : ' on'}`}
              title="States and values of the running prototype"
            >
              <i />
              {play.hold ? 'Held' : 'Live'}
            </span>
            <button
              type="button"
              aria-pressed={play.hold}
              title="Keep this picture while the prototype goes on"
              onClick={() => useMapLive.getState().setHold(!play.hold)}
            >
              {play.hold ? 'Go on' : 'Hold'}
            </button>
          </>
        )}
        {moved && (
          <button
            type="button"
            title="Put the boxes you moved back where the map places them"
            onClick={() =>
              useStateMap.getState().resetPlaces(scope === 'project' ? 'p:' : `s:${docId ?? ''}#`)
            }
          >
            Arrange
          </button>
        )}
        <span className="sm-zoom">{Math.round(v.scale * 100)}%</span>
        <button
          type="button"
          title="Show everything (Shift+1)"
          onClick={() => layout && fitTo(layout.bounds)}
        >
          Fit
        </button>
      </div>
      <div
        ref={areaRef}
        className="sm-map"
        tabIndex={0}
        aria-label="State map"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          gesture.current = null;
          setLive({});
        }}
        onClickCapture={(e) => {
          if (!suppressClick.current) return;
          suppressClick.current = false;
          e.stopPropagation();
        }}
        onKeyDown={onKeyDown}
        data-wheel={wheelZooms ? 'zoom' : 'scroll'}
        data-connecting={live.line ? '' : undefined}
      >
        <PlayContext.Provider value={play}>
          <LiveContext.Provider value={{ editable, over: live.over ?? null, rename }}>
            <div
              ref={contentRef}
              className="sm-content"
              style={{ transform: `translate(${v.x}px, ${v.y}px) scale(${v.scale})` }}
            >
              {model !== null && scene?.scope === 'project' && shown !== null && (
                <ProjectView
                  model={model}
                  scene={scene.scene}
                  layout={shown as ProjectLayout}
                  measure={measure}
                  selected={selected}
                />
              )}
              {model !== null &&
                scene?.scope === 'doc' &&
                scene.scene !== null &&
                shown !== null && (
                  <DocView
                    model={model}
                    scene={scene.scene}
                    layout={shown as DocLayout}
                    measure={measure}
                    selected={selected}
                  />
                )}
              <svg className="sm-edges sm-draft" aria-hidden="true">
                {live.line && (
                  <path
                    d={`M${live.line.p1[0]},${live.line.p1[1]} L${live.line.p2[0]},${live.line.p2[1]}`}
                    className={`sm-draft-line${live.over ? ' ok' : ''}`}
                  />
                )}
                {live.reorder && layout !== null && (
                  <ReorderMark layout={layout} measure={measure} {...live.reorder} />
                )}
              </svg>
            </div>
            {scene?.scope === 'project' && scene.scene.cards.length === 0 && (
              <p className="sm-empty">
                No state groups yet. Add one in the States panel; the map shows how screens set
                states and share data values.
              </p>
            )}
            {scene?.scope === 'doc' && (scene.scene?.frames.length ?? 0) === 0 && (
              <p className="sm-empty">
                This document has no state groups. Add one in the States panel.
              </p>
            )}
            {scene?.scope === 'project' && scene.scene.cards.length > 0 && <Legend />}
            {shown !== null && mapShapes.length > 0 && (
              <Minimap
                content={{
                  x: shown.bounds.x,
                  y: shown.bounds.y,
                  width: shown.bounds.w,
                  height: shown.bounds.h,
                }}
                view={v}
                size={areaSize}
                shapes={mapShapes}
                onView={setView}
                onFit={() => fitTo(shown.bounds)}
              />
            )}
          </LiveContext.Provider>
        </PlayContext.Provider>
      </div>
    </div>
  );
}

/** Where a rule being dragged would go: a line above or below the rule it would take the place of. */
function ReorderMark({
  layout,
  measure,
  group,
  from,
  to,
}: {
  layout: ProjectLayout | DocLayout;
  measure: Measure;
  group: string;
  from: number;
  to: number;
}) {
  const p = layout.pos.get(`r:${group}:${to}`);
  if (!p || from === to) return null;
  const s = measure(`r:${group}:${to}`);
  const y = to > from ? p.y + s.h + 6 : p.y - 6;
  return <path d={`M${p.x},${y} L${p.x + s.w},${y}`} className="sm-draft-line ok" />;
}

/** Ids of the boxes a selection covers (for Shift+2). */
function selectedBoxes(sel: MapSel, scene: ReturnType<typeof useMapScene>): string[] {
  if (scene === null) return [];
  if (scene.scope === 'project') {
    switch (sel.kind) {
      case 'doc':
        return [`doc:${sel.docId}`];
      case 'data':
        return [`data:${sel.path}`];
      case 'group':
        return [`doc:${sel.group.split('#')[0]}`];
      case 'trigger':
        return [`doc:${sel.trigger.split(':')[0]}`];
      case 'edge': {
        const e = scene.scene.edges.find((x) => x.id === sel.edge);
        return e ? [e.from.box, e.to.box] : [];
      }
      default:
        return [];
    }
  }
  switch (sel.kind) {
    case 'state':
      return [`s:${sel.group}:${sel.state}`];
    case 'rule':
      return [`r:${sel.group}:${sel.index}`];
    case 'group':
      return [`f:${sel.group}`];
    case 'trigger':
      return [`e:${sel.trigger}`];
    case 'edge': {
      for (const f of scene.scene?.frames ?? []) {
        const a = f.arcs.find((x) => x.id === sel.edge);
        if (a) return [`s:${f.group.key}:${a.from}`, `s:${f.group.key}:${a.to}`];
        const s = f.stubs.find((x) => x.id === sel.edge);
        if (s) return [`s:${f.group.key}:${s.to}`];
      }
      return [];
    }
    default:
      return [];
  }
}
