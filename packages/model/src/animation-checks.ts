/**
 * Animation checks (03 § 3.5–3.6, 07 § 7.8–7.9), run with validation layer 4 for host documents:
 *
 * - tracks whose target node is not in the document, or whose prop the node type does not have;
 * - two tracks of one animation for the same node and prop;
 * - keys out of time order, two keys at the same time, keys after the animation's end;
 * - literal key values that do not fit the prop's type (`$bind` values are checked as
 *   expressions with the prop's type, expressions.ts; `$token` names by layer 3);
 * - animations in a layer the document lacks, layers no animation plays in, and tracks an `add`
 *   layer cannot add (P1);
 * - `playAnimation`/`stopAnimation`/`pauseAnimation`/`resumeAnimation` naming an animation the
 *   document they act on lacks (the own document, or the one a `target` places);
 * - `animationEnd` triggers whose `animation` filter names no animation of the document;
 * - custom page transitions naming an animation the outgoing or incoming screen lacks, where that
 *   screen is known statically (`transitionAnimationDoc`).
 *
 * Duplicate animation names are found by the schema package's validator (layer 2) and reported
 * with the `anim.duplicateName` code (validate.ts). Track targets reaching into placed documents
 * do not exist (`target` is a node id, 03 § 3.5); material and part names of keyed props are
 * checked by layer 3 (`ref.unknownMaterial`, `ref.unknownPart`).
 */
import { props as propsFile, type ResolvedPropDef } from '@hmicraft/schema';
import type { ProjectContext } from './context';
import type { ProblemDraft } from './expressions';
import { isJsonObject, type JsonPath } from './json';
import { transitionAnimationDoc, walkActionList, walkTriggers } from './logic-walk';
import { propDef, typeInfo } from './props-info';
import type { HostSummary } from './references';
import { literalMatchesType } from './semantics';
import { roundNumber } from './serialize';
import { nodeIndex, type NodeLocation } from './tree';
import type { Doc, JsonObject } from './types';

/** Stable animation problem codes (07 § 7.8–7.9). Never rename a code. */
export const ANIMATION_CODES = {
  /** Two animations of a document share a name (error; found by the schema validator). */
  duplicateName: 'anim.duplicateName',
  /** A track's target is not a node of the document (error). */
  unknownTarget: 'anim.unknownTarget',
  /** A track's prop is not a prop of the target's node type (error). */
  unknownProp: 'anim.unknownProp',
  /** Another track of the same animation already animates this node and prop (warning). */
  duplicateTrack: 'anim.duplicateTrack',
  /** A track's keys are not sorted by time (error). */
  keysUnsorted: 'anim.keysUnsorted',
  /** Two keys of a track have the same time (error). */
  duplicateKeyTime: 'anim.duplicateKeyTime',
  /** A key lies after the animation's `durationMs`: it is never reached (warning). */
  keyAfterEnd: 'anim.keyAfterEnd',
  /** A key value that does not fit the prop's type (error). */
  valueType: 'anim.valueType',
  /** A play/stop/pause/resume action names an animation its document lacks (error). */
  unknownAnimation: 'anim.unknownAnimation',
  /** An `animationEnd` filter names no animation of the document: it never matches (warning). */
  unknownEndFilter: 'anim.unknownEndFilter',
  /** P1: an animation's `layer` names no animation layer of the document (error). */
  unknownLayer: 'anim.unknownLayer',
  /** P1: a track in an `add` layer whose prop has no numbers to add: it replaces (info). */
  addReplaces: 'anim.addReplaces',
  /** P1: no animation plays in the layer (info). */
  unusedLayer: 'anim.unusedLayer',
  /** A custom page transition names an animation the screen lacks (error). */
  unknownTransitionAnimation: 'anim.unknownTransitionAnimation',
} as const;

const C = ANIMATION_CODES;
/** Interpolations whose values an `add` layer can add (05 § 5.6). */
const ADDABLE: ReadonlySet<string> = new Set(['linear', 'linearRound', 'size', 'perComponent']);
const canAdd = (def: ResolvedPropDef): boolean =>
  ADDABLE.has(def.interpolation ?? propsFile.propertyTypes[def.type]?.interpolation ?? 'switch');
const PLAY_ACTIONS = new Set([
  'playAnimation',
  'stopAnimation',
  'pauseAnimation',
  'resumeAnimation',
]);

function str(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

function describeType(def: ResolvedPropDef): string {
  return def.type === 'enum' && def.values !== undefined
    ? `enum (${def.values.join(', ')})`
    : def.type;
}

/**
 * Why a key value does not fit a prop (02 § 2.2–2.3), or undefined when it does: literals by the
 * prop's type (`literalMatchesType`, as for param values), `$t` only for text and string props.
 * `$bind` (an expression, checked with the prop's type) and `$token` values are not judged here.
 */
export function keyValueProblem(def: ResolvedPropDef, v: unknown): string | undefined {
  if (isJsonObject(v)) {
    if (v['$bind'] !== undefined || v['$token'] !== undefined) return undefined;
    if (v['$t'] !== undefined) {
      return def.type === 'text' || def.type === 'string'
        ? undefined
        : `translated text only fits text and string props, not ${describeType(def)}`;
    }
  }
  if (v === null) {
    // null is a value only for nullable props, and for keyed props (absent: the glTF's own).
    return def.nullable === true || def.default === null
      ? undefined
      : `null does not fit ${describeType(def)}`;
  }
  return literalMatchesType(def.type, def.values, v)
    ? undefined
    : `${JSON.stringify(v)} does not fit ${describeType(def)}`;
}

/** Animation problems of a host document (layer 4). */
export function checkAnimations(doc: Doc, ctx: ProjectContext): ProblemDraft[] {
  const out: ProblemDraft[] = [];
  const data = doc.data;
  const nodes = nodeIndex(data);
  const own: HostSummary | undefined = ctx.index.hosts.get(doc.id);

  const label = (loc: NodeLocation | undefined, target: string): string =>
    str(loc?.node['name']) ?? target;

  const animations = data['animations'];
  const layers = Array.isArray(data['animationLayers']) ? data['animationLayers'] : [];
  const blends = new Map<string, unknown>();
  for (const l of layers) {
    const name = isJsonObject(l) ? str(l['name']) : undefined;
    if (name !== undefined && !blends.has(name)) blends.set(name, (l as JsonObject)['blend']);
  }
  const usedLayers = new Set<string>();
  if (Array.isArray(animations)) {
    animations.forEach((an, ai) => {
      if (!isJsonObject(an) || !Array.isArray(an['tracks'])) return;
      const name = str(an['name']) ?? '';
      const layer = str(an['layer']);
      if (layer !== undefined) {
        usedLayers.add(layer);
        if (!blends.has(layer)) {
          out.push({
            severity: 'error',
            code: C.unknownLayer,
            message: `No animation layer "${layer}" in this document: "${name}" plays below all layers`,
            at: ['animations', ai, 'layer'],
          });
        }
      }
      const adds = layer !== undefined && blends.get(layer) === 'add';
      const duration = num(an['durationMs']);
      const seenTracks = new Set<string>();
      an['tracks'].forEach((t, ti) => {
        if (!isJsonObject(t)) return;
        const at: JsonPath = ['animations', ai, 'tracks', ti];
        const target = str(t['target']);
        const prop = str(t['prop']);
        if (target === undefined || prop === undefined) return;
        const loc = nodes.get(target);
        const what = `${label(loc, target)}.${prop}`;
        const push = (p: Omit<ProblemDraft, 'nodeId'>): void => {
          out.push(loc === undefined ? p : { ...p, nodeId: target });
        };
        if (loc === undefined) {
          push({
            severity: 'error',
            code: C.unknownTarget,
            message: `No node "${target}" in this document`,
            at: [...at, 'target'],
          });
        }
        const type = str(loc?.node['type']);
        const def = type === undefined ? undefined : propDef(type, prop);
        if (type !== undefined && def === undefined && typeInfo(type).known) {
          push({
            severity: 'error',
            code: C.unknownProp,
            message: `Unknown prop "${prop}" for node type "${type}"`,
            at: [...at, 'prop'],
          });
        }
        if (adds && def !== undefined && !canAdd(def)) {
          push({
            severity: 'info',
            code: C.addReplaces,
            message: `${what} has no numbers to add: in the add layer "${layer}" it replaces what is below`,
            at,
          });
        }
        const trackKey = `${target}\u0000${prop}`;
        if (seenTracks.has(trackKey)) {
          push({
            severity: 'warning',
            code: C.duplicateTrack,
            message: `Animation "${name}" already has a track for ${what}`,
            at,
          });
        }
        seenTracks.add(trackKey);

        const keys = Array.isArray(t['keys']) ? t['keys'] : [];
        const times = new Set<number>();
        let previous: number | undefined;
        let unsorted = false;
        const late: number[] = [];
        keys.forEach((k, ki) => {
          if (!isJsonObject(k)) return;
          const kat: JsonPath = [...at, 'keys', ki];
          const raw = num(k['t']);
          if (raw !== undefined) {
            const time = roundNumber(raw, 4);
            if (previous !== undefined && time < previous) unsorted = true;
            previous = time;
            if (times.has(time)) {
              push({
                severity: 'error',
                code: C.duplicateKeyTime,
                message: `Two keys of ${what} are at ${time} ms`,
                at: [...kat, 't'],
              });
            }
            times.add(time);
            if (duration !== undefined && time > duration) late.push(ki);
          }
          if (def !== undefined && Object.hasOwn(k, 'v')) {
            const problem = keyValueProblem(def, k['v']);
            if (problem !== undefined) {
              push({
                severity: 'error',
                code: C.valueType,
                message: `Key value for ${what}: ${problem}`,
                at: [...kat, 'v'],
              });
            }
          }
        });
        if (unsorted) {
          push({
            severity: 'error',
            code: C.keysUnsorted,
            message: `The keys of ${what} are not in time order`,
            at: [...at, 'keys'],
          });
        }
        const first = late[0];
        if (first !== undefined && duration !== undefined) {
          const k = keys[first] as Record<string, unknown>;
          const more = late.length > 1 ? ` (and ${late.length - 1} more)` : '';
          push({
            severity: 'warning',
            code: C.keyAfterEnd,
            message: `The key of ${what} at ${String(k['t'])} ms is after the end of "${name}" (${duration} ms)${more}: it is never reached`,
            at: [...at, 'keys', first, 't'],
          });
        }
      });
    });
  }

  layers.forEach((l, li) => {
    const name = isJsonObject(l) ? str(l['name']) : undefined;
    if (name === undefined || usedLayers.has(name)) return;
    out.push({
      severity: 'info',
      code: C.unusedLayer,
      message: `No animation plays in the layer "${name}"`,
      at: ['animationLayers', li],
    });
  });

  /** The host an action acts on: its `target`'s placed document, else this one. */
  const actedOn = (target: unknown): { id: string; host: HostSummary } | undefined => {
    if (target === undefined) return own === undefined ? undefined : { id: doc.id, host: own };
    if (typeof target !== 'string') return undefined;
    const segs = target.split('/');
    const first = nodes.get(segs[0] ?? '')?.node;
    let ref = str(first?.['component']) ?? str(first?.['scene']);
    for (let i = 1; i < segs.length && ref !== undefined; i++)
      ref = ctx.index.hosts.get(ref)?.nodes.get(segs[i] ?? '')?.ref;
    const host = ref === undefined ? undefined : ctx.index.hosts.get(ref);
    return ref === undefined || host === undefined ? undefined : { id: ref, host };
  };

  const action = (a: JsonObject, path: JsonPath): void => {
    if (PLAY_ACTIONS.has(String(a['action']))) {
      const name = str(a['animation']);
      const reached = actedOn(a['target']);
      if (name !== undefined && reached !== undefined && !reached.host.animations.has(name)) {
        out.push({
          severity: 'error',
          code: C.unknownAnimation,
          message:
            reached.id === doc.id
              ? `No animation "${name}" in this document`
              : `${ctx.nameOf(reached.id)} has no animation "${name}"`,
          at: [...path, 'animation'],
        });
      }
    }
    const tr = a['transition'];
    if (!isJsonObject(tr)) return;
    for (const field of ['outAnimation', 'inAnimation'] as const) {
      const name = str(tr[field]);
      const screen = name === undefined ? undefined : transitionAnimationDoc(doc, a, field);
      const host = screen === undefined ? undefined : ctx.index.hosts.get(screen);
      if (name === undefined || screen === undefined || host === undefined) continue;
      if (host.animations.has(name)) continue;
      out.push({
        severity: 'error',
        code: C.unknownTransitionAnimation,
        message:
          field === 'outAnimation'
            ? `No animation "${name}" in this screen for the outgoing page`
            : `Screen ${ctx.nameOf(screen)} has no animation "${name}" for the incoming page`,
        at: [...path, 'transition', field],
      });
    }
  };

  walkTriggers(data, ({ trigger, path }) => {
    const name = str(trigger['animation']);
    if (
      trigger['on'] === 'animationEnd' &&
      name !== undefined &&
      own !== undefined &&
      !own.animations.has(name)
    ) {
      out.push({
        severity: 'warning',
        code: C.unknownEndFilter,
        message: `No animation "${name}" in this document: the trigger never runs`,
        at: [...path, 'animation'],
      });
    }
    walkActionList(trigger['do'], [...path, 'do'], action);
  });
  return out;
}
