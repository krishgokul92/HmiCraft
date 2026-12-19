/**
 * What the Triggers panel offers (07 § 7.7): the events valid for a node or document
 * (03 § 3.1), each event's filter fields (03 § 3.2), and a form description for every action
 * (03 § 3.3), grouped as in the Add-action menu.
 */
import type { NodeData } from '../project/nodes';

export type JsonValue = unknown;

export interface Trigger {
  on: string;
  when?: string;
  bubble?: boolean;
  path?: string;
  key?: string;
  group?: string;
  state?: string;
  timer?: string;
  animation?: string;
  do: ActionData[];
}

export interface ActionData {
  action: string;
  disabled?: boolean;
  [arg: string]: JsonValue;
}

/** How an argument is edited. Pickers get their options from the project. */
export type ArgKind =
  /** A node path (03 § 3.3), filtered by `targets`; reaches into instances and viewports. */
  | 'node'
  | 'screen'
  | 'component'
  | 'dataPath'
  /** A state group of the target's document. */
  | 'group'
  /** A state of the chosen group. */
  | 'state'
  /** An animation of the target's document. */
  | 'animation'
  | 'theme'
  | 'locale'
  | 'event'
  | 'host'
  | 'string'
  | 'number'
  | 'boolean'
  /** A checkbox that stores `true` or removes the argument (e.g. `await`). */
  | 'flag'
  | 'enum'
  /** Any value kind (02 § 2.3): literal, token, translated or binding. */
  | 'value'
  | 'expr'
  /** A prop name of the target node. */
  | 'prop'
  /** `playAnimation.from`: `start`, `current` or a time in ms. */
  | 'from'
  /** A glTF clip of the target model (from the asset's stats). */
  | 'clip'
  /** Params of the target screen (`navigate`) or component (`openOverlay`), as a form. */
  | 'params'
  /** Args of the emitted event, as declared by the document (02 § 2.9). */
  | 'eventArgs'
  /** A page/overlay transition (kind, duration, easing; 03 § 3.6). */
  | 'pageTransition'
  /** A property transition (duration, easing; 03 § 3.3). */
  | 'propTransition'
  /** Overlay position: center, top, bottom or `{ x, y }` (03 § 3.7). */
  | 'position'
  /** Overlay backdrop: a color, a color token or `null` (none; 03 § 3.7). */
  | 'backdrop'
  | 'actions';

/**
 * Value kinds an argument takes besides a literal (logic.schema.json `DynNumber`, `DynString`,
 * `DynBoolean`, and `ScreenId | Binding` / `DataPath | Binding`): the type of the tokens it
 * accepts, or `bind` for a binding only.
 */
export type DynKind = 'number' | 'string' | 'boolean' | 'bind';

export interface ArgDef {
  name: string;
  kind: ArgKind;
  required?: boolean;
  options?: readonly string[];
  hint?: string;
  /** `node` arguments: which nodes are offered (default any node). */
  targets?: 'any' | 'placing' | 'model';
  /** The argument may also be a token or a binding (03 § 3.3). */
  dyn?: DynKind;
  /** `value` arguments: the property type the value is for (tokens and translation offered). */
  valueType?: string;
}

export interface ActionDef {
  name: string;
  group: string;
  label: string;
  args: readonly ArgDef[];
  /** P1 actions are listed but marked. */
  priority?: 'P1';
}

const PAGE_TRANSITION: ArgDef = { name: 'transition', kind: 'pageTransition' };
const PROP_TRANSITION: ArgDef = { name: 'transition', kind: 'propTransition' };
/** `target` of actions on a document's groups and animations: an instance or viewport. */
const TARGET_DOC: ArgDef = {
  name: 'target',
  kind: 'node',
  targets: 'placing',
  hint: 'omitted = this document',
};
/**
 * P1 `await` (03 § 3.3, 05 § 5.13): holds the rest of the action list until what the action
 * started is over. The hint says what that is for each action.
 */
const awaitArg = (hint: string): ArgDef => ({ name: 'await', kind: 'flag', hint });

export const ACTION_DEFS: readonly ActionDef[] = [
  {
    name: 'setState',
    group: 'State',
    label: 'Set state',
    args: [
      TARGET_DOC,
      { name: 'group', kind: 'group', required: true },
      { name: 'state', kind: 'state', required: true, dyn: 'string' },
    ],
  },
  {
    name: 'cycleState',
    group: 'State',
    label: 'Cycle state',
    args: [
      TARGET_DOC,
      { name: 'group', kind: 'group', required: true },
      { name: 'reverse', kind: 'boolean', dyn: 'boolean' },
    ],
  },
  {
    name: 'setProperty',
    group: 'State',
    label: 'Set property',
    args: [
      { name: 'target', kind: 'node', required: true },
      { name: 'prop', kind: 'prop', required: true },
      { name: 'value', kind: 'value', required: true },
      PROP_TRANSITION,
    ],
  },
  {
    name: 'resetProperty',
    group: 'State',
    label: 'Reset property',
    args: [
      { name: 'target', kind: 'node', required: true },
      { name: 'prop', kind: 'prop', required: true },
      PROP_TRANSITION,
    ],
  },
  {
    name: 'navigate',
    group: 'Navigation',
    label: 'Navigate',
    args: [
      { name: 'to', kind: 'screen', required: true, dyn: 'bind' },
      { name: 'params', kind: 'params' },
      { name: 'host', kind: 'host' },
      { name: 'mode', kind: 'enum', options: ['push', 'replace', 'reset'] },
      PAGE_TRANSITION,
      awaitArg('Wait until the new screen is shown (after pageShown)'),
    ],
  },
  {
    name: 'back',
    group: 'Navigation',
    label: 'Back',
    args: [{ name: 'host', kind: 'host' }, PAGE_TRANSITION, { name: 'toRoot', kind: 'boolean' }],
  },
  {
    name: 'focus',
    group: 'Navigation',
    label: 'Focus',
    args: [{ name: 'target', kind: 'node', required: true }],
    priority: 'P1',
  },
  {
    name: 'setData',
    group: 'Data',
    label: 'Set data',
    args: [
      { name: 'path', kind: 'dataPath', required: true, dyn: 'bind' },
      { name: 'value', kind: 'value', valueType: 'any' },
      { name: 'op', kind: 'enum', options: ['set', 'increment', 'toggle', 'push', 'removeAt'] },
    ],
  },
  {
    name: 'playAnimation',
    group: 'Animation',
    label: 'Play animation',
    args: [
      TARGET_DOC,
      { name: 'animation', kind: 'animation', required: true },
      { name: 'speed', kind: 'number', dyn: 'number' },
      { name: 'from', kind: 'from' },
      { name: 'direction', kind: 'enum', options: ['forward', 'reverse'] },
      { name: 'loop', kind: 'enum', options: ['none', 'loop', 'pingpong'] },
      awaitArg('Wait until the animation ends (after animationEnd)'),
    ],
  },
  {
    name: 'stopAnimation',
    group: 'Animation',
    label: 'Stop animation',
    args: [
      TARGET_DOC,
      { name: 'animation', kind: 'animation', required: true },
      { name: 'fill', kind: 'enum', options: ['commit', 'release'] },
    ],
  },
  {
    name: 'pauseAnimation',
    group: 'Animation',
    label: 'Pause animation',
    args: [TARGET_DOC, { name: 'animation', kind: 'animation', required: true }],
  },
  {
    name: 'resumeAnimation',
    group: 'Animation',
    label: 'Resume animation',
    args: [TARGET_DOC, { name: 'animation', kind: 'animation', required: true }],
  },
  {
    name: 'playClip',
    group: '3D',
    label: 'Play clip',
    args: [
      { name: 'target', kind: 'node', required: true, targets: 'model' },
      { name: 'clip', kind: 'clip', required: true },
      { name: 'loop', kind: 'enum', options: ['none', 'loop', 'pingpong'] },
      { name: 'speed', kind: 'number', dyn: 'number' },
      { name: 'fadeMs', kind: 'number' },
      { name: 'direction', kind: 'enum', options: ['forward', 'reverse'] },
      { name: 'clampWhenFinished', kind: 'boolean' },
      awaitArg('Wait until the clip is over (its end, a fade-out or a stop)'),
    ],
  },
  {
    name: 'stopClip',
    group: '3D',
    label: 'Stop clip',
    args: [
      { name: 'target', kind: 'node', required: true, targets: 'model' },
      { name: 'clip', kind: 'clip', hint: 'omitted = every clip' },
      { name: 'fadeMs', kind: 'number' },
    ],
  },
  {
    name: 'openOverlay',
    group: 'Overlay',
    label: 'Open overlay',
    args: [
      { name: 'component', kind: 'component', required: true },
      { name: 'params', kind: 'params' },
      { name: 'id', kind: 'string' },
      { name: 'modal', kind: 'boolean' },
      { name: 'dismissOnBackdrop', kind: 'boolean' },
      { name: 'backdrop', kind: 'backdrop' },
      { name: 'position', kind: 'position' },
      PAGE_TRANSITION,
      { name: 'autoCloseMs', kind: 'number', dyn: 'number' },
      awaitArg('Wait until the overlay is closed (after overlayClosed)'),
    ],
  },
  {
    name: 'closeOverlay',
    group: 'Overlay',
    label: 'Close overlay',
    args: [
      { name: 'id', kind: 'string', hint: 'omitted = top-most; "self" inside the overlay' },
      { name: 'result', kind: 'value', valueType: 'any' },
    ],
  },
  {
    name: 'setTheme',
    group: 'Theme & locale',
    label: 'Set theme',
    args: [{ name: 'theme', kind: 'theme', required: true, dyn: 'string' }],
  },
  {
    name: 'setLocale',
    group: 'Theme & locale',
    label: 'Set locale',
    args: [{ name: 'locale', kind: 'locale', required: true, dyn: 'string' }],
  },
  {
    name: 'wait',
    group: 'Flow',
    label: 'Wait',
    args: [{ name: 'ms', kind: 'number', required: true, dyn: 'number' }],
  },
  {
    name: 'if',
    group: 'Flow',
    label: 'If',
    args: [
      { name: 'when', kind: 'expr', required: true },
      { name: 'then', kind: 'actions', required: true },
      { name: 'else', kind: 'actions' },
    ],
  },
  {
    name: 'startTimer',
    group: 'Flow',
    label: 'Start timer',
    args: [
      { name: 'name', kind: 'string', required: true },
      { name: 'delayMs', kind: 'number', required: true, dyn: 'number' },
      { name: 'repeat', kind: 'boolean' },
    ],
  },
  {
    name: 'stopTimer',
    group: 'Flow',
    label: 'Stop timer',
    args: [{ name: 'name', kind: 'string', required: true }],
  },
  {
    name: 'emit',
    group: 'Flow',
    label: 'Emit event',
    args: [
      { name: 'event', kind: 'event', required: true },
      { name: 'args', kind: 'eventArgs' },
    ],
  },
  {
    name: 'log',
    group: 'Debug',
    label: 'Log',
    args: [
      { name: 'message', kind: 'value', required: true, valueType: 'text' },
      { name: 'level', kind: 'enum', options: ['info', 'warn'] },
    ],
  },
];

export const ACTION_GROUPS = [
  'State',
  'Navigation',
  'Data',
  'Animation',
  '3D',
  'Overlay',
  'Theme & locale',
  'Flow',
  'Debug',
] as const;

export function actionDef(name: string): ActionDef | undefined {
  return ACTION_DEFS.find((a) => a.name === name);
}

/** A new action with its required arguments filled with neutral defaults. */
export function newAction(name: string): ActionData {
  const a: ActionData = { action: name };
  for (const arg of actionDef(name)?.args ?? []) {
    if (!arg.required) continue;
    if (arg.kind === 'actions') a[arg.name] = [];
    else if (arg.kind === 'number')
      a[arg.name] = arg.name === 'delayMs' || arg.name === 'ms' ? 500 : 0;
    else if (arg.kind === 'expr') a[arg.name] = 'true';
    else a[arg.name] = '';
  }
  return a;
}

/**
 * True if pointer events can reach a node: 2D nodes, and in 3D scenes models (pickable, P1) and
 * the groups above them; cameras and lights are never hit (05 § 5.7.1).
 */
export function raisesPointerEvents(node: NodeData): boolean {
  return node.type !== 'camera' && node.type !== 'light';
}

/** Pointer events: any node can take them (a pointer trigger implies `pressable`, 02 § 2.8.1). */
export const POINTER_EVENTS = ['click', 'press', 'release', 'longPress', 'cancel'] as const;
export const DRAG_EVENTS = ['dragStart', 'drag', 'dragEnd', 'valueChanged'] as const;
export const SCROLL_EVENTS = ['scroll', 'scrollEnd'] as const;
/** P1 (03 § 3.1): hover (pressables, desktop pointers) and focus (focusable) events. */
export const HOVER_EVENTS = ['hoverEnter', 'hoverLeave'] as const;
export const FOCUS_EVENTS = ['focusIn', 'focusOut'] as const;

/** Doc-level events (03 § 3.1); page events only for screens. */
export function docEvents(kind: string): string[] {
  const all = [
    'created',
    'dataChanged',
    'keyDown',
    'keyUp',
    'timer',
    'stateEntered',
    'stateExited',
    'animationEnd',
    'themeChanged',
    'localeChanged',
    'overlayClosed',
  ];
  return kind === 'screen'
    ? ['created', 'pageEnter', 'pageShown', 'pageExit', ...all.slice(1)]
    : all;
}

/**
 * Events valid on a node: pointer events, drag/scroll events for those behaviors, and the
 * custom events of an instance's component or a repeater's template (they bubble out of it).
 */
export function nodeEvents(node: NodeData, customEvents: readonly string[]): string[] {
  const behaviors = (node.behaviors ?? {}) as Record<string, unknown>;
  const out: string[] = raisesPointerEvents(node) ? [...POINTER_EVENTS] : [];
  // P1 (03 § 3.1): pressables hover (desktop pointers) and, with `swipe: true`, swipe.
  if (raisesPointerEvents(node)) out.push(...HOVER_EVENTS);
  const pressable = behaviors.pressable as { swipe?: unknown } | undefined;
  if (pressable?.swipe === true) out.push('swipe');
  if (behaviors.draggable) out.push(...DRAG_EVENTS);
  if (behaviors.scrollable) out.push(...SCROLL_EVENTS);
  if (behaviors.focusable) out.push(...FOCUS_EVENTS);
  for (const e of customEvents) if (!out.includes(e)) out.push(e);
  return out;
}

/** Filter fields of an event (03 § 3.2). */
export function filtersFor(
  event: string,
): readonly ('path' | 'key' | 'group' | 'state' | 'timer' | 'animation')[] {
  switch (event) {
    case 'dataChanged':
      return ['path'];
    case 'keyDown':
    case 'keyUp':
      return ['key'];
    case 'stateEntered':
    case 'stateExited':
      return ['group', 'state'];
    case 'timer':
      return ['timer'];
    case 'animationEnd':
      return ['animation'];
    default:
      return [];
  }
}

/** One-line description of an action for collapsed cards and the Console. */
export function summarizeAction(a: ActionData): string {
  const text = summarizeArgs(a);
  // P1 `await` (03 § 3.3): the rest of the list waits for this action.
  return a['await'] === true ? `${text} · await`.replace(/^ · /, '') : text;
}

function summarizeArgs(a: ActionData): string {
  const v = (k: string): string => {
    const x = a[k];
    if (x === undefined || x === '') return '';
    if (typeof x === 'object' && x !== null && '$bind' in x)
      return `ƒ(${String((x as { $bind: unknown }).$bind)})`;
    if (typeof x === 'object') return JSON.stringify(x);
    return String(x);
  };
  switch (a.action) {
    case 'setState':
      return `${v('group')} = ${v('state')}`;
    case 'cycleState':
      return v('group');
    case 'setProperty':
      return `${v('target')}.${v('prop')} = ${v('value')}`;
    case 'resetProperty':
      return `${v('target')}.${v('prop')}`;
    case 'setData':
      return `${v('path')} ${v('op') || 'set'} ${v('value')}`.trim();
    case 'navigate':
      return `→ ${v('to')}${a.host ? ` on ${v('host')}` : ''}`;
    case 'openOverlay':
      return v('component');
    case 'setTheme':
      return v('theme');
    case 'setLocale':
      return v('locale');
    case 'wait':
      return `${v('ms')} ms`;
    case 'if':
      return v('when');
    case 'startTimer':
    case 'stopTimer':
      return v('name');
    case 'emit':
      return v('event');
    case 'log':
      return v('message');
    case 'playAnimation':
      return v('animation');
    case 'playClip':
      return v('clip');
    case 'focus':
      return v('target');
    default:
      return '';
  }
}
