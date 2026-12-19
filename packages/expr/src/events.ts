/**
 * Static shape of the scope (06 § 6.4) for hosts and the editor: the `event` payload of each
 * built-in event (03 § 3.1), the fixed roots (`screen`, `device`, `time`) and short docs used by
 * autocomplete.
 */
import type { ExprType } from './api';
import { ANY, ANY_OBJECT, BOOLEAN, NUMBER, STRING, stringOf } from './types';

/**
 * Pointer events (03 § 3.1). 3D (P1): on pickable models and viewport3d nodes also `node` (the
 * model's name), `part` (the glTF node hit), `point` (world-space hit, meters) and `distance`
 * (meters from the camera); null when no model is under the pointer.
 */
const POINTER: Readonly<Record<string, ExprType>> = {
  x: NUMBER,
  y: NUMBER,
  node: STRING,
  part: STRING,
  point: { kind: 'list', of: NUMBER },
  distance: NUMBER,
};
const DRAG: Readonly<Record<string, ExprType>> = { x: NUMBER, y: NUMBER, dx: NUMBER, dy: NUMBER };
const SCROLL: Readonly<Record<string, ExprType>> = { scrollX: NUMBER, scrollY: NUMBER };
const PAGE: Readonly<Record<string, ExprType>> = { from: STRING, to: STRING, params: ANY_OBJECT };
const KEY: Readonly<Record<string, ExprType>> = { key: STRING, repeat: BOOLEAN };
const STATE: Readonly<Record<string, ExprType>> = { group: STRING, state: STRING };
const NONE: Readonly<Record<string, ExprType>> = {};

/** `event.*` fields of the built-in events (03 § 3.1). */
const EVENT_PAYLOADS: Readonly<Record<string, Readonly<Record<string, ExprType>>>> = {
  press: POINTER,
  release: POINTER,
  click: POINTER,
  longPress: POINTER,
  cancel: POINTER,
  hoverEnter: NONE,
  hoverLeave: NONE,
  swipe: { direction: stringOf(['left', 'right', 'up', 'down']), velocity: NUMBER },
  dragStart: DRAG,
  drag: DRAG,
  dragEnd: DRAG,
  valueChanged: { value: NUMBER },
  scroll: SCROLL,
  scrollEnd: SCROLL,
  focusIn: NONE,
  focusOut: NONE,
  created: NONE,
  pageEnter: PAGE,
  pageShown: PAGE,
  pageExit: PAGE,
  timer: { name: STRING },
  dataChanged: { path: STRING, value: ANY, previous: ANY },
  keyDown: KEY,
  keyUp: KEY,
  stateEntered: STATE,
  stateExited: STATE,
  animationEnd: { animation: STRING, stopped: BOOLEAN },
  themeChanged: { theme: STRING },
  localeChanged: { locale: STRING },
  overlayClosed: { id: STRING, result: ANY },
};

/** Names of the built-in events (03 § 3.1); any other name is a custom event (02 § 2.9). */
export const BUILTIN_EVENTS: readonly string[] = Object.keys(EVENT_PAYLOADS);

export interface EventPayloadOptions {
  /** Declared `args` of a custom event (02 § 2.9), as types (`event.<name>`). */
  args?: Readonly<Record<string, ExprType>>;
  /**
   * Type of the repeater item when the trigger can receive the event bubbling out of a repeater
   * item (03 § 3.2): adds `event.item` (this type) and `event.index`.
   */
  item?: ExprType;
}

/**
 * Static type of `event` in a trigger `when` and its action arguments (06 § 6.4) for the
 * event `on` (03 § 3.1): an object with the payload fields. A custom event has its declared
 * `args`; a custom event whose args are not given is an open object (fields unchecked).
 */
export function eventPayloadType(on: string, options: EventPayloadOptions = {}): ExprType {
  const builtin = Object.hasOwn(EVENT_PAYLOADS, on) ? EVENT_PAYLOADS[on] : undefined;
  const base = builtin ?? options.args;
  if (base === undefined) return ANY_OBJECT;
  const fields: Record<string, ExprType> = { ...base };
  if (options.item !== undefined) {
    fields['item'] = options.item;
    fields['index'] = NUMBER;
  }
  return { kind: 'object', fields };
}

/** `device.class` values (02 § 2.15). */
export const DEVICE_CLASSES: readonly string[] = ['embedded', 'desktop', 'android', 'web'];

/**
 * Types of the roots whose shape 06 § 6.4 fixes. Hosts add `data`, `param`, `nodes`, `state`,
 * `self`, `parent`, `item`, `index` and `event` for the site, and may narrow `theme`/`locale`
 * to the project's names with `{ kind: 'string', values: [...] }`.
 */
export const FIXED_ROOT_TYPES: Readonly<Record<string, ExprType>> = {
  theme: STRING,
  locale: STRING,
  screen: { kind: 'object', fields: { width: NUMBER, height: NUMBER } },
  device: { kind: 'object', fields: { id: STRING, class: stringOf(DEVICE_CLASSES) } },
  time: { kind: 'object', fields: { now: NUMBER, ms: NUMBER } },
};

/** Short docs of the scope roots (06 § 6.4), for autocomplete. */
export const ROOT_DOCS: Readonly<Record<string, string>> = {
  data: 'The global data tree (data sources).',
  param: "The host instance's params.",
  item: 'The current list element (repeater itemParams, itemKey).',
  index: 'The 0-based index of the current list element.',
  self: "This node's props (displayed values at the end of the previous step).",
  parent: "The parent node's props (previous step).",
  nodes: 'Props of the named nodes in this document (previous step).',
  state: 'Current state name of each state group.',
  theme: 'Active theme name.',
  locale: 'Active locale name.',
  screen: 'Root navigator size in design px.',
  device: 'Active device profile.',
  time: 'Host wall-clock and virtual time.',
  event: 'Payload of the event that runs this trigger.',
  PI: 'π (3.14159…).',
};

/** Short docs of the fields of fixed roots and event payloads, keyed `root.field`. */
export const FIELD_DOCS: Readonly<Record<string, string>> = {
  'screen.width': 'Root navigator width in design px.',
  'screen.height': 'Root navigator height in design px.',
  'device.id': 'Id of the active device profile.',
  'device.class': 'Class of the active device profile: embedded, desktop, android or web.',
  'time.now': 'Host wall-clock, epoch ms. Updates once per second.',
  'time.ms': 'Virtual ms since Play start (follows pause and time scale). Updates every step.',
  'event.x': 'Pointer x in node-local px.',
  'event.y': 'Pointer y in node-local px.',
  'event.part': 'Name of the hit glTF node (3D: pickable models and viewports), or null.',
  'event.node': 'Name of the model node hit (3D: pickable models and viewports), or null.',
  'event.point': 'World-space point hit on the model, [x, y, z] in meters (3D), or null.',
  'event.distance': 'Distance from the camera to the hit point, meters (3D), or null.',
  'event.direction': 'Swipe direction: left, right, up or down.',
  'event.velocity': 'Swipe release velocity (px/ms).',
  'event.dx': 'Drag offset along x.',
  'event.dy': 'Drag offset along y.',
  'event.value': 'The new value (valueChanged) or the written value (dataChanged).',
  'event.scrollX': 'Scroll offset along x.',
  'event.scrollY': 'Scroll offset along y.',
  'event.from': 'Screen id navigated from.',
  'event.to': 'Screen id navigated to.',
  'event.params': 'Params of the screen.',
  'event.name': 'Name of the timer.',
  'event.path': 'Written data path.',
  'event.previous': 'Value before the write.',
  'event.key': 'Key name (KeyboardEvent.key).',
  'event.repeat': 'True for auto-repeated key events.',
  'event.group': 'State group name.',
  'event.state': 'State name.',
  'event.animation': 'Animation name.',
  'event.stopped': 'True when stopAnimation ended it.',
  'event.theme': 'The new theme.',
  'event.locale': 'The new locale.',
  'event.id': 'Id of the closed overlay.',
  'event.result': 'Result passed to closeOverlay.',
  'event.item': 'The repeater item the event bubbled out of.',
  'event.index': 'Index of the repeater item the event bubbled out of.',
};
