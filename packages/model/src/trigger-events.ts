/**
 * The behavior catalog (03 § 3.1–3.3): trigger events with their scope, filters and payload, the
 * trigger filters, and the action kinds. Shared by the trigger commands, validation and the
 * Triggers panel (07 § 7.7).
 *
 * Node events start at a node and bubble (03 § 3.2), so a node's triggers can receive an event
 * that a descendant (or a document placed below it) raises. `nodeRaises` tells which behavior
 * events one node can raise; validation and `triggerEventsFor` combine it over a subtree.
 */
import { isJsonObject } from './json';
import { typeInfo } from './props-info';
import type { DocKind, JsonObject } from './types';

/** Trigger filters (03 § 3.2). */
export type TriggerFilter = 'path' | 'key' | 'group' | 'state' | 'timer' | 'animation';

/** Every trigger filter field, in the order the Triggers panel shows them. */
export const TRIGGER_FILTERS: readonly TriggerFilter[] = [
  'path',
  'key',
  'group',
  'state',
  'timer',
  'animation',
];

/**
 * What raises a node event: `pointer` (pressable, explicit or implied by a pointer trigger, or a
 * pickable model), `hover` (pressable), `swipe` (pressable with `swipe: true`), `drag`
 * (draggable), `value` (draggable in value mode), `scroll` (scrollable), `focus` (focusable).
 */
export type EventSource = 'pointer' | 'hover' | 'swipe' | 'drag' | 'value' | 'scroll' | 'focus';

/** One built-in trigger event (03 § 3.1). */
export interface TriggerEventInfo {
  readonly name: string;
  /** `node`: starts at a node and bubbles. `document`: goes to the document's own triggers. */
  readonly scope: 'node' | 'document';
  /** Filters the event takes (03 § 3.2). */
  readonly filters: readonly TriggerFilter[];
  /** `event.*` payload fields. */
  readonly payload: readonly string[];
  /** Node events: the behavior that raises it. */
  readonly source?: EventSource;
  /** Document events raised only in some document kinds (page events: screens). */
  readonly docKinds?: readonly DocKind[];
}

const nodeEvent = (
  name: string,
  source: EventSource,
  payload: readonly string[] = [],
): TriggerEventInfo => ({ name, scope: 'node', filters: [], payload, source });

const docEvent = (
  name: string,
  payload: readonly string[],
  filters: readonly TriggerFilter[] = [],
  docKinds?: readonly DocKind[],
): TriggerEventInfo =>
  docKinds === undefined
    ? { name, scope: 'document', filters, payload }
    : { name, scope: 'document', filters, payload, docKinds };

/** 3D (P1, 05 § 5.7.1): `node`, `part`, `point`, `distance` on pickable models and viewports. */
const POINTER_PAYLOAD = ['x', 'y', 'node', 'part', 'point', 'distance'];
const DRAG_PAYLOAD = ['x', 'y', 'dx', 'dy'];

/** The built-in events of 03 § 3.1, in table order. Custom events are declared by documents. */
export const TRIGGER_EVENTS: ReadonlyMap<string, TriggerEventInfo> = new Map(
  [
    nodeEvent('press', 'pointer', POINTER_PAYLOAD),
    nodeEvent('release', 'pointer', POINTER_PAYLOAD),
    nodeEvent('click', 'pointer', POINTER_PAYLOAD),
    nodeEvent('longPress', 'pointer', POINTER_PAYLOAD),
    nodeEvent('cancel', 'pointer', POINTER_PAYLOAD),
    nodeEvent('hoverEnter', 'hover'),
    nodeEvent('hoverLeave', 'hover'),
    nodeEvent('swipe', 'swipe', ['direction', 'velocity']),
    nodeEvent('dragStart', 'drag', DRAG_PAYLOAD),
    nodeEvent('drag', 'drag', DRAG_PAYLOAD),
    nodeEvent('dragEnd', 'drag', DRAG_PAYLOAD),
    nodeEvent('valueChanged', 'value', ['value']),
    nodeEvent('scroll', 'scroll', ['scrollX', 'scrollY']),
    nodeEvent('scrollEnd', 'scroll', ['scrollX', 'scrollY']),
    nodeEvent('focusIn', 'focus'),
    nodeEvent('focusOut', 'focus'),
    docEvent('created', []),
    docEvent('pageEnter', ['from', 'params'], [], ['screen']),
    docEvent('pageShown', ['from', 'params'], [], ['screen']),
    docEvent('pageExit', ['to', 'params'], [], ['screen']),
    docEvent('timer', ['name'], ['timer']),
    docEvent('dataChanged', ['path', 'value', 'previous'], ['path']),
    docEvent('keyDown', ['key', 'repeat'], ['key']),
    docEvent('keyUp', ['key', 'repeat'], ['key']),
    docEvent('stateEntered', ['group', 'state'], ['group', 'state']),
    docEvent('stateExited', ['group', 'state'], ['group', 'state']),
    docEvent('animationEnd', ['animation', 'stopped'], ['animation']),
    docEvent('themeChanged', ['theme']),
    docEvent('localeChanged', ['locale']),
    docEvent('overlayClosed', ['id', 'result']),
  ].map((e) => [e.name, e]),
);

/** Pointer events: a trigger for one of them makes its node pressable (02 § 2.8.1). */
export const POINTER_EVENTS: ReadonlySet<string> = new Set([
  'press',
  'release',
  'click',
  'longPress',
  'cancel',
]);

/** The filters a trigger with `on: event` takes: none for custom events. */
export function filtersOf(event: string): readonly TriggerFilter[] {
  return TRIGGER_EVENTS.get(event)?.filters ?? [];
}

/** The action kinds of 03 § 3.3 (logic.schema.json `Action`). */
export const ACTION_KINDS: ReadonlySet<string> = new Set([
  'setState',
  'cycleState',
  'setProperty',
  'resetProperty',
  'setData',
  'navigate',
  'back',
  'openOverlay',
  'closeOverlay',
  'playAnimation',
  'stopAnimation',
  'pauseAnimation',
  'resumeAnimation',
  'playClip',
  'stopClip',
  'setTheme',
  'setLocale',
  'startTimer',
  'stopTimer',
  'wait',
  'if',
  'emit',
  'log',
  'focus',
]);

/**
 * Marker for "any event may arrive": a `navigator` shows arbitrary screens, whose events bubble
 * out of it (03 § 3.2), so nothing is known about them statically.
 */
export const ANY_SOURCE = 'any';

/**
 * The behavior event sources of one node (not its descendants): its behaviors, a pointer trigger
 * (implied pressable, 2D only) and `any` for a navigator node. Pointer events are always possible.
 */
export function nodeRaises(node: JsonObject): string[] {
  const out: string[] = [];
  const type = node['type'];
  if (type === 'navigator') out.push(ANY_SOURCE);
  const b = isJsonObject(node['behaviors']) ? node['behaviors'] : {};
  const pressable = b['pressable'];
  let hover = isJsonObject(pressable);
  if (!hover && typeof type === 'string' && typeInfo(type).dimension === '2d') {
    const triggers = node['triggers'];
    hover =
      Array.isArray(triggers) &&
      triggers.some(
        (t) => isJsonObject(t) && typeof t['on'] === 'string' && POINTER_EVENTS.has(t['on']),
      );
  }
  if (hover) out.push('hover');
  if (isJsonObject(pressable) && pressable['swipe'] === true) out.push('swipe');
  const draggable = b['draggable'];
  if (isJsonObject(draggable)) {
    out.push('drag');
    if (draggable['mode'] !== 'move') out.push('value');
  }
  if (isJsonObject(b['scrollable'])) out.push('scroll');
  if (isJsonObject(b['focusable'])) out.push('focus');
  return out;
}
