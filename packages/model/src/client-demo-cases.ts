/**
 * Use cases of the client demo (07 § 7.25): suggestions for one button that sets several values or
 * plays a sequence.
 *
 * Suggested are
 *
 * - **the states that the design works out from its data** (03 § 3.4): `fuelPct < 12` gives "Fuel:
 *   low" with a value below 12. A state is suggested when values can be found that really lead to
 *   it, seen from the start values; one that a switch or a choice reaches by itself is not.
 * - **Start and drive off**, where there are a gear with P and D and a speed.
 */
import { compile, evaluate, isTruthy, type ExprNode, type Value } from '@hmicraft/expr';
import type {
  ClientDemoCase,
  ClientDemoControl,
  ClientDemoNumber,
  ClientDemoStep,
} from '@hmicraft/schema';

import { walkDataFields } from './can-checks';
import { astOf, pathOf } from './client-demo-expr';
import { titled } from './client-demo-names';
import { visitExpr } from './expr-rewrite';
import { isJsonObject } from './json';
import type { Doc, JsonObject, ProjectSnapshot } from './types';

/** More suggested states than these wait unticked. */
const LIKELY_STATES = 6;

type Tree = { [key: string]: Value };
type Assignments = ReadonlyMap<string, string | number | boolean>;

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

// ---- values -----------------------------------------------------------------------------------------

/** The data of a project at its start; a simulated field is in the middle of its range. */
function startData(snapshot: ProjectSnapshot): Tree {
  const read = (fields: unknown): Tree => {
    const out: Tree = {};
    if (!isJsonObject(fields)) return out;
    for (const [name, def] of Object.entries(fields)) {
      if (!isJsonObject(def)) continue;
      const { kind, value, min, max, designValue } = def;
      out[name] =
        kind === 'object'
          ? read(def['fields'])
          : kind === 'value'
            ? (value as Value)
            : ((designValue as Value | undefined) ??
              ((typeof min === 'number' ? min : 0) + (typeof max === 'number' ? max : 1)) / 2);
    }
    return out;
  };
  const data: Tree = {};
  for (const doc of snapshot.listDocs('data')) {
    const name = str(doc.data['name']);
    if (name !== undefined) data[name] = read(doc.data['fields']);
  }
  return data;
}

function withValue(tree: Tree, path: readonly string[], value: Value): Tree {
  const [head, ...rest] = path;
  if (head === undefined) return tree;
  const child = tree[head];
  return {
    ...tree,
    [head]:
      rest.length === 0
        ? value
        : withValue(isJsonObject(child) ? (child as Tree) : {}, rest, value),
  };
}

const assigned = (data: Tree, values: Assignments): Tree =>
  [...values].reduce((t, [path, v]) => withValue(t, path.split('.').slice(1), v), data);

/** Undefined: it reads something that is not data, such as a param or the time. */
function valueOf(source: string, data: Tree): Value | undefined {
  const compiled = compile(source);
  if (!compiled.ok) return undefined;
  const result = evaluate(compiled.expr, {
    root: (name) => (name === 'data' ? data : undefined),
    translate: (key) => key,
    locale: 'en-US',
    random: () => 0.5,
  });
  return result.ok ? result.value : undefined;
}

// ---- finding values that make a rule true ------------------------------------------------------------

interface Finder {
  /** The text of the rule. */
  source: string;
  ranges: ReadonlyMap<string, ClientDemoNumber>;
  /** The field runs by itself: what it is at the start says nothing of a moment later. */
  runs(path: string): boolean;
}

const rounded = (value: number, step: number): number => {
  const at = Math.round(value / step) * step;
  return Number(at.toFixed(6));
};

/** A value of `range` clearly above or below `limit`; null: there is none. */
function beyond(range: ClientDemoNumber, limit: number, above: boolean): number | null {
  const step = range.step ?? 1;
  const by = Math.max(step, (range.max - range.min) * 0.05);
  const at = rounded(Math.min(range.max, Math.max(range.min, limit + (above ? by : -by))), step);
  return (above ? at > limit : at < limit) ? at : null;
}

/** Values that make `node` true in `data`, or null. */
function solve(node: ExprNode, data: Tree, f: Finder): Assignments | null {
  const text = (n: ExprNode): string => f.source.slice(n.start, n.end);
  const holds = (values: Assignments): boolean => {
    const v = valueOf(text(node), assigned(data, values));
    return v !== undefined && isTruthy(v);
  };
  const first = (candidates: Iterable<Assignments>): Assignments | null => {
    for (const c of candidates) if (holds(c)) return c;
    return null;
  };
  let moves = false;
  visitExpr(node, (n) => {
    const path = n.type === 'Member' ? pathOf(n) : null;
    if (path !== null && f.runs(path)) moves = true;
  });
  if (!moves && holds(new Map())) return new Map();
  if (node.type === 'Member' || node.type === 'Unary') {
    const yes = node.type === 'Member';
    const path = pathOf(yes ? node : node.operand);
    if (path === null) return null;
    // A number is a yes when it is not 0.
    const range = f.ranges.get(path);
    return first([new Map([[path, range === undefined ? yes : yes ? range.max : 0]])]);
  }
  if (node.type !== 'Binary') return null;
  if (node.operator === '&&') {
    const left = solve(node.left, data, f);
    const right = left && solve(node.right, assigned(data, left), f);
    return left && right ? first([new Map([...left, ...right])]) : null;
  }
  if (node.operator === '||') return solve(node.left, data, f) ?? solve(node.right, data, f);
  if (!/^(==|<|<=|>|>=)$/.test(node.operator)) return null;
  const candidates: Assignments[] = [];
  for (const [side, other, above] of [
    [node.left, node.right, node.operator.startsWith('>')],
    [node.right, node.left, node.operator.startsWith('<')],
  ] as const) {
    const limit = valueOf(text(other), data);
    if (limit === undefined || limit === null || typeof limit === 'object') continue;
    if (node.operator === '==') {
      const path = pathOf(side);
      if (path !== null) candidates.push(new Map([[path, limit]]));
    } else if (typeof limit === 'number') {
      visitExpr(side, (n) => {
        const range = f.ranges.get(pathOf(n) ?? '');
        const value = range && beyond(range, limit, above);
        if (range && typeof value === 'number') candidates.push(new Map([[range.path, value]]));
      });
    }
  }
  // Rather the speed than the limit it is compared with.
  const runs = (c: Assignments): number => Number([...c.keys()].some((path) => f.runs(path)));
  return first(candidates.sort((a, b) => runs(b) - runs(a)));
}

// ---- suggestions ----------------------------------------------------------------------------------------

/** "Fuel: low"; a state that only says yes takes the name of the value. */
function caseName(group: string, state: string, named: string | undefined): string {
  const short = /^[A-Z0-9]{1,3}$/.test(state) ? state : titled(state).toLowerCase();
  return /^(yes|on|active|true|set)$/i.test(state) && named !== undefined
    ? `${named}: ${titled(group).toLowerCase()}`
    : `${titled(group)}: ${short}`;
}

/** `values` in all that the fields that run by themselves may be meanwhile: low, middle and high. */
function moments(data: Tree, values: Assignments, running: readonly ClientDemoNumber[]): Tree[] {
  const free = running.filter((r) => !values.has(r.path));
  return [0, 0.5, 1].map((k) =>
    assigned(
      assigned(data, new Map(free.map((r) => [r.path, r.min + (r.max - r.min) * k]))),
      values,
    ),
  );
}

/** The states of `docs` that values can bring about. */
function stateCases(
  snapshot: ProjectSnapshot,
  docs: readonly Doc[],
  controls: readonly ClientDemoControl[],
): ClientDemoCase[] {
  const data = startData(snapshot);
  const byPath = new Map(controls.flatMap((c) => ('path' in c ? [[c.path as string, c]] : [])));
  const ranges = new Map(
    controls.flatMap((c) => (c.kind === 'number' ? [[c.path as string, c] as const] : [])),
  );
  const kinds = new Map([...ranges.keys()].map((path) => [path, fieldKind(snapshot, path)]));
  const runs = (path: string): boolean => (kinds.get(path) ?? 'value') !== 'value';
  const running = [...ranges.values()].filter((r) => runs(r.path));
  const out: ClientDemoCase[] = [];
  const seen = new Set<string>();
  const ids = new Set<string>();
  for (const doc of docs) {
    const groups = doc.data['stateGroups'];
    for (const g of Array.isArray(groups) ? groups : []) {
      if (!isJsonObject(g) || !Array.isArray(g['auto'])) continue;
      const rules = g['auto'].filter(isJsonObject);
      rules.forEach((rule, i) => {
        const [source, state, group] = [str(rule['when']), str(rule['state']), str(g['name'])];
        if (source === undefined || state === undefined || group === undefined) return;
        const ast = astOf(source);
        const values = ast === null ? null : solve(ast, data, { source, ranges, runs });
        // Nothing to set: it is so from the start.
        if (values === null || values.size === 0) return;
        // It has to stay so while other values run, and an earlier rule that is true would win.
        const stays = moments(data, values, running).every((then) => {
          const now = valueOf(source, then);
          const before = rules.slice(0, i).map((r) => valueOf(str(r['when']) ?? '', then));
          return (
            now !== undefined &&
            isTruthy(now) &&
            before.every((v) => v !== undefined && !isTruthy(v))
          );
        });
        if (!stays) return;
        const set = [...values].map(([path]) => byPath.get(path));
        // Each value has to be one of the demo, and one switch or choice is its own button.
        if (set.some((c) => c === undefined)) return;
        if (set.length === 1 && set[0]?.kind !== 'number') return;
        if (/^[a-z]?\d+$/i.test(state)) return;
        const key = JSON.stringify([...values].sort());
        if (seen.has(key)) return;
        seen.add(key);
        let id = `${group}_${state}`.replace(/[^A-Za-z0-9_]/g, '');
        while (ids.has(id)) id += '_';
        ids.add(id);
        out.push({
          kind: 'case',
          id,
          name: caseName(group, state, set[0]?.name),
          steps: [...values].map(([path, value]) => ({ do: 'set', path, value })),
        });
      });
    }
  }
  return out;
}

/** The last part of the path of a speed of the car, not of a fan or a wiper. */
const SPEED =
  /^(vehicle|veh|v|car|road|cycle|drive|ground|current|actual)?_?speed(_?(kmh|kph|mph))?$|^(kmh|kph|mph)$/i;
/** A speed that goes no further is not one of a car. */
const SLOWEST_DIAL = 60;

/** P, a moment for the welcome, D, and up to speed. */
function driveOff(
  snapshot: ProjectSnapshot,
  suggested: readonly { control: ClientDemoControl; likely: boolean }[],
): ClientDemoCase | null {
  const gear = suggested
    .map((s) => s.control)
    .find(
      (c) => c.kind === 'choice' && ['P', 'D'].every((v) => c.options.some((o) => o.value === v)),
    );
  // All of them: a design may show another one in each of its modes.
  const speeds = suggested.flatMap(({ control: c, likely }) =>
    c.kind === 'number' &&
    SPEED.test(c.path.slice(c.path.lastIndexOf('.') + 1)) &&
    // A range that is only a guess says nothing of how fast it goes.
    !(likely && c.max < SLOWEST_DIAL)
      ? [c]
      : [],
  );
  if (gear?.kind !== 'choice' || speeds.length === 0) return null;
  const to = Math.min(100, rounded(Math.max(...speeds.map((s) => s.max)) * 0.75, 10));
  const simulated = speeds.filter((s) => fieldKind(snapshot, s.path) !== 'value');
  const set = (path: string, value: string | number | null, rest: object = {}): ClientDemoStep => ({
    do: 'set',
    path,
    value,
    ...rest,
  });
  return {
    kind: 'case',
    id: 'driveOff',
    name: 'Start and drive off',
    fresh: true,
    steps: [
      set(gear.path, 'P'),
      ...speeds.map((s) => set(s.path, 0)),
      { do: 'wait', ms: 3000 },
      set(gear.path, 'D'),
      { do: 'wait', ms: 1000 },
      ...speeds.map((s, i) =>
        set(s.path, to, { overMs: 6000, ...(i < speeds.length - 1 ? { along: true } : {}) }),
      ),
      ...(simulated.length > 0
        ? [{ do: 'wait' as const, ms: 2000 }, ...simulated.map((s) => set(s.path, null))]
        : []),
    ],
  };
}

function fieldKind(snapshot: ProjectSnapshot, path: string): unknown {
  const [, source, ...rest] = path.split('.');
  let kind: unknown;
  const doc = snapshot.listDocs('data').find((d) => d.data['name'] === source);
  walkDataFields(doc?.data['fields'], (field, def: JsonObject) => {
    if (field === rest.join('.')) kind = def['kind'];
  });
  return kind;
}

/** The use cases a project could show, as seen from `docs`. */
export function suggestCases(
  snapshot: ProjectSnapshot,
  docs: readonly Doc[],
  suggested: readonly { control: ClientDemoControl; likely: boolean }[],
): { control: ClientDemoCase; likely: boolean }[] {
  const drive = driveOff(snapshot, suggested);
  const states = stateCases(
    snapshot,
    docs,
    suggested.map((s) => s.control),
  );
  return [
    ...(drive === null ? [] : [{ control: drive, likely: true }]),
    ...states.map((control, i) => ({ control, likely: i < LIKELY_STATES })),
  ];
}
