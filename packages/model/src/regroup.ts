/**
 * What 2D nodes need to stay where they are when they get another parent: grouped, ungrouped or
 * made a component (07 § 7.3). `x` and `y` count from the parent, so all that writes them moves
 * along: the node's own values, what states and animations record, and `setProperty` actions.
 *
 * In a stack or grid the parent decides where a node is, and a size of `fill` depends on it
 * everywhere. For these the caller, who knows the layout, passes measured boxes.
 */
import { parse } from '@hmicraft/expr';
import { getPropDefault } from '@hmicraft/schema';

import { setAt } from './draft-utils';
import { cloneJson, isJsonObject, isPathPrefix, type JsonPath } from './json';
import { childrenOf, findNode, type NodePath } from './tree';
import type { JsonObject, JsonValue } from './types';

/** A box in the parent's coordinate space. */
export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The cells of a grid that a child is in: lines from 1, and where the first of them starts. */
export interface Cells {
  column: number;
  columnSpan: number;
  row: number;
  rowSpan: number;
  x: number;
  y: number;
}

/**
 * Measured boxes by node id, without what a state or an animation adds to a node's place. Those
 * of nodes that a grid places come with their cells.
 */
export type Boxes = Readonly<Record<string, Bounds & { readonly cells?: Cells }>>;

type Pos = 'x' | 'y';
type Size = 'width' | 'height';
type Values = Record<string, JsonValue | undefined>;

const AXES = [
  { pos: 'x', size: 'width', constraint: 'constraintH', line: 'gridColumn', track: 'column' },
  { pos: 'y', size: 'height', constraint: 'constraintV', line: 'gridRow', track: 'row' },
] as const;

/** Constraints that change a node's size with its parent's (05 § 5.4.1). */
const STRETCH: ReadonlySet<unknown> = new Set(['leftRight', 'topBottom', 'scale']);

type Axis = (typeof AXES)[number];

const px = (v: number): number => Math.round(v * 100) / 100;
const idOf = (node: JsonObject): string => String(node['id']);

/** A prop as it is stored, or its default. */
function valueOf(node: JsonObject, prop: string): JsonValue {
  const props = node['props'];
  return isJsonObject(props) && Object.hasOwn(props, prop)
    ? (props[prop] as JsonValue)
    : (getPropDefault(String(node['type']), prop) as JsonValue);
}

/** True for nodes with a content that says how large they are, unlike a rectangle. */
const hasContent = (node: JsonObject): boolean =>
  getPropDefault(String(node['type']), 'width') === 'hug';

const isFlow = (node: JsonObject): boolean =>
  ['stack', 'grid'].includes(valueOf(node, 'layout') as string);

/** True when `parent` decides where `child` is: its own `x` and `y` do nothing. */
export const inFlow = (parent: JsonObject, child: JsonObject): boolean =>
  isFlow(parent) && valueOf(child, 'ignoreLayout') !== true;

/** True for the axis across a stack, where children that fill all take its full size. */
const isAcross = (parent: JsonObject, size: Size): boolean =>
  valueOf(parent, 'layout') === 'stack' &&
  size === (valueOf(parent, 'direction') === 'row' ? 'height' : 'width');

/** How a child lies across its stack, or in its cell of a grid, where `auto` stretches it. */
function alignmentOf(parent: JsonObject, child: JsonObject): JsonValue {
  const self = valueOf(child, 'alignSelf');
  if (self !== 'auto') return self;
  return valueOf(parent, 'layout') === 'grid' ? 'stretch' : valueOf(parent, 'alignItems');
}

/** What keeps a size that a stack gave: without these the stack leaves it alone. */
const FIXED: Values = { grow: 0, shrink: 0 };

/** True when the size of a child in a stack or grid can be another one than its own says. */
function sizedByFlow(parent: JsonObject, child: JsonObject, size: Size): boolean {
  const own = valueOf(child, size);
  if (own !== 'hug') return own === 'fill' || typeof own === 'number';
  if (valueOf(parent, 'layout') === 'stack' && !isAcross(parent, size))
    return valueOf(child, 'grow') !== 0;
  return alignmentOf(parent, child) === 'stretch';
}

/** The `alignSelf` that puts a container of these nodes where they were. */
function commonAlignment(parent: JsonObject, nodes: readonly JsonObject[]): JsonValue {
  const self = valueOf(nodes[0] as JsonObject, 'alignSelf');
  if (nodes.every((n) => valueOf(n, 'alignSelf') === self)) return self;
  const [side, ...others] = new Set(nodes.map((n) => alignmentOf(parent, n)));
  if (others.length === 0) return side as JsonValue;
  // Together they begin where one does that is at the start. Without one, they end at the end.
  return [side, ...others].some((s) => s === 'start' || s === 'stretch') ? 'start' : 'end';
}

/**
 * Where the area starts that nodes from several cells of a grid take. Their container fills it,
 * because each of them is aligned in a cell of its own. Null when they are not in several cells.
 */
function areaOf(nodes: readonly JsonObject[], boxes: Boxes): Readonly<Record<Pos, number>> | null {
  const [first, ...others] = nodes.flatMap((n) => boxes[idOf(n)]?.cells ?? []);
  if (first === undefined) return null;
  const same = (c: Cells): boolean =>
    AXES.every(
      (a) => c[a.track] === first[a.track] && c[`${a.track}Span`] === first[`${a.track}Span`],
    );
  if (others.every(same)) return null;
  const all = [first, ...others];
  return { x: Math.min(...all.map((c) => c.x)), y: Math.min(...all.map((c) => c.y)) };
}

/** What gives a container the cells of its nodes in a grid. */
function cellsFor(nodes: readonly JsonObject[], boxes: Boxes): JsonObject {
  const slot: JsonObject = {};
  for (const { line, track } of AXES) {
    const own = nodes.map((n) => [valueOf(n, line), Number(valueOf(n, `${line}Span`))] as const);
    const given = own.every((c): c is [number, number] => typeof c[0] === 'number');
    const cells = given
      ? own
      : nodes.flatMap((n): [number, number][] => {
          const c = boxes[idOf(n)]?.cells;
          return c === undefined ? [] : [[c[track], c[`${track}Span`]]];
        });
    if (cells.length === 0) continue;
    const first = Math.min(...cells.map(([at]) => at));
    const span = Math.max(...cells.map(([at, n]) => at + n)) - first;
    if (given) slot[line] = first;
    if (span > 1) slot[`${line}Span`] = span;
  }
  return slot;
}

/** The node with other props. A new value that equals its default is left out. */
export function withValues(node: JsonObject, values: Values): JsonObject {
  const props: JsonObject = { ...(isJsonObject(node['props']) ? node['props'] : {}) };
  for (const [prop, v] of Object.entries(values)) {
    if (v === props[prop]) continue;
    if (v === undefined || v === getPropDefault(String(node['type']), prop)) delete props[prop];
    else props[prop] = v;
  }
  const { props: _, ...rest } = node;
  return Object.keys(props).length === 0 ? rest : { ...rest, props };
}

// ---- positions that move -----------------------------------------------------------------------

/** An expression as a part of a sum. */
function term(source: string): string {
  const parsed = parse(source);
  const whole = parsed.ok && ['Identifier', 'Member', 'Index', 'Call'].includes(parsed.ast.type);
  return whole ? source : `(${source})`;
}

/**
 * The sum of two positions. A binding goes on following its data, with the other one added.
 * Undefined when that cannot be said: one of them is a token.
 */
function plus(a: JsonValue, b: JsonValue): JsonValue | undefined {
  if (typeof a === 'number' && typeof b === 'number') return px(a + b);
  if (a === 0) return b;
  if (b === 0) return a;
  if (typeof a === 'number') return plus(b, a);
  if (!isJsonObject(a) || typeof a['$bind'] !== 'string') return undefined;
  const other = typeof b === 'number' ? b : isJsonObject(b) ? b['$bind'] : undefined;
  if (typeof other !== 'number' && typeof other !== 'string') return undefined;
  const added =
    typeof other === 'string' ? `+ ${term(other)}` : other < 0 ? `- ${-other}` : `+ ${other}`;
  const sum: JsonObject = { ...a, $bind: `${term(a['$bind'])} ${added}` };
  const [f, g] = [a['fallback'], typeof b === 'number' ? b : (b as JsonObject)['fallback']];
  if (typeof f === 'number' && typeof g === 'number') sum['fallback'] = px(f + g);
  else delete sum['fallback'];
  return sum;
}

/** A place in a document, other than the node itself, that writes a node's `x` or `y`. */
interface Write {
  readonly id: string;
  readonly pos: Pos;
  readonly path: JsonPath;
  readonly value: JsonValue;
}

/** State overrides, keys of animations and `setProperty` actions that place the given nodes. */
function writesOf(data: JsonObject, ids: ReadonlySet<string>): Write[] {
  const out: Write[] = [];
  const visit = (v: JsonValue, path: JsonPath): void => {
    if (Array.isArray(v)) v.forEach((x, i) => visit(x, [...path, i]));
    if (!isJsonObject(v)) return;
    const { target: id, prop: pos, keys } = v;
    if (typeof id === 'string' && ids.has(id) && (pos === 'x' || pos === 'y')) {
      if (v['value'] !== undefined)
        out.push({ id, pos, path: [...path, 'value'], value: v['value'] });
      if (Array.isArray(keys))
        keys.forEach((k, i) => {
          if (isJsonObject(k) && k['v'] !== undefined)
            out.push({ id, pos, path: [...path, 'keys', i, 'v'], value: k['v'] });
        });
    }
    for (const [k, x] of Object.entries(v))
      if (typeof x === 'object' && x !== null) visit(x, [...path, k]);
  };
  visit(data, []);
  return out;
}

/** By how much nodes move, by id. */
type Moves = Map<string, Partial<Record<Pos, JsonValue>>>;

/** A value of a document that changes. */
export interface ValueEdit {
  readonly path: JsonPath;
  readonly value: JsonValue;
}

function editsFor(writes: readonly Write[], moves: Moves): ValueEdit[] {
  return writes.flatMap(({ id, pos, path, value }) => {
    const moved = plus(value, moves.get(id)?.[pos] ?? 0);
    return moved === undefined || moved === value ? [] : [{ path, value: moved }];
  });
}

/**
 * A node that gets the size which the layout had given it, `to`, as its own in place of `from`.
 * The constraints inside had placed its content for that size (05 § 5.4.1) and now find nothing
 * to do, so what they did is written down.
 */
function settled(node: JsonObject, axis: Axis, from: number, to: number, moves: Moves): JsonObject {
  const kids = childrenOf(node);
  const by = to - from;
  if (by === 0 || kids.length === 0) return node;
  const { pos, size, constraint } = axis;
  const children = kids.map((kid): JsonObject => {
    if (inFlow(node, kid)) return kid;
    const [at, own, rule] = [valueOf(kid, pos), valueOf(kid, size), valueOf(kid, constraint)];
    if (own === 'fill') return settled(kid, axis, from, to, moves);
    const scale = rule === 'scale' && from !== 0 ? to / from : 1;
    const values: Values = {};
    const shift = rule === 'center' ? by / 2 : rule === 'right' || rule === 'bottom' ? by : 0;
    if (shift !== 0) {
      values[pos] = plus(at, px(shift)) ?? at;
      const id = idOf(kid);
      moves.set(id, { ...moves.get(id), [pos]: px(shift) });
    } else if (typeof at === 'number') values[pos] = px(at * scale);
    if (typeof own !== 'number') return withValues(kid, values);
    const now = px(own * scale + (scale === 1 && STRETCH.has(rule) ? by : 0));
    return withValues(settled(kid, axis, own, now, moves), { ...values, [size]: now });
  });
  return { ...node, children };
}

/** A node of the document at `path`, with the edits that lie inside it. */
export function withEdits(
  node: JsonObject,
  path: NodePath,
  edits: readonly ValueEdit[],
): JsonObject {
  const own = edits.filter((e) => isPathPrefix(path, e.path));
  if (own.length === 0) return node;
  const copy = cloneJson(node);
  for (const e of own) setAt(copy, e.path.slice(path.length), e.value);
  return copy;
}

/** Nodes with the values for their new parent, and what changes with them in the document. */
export interface Regrouped {
  readonly nodes: readonly JsonObject[];
  /** Recorded positions and actions that move along. Paths are those of the document before. */
  readonly edits: readonly ValueEdit[];
  /** Nodes that a stack or grid placed: what is recorded for their `x` and `y` did nothing. */
  readonly placed: ReadonlySet<string>;
}

const noBoxes = (): Error => new Error('Where these nodes are depends on the layout: pass boxes');

// ---- into a container --------------------------------------------------------------------------

/** Nodes of one parent for a container of their own: a group, or the root of a component. */
export interface Packed extends Regrouped {
  /** What puts the container where the nodes were, on every screen size. */
  readonly props: JsonObject;
  /** The size of all nodes together. */
  size(): { width: number; height: number };
}

/**
 * The size of a parent that its children's numbers are meant for (05 § 5.4.1): null when it is
 * not written down, undefined when the parent has none because it hugs its children.
 */
function referenceSize(
  data: JsonObject,
  parent: JsonObject,
  axis: 0 | 1,
): number | null | undefined {
  const design = data['designSize'];
  const own =
    parent === data['root'] && data['format'] === 'hmicraft.screen'
      ? Array.isArray(design) && design[axis]
      : valueOf(parent, AXES[axis].size);
  return own === 'hug' ? undefined : typeof own === 'number' ? own : null;
}

/** True when a node is as large as its content on an axis, so that all in it counts there. */
function sizedByContent(data: JsonObject, node: JsonObject, axis: 0 | 1): boolean {
  if (node === data['root'] && data['format'] === 'hmicraft.screen') return false;
  const own = valueOf(node, AXES[axis].size);
  if (own !== 'fill') return own === 'hug';
  const parent = findNode(data, idOf(node))?.parent;
  if (parent === undefined || !inFlow(parent, node)) return false;
  return valueOf(parent, 'layout') === 'grid' || sizedByContent(data, parent, axis);
}

/**
 * Packs children of `parent`. Their container starts at the first of them; but on an axis where
 * the place of one is not a plain number, at the parent's edge: bindings and tokens stay whole.
 * A container that `arranges` its children itself has no use for their places.
 */
export function pack(
  data: JsonObject,
  parent: JsonObject,
  nodes: readonly JsonObject[],
  boxes?: Boxes,
  arranges = false,
): Packed {
  // Next to nodes that a stack or grid places, others hang over: they take no room there. Nor do
  // hidden ones, which have no box.
  const inIt = nodes.filter((n) => inFlow(parent, n));
  const seen = inIt.filter((n) => boxes === undefined || boxes[idOf(n)] !== undefined);
  const placed = seen.length > 0 || inIt.length === nodes.length ? inIt : [];
  const flow = placed.length > 0;
  const counted = flow ? seen : nodes;
  const area = flow ? areaOf(seen, boxes ?? {}) : null;
  const props: JsonObject = !flow && isFlow(parent) ? { ignoreLayout: true } : {};
  if (flow) {
    const side = area === null ? commonAlignment(parent, placed) : 'auto';
    if (side !== 'auto') props['alignSelf'] = side;
    if (valueOf(parent, 'layout') === 'grid') Object.assign(props, cellsFor(placed, boxes ?? {}));
  }
  const values = nodes.map((): Values => ({}));
  const moves: Moves = new Map();
  const writes = writesOf(data, new Set(nodes.map(idOf)));

  const inner = [...nodes];

  const extent = ([0, 1] as const).map((axis) => {
    const { pos, size, constraint } = AXES[axis];
    const fills = (n: JsonObject): boolean => valueOf(n, size) === 'fill';
    /** A side of a node's box. Undefined for a hidden node, which the layout leaves out. */
    const measured = (n: JsonObject, side: Pos | Size): number | undefined => {
      const own = flow && side === pos ? undefined : valueOf(n, side);
      const v = boxes?.[idOf(n)]?.[side] ?? (typeof own === 'number' ? own : undefined);
      if (v === undefined && boxes === undefined) throw noBoxes();
      return v;
    };
    // In a stack or grid constraints do nothing. A shared one goes over to the container.
    const rule = valueOf(nodes[0] as JsonObject, constraint);
    const alike = flow || nodes.every((n) => valueOf(n, constraint) === rule);
    const places = nodes.map((n) => {
      if (flow || !alike) return measured(n, pos);
      const own = fills(n) ? 0 : valueOf(n, pos);
      return arranges && typeof own !== 'number' ? measured(n, pos) : own;
    });

    // Around a node that fills the parent the container fills it too: nothing changes inside. But
    // a parent that is as large as its content must find the same in it as before. A group leaves
    // out what fills it. A stack does not, and measures the content of that too.
    const reference = referenceSize(data, parent, axis);
    const counts = (flow || !isFlow(parent)) && sizedByContent(data, parent, axis);
    const same = flow
      ? placed.length === nodes.length && !counted.some((n) => fills(n) && hasContent(n))
      : counted.every(fills);
    const whole = counted.some(fills) && (!flow || isAcross(parent, size)) && (!counts || same);
    const held =
      !flow &&
      (whole ||
        (!arranges &&
          (places.some((p) => p !== undefined && typeof p !== 'number') ||
            writes.some((w) => w.pos === pos && typeof w.value !== 'number'))));
    const first = whole ? counted.filter(fills) : counted;
    const known = first.flatMap((n) => {
      const at = places[nodes.indexOf(n)];
      return typeof at === 'number' ? [at] : [];
    });
    const from = held || known.length === 0 ? 0 : (area?.[pos] ?? Math.min(...known));

    nodes.forEach((n, i) => {
      const set = values[i] as Values;
      if (flow) set[constraint] = getPropDefault('group', constraint) as JsonValue;
      // What hangs over a stack fills all of it, not only the room of the container.
      if (whole && (held || (fills(n) && (!flow || placed.includes(n))))) return;
      const sized = flow
        ? sizedByFlow(parent, n, size)
        : fills(n) || (!alike && STRETCH.has(valueOf(n, constraint)));
      const box = sized ? measured(n, size) : undefined;
      if (box !== undefined) {
        Object.assign(set, FIXED, { [size]: px(box) });
        const before = valueOf(n, size);
        if (typeof before === 'number')
          inner[i] = settled(inner[i] as JsonObject, AXES[axis], before, px(box), moves);
      }
      if (held && !fills(n)) return;
      const at = places[i];
      const own = valueOf(n, pos);
      set[pos] = typeof at === 'number' ? px(at - from) : 0;
      if (!flow && typeof at === 'number' && typeof own === 'number')
        moves.set(idOf(n), { ...moves.get(idOf(n)), [pos]: px(at - from - own) });
    });

    const length = (): number => {
      if (whole && held && typeof reference === 'number') return reference;
      const ends = counted.map((n) => {
        const [at, own] = [places[nodes.indexOf(n)], valueOf(n, size)];
        const start = typeof at === 'number' ? at : measured(n, pos);
        // A size that follows the parent's says what it is at the reference size.
        const plain = !flow && alike && STRETCH.has(rule) && typeof own === 'number';
        return (start ?? from) + (plain ? own : (measured(n, size) ?? 0));
      });
      return px(Math.max(from, ...ends) - from);
    };
    if (whole) props[size] = 'fill';
    else if (flow) {
      if (placed.length < nodes.length) props[size] = length();
    } else {
      if (from !== 0) props[pos] = px(from);
      if (alike && !(arranges && STRETCH.has(rule))) {
        if (rule !== getPropDefault('group', constraint)) props[constraint] = rule;
        if (STRETCH.has(rule)) props[size] = length();
      }
    }
    return length;
  });
  const [width, height] = extent as [() => number, () => number];
  return {
    nodes: inner.map((n, i) => withValues(n, values[i] as Values)),
    props,
    size: () => ({ width: width(), height: height() }),
    edits: editsFor(writesOf(data, new Set(moves.keys())), moves),
    placed: new Set(placed.map(idOf)),
  };
}

// ---- out of a group ----------------------------------------------------------------------------

/** A 2D group that is dissolved, and its parent. */
export interface Dissolved {
  readonly parent: JsonObject;
  readonly group: JsonObject;
}

/**
 * Takes the children out of groups. `nodes` holds them for each group, with the values for its
 * parent; `inner` names the groups inside that are dissolved too.
 */
export function unpack(
  data: JsonObject,
  groups: readonly Dissolved[],
  inner: ReadonlySet<string>,
  boxes?: Boxes,
): Omit<Regrouped, 'nodes'> & { readonly nodes: readonly (readonly JsonObject[])[] } {
  const moves: Moves = new Map();
  const placed = new Set<string>();
  // Boxes of nodes in the space that they have reached, on the way out of nested groups.
  const reached = new Map(Object.entries(boxes ?? {}));
  /** A side of a box; hidden nodes have none. */
  const measured = (id: string, side: Pos | Size): number | undefined => {
    if (boxes === undefined) throw noBoxes();
    return reached.get(id)?.[side];
  };

  const free = (parent: JsonObject, group: JsonObject, node: JsonObject): JsonObject => {
    const [id, from] = [idOf(node), idOf(group)];
    const flows = inFlow(parent, group);
    const wasPlaced = inFlow(group, node);
    if (wasPlaced) placed.add(id);
    const values: Values = {};
    let inside = node;
    if (isFlow(parent) && !flows) values['ignoreLayout'] = true;
    for (const axis of AXES) {
      const { pos, size, constraint } = axis;
      const fills = valueOf(node, size) === 'fill';
      const outer = valueOf(group, size);
      const all = outer === 'fill';
      if (wasPlaced ? sizedByFlow(group, node, size) : fills) {
        // Both fill: then the node goes on filling, now the new parent.
        const same = !wasPlaced || (fills && measured(id, size) === measured(from, size));
        if (fills && all && same && (!flows || isAcross(parent, size))) continue;
        const plain = boxes === undefined && !wasPlaced && typeof outer === 'number';
        const box = plain ? outer : measured(id, size);
        if (box !== undefined) {
          Object.assign(values, wasPlaced && FIXED, { [size]: px(box) });
          const own = valueOf(node, size);
          if (typeof own === 'number') inside = settled(inside, axis, own, px(box), moves);
        }
      }
      if (flows && valueOf(node, 'ignoreLayout') !== true) continue; // the parent places it

      let by = flows ? (measured(from, pos) ?? 0) : all ? 0 : valueOf(group, pos);
      if (plus(by, 1) === undefined) by = measured(from, pos) ?? 0;
      const at = wasPlaced ? (measured(id, pos) ?? 0) : fills ? 0 : valueOf(node, pos);
      values[pos] = plus(at, by) ?? px((measured(from, pos) ?? 0) + (measured(id, pos) ?? 0));
      if (!wasPlaced)
        moves.set(id, { ...moves.get(id), [pos]: plus(moves.get(id)?.[pos] ?? 0, by) ?? by });

      // In a group whose size follows its parent's the node's own constraint worked. In others
      // only the group's did.
      const start = getPropDefault('group', constraint) as JsonValue;
      const own = wasPlaced || outer === 'hug' ? start : valueOf(node, constraint);
      const rule = valueOf(group, constraint);
      const passed = !flows && !all && (fills || !STRETCH.has(rule));
      values[constraint] = passed ? rule : own;
    }
    const [box, around] = [reached.get(id), reached.get(from)];
    if (box && around) reached.set(id, { ...box, x: around.x + box.x, y: around.y + box.y });
    return withValues(inside, values);
  };
  const dissolve = ({ parent, group }: Dissolved): JsonObject[] =>
    childrenOf(group)
      .flatMap((c) => (inner.has(idOf(c)) ? dissolve({ parent: group, group: c }) : [c]))
      .map((node) => free(parent, group, node));

  const nodes = groups.map(dissolve);
  return { nodes, edits: editsFor(writesOf(data, new Set(moves.keys())), moves), placed };
}
