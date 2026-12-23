/**
 * The prop edits of one canvas gesture (07 § 7.3). A gesture starts from the values recorded where
 * its edits go (`EditStarts`) and writes only what it changes:
 *
 * - A prop that ends where it started keeps what was stored for it: no state override that only
 *   repeats the design, no fixed height on a text that was dragged by its right edge.
 * - A value that a token or a binding gives stays as it is. Overwriting it would silently end the
 *   link; the canvas says so instead.
 */
import type { NodeData } from '../project/nodes';
import type { EditStarts } from '../state/recording';
import { kindOf } from '../ui/value-kind';

export interface PropEdit {
  nodeId: string;
  prop: string;
  value: unknown;
}

/** A number prop that a gesture may change. */
export interface NumberStart {
  nodeId: string;
  prop: string;
  /** Where the gesture starts. */
  start: number;
  /** What is stored where the edit goes; undefined = nothing. */
  stored: unknown;
  /** What gives the value when it is not a plain one: gestures leave it alone. */
  link: Link | null;
}

export type Link = 'token' | 'binding';

/** A prop that a gesture left alone because a token or a binding gives its value. */
export interface LinkedProp {
  nodeId: string;
  prop: string;
  link: Link;
}

export class GestureEdits {
  private readonly written = new Set<string>();
  private readonly told = new Set<string>();
  private edits: PropEdit[] = [];
  private linked: LinkedProp[] = [];

  constructor(private readonly starts: EditStarts) {}

  /** A number prop of a node; `fallback` where it is not set or no number (`hug`, `fill`). */
  number(node: NodeData, prop: string, fallback: number): NumberStart {
    const value = this.starts.value(node, prop);
    const kind = kindOf(value);
    return {
      nodeId: node.id,
      prop,
      start: typeof value === 'number' ? value : fallback,
      stored: this.starts.stored(node, prop),
      link: kind === 'literal' ? null : kind === 'token' ? 'token' : 'binding',
    };
  }

  /** Changes a number to `value`; back at its start, what the gesture wrote goes away again. */
  set(at: NumberStart, value: number): void {
    if (at.link !== null) return;
    const key = `${at.nodeId} ${at.prop}`;
    if (value !== at.start) this.written.add(key);
    else if (!this.written.has(key)) return;
    this.edits.push({
      nodeId: at.nodeId,
      prop: at.prop,
      value: value === at.start ? at.stored : value,
    });
  }

  /** Changes a number by `delta`, rounded. Without a change it keeps its value, also 10.5. */
  add(at: NumberStart, delta: number, rounded: (v: number) => number): void {
    this.set(at, Math.abs(delta) < 1e-6 ? at.start : rounded(at.start + delta));
  }

  /** The gesture was meant to change this one: if it is linked, `takeLinked` gives it, once. */
  wants(at: NumberStart): void {
    const key = `${at.nodeId} ${at.prop}`;
    if (at.link === null || this.told.has(key)) return;
    this.told.add(key);
    this.linked.push({ nodeId: at.nodeId, prop: at.prop, link: at.link });
  }

  /** The edits since the last call. */
  take(): PropEdit[] {
    const out = this.edits;
    this.edits = [];
    return out;
  }

  /** The linked props to tell about since the last call. */
  takeLinked(): LinkedProp[] {
    const out = this.linked;
    this.linked = [];
    return out;
  }
}

/** What the canvas says when a gesture leaves linked props alone; `nameOf` gives a layer's name. */
export function linkedNote(
  linked: readonly LinkedProp[],
  nameOf: (nodeId: string) => string,
): string {
  const nodes = [...new Set(linked.map((l) => l.nodeId))];
  const props = [...new Set(linked.map((l) => l.prop))];
  const links = [...new Set(linked.map((l) => l.link))];
  const keeps =
    nodes.length === 1 ? `"${nameOf(nodes[0]!)}" keeps its` : `${nodes.length} layers keep their`;
  const list =
    props.length < 2 ? (props[0] ?? '') : `${props.slice(0, -1).join(', ')} and ${props.at(-1)}`;
  const link = links.length === 1 ? `a ${links[0]}` : 'a token or a binding';
  const it = props.length === 1 ? 'it' : 'them';
  return `${keeps} ${list}: ${link} sets ${it}. Change ${it} in the Inspector.`;
}
