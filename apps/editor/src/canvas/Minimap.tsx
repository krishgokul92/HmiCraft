/**
 * The minimap of an infinite canvas (07 § 7.3, § 7.22): in the lower right corner, everything on
 * the canvas, small, with a frame around the part the view shows. A drag on the frame takes the
 * view along, a click elsewhere goes there, the wheel zooms and a double-click shows everything.
 * The design canvas and the State map share it.
 */
import type React from 'react';
import { useEffect, useRef, useState } from 'react';

import type { DeviceProfile } from '@hmicraft/schema';

import { drawThumbnail } from '../agent/render';
import { pasteboardColor, useAppTheme } from '../state/app-theme';
import { useCanvasPrefs } from '../state/canvas-prefs';
import { useEditor } from '../state/editor-store';
import { Icon } from '../ui/Icon';
import type { CanvasController } from './controller';
import type { CanvasEngine, EngineDeps } from './engine';
import { bounds, type Rect, type Vec2 } from './geometry';
import {
  centerAt,
  inView,
  mapFrame,
  mapPoint,
  mapWheel,
  MAP_ROOM,
  MAP_WIDTH,
  viewCenter,
  visibleRect,
  type MapFrame,
  type Size,
} from './map-geometry';
import type { ViewState } from './viewport';

/** What the map draws besides the picture, in canvas units. */
export interface MapShape extends Rect {
  /** screen: the device frame; parked: a layer off the screen; selected: the selection; group, box: State map. */
  kind: 'screen' | 'parked' | 'selected' | 'group' | 'box';
}

/** A picture of part of the canvas (a data URL) and where it lies, canvas units. */
export interface MapPicture {
  src: string;
  area: Rect;
}

/** A shape is never drawn smaller than this, CSS px, so small layers can still be found. */
const MIN_SHAPE_PX = 3;

export function Minimap({
  content,
  view,
  size,
  picture = null,
  shapes = [],
  onView,
  onFit,
}: {
  /** Everything on the canvas, canvas units; null when there is nothing yet. */
  content: Rect | null;
  view: ViewState;
  size: Size;
  picture?: MapPicture | null;
  shapes?: readonly MapShape[];
  onView(view: ViewState): void;
  /** Shows everything on the canvas. */
  onFit(): void;
}) {
  const shown = useCanvasPrefs((s) => s.minimap);
  const room = size.width >= MAP_ROOM.width && size.height >= MAP_ROOM.height;
  const on = shown && room;
  // While the pointer moves the view, the map holds still: it would grow and shrink under it.
  const [held, setHeld] = useState<MapFrame | null>(null);
  const grab = useRef<Vec2>([0, 0]);
  const root = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const latest = useRef({ view, size, onView });
  useEffect(() => {
    latest.current = { view, size, onView };
  });

  // The canvas zooms with its own wheel handler on the canvas element: this one comes first.
  useEffect(() => {
    const el = root.current;
    if (!on || el === null) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const { view: v, size: s, onView: set } = latest.current;
      set(mapWheel(v, s, e.deltaY));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [on]);

  if (!on) return null;
  const map = held ?? mapFrame(content, view, size);
  const w = map.world;
  const v = visibleRect(view, size);
  const px = w.width / map.width;

  const pointAt = (e: React.PointerEvent, frame: MapFrame): Vec2 | null => {
    const r = box.current?.getBoundingClientRect();
    if (r === undefined || r.width === 0 || r.height === 0) return null;
    return mapPoint(frame, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
  };
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const sized = (s: Rect) => {
    const width = Math.max(s.width, MIN_SHAPE_PX * px);
    const height = Math.max(s.height, MIN_SHAPE_PX * px);
    return {
      x: s.x - (width - s.width) / 2,
      y: s.y - (height - s.height) / 2,
      width,
      height,
    };
  };

  return (
    <div
      ref={root}
      className="canvas-minimap"
      role="group"
      aria-label="Minimap"
      onPointerDown={stop}
      onPointerMove={stop}
      onPointerUp={stop}
      onClick={stop}
      onDoubleClick={stop}
      onContextMenu={stop}
    >
      {/* A click here leaves the keys with the canvas: Delete, Shift+1… still work after it. */}
      <div
        className="canvas-minimap-tools"
        data-keeps-focus
        onMouseDown={(e) => e.preventDefault()}
      >
        <button
          type="button"
          title="Show everything (Shift+1)"
          aria-label="Show everything"
          onClick={onFit}
        >
          <Icon name="fit" size={14} />
        </button>
        <button
          type="button"
          title="Hide the minimap (View › Minimap shows it again)"
          aria-label="Hide the minimap"
          onClick={() => useCanvasPrefs.getState().setMinimap(false)}
        >
          <Icon name="close" size={14} />
        </button>
      </div>
      <div
        ref={box}
        className={`canvas-minimap-map${held !== null ? ' moving' : ''}`}
        style={{ width: map.width, height: map.height }}
        title="Drag to move the view. The wheel zooms; a double-click shows everything."
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          const p = pointAt(e, map);
          if (p === null) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          setHeld(map);
          if (inView(view, size, p)) {
            const c = viewCenter(view, size);
            grab.current = [p[0] - c[0], p[1] - c[1]];
          } else {
            grab.current = [0, 0];
            onView(centerAt(view, size, p));
          }
        }}
        onPointerMove={(e) => {
          if (held === null) return;
          const p = pointAt(e, held);
          if (p !== null)
            onView(centerAt(view, size, [p[0] - grab.current[0], p[1] - grab.current[1]]));
        }}
        onPointerUp={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId))
            e.currentTarget.releasePointerCapture(e.pointerId);
          setHeld(null);
        }}
        onPointerCancel={() => setHeld(null)}
        onDoubleClick={onFit}
      >
        <svg
          viewBox={`${w.x} ${w.y} ${w.width} ${w.height}`}
          preserveAspectRatio="none"
          width={map.width}
          height={map.height}
          aria-hidden="true"
        >
          {picture !== null && (
            <image
              href={picture.src}
              x={picture.area.x}
              y={picture.area.y}
              width={picture.area.width}
              height={picture.area.height}
              preserveAspectRatio="none"
            />
          )}
          {shapes.map((s, i) => (
            <rect
              key={i}
              className={`mm-${s.kind}`}
              {...sized(s)}
              rx={s.kind === 'screen' ? 0 : 2 * px}
              vectorEffect="non-scaling-stroke"
            />
          ))}
          <path
            className="canvas-minimap-shade"
            fillRule="evenodd"
            d={`M${w.x} ${w.y}h${w.width}v${w.height}h${-w.width}z M${v.x} ${v.y}v${v.height}h${v.width}v${-v.height}z`}
          />
          <rect
            className="canvas-minimap-view"
            data-testid="minimap-view"
            x={v.x}
            y={v.y}
            width={v.width}
            height={v.height}
            rx={2 * px}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      </div>
    </div>
  );
}

/** After a change, the design canvas's picture waits this long for the next one. */
const REDRAW_MS = 600;

/**
 * The design canvas's minimap: the screen and everything parked around it, drawn by the engine
 * off screen a moment after each change, with the selection outlined.
 */
export function CanvasMinimap({
  docId,
  engine,
  controller,
  selection,
  view,
  size,
  deps,
  device,
}: {
  docId: string;
  engine: CanvasEngine | null;
  controller: CanvasController | null;
  selection: readonly string[];
  view: ViewState;
  size: Size;
  deps: EngineDeps;
  device(): DeviceProfile;
}) {
  const shown = useCanvasPrefs((s) => s.minimap);
  // Not behind another tab (no size): each picture is drawn by an engine of its own, and with
  // several open tabs every edit would start one for each of them.
  const inFront = size.width >= 1 && size.height >= 1;
  const wanted = shown && inFront && engine !== null && controller !== null;
  const frame = engine?.frameRect() ?? null;
  const drawn = useCanvasMap(wanted, docId, controller, frame, deps, device);
  if (!wanted || engine === null || controller === null) return null;

  const shapes: MapShape[] = [];
  if (frame !== null) shapes.push({ ...frame, kind: 'screen' });
  for (const r of drawn?.parked ?? []) shapes.push({ ...r, kind: 'parked' });
  for (const id of selection) {
    const q = engine.worldQuad(id);
    if (q !== null) shapes.push({ ...bounds(q), kind: 'selected' });
  }
  return (
    <Minimap
      content={drawn?.content ?? frame}
      view={view}
      size={size}
      picture={drawn?.picture ?? null}
      shapes={shapes}
      onView={(v) => useEditor.getState().setView(docId, v)}
      onFit={() => controller.showAll()}
    />
  );
}

interface CanvasMap {
  content: Rect | null;
  parked: Rect[];
  picture: MapPicture | null;
}

/**
 * Everything in the document and its picture, measured and drawn while the map is wanted: once
 * when it appears and again a moment after each change of the project, the screen size, the theme
 * or the language. A map that comes back unchanged keeps its picture.
 */
function useCanvasMap(
  wanted: boolean,
  docId: string,
  controller: CanvasController | null,
  frame: Rect | null,
  deps: EngineDeps,
  device: () => DeviceProfile,
): CanvasMap | null {
  const store = useEditor((s) => s.session?.store ?? null);
  const revision = useEditor((s) => s.revision);
  const theme = useEditor((s) => s.previewTheme);
  const locale = useEditor((s) => s.previewLocale);
  const appTheme = useAppTheme((s) => s.theme);
  const [drawn, setDrawn] = useState<CanvasMap | null>(null);
  const busy = useRef(false);
  const again = useRef(false);
  const drawRef = useRef<() => void>(() => {});
  /** What the last picture shows. */
  const shows = JSON.stringify([docId, revision, theme, locale, appTheme, frame]);
  const pictured = useRef<{ store: typeof store; shows: string } | null>(null);

  // The drawing with this render's project, theme and language, for the timer below.
  useEffect(() => {
    drawRef.current = () => {
      if (!wanted || store === null || controller === null) return;
      if (busy.current) {
        again.current = true;
        return;
      }
      pictured.current = { store, shows };
      const content = controller.contentBounds();
      const parked = controller.parkedBoxes();
      busy.current = true;
      again.current = false;
      const area = content;
      if (area === null) {
        setDrawn({ content, parked, picture: null });
        busy.current = false;
        return;
      }
      drawThumbnail(
        { store, deps, device },
        {
          docId,
          region: area,
          pasteboard: pasteboardColor(),
          ...(theme !== null ? { theme } : {}),
          ...(locale !== null ? { locale } : {}),
        },
        MAP_WIDTH * 2,
      )
        .then(
          (canvas) =>
            setDrawn({ content, parked, picture: { src: canvas.toDataURL('image/png'), area } }),
          // No picture: the map still shows the boxes and where the view is.
          () => setDrawn({ content, parked, picture: null }),
        )
        .finally(() => {
          busy.current = false;
          if (again.current) drawRef.current();
        });
    };
  });

  const first = drawn === null;
  useEffect(() => {
    if (!wanted) return;
    if (pictured.current?.store === store && pictured.current.shows === shows) return;
    const timer = setTimeout(() => drawRef.current(), first ? 0 : REDRAW_MS);
    return () => clearTimeout(timer);
    // `first` only decides the first wait; a new picture must not draw again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, store, controller, shows]);

  return drawn;
}
