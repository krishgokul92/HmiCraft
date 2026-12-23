/**
 * Timeline panel (07 § 7.8): the animations of the active document. Pick or create an
 * animation and edit its settings; tracks are grouped by node, keys show as diamonds on a time
 * ruler. The playhead scrubs the canvas (05 § 5.16), keys can be selected (click, Shift/Ctrl+click,
 * marquee), dragged with snapping (10 ms grid, other keys, playhead), deleted, copied and pasted
 * at the playhead, value-scaled and given an easing. The record button turns on auto-key, and
 * the transport previews the animation on the canvas.
 *
 * Model edits go through `TimelineActions`; the shown animation, playhead, key selection, zoom
 * and preview live in `useTimeline`.
 */
import type { Doc } from '@hmicraft/model';
import { getPropDef } from '@hmicraft/schema';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';

import { findNode, rootNode } from '../project/nodes';
import { docView, useEditor } from '../state/editor-store';
import { nameNow } from '../state/follow-project';
import { useTimeline, type KeyRef } from '../state/timeline-store';
import { EasingPopover, type AnchorRect } from '../ui/EasingEditor';
import { easingLabel, sameEasing, type Easing } from '../ui/easing-presets';
import {
  CheckboxField,
  ColorField,
  FieldRow,
  MIXED,
  NumberField,
  SelectField,
  TextField,
  type Mixed,
} from '../ui/fields';
import { useTyped } from '../ui/typed-text';
import { kindOf } from '../ui/value-kind';
import {
  DEFAULT_PX_PER_MS,
  GRID_MS,
  LABEL_WIDTH_PX,
  MAX_PX_PER_MS,
  MIN_PX_PER_MS,
  ROW_HEIGHT_PX,
  RULER_HEIGHT_PX,
  clampZoom,
  copyKeys,
  dragDelta,
  fitZoom,
  formatMs,
  hitKey,
  isScalable,
  keyId,
  keyMoves,
  laneWidth,
  meanValue,
  pasteKeys,
  pointsInRect,
  rectFrom,
  rulerTicks,
  scaleValue,
  snapTime,
  timeToX,
  updateSelection,
  xToTime,
  zoomAt,
  type ClipKey,
  type KeyPoint,
  type Rect,
  type SnapKind,
} from './timeline-geometry';
import { AnimationLayers, layersOf, type AnimationLayerActions } from './AnimationLayers';
import './timeline.css';
import { ifConfirmed } from '../ui/confirm';

export type { Easing } from '../ui/easing-presets';

export interface AnimationSettingsPatch {
  durationMs?: number;
  loop?: 'none' | 'loop' | 'pingpong';
  repeat?: number;
  autoplay?: boolean;
  fill?: 'commit' | 'release';
  /** P1: an animation layer; `undefined` = below all layers. */
  layer?: string | undefined;
  fadeInMs?: number;
  fadeOutMs?: number;
}

export interface KeyEdit {
  target: string;
  prop: string;
  t: number;
  v: unknown;
  easing?: Easing;
}

/** Editing commands of the Timeline panel (implemented by the editor controller). */
export interface TimelineActions extends AnimationLayerActions {
  /** Creates `animation1`…, returns its name. */
  addAnimation(docId: string): string | null;
  renameAnimation(docId: string, from: string, to: string): void;
  removeAnimation(docId: string, name: string): void;
  setAnimationSettings(
    docId: string,
    name: string,
    patch: AnimationSettingsPatch,
    coalesceKey?: string,
  ): void;
  /** First key = the current value at `atMs`. */
  addTrack(docId: string, name: string, target: string, prop: string, atMs: number): void;
  removeTrack(docId: string, name: string, target: string, prop: string): void;
  /** Upsert (paste). */
  setKeys(docId: string, name: string, keys: readonly KeyEdit[], coalesceKey?: string): void;
  updateKeys(
    docId: string,
    name: string,
    edits: readonly {
      target: string;
      prop: string;
      t: number;
      v?: unknown;
      easing?: Easing | null;
    }[],
    coalesceKey?: string,
  ): void;
  moveKeys(
    docId: string,
    name: string,
    moves: readonly { target: string; prop: string; fromT: number; toT: number }[],
    coalesceKey?: string,
  ): void;
  removeKeys(docId: string, name: string, keys: readonly KeyRef[]): void;
  setLeadEasing(
    docId: string,
    name: string,
    target: string,
    prop: string,
    easing: Easing | null,
  ): void;
  animatableProps(docId: string, nodeId: string): readonly { name: string; type: string }[];
  valueAt(docId: string, nodeId: string, prop: string): unknown;
  nodeLabel(docId: string, nodeId: string): string;
  selectNode(docId: string, nodeId: string): void;
}

// ---- animation data ---------------------------------------------------------------------------

export interface KeyData {
  t: number;
  v: unknown;
  easing?: Easing;
}

export interface TrackData {
  target: string;
  prop: string;
  /** Sorted by time. */
  keys: readonly KeyData[];
  leadEasing?: Easing;
}

export type LoopMode = 'none' | 'loop' | 'pingpong';
export type FillMode = 'commit' | 'release';

export interface AnimationData {
  name: string;
  durationMs: number;
  loop: LoopMode;
  repeat: number;
  autoplay: boolean;
  fill: FillMode;
  /** P1 (03 § 3.5). */
  layer: string | null;
  fadeInMs: number;
  fadeOutMs: number;
  tracks: readonly TrackData[];
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** The animations of a host document (03 § 3.5), with defaults applied and keys sorted. */
export function animationsOf(data: Readonly<Record<string, unknown>> | undefined): AnimationData[] {
  const list = data?.animations;
  if (!Array.isArray(list)) return [];
  const out: AnimationData[] = [];
  for (const a of list) {
    if (!isObj(a)) continue;
    const name = a['name'];
    if (typeof name !== 'string') continue;
    const tracks: TrackData[] = [];
    const rawTracks = a['tracks'];
    for (const tr of Array.isArray(rawTracks) ? rawTracks : []) {
      if (!isObj(tr)) continue;
      const target = tr['target'];
      const prop = tr['prop'];
      if (typeof target !== 'string' || typeof prop !== 'string') continue;
      const rawKeys = tr['keys'];
      const keys: KeyData[] = [];
      for (const k of Array.isArray(rawKeys) ? rawKeys : []) {
        if (!isObj(k) || typeof k['t'] !== 'number') continue;
        const kd: KeyData = { t: k['t'], v: k['v'] };
        if (k['easing'] !== undefined) kd.easing = k['easing'] as Easing;
        keys.push(kd);
      }
      keys.sort((x, y) => x.t - y.t);
      const td: TrackData = { target, prop, keys };
      if (tr['leadEasing'] !== undefined) td.leadEasing = tr['leadEasing'] as Easing;
      tracks.push(td);
    }
    const loop = a['loop'];
    out.push({
      name,
      durationMs: typeof a['durationMs'] === 'number' ? a['durationMs'] : 0,
      loop: loop === 'loop' || loop === 'pingpong' ? loop : 'none',
      repeat: typeof a['repeat'] === 'number' ? a['repeat'] : 0,
      autoplay: a['autoplay'] === true,
      fill: a['fill'] === 'release' ? 'release' : 'commit',
      layer: typeof a['layer'] === 'string' ? a['layer'] : null,
      fadeInMs: typeof a['fadeInMs'] === 'number' ? a['fadeInMs'] : 0,
      fadeOutMs: typeof a['fadeOutMs'] === 'number' ? a['fadeOutMs'] : 0,
      tracks,
    });
  }
  return out;
}

function trackOf(anim: AnimationData, target: string, prop: string): TrackData | undefined {
  return anim.tracks.find((t) => t.target === target && t.prop === prop);
}

/** Rows of the track list: a node row per target, then its prop rows unless collapsed. */
type Row =
  | { kind: 'node'; target: string; tracks: readonly TrackData[] }
  | { kind: 'track'; target: string; track: TrackData };

function buildRows(anim: AnimationData, collapsed: ReadonlySet<string>): Row[] {
  const groups = new Map<string, TrackData[]>();
  for (const tr of anim.tracks) {
    const g = groups.get(tr.target);
    if (g) g.push(tr);
    else groups.set(tr.target, [tr]);
  }
  const rows: Row[] = [];
  for (const [target, tracks] of groups) {
    rows.push({ kind: 'node', target, tracks });
    if (!collapsed.has(target))
      for (const track of tracks) rows.push({ kind: 'track', target, track });
  }
  return rows;
}

const rowCenterY = (index: number) => RULER_HEIGHT_PX + index * ROW_HEIGHT_PX + ROW_HEIGHT_PX / 2;

/** Key positions of a row in content coordinates; a node row has one summary key per time. */
function rowPoints(row: Row, index: number, z: number): KeyPoint<KeyRef[]>[] {
  const y = rowCenterY(index);
  const x = (t: number) => LABEL_WIDTH_PX + timeToX(t, z);
  if (row.kind === 'track')
    return row.track.keys.map((k) => ({
      ref: [{ target: row.target, prop: row.track.prop, t: k.t }],
      x: x(k.t),
      y,
    }));
  const byT = new Map<number, KeyRef[]>();
  for (const tr of row.tracks)
    for (const k of tr.keys) {
      const ref = { target: row.target, prop: tr.prop, t: k.t };
      const list = byT.get(k.t);
      if (list) list.push(ref);
      else byT.set(k.t, [ref]);
    }
  return [...byT.entries()].sort((a, b) => a[0] - b[0]).map(([t, ref]) => ({ ref, x: x(t), y }));
}

// ---- small helpers ----------------------------------------------------------------------------

const NO_KEYS: readonly KeyRef[] = [];
const HOST_KINDS = new Set(['screen', 'component', 'scene3d']);

let gestureSeq = 0;
const nextGesture = () => ++gestureSeq;

/** Panel-local clipboard of copied keys (07 § 7.8), kept across documents. */
let clipboard: readonly ClipKey[] = [];
const setClipboard = (keys: readonly ClipKey[]) => {
  clipboard = keys;
};

function isTyping(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  return (
    !!el &&
    (el.tagName === 'INPUT' ||
      el.tagName === 'TEXTAREA' ||
      el.tagName === 'SELECT' ||
      el.isContentEditable === true)
  );
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

interface PropInfo {
  type: string;
  values: readonly string[] | null;
  min: number | undefined;
  max: number | undefined;
}

interface SelKey {
  ref: KeyRef;
  track: TrackData;
  key: KeyData;
}

type Gesture =
  | { kind: 'scrub' }
  | {
      kind: 'keys';
      startX: number;
      anchorT: number;
      moving: KeyRef[];
      minT: number;
      others: number[];
      delta: number;
      moved: boolean;
      /** Clicking (no drag) a key of a larger selection selects just it. */
      collapseTo: KeyRef[] | null;
    }
  | {
      kind: 'marquee';
      x0: number;
      y0: number;
      base: readonly KeyRef[];
      additive: boolean;
      moved: boolean;
    };

// ---- panel ------------------------------------------------------------------------------------

export function TimelinePanel({ actions }: { actions: TimelineActions }) {
  const session = useEditor((s) => s.session);
  useEditor((s) => s.revision);
  const docId = useEditor((s) => s.activeDocId);
  const doc = docId ? session?.store.getDoc(docId) : undefined;
  if (!session || !docId || !doc || !HOST_KINDS.has(doc.kind)) {
    return (
      <p className="panel-empty">Open a screen, component or 3D scene to see its animations.</p>
    );
  }
  return (
    <TimelineDoc
      key={docId}
      docId={docId}
      doc={doc}
      readOnly={session.store.readOnly}
      actions={actions}
    />
  );
}

/** Inline rename field: Enter or blur commits, Esc cancels. */
function RenameInput({ value, onDone }: { value: string; onDone(v: string | null): void }) {
  return (
    <input
      className="rename tl-rename"
      aria-label="Animation name"
      autoFocus
      defaultValue={value}
      onBlur={(e) => {
        const v = e.target.value.trim();
        onDone(v === '' || v === value ? null : v);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') onDone(null);
      }}
    />
  );
}

function TimelineDoc({
  docId,
  doc,
  readOnly,
  actions,
}: {
  docId: string;
  doc: Doc;
  readOnly: boolean;
  actions: TimelineActions;
}) {
  const animations = animationsOf(doc.data);
  const layers = layersOf(doc.data);
  const shown = useTimeline((s) => s.animation[docId] ?? null);
  const playhead = useTimeline((s) => s.playhead[docId] ?? 0);
  const selection = useTimeline((s) => s.selection[docId] ?? NO_KEYS);
  const zoomStored = useTimeline((s) => s.zoom[docId]);
  const autoKey = useTimeline((s) => s.autoKey);
  const previewLoop = useTimeline((s) =>
    s.previewing?.docId === docId ? s.previewing.loop : null,
  );
  const editorSel = useEditor((s) => docView(s, docId).selection);

  const [picked, setPicked] = useState<string | null>(null);
  // The picked animation can get a new name at any time, also by Undo.
  const [pickedIn, setPickedIn] = useState(doc.data);
  if (pickedIn !== doc.data) {
    setPickedIn(doc.data);
    if (picked !== null) setPicked(nameNow(picked, animationsOf(pickedIn), animations) ?? picked);
  }
  const [renaming, setRenaming] = useState(false);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const [snapOn, setSnapOn] = useState(true);
  const [loopPref, setLoopPref] = useState(false);
  const [view, setView] = useState({ left: 0, width: 900 });
  const [dragView, setDragView] = useState<{
    delta: number;
    snapTo: SnapKind;
    anchorT: number;
  } | null>(null);
  const [marquee, setMarquee] = useState<Rect | null>(null);
  const [easingFor, setEasingFor] = useState<{
    mode: 'keys' | 'lead';
    rect: AnchorRect;
    el: Element;
  } | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const nudgeKey = useRef<string | null>(null);
  const pendingScroll = useRef<number | null>(null);
  const fieldGestures = useRef<Record<string, number>>({});

  const exists = (n: string | null): n is string =>
    n !== null && animations.some((a) => a.name === n);
  const currentName = exists(shown)
    ? shown
    : exists(picked)
      ? picked
      : (animations[0]?.name ?? null);
  const anim = animations.find((a) => a.name === currentName) ?? null;
  const isShown = anim !== null && shown === anim.name;
  const z = clampZoom(zoomStored ?? DEFAULT_PX_PER_MS);
  const duration = anim?.durationMs ?? 0;
  const shownMissing = shown !== null && !exists(shown);
  const hasAnim = anim !== null;

  // ---- effects ----

  // The shown animation was removed (or undone): the canvas returns to rest.
  useEffect(() => {
    if (shownMissing) useTimeline.getState().setAnimation(docId, null);
  }, [shownMissing, docId]);

  // Canvas preview: advance the playhead every frame from where it is (07 § 7.8 Transport).
  useEffect(() => {
    if (previewLoop === null) return;
    let raf = 0;
    let last: number | null = null;
    const tick = (now: number) => {
      const st = useTimeline.getState();
      if (st.previewing?.docId !== docId) return;
      const dt = last === null ? 0 : Math.min(100, Math.max(0, now - last));
      last = now;
      if (!(duration > 0)) {
        st.stopPreview();
        return;
      }
      let next = (st.playhead[docId] ?? 0) + dt;
      if (next >= duration) {
        if (previewLoop) next %= duration;
        else {
          st.setPlayhead(docId, duration);
          st.stopPreview();
          return;
        }
      }
      st.setPlayhead(docId, next);
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [previewLoop, duration, docId]);

  // Leaving the panel (or the document) stops its preview.
  useEffect(
    () => () => {
      const st = useTimeline.getState();
      if (st.previewing?.docId === docId) st.stopPreview();
    },
    [docId],
  );

  // Ctrl+wheel zooms around the pointer; needs a non-passive listener to stop page zoom.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !hasAnim) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const anchorX = Math.max(0, e.clientX - rect.left - LABEL_WIDTH_PX);
      const cur = clampZoom(useTimeline.getState().zoom[docId] ?? DEFAULT_PX_PER_MS);
      const next = zoomAt(cur, Math.exp(-e.deltaY * 0.0015), anchorX, el.scrollLeft);
      pendingScroll.current = next.scrollLeft;
      useTimeline.getState().setZoom(docId, next.pxPerMs);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [docId, hasAnim]);

  // Track the visible lane range (ruler ticks are only made for it).
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !hasAnim || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() =>
      setView({ left: el.scrollLeft, width: el.clientWidth || 900 }),
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, [hasAnim]);

  // After a zoom, restore the scroll position that keeps the anchor in place.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && pendingScroll.current !== null) {
      el.scrollLeft = pendingScroll.current;
      pendingScroll.current = null;
    }
  }, [z]);

  // ---- derived data ----

  const root = rootNode(doc);
  const rows = anim ? buildRows(anim, collapsed) : [];
  const points = rows.map((r, i) => rowPoints(r, i, z));
  const allPoints = points.flat();
  const allKeys: KeyRef[] = anim
    ? anim.tracks.flatMap((tr) =>
        tr.keys.map((k) => ({ target: tr.target, prop: tr.prop, t: k.t })),
      )
    : [];
  const allKeyTimes = allKeys.map((k) => k.t);
  const lastKeyT = allKeyTimes.length > 0 ? Math.max(...allKeyTimes) : 0;
  const maxT = Math.max(duration, lastKeyT);
  const selIds = new Set(selection.map(keyId));
  const selKeys: SelKey[] = anim
    ? selection.flatMap((ref) => {
        const track = trackOf(anim, ref.target, ref.prop);
        const key = track?.keys.find((k) => k.t === ref.t);
        return track && key ? [{ ref, track, key }] : [];
      })
    : [];
  const labelOf = (target: string) => actions.nodeLabel(docId, target);
  const propInfo = (target: string, prop: string): PropInfo => {
    const fromActions = actions.animatableProps(docId, target).find((p) => p.name === prop);
    const node = findNode(root, target)?.node;
    const def = node ? getPropDef(node.type, prop) : undefined;
    return {
      type: fromActions?.type ?? def?.type ?? 'unknown',
      values: def?.values ? def.values.map(String) : null,
      min: def?.min ?? undefined,
      max: def?.max ?? undefined,
    };
  };

  // ---- commands ----

  const tl = () => useTimeline.getState();
  const animName = anim?.name ?? '';
  /** One coalesce key per gesture of a field: scrubbing shares it, a committed edit ends it. */
  const fieldKey = (field: string, final: boolean) => {
    const g = fieldGestures.current;
    const n = g[field] ?? nextGesture();
    if (final) delete g[field];
    else g[field] = n;
    return `timeline:${docId}:${animName}:${field}:${n}`;
  };

  /** Shows the current animation on the canvas, keeping the key selection. */
  const show = () => {
    if (!anim || shown === anim.name) return;
    const keep = selection;
    tl().setAnimation(docId, anim.name);
    tl().select(docId, keep);
  };
  const pick = (name: string) => {
    setPicked(name);
    tl().setAnimation(docId, name);
  };
  const newAnimation = () => {
    const name = actions.addAnimation(docId);
    if (!name) return;
    setPicked(name);
    tl().setAnimation(docId, name);
    tl().setPlayhead(docId, 0);
  };
  const rename = (to: string) => {
    if (!anim) return;
    if (animations.some((a) => a.name === to)) {
      useEditor.getState().toast(`An animation named ${to} already exists`, 'error');
      return;
    }
    actions.renameAnimation(docId, anim.name, to);
  };
  const removeAnimation = () => {
    if (!anim) return;
    ifConfirmed(`Delete animation ${anim.name}?`, () => {
      if (shown === anim.name) tl().setAnimation(docId, null);
      setPicked(null);
      actions.removeAnimation(docId, anim.name);
    });
  };
  const settings = (patch: AnimationSettingsPatch, field: string, final: boolean) => {
    if (anim) actions.setAnimationSettings(docId, anim.name, patch, fieldKey(field, final));
  };

  const setPlayheadClamped = (t: number) => tl().setPlayhead(docId, Math.min(Math.max(0, t), maxT));
  const play = () => {
    if (!anim) return;
    show();
    if (playhead >= duration && !loopPref) tl().setPlayhead(docId, 0);
    tl().startPreview(docId, loopPref);
  };
  const toggleLoop = () => {
    const next = !loopPref;
    setLoopPref(next);
    if (previewLoop !== null) tl().startPreview(docId, next);
  };

  const moveRefs = (refs: readonly KeyRef[], delta: number, coalesceKey: string) => {
    if (!anim || refs.length === 0 || delta === 0) return;
    actions.moveKeys(docId, anim.name, keyMoves(refs, delta), coalesceKey);
    tl().select(
      docId,
      refs.map((r) => ({ ...r, t: Math.max(0, Math.round((r.t + delta) * 1000) / 1000) })),
    );
  };
  const deleteSelected = () => {
    if (!anim || readOnly || selKeys.length === 0) return;
    actions.removeKeys(
      docId,
      anim.name,
      selKeys.map((k) => k.ref),
    );
    tl().select(docId, []);
  };
  const copySelected = () => {
    if (selKeys.length === 0) return;
    setClipboard(
      copyKeys(
        selKeys.map((k) => ({
          target: k.ref.target,
          prop: k.ref.prop,
          t: k.ref.t,
          v: k.key.v,
          ...(k.key.easing !== undefined ? { easing: k.key.easing } : {}),
        })),
      ),
    );
  };
  const paste = () => {
    if (!anim || readOnly || clipboard.length === 0) return;
    // Keys copied from one node go to another node selected in the editor, if it has the props.
    const single = editorSel.length === 1 ? (editorSel[0] ?? null) : null;
    let retarget: string | null = null;
    const first = clipboard[0];
    if (single && first && first.target !== single) {
      const props = new Set(actions.animatableProps(docId, single).map((p) => p.name));
      if (clipboard.every((c) => c.target === first.target && props.has(c.prop))) retarget = single;
    }
    const keys = pasteKeys(clipboard, playhead, retarget);
    actions.setKeys(docId, anim.name, keys, `timeline:paste:${docId}:${nextGesture()}`);
    tl().select(
      docId,
      keys.map((k) => ({ target: k.target, prop: k.prop, t: k.t })),
    );
    for (const k of keys) expand(k.target);
  };
  const expand = (target: string) =>
    setCollapsed((c) => {
      if (!c.has(target)) return c;
      const next = new Set(c);
      next.delete(target);
      return next;
    });
  const toggleCollapsed = (target: string) =>
    setCollapsed((c) => {
      const next = new Set(c);
      if (next.has(target)) next.delete(target);
      else next.add(target);
      return next;
    });
  const addKeyAtPlayhead = (target: string, prop: string) => {
    if (!anim || readOnly) return;
    const t = Math.round(playhead);
    actions.setKeys(docId, anim.name, [
      { target, prop, t, v: actions.valueAt(docId, target, prop) },
    ]);
    tl().select(docId, [{ target, prop, t }]);
  };

  // Tracks can be added for the nodes selected in the editor (the props they all have).
  const trackNodes = editorSel.filter((id) => findNode(root, id) !== null);
  const trackProps: { name: string; type: string; done: boolean }[] = [];
  if (anim && trackNodes.length > 0) {
    const lists = trackNodes.map((id) => actions.animatableProps(docId, id));
    for (const p of lists[0] ?? []) {
      if (!lists.every((l) => l.some((q) => q.name === p.name))) continue;
      const done = trackNodes.every((id) => trackOf(anim, id, p.name) !== undefined);
      trackProps.push({ name: p.name, type: p.type, done });
    }
  }
  const addTrack = (prop: string) => {
    if (!anim || readOnly) return;
    const t = Math.round(playhead);
    const added = trackNodes.filter((id) => trackOf(anim, id, prop) === undefined);
    for (const id of added) {
      actions.addTrack(docId, anim.name, id, prop, t);
      expand(id);
    }
    show();
    // Its value is what one sets next.
    tl().select(
      docId,
      added.map((target) => ({ target, prop, t })),
    );
  };

  // ---- easing ----

  const openEasing = (mode: 'keys' | 'lead', el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    setEasingFor({ mode, el, rect: { left: r.left, top: r.top, bottom: r.bottom } });
  };
  const closeEasing = () => setEasingFor(null);
  const singleTrack =
    selKeys.length > 0 &&
    selKeys.every(
      (k) => k.track.target === selKeys[0]!.track.target && k.track.prop === selKeys[0]!.track.prop,
    )
      ? selKeys[0]!.track
      : null;
  const applyEasing = (e: Easing | null) => {
    if (!anim || readOnly || !easingFor) return;
    if (easingFor.mode === 'keys')
      actions.updateKeys(
        docId,
        anim.name,
        selKeys.map((k) => ({ target: k.ref.target, prop: k.ref.prop, t: k.ref.t, easing: e })),
      );
    else if (singleTrack)
      actions.setLeadEasing(docId, anim.name, singleTrack.target, singleTrack.prop, e);
    setEasingFor(null);
  };
  const keyEasings = selKeys.map((k) => k.key.easing ?? null);
  const easingMixed = keyEasings.some((e) => !sameEasing(e, keyEasings[0] ?? null));

  // ---- keyboard ----

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!rootRef.current?.contains(e.target as Node) || isTyping(e.target) || !anim) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    let handled = true;
    if ((e.key === 'Delete' || e.key === 'Backspace') && !ctrl) deleteSelected();
    else if (ctrl && !e.shiftKey && !e.altKey && k === 'c') copySelected();
    else if (ctrl && !e.altKey && k === 'v') paste();
    else if (ctrl && !e.shiftKey && !e.altKey && k === 'a') tl().select(docId, allKeys);
    else if (e.key === 'Escape' && selection.length > 0) tl().select(docId, []);
    else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !ctrl && selKeys.length > 0) {
      if (!readOnly) {
        const minT = Math.min(...selKeys.map((s) => s.ref.t));
        const step = (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 100 : GRID_MS);
        const delta = Math.max(-minT, step);
        nudgeKey.current ??= `timeline:nudge:${docId}:${anim.name}:${nextGesture()}`;
        moveRefs(
          selKeys.map((s) => s.ref),
          delta,
          nudgeKey.current,
        );
      }
    } else handled = false;
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  };
  const onKeyUp = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key.startsWith('Arrow')) nudgeKey.current = null;
  };

  // ---- pointer gestures on the lanes and ruler ----

  const contentPoint = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = contentRef.current?.getBoundingClientRect();
    return [e.clientX - (r?.left ?? 0), e.clientY - (r?.top ?? 0)];
  };
  const scrubTo = (cx: number, alt: boolean) => {
    const t = xToTime(cx - LABEL_WIDTH_PX, z);
    const s = snapTime(t, { pxPerMs: z, enabled: snapOn && !alt, keys: allKeyTimes });
    setPlayheadClamped(s.t);
  };
  const capture = (pointerId: number) => {
    const el = contentRef.current;
    if (el && typeof el.setPointerCapture === 'function') {
      try {
        el.setPointerCapture(pointerId);
      } catch {
        // The pointer may already be gone.
      }
    }
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !anim) return;
    const target = e.target as HTMLElement;
    if (target.closest('.tl-label')) return;
    const [cx, cy] = contentPoint(e);
    if (target.closest('[data-ruler]')) {
      if (previewLoop !== null) tl().stopPreview();
      show();
      gesture.current = { kind: 'scrub' };
      scrubTo(cx, e.altKey);
      capture(e.pointerId);
      return;
    }
    const rowEl = target.closest<HTMLElement>('[data-row]');
    const rowIndex = rowEl ? Number(rowEl.dataset.row) : -1;
    const pts = rowIndex >= 0 ? (points[rowIndex] ?? []) : [];
    const keyEl = target.closest<HTMLElement>('[data-key]');
    const hit = keyEl
      ? (pts[Number(keyEl.dataset.key)]?.ref ?? null)
      : rowIndex >= 0
        ? hitKey(pts, cx, rowCenterY(rowIndex))
        : null;
    const toggle = e.shiftKey || e.ctrlKey || e.metaKey;
    if (hit && hit.length > 0) {
      const allSelected = hit.every((h) => selIds.has(keyId(h)));
      let next: readonly KeyRef[] = selection;
      let collapseTo: KeyRef[] | null = null;
      if (toggle) next = updateSelection(selection, hit, 'toggle');
      else if (!allSelected) next = updateSelection(selection, hit, 'replace');
      else collapseTo = hit;
      if (next !== selection) tl().select(docId, next);
      const nowSelected = new Set(next.map(keyId));
      if (readOnly || !hit.every((h) => nowSelected.has(keyId(h)))) return;
      const moving = [...next];
      const movingIds = new Set(moving.map(keyId));
      gesture.current = {
        kind: 'keys',
        startX: e.clientX,
        anchorT: hit[0]!.t,
        moving,
        minT: Math.min(...moving.map((k) => k.t)),
        others: allKeys.filter((k) => !movingIds.has(keyId(k))).map((k) => k.t),
        delta: 0,
        moved: false,
        collapseTo,
      };
      capture(e.pointerId);
      return;
    }
    gesture.current = {
      kind: 'marquee',
      x0: cx,
      y0: cy,
      base: toggle ? selection : NO_KEYS,
      additive: toggle,
      moved: false,
    };
    capture(e.pointerId);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g || !anim) return;
    const [cx, cy] = contentPoint(e);
    if (g.kind === 'scrub') {
      scrubTo(cx, e.altKey);
    } else if (g.kind === 'keys') {
      const dx = e.clientX - g.startX;
      if (!g.moved && Math.abs(dx) < 3) return;
      g.moved = true;
      const d = dragDelta(g.anchorT, dx / z, g.minT, {
        pxPerMs: z,
        enabled: snapOn && !e.altKey,
        playhead,
        keys: g.others,
      });
      g.delta = d.delta;
      setDragView({ delta: d.delta, snapTo: d.to, anchorT: g.anchorT });
    } else {
      if (!g.moved && Math.hypot(cx - g.x0, cy - g.y0) < 3) return;
      g.moved = true;
      const r = rectFrom(g.x0, g.y0, cx, cy);
      setMarquee(r);
      tl().select(docId, updateSelection(g.base, pointsInRect(allPoints, r).flat(), 'add'));
    }
  };

  const finishGesture = (commit: boolean) => {
    const g = gesture.current;
    gesture.current = null;
    setDragView(null);
    setMarquee(null);
    if (!g || !anim) return;
    if (g.kind === 'keys') {
      if (g.moved && commit) {
        // One moveKeys call per drag: one undo step (07 § 7.17).
        moveRefs(g.moving, g.delta, `timeline:drag:${docId}:${anim.name}:${nextGesture()}`);
      } else if (!g.moved && g.collapseTo) tl().select(docId, g.collapseTo);
    } else if (g.kind === 'marquee' && !g.moved && !g.additive && commit) {
      tl().select(docId, []);
    }
  };

  const onKeyActivate = (e: ReactKeyboardEvent<HTMLElement>, refs: KeyRef[]) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    e.stopPropagation();
    const toggle = e.shiftKey || e.ctrlKey || e.metaKey;
    tl().select(docId, updateSelection(selection, refs, toggle ? 'toggle' : 'replace'));
  };

  const onRulerKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 100 : GRID_MS;
    let t: number | null = null;
    if (e.key === 'ArrowLeft') t = playhead - step;
    else if (e.key === 'ArrowRight') t = playhead + step;
    else if (e.key === 'Home') t = 0;
    else if (e.key === 'End') t = duration;
    if (t === null) return;
    e.preventDefault();
    e.stopPropagation();
    show();
    setPlayheadClamped(Math.round(t));
  };

  // ---- zoom ----

  const setZoomAnchored = (next: number) => {
    const el = scrollRef.current;
    const left = el?.scrollLeft ?? 0;
    const width = Math.max(0, (el?.clientWidth ?? view.width) - LABEL_WIDTH_PX);
    const px = timeToX(playhead, z) - left;
    const anchorX = px >= 0 && px <= width ? px : 0;
    const r = zoomAt(z, next / z, anchorX, left);
    pendingScroll.current = r.scrollLeft;
    tl().setZoom(docId, r.pxPerMs);
  };
  const fit = () => {
    const el = scrollRef.current;
    const width = (el?.clientWidth || view.width) - LABEL_WIDTH_PX;
    pendingScroll.current = 0;
    tl().setZoom(docId, fitZoom(Math.max(duration, lastKeyT), width));
  };

  // ---- render ----

  const toolbar = (
    <div className="panel-toolbar tl-toolbar" role="toolbar" aria-label="Timeline">
      {renaming && anim ? (
        <RenameInput
          value={anim.name}
          onDone={(v) => {
            setRenaming(false);
            if (v) rename(v);
          }}
        />
      ) : (
        <select
          aria-label="Animation"
          className="tl-picker"
          value={anim?.name ?? ''}
          disabled={animations.length === 0}
          onChange={(e) => pick(e.target.value)}
        >
          {animations.length === 0 && <option value="">No animations</option>}
          {animations.map((a) => (
            <option key={a.name} value={a.name}>
              {a.name}
            </option>
          ))}
        </select>
      )}
      <button
        type="button"
        className="icon-btn"
        aria-label="New animation"
        title="New animation"
        disabled={readOnly}
        onClick={newAnimation}
      >
        +
      </button>
      <button
        type="button"
        className="icon-btn"
        aria-label="Rename animation"
        title="Rename animation"
        disabled={readOnly || !anim}
        onClick={() => setRenaming(true)}
      >
        ✎
      </button>
      <button
        type="button"
        className="icon-btn"
        aria-label="Delete animation"
        title="Delete animation"
        disabled={readOnly || !anim}
        onClick={removeAnimation}
      >
        ✕
      </button>
      <button
        type="button"
        className="icon-btn tl-toggle"
        aria-label="Show on canvas"
        aria-pressed={isShown}
        title={
          isShown
            ? 'Shown on the canvas at the playhead. Click to return the canvas to rest.'
            : 'Show this animation on the canvas at the playhead'
        }
        disabled={!anim}
        onClick={() => (isShown ? tl().setAnimation(docId, null) : show())}
      >
        {isShown ? '◉' : '○'}
      </button>
      <span className="sep" />
      <button
        type="button"
        className="icon-btn"
        aria-label="Go to start"
        title="Go to start (Home)"
        disabled={!anim}
        onClick={() => {
          show();
          tl().setPlayhead(docId, 0);
        }}
      >
        ⏮
      </button>
      {previewLoop !== null ? (
        <button
          type="button"
          className="icon-btn"
          aria-label="Pause preview"
          title="Pause preview"
          onClick={() => tl().stopPreview()}
        >
          ❚❚
        </button>
      ) : (
        <button
          type="button"
          className="icon-btn"
          aria-label="Play preview"
          title="Play the animation on the canvas"
          disabled={!anim || duration <= 0}
          onClick={play}
        >
          ▶
        </button>
      )}
      <button
        type="button"
        className="icon-btn tl-toggle"
        aria-label="Loop preview"
        aria-pressed={loopPref}
        title="Loop the preview"
        disabled={!anim}
        onClick={toggleLoop}
      >
        ⟲
      </button>
      <output className="tl-clock" aria-label="Playhead time">
        {Math.round(playhead)} / {Math.round(duration)} ms
      </output>
      <span className="sep" />
      <button
        type="button"
        className="icon-btn tl-record"
        aria-label="Auto-key"
        aria-pressed={autoKey}
        title={
          autoKey
            ? 'Auto-key on: property edits write keys at the playhead'
            : 'Auto-key: record property edits as keys at the playhead'
        }
        disabled={readOnly}
        onClick={() => {
          // Auto-key records into the shown animation: show it when turning auto-key on.
          if (!autoKey) show();
          tl().setAutoKey(!autoKey);
        }}
      >
        ●
      </button>
      <select
        aria-label="Add track"
        className="tl-add-track"
        value=""
        disabled={readOnly || !anim || trackProps.length === 0}
        title={
          !anim
            ? 'Create an animation first'
            : trackNodes.length === 0
              ? 'Select a node to add a track for it'
              : `Add a track for ${trackNodes.map(labelOf).join(', ')}`
        }
        onChange={(e) => {
          if (e.target.value) addTrack(e.target.value);
        }}
      >
        <option value="">+ Track</option>
        {trackProps.map((p) => (
          <option key={p.name} value={p.name} disabled={p.done}>
            {p.name}
            {p.done ? ' (has track)' : ''}
          </option>
        ))}
      </select>
      <button
        type="button"
        className="icon-btn tl-toggle"
        aria-label="Snapping"
        aria-pressed={snapOn}
        title="Snap to the 10 ms grid, other keys and the playhead (hold Alt to drag freely)"
        onClick={() => setSnapOn(!snapOn)}
      >
        ⌖
      </button>
      <span className="spacer" />
      <button
        type="button"
        className="icon-btn"
        aria-label="Zoom out"
        title="Zoom out (Ctrl+wheel)"
        disabled={!anim}
        onClick={() => setZoomAnchored(z / 1.5)}
      >
        −
      </button>
      <input
        type="range"
        className="tl-zoom"
        aria-label="Timeline zoom"
        min={Math.log10(MIN_PX_PER_MS)}
        max={Math.log10(MAX_PX_PER_MS)}
        step={0.01}
        value={Math.log10(z)}
        disabled={!anim}
        onChange={(e) => setZoomAnchored(10 ** Number(e.target.value))}
      />
      <button
        type="button"
        className="icon-btn"
        aria-label="Zoom in"
        title="Zoom in (Ctrl+wheel)"
        disabled={!anim}
        onClick={() => setZoomAnchored(z * 1.5)}
      >
        +
      </button>
      <button
        type="button"
        className="icon-btn"
        aria-label="Zoom to fit"
        title="Fit the animation"
        disabled={!anim}
        onClick={fit}
      >
        ⇔
      </button>
    </div>
  );

  if (!anim) {
    return (
      <div className="timeline-panel" ref={rootRef}>
        {toolbar}
        <div className="panel-empty tl-empty">
          <p>No animations yet. Animations move props of this document&apos;s nodes over time.</p>
          <button type="button" disabled={readOnly} onClick={newAnimation}>
            New animation
          </button>
        </div>
      </div>
    );
  }

  const laneW = laneWidth(maxT, z, view.width - LABEL_WIDTH_PX);
  const contentW = LABEL_WIDTH_PX + laneW;
  const visFrom = xToTime(view.left - 40, z);
  const visTo = xToTime(view.left + view.width + 40, z);
  const ticks = rulerTicks(z, Math.max(0, visFrom), Math.min(visTo, xToTime(laneW, z)));
  const dispT = (ref: KeyRef) =>
    dragView && selIds.has(keyId(ref)) ? Math.max(0, ref.t + dragView.delta) : ref.t;
  const selectedNodes = new Set(editorSel);

  return (
    <div className="timeline-panel" ref={rootRef} onKeyDown={onKeyDown} onKeyUp={onKeyUp}>
      {toolbar}
      <div className="tl-body">
        <div
          className="tl-scroll"
          ref={scrollRef}
          tabIndex={-1}
          onScroll={(e) =>
            setView({
              left: e.currentTarget.scrollLeft,
              width: e.currentTarget.clientWidth || view.width,
            })
          }
        >
          <div
            className="tl-content"
            ref={contentRef}
            style={{ width: contentW }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={() => finishGesture(true)}
            onPointerCancel={() => finishGesture(false)}
          >
            <div className="tl-row tl-ruler-row" style={{ height: RULER_HEIGHT_PX }}>
              <div className="tl-label tl-corner" style={{ width: LABEL_WIDTH_PX }}>
                <span className="muted">{plural(anim.tracks.length, 'track')}</span>
              </div>
              <div
                className="tl-ruler"
                data-ruler=""
                role="slider"
                tabIndex={0}
                aria-label="Playhead"
                aria-valuemin={0}
                aria-valuemax={Math.round(maxT)}
                aria-valuenow={Math.round(playhead)}
                aria-valuetext={formatMs(playhead)}
                style={{ width: laneW }}
                onKeyDown={onRulerKey}
              >
                {ticks.map((tk) => (
                  <span
                    key={tk.t}
                    className={tk.major ? 'tl-tick major' : 'tl-tick'}
                    style={{ left: timeToX(tk.t, z) }}
                  >
                    {tk.label}
                  </span>
                ))}
                <span
                  className="tl-ruler-end"
                  style={{ left: timeToX(duration, z) }}
                  title={`End: ${formatMs(duration)}`}
                />
                <span className="tl-playhead-handle" style={{ left: timeToX(playhead, z) }} />
              </div>
            </div>
            {rows.map((row, i) =>
              row.kind === 'node' ? (
                <NodeRow
                  key={`n:${row.target}`}
                  index={i}
                  label={labelOf(row.target)}
                  missing={root !== null && findNode(root, row.target) === null}
                  selected={selectedNodes.has(row.target)}
                  collapsed={collapsed.has(row.target)}
                  points={points[i] ?? []}
                  laneW={laneW}
                  selIds={selIds}
                  laneX={(refs) =>
                    timeToX(dispT(refs.find((r) => selIds.has(keyId(r))) ?? refs[0]!), z)
                  }
                  onToggle={() => toggleCollapsed(row.target)}
                  onSelectNode={() => actions.selectNode(docId, row.target)}
                />
              ) : (
                <TrackRow
                  key={`t:${row.target}:${row.track.prop}`}
                  index={i}
                  track={row.track}
                  nodeLabel={labelOf(row.target)}
                  type={propInfo(row.target, row.track.prop).type}
                  laneW={laneW}
                  z={z}
                  readOnly={readOnly}
                  selIds={selIds}
                  dispT={dispT}
                  onAddKey={() => addKeyAtPlayhead(row.target, row.track.prop)}
                  onRemove={() => {
                    if (selKeys.some((k) => k.track === row.track))
                      tl().select(
                        docId,
                        selection.filter(
                          (r) => !(r.target === row.target && r.prop === row.track.prop),
                        ),
                      );
                    actions.removeTrack(docId, anim.name, row.target, row.track.prop);
                  }}
                  onKeyActivate={onKeyActivate}
                  onJump={(t) => {
                    show();
                    setPlayheadClamped(t);
                  }}
                />
              ),
            )}
            {anim.tracks.length === 0 && (
              <p className="panel-empty tl-no-tracks">
                Select a node and add a track, or turn on auto-key and edit a property.
              </p>
            )}
            <div
              className="tl-after-end"
              aria-hidden="true"
              style={{
                left: LABEL_WIDTH_PX + timeToX(duration, z),
                width: Math.max(0, laneW - timeToX(duration, z)),
              }}
            />
            <div
              className="tl-playhead"
              aria-hidden="true"
              style={{ left: LABEL_WIDTH_PX + timeToX(playhead, z) }}
            />
            {dragView && (dragView.snapTo === 'key' || dragView.snapTo === 'playhead') && (
              <div
                className="tl-snap-guide"
                aria-hidden="true"
                style={{ left: LABEL_WIDTH_PX + timeToX(dragView.anchorT + dragView.delta, z) }}
              />
            )}
            {marquee && (
              <div
                className="tl-marquee"
                aria-hidden="true"
                style={{
                  left: marquee.x0,
                  top: marquee.y0,
                  width: marquee.x1 - marquee.x0,
                  height: marquee.y1 - marquee.y0,
                }}
              />
            )}
          </div>
        </div>
        <aside className="tl-side" aria-label="Keys and animation settings">
          {selKeys.length > 0 && (
            <KeyEditor
              selKeys={selKeys}
              readOnly={readOnly}
              info={propInfo}
              labelOf={labelOf}
              singleTrack={singleTrack}
              easingText={
                easingMixed ? 'Mixed' : easingLabel(keyEasings[0] ?? null, 'Default (linear)')
              }
              onTime={(start, final) => {
                const minT = Math.min(...selKeys.map((k) => k.ref.t));
                const delta = Math.max(0, Math.round(start)) - minT;
                moveRefs(
                  selKeys.map((k) => k.ref),
                  delta,
                  fieldKey('time', final),
                );
              }}
              onValue={(map, final, field) =>
                actions.updateKeys(
                  docId,
                  anim.name,
                  selKeys.map((k) => ({
                    target: k.ref.target,
                    prop: k.ref.prop,
                    t: k.ref.t,
                    v: map(k.key.v),
                  })),
                  fieldKey(`value:${field}`, final),
                )
              }
              onOpenEasing={openEasing}
              onDelete={deleteSelected}
            />
          )}
          <AnimationSettings
            anim={anim}
            layers={layers.map((l) => l.name)}
            readOnly={readOnly}
            onChange={settings}
          />
          <AnimationLayers
            docId={docId}
            layers={layers}
            current={anim.layer}
            readOnly={readOnly}
            actions={actions}
            coalesceKey={fieldKey}
          />
        </aside>
      </div>
      {easingFor && (
        <EasingPopover
          anchor={easingFor.rect}
          anchorEl={easingFor.el}
          title={
            easingFor.mode === 'keys'
              ? `Easing of ${plural(selKeys.length, 'key')}`
              : `Lead-in easing of ${singleTrack?.prop ?? 'track'}`
          }
          value={
            easingFor.mode === 'keys'
              ? easingMixed
                ? null
                : (keyEasings[0] ?? null)
              : (singleTrack?.leadEasing ?? null)
          }
          mixed={easingFor.mode === 'keys' && easingMixed}
          defaultLabel="Default (linear)"
          defaultEasing="linear"
          disabled={readOnly}
          onApply={applyEasing}
          onCancel={closeEasing}
        />
      )}
    </div>
  );
}

// ---- rows -------------------------------------------------------------------------------------

function NodeRow({
  index,
  label,
  missing,
  selected,
  collapsed,
  points,
  laneW,
  selIds,
  laneX,
  onToggle,
  onSelectNode,
}: {
  index: number;
  label: string;
  missing: boolean;
  selected: boolean;
  collapsed: boolean;
  points: readonly KeyPoint<KeyRef[]>[];
  laneW: number;
  selIds: ReadonlySet<string>;
  laneX(refs: readonly KeyRef[]): number;
  onToggle(): void;
  onSelectNode(): void;
}) {
  return (
    <div
      className={`tl-row tl-node-row${selected ? ' is-selected' : ''}`}
      data-row={index}
      style={{ height: ROW_HEIGHT_PX }}
    >
      <div className="tl-label tl-node-label" style={{ width: LABEL_WIDTH_PX }}>
        <button
          type="button"
          className="tl-twisty"
          aria-expanded={!collapsed}
          aria-label={`${collapsed ? 'Expand' : 'Collapse'} ${label}`}
          onClick={onToggle}
        >
          {collapsed ? '▸' : '▾'}
        </button>
        <button
          type="button"
          className="tl-node-name"
          title={missing ? 'This node no longer exists' : 'Select this node'}
          onClick={onSelectNode}
        >
          {label}
        </button>
        {missing && (
          <span className="tl-missing" title="This node no longer exists">
            !
          </span>
        )}
      </div>
      <div className="tl-lane tl-summary" aria-hidden="true" style={{ width: laneW }}>
        {points.map((p, i) => {
          const sel = p.ref.filter((r) => selIds.has(keyId(r))).length;
          return (
            <span
              key={p.ref[0]!.t}
              data-key={i}
              className={`tl-key tl-summary-key${sel === p.ref.length ? ' selected' : sel > 0 ? ' partial' : ''}`}
              style={{ left: laneX(p.ref) }}
            />
          );
        })}
      </div>
    </div>
  );
}

function TrackRow({
  index,
  track,
  nodeLabel,
  type,
  laneW,
  z,
  readOnly,
  selIds,
  dispT,
  onAddKey,
  onRemove,
  onKeyActivate,
  onJump,
}: {
  index: number;
  track: TrackData;
  nodeLabel: string;
  type: string;
  laneW: number;
  z: number;
  readOnly: boolean;
  selIds: ReadonlySet<string>;
  dispT(ref: KeyRef): number;
  onAddKey(): void;
  onRemove(): void;
  onKeyActivate(e: ReactKeyboardEvent<HTMLElement>, refs: KeyRef[]): void;
  onJump(t: number): void;
}) {
  const keys = track.keys.map((k, i) => {
    const ref: KeyRef = { target: track.target, prop: track.prop, t: k.t };
    return { k, i, ref, t: dispT(ref), selected: selIds.has(keyId(ref)) };
  });
  const ordered = [...keys].sort((a, b) => a.t - b.t);
  const first = ordered[0];
  return (
    <div className="tl-row tl-track-row" data-row={index} style={{ height: ROW_HEIGHT_PX }}>
      <div
        className="tl-label tl-track-label"
        style={{ width: LABEL_WIDTH_PX }}
        title={`${nodeLabel}.${track.prop} (${type})`}
      >
        <span className="tl-prop">{track.prop}</span>
        <button
          type="button"
          className="icon-btn"
          aria-label={`Add ${track.prop} key at playhead`}
          title="Add a key at the playhead with the current value"
          disabled={readOnly}
          onClick={onAddKey}
        >
          ◇
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-label={`Remove ${track.prop} track`}
          title="Remove this track"
          disabled={readOnly}
          onClick={onRemove}
        >
          ✕
        </button>
      </div>
      <div
        className="tl-lane"
        role="listbox"
        aria-multiselectable="true"
        aria-label={`${nodeLabel} ${track.prop} keys`}
        style={{ width: laneW }}
      >
        {first && first.t > 0 && (
          <span
            className="tl-lead"
            aria-hidden="true"
            title={`Lead-in from the current value (${easingLabel(track.leadEasing ?? null, 'linear')})`}
            style={{ left: timeToX(0, z), width: timeToX(first.t, z) - timeToX(0, z) }}
          />
        )}
        {ordered.slice(1).map((b, j) => {
          const a = ordered[j]!;
          return (
            <span
              key={`s${a.i}`}
              className={`tl-seg${a.k.easing !== undefined ? ' eased' : ''}`}
              aria-hidden="true"
              title={easingLabel(a.k.easing ?? null, 'linear')}
              style={{ left: timeToX(a.t, z), width: timeToX(b.t, z) - timeToX(a.t, z) }}
            />
          );
        })}
        {keys.map(({ k, i, ref, t, selected }) => (
          <span
            key={k.t}
            role="option"
            aria-selected={selected}
            aria-label={`${track.prop} key at ${formatMs(k.t)}`}
            title={`${formatMs(k.t)}: ${JSON.stringify(k.v)}${k.easing !== undefined ? `, ${easingLabel(k.easing)}` : ''}`}
            tabIndex={0}
            data-key={i}
            className={`tl-key${selected ? ' selected' : ''}`}
            style={{ left: timeToX(t, z) }}
            onKeyDown={(e) => onKeyActivate(e, [ref])}
            onDoubleClick={() => onJump(k.t)}
          />
        ))}
      </div>
    </div>
  );
}

// ---- side panel -------------------------------------------------------------------------------

/** The layer picker's entry for "no layer". */
const NO_LAYER = '(below all layers)';

function AnimationSettings({
  anim,
  layers,
  readOnly,
  onChange,
}: {
  anim: AnimationData;
  /** Names of the document's animation layers, bottom to top. */
  layers: readonly string[];
  readOnly: boolean;
  onChange(patch: AnimationSettingsPatch, field: string, final: boolean): void;
}) {
  return (
    <section className="tl-section" aria-label="Animation settings">
      <h3 className="tl-heading">Animation</h3>
      <NumberField
        label="Duration"
        value={anim.durationMs}
        min={0}
        step={10}
        digits={0}
        suffix="ms"
        disabled={readOnly}
        onChange={(n, final) => onChange({ durationMs: Math.round(n) }, 'durationMs', final)}
      />
      <SelectField
        label="Loop"
        value={anim.loop}
        options={['none', 'loop', 'pingpong'] as const}
        disabled={readOnly}
        onChange={(v) => onChange({ loop: v }, 'loop', true)}
      />
      <NumberField
        label="Repeat"
        title="Cycles when looping; 0 = forever"
        value={anim.repeat}
        min={0}
        digits={0}
        disabled={readOnly || anim.loop === 'none'}
        onChange={(n, final) => onChange({ repeat: Math.round(n) }, 'repeat', final)}
      />
      <CheckboxField
        label="Autoplay"
        title="Start when the document's instance is created"
        value={anim.autoplay}
        disabled={readOnly}
        onChange={(b) => onChange({ autoplay: b }, 'autoplay', true)}
      />
      <SelectField
        label="Fill"
        title="commit: keep the final values; release: return to the underlying values"
        value={anim.fill}
        options={['commit', 'release'] as const}
        disabled={readOnly}
        onChange={(v) => onChange({ fill: v }, 'fill', true)}
      />
      {/* P1 (03 § 3.5): animation layers and fades. */}
      <NumberField
        label="Fade in"
        title="Blends in over this time when it starts, also over another animation"
        value={anim.fadeInMs}
        min={0}
        step={10}
        digits={0}
        suffix="ms"
        disabled={readOnly}
        onChange={(n, final) => onChange({ fadeInMs: Math.round(n) }, 'fadeInMs', final)}
      />
      <NumberField
        label="Fade out"
        title="Blends out over this time when it ends or is stopped"
        value={anim.fadeOutMs}
        min={0}
        step={10}
        digits={0}
        suffix="ms"
        disabled={readOnly}
        onChange={(n, final) => onChange({ fadeOutMs: Math.round(n) }, 'fadeOutMs', final)}
      />
      {(layers.length > 0 || anim.layer !== null) && (
        <SelectField
          label="Layer"
          title="Animations of a higher layer show over those of a lower one"
          value={anim.layer ?? NO_LAYER}
          options={[
            NO_LAYER,
            ...layers,
            ...(anim.layer !== null && !layers.includes(anim.layer) ? [anim.layer] : []),
          ]}
          disabled={readOnly}
          onChange={(v) => onChange({ layer: v === NO_LAYER ? undefined : v }, 'layer', true)}
        />
      )}
    </section>
  );
}

const COMPONENT_LABELS: Readonly<Record<string, readonly string[]>> = {
  vec2: ['x', 'y'],
  vec3: ['x', 'y', 'z'],
  corners: ['top-left', 'top-right', 'bottom-right', 'bottom-left'],
  insets: ['top', 'right', 'bottom', 'left'],
};

const sameJson = (values: readonly unknown[]) =>
  values.every((v) => JSON.stringify(v) === JSON.stringify(values[0]));

function KeyEditor({
  selKeys,
  readOnly,
  info,
  labelOf,
  singleTrack,
  easingText,
  onTime,
  onValue,
  onOpenEasing,
  onDelete,
}: {
  selKeys: readonly SelKey[];
  readOnly: boolean;
  info(target: string, prop: string): PropInfo;
  labelOf(target: string): string;
  singleTrack: TrackData | null;
  easingText: string;
  onTime(start: number, final: boolean): void;
  onValue(map: (old: unknown) => unknown, final: boolean, field: string): void;
  onOpenEasing(mode: 'keys' | 'lead', el: HTMLElement): void;
  onDelete(): void;
}) {
  const [scalePct, setScalePct] = useState(100);
  const [pivot, setPivot] = useState<'zero' | 'mean'>('zero');
  const start = Math.min(...selKeys.map((k) => k.ref.t));
  const infos = selKeys.map((k) => info(k.ref.target, k.ref.prop));
  const sameType = infos.every((i) => i.type === infos[0]!.type);
  const values = selKeys.map((k) => k.key.v);
  const integer = infos.every((i) => i.type === 'integer');
  const scalable = values.every(isScalable);
  const title =
    singleTrack !== null
      ? `${labelOf(singleTrack.target)}.${singleTrack.prop}`
      : `${new Set(selKeys.map((k) => `${k.ref.target}.${k.ref.prop}`)).size} tracks`;

  const scale = () => {
    const factor = scalePct / 100;
    const mean = pivot === 'mean' ? meanValue(values) : null;
    onValue((v) => scaleValue(v, factor, mean ?? 0, integer) ?? v, true, 'scale');
  };

  return (
    <section className="tl-section" aria-label="Selected keys">
      <h3 className="tl-heading">
        {plural(selKeys.length, 'key')} <span className="muted">{title}</span>
      </h3>
      <NumberField
        label={selKeys.length === 1 ? 'Time' : 'Start'}
        title={selKeys.length === 1 ? 'Time of the key' : 'Time of the earliest selected key'}
        value={start}
        min={0}
        step={GRID_MS}
        digits={0}
        suffix="ms"
        disabled={readOnly}
        onChange={onTime}
      />
      {sameType ? (
        <KeyValueField info={infos[0]!} values={values} disabled={readOnly} onChange={onValue} />
      ) : (
        <FieldRow label="Value">
          <span className="muted">Different props</span>
        </FieldRow>
      )}
      <FieldRow label="Easing" title="Easing of the segment from each key to the next">
        <button
          type="button"
          className="secondary tl-easing-btn"
          aria-label="Edit easing"
          aria-haspopup="dialog"
          onClick={(e) => onOpenEasing('keys', e.currentTarget)}
        >
          {easingText}
        </button>
      </FieldRow>
      {scalable && (
        <div className="tl-scale">
          <NumberField
            label="Scale"
            title="Multiply the selected values"
            value={scalePct}
            digits={1}
            suffix="%"
            disabled={readOnly}
            onChange={(n) => setScalePct(n)}
          />
          <div className="tl-scale-row">
            <select
              aria-label="Scale around"
              value={pivot}
              disabled={readOnly}
              onChange={(e) => setPivot(e.target.value === 'mean' ? 'mean' : 'zero')}
            >
              <option value="zero">around 0</option>
              <option value="mean">around the average</option>
            </select>
            <button
              type="button"
              className="secondary"
              disabled={readOnly || scalePct === 100}
              onClick={scale}
            >
              Scale values
            </button>
          </div>
        </div>
      )}
      {singleTrack && (
        <FieldRow
          label="Lead-in"
          title="Easing from the displayed value to a first key after 0 ms (leadEasing)"
        >
          <button
            type="button"
            className="secondary tl-easing-btn"
            aria-label="Edit lead-in easing"
            aria-haspopup="dialog"
            disabled={(singleTrack.keys[0]?.t ?? 0) <= 0 && singleTrack.leadEasing === undefined}
            onClick={(e) => onOpenEasing('lead', e.currentTarget)}
          >
            {easingLabel(singleTrack.leadEasing ?? null, 'Default (linear)')}
          </button>
        </FieldRow>
      )}
      <div className="tl-key-actions">
        <button type="button" className="secondary" disabled={readOnly} onClick={onDelete}>
          Delete {selKeys.length === 1 ? 'key' : 'keys'}
        </button>
      </div>
    </section>
  );
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** The value editor for the selected keys, by the prop's type (02 § 2.2). */
function KeyValueField({
  info,
  values,
  disabled,
  onChange,
}: {
  info: PropInfo;
  values: readonly unknown[];
  disabled: boolean;
  onChange(map: (old: unknown) => unknown, final: boolean, field: string): void;
}) {
  const same = sameJson(values);
  const common = values[0];
  const t = info.type;
  const literal = values.every((v) => kindOf(v) === 'literal');
  const set = (next: unknown, final: boolean, field = 'v') => onChange(() => next, final, field);

  if (literal && values.every(isNum)) {
    const integer = t === 'integer';
    return (
      <NumberField
        label="Value"
        value={same && isNum(common) ? common : MIXED}
        min={info.min}
        max={info.max}
        step={(info.max ?? 10) <= 1 ? 0.01 : 1}
        digits={integer ? 0 : 3}
        disabled={disabled}
        onChange={(n, final) => set(integer ? Math.round(n) : n, final)}
      />
    );
  }
  if (
    literal &&
    values.every((v) => Array.isArray(v) && v.length > 0 && v.every(isNum)) &&
    values.every((v) => (v as number[]).length === (common as number[]).length)
  ) {
    const n = (common as number[]).length;
    const labels = COMPONENT_LABELS[t] ?? [];
    return (
      <>
        {Array.from({ length: n }, (_, i) => {
          const comp = values.map((v) => (v as number[])[i]);
          const value: number | Mixed = sameJson(comp) && isNum(comp[0]) ? comp[0] : MIXED;
          const label = `Value ${labels[i] ?? String(i)}`;
          return (
            <NumberField
              key={i}
              label={label}
              value={value}
              digits={3}
              disabled={disabled}
              onChange={(x, final) =>
                onChange(
                  (old) => {
                    const arr = Array.isArray(old) ? [...(old as unknown[])] : [];
                    arr[i] = x;
                    return arr;
                  },
                  final,
                  `c${i}`,
                )
              }
            />
          );
        })}
      </>
    );
  }
  if (literal && (t === 'color' || t === 'paint') && values.every((v) => typeof v === 'string')) {
    return (
      <ColorField
        label="Value"
        value={same ? String(common) : MIXED}
        disabled={disabled}
        onChange={(c, final) => set(c, final)}
      />
    );
  }
  if (literal && values.every((v) => typeof v === 'boolean')) {
    return (
      <CheckboxField
        label="Value"
        value={same ? common === true : MIXED}
        disabled={disabled}
        onChange={(b) => set(b, true)}
      />
    );
  }
  if (literal && t === 'enum' && info.values && values.every((v) => typeof v === 'string')) {
    return (
      <SelectField
        label="Value"
        value={same ? String(common) : MIXED}
        options={info.values}
        disabled={disabled}
        onChange={(v) => set(v, true)}
      />
    );
  }
  if (literal && values.every((v) => typeof v === 'string')) {
    return (
      <TextField
        label="Value"
        value={same ? String(common) : MIXED}
        disabled={disabled}
        onChange={(s) => set(s, true)}
      />
    );
  }
  return (
    <JsonField
      value={same ? common : undefined}
      mixed={!same}
      disabled={disabled}
      onCommit={(v) => set(v, true)}
    />
  );
}

/** Any value as JSON (tokens, lists, gradients…): parsed on blur. */
function JsonField({
  value,
  mixed,
  disabled,
  onCommit,
}: {
  value: unknown;
  mixed: boolean;
  disabled: boolean;
  onCommit(v: unknown): void;
}) {
  const shown = mixed || value === undefined ? '' : JSON.stringify(value);
  const [error, setError] = useState<string | null>(null);
  const typed = useTyped<HTMLTextAreaElement>(shown, (text) => {
    if (text === shown) return;
    try {
      onCommit(JSON.parse(text) as unknown);
      setError(null);
    } catch {
      setError('Not valid JSON');
    }
  });
  return (
    <FieldRow label="Value" title="Value as JSON">
      <span className="tl-json">
        <textarea
          aria-label="Value (JSON)"
          rows={2}
          disabled={disabled}
          placeholder={mixed ? '—' : undefined}
          {...typed}
        />
        {error && <span className="error small">{error}</span>}
      </span>
    </FieldRow>
  );
}
