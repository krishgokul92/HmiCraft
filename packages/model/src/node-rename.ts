/**
 * Node-rename refactoring (01 § 1.6, P1). A node is read by name only in expressions, as
 * `nodes.<name>` or `nodes['<name>']` (06 § 6.4), and that scope is the document the expression
 * is written in: instance `params` and repeater `itemParams` are evaluated in the placing
 * document, so they read its nodes too. Everything else (action `target`s, state overrides,
 * animation tracks, Console paths) refers to nodes by id and is unaffected by a rename.
 *
 * `renameNode` rewrites those reads in the same command (one undo entry) on the
 * `@hmicraft/expr` AST: only the name's range changes, unparseable expressions are left alone.
 * When another node of the document has the same (old) name, nothing is rewritten: the reads
 * keep resolving to the node that keeps the name. `previewNodeRename` lists the expressions a
 * rename would change, for the editor's rename dialog.
 */
import {
  findLeafEdits,
  isExpressionKey,
  renameNodeInExpression,
  type LeafEdit,
} from './expr-rewrite';
import { isJsonObject, toPointer, type JsonPath } from './json';
import { uniqueName } from './ids';
import { collectNodeNames, findNode, walkNodes } from './tree';
import type { DocId, JsonObject, ProjectSnapshot } from './types';

/** One expression that reads the renamed node, before and after the rename. */
export interface NodeNameReference {
  docId: DocId;
  /** Path of the expression string in the document. */
  path: JsonPath;
  /** The same as a JSON Pointer. */
  pointer: string;
  /** Where the expression is, for people: `knob › props.x`, `state group value › auto[0].when`. */
  where: string;
  before: string;
  after: string;
}

/** What renaming a node would do. */
export interface NodeRenamePreview {
  /** The node's current name. */
  from: string;
  /** The name it gets: `name`, auto-suffixed when another node has it (02 § 2.5). */
  name: string;
  /** Expressions that change. Empty when `shared` or when nothing reads the node by name. */
  references: NodeNameReference[];
  /** Another node has the current name too, so its readers are left alone. */
  shared: boolean;
}

/** How many nodes of a document have `name`. */
function countNamed(data: JsonObject, name: string): number {
  let n = 0;
  walkNodes(data, (node) => {
    if (node['name'] === name) n++;
  });
  return n;
}

/** The name `name` becomes when `nodeId` is renamed to it (auto-suffixed like `renameNode`). */
export function finalNodeName(data: JsonObject, nodeId: string, name: string): string {
  const loc = findNode(data, nodeId);
  if (loc === undefined) throw new Error(`No node "${nodeId}"`);
  if (loc.node['name'] === name) return name;
  const names = collectNodeNames(data);
  if (typeof loc.node['name'] === 'string' && countNamed(data, loc.node['name']) === 1)
    names.delete(loc.node['name']);
  return uniqueName(name, (x) => names.has(x));
}

/**
 * The expression edits for renaming the node named `from` to `to` in a document: every `$bind`,
 * `when` and `itemKey` string that reads `nodes.<from>`. Empty when another node is also named
 * `from` (the reads keep resolving to it) or when the names are equal.
 */
export function nodeRenameEdits(data: JsonObject, from: string, to: string): LeafEdit[] {
  if (from === to || countNamed(data, from) !== 1) return [];
  return findLeafEdits(data, (v, k) =>
    isExpressionKey(k) ? renameNodeInExpression(v, from, to) : undefined,
  );
}

/** A readable location for a path in a host document. */
export function describeSite(data: JsonObject, path: JsonPath): string {
  // The deepest node on the path.
  let nodeName: string | undefined;
  let rest = 0;
  let cur: unknown = data;
  for (let i = 0; i < path.length; i++) {
    const seg = path[i];
    cur = isJsonObject(cur)
      ? cur[String(seg)]
      : Array.isArray(cur) && typeof seg === 'number'
        ? cur[seg]
        : undefined;
    if (
      isJsonObject(cur) &&
      typeof cur['type'] === 'string' &&
      typeof cur['id'] === 'string' &&
      (seg === 'root' || path[i - 1] === 'children')
    ) {
      nodeName = typeof cur['name'] === 'string' ? cur['name'] : cur['id'];
      rest = i + 1;
    }
  }
  const tail = (from: number): string => {
    let s = '';
    for (const seg of path.slice(from)) s += typeof seg === 'number' ? `[${seg}]` : `.${seg}`;
    return s.startsWith('.') ? s.slice(1) : s;
  };
  if (nodeName !== undefined) return `${nodeName} › ${tail(rest)}`;
  const groups = data['stateGroups'];
  if (path[0] === 'stateGroups' && typeof path[1] === 'number' && Array.isArray(groups)) {
    const g = groups[path[1]];
    const name = isJsonObject(g) && typeof g['name'] === 'string' ? g['name'] : String(path[1]);
    return `state group ${name} › ${tail(2)}`;
  }
  const anims = data['animations'];
  if (path[0] === 'animations' && typeof path[1] === 'number' && Array.isArray(anims)) {
    const a = anims[path[1]];
    const name = isJsonObject(a) && typeof a['name'] === 'string' ? a['name'] : String(path[1]);
    return `animation ${name} › ${tail(2)}`;
  }
  return `document › ${tail(0)}`;
}

/**
 * What `renameNode(docId, nodeId, name)` would change: the final name and the expressions that
 * read the node by name. Throws for an unknown document or node.
 */
export function previewNodeRename(
  snapshot: ProjectSnapshot,
  docId: DocId,
  nodeId: string,
  name: string,
): NodeRenamePreview {
  const doc = snapshot.getDoc(docId);
  if (doc === undefined) throw new Error(`No document "${docId}"`);
  const loc = findNode(doc.data, nodeId);
  if (loc === undefined) throw new Error(`No node "${nodeId}" in ${docId}`);
  const from = typeof loc.node['name'] === 'string' ? loc.node['name'] : '';
  const final = finalNodeName(doc.data, nodeId, name);
  const shared = from !== '' && countNamed(doc.data, from) > 1;
  const references = nodeRenameEdits(doc.data, from, final).map((e) => {
    let before: unknown = doc.data;
    for (const seg of e.path)
      before = isJsonObject(before)
        ? before[String(seg)]
        : Array.isArray(before)
          ? before[Number(seg)]
          : undefined;
    return {
      docId,
      path: e.path,
      pointer: toPointer(e.path),
      where: describeSite(doc.data, e.path),
      before: typeof before === 'string' ? before : '',
      after: e.value,
    };
  });
  return { from, name: final, references, shared };
}
