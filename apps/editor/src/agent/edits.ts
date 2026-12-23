/**
 * The agent's project edits (11 § 11.4): a list of operations that succeeds or fails as a whole.
 *
 * The operations run on a scratch copy of the project first, through the same model commands the
 * panels use. The result is validated there; an edit that breaks a document's structure (layers
 * 1–2 of 04 § 4.6) or a node id is refused and the project stays as it was. Otherwise the
 * documents that changed are written to the real store in **one** command, so one Undo takes the
 * whole edit back.
 */
import {
  KIND_FOLDER,
  KIND_SUFFIX,
  TOKENS_DOC,
  addLocale,
  addTheme,
  cloneJson,
  createDataSource,
  createDocument,
  createScene3d,
  deleteDocument,
  docIdPrefix,
  enabledFeeds,
  findNode,
  generateUniqueId,
  insertNode,
  isIdentifier,
  isJsonObject,
  isValidId,
  kebabCase,
  loadProject,
  moveNodes,
  nodePointer,
  parsePointer,
  pathTaken,
  removeNodes,
  renameAnimation,
  renameDataField,
  renameDataSource,
  renameDocument,
  renameNode,
  renameParam,
  renameState,
  renameStateGroup,
  renameStringKey,
  renameToken,
  setDocField,
  setProps,
  toPointer,
  uniqueName,
  walkNodes,
  walkSubtree,
  type Rng,
} from '@hmicraft/model';
import type {
  Command,
  Doc,
  DocKind,
  JsonObject,
  JsonValue,
  Problem,
  ProjectSnapshot,
  ProjectStore,
} from '@hmicraft/model';

import { expandPaths } from './shapes';

export type RenameWhat =
  | 'node'
  | 'param'
  | 'stateGroup'
  | 'state'
  | 'animation'
  | 'token'
  | 'stringKey'
  | 'dataField'
  | 'document';

/** One operation. `doc`, `node` and `parent` take an id, or a name that is unique. */
export type EditOp =
  | { op: 'add_nodes'; doc: string; parent?: string; index?: number; nodes: JsonObject[] }
  | {
      op: 'set_props';
      doc: string;
      node: string;
      props?: JsonObject;
      params?: JsonObject;
      unset?: string[];
    }
  | { op: 'shift_nodes'; doc: string; nodes: string[]; dx?: number; dy?: number }
  | { op: 'set'; doc: string; node?: string; path: string; value: JsonValue }
  | { op: 'remove'; doc: string; node?: string; path: string }
  | { op: 'move_nodes'; doc: string; nodes: string[]; parent: string; index?: number }
  | { op: 'remove_nodes'; doc: string; nodes: string[] }
  | { op: 'rename'; what: RenameWhat; doc?: string; group?: string; from: string; to: string }
  | {
      op: 'create_document';
      kind: 'screen' | 'component' | 'data' | 'scene3d';
      name: string;
      id?: string;
      folder?: string;
      data?: JsonObject;
    }
  | { op: 'delete_document'; doc: string }
  | { op: 'add_locale'; locale: string }
  | { op: 'add_theme'; theme: string; copyFrom?: string };

export const EDIT_OPS = [
  'add_nodes',
  'set_props',
  'shift_nodes',
  'set',
  'remove',
  'move_nodes',
  'remove_nodes',
  'rename',
  'create_document',
  'delete_document',
  'add_locale',
  'add_theme',
] as const satisfies readonly EditOp['op'][];

export const RENAME_WHAT = [
  'node',
  'param',
  'stateGroup',
  'state',
  'animation',
  'token',
  'stringKey',
  'dataField',
  'document',
] as const satisfies readonly RenameWhat[];

/** An operation that cannot run; nothing was changed. */
export class EditError extends Error {
  constructor(
    message: string,
    /** Position of the operation in the list, or null for a problem of the whole edit. */
    readonly opIndex: number | null,
    readonly problems: readonly Problem[] = [],
  ) {
    super(message);
  }
}

/** What an edit did (or, for a dry run, would do). */
export interface EditResult {
  /** False if the operations left the project as it was. */
  changed: boolean;
  changedDocs: { id: string; name: string; path: string }[];
  /** Nodes added by `add_nodes` and `create_document`, with their final ids and names. */
  nodes: {
    doc: string;
    id: string;
    name: string;
    type: string;
    /** The name the operation gave, if it was taken. */
    asked?: string;
  }[];
  /** Problems the edit introduced and how many it solved. */
  newProblems: Problem[];
  solved: number;
  /** Errors and warnings in the whole project afterwards. */
  errors: number;
  warnings: number;
}

export interface EditOptions {
  /** The undo-history label; shown as "Claude: <label>". */
  label: string;
  dryRun?: boolean;
  /** Screen size for new screens. */
  device: { width: number; height: number };
  rng?: Rng;
}

/** Start of every undo label the agent makes, so its edits can be told from the user's. */
export const AGENT_LABEL = 'Claude: ';

/** Structural problems: an edit that introduces one is refused. */
function breaksStructure(p: Problem): boolean {
  return (
    p.severity === 'error' &&
    (p.code.startsWith('schema.') ||
      p.code.startsWith('format.') ||
      p.code.startsWith('parse.') ||
      p.code === 'semantic.duplicateNodeId')
  );
}

/**
 * Identity of a problem across an edit. Array indices move when nodes are added or removed, so
 * the path counts only without them.
 */
function problemKey(p: Problem): string {
  return [
    p.code,
    p.docId ?? p.file ?? '',
    p.nodeId ?? '',
    p.path.replace(/\/\d+(?=\/|$)/g, '/#'),
    p.message,
  ].join('\n');
}

function newProblems(before: readonly Problem[], after: readonly Problem[]): Problem[] {
  const counts = new Map<string, number>();
  for (const p of before) counts.set(problemKey(p), (counts.get(problemKey(p)) ?? 0) + 1);
  return after.filter((p) => {
    const left = counts.get(problemKey(p)) ?? 0;
    if (left > 0) counts.set(problemKey(p), left - 1);
    return left === 0;
  });
}

function docName(doc: Doc): string {
  return typeof doc.data['name'] === 'string' ? doc.data['name'] : doc.path;
}

/** Finds a document by id, path or unique name. Throws with the candidates otherwise. */
export function resolveDoc(snapshot: ProjectSnapshot, ref: string): Doc {
  const direct = snapshot.getDoc(ref) ?? snapshot.docByPath(ref);
  if (direct !== undefined) return direct;
  const named = snapshot.listDocs().filter((d) => d.data['name'] === ref);
  if (named.length === 1) return named[0]!;
  if (named.length > 1)
    throw new Error(
      `"${ref}" is the name of ${named.length} documents; use an id: ${named.map((d) => d.id).join(', ')}`,
    );
  throw new Error(`No document "${ref}"`);
}

/** Id of a node given its id or unique name. */
export function resolveNode(doc: Doc, ref: string): string {
  const data = doc.data as JsonObject;
  if (findNode(data, ref) !== undefined) return ref;
  const ids: string[] = [];
  walkNodes(data, (n) => {
    if (n['name'] === ref && typeof n['id'] === 'string') ids.push(n['id']);
  });
  if (ids.length === 1) return ids[0]!;
  if (ids.length > 1) throw new Error(`"${ref}" is the name of several nodes: ${ids.join(', ')}`);
  throw new Error(`No node "${ref}" in ${docName(doc)} (${doc.id})`);
}

/** A valid node name made from any text. */
function nodeNameFrom(text: string): string {
  const s = text.replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
  return isIdentifier(s) ? s : `n_${s}`;
}

/** Copies a node tree, giving nodes without an id or name one. */
function completeNodes(
  node: JsonObject,
  taken: Set<string>,
  rng: Rng | undefined,
  at: string,
): JsonObject {
  const copy = cloneJson(node);
  const claimed: string[] = [];
  walkSubtree(copy, (n) => {
    if (typeof n['type'] !== 'string') throw new Error(`${at}: every node needs a "type"`);
    if (n['id'] === undefined) return;
    if (typeof n['id'] !== 'string' || !isValidId(n['id'], 'n'))
      throw new Error(
        `${at}: "${String(n['id'])}" is not a node id. Use n_ and 1–32 letters or digits, or leave id out`,
      );
    claimed.push(n['id']);
  });
  for (const id of claimed) {
    if (taken.has(id)) throw new Error(`${at}: node id "${id}" is already used in this document`);
    taken.add(id);
  }
  walkSubtree(copy, (n) => {
    if (n['id'] === undefined) {
      const id = generateUniqueId('n', (x) => taken.has(x), rng);
      taken.add(id);
      n['id'] = id;
    }
    if (n['name'] === undefined) n['name'] = String(n['type']);
    else if (typeof n['name'] === 'string' && !isIdentifier(n['name']))
      n['name'] = nodeNameFrom(n['name']);
  });
  return copy;
}

/**
 * Nodes named in a `target` (state overrides, animation tracks, actions), a `host` (navigator nodes) or
 * a `guide` (02 § 2.6.1) instead of given by id: the pointers to change and the paths with ids. A first segment that is
 * a node id, or no unique name, stays as it is.
 */
function namedTargets(data: JsonObject): { pointer: string; value: string }[] {
  const ids = new Set<string>();
  const byName = new Map<string, string | null>();
  walkNodes(data, (n) => {
    const { id, name } = n;
    if (typeof id !== 'string') return;
    ids.add(id);
    if (typeof name === 'string') byName.set(name, byName.has(name) ? null : id);
  });
  const out: { pointer: string; value: string }[] = [];
  const visit = (v: JsonValue, path: (string | number)[]): void => {
    if (Array.isArray(v)) v.forEach((x, i) => visit(x, [...path, i]));
    else if (isJsonObject(v))
      for (const [k, x] of Object.entries(v)) {
        if ((k === 'target' || k === 'host') && typeof x === 'string') {
          const [first = '', ...rest] = x.split('/');
          const id = ids.has(first) ? null : byName.get(first);
          // `host: "root"` is the root navigator (03 § 3.6).
          if (typeof id === 'string' && !(k === 'host' && first === 'root'))
            out.push({ pointer: toPointer([...path, k]), value: [id, ...rest].join('/') });
        } else if (k !== 'props') visit(x, [...path, k]);
        else if (isJsonObject(x) && typeof x['guide'] === 'string' && !ids.has(x['guide'])) {
          const id = byName.get(x['guide']);
          if (typeof id === 'string')
            out.push({ pointer: toPointer([...path, k, 'guide']), value: id });
        }
      }
  };
  visit(data, []);
  return out;
}

const DOC_FIELDS: Readonly<Record<string, DocKind>> = {
  component: 'component',
  template: 'component',
  scene: 'scene3d',
  initialScreen: 'screen',
  startScreen: 'screen',
  to: 'screen',
};

/** Documents named where an id belongs, e.g. `component: "Speed dial"`, like `namedTargets`. */
function namedDocuments(
  data: JsonObject,
  store: ProjectStore,
): { pointer: string; value: string }[] {
  const out: { pointer: string; value: string }[] = [];
  const visit = (v: JsonValue, path: (string | number)[]): void => {
    if (Array.isArray(v)) v.forEach((x, i) => visit(x, [...path, i]));
    else if (isJsonObject(v))
      for (const [k, x] of Object.entries(v)) {
        // `to` is also the end of a state transition.
        const kind =
          Object.hasOwn(DOC_FIELDS, k) && (k !== 'to' || v['action'] === 'navigate')
            ? DOC_FIELDS[k]
            : undefined;
        if (kind === undefined || typeof x !== 'string') {
          visit(x, [...path, k]);
          continue;
        }
        if (store.getDoc(x) !== undefined) continue;
        const named = store.listDocs(kind).filter((d) => d.data['name'] === x);
        if (named.length === 1) out.push({ pointer: toPointer([...path, k]), value: named[0]!.id });
      }
  };
  visit(data, []);
  return out;
}

/** State groups need an `sg_…` id; give one to groups written without. */
function completeStateGroups(value: JsonValue, rng: Rng | undefined): JsonValue {
  const fill = (g: JsonValue): JsonValue =>
    isJsonObject(g) && g['id'] === undefined
      ? { id: generateUniqueId('sg', () => false, rng), ...g }
      : g;
  return Array.isArray(value) ? value.map(fill) : fill(value);
}

const LOCKED_FIELDS = new Set(['id', 'format', 'formatVersion']);

function freePath(store: ProjectStore, kind: DocKind, name: string, folder?: string): string {
  const sub = (folder ?? '')
    .split('/')
    .filter((s) => s !== '' && s !== '.' && s !== '..')
    .map(kebabCase)
    .join('/');
  const base = `${KIND_FOLDER[kind]}/${sub === '' ? '' : `${sub}/`}${kebabCase(name)}`;
  let path = `${base}${KIND_SUFFIX[kind]}`;
  for (let i = 2; pathTaken(store, path); i++) path = `${base}-${i}${KIND_SUFFIX[kind]}`;
  return path;
}

class Trial {
  readonly nodes: EditResult['nodes'] = [];
  /** Documents an operation has changed that does more than remove. */
  readonly reworked = new Set<string>();
  private removing = false;

  constructor(
    readonly store: ProjectStore,
    private readonly options: EditOptions,
  ) {}

  private apply(cmd: Command): void {
    const change = this.store.apply(cmd);
    if (!this.removing) for (const id of change?.docIds ?? []) this.reworked.add(id);
  }

  private addedNodes(docId: string, roots: readonly JsonObject[]): void {
    const doc = this.store.getDoc(docId);
    for (const root of roots)
      walkSubtree(root, (n) => {
        // The store may have suffixed the name.
        const node = findNode((doc?.data ?? {}) as JsonObject, String(n['id']))?.node;
        const name = String(node?.['name'] ?? n['name']);
        this.nodes.push({
          doc: docId,
          id: String(n['id']),
          name,
          type: String(n['type']),
          ...(typeof n['name'] === 'string' && n['name'] !== name ? { asked: n['name'] } : {}),
        });
      });
  }

  run(op: EditOp): void {
    const { rng } = this.options;
    this.removing = op.op === 'remove_nodes' || op.op === 'delete_document';
    switch (op.op) {
      case 'add_nodes': {
        const doc = resolveDoc(this.store, op.doc);
        const root = (doc.data as JsonObject)['root'];
        if (!isJsonObject(root)) throw new Error(`${docName(doc)} has no node tree`);
        const parent = op.parent === undefined ? String(root['id']) : resolveNode(doc, op.parent);
        const taken = new Set<string>();
        walkNodes(doc.data as JsonObject, (n) => void taken.add(String(n['id'])));
        const added = op.nodes.map((n, i) => completeNodes(n, taken, rng, `nodes[${i}]`));
        added.forEach((n, i) =>
          this.apply(
            insertNode(doc.id, parent, n, op.index === undefined ? undefined : op.index + i),
          ),
        );
        this.addedNodes(doc.id, added);
        return;
      }
      case 'set_props': {
        const doc = resolveDoc(this.store, op.doc);
        const nodeId = resolveNode(doc, op.node);
        const changes = [
          ...Object.entries(op.props ?? {}).map(([prop, value]) => ({ nodeId, prop, value })),
          ...(op.unset ?? []).map((prop) => ({ nodeId, prop, value: undefined })),
        ];
        const params = Object.entries(op.params ?? {});
        if (changes.length === 0 && params.length === 0)
          throw new Error('set_props needs "props", "params" or "unset"');
        if (changes.length > 0) this.apply(setProps(doc.id, changes));
        if (params.length > 0) this.setParams(doc, nodeId, params);
        return;
      }
      case 'shift_nodes': {
        const doc = resolveDoc(this.store, op.doc);
        const moved = [
          ['x', op.dx ?? 0],
          ['y', op.dy ?? 0],
        ] as const;
        const changes = op.nodes.flatMap((ref) => {
          const nodeId = resolveNode(doc, ref);
          const props = findNode(doc.data as JsonObject, nodeId)?.node['props'];
          return moved.flatMap(([prop, by]) => {
            if (by === 0) return [];
            const now = (isJsonObject(props) ? props[prop] : undefined) ?? 0;
            if (typeof now !== 'number')
              throw new Error(`The ${prop} of "${ref}" is bound, not a number; change it itself`);
            return [{ nodeId, prop, value: now + by }];
          });
        });
        if (changes.length === 0) throw new Error('shift_nodes needs "dx" or "dy"');
        this.apply(setProps(doc.id, changes));
        return;
      }
      case 'set':
      case 'remove':
        this.setField(op);
        return;
      case 'move_nodes': {
        const doc = resolveDoc(this.store, op.doc);
        this.apply(
          moveNodes(
            doc.id,
            op.nodes.map((n) => resolveNode(doc, n)),
            resolveNode(doc, op.parent),
            op.index,
          ),
        );
        return;
      }
      case 'remove_nodes': {
        const doc = resolveDoc(this.store, op.doc);
        this.apply(
          removeNodes(
            doc.id,
            op.nodes.map((n) => resolveNode(doc, n)),
          ),
        );
        return;
      }
      case 'rename':
        this.rename(op);
        return;
      case 'create_document':
        this.createDocument(op);
        return;
      case 'delete_document': {
        const doc = resolveDoc(this.store, op.doc);
        if (doc.kind === 'project' || doc.kind === 'tokens')
          throw new Error(`The ${doc.kind} document cannot be deleted`);
        this.apply(deleteDocument(doc.id));
        return;
      }
      case 'add_locale':
        this.apply(addLocale(op.locale));
        return;
      case 'add_theme':
        this.apply(addTheme(op.theme, op.copyFrom));
        return;
    }
  }

  /** Params of an instance or a 3D view, which `setProps` does not reach. */
  private setParams(doc: Doc, nodeId: string, params: readonly [string, JsonValue][]): void {
    const node = findNode(doc.data as JsonObject, nodeId)!;
    if (node.node['type'] !== 'instance' && node.node['type'] !== 'viewport3d')
      throw new Error(`"params" are for instances and 3D views; "${nodeId}" is neither`);
    const now = isJsonObject(node.node['params']) ? node.node['params'] : {};
    this.apply(
      setDocField(doc.id, `${node.pointer}/params`, { ...now, ...Object.fromEntries(params) }),
    );
  }

  private setField(op: Extract<EditOp, { op: 'set' | 'remove' }>): void {
    if (op.op === 'set' && op.doc === TOKENS_DOC.id && this.store.getDoc(op.doc) === undefined)
      this.apply(
        createDocument({
          kind: 'tokens',
          path: TOKENS_DOC.path,
          data: { format: 'hmicraft.tokens', formatVersion: 1, tokens: {} },
        }),
      );
    const doc = resolveDoc(this.store, op.doc);
    if (!op.path.startsWith('/') || op.path === '/')
      throw new Error(`"path" is a JSON Pointer such as "/stateGroups/0/initial"`);
    const segs = parsePointer(op.path);
    let pointer = op.path;
    if (op.node !== undefined) {
      const nodeId = resolveNode(doc, op.node);
      if (segs[0] === 'id') throw new Error('A node id cannot change');
      if (segs[0] === 'name') throw new Error('Use the rename operation for names');
      pointer = `${nodePointer(doc.data as JsonObject, nodeId) ?? ''}${op.path}`;
    } else if (segs.length === 1 && LOCKED_FIELDS.has(segs[0]!))
      throw new Error(`"${segs[0]}" cannot change`);
    else if (segs.length === 1 && segs[0] === 'name' && doc.kind !== 'project')
      throw new Error('Use the rename operation for names');
    if (op.op === 'remove') {
      this.apply(setDocField(doc.id, pointer, undefined));
      return;
    }
    let value = cloneJson(op.value);
    if (op.node === undefined && segs[0] === 'stateGroups' && segs.length <= 2)
      value = completeStateGroups(value, this.options.rng);
    // Appending to a list that does not exist yet creates it.
    if (segs[segs.length - 1] === '-') {
      const parent = pointer.slice(0, pointer.lastIndexOf('/'));
      let cur: unknown = doc.data;
      for (const s of parsePointer(parent))
        cur = Array.isArray(cur) ? cur[Number(s)] : isJsonObject(cur) ? cur[s] : undefined;
      if (cur === undefined) {
        this.apply(setDocField(doc.id, parent, [value]));
        return;
      }
    }
    this.apply(setDocField(doc.id, pointer, value));
  }

  private rename(op: Extract<EditOp, { op: 'rename' }>): void {
    if (op.what === 'token') return this.apply(renameToken(op.from, op.to));
    if (op.what === 'stringKey') return this.apply(renameStringKey(op.from, op.to));
    const doc = resolveDoc(this.store, op.what === 'document' ? op.from : (op.doc ?? ''));
    const groupId = (ref: string | undefined): string => {
      const groups = (doc.data as JsonObject)['stateGroups'];
      const g = (Array.isArray(groups) ? groups : [])
        .filter(isJsonObject)
        .find((x) => x['id'] === ref || x['name'] === ref);
      if (g === undefined) throw new Error(`No state group "${String(ref)}" in ${docName(doc)}`);
      return String(g['id']);
    };
    switch (op.what) {
      case 'node':
        return this.apply(renameNode(doc.id, resolveNode(doc, op.from), op.to));
      case 'param':
        return this.apply(renameParam(doc.id, op.from, op.to));
      case 'stateGroup':
        return this.apply(renameStateGroup(doc.id, groupId(op.from), op.to));
      case 'state':
        return this.apply(renameState(doc.id, groupId(op.group), op.from, op.to));
      case 'animation':
        return this.apply(renameAnimation(doc.id, op.from, op.to));
      case 'dataField':
        return this.apply(renameDataField(doc.id, op.from, op.to));
      case 'document': {
        if (doc.kind === 'data') return this.apply(renameDataSource(doc.id, op.to));
        if (doc.kind !== 'screen' && doc.kind !== 'component' && doc.kind !== 'scene3d')
          throw new Error(`A ${doc.kind} document cannot be renamed`);
        const folder = doc.path
          .slice(0, doc.path.lastIndexOf('/'))
          .slice(KIND_FOLDER[doc.kind].length);
        const same = `${doc.path.slice(0, doc.path.lastIndexOf('/') + 1)}${kebabCase(op.to)}${KIND_SUFFIX[doc.kind]}`;
        const path = same === doc.path ? same : freePath(this.store, doc.kind, op.to, folder);
        return this.apply(renameDocument(doc.id, path, { name: op.to }));
      }
    }
  }

  private createDocument(op: Extract<EditOp, { op: 'create_document' }>): void {
    const { rng, device } = this.options;
    const prefix = docIdPrefix(op.kind)!;
    if (op.id !== undefined && !isValidId(op.id, prefix))
      throw new Error(
        `"${op.id}" is not a ${op.kind} id: use ${prefix}_ and 1–32 letters or digits`,
      );
    const id =
      op.id ??
      generateUniqueId(prefix, (x) => this.store.getDoc(x) !== undefined, rng ?? undefined);
    const extra = { ...(op.data ?? {}) };
    for (const k of [...LOCKED_FIELDS, 'name']) delete extra[k];
    if (op.kind === 'data') {
      const { fields, ...rest } = extra;
      this.apply(
        createDataSource({
          id,
          name: op.name,
          path: freePath(this.store, 'data', op.name, op.folder),
          fields: isJsonObject(fields) ? fields : {},
        }),
      );
      for (const [k, v] of Object.entries(rest)) this.apply(setDocField(id, `/${k}`, v));
      return;
    }
    if (op.kind === 'scene3d' && extra['root'] === undefined) {
      this.apply(
        createScene3d({
          id,
          name: op.name,
          path: freePath(this.store, 'scene3d', op.name, op.folder),
        }),
      );
      for (const [k, v] of Object.entries(extra)) this.apply(setDocField(id, `/${k}`, v));
      const root = (this.store.getDoc(id)?.data as JsonObject | undefined)?.['root'];
      if (isJsonObject(root)) this.addedNodes(id, [root]);
      return;
    }
    const defaultRoot: JsonObject =
      op.kind === 'component'
        ? { id: 'n_root', type: 'group', name: 'root', props: { width: 200, height: 100 } }
        : { id: 'n_root', type: op.kind === 'scene3d' ? 'scene' : 'group', name: 'root' };
    const rawRoot = extra['root'];
    if (rawRoot !== undefined && !isJsonObject(rawRoot)) throw new Error('"root" must be a node');
    const root = completeNodes(
      rawRoot === undefined
        ? defaultRoot
        : { type: defaultRoot['type']!, name: 'root', ...rawRoot },
      new Set(),
      rng,
      'root',
    );
    if (extra['stateGroups'] !== undefined)
      extra['stateGroups'] = completeStateGroups(extra['stateGroups'], rng);
    // Names are unique in a document; `add_nodes` gets this from the store. The first of several
    // equal names keeps it, so a `target` that names it finds it.
    const given = new Set<string>();
    walkSubtree(root, (n) => void given.add(String(n['name'])));
    const used = new Set<string>();
    walkSubtree(root, (n) => {
      const name = String(n['name']);
      n['name'] = uniqueName(name, (x) => used.has(x) || (x !== name && given.has(x)));
      used.add(n['name']);
    });
    this.apply(
      createDocument({
        kind: op.kind,
        path: freePath(this.store, op.kind, op.name, op.folder),
        data: {
          format: `hmicraft.${op.kind}`,
          formatVersion: 1,
          id,
          name: op.name,
          ...(op.kind === 'screen' ? { designSize: [device.width, device.height] } : {}),
          ...extra,
          root,
        },
      }),
    );
    this.addedNodes(id, [root]);
  }
}

/** A copy of the project to try edits on; its documents start clean. */
function scratchCopy(store: ProjectStore): ProjectStore {
  return loadProject(store.listDocs().map((d) => ({ path: d.path, text: store.serialize(d.id) })))
    .store;
}

/** One command that makes `store`'s documents equal to the scratch copy's. */
function copyBack(store: ProjectStore, scratch: ProjectStore, label: string): Command {
  const dirty = scratch.dirtyDocs();
  const removed = store.listDocs().filter((d) => scratch.getDoc(d.id) === undefined);
  return {
    label,
    run(draft) {
      for (const d of removed) draft.removeDoc(d.id);
      for (const id of dirty) {
        const next = scratch.getDoc(id)!;
        const current = draft.doc(id);
        const data = cloneJson(next.data as JsonObject);
        if (current === undefined) {
          draft.addDoc({ id, kind: next.kind, path: next.path, data });
          continue;
        }
        if (store.getDoc(id)?.path !== next.path) draft.setPath(id, next.path);
        for (const k of Object.keys(current)) if (!Object.hasOwn(data, k)) delete current[k];
        for (const [k, v] of Object.entries(data)) current[k] = v;
      }
    },
  };
}

/**
 * Runs `ops` on a copy of the project. Throws `EditError` when an operation fails or the result
 * would not be a valid project.
 */
function tryEdit(
  store: ProjectStore,
  ops: readonly EditOp[],
  options: EditOptions,
): { trial: Trial; result: EditResult } {
  if (store.readOnly)
    throw new EditError('The project is read-only: a newer version of HmiCraft saved it', null);
  const scratch = scratchCopy(store);
  const before = scratch.validate();
  const trial = new Trial(scratch, options);
  ops.forEach((op, i) => {
    try {
      trial.run(expandPaths(op));
      scratch.breakCoalescing();
    } catch (e) {
      throw new EditError(e instanceof Error ? e.message : String(e), i);
    }
  });
  for (const id of scratch.dirtyDocs())
    for (const t of [
      ...namedTargets(scratch.getDoc(id)!.data as JsonObject),
      ...namedDocuments(scratch.getDoc(id)!.data as JsonObject, scratch),
    ])
      scratch.apply(setDocField(id, t.pointer, t.value));
  const after = scratch.validate();
  const added = newProblems(before, after);
  const broken = added.filter(breaksStructure);
  if (broken.length > 0)
    throw new EditError('The result would not be a valid project', null, broken);

  // 09 § 9.7: network traffic needs the user. A feed the agent points somewhere else counts.
  const feeds = enabledFeeds(store);
  const opened = enabledFeeds(scratch)
    .filter((f) => !feeds.some((g) => g.url === f.url && (g.sendWrites || !f.sendWrites)))
    .map((f) => f.url);
  if (opened.length > 0)
    throw new EditError(
      `Only the user can turn on a data feed (${opened.join(', ')}). Leave "enabled" false and ask them to turn it on in the Data panel`,
      null,
    );

  const dirty = scratch.dirtyDocs();
  const removed = store.listDocs().filter((d) => scratch.getDoc(d.id) === undefined);
  const result: EditResult = {
    changed: dirty.length > 0 || removed.length > 0,
    changedDocs: [...dirty.map((id) => scratch.getDoc(id)!), ...removed].map((d) => ({
      id: d.id,
      name: docName(d),
      path: d.path,
    })),
    nodes: trial.nodes.filter(
      (n) => findNode((scratch.getDoc(n.doc)?.data ?? {}) as JsonObject, n.id) !== undefined,
    ),
    newProblems: added,
    solved: newProblems(after, before).length,
    errors: after.filter((p) => p.severity === 'error').length,
    warnings: after.filter((p) => p.severity === 'warning').length,
  };
  return { trial, result };
}

/**
 * Runs `ops` as one edit. Throws `EditError` (and changes nothing) when an operation fails or
 * the result would not be a valid project.
 */
export function editProject(
  store: ProjectStore,
  ops: readonly EditOp[],
  options: EditOptions,
): EditResult {
  const { trial, result } = tryEdit(store, ops, options);
  if (options.dryRun === true || !result.changed) return result;
  store.breakCoalescing();
  result.changed = store.apply(copyBack(store, trial.store, AGENT_LABEL + options.label)) !== null;
  store.breakCoalescing();
  return result;
}

/** What an edit does, for the user who allows it (11 § 11.7.5). */
export interface EditEffects {
  /** The layers and documents that are gone afterwards. */
  deleted: string[];
  /** The data sources that are new, different or gone. */
  data: string[];
  /** Anything else is new or different. */
  changed: boolean;
}

/** What `ops` would do. Throws like `editProject`, and changes nothing. */
export function effectsOfEdit(
  store: ProjectStore,
  ops: readonly EditOp[],
  options: EditOptions,
): EditEffects {
  const { trial } = tryEdit(store, ops, options);
  return effectsOf(store, trial.store, trial.reworked);
}

/** What a command would do, for example a quick fix. */
export function effectsOfCommand(store: ProjectStore, command: Command): EditEffects {
  const scratch = scratchCopy(store);
  const change = scratch.apply(command);
  return effectsOf(store, scratch, change?.docIds ?? []);
}

const KIND_WORD: Readonly<Record<DocKind, string>> = {
  project: 'project',
  screen: 'screen',
  component: 'component',
  scene3d: '3D scene',
  tokens: 'tokens',
  strings: 'language',
  data: 'data source',
  asset: 'asset',
};

/** A document as the user knows it. */
function userName(doc: Doc): string {
  const { name, locale } = doc.data;
  if (typeof name === 'string') return name;
  return typeof locale === 'string' ? locale : doc.path.replace(/\.meta\.json$/, '');
}

/** Compares two states of the project. `reworked`: documents where more than layers were removed. */
function effectsOf(
  before: ProjectSnapshot,
  after: ProjectStore,
  reworked: Iterable<string>,
): EditEffects {
  const out: EditEffects = { deleted: [], data: [], changed: false };
  const touched = new Set(after.dirtyDocs());
  for (const doc of before.listDocs()) {
    const now = after.getDoc(doc.id);
    if (now === undefined) {
      out.deleted.push(`the ${KIND_WORD[doc.kind]} ${userName(doc)}`);
      if (doc.kind === 'data') out.data.push(userName(doc));
    } else if (touched.has(doc.id))
      for (const node of goneNodes(doc.data as JsonObject, now.data as JsonObject))
        out.deleted.push(`${node} in ${userName(doc)}`);
  }
  for (const id of reworked) {
    const doc = after.getDoc(id);
    if (doc?.kind === 'data') out.data.push(userName(doc));
    else if (doc !== undefined) out.changed = true;
  }
  return out;
}

/** The layers that `after` does not have any more; of a group that is gone, only the group. */
function goneNodes(before: JsonObject, after: JsonObject): string[] {
  const left = new Set<JsonValue | undefined>();
  walkNodes(after, (n) => void left.add(n['id']));
  const gone: string[] = [];
  walkNodes(before, (n, at) => {
    if (left.has(n['id'])) return true;
    gone.push(at.parent === undefined ? 'everything' : String(n['name'] ?? n['id']));
    return false;
  });
  return gone;
}
