/**
 * What the State map draws (07 § 7.22), from the project's state map: cards, data values and
 * lines for the whole project; frames, rules, states, effects and arrows for one document.
 * Pure: the tab lays these out and draws them.
 */
import type {
  MapData,
  MapDoc,
  MapGroup,
  MapLink,
  MapState,
  MapTrigger,
  Problem,
  StateLink,
  StateMap,
} from '@hmicraft/model';

import { arrowOf } from '@hmicraft/model';

import { actionWords, stateLinkWords } from './describe';

// ---- whole project ----------------------------------------------------------------------------

export interface ProjectRow {
  /** `g:<group key>` or `t:<trigger key>`. */
  id: string;
  group?: MapGroup;
  trigger?: MapTrigger;
}

export interface ProjectCard {
  /** `doc:<docId>`. */
  id: string;
  doc: MapDoc;
  rows: readonly ProjectRow[];
}

export interface ProjectPill {
  /** `data:<path>`. */
  id: string;
  data: MapData;
}

/** A box, or a row of a card. */
export interface Anchor {
  box: string;
  row?: string;
}

export type EdgeKind = 'state' | 'write' | 'read' | 'open';

export interface SceneEdge {
  id: string;
  kind: EdgeKind;
  from: Anchor;
  to: Anchor;
  label: string;
  links: readonly MapLink[];
  /** Every link of the line is an ignored `setState` (automatic group). */
  ignored: boolean;
}

export interface ProjectScene {
  cards: readonly ProjectCard[];
  pills: readonly ProjectPill[];
  edges: readonly SceneEdge[];
}

const docBox = (id: string): string => `doc:${id}`;
const dataBox = (path: string): string => `data:${path}`;
const groupRow = (key: string): string => `g:${key}`;
const triggerRow = (key: string): string => `t:${key}`;

/** "rule 2", "rules 1–4", "rules 1, 3" (1-based). */
export function rulesWords(indexes: readonly number[]): string {
  const n = [...new Set(indexes)].sort((a, b) => a - b).map((i) => i + 1);
  if (n.length === 1) return `rule ${n[0]}`;
  const run = n.every((v, i) => i === 0 || v === n[i - 1]! + 1);
  return run ? `rules ${n[0]}–${n.at(-1)}` : `rules ${n.join(', ')}`;
}

/** The whole project: who sets, writes, opens and reads what. */
export function projectScene(map: StateMap, showAll: boolean): ProjectScene {
  const docs = new Map(map.docs.map((d) => [d.id, d]));
  const visibleDoc = (id: string): boolean => {
    const d = docs.get(id);
    return d !== undefined && (showAll || !d.shared);
  };
  /** Where a trigger's line starts: its group's row for on-enter/exit triggers, else its own. */
  const sourceOf = (key: string): Anchor | undefined => {
    const t = map.triggers.get(key);
    if (t === undefined) return undefined;
    if ((t.on === 'stateEntered' || t.on === 'stateExited') && t.group !== undefined) {
      const g = `${t.docId}#${t.group}`;
      if (map.groups.has(g)) return { box: docBox(t.docId), row: groupRow(g) };
    }
    return { box: docBox(t.docId), row: triggerRow(t.key) };
  };

  interface Draft {
    kind: EdgeKind;
    from: Anchor;
    to: Anchor;
    links: MapLink[];
  }
  const drafts = new Map<string, Draft>();
  const add = (kind: EdgeKind, from: Anchor | undefined, to: Anchor | undefined, l: MapLink) => {
    // Inside one document: the "This document" scope shows it.
    if (from === undefined || to === undefined || from.box === to.box) return;
    const fromDoc = from.box.startsWith('doc:') ? from.box.slice(4) : null;
    const toDoc = to.box.startsWith('doc:') ? to.box.slice(4) : null;
    if ((fromDoc !== null && !visibleDoc(fromDoc)) || (toDoc !== null && !visibleDoc(toDoc)))
      return;
    const id = `${kind}|${from.box}/${from.row ?? ''}|${to.box}/${to.row ?? ''}`;
    const d = drafts.get(id);
    if (d) d.links.push(l);
    else drafts.set(id, { kind, from, to, links: [l] });
  };

  for (const l of map.links) {
    if (l.kind === 'state') {
      const g = map.groups.get(l.group);
      if (g === undefined || g.docId === l.site) continue;
      add('state', sourceOf(l.trigger), { box: docBox(g.docId), row: groupRow(g.key) }, l);
    } else if (l.kind === 'write') {
      add('write', sourceOf(l.trigger), { box: dataBox(l.data) }, l);
    } else if (l.kind === 'open') {
      add('open', sourceOf(l.trigger), { box: docBox(l.doc) }, l);
    } else if (l.what === 'rule' || l.what === 'param') {
      const g = l.group === undefined ? undefined : map.groups.get(l.group);
      if (g !== undefined)
        add('read', { box: dataBox(l.data) }, { box: docBox(g.docId), row: groupRow(g.key) }, l);
    } else if (l.trigger !== undefined) {
      add('read', { box: dataBox(l.data) }, sourceOf(l.trigger), l);
    }
  }

  const edges: SceneEdge[] = [];
  for (const [id, d] of drafts) {
    edges.push({
      id,
      kind: d.kind,
      from: d.from,
      to: d.to,
      label: edgeLabel(map, d.kind, d.from, d.links),
      links: d.links,
      ignored: d.links.every((l) => l.kind === 'state' && l.ignored),
    });
  }

  // Rows that lines reach, per document.
  const usedRows = new Map<string, Set<string>>();
  const linked = new Set<string>();
  for (const e of edges) {
    for (const a of [e.from, e.to]) {
      linked.add(a.box);
      if (a.row !== undefined) {
        const s = usedRows.get(a.box) ?? new Set<string>();
        s.add(a.row);
        usedRows.set(a.box, s);
      }
    }
  }
  const cards: ProjectCard[] = [];
  for (const d of map.docs) {
    const box = docBox(d.id);
    if (!visibleDoc(d.id)) continue;
    const hasLines = linked.has(box);
    // Components show when lines reach them (or with "All components"); screens and scenes
    // show their own state machines too.
    const keep = hasLines || (d.groups.length > 0 && (d.kind !== 'component' || showAll));
    if (!keep) continue;
    const used = usedRows.get(box) ?? new Set<string>();
    const rows: ProjectRow[] = d.groups.map((g) => ({ id: groupRow(g.key), group: g }));
    for (const t of map.triggers.values()) {
      if (t.docId === d.id && used.has(triggerRow(t.key)))
        rows.push({ id: triggerRow(t.key), trigger: t });
    }
    cards.push({ id: box, doc: d, rows });
  }
  const pills = map.data
    .filter((x) => linked.has(dataBox(x.path)))
    .map((x) => ({ id: dataBox(x.path), data: x }));
  return { cards, pills, edges };
}

function edgeLabel(map: StateMap, kind: EdgeKind, from: Anchor, links: readonly MapLink[]): string {
  switch (kind) {
    case 'state': {
      const s = links as readonly StateLink[];
      if (s.every((l) => l.ignored)) return 'ignored';
      const states = [...new Set(s.map((l) => l.state))];
      if (states.length === 1 && states[0] !== null) return `sets ${states[0]}`;
      return `sets ${map.groups.get(s[0]!.group)?.name ?? 'a state'}`;
    }
    case 'write': {
      if (!from.row?.startsWith('g:')) return '';
      const states = new Set<string>();
      for (const l of links) {
        const t = 'trigger' in l ? map.triggers.get(l.trigger) : undefined;
        if (t?.state !== undefined) states.add(t.state);
      }
      const on = links.some(
        (l) => 'trigger' in l && map.triggers.get(l.trigger)?.on === 'stateExited',
      )
        ? 'on exit'
        : 'on enter';
      return states.size === 1 ? `${on} ${[...states][0]}` : on;
    }
    case 'open':
      return 'opens';
    case 'read': {
      const r = links.filter((l) => l.kind === 'read');
      const params = [
        ...new Set(r.flatMap((l) => (l.what === 'param' && l.param ? [l.param] : []))),
      ];
      if (params.length > 0) return `param ${params.join(', ')}`;
      const rules = r.flatMap((l) => (l.what === 'rule' && l.rule !== undefined ? [l.rule] : []));
      if (rules.length > 0) return rulesWords(rules);
      return r.some((l) => l.what === 'condition') ? 'if' : '';
    }
  }
}

// ---- one document -------------------------------------------------------------------------------

export interface FrameRule {
  /** `r:<group key>:<index>`; index -1 is "otherwise". */
  id: string;
  index: number;
  when: string;
  state: string;
}

export interface FrameState {
  /** `s:<group key>:<name>`. */
  id: string;
  state: MapState;
  start: boolean;
  /** Nothing reaches it (a state-map problem). */
  unreachable: boolean;
}

export interface FrameEffect {
  /** `e:<trigger key>`. */
  id: string;
  trigger: MapTrigger;
  /** The state it belongs to; null: every state of the group. */
  state: string | null;
  exit: boolean;
  lines: readonly string[];
}

/** An arrow between two states (manual groups). */
export interface FrameArc {
  /** `a:<group key>:<from>><to>`. */
  id: string;
  from: string;
  to: string;
  labels: readonly string[];
  links: readonly StateLink[];
}

/** Arrows into a state from any state (manual groups). */
export interface FrameStub {
  /** `n:<group key>:<state>`. */
  id: string;
  to: string;
  labels: readonly string[];
  links: readonly StateLink[];
}

export interface DocFrame {
  /** `f:<group key>`. */
  id: string;
  group: MapGroup;
  rules: readonly FrameRule[];
  states: readonly FrameState[];
  effects: readonly FrameEffect[];
  arcs: readonly FrameArc[];
  stubs: readonly FrameStub[];
  /** Set to a state from an expression: not drawn as an arrow. */
  bound: readonly StateLink[];
  /** `setState` on this automatic group: the engine ignores it. */
  ignored: readonly StateLink[];
  /** Messages of the group's own problems (same rules as another document). */
  notes: readonly string[];
}

export interface DocScene {
  docId: string;
  frames: readonly DocFrame[];
}

const MAX_LABELS = 3;

function capLabels(labels: readonly string[]): string[] {
  const u = [...new Set(labels)];
  return u.length <= MAX_LABELS
    ? u
    : [...u.slice(0, MAX_LABELS - 1), `+${u.length - MAX_LABELS + 1} more`];
}

/** One document's state groups, as frames. */
export function docScene(map: StateMap, docId: string, problems: readonly Problem[]): DocScene {
  const doc = map.docs.find((d) => d.id === docId);
  if (doc === undefined) return { docId, frames: [] };
  const docName = (id: string): string => map.docs.find((d) => d.id === id)?.name ?? id;
  const mine = problems.filter((p) => p.docId === docId);
  const frames = doc.groups.map((g, gi): DocFrame => {
    const unreachable = new Set<number>();
    const notes: string[] = [];
    for (const p of mine) {
      const m = /^\/stateGroups\/(\d+)\/(states\/(\d+)|auto)$/.exec(p.path);
      if (m === null || Number(m[1]) !== gi) continue;
      if (m[3] !== undefined && p.code === 'stateMap.unreachableState')
        unreachable.add(Number(m[3]));
      else if (m[2] === 'auto') notes.push(p.message);
    }
    const states: FrameState[] = g.states.map((s, si) => ({
      id: `s:${g.key}:${s.name}`,
      state: s,
      start: s.name === g.initial,
      unreachable: unreachable.has(si),
    }));
    // Automatic groups list their states in the order the rules choose them.
    if (g.auto) {
      const rank = (name: string): number => {
        const i = g.rules.findIndex((r) => r.state === name);
        return i >= 0
          ? i
          : name === (g.otherwise ?? g.initial)
            ? g.rules.length
            : g.rules.length + 1;
      };
      states.sort((a, b) => rank(a.state.name) - rank(b.state.name));
    }
    const rules: FrameRule[] = g.auto
      ? [
          ...g.rules.map((r, i) => ({
            id: `r:${g.key}:${i}`,
            index: i,
            when: r.when,
            state: r.state,
          })),
          { id: `r:${g.key}:-1`, index: -1, when: '', state: g.otherwise ?? g.initial },
        ]
      : [];
    const effects: FrameEffect[] = [];
    for (const t of map.triggers.values()) {
      if (t.docId !== docId || t.group !== g.name) continue;
      if (t.on !== 'stateEntered' && t.on !== 'stateExited') continue;
      // A timed arrow the map wrote is drawn as the arrow, not as on-enter actions.
      if (arrowOf(t, g.name) !== null) continue;
      effects.push({
        id: `e:${t.key}`,
        trigger: t,
        state: t.state ?? null,
        exit: t.on === 'stateExited',
        lines: t.actions.filter((a) => a['disabled'] !== true).map((a) => actionWords(a, docName)),
      });
    }
    const arcs = new Map<
      string,
      { from: string; to: string; labels: string[]; links: StateLink[] }
    >();
    const stubs = new Map<string, { labels: string[]; links: StateLink[] }>();
    const bound: StateLink[] = [];
    const ignored: StateLink[] = [];
    const names = g.states.map((s) => s.name);
    const addArc = (from: string, to: string, label: string, l: StateLink) => {
      const id = `a:${g.key}:${from}>${to}`;
      const a = arcs.get(id) ?? { from, to, labels: [], links: [] };
      a.labels.push(label);
      a.links.push(l);
      arcs.set(id, a);
    };
    const addStub = (to: string, label: string, l: StateLink) => {
      const s = stubs.get(to) ?? { labels: [], links: [] };
      s.labels.push(label);
      s.links.push(l);
      stubs.set(to, s);
    };
    for (const l of map.links) {
      if (l.kind !== 'state' || l.group !== g.key) continue;
      if (l.ignored) {
        ignored.push(l);
        continue;
      }
      const label = stateLinkWords(map, l, l.site === docId ? null : docName(l.site));
      if (l.cycle) {
        names.forEach((s, i) => addArc(s, names[(i + 1) % names.length]!, label, l));
      } else if (l.state === null || !names.includes(l.state)) {
        bound.push(l);
      } else if (l.from !== null && l.from !== l.state && names.includes(l.from)) {
        addArc(l.from, l.state, label, l);
      } else {
        addStub(l.state, label, l);
      }
    }
    return {
      id: `f:${g.key}`,
      group: g,
      rules,
      states,
      effects,
      arcs: [...arcs].map(([id, a]) => ({ id, ...a, labels: capLabels(a.labels) })),
      stubs: [...stubs].map(([to, s]) => ({
        id: `n:${g.key}:${to}`,
        to,
        labels: capLabels(s.labels),
        links: s.links,
      })),
      bound,
      ignored,
      notes,
    };
  });
  return { docId, frames };
}
