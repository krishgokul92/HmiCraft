/**
 * Spike 2: yoga-layout with ~2,000 nodes. Shared by the browser page and the Node script.
 *
 * Tree shaped like an HMI list screen: root column → 100 rows (stack, row direction) → each row:
 * icon (fixed), label (text), spacer (fill), chip group (stack, wrap) → 15 chips (text, hug).
 * Total 2,001 nodes. In the `measured` variant the 1,600 text nodes use measure functions
 * (a JS callback per measurement); otherwise they have fixed sizes.
 */
import Yoga, {
  Align,
  Direction,
  Edge,
  FlexDirection,
  Gutter,
  Justify,
  type Node,
  Wrap,
} from 'yoga-layout';

import { r3, stats, type Stats } from './bench';

const ROWS = 100;
const CHIPS = 15;

interface Built {
  root: Node;
  /** Our own child lists, as runtime-core would keep them (avoids `getChild` wrappers). */
  kids: Map<Node, Node[]>;
  labels: Node[];
  texts: Map<Node, string>;
  nodeCount: number;
  measureCalls: { n: number };
}

/** Synthetic text metrics (like `NullRenderBackend`): 0.55 em per character, 1.2 em lines. */
function textMeasure(built: Built, node: Node, fontSize: number) {
  return (width: number, widthMode: number) => {
    built.measureCalls.n++;
    const text = built.texts.get(node) ?? '';
    const natural = text.length * fontSize * 0.55;
    const w = widthMode === 0 /* Undefined */ ? natural : Math.min(natural, width);
    const lines = Math.max(1, Math.ceil(natural / Math.max(1, w)));
    return { width: w, height: lines * fontSize * 1.2 };
  };
}

function setText(
  built: Built,
  node: Node,
  text: string,
  fontSize: number,
  measured: boolean,
): void {
  built.texts.set(node, text);
  if (measured) {
    node.markDirty();
  } else {
    node.setWidth(text.length * fontSize * 0.55);
    node.setHeight(fontSize * 1.2);
  }
}

function build(measured: boolean): Built {
  const config = Yoga.Config.create();
  config.setPointScaleFactor(1);
  const root = Yoga.Node.create(config);
  const built: Built = {
    root,
    kids: new Map(),
    labels: [],
    texts: new Map(),
    nodeCount: 1,
    measureCalls: { n: 0 },
  };
  const add = (parent: Node, child: Node) => {
    const list = built.kids.get(parent) ?? [];
    parent.insertChild(child, list.length);
    list.push(child);
    built.kids.set(parent, list);
  };
  const textNode = (text: string, fontSize: number): Node => {
    const n = Yoga.Node.create(config);
    built.texts.set(n, text);
    if (measured) n.setMeasureFunc(textMeasure(built, n, fontSize));
    else setText(built, n, text, fontSize, false);
    return n;
  };
  root.setFlexDirection(FlexDirection.Column);
  root.setPadding(Edge.All, 24);
  root.setGap(Gutter.Row, 8);
  for (let r = 0; r < ROWS; r++) {
    const row = Yoga.Node.create(config);
    row.setFlexDirection(FlexDirection.Row);
    row.setAlignItems(Align.Center);
    row.setPadding(Edge.Horizontal, 16);
    row.setPadding(Edge.Vertical, 8);
    row.setGap(Gutter.Column, 12);
    add(root, row);

    const icon = Yoga.Node.create(config);
    icon.setWidth(48);
    icon.setHeight(48);
    const label = textNode(`Track title number ${r}`, 24);
    label.setFlexShrink(1);
    const spacer = Yoga.Node.create(config);
    spacer.setFlexGrow(1);
    const chips = Yoga.Node.create(config);
    chips.setFlexDirection(FlexDirection.Row);
    chips.setFlexWrap(Wrap.Wrap);
    chips.setJustifyContent(Justify.FlexEnd);
    chips.setGap(Gutter.All, 6);
    chips.setMaxWidth(900);
    for (let c = 0; c < CHIPS; c++) add(chips, textNode(`chip ${r}.${c}`, 14));
    add(row, icon);
    add(row, label);
    add(row, spacer);
    add(row, chips);
    built.labels.push(label);
    built.nodeCount += 5 + CHIPS;
  }
  return built;
}

/**
 * Reads computed boxes. With `onlyNew`, skips subtrees yoga did not re-lay out. With `kids`,
 * walks our own child lists instead of calling `getChild` (which allocates a wrapper per call).
 */
function readLayouts(root: Node, onlyNew: boolean, kids?: Map<Node, Node[]>): number {
  let count = 0;
  let sum = 0;
  const visit = (n: Node) => {
    if (onlyNew && !n.hasNewLayout()) return;
    sum += n.getComputedLeft() + n.getComputedTop() + n.getComputedWidth() + n.getComputedHeight();
    n.markLayoutSeen();
    count++;
    if (kids) {
      for (const c of kids.get(n) ?? []) visit(c);
    } else {
      const k = n.getChildCount();
      for (let i = 0; i < k; i++) visit(n.getChild(i));
    }
  };
  visit(root);
  if (Number.isNaN(sum)) throw new Error('layout produced NaN');
  return count;
}

export interface YogaResult {
  measured: boolean;
  nodeCount: number;
  textNodes: number;
  buildMs: Stats;
  firstLayoutMs: Stats;
  readAllMs: Stats;
  readAllCachedMs: Stats;
  noChangeLayoutMs: Stats;
  oneTextChangedMs: Stats;
  readChangedMs: Stats;
  readChangedCachedMs: Stats;
  nodesReadAfterTextChange: number;
  rootResizedMs: Stats;
  freeMs: Stats;
  measureCallsPerFullLayout: number;
  measureCallsPerTextChange: number;
}

/** Runs the benchmark `iterations` times. `now` is injected so Node and browsers share code. */
export function runYogaBench(iterations: number, now: () => number, measured: boolean): YogaResult {
  const s = {
    build: [] as number[],
    first: [] as number[],
    readAll: [] as number[],
    readAllCached: [] as number[],
    noChange: [] as number[],
    oneText: [] as number[],
    readChanged: [] as number[],
    readChangedCached: [] as number[],
    resize: [] as number[],
    free: [] as number[],
  };
  let nodeCount = 0;
  let measureFull = 0;
  let measureText = 0;
  let nodesReadAfterText = 0;
  for (let it = 0; it < iterations; it++) {
    let t = now();
    const b = build(measured);
    s.build.push(now() - t);
    nodeCount = b.nodeCount;

    t = now();
    b.root.calculateLayout(1920, 1080, Direction.LTR);
    s.first.push(now() - t);
    measureFull = b.measureCalls.n;

    // What runtime-core does after the first layout: push every box to the backend.
    t = now();
    readLayouts(b.root, false);
    s.readAll.push(now() - t);
    t = now();
    readLayouts(b.root, false, b.kids);
    s.readAllCached.push(now() - t);

    t = now();
    b.root.calculateLayout(1920, 1080, Direction.LTR);
    s.noChange.push(now() - t);

    // A data binding changes one label (e.g. the now-playing title).
    const label = b.labels[it % b.labels.length]!;
    setText(b, label, `A much longer track title that will wrap ${it}`, 24, measured);
    const before = b.measureCalls.n;
    t = now();
    b.root.calculateLayout(1920, 1080, Direction.LTR);
    s.oneText.push(now() - t);
    measureText = b.measureCalls.n - before;

    t = now();
    nodesReadAfterText = readLayouts(b.root, true);
    s.readChanged.push(now() - t);
    // Same change again, read back through cached child lists.
    setText(b, label, `Another long track title that will also wrap ${it}`, 24, measured);
    b.root.calculateLayout(1920, 1080, Direction.LTR);
    t = now();
    readLayouts(b.root, true, b.kids);
    s.readChangedCached.push(now() - t);

    // Device-profile change: everything relayouts.
    t = now();
    b.root.calculateLayout(1280 + (it % 7) * 10, 720, Direction.LTR);
    s.resize.push(now() - t);

    t = now();
    b.root.freeRecursive();
    s.free.push(now() - t);
  }
  return {
    measured,
    nodeCount,
    textNodes: ROWS * (1 + CHIPS),
    buildMs: stats(s.build),
    firstLayoutMs: stats(s.first),
    readAllMs: stats(s.readAll),
    readAllCachedMs: stats(s.readAllCached),
    noChangeLayoutMs: stats(s.noChange),
    oneTextChangedMs: stats(s.oneText),
    readChangedMs: stats(s.readChanged),
    readChangedCachedMs: stats(s.readChangedCached),
    nodesReadAfterTextChange: nodesReadAfterText,
    rootResizedMs: stats(s.resize),
    freeMs: stats(s.free),
    measureCallsPerFullLayout: measureFull,
    measureCallsPerTextChange: measureText,
  };
}

/**
 * Decision thresholds, from the 16.7 ms frame budget: a full relayout (load, device change)
 * may cost a quarter frame; an incremental relayout plus readback must stay under 1 ms.
 */
export const YOGA_BUDGET = { fullLayoutP95Ms: 4, incrementalP95Ms: 1 };

export function yogaVerdict(r: YogaResult): {
  fullLayoutOk: boolean;
  incrementalOk: boolean;
  notes: string[];
} {
  const full = Math.max(r.firstLayoutMs.p95, r.rootResizedMs.p95);
  const inc = r3(r.oneTextChangedMs.p95 + r.readChangedCachedMs.p95);
  return {
    fullLayoutOk: full <= YOGA_BUDGET.fullLayoutP95Ms,
    incrementalOk: inc <= YOGA_BUDGET.incrementalP95Ms,
    notes: [`full layout p95 ${r3(full)} ms`, `incremental layout + cached readback p95 ${inc} ms`],
  };
}

/** Runs both variants (measured text and fixed-size leaves). */
export function runYogaSuite(iterations: number, now: () => number) {
  runYogaBench(5, now, true);
  runYogaBench(5, now, false);
  const measured = runYogaBench(iterations, now, true);
  const fixed = runYogaBench(iterations, now, false);
  return {
    budget: YOGA_BUDGET,
    measured: { verdict: yogaVerdict(measured), ...measured },
    fixedSize: { verdict: yogaVerdict(fixed), ...fixed },
  };
}
