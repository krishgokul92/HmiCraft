/**
 * Node paths for the "layout bounds" overlay: every node of the screens on top of each
 * navigator and of open overlays, following component instances and repeater items
 * (05 § 5.17 paths). The caller turns them into quads with `Player.getWorldBox`.
 */
import type { DocData } from './docs';

export interface BoundsInput {
  doc(docId: string): DocData | undefined;
  /** Live navigators (`snapshot.navigators`): the top of each stack is walked. */
  navigators: readonly { host: string; stack: readonly string[] }[];
  /** Open overlays (`snapshot.overlays`). */
  overlays?: readonly { component: string; path: string }[];
  /** True if a node path exists (has a world box). Used to find repeater items. */
  exists(path: string): boolean;
  /** Maximum number of paths. Default 2000. */
  limit?: number;
}

const MAX_DEPTH = 16;
const MAX_ITEMS = 200;

function isRecord(v: unknown): v is Readonly<Record<string, unknown>> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Document id of a screen instance path segment such as `scr_home@0`. */
export function docIdOfInstancePath(path: string): string | null {
  const last = path.slice(path.lastIndexOf('/') + 1);
  const at = last.lastIndexOf('@');
  return at > 0 ? last.slice(0, at) : null;
}

/** A node as it is placed: `parent` is the index of the node it is in, -1 for the root of a screen. */
export interface PlacedNode {
  path: string;
  node: Readonly<Record<string, unknown>>;
  parent: number;
}

export const layoutPaths = (input: BoundsInput): string[] => layoutNodes(input).map((n) => n.path);

/** The nodes of `layoutPaths`, parents before their children. */
export function layoutNodes(input: BoundsInput): PlacedNode[] {
  const limit = input.limit ?? 2000;
  const out: PlacedNode[] = [];
  const seen = new Set<string>();
  const hosts = new Set(input.navigators.map((n) => n.host));

  const walkDoc = (docId: string, prefix: string, depth: number, parent = -1): void => {
    const doc = input.doc(docId);
    if (doc === undefined || depth > MAX_DEPTH || !isRecord(doc['root'])) return;
    visit(doc['root'], prefix, depth, parent);
  };

  const visit = (
    node: Readonly<Record<string, unknown>>,
    prefix: string,
    depth: number,
    parent: number,
  ): void => {
    if (out.length >= limit) return;
    const id = node['id'];
    if (typeof id !== 'string') return;
    const path = `${prefix}/${id}`;
    if (seen.has(path)) return;
    seen.add(path);
    const at = out.push({ path, node, parent }) - 1;
    const type = node['type'];
    if (type === 'navigator' && !hosts.has(path)) {
      // A navigator node whose navigator the snapshot does not list: assume its initial screen.
      const props = node['props'];
      const screen = isRecord(props) ? props['initialScreen'] : undefined;
      const root = typeof screen === 'string' ? input.doc(screen)?.['root'] : undefined;
      if (typeof screen === 'string' && isRecord(root) && typeof root['id'] === 'string') {
        const inst = `${path}/${screen}@0`;
        if (input.exists(`${inst}/${root['id']}`)) walkDoc(screen, inst, depth + 1, at);
      }
    } else if (type === 'instance' && typeof node['component'] === 'string') {
      walkDoc(node['component'], path, depth + 1, at);
    } else if (type === 'repeater' && typeof node['template'] === 'string') {
      const template = input.doc(node['template']);
      const root = template?.['root'];
      const rootId = isRecord(root) ? root['id'] : undefined;
      if (typeof rootId === 'string') {
        for (let i = 0; i < MAX_ITEMS && out.length < limit; i++) {
          const item = `${path}[${i}]`;
          if (!input.exists(`${item}/${rootId}`)) break;
          walkDoc(node['template'], item, depth + 1, at);
        }
      }
    }
    const children = node['children'];
    if (Array.isArray(children)) {
      for (const c of children) if (isRecord(c)) visit(c, prefix, depth, at);
    }
  };

  for (const nav of input.navigators) {
    const top = nav.stack[nav.stack.length - 1];
    if (top === undefined) continue;
    const docId = docIdOfInstancePath(top);
    if (docId !== null) walkDoc(docId, top, 0);
  }
  for (const o of input.overlays ?? []) walkDoc(o.component, o.path, 0);
  return out;
}
