/**
 * Animation commands for the Timeline panel (07 § 7.8, 03 § 3.5) and *auto-key*: while it is on,
 * prop edits made on the canvas or in the Inspector become keys at the playhead
 * (`recordAnimationKeys`), the way edits become overrides while a state is pinned (07 § 7.5).
 *
 * **Addressing.** An animation is addressed by its name in its host document (names are unique,
 * 03 § 3.5), a track by its `(target, prop)` pair and a key by its time `t` in the track.
 *
 * **Keys stay canonical.** Every command keeps a track's keys sorted by `t`, with `t` a finite
 * number ≥ 0 rounded like the saved file (4 decimals, 04 § 4.4), and at most one key per time; a
 * track keeps at least one key (removing its last key removes the track). A track that a file had
 * out of order is sorted when a command touches it. Times given to commands are rounded the same
 * way before they are compared.
 *
 * **Renames rewrite references.** `renameAnimation` updates `playAnimation`, `stopAnimation`,
 * `pauseAnimation` and `resumeAnimation` actions anywhere in the project that act on the
 * document (no `target` in the document itself, or a `target` reaching a placement of it), the
 * `animation` filter of the document's `animationEnd` triggers, and custom page transitions that
 * resolve to the document (`transitionAnimationDoc`): `inAnimation` of `navigate` actions whose
 * literal `to` is the screen, `outAnimation` of the screen's own `navigate`/`back` actions on its
 * current navigator. References that cannot be resolved statically (a bound `to`, an explicit
 * navigator `host`, navigation from a component, string comparisons with `event.animation`) are
 * left alone; validation reports them when they no longer match.
 *
 * **Removals.** `removeAnimation` leaves references for validation to report (`anim.*` codes).
 * Removing nodes (`removeNodes`, `ungroupNodes`) removes the tracks that target them.
 *
 * Commands throw (changing nothing) for a missing document, animation, node, track or key, and
 * for invalid arguments. Prop names and key values are not checked against the node type here:
 * validation reports them (`anim.unknownProp`, `anim.valueType`).
 */
import type { AnimationBlend, AnimationFill, Easing, LoopMode } from '@hmicraft/schema';
import { baseData, draftData, locate, nodeLabel, type PropChange } from './commands';
import { applyLeafEdits } from './draft-utils';
import type { LeafEdit } from './expr-rewrite';
import { cloneJson, deepEqual, isJsonObject, toPointer, type JsonPath } from './json';
import { targetDocOf, transitionAnimationDoc, walkActions, walkTriggers } from './logic-walk';
import { propDef } from './props-info';
import { roundNumber } from './serialize';
import type { Command, DocId, DraftProject, JsonObject, JsonValue, ProjectSnapshot } from './types';

/**
 * Animation settings (03 § 3.5) for `addAnimation` and `setAnimationSettings`. In a patch,
 * `undefined` removes an optional setting (back to its default: `loop: none`, `repeat: 0`,
 * `autoplay: false`, `fill: commit`, no `layer`, no fades); `durationMs` is required and cannot
 * be removed. A `layer` is not checked here: validation reports an unknown one.
 */
export interface AnimationSettings {
  durationMs?: number;
  loop?: LoopMode | undefined;
  repeat?: number | undefined;
  autoplay?: boolean | undefined;
  fill?: AnimationFill | undefined;
  /** P1: name of an animation layer of the document. */
  layer?: string | undefined;
  fadeInMs?: number | undefined;
  fadeOutMs?: number | undefined;
}

/** Fields of an animation layer (03 § 3.5, P1); `undefined` in a patch removes one. */
export interface AnimationLayerInit {
  blend?: AnimationBlend | undefined;
  /** 0…1, or a `$bind`. */
  weight?: JsonValue | undefined;
}

/** A key: its track (`target` node id and `prop`) and its time in ms. */
export interface KeyRef {
  target: string;
  prop: string;
  t: number;
}

/** A key to set: value (any value kind) and the easing of the segment to the next key. */
export interface KeyEdit extends KeyRef {
  v: JsonValue;
  easing?: Easing;
}

/** A change to an existing key: a new value, and/or a new easing (`null` removes it). */
export interface KeyUpdate extends KeyRef {
  v?: JsonValue;
  easing?: Easing | null;
}

/** Moves the key at `fromT` of a track to `toT`. */
export interface KeyMove {
  target: string;
  prop: string;
  fromT: number;
  toT: number;
}

/** A key of a new track. */
export interface TrackKey {
  t: number;
  v: JsonValue;
  easing?: Easing;
}

/** A new track: at least one key; `leadEasing` eases from the displayed value to a first key at `t > 0`. */
export interface TrackInit {
  target: string;
  prop: string;
  keys: readonly TrackKey[];
  leadEasing?: Easing;
}

/**
 * An auto-key change: the shape `setProps` takes. `value: undefined` (a reset) removes the key
 * at the playhead, if there is one.
 */
export type AnimationKeyChange = PropChange;

/** Options of the editing commands: `coalesceKey` for continuous gestures, a custom label. */
export interface AnimationEditOptions {
  coalesceKey?: string;
  label?: string;
}

const HOST_KINDS = new Set(['screen', 'component', 'scene3d']);
const PLAY_ACTIONS = new Set([
  'playAnimation',
  'stopAnimation',
  'pauseAnimation',
  'resumeAnimation',
]);
const LOOP_MODES: ReadonlySet<string> = new Set(['none', 'loop', 'pingpong']);
const FILLS: ReadonlySet<string> = new Set(['commit', 'release']);
const SETTING_LABEL: Readonly<Record<string, string>> = {
  durationMs: 'duration',
  loop: 'loop',
  repeat: 'repeat',
  autoplay: 'autoplay',
  fill: 'fill',
  layer: 'layer',
  fadeInMs: 'fade-in',
  fadeOutMs: 'fade-out',
};
const TRANSITION_FIELDS = ['inAnimation', 'outAnimation'] as const;

/** Default duration of a new animation, in ms. */
const DEFAULT_DURATION_MS = 1000;

// ---- helpers -----------------------------------------------------------------------------------

function str(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

function withOptions(cmd: Command, opts: AnimationEditOptions): Command {
  if (opts.label !== undefined) cmd.label = opts.label;
  if (opts.coalesceKey !== undefined) cmd.coalesceKey = opts.coalesceKey;
  return cmd;
}

function checkHost(draft: DraftProject, docId: DocId): void {
  const doc = draft.base.getDoc(docId);
  if (doc === undefined) throw new Error(`No document "${docId}"`);
  if (!HOST_KINDS.has(doc.kind)) throw new Error(`A ${doc.kind} document has no animations`);
}

function checkName(name: string): void {
  if (typeof name !== 'string' || name === '')
    throw new Error('An animation needs a non-empty name');
}

function animationsOf(data: JsonObject): unknown[] {
  const list = data['animations'];
  return Array.isArray(list) ? list : [];
}

function animationNames(data: JsonObject): string[] {
  const out: string[] = [];
  for (const a of animationsOf(data)) {
    const name = isJsonObject(a) ? str(a['name']) : undefined;
    if (name !== undefined && !out.includes(name)) out.push(name);
  }
  return out;
}

function indexOfAnimation(data: JsonObject, name: string): number {
  return animationsOf(data).findIndex((a) => isJsonObject(a) && a['name'] === name);
}

/** Base data, draft data and the animation in both (same index); throws if missing. */
function animationViews(
  draft: DraftProject,
  docId: DocId,
  name: string,
): { base: JsonObject; doc: JsonObject; baseAnim: JsonObject; anim: JsonObject; index: number } {
  checkHost(draft, docId);
  const base = baseData(draft, docId);
  const index = indexOfAnimation(base, name);
  const baseAnim = animationsOf(base)[index];
  if (index < 0 || !isJsonObject(baseAnim)) throw new Error(`No animation "${name}"`);
  const doc = draftData(draft, docId);
  return { base, doc, baseAnim, anim: animationsOf(doc)[index] as JsonObject, index };
}

/** A key time: a finite number ≥ 0, rounded to 4 decimals like the saved file (04 § 4.4). */
function keyTime(t: number): number {
  if (typeof t !== 'number' || !Number.isFinite(t) || t < 0)
    throw new Error(`A key time must be a number ≥ 0, not ${String(t)}`);
  return roundNumber(t, 4);
}

/** The (rounded) time of a stored key, or undefined for a malformed one. */
function timeOf(key: unknown): number | undefined {
  const t = isJsonObject(key) ? key['t'] : undefined;
  return typeof t === 'number' && Number.isFinite(t) ? roundNumber(t, 4) : undefined;
}

function easingJson(easing: Easing): JsonValue {
  return cloneJson(easing as unknown as JsonValue);
}

function newKey(t: number, v: JsonValue, easing: Easing | undefined): JsonObject {
  const key: JsonObject = { t, v: cloneJson(v) };
  if (easing !== undefined) key['easing'] = easingJson(easing);
  return key;
}

/** A copy of keys sorted by time (stable; malformed keys first). */
function sortedKeys(keys: readonly JsonValue[]): JsonValue[] {
  const time = (k: JsonValue): number => timeOf(k) ?? -1;
  for (let i = 1; i < keys.length; i++) {
    if (time(keys[i] as JsonValue) < time(keys[i - 1] as JsonValue))
      return [...keys].sort((a, b) => time(a) - time(b));
  }
  return [...keys];
}

function trackLabel(base: JsonObject, target: string, prop: string): string {
  const node = locate(base, target).node;
  return `${nodeLabel(node)}.${prop}`;
}

/**
 * Checks a track's target (a node of the document) and prop name. A param of the document an
 * `instance`/`viewport3d` node places is not a prop: tracks animate props only (03 § 3.5).
 */
function checkTrack(draft: DraftProject, base: JsonObject, target: string, prop: string): void {
  const node = locate(base, target).node;
  if (typeof prop !== 'string' || prop === '') throw new Error('A track needs a prop name');
  const type = String(node['type']);
  if ((type !== 'instance' && type !== 'viewport3d') || propDef(type, prop) !== undefined) return;
  const ref = str(node['component']) ?? str(node['scene']);
  const params = ref === undefined ? undefined : draft.base.getDoc(ref)?.data['params'];
  if (isJsonObject(params) && Object.hasOwn(params, prop))
    throw new Error(`"${prop}" is a param of ${nodeLabel(node)}: params cannot be animated`);
}

/**
 * A working copy of one animation's tracks. Unchanged tracks and keys keep their (base) objects,
 * so the store's diff stays minimal; `commit` writes the list into the draft when it changed.
 */
class TrackList {
  private readonly baseItems: readonly JsonValue[];
  private readonly items: JsonValue[];

  constructor(baseAnim: JsonObject) {
    const tracks = baseAnim['tracks'];
    this.baseItems = Array.isArray(tracks) ? tracks : [];
    this.items = [...this.baseItems];
  }

  index(target: string, prop: string): number {
    return this.items.findIndex(
      (x) => isJsonObject(x) && x['target'] === target && x['prop'] === prop,
    );
  }

  /** Index of an existing track; throws if there is none. */
  require(target: string, prop: string): number {
    const i = this.index(target, prop);
    if (i < 0) throw new Error(`No ${prop} track for "${target}"`);
    return i;
  }

  track(i: number): JsonObject {
    return this.items[i] as JsonObject;
  }

  keys(i: number): JsonValue[] {
    const keys = this.track(i)['keys'];
    return Array.isArray(keys) ? [...keys] : [];
  }

  /** Replaces a track's keys (sorted); no keys removes the track. */
  setKeys(i: number, keys: readonly JsonValue[]): void {
    if (keys.length === 0) this.items.splice(i, 1);
    else this.items[i] = { ...this.track(i), keys: sortedKeys(keys) };
  }

  set(i: number, track: JsonObject): void {
    this.items[i] = track;
  }

  add(track: JsonObject): void {
    this.items.push(track);
  }

  remove(i: number): void {
    this.items.splice(i, 1);
  }

  /** Inserts a key in time order, replacing the key at the same time; creates the track. */
  upsert(target: string, prop: string, key: JsonObject, keepEasing: boolean): void {
    const i = this.index(target, prop);
    if (i < 0) {
      this.add({ target, prop, keys: [key] });
      return;
    }
    const keys = this.keys(i);
    const j = keys.findIndex((k) => timeOf(k) === key['t']);
    if (j < 0) keys.push(key);
    else {
      const old = keys[j] as JsonObject;
      const next =
        keepEasing &&
        !Object.hasOwn(key, 'easing') &&
        isJsonObject(old) &&
        old['easing'] !== undefined
          ? { ...key, easing: old['easing'] }
          : key;
      keys[j] = deepEqual(old, next) ? old : next;
    }
    this.setKeys(i, keys);
  }

  commit(anim: JsonObject): void {
    if (
      this.items.length === this.baseItems.length &&
      this.items.every((x, i) => x === this.baseItems[i])
    )
      return;
    anim['tracks'] = this.items;
  }
}

/** Index of the key at time `t` (rounded) in a list; throws if there is none. */
function requireKey(keys: readonly JsonValue[], t: number, target: string, prop: string): number {
  const j = keys.findIndex((k) => timeOf(k) === t);
  if (j < 0) throw new Error(`The ${prop} track of "${target}" has no key at ${t} ms`);
  return j;
}

function countLabel(verb: string, n: number, one: string, many: string): string {
  return n === 1 ? `${verb} ${one}` : `${verb} ${n} ${many}`;
}

/** Groups items by track, in first-seen order. */
function byTrack<T extends { target: string; prop: string }>(items: readonly T[]): T[][] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const k = `${item.target}\u0000${item.prop}`;
    const g = groups.get(k);
    if (g === undefined) groups.set(k, [item]);
    else g.push(item);
  }
  return [...groups.values()];
}

/** Validates settings; with `patch`, `durationMs` may not be removed. Returns them as JSON. */
function checkSettings(s: AnimationSettings, patch: boolean): Map<string, JsonValue | undefined> {
  const out = new Map<string, JsonValue | undefined>();
  for (const [k, v] of Object.entries(s) as [string, unknown][]) {
    if (!Object.hasOwn(SETTING_LABEL, k)) throw new Error(`Unknown animation setting "${k}"`);
    if (v === undefined) {
      if (k === 'durationMs' && patch) throw new Error('durationMs cannot be removed');
      out.set(k, undefined);
      continue;
    }
    switch (k) {
      case 'durationMs':
        if (typeof v !== 'number' || !Number.isFinite(v) || v < 0)
          throw new Error('durationMs must be a number ≥ 0');
        out.set(k, roundNumber(v, 4));
        break;
      case 'loop':
        if (typeof v !== 'string' || !LOOP_MODES.has(v))
          throw new Error(`Unknown loop "${String(v)}"`);
        out.set(k, v);
        break;
      case 'repeat':
        if (typeof v !== 'number' || !Number.isInteger(v) || v < 0)
          throw new Error('repeat must be an integer ≥ 0');
        out.set(k, v);
        break;
      case 'autoplay':
        if (typeof v !== 'boolean') throw new Error('autoplay must be a boolean');
        out.set(k, v);
        break;
      case 'fill':
        if (typeof v !== 'string' || !FILLS.has(v)) throw new Error(`Unknown fill "${String(v)}"`);
        out.set(k, v);
        break;
      case 'layer':
        if (typeof v !== 'string' || v === '') throw new Error('layer must be a name');
        out.set(k, v);
        break;
      case 'fadeInMs':
      case 'fadeOutMs':
        if (typeof v !== 'number' || !Number.isFinite(v) || v < 0)
          throw new Error(`${k} must be a number ≥ 0`);
        out.set(k, v === 0 ? undefined : roundNumber(v, 4));
        break;
    }
  }
  return out;
}

// ---- queries -----------------------------------------------------------------------------------

/**
 * A free animation name for `docId`: `<base>1`, `<base>2`… (default base `animation`), for
 * *New animation* (07 § 7.8).
 */
export function freeAnimationName(
  snapshot: ProjectSnapshot,
  docId: DocId,
  base = 'animation',
): string {
  const data = snapshot.getDoc(docId)?.data;
  const taken = new Set(data === undefined ? [] : animationNames(data));
  let n = 1;
  while (taken.has(`${base}${n}`)) n++;
  return `${base}${n}`;
}

/**
 * Animation names for pickers (07 § 7.7–7.8), in declaration order: of `docId`, or with a
 * `target` node path (03 § 3.3), of the document it places. Empty when nothing resolves.
 */
export function animationNamesOf(
  snapshot: ProjectSnapshot,
  docId: DocId,
  target?: string,
): string[] {
  const id = target === undefined ? docId : targetDocOf(snapshot, docId, target);
  const data = id === undefined ? undefined : snapshot.getDoc(id)?.data;
  return data === undefined ? [] : animationNames(data);
}

// ---- animations --------------------------------------------------------------------------------

/**
 * Adds an animation to a host document (03 § 3.5) with no tracks. `durationMs` defaults to 1000;
 * other settings are only written when given. Throws if the document has an animation of that
 * name (use `freeAnimationName` for a default name).
 */
export function addAnimation(docId: DocId, name: string, init: AnimationSettings = {}): Command {
  checkName(name);
  const settings = checkSettings(init, false);
  return {
    label: `Add animation ${name}`,
    run(draft) {
      checkHost(draft, docId);
      if (indexOfAnimation(baseData(draft, docId), name) >= 0)
        throw new Error(`Animation "${name}" already exists`);
      const anim: JsonObject = {
        name,
        durationMs: settings.get('durationMs') ?? DEFAULT_DURATION_MS,
      };
      for (const k of ['loop', 'repeat', 'autoplay', 'fill', 'layer', 'fadeInMs', 'fadeOutMs']) {
        const v = settings.get(k);
        if (v !== undefined) anim[k] = v;
      }
      anim['tracks'] = [];
      const doc = draftData(draft, docId);
      if (!Array.isArray(doc['animations'])) doc['animations'] = [];
      (doc['animations'] as JsonValue[]).push(anim);
    },
  };
}

/**
 * Renames an animation and rewrites its references (see the module comment). Throws if another
 * animation of the document has the name.
 */
export function renameAnimation(docId: DocId, from: string, to: string): Command {
  checkName(to);
  return {
    label: `Rename animation ${from} to ${to}`,
    run(draft) {
      checkHost(draft, docId);
      const base = baseData(draft, docId);
      const index = indexOfAnimation(base, from);
      if (index < 0) throw new Error(`No animation "${from}"`);
      if (from === to) return;
      if (indexOfAnimation(base, to) >= 0) throw new Error(`Animation "${to}" already exists`);
      const edits = new Map<DocId, Map<string, LeafEdit>>();
      const edit = (id: DocId, path: JsonPath, value: string): void => {
        let m = edits.get(id);
        if (m === undefined) edits.set(id, (m = new Map()));
        m.set(toPointer(path), { path, value });
      };
      edit(docId, ['animations', index, 'name'], to);
      walkTriggers(base, ({ trigger, path }) => {
        if (trigger['on'] === 'animationEnd' && trigger['animation'] === from)
          edit(docId, [...path, 'animation'], to);
      });
      for (const doc of draft.base.listDocs()) {
        if (!HOST_KINDS.has(doc.kind)) continue;
        walkActions(doc.data, (a, path) => {
          if (PLAY_ACTIONS.has(String(a['action'])) && a['animation'] === from) {
            const target = str(a['target']);
            const reached = target === undefined ? doc.id : targetDocOf(draft.base, doc.id, target);
            if (reached === docId) edit(doc.id, [...path, 'animation'], to);
          }
          const tr = a['transition'];
          if (!isJsonObject(tr)) return;
          for (const field of TRANSITION_FIELDS) {
            if (tr[field] === from && transitionAnimationDoc(doc, a, field) === docId)
              edit(doc.id, [...path, 'transition', field], to);
          }
        });
      }
      for (const [id, m] of edits) applyLeafEdits(draftData(draft, id), [...m.values()]);
    },
  };
}

/** Removes an animation. References to it are left for validation to report. */
export function removeAnimation(docId: DocId, name: string): Command {
  return {
    label: `Delete animation ${name}`,
    run(draft) {
      const { doc, index } = animationViews(draft, docId, name);
      const list = doc['animations'] as JsonValue[];
      list.splice(index, 1);
      if (list.length === 0) delete doc['animations'];
    },
  };
}

/**
 * Changes an animation's settings (03 § 3.5): `durationMs`, `loop`, `repeat`, `autoplay`, `fill`,
 * `layer`, `fadeInMs`, `fadeOutMs`.
 * `undefined` removes an optional setting. Keys after a shortened end stay (validation warns).
 */
export function setAnimationSettings(
  docId: DocId,
  name: string,
  patch: AnimationSettings,
  opts: AnimationEditOptions = {},
): Command {
  const settings = checkSettings(patch, true);
  const keys = [...settings.keys()];
  const only = keys.length === 1 ? SETTING_LABEL[keys[0] ?? ''] : undefined;
  return withOptions(
    {
      label: only === undefined ? `Change animation ${name}` : `Change ${only} of ${name}`,
      run(draft) {
        const { anim } = animationViews(draft, docId, name);
        for (const [k, v] of settings) {
          if (v === undefined) {
            if (Object.hasOwn(anim, k)) delete anim[k];
          } else if (anim[k] !== v) anim[k] = v;
        }
      },
    },
    opts,
  );
}

// ---- animation layers (P1) ---------------------------------------------------------------------

function layerNames(data: JsonObject): string[] {
  const list = data['animationLayers'];
  if (!Array.isArray(list)) return [];
  return list.flatMap((l) => {
    const name = isJsonObject(l) ? str(l['name']) : undefined;
    return name === undefined ? [] : [name];
  });
}

/** Names of a document's animation layers, bottom to top (03 § 3.5). */
export function animationLayerNames(snapshot: ProjectSnapshot, docId: DocId): string[] {
  const data = snapshot.getDoc(docId)?.data;
  return data === undefined ? [] : layerNames(data);
}

function checkLayer(init: AnimationLayerInit): void {
  if (init.blend !== undefined && init.blend !== 'override' && init.blend !== 'add')
    throw new Error(`Unknown blend "${String(init.blend)}"`);
  const w = init.weight;
  if (w === undefined || (isJsonObject(w) && typeof w['$bind'] === 'string')) return;
  if (typeof w !== 'number' || !(w >= 0 && w <= 1))
    throw new Error('weight must be 0 to 1, or a $bind');
}

/** Defaults are not stored (04 § 4.4): `override`, weight 1. */
function writeLayer(layer: JsonObject, init: AnimationLayerInit): void {
  if (Object.hasOwn(init, 'blend')) {
    if (init.blend === 'add') layer['blend'] = 'add';
    else delete layer['blend'];
  }
  if (Object.hasOwn(init, 'weight')) {
    const w = init.weight;
    if (w === undefined || w === 1) delete layer['weight'];
    else layer['weight'] = typeof w === 'number' ? roundNumber(w, 4) : cloneJson(w);
  }
}

function layerViews(
  draft: DraftProject,
  docId: DocId,
  name: string,
): { base: JsonObject; doc: JsonObject; list: JsonValue[]; index: number } {
  checkHost(draft, docId);
  const base = baseData(draft, docId);
  const index = Array.isArray(base['animationLayers'])
    ? base['animationLayers'].findIndex((l) => isJsonObject(l) && l['name'] === name)
    : -1;
  if (index < 0) throw new Error(`No animation layer "${name}"`);
  const doc = draftData(draft, docId);
  return { base, doc, list: doc['animationLayers'] as JsonValue[], index };
}

/** Adds an animation layer on top of the others. Throws if the document has one of that name. */
export function addAnimationLayer(
  docId: DocId,
  name: string,
  init: AnimationLayerInit = {},
): Command {
  if (typeof name !== 'string' || name === '') throw new Error('A layer needs a non-empty name');
  checkLayer(init);
  return {
    label: `Add animation layer ${name}`,
    run(draft) {
      checkHost(draft, docId);
      if (layerNames(baseData(draft, docId)).includes(name))
        throw new Error(`Animation layer "${name}" already exists`);
      const layer: JsonObject = { name };
      writeLayer(layer, init);
      const doc = draftData(draft, docId);
      if (!Array.isArray(doc['animationLayers'])) doc['animationLayers'] = [];
      (doc['animationLayers'] as JsonValue[]).push(layer);
    },
  };
}

/** Changes the blend mode or weight of an animation layer. */
export function setAnimationLayer(
  docId: DocId,
  name: string,
  patch: AnimationLayerInit,
  opts: AnimationEditOptions = {},
): Command {
  checkLayer(patch);
  return withOptions(
    {
      label: `Change animation layer ${name}`,
      run(draft) {
        const { list, index } = layerViews(draft, docId, name);
        writeLayer(list[index] as JsonObject, patch);
      },
    },
    opts,
  );
}

/** Renames an animation layer, also in the animations that play in it. */
export function renameAnimationLayer(docId: DocId, from: string, to: string): Command {
  if (typeof to !== 'string' || to === '') throw new Error('A layer needs a non-empty name');
  return {
    label: `Rename animation layer ${from} to ${to}`,
    run(draft) {
      const { base, doc, list, index } = layerViews(draft, docId, from);
      if (from === to) return;
      if (layerNames(base).includes(to)) throw new Error(`Animation layer "${to}" already exists`);
      (list[index] as JsonObject)['name'] = to;
      animationsOf(base).forEach((a, i) => {
        if (isJsonObject(a) && a['layer'] === from)
          (animationsOf(doc)[i] as JsonObject)['layer'] = to;
      });
    },
  };
}

/** Removes an animation layer. Its animations play below all layers from then on. */
export function removeAnimationLayer(docId: DocId, name: string): Command {
  return {
    label: `Delete animation layer ${name}`,
    run(draft) {
      const { base, doc, list, index } = layerViews(draft, docId, name);
      list.splice(index, 1);
      if (list.length === 0) delete doc['animationLayers'];
      animationsOf(base).forEach((a, i) => {
        if (isJsonObject(a) && a['layer'] === name)
          delete (animationsOf(doc)[i] as JsonObject)['layer'];
      });
    },
  };
}

/** Moves an animation layer to `index` (0 = lowest). */
export function moveAnimationLayer(docId: DocId, name: string, index: number): Command {
  return {
    label: `Move animation layer ${name}`,
    run(draft) {
      const { list, index: from } = layerViews(draft, docId, name);
      const to = Math.max(0, Math.min(list.length - 1, Math.round(index)));
      if (to === from) return;
      const [layer] = list.splice(from, 1);
      list.splice(to, 0, layer as JsonValue);
    },
  };
}

// ---- tracks ------------------------------------------------------------------------------------

/**
 * Adds a track (03 § 3.5) for a node of the document and a prop, with at least one key. Keys are
 * stored sorted by time; two keys at the same time throw, as does an existing track for the same
 * node and prop (use `setKeys` to add keys to it).
 */
export function addTrack(
  docId: DocId,
  name: string,
  init: TrackInit,
  opts: AnimationEditOptions = {},
): Command {
  if (init.keys.length === 0) throw new Error('A track needs at least one key');
  const keys = init.keys.map((k) => newKey(keyTime(k.t), k.v, k.easing));
  if (new Set(keys.map((k) => k['t'])).size !== keys.length)
    throw new Error('Two keys of a track cannot have the same time');
  return withOptions(
    {
      label: `Add ${init.prop} track`,
      run(draft) {
        const { base, anim, baseAnim } = animationViews(draft, docId, name);
        checkTrack(draft, base, init.target, init.prop);
        const tracks = new TrackList(baseAnim);
        if (tracks.index(init.target, init.prop) >= 0)
          throw new Error(
            `Animation "${name}" already has a ${init.prop} track for "${init.target}"`,
          );
        if (opts.label === undefined)
          this.label = `Add ${trackLabel(base, init.target, init.prop)} track`;
        const track: JsonObject = { target: init.target, prop: init.prop, keys: sortedKeys(keys) };
        if (init.leadEasing !== undefined) track['leadEasing'] = easingJson(init.leadEasing);
        tracks.add(track);
        tracks.commit(anim);
      },
    },
    opts,
  );
}

/** Removes the track of a node's prop with all its keys. */
export function removeTrack(
  docId: DocId,
  name: string,
  target: string,
  prop: string,
  opts: AnimationEditOptions = {},
): Command {
  return withOptions(
    {
      label: `Delete ${prop} track`,
      run(draft) {
        const { base, anim, baseAnim } = animationViews(draft, docId, name);
        const tracks = new TrackList(baseAnim);
        const i = tracks.require(target, prop);
        if (opts.label === undefined)
          this.label = `Delete ${locateLabel(base, target, prop)} track`;
        tracks.remove(i);
        tracks.commit(anim);
      },
    },
    opts,
  );
}

/** `node.prop` for labels, or `target.prop` when the node is gone. */
function locateLabel(base: JsonObject, target: string, prop: string): string {
  try {
    return trackLabel(base, target, prop);
  } catch {
    return `${target}.${prop}`;
  }
}

/**
 * Sets the easing from the displayed value to a first key at `t > 0` (03 § 3.5 `leadEasing`);
 * `null` removes it (linear).
 */
export function setTrackLeadEasing(
  docId: DocId,
  name: string,
  target: string,
  prop: string,
  easing: Easing | null,
  opts: AnimationEditOptions = {},
): Command {
  return withOptions(
    {
      label: 'Change lead easing',
      run(draft) {
        const { anim, baseAnim } = animationViews(draft, docId, name);
        const tracks = new TrackList(baseAnim);
        const i = tracks.require(target, prop);
        const track = tracks.track(i);
        if (easing === null) {
          if (!Object.hasOwn(track, 'leadEasing')) return;
          const next = { ...track };
          delete next['leadEasing'];
          tracks.set(i, next);
        } else {
          const value = easingJson(easing);
          if (deepEqual(track['leadEasing'], value)) return;
          tracks.set(i, { ...track, leadEasing: value });
        }
        tracks.commit(anim);
      },
    },
    opts,
  );
}

// ---- keys --------------------------------------------------------------------------------------

/**
 * Sets keys (upsert): a key at a time where the track already has one replaces it (value and
 * easing; an easing not given is removed); a missing track is created (its node must exist).
 * Several keys for the same track and time: the last one wins.
 */
export function setKeys(
  docId: DocId,
  name: string,
  keys: readonly KeyEdit[],
  opts: AnimationEditOptions = {},
): Command {
  const prepared = keys.map((k) => ({ ...k, key: newKey(keyTime(k.t), k.v, k.easing) }));
  return withOptions(
    {
      label: countLabel('Set', keys.length, 'key', 'keys'),
      run(draft) {
        const { base, anim, baseAnim } = animationViews(draft, docId, name);
        const tracks = new TrackList(baseAnim);
        for (const k of prepared) {
          checkTrack(draft, base, k.target, k.prop);
          tracks.upsert(k.target, k.prop, k.key, false);
        }
        tracks.commit(anim);
      },
    },
    opts,
  );
}

/**
 * Changes existing keys: `v` sets the value, `easing` the easing of the segment to the next key
 * (`null` removes it); fields left out stay. Throws for a missing track or key.
 */
export function updateKeys(
  docId: DocId,
  name: string,
  edits: readonly KeyUpdate[],
  opts: AnimationEditOptions = {},
): Command {
  const prepared = edits.map((e) => ({ ...e, time: keyTime(e.t) }));
  const easingOnly = edits.every((e) => e.v === undefined && e.easing !== undefined);
  return withOptions(
    {
      label: easingOnly
        ? edits.length === 1
          ? 'Change easing'
          : `Change easing of ${edits.length} keys`
        : countLabel('Change', edits.length, 'key', 'keys'),
      run(draft) {
        const { anim, baseAnim } = animationViews(draft, docId, name);
        const tracks = new TrackList(baseAnim);
        for (const e of prepared) {
          const i = tracks.require(e.target, e.prop);
          const keys = tracks.keys(i);
          const j = requireKey(keys, e.time, e.target, e.prop);
          const old = keys[j] as JsonObject;
          const next: JsonObject = { ...old };
          if (e.v !== undefined) next['v'] = cloneJson(e.v);
          if (e.easing === null) delete next['easing'];
          else if (e.easing !== undefined) next['easing'] = easingJson(e.easing);
          if (deepEqual(old, next)) continue;
          keys[j] = next;
          tracks.setKeys(i, keys);
        }
        tracks.commit(anim);
      },
    },
    opts,
  );
}

/**
 * Moves keys in time, all at once (so a selection can be shifted, or two keys swapped). A moved
 * key replaces a key already at its new time; when two moved keys of a track land on the same
 * time, the later move wins. Throws for a missing track or key, or a key moved twice. During a
 * drag, coalesced moves apply to the keys as the previous move left them.
 */
export function moveKeys(
  docId: DocId,
  name: string,
  moves: readonly KeyMove[],
  opts: AnimationEditOptions = {},
): Command {
  const prepared = moves.map((m) => ({ ...m, from: keyTime(m.fromT), to: keyTime(m.toT) }));
  return withOptions(
    {
      label: countLabel('Move', moves.length, 'key', 'keys'),
      run(draft) {
        const { anim, baseAnim } = animationViews(draft, docId, name);
        const tracks = new TrackList(baseAnim);
        for (const group of byTrack(prepared)) {
          const { target, prop } = group[0] as (typeof prepared)[number];
          const i = tracks.require(target, prop);
          const keys = tracks.keys(i);
          const picked = new Set<number>();
          const moved: { key: JsonObject; to: number }[] = [];
          for (const m of group) {
            const j = requireKey(keys, m.from, target, prop);
            if (picked.has(j)) throw new Error(`The key at ${m.from} ms is moved twice`);
            picked.add(j);
            moved.push({ key: keys[j] as JsonObject, to: m.to });
          }
          let next = keys.filter((_, j) => !picked.has(j));
          for (const { key, to } of moved) {
            next = next.filter((k) => timeOf(k) !== to);
            next.push(timeOf(key) === to ? key : { ...key, t: to });
          }
          tracks.setKeys(i, next);
        }
        tracks.commit(anim);
      },
    },
    opts,
  );
}

/** Removes keys; a track whose last key goes is removed. Throws for a missing track or key. */
export function removeKeys(
  docId: DocId,
  name: string,
  refs: readonly KeyRef[],
  opts: AnimationEditOptions = {},
): Command {
  const prepared = refs.map((r) => ({ ...r, time: keyTime(r.t) }));
  return withOptions(
    {
      label: countLabel('Delete', refs.length, 'key', 'keys'),
      run(draft) {
        const { anim, baseAnim } = animationViews(draft, docId, name);
        const tracks = new TrackList(baseAnim);
        for (const group of byTrack(prepared)) {
          const { target, prop } = group[0] as (typeof prepared)[number];
          const i = tracks.require(target, prop);
          const keys = tracks.keys(i);
          const drop = new Set(group.map((r) => requireKey(keys, r.time, target, prop)));
          tracks.setKeys(
            i,
            keys.filter((_, j) => !drop.has(j)),
          );
        }
        tracks.commit(anim);
      },
    },
    opts,
  );
}

/**
 * *Auto-key* (07 § 7.8): applies prop edits made while auto-key is on as keys at the playhead
 * `tMs` instead of authored values. Takes the changes `setProps` takes. Each change sets the key
 * of its node's prop at `tMs` (creating the track), keeping the easing of a key that was already
 * there; `value: undefined` removes that key. The editor routes its prop edits here while
 * auto-key is on. Pass a `coalesceKey` for continuous gestures, as with `setProps`.
 */
export function recordAnimationKeys(
  docId: DocId,
  name: string,
  tMs: number,
  changes: readonly AnimationKeyChange[],
  opts: AnimationEditOptions = {},
): Command {
  const t = keyTime(tMs);
  const props = [...new Set(changes.map((c) => c.prop))];
  return withOptions(
    {
      label:
        props.length === 1
          ? `Change ${props[0] ?? ''} in animation ${name}`
          : `Change props in animation ${name}`,
      run(draft) {
        const { base, anim, baseAnim } = animationViews(draft, docId, name);
        const tracks = new TrackList(baseAnim);
        for (const c of changes) {
          checkTrack(draft, base, c.nodeId, c.prop);
          if (c.value !== undefined) {
            tracks.upsert(c.nodeId, c.prop, { t, v: cloneJson(c.value) }, true);
            continue;
          }
          const i = tracks.index(c.nodeId, c.prop);
          if (i < 0) continue;
          const keys = tracks.keys(i);
          const j = keys.findIndex((k) => timeOf(k) === t);
          if (j < 0) continue;
          keys.splice(j, 1);
          tracks.setKeys(i, keys);
        }
        tracks.commit(anim);
      },
    },
    opts,
  );
}
