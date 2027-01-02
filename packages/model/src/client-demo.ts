/**
 * The client demo (07 § 7.25): which buttons a project could give a client, read from the
 * project as it is. Nothing here is saved; what the user keeps goes to `settings.clientDemo`.
 *
 * - **General:** the start screen again with its welcome animation, the themes, the languages, and
 *   the keys that turn pages (`keyDown` triggers that set a state, play something or navigate).
 * - **Use cases** (`client-demo-cases.ts`).
 * - **One group for each data document:** a switch for a yes/no field, a choice for a text field
 *   that the project compares with fixed words, a slider for a number. Only fields that something
 *   on the start screen, or reached from it, reads.
 *
 * A suggestion says whether it is a likely one (`likely`): the rest waits in the list, unticked.
 */
import type { ExprNode } from '@hmicraft/expr';
import type {
  ClientDemo,
  ClientDemoControl,
  ClientDemoOption,
  ClientDemoStep,
} from '@hmicraft/schema';

import { walkDataFields } from './can-checks';
import { suggestCases } from './client-demo-cases';
import { astOf, pathOf } from './client-demo-expr';
import {
  COLOR,
  GROUPS,
  languageName,
  titled,
  unitOf,
  withoutUnit,
  wordsOf,
} from './client-demo-names';
import { isExpressionKey, visitExpr } from './expr-rewrite';
import { isJsonObject } from './json';
import { walkActionList, walkTriggers } from './logic-walk';
import { walkNodes } from './tree';
import type { Doc, JsonObject, ProjectSnapshot } from './types';

/** A demo with its buttons: those of the project, or the suggested ones. */
export type ClientDemoList = ClientDemo & Required<Pick<ClientDemo, 'groups'>>;

export interface DemoSuggestion {
  control: ClientDemoControl;
  likely: boolean;
}

export interface DemoSuggestionGroup {
  name: string;
  suggestions: DemoSuggestion[];
}

/** A text field with more different words than this is free text, not a choice. */
const MAX_OPTIONS = 8;

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const num = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;

/** What is known of a data field or a param from where it is used. */
interface Known {
  read: boolean;
  /** Words it is compared with or set to, in the order found. */
  words: Set<string>;
  /** Ranges it is mapped from or limited to. */
  ranges: [number, number][];
  /** `max(16, … - 0.5)` and `min(28, … + 0.5)`: where its buttons stop, and how far they step. */
  lowest: number[];
  highest: number[];
  steps: number[];
  /** The highest whole number that a comparison tells apart: 3 for `> 2` and for `== 3`. */
  levels: number[];
  /** Params it is passed to (`cmp_x.param.y`), or compared with. */
  passed: Set<string>;
}

const nothing = (): Known => ({
  read: false,
  words: new Set(),
  ranges: [],
  lowest: [],
  highest: [],
  steps: [],
  levels: [],
  passed: new Set(),
});

class Uses {
  private readonly known = new Map<string, Known>();

  of(key: string): Known {
    let k = this.known.get(key);
    if (k === undefined) {
      k = nothing();
      this.known.set(key, k);
    }
    return k;
  }

  /** With what the params know that it is passed to. */
  all(key: string): Known {
    const out = nothing();
    const seen = new Set<string>();
    const visit = (at: string): void => {
      if (seen.has(at)) return;
      seen.add(at);
      const k = this.known.get(at);
      if (k === undefined) return;
      out.read ||= k.read;
      for (const w of k.words) out.words.add(w);
      out.ranges.push(...k.ranges);
      out.lowest.push(...k.lowest);
      out.highest.push(...k.highest);
      out.steps.push(...k.steps);
      out.levels.push(...k.levels);
      for (const p of k.passed) visit(p);
    };
    visit(key);
    return out;
  }
}

/** `param.mode` in a component is `cmp_a.param.mode` in the project. */
const keyIn = (docId: string, path: string): string =>
  path.startsWith('param.') ? `${docId}.${path}` : path;

const literal = (n: ExprNode | undefined): number | undefined => {
  if (n === undefined) return undefined;
  if (n.type === 'NumberLiteral') return n.value;
  if (n.type === 'Unary' && n.operator === '-' && n.operand.type === 'NumberLiteral')
    return -n.operand.value;
  return undefined;
};

function readExpression(source: string, docId: string, uses: Uses): void {
  const ast = astOf(source);
  if (ast === null) return;
  visitExpr(ast, (n) => {
    const path = pathOf(n);
    if (path !== null) uses.of(keyIn(docId, path)).read = true;
    if (n.type === 'Binary' && (n.operator === '==' || n.operator === '!=')) {
      const [a, b] = [pathOf(n.left), pathOf(n.right)];
      const word = a !== null ? n.right : n.left;
      const field = a ?? b;
      if (field !== null && word.type === 'StringLiteral')
        uses.of(keyIn(docId, field)).words.add(word.value);
      // `param.id == data.ui.mode`: the words are what the places of the component pass.
      if (a !== null && b !== null) {
        uses.of(keyIn(docId, a)).passed.add(keyIn(docId, b));
        uses.of(keyIn(docId, b)).passed.add(keyIn(docId, a));
      }
    }
    const compared = n.type === 'Binary' ? pathOf(n.left) : null;
    const mark = n.type === 'Binary' ? literal(n.right) : undefined;
    if (n.type === 'Binary' && compared !== null && mark !== undefined && Number.isInteger(mark)) {
      if (n.operator === '>' || n.operator === '<=')
        uses.of(keyIn(docId, compared)).levels.push(mark + 1);
      if (['>=', '<', '==', '!='].includes(n.operator))
        uses.of(keyIn(docId, compared)).levels.push(mark);
    }
    if (n.type === 'Call' && (n.callee === 'min' || n.callee === 'max') && n.args.length === 2) {
      const [a, b] = n.args as [ExprNode, ExprNode];
      const end = literal(a) ?? literal(b);
      const moved = literal(a) === undefined ? a : b;
      const by = moved.type === 'Binary' && /^[+-]$/.test(moved.operator) ? moved : null;
      const path = by === null ? null : pathOf(by.left);
      if (by !== null && path !== null && end !== undefined) {
        const known = uses.of(keyIn(docId, path));
        (n.callee === 'min' ? known.highest : known.lowest).push(end);
        const step = literal(by.right);
        if (step !== undefined && step > 0) known.steps.push(step);
      }
    }
    if (n.type === 'Binary' && n.operator === '/') {
      const path = pathOf(n.left);
      const by = literal(n.right);
      if (path !== null && by !== undefined && by > 1)
        uses.of(keyIn(docId, path)).ranges.push([0, by]);
    }
    if (n.type === 'Call' && n.callee === 'mapRange') rangeOf(n.args, 1, 2);
    if (n.type === 'Call' && n.callee === 'clamp') rangeOf(n.args, 1, 2);
  });
  function rangeOf(args: readonly ExprNode[], from: number, to: number): void {
    const path = args[0] === undefined ? null : pathOf(args[0]);
    const [a, b] = [literal(args[from]), literal(args[to])];
    if (path !== null && a !== undefined && b !== undefined && a !== b)
      uses.of(keyIn(docId, path)).ranges.push([Math.min(a, b), Math.max(a, b)]);
  }
}

/** Every expression of a host document, and what it passes to the components it places. */
function readDoc(doc: Doc, snapshot: ProjectSnapshot, uses: Uses): void {
  const visit = (v: unknown): void => {
    if (Array.isArray(v)) v.forEach(visit);
    else if (isJsonObject(v)) {
      for (const [k, x] of Object.entries(v)) {
        if (typeof x === 'string') {
          if (isExpressionKey(k)) readExpression(x, doc.id, uses);
        } else visit(x);
      }
    }
  };
  visit(doc.data);
  walkNodes(doc.data, (node) => {
    const placed = str(node['component']) ?? str(node['template']) ?? str(node['scene']);
    const params = node['params'];
    if (placed === undefined) return;
    const declared = snapshot.getDoc(placed)?.data['params'];
    const given: JsonObject = {};
    if (isJsonObject(declared))
      for (const [name, d] of Object.entries(declared))
        if (isJsonObject(d) && d['default'] !== undefined) given[name] = d['default'];
    if (isJsonObject(params)) Object.assign(given, params);
    for (const [name, v] of Object.entries(given)) {
      const param = `${placed}.param.${name}`;
      if (typeof v === 'string' && v !== '') uses.of(param).words.add(v);
      const bound = isJsonObject(v) ? str(v['$bind']) : undefined;
      const ast = bound === undefined ? null : astOf(bound);
      const path = ast === null ? null : pathOf(ast);
      if (path !== null) uses.of(keyIn(doc.id, path)).passed.add(param);
      // A gauge: its value beside its `min` and `max`.
      if (path !== null && name === 'value') {
        const [min, max] = [num(given['min']), num(given['max'])];
        if (min !== undefined && max !== undefined && max > min)
          uses.of(keyIn(doc.id, path)).ranges.push([min, max]);
      }
    }
  });
  walkTriggers(doc.data, ({ trigger }) => {
    const watched = str(trigger['path']);
    if (trigger['on'] === 'dataChanged' && watched !== undefined) uses.of(watched).read = true;
    walkActionList(trigger['do'], [], (a) => {
      const path = str(a['path']);
      if (a['action'] !== 'setData' || path === undefined) return;
      if (typeof a['value'] === 'string') uses.of(path).words.add(a['value']);
    });
  });
}

/** The documents that the start screen reaches: placed, navigated to or opened from it. */
function reached(snapshot: ProjectSnapshot, start: string): Doc[] {
  const out = new Map<string, Doc>();
  const visit = (id: string): void => {
    const doc = snapshot.getDoc(id);
    if (out.has(id) || doc === undefined) return;
    if (doc.kind !== 'screen' && doc.kind !== 'component' && doc.kind !== 'scene3d') return;
    out.set(id, doc);
    const strings = (v: unknown): void => {
      if (typeof v === 'string') {
        if (/^(scr|cmp|s3d)_/.test(v)) visit(v);
        // `data.ui.view == 'map' ? 'scr_map' : 'scr_home'`
        else for (const m of v.matchAll(/'((?:scr|cmp)_[A-Za-z0-9]+)'/g)) visit(m[1]!);
      } else if (Array.isArray(v)) v.forEach(strings);
      else if (isJsonObject(v)) Object.values(v).forEach(strings);
    };
    strings(doc.data);
  };
  visit(start);
  return [...out.values()];
}

// ---- numbers -----------------------------------------------------------------------------------------

/** 1, 2 or 5 times a power of ten, at least `x`. */
function niceAbove(x: number): number {
  if (!(x > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(x));
  return [1, 2, 5, 10].map((f) => f * p).find((v) => v >= x) ?? 10 * p;
}

/** The slider of a number field: its range, and whether that range is more than a guess. */
function sliderOf(
  source: string,
  field: string,
  def: JsonObject,
  known: Known,
  can: readonly [number, number] | null,
): { min: number; max: number; step: number; sure: boolean } {
  // A wave that does not move has the one value.
  const value = num(def['value']) ?? num(def['designValue']) ?? num(def['min']);
  const whole = def['type'] === 'integer' || def['integer'] === true;
  const fits = ([min, max]: readonly [number, number]): boolean =>
    value === undefined || (value >= min && value <= max);
  let range: readonly [number, number] | undefined;
  let sure = true;
  if (def['kind'] === 'signal') {
    const [from, to] = [num(def['min']) ?? 0, num(def['max']) ?? 1];
    // The dial may go further than the wave that stands in for the car.
    if (to > from)
      range = known.ranges.reduce<readonly [number, number]>(
        (r, [a, b]) => (a <= r[0] && b >= r[1] && b - a <= 4 * (to - from) ? [a, b] : r),
        [from, to],
      );
  }
  range ??= can !== null && fits(can) ? can : undefined;
  // The plus and minus buttons of the design stop there.
  if (range === undefined && known.highest.length > 0) {
    const ends = [Math.min(0, ...known.lowest), Math.max(...known.highest)] as const;
    range = [known.lowest.length > 0 ? Math.max(...known.lowest) : ends[0], ends[1]];
    if (!(range[1] > range[0]) || !fits(range)) range = undefined;
  }
  // The widest one it is used with: a gauge to 260, not the warning from 120.
  range ??= [...known.ranges].filter(fits).sort((a, b) => b[1] - b[0] - (a[1] - a[0]))[0];
  // A level of 0 to 5, each with a look of its own.
  if (range === undefined && whole && known.levels.length > 0) {
    const top = Math.max(...known.levels);
    if (top >= 1 && top <= 12 && fits([0, top])) range = [0, top];
  }
  if (range === undefined && value !== undefined) {
    const outside = /out(side|door)|ambient|exterior/i.test(field);
    // A temperature someone sets, in a climate document.
    if (/climate|hvac/i.test(source) && !outside && !whole && value >= 16 && value <= 30) {
      return { min: 16, max: 30, step: 0.5, sure: true };
    }
    const share = /pct$|percent$|soc$|level$|volume$|brightness$|(battery|charge|fuel)$/i.test(
      field,
    );
    if (share && value >= 0 && value <= 1) range = [0, 1];
    else if (share && value >= 0 && value <= 100) range = [0, 100];
    else if (outside && value >= -20 && value <= 50) range = [-20, 50];
  }
  if (range === undefined) {
    sure = false;
    const v = value ?? 0;
    range = v < 0 ? [-niceAbove(-v * 1.5), niceAbove(-v * 1.5)] : [0, niceAbove(v * 1.5)];
  }
  const [min, max] = range;
  const span = max - min;
  // Not the small steps of an animation.
  const own = known.steps.filter((s) => s >= span / 150).sort((a, b) => a - b)[0];
  const step = whole ? 1 : (own ?? (span > 50 ? 1 : 10 ** Math.floor(Math.log10(span / 50))));
  return { min, max, step, sure };
}

/** The range of the CAN signal that feeds a field. */
function canRange(data: JsonObject, def: JsonObject): [number, number] | null {
  const link = def['can'];
  const can = data['can'];
  if (!isJsonObject(link) || !isJsonObject(can) || !Array.isArray(can['messages'])) return null;
  const message = can['messages']
    .filter(isJsonObject)
    .find((m) => m['name'] === link['message'] && Array.isArray(m['signals']));
  const signal = ((message?.['signals'] ?? []) as unknown[])
    .filter(isJsonObject)
    .find((s) => s['name'] === link['signal']);
  const [min, max] = [num(signal?.['min']) ?? 0, num(signal?.['max'])];
  return max !== undefined && max > min ? [min, max] : null;
}

// ---- suggestions --------------------------------------------------------------------------------------

/** What a key of the prototype does, in short words; null for one that only writes data. */
function keyName(trigger: JsonObject): string | null {
  let name: string | null = null;
  walkActionList(trigger['do'], [], (a) => {
    if (name !== null) return;
    const group = str(a['group']);
    switch (a['action']) {
      case 'cycleState':
        name = `${a['reverse'] === true ? 'Previous' : 'Next'} ${wordsOf(group ?? 'state').toLowerCase()}`;
        break;
      case 'setState':
        name = `${wordsOf(group ?? 'State')}: ${wordsOf(str(a['state']) ?? '')}`;
        break;
      case 'playAnimation':
        name = `Play ${wordsOf(str(a['animation']) ?? 'animation').toLowerCase()}`;
        break;
      case 'navigate':
        name = 'Next screen';
        break;
      case 'back':
        name = 'Back';
        break;
      case 'openOverlay':
        name = 'Open message';
        break;
      default:
        break;
    }
  });
  return name;
}

/** True when the screen does something by itself as it opens. */
function hasOpening(docs: readonly Doc[]): boolean {
  return docs.some((d) => {
    const animations = d.data['animations'];
    if (
      Array.isArray(animations) &&
      animations.some((a) => isJsonObject(a) && a['autoplay'] === true)
    )
      return true;
    let found = false;
    walkTriggers(d.data, ({ trigger }) => {
      if (trigger['on'] === 'created' || trigger['on'] === 'screenEntered') found = true;
    });
    return found;
  });
}

/** True when something in these documents is different in another theme. */
function changesWithTheme(
  docs: readonly Doc[],
  snapshot: ProjectSnapshot,
  themes: readonly string[],
): boolean {
  const found = snapshot.listDocs('tokens')[0]?.data['tokens'];
  const tokens: JsonObject = isJsonObject(found) ? found : {};
  const known = new Map<string, boolean>();
  const differs = (name: string): boolean => {
    let yes = known.get(name);
    if (yes === undefined) {
      // A token that leads back to itself does not differ.
      known.set(name, false);
      const token = tokens[name];
      const values = isJsonObject(token) && isJsonObject(token['values']) ? token['values'] : {};
      const shown = themes.map((t) => values[t] ?? (isJsonObject(token) ? token['value'] : null));
      yes = new Set(shown.map((v) => JSON.stringify(v))).size > 1 || shown.some(reads);
      known.set(name, yes);
    }
    return yes;
  };
  /** A token in `v` differs, or an expression or a trigger in it goes by the theme. */
  const reads = (v: unknown): boolean => {
    if (Array.isArray(v)) return v.some(reads);
    if (!isJsonObject(v)) return false;
    return Object.entries(v).some(([k, x]) => {
      if (typeof x !== 'string') return reads(x);
      if (k === '$token') return differs(x);
      return k === 'on' ? x === 'themeChanged' : isExpressionKey(k) && /\btheme\b/.test(x);
    });
  };
  return docs.some((d) => reads(d.data));
}

const options = (values: readonly string[], name: (v: string) => string): ClientDemoOption[] =>
  values.map((value) => ({ name: name(value), value }));

/** Words in the order of a state group that has them all: P, R, N, D. */
function inOrder(words: readonly string[], docs: readonly Doc[]): readonly string[] {
  for (const d of docs) {
    const groups = d.data['stateGroups'];
    for (const g of Array.isArray(groups) ? groups : []) {
      const states = isJsonObject(g) && Array.isArray(g['states']) ? g['states'] : [];
      const names = states.map((s) => (isJsonObject(s) ? str(s['name']) : undefined));
      if (words.every((w) => names.includes(w)))
        return [...words].sort((a, b) => names.indexOf(a) - names.indexOf(b));
    }
  }
  return words;
}

/** The buttons a project could give a client, as seen from `startScreen`. */
export function suggestClientDemo(
  snapshot: ProjectSnapshot,
  startScreen: string,
): DemoSuggestionGroup[] {
  const project: JsonObject = (snapshot.listDocs('project')[0]?.data as JsonObject) ?? {};
  const list = (key: string): string[] =>
    Array.isArray(project[key])
      ? project[key].filter((v): v is string => typeof v === 'string')
      : [];
  const docs = reached(snapshot, startScreen);
  const uses = new Uses();
  for (const d of docs) readDoc(d, snapshot, uses);

  // ---- general
  const general: DemoSuggestion[] = [];
  const start = docs[0];
  general.push({
    control: {
      kind: 'start',
      name: start !== undefined && hasOpening([start]) ? 'Welcome animation' : 'Start again',
    },
    likely: hasOpening(docs),
  });
  const themes = list('themes');
  if (themes.length > 1)
    general.push({
      control: {
        kind: 'choice',
        name: themes.every((t) => t === 'day' || t === 'night') ? 'Day and night' : 'Theme',
        path: 'theme',
        options: options(themes, titled),
      },
      // Every new project has day and night, also one whose own colors are the same in both.
      likely: changesWithTheme(docs, snapshot, themes),
    });
  const locales = list('locales');
  if (locales.length > 1)
    general.push({
      control: {
        kind: 'choice',
        name: 'Language',
        path: 'locale',
        options: options(locales, languageName),
      },
      likely: true,
    });
  const size = JSON.stringify(start?.data['designSize']);
  const screens = snapshot
    .listDocs('screen')
    .filter((d) => JSON.stringify(d.data['designSize']) === size);
  if (screens.length > 1)
    general.push({
      control: {
        kind: 'choice',
        name: 'Screen',
        path: 'screen',
        options: screens.map((d) => ({ name: str(d.data['name']) ?? d.id, value: d.id })),
      },
      likely: false,
    });
  const keys = new Map<string, string>();
  for (const d of docs)
    walkTriggers(d.data, ({ trigger }) => {
      const key = str(trigger['key']);
      if (trigger['on'] !== 'keyDown' || key === undefined || keys.has(key)) return;
      const name = keyName(trigger);
      if (name !== null) keys.set(key, name);
    });
  // "Previous page" stands before "Next page", as on a steering wheel.
  for (const [key, name] of [...keys].sort(
    (a, b) => Number(b[1].startsWith('Previous')) - Number(a[1].startsWith('Previous')),
  ))
    general.push({ control: { kind: 'key', name, key }, likely: true });

  const groups: DemoSuggestionGroup[] = [{ name: 'General', suggestions: general }];

  // ---- data
  for (const doc of snapshot.listDocs('data')) {
    const source = str(doc.data['name']);
    if (source === undefined) continue;
    const fields: [string, JsonObject][] = [];
    walkDataFields(doc.data['fields'], (path, def) => fields.push([path, def]));
    const names = new Map<string, number>();
    for (const [path] of fields) {
      const short = withoutUnit(path);
      names.set(short, (names.get(short) ?? 0) + 1);
    }
    const suggestions: DemoSuggestion[] = [];
    for (const [field, def] of fields) {
      const path = `data.${source}.${field}`;
      const known = uses.all(path);
      if (!known.read) continue;
      const last = field.slice(field.lastIndexOf('.') + 1);
      const short = withoutUnit(field);
      const name = titled(names.get(short) === 1 ? short.slice(short.lastIndexOf('.') + 1) : last);
      const plain = def['kind'] === 'value';
      if (plain && def['type'] === 'boolean') {
        suggestions.push({ control: { kind: 'switch', name, path }, likely: true });
      } else if (plain && def['type'] === 'string') {
        const now = str(def['value']) ?? '';
        const words = new Set(known.words);
        if (now !== '') words.add(now);
        words.delete('');
        if (words.size < 2 || words.size > MAX_OPTIONS) continue;
        suggestions.push({
          control: {
            kind: 'choice',
            name,
            path,
            options: options(inOrder([...words], docs), (w) =>
              /^[A-Z0-9]{1,3}$/.test(w) || COLOR.test(w) ? w : titled(w),
            ),
          },
          likely: true,
        });
      } else if (
        (plain && (def['type'] === 'number' || def['type'] === 'integer')) ||
        def['kind'] === 'signal' ||
        def['kind'] === 'sequence'
      ) {
        const { min, max, step, sure } = sliderOf(
          source,
          field,
          def,
          known,
          canRange(doc.data, def),
        );
        const warm = /climate|hvac/i.test(source) && min >= 10 && max <= 35;
        const unit = unitOf(last) ?? (warm ? '°C' : undefined);
        suggestions.push({
          control: {
            kind: 'number',
            name,
            path,
            min,
            max,
            step,
            ...(unit === undefined ? {} : { unit }),
          },
          // A wave from 0 to 1 moves something by itself; it is not a value to try out.
          likely:
            sure && def['kind'] !== 'sequence' && !(def['kind'] === 'signal' && max - min <= 2),
        });
      }
    }
    if (suggestions.length > 0)
      groups.push({ name: GROUPS[source] ?? titled(source), suggestions });
  }
  const cases = suggestCases(
    snapshot,
    docs,
    groups.flatMap((g) => g.suggestions),
  );
  if (cases.length > 0) groups.splice(1, 0, { name: 'Use cases', suggestions: cases });
  return groups;
}

/** The list a project starts with: every likely suggestion. */
export function likelyClientDemo(groups: readonly DemoSuggestionGroup[]): ClientDemoList {
  return {
    groups: groups
      .map((g) => ({
        name: g.name,
        controls: g.suggestions.filter((s) => s.likely).map((s) => s.control),
      }))
      .filter((g) => g.controls.length > 0),
  };
}

/** What a control acts on: two controls with the same one do the same. */
export function demoTarget(control: ClientDemoControl): string {
  return control.kind === 'start'
    ? 'start'
    : control.kind === 'key'
      ? `key:${control.key}`
      : control.kind === 'case'
        ? `case:${control.id}`
        : control.path;
}

/** Why `value` cannot be set at `path` in the project (any more), or null. */
function valueProblem(
  snapshot: ProjectSnapshot,
  path: string,
  value: string | number | boolean | null,
  named: string,
): string | null {
  const project = snapshot.listDocs('project')[0]?.data;
  const gone = `“${named}” is not in the project any more.`;
  const listed = (key: string): boolean =>
    Array.isArray(project?.[key]) && (project[key] as unknown[]).includes(value);
  if (path === 'theme') return listed('themes') ? null : gone;
  if (path === 'locale') return listed('locales') ? null : gone;
  if (path === 'screen') return snapshot.getDoc(String(value))?.kind === 'screen' ? null : gone;
  const field = demoField(snapshot, path);
  if (field === null) return 'This data field does not exist any more.';
  const { kind, type } = field.def;
  // Only a field that runs by itself can be let go.
  if (value === null) return field.writable ? 'This value does not run by itself.' : null;
  const takes =
    typeof value === 'number'
      ? kind === 'signal' || kind === 'sequence' || type === 'number' || type === 'integer'
      : kind === 'value' && type === (typeof value === 'string' ? 'string' : 'boolean');
  return takes ? null : 'This data field has another type now.';
}

/** Why a step of a use case does not work in the project (any more), or null. */
export function demoStepProblem(snapshot: ProjectSnapshot, step: ClientDemoStep): string | null {
  return step.do === 'set'
    ? valueProblem(snapshot, step.path, step.value, String(step.value))
    : null;
}

/** Why a control does not work in the project (any more), or null. */
export function demoProblem(snapshot: ProjectSnapshot, control: ClientDemoControl): string | null {
  switch (control.kind) {
    case 'start':
    case 'key':
      return null;
    case 'case': {
      if (control.steps.length === 0) return 'It has no steps yet.';
      const bad = control.steps.findIndex((s) => demoStepProblem(snapshot, s) !== null);
      return bad < 0 ? null : `Step ${bad + 1}: ${demoStepProblem(snapshot, control.steps[bad]!)}`;
    }
    case 'switch':
      return valueProblem(snapshot, control.path, true, control.name);
    case 'choice':
      if (control.options.length === 0) return 'It has no options.';
      return (
        control.options
          .map((o) => valueProblem(snapshot, control.path, o.value, o.name))
          .find((p) => p !== null) ?? null
      );
    case 'number':
      return (
        valueProblem(snapshot, control.path, control.min, control.name) ??
        (control.max > control.min ? null : 'The highest value must be more than the lowest.')
      );
  }
}

/** The field at a data path, and whether a plain write changes it (else it has to be held). */
export function demoField(
  snapshot: ProjectSnapshot,
  path: string,
): { def: JsonObject; writable: boolean } | null {
  const [root, source, ...rest] = path.split('.');
  if (root !== 'data' || source === undefined || rest.length === 0) return null;
  const doc = snapshot.listDocs('data').find((d) => d.data['name'] === source);
  if (doc === undefined) return null;
  let found: JsonObject | null = null;
  walkDataFields(doc.data['fields'], (field, def) => {
    if (field === rest.join('.')) found = def;
  });
  if (found === null) return null;
  const def = found as JsonObject;
  return {
    def,
    writable: def['kind'] === 'value' && def['writable'] !== false && def['can'] === undefined,
  };
}
