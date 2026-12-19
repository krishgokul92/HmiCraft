/**
 * The editor's adapter to `@hmicraft/model`: the one place that knows the model's command API.
 * Functions either return a `Command` for `store.apply`, or apply it themselves when the editor
 * needs a result (new ids).
 */
import {
  buildBundle,
  classifyDocument,
  collectNodeIds,
  collectNodeNames,
  createDocument,
  deleteDocument as modelDeleteDocument,
  duplicateDocument,
  duplicateNodes as modelDuplicateNodes,
  generateId,
  generateUniqueId,
  groupNodes as modelGroupNodes,
  insertNode as modelInsertNode,
  isIgnoredPath,
  kebabCase,
  KIND_FOLDER,
  KIND_SUFFIX,
  loadProject,
  moveNodes as modelMoveNodes,
  removeNodes as modelRemoveNodes,
  renameDocument,
  renameNode as modelRenameNode,
  serializeDocument,
  setDocField as modelSetDocField,
  setNodeEditorFlags,
  setProps as modelSetProps,
  ungroupNodes,
  uniqueName,
  nodePointer,
  escapePointerSegment,
  createComponentFromSelection,
  quickFixes as modelQuickFixes,
  relinkAssetFix,
  renameDuplicateFix,
  tokenUsages,
  type TokenUsage,
  addStringKey as modelAddStringKey,
  setString as modelSetString,
  type Command,
  type Doc,
  type DocKind,
  type JsonObject,
  type JsonValue,
  type PropChange,
  type Problem,
  type ProjectStore,
} from '@hmicraft/model';
import { check as checkExpr, exprTypeOfProp, type ExprType } from '@hmicraft/expr';
import type { Bundle } from '@hmicraft/runtime-core';
import type { DeviceProfile, PropertyType } from '@hmicraft/schema';

import { findNode, rootNode, type NodeData } from '../project/nodes';
import type { ModelApi, RecoveryCandidate } from '../project/session';

export const modelApi: ModelApi = {
  loadProject: (files) => loadProject(files),
  classifyDocument,
  isIgnoredPath,
};

export function newId(prefix: string): string {
  return generateId(prefix);
}

export function serialize(kind: DocKind, data: JsonObject): string {
  return serializeDocument(kind, data);
}

export function bundle(store: ProjectStore, assetUrl: (assetDoc: Doc) => string): Bundle {
  return buildBundle(store, { assetUrl });
}

type Edit = { nodeId: string; prop: string; value: unknown };

export function setProps(
  docId: string,
  edits: readonly Edit[],
  label: string,
  coalesceKey?: string,
): Command {
  return modelSetProps(
    docId,
    edits as readonly PropChange[],
    coalesceKey === undefined ? { label } : { label, coalesceKey },
  );
}

export function setDocField(
  docId: string,
  pointer: string,
  value: unknown,
  label: string,
): Command {
  return modelSetDocField(docId, pointer, value as JsonValue | undefined, { label });
}

export function insertNode(
  docId: string,
  parentId: string,
  index: number,
  node: NodeData,
): Command {
  return modelInsertNode(docId, parentId, node as unknown as JsonObject, index);
}

export function removeNodes(docId: string, ids: readonly string[]): Command {
  return modelRemoveNodes(docId, ids);
}

/** Moves nodes into `parentId`, before the child currently at `index` (paint order). */
export function moveNodes(
  docId: string,
  ids: readonly string[],
  parentId: string,
  index: number,
): Command {
  return modelMoveNodes(docId, ids, parentId, index);
}

/** Renames a node; P1: expressions reading it by name follow unless `updateReferences` is false. */
export function renameNode(
  docId: string,
  nodeId: string,
  name: string,
  opts: { updateReferences?: boolean } = {},
): Command {
  return modelRenameNode(docId, nodeId, name, opts);
}

export function setEditorFlags(
  docId: string,
  ids: readonly string[],
  flags: { locked?: boolean; hidden?: boolean },
): Command {
  return setNodeEditorFlags(docId, ids, flags);
}

export function deleteDocument(docId: string): Command {
  return modelDeleteDocument(docId);
}

/** Duplicates nodes 10 px down-right of the originals; returns the copies' ids. */
export function duplicateNodes(
  store: ProjectStore,
  docId: string,
  ids: readonly string[],
): string[] {
  const cmd = modelDuplicateNodes(docId, ids, { offset: { x: 10, y: 10 } });
  return store.apply(cmd) ? cmd.result.newIds : [];
}

/** Gives a node subtree fresh ids and names that are free in the document. */
function reidentify(node: NodeData, takenIds: Set<string>, takenNames: Set<string>): NodeData {
  const copy = JSON.parse(JSON.stringify(node)) as NodeData;
  const visit = (n: NodeData) => {
    n.id = generateUniqueId('n', (id) => takenIds.has(id));
    takenIds.add(n.id);
    n.name = uniqueName(n.name, (name) => takenNames.has(name));
    takenNames.add(n.name);
    for (const c of n.children ?? []) visit(c);
  };
  visit(copy);
  return copy;
}

let batchSeq = 0;

/**
 * Applies commands one after another as a single undo entry. Model commands locate nodes in the
 * state before they run, so they cannot be chained inside one command; sharing a coalesce key
 * gives each one fresh state and still merges them.
 */
function applyBatch(
  store: ProjectStore,
  label: string,
  commands: Iterable<() => Command | null>,
): boolean {
  const key = `batch:${++batchSeq}`;
  store.breakCoalescing();
  let changed = false;
  for (const make of commands) {
    const cmd = make();
    if (cmd && store.apply({ ...cmd, label, coalesceKey: key })) changed = true;
  }
  store.breakCoalescing();
  return changed;
}

/** Inserts copies of clipboard nodes (new ids, free names) on top of `parentId`; returns their ids. */
export function pasteNodes(
  store: ProjectStore,
  docId: string,
  parentId: string,
  nodes: readonly NodeData[],
): string[] {
  const doc = store.getDoc(docId);
  if (!doc) return [];
  const takenIds = new Set(collectNodeIds(doc.data as JsonObject));
  const takenNames = new Set(collectNodeNames(doc.data as JsonObject));
  const copies = nodes.map((n) => reidentify(n, takenIds, takenNames));
  const label = copies.length === 1 ? 'Paste' : `Paste ${copies.length} nodes`;
  const ok = applyBatch(
    store,
    label,
    copies.map((c) => () => modelInsertNode(docId, parentId, c as unknown as JsonObject)),
  );
  return ok ? copies.map((c) => c.id) : [];
}

export function groupNodes(
  docId: string,
  ids: readonly string[],
  group: NodeData,
  childPositions: readonly { id: string; x: number; y: number }[],
): Command {
  const x = typeof group.props?.x === 'number' ? group.props.x : 0;
  const y = typeof group.props?.y === 'number' ? group.props.y : 0;
  return modelGroupNodes(docId, ids, {
    x,
    y,
    id: group.id,
    name: group.name,
    childPositions: Object.fromEntries(childPositions.map((p) => [p.id, { x: p.x, y: p.y }])),
  });
}

export function ungroupNode(
  docId: string,
  id: string,
  childPositions: readonly { id: string; x: number; y: number }[],
): Command {
  return ungroupNodes(
    docId,
    [id],
    Object.fromEntries(childPositions.map((p) => [p.id, { x: p.x, y: p.y }])),
  );
}

/**
 * Bring forward/backward (07 § 7.3): moves each node `step` places within its parent (±1), or to
 * the front/back (±Infinity). One undo entry.
 */
export function reorderNodes(
  store: ProjectStore,
  docId: string,
  ids: readonly string[],
  step: number,
): void {
  const current = () => rootNode(store.getDoc(docId));
  const order = ids
    .map((id) => findNode(current(), id))
    .filter((h): h is NonNullable<typeof h> => h !== null && h.parent !== null)
    .sort((a, b) => (step > 0 ? b.index - a.index : a.index - b.index))
    .map((h) => h.node.id);
  applyBatch(
    store,
    step > 0 ? 'Bring forward' : 'Send backward',
    order.map((id) => () => {
      const h = findNode(current(), id);
      if (!h?.parent) return null;
      const count = h.parent.children?.length ?? 0;
      // `moveNodes` inserts before the child currently at `index`.
      const target =
        step === Infinity
          ? count
          : step === -Infinity
            ? 0
            : step > 0
              ? Math.min(count, h.index + 1 + step)
              : Math.max(0, h.index + step);
      return modelMoveNodes(docId, [id], h.parent.id, target);
    }),
  );
}

/** Replaces documents with their autosaved text, as one undoable change. */
export function restoreDocuments(
  _store: ProjectStore,
  candidates: readonly RecoveryCandidate[],
): Command {
  return {
    label: 'Restore autosave',
    run(draft) {
      for (const c of candidates) {
        const doc = draft.base.docByPath(c.path);
        const target = doc ? draft.doc(doc.id) : undefined;
        if (!target) continue;
        let data: JsonObject;
        try {
          data = JSON.parse(c.text) as JsonObject;
        } catch {
          continue;
        }
        for (const k of Object.keys(target)) delete target[k];
        Object.assign(target, data);
      }
    },
  };
}

function freePath(store: ProjectStore, kind: DocKind, name: string, subfolder = ''): string {
  const folder = subfolder === '' ? KIND_FOLDER[kind] : `${KIND_FOLDER[kind]}/${subfolder}`;
  const base = `${folder}/${kebabCase(name)}`;
  let path = `${base}${KIND_SUFFIX[kind]}`;
  for (let i = 2; store.docByPath(path); i++) path = `${base}-${i}${KIND_SUFFIX[kind]}`;
  return path;
}

/**
 * Creates a new screen or component with an empty root group; returns its id. `subfolder`
 * (e.g. `media`) puts the file under `screens/media/` (07 § 7.12; 04 § 4.1 subfolders only
 * organize).
 */
export function newHostDocument(
  store: ProjectStore,
  kind: 'screen' | 'component',
  name: string,
  device: DeviceProfile,
  subfolder = '',
): string | null {
  const id = generateUniqueId(
    kind === 'screen' ? 'scr' : 'cmp',
    (x) => store.getDoc(x) !== undefined,
  );
  const data: JsonObject =
    kind === 'screen'
      ? {
          format: 'hmicraft.screen',
          formatVersion: 1,
          id,
          name,
          designSize: [device.width, device.height],
          root: { id: 'n_root', type: 'group', name: 'root' },
        }
      : {
          format: 'hmicraft.component',
          formatVersion: 1,
          id,
          name,
          root: { id: 'n_root', type: 'group', name: 'root', props: { width: 200, height: 100 } },
        };
  return store.apply(createDocument({ kind, path: freePath(store, kind, name, subfolder), data }))
    ? id
    : null;
}

/**
 * A free name for a new document of a kind: `base`, else `base 2`, `base 3`… (07 § 7.12: new
 * items are made at once and named in place).
 */
export function freeDocName(store: ProjectStore, kind: DocKind, base: string): string {
  const taken = new Set(
    store.listDocs(kind).map((d) => (typeof d.data.name === 'string' ? d.data.name : '')),
  );
  let name = base;
  for (let i = 2; taken.has(name); i++) name = `${base} ${i}`;
  return name;
}

/**
 * Renames a screen or component and its file (07 § 7.12: "Rename renames the file"). `subfolder`
 * moves it to that subfolder of its kind's folder (`''`: the folder itself); null keeps it where
 * it is.
 */
export function renameHostDocument(
  store: ProjectStore,
  docId: string,
  name: string,
  subfolder: string | null = null,
): void {
  const doc = store.getDoc(docId);
  if (!doc) return;
  const folder =
    subfolder === null
      ? doc.path.slice(0, doc.path.lastIndexOf('/') + 1)
      : subfolder === ''
        ? `${KIND_FOLDER[doc.kind]}/`
        : `${KIND_FOLDER[doc.kind]}/${subfolder}/`;
  const base = `${folder}${kebabCase(name)}`;
  let path = `${base}${KIND_SUFFIX[doc.kind]}`;
  for (let i = 2; store.docByPath(path) && path !== doc.path; i++)
    path = `${base}-${i}${KIND_SUFFIX[doc.kind]}`;
  store.apply(renameDocument(docId, path, { name }));
}

export function duplicateHostDocument(store: ProjectStore, docId: string): string | null {
  const cmd = duplicateDocument(docId);
  return store.apply(cmd) ? cmd.result.docId : null;
}

/** Names of documents that mention `docId` (for the delete confirmation, 07 § 7.12). */
export function referencesTo(store: ProjectStore, docId: string): string[] {
  const needle = `"${docId}"`;
  return store
    .listDocs()
    .filter((d) => d.id !== docId && JSON.stringify(d.data).includes(needle))
    .map((d) => (typeof d.data.name === 'string' ? d.data.name : d.path));
}

/** Creates the meta document of an imported image or font file (02 § 2.12); returns its id. */
export function createAssetMeta(
  store: ProjectStore,
  relPath: string,
  kind: 'image' | 'font',
  fileName: string,
  stats: { width: number; height: number } | null = null,
): string | null {
  const id = generateUniqueId('ast', (x) => store.getDoc(x) !== undefined);
  const data: JsonObject = { format: 'hmicraft.asset', formatVersion: 1, id, kind };
  if (kind === 'image' && stats) data.stats = { width: stats.width, height: stats.height };
  if (kind === 'font') {
    // Family guessed from the file name ("Inter-Variable.ttf" → "Inter"); editable later.
    data.family = fileName.replace(/\.[^.]+$/, '').split(/[-_ ]/)[0] || fileName;
  }
  return store.apply(createDocument({ kind: 'asset', path: `${relPath}.meta.json`, data }))
    ? id
    : null;
}

// ---- M2: params, tokens, strings, expressions ---------------------------------------------------

/** JSON Pointer of a node in a document, or null. */
export function nodePointerOf(store: ProjectStore, docId: string, nodeId: string): string | null {
  const doc = store.getDoc(docId);
  return doc ? (nodePointer(doc.data as JsonObject, nodeId) ?? null) : null;
}

export function escapePointer(segment: string): string {
  return escapePointerSegment(segment);
}

const TOKEN_TYPES_FOR: Readonly<Record<string, readonly string[]>> = {
  color: ['color'],
  paint: ['color', 'paint'],
  number: ['number'],
  integer: ['number'],
  string: ['string'],
  text: ['string'],
  assetRef: ['assetRef'],
};

/** Tokens usable for a prop type, with their value in `theme` (aliases followed). */
export function tokensFor(
  store: ProjectStore,
  propType: string,
  theme: string,
): { name: string; type: string; resolved: unknown }[] {
  const tokens = store.getDoc('tokens')?.data.tokens;
  if (!tokens || typeof tokens !== 'object' || Array.isArray(tokens)) return [];
  const table = tokens as Record<
    string,
    { type?: string; value?: unknown; values?: Record<string, unknown> }
  >;
  const allowed = TOKEN_TYPES_FOR[propType] ?? [];
  const resolve = (name: string, depth = 0): unknown => {
    const t = table[name];
    if (!t || depth > 16) return undefined;
    const v = t.values?.[theme] ?? t.value;
    return typeof v === 'object' && v !== null && '$token' in v
      ? resolve(String((v as { $token: unknown }).$token), depth + 1)
      : v;
  };
  return Object.entries(table)
    .filter(([, t]) => allowed.includes(String(t.type)))
    .map(([name, t]) => ({ name, type: String(t.type), resolved: resolve(name) }))
    .sort((a, b) => (a.name < b.name ? -1 : 1));
}

/** Adds a string key to every locale file (07 § 7.6 "New key…"); see the model's `addStringKey`. */
export function addStringKey(store: ProjectStore, key: string, text: string): void {
  store.apply(modelAddStringKey(key, text));
}

/** A file-name form of a name (`Drive Demo` → `drive-demo`). */
export function kebabName(name: string): string {
  return kebabCase(name);
}

/**
 * Writes many translations as one undo step (07 § 7.16 CSV import, P1). Missing strings documents
 * are created, as `setString` does.
 */
export function importStrings(
  edits: readonly { locale: string; key: string; value: string }[],
  label: string,
): Command {
  const commands = edits.map((e) => modelSetString(e.locale, e.key, e.value));
  return {
    label,
    run(draft) {
      for (const c of commands) c.run(draft);
    },
  };
}

const ANY: ExprType = { kind: 'any' };
/** Root names a binding may read in a node prop (06 § 6.4); their fields are checked at runtime. */
const BINDING_ROOTS: Readonly<Record<string, ExprType>> = {
  data: ANY,
  param: ANY,
  item: ANY,
  index: { kind: 'number' },
  self: ANY,
  parent: ANY,
  nodes: ANY,
  state: ANY,
  theme: { kind: 'string' },
  locale: { kind: 'string' },
  screen: { kind: 'object', fields: { width: { kind: 'number' }, height: { kind: 'number' } } },
  device: { kind: 'object', fields: { id: { kind: 'string' }, class: { kind: 'string' } } },
  time: { kind: 'object', fields: { now: { kind: 'number' }, ms: { kind: 'number' } } },
};

/** Static problems of a binding expression assigned to a prop of `propType` (06 § 6.8). */
export function bindingErrors(source: string, propType: string): string[] {
  return checkExpr(source, {
    roots: BINDING_ROOTS,
    expected: exprTypeOfProp({ type: propType as PropertyType }),
  })
    .filter((d) => d.severity === 'error')
    .map((d) => d.message);
}

/**
 * A quick fix as the Problems panel offers it (07 § 7.9). Fixes that take input say which:
 * `asset` comes with the assets that fit, `name` may be left blank for an automatic name.
 */
export interface EditorQuickFix {
  label: string;
  needsInput?: 'asset' | 'name';
  choices?: readonly { id: string; label: string }[];
  /** Applies the fix; returns false if the input does not work (e.g. an invalid name). */
  run(input?: string): boolean;
}

/** The first quick fix for a problem, or null. */
export function quickFixFor(store: ProjectStore, problem: Problem): EditorQuickFix | null {
  const fix = modelQuickFixes(store, problem)[0];
  if (!fix) return null;
  const apply = (command: Command | null | undefined): boolean => {
    if (!command) return false;
    try {
      store.apply(command);
      return true;
    } catch {
      return false;
    }
  };
  if (fix.needsInput === 'asset') {
    const choices = store
      .listDocs('asset')
      .filter((d) => relinkAssetFix(store, problem, d.id) !== null)
      .map((d) => ({ id: d.id, label: d.path.replace(/\.meta\.json$/, '') }));
    return {
      label: fix.title,
      needsInput: 'asset',
      choices,
      run: (id) => id !== undefined && apply(relinkAssetFix(store, problem, id)),
    };
  }
  if (fix.needsInput === 'name') {
    return {
      label: fix.title,
      needsInput: 'name',
      run: (name) => apply(renameDuplicateFix(store, problem, name?.trim() || undefined)),
    };
  }
  return { label: fix.title, run: () => apply(fix.command) };
}

/** Where a token is used (07 § 7.16 "A filter shows where a token is used"). */
export function tokenUsagesOf(store: ProjectStore, name: string): readonly TokenUsage[] {
  return tokenUsages(store, name);
}

// ---- M2: model commands for tokens, strings, components, quick fixes --------------------------

export {
  addEvent,
  addParam,
  deleteStringKey,
  deleteToken,
  exposeAsParam,
  removeEvent,
  removeParam,
  renameParam,
  renameStringKey,
  renameToken,
  setString,
  setToken,
  setTokenValue,
  updateParam,
} from '@hmicraft/model';

// ---- M3: behaviour authoring (triggers, state groups, recording, data) -----------------------

export {
  addDataField,
  createDataSource,
  kebabCase,
  renameDataSource,
  addState,
  addStateGroup,
  moveStateGroup,
  recordPropChanges,
  removeDataField,
  removeState,
  removeStateGroup,
  removeStateOverride,
  renameDataField,
  renameState,
  renameStateGroup,
  setAutoElse,
  setAutoRules,
  setDataFeed,
  setDataFieldKind,
  setDesignValue,
  setInitialState,
  setSignalParams,
  setStateGroupTransition,
  setStateOverride,
  triggerEventsFor,
  updateDataField,
  type AutoRule,
  type DataFieldKind,
  type OverrideKey,
  type SignalParams,
  type TriggerEventChoice,
} from '@hmicraft/model';

// ---- P1 CAN signals (02 § 2.13.1, 07 § 7.10) ---------------------------------------------------

export {
  importCanCatalog,
  importCanCatalogNew,
  removeCanCatalog,
  setDataFieldCan,
  type CanImportOptions,
  type CanLink,
  type CanMessageDef,
} from '@hmicraft/model';

// ---- P0 behavior authoring: event args, from → to transitions -------------------------------

export { setEventArgs, setStateTransitionRule, type StateTiming } from '@hmicraft/model';

// ---- M4: animation authoring (Timeline, auto-key) ---------------------------------------------

export {
  addAnimation,
  addAnimationLayer,
  addTrack,
  animationLayerNames,
  moveAnimationLayer,
  removeAnimationLayer,
  renameAnimationLayer,
  setAnimationLayer,
  animationNamesOf,
  freeAnimationName,
  moveKeys,
  recordAnimationKeys,
  removeAnimation,
  removeKeys,
  removeTrack,
  renameAnimation,
  setAnimationSettings,
  setKeys,
  setTrackLeadEasing,
  updateKeys,
  type AnimationLayerInit,
  type AnimationSettings,
  type KeyEdit as AnimationKeyEdit,
  type KeyMove as AnimationKeyMove,
  type KeyRef as AnimationKeyRef,
  type KeyUpdate as AnimationKeyUpdate,
} from '@hmicraft/model';

// ---- M5: 3D scenes, model and environment assets ---------------------------------------------

export {
  add3dNode,
  budgetReport,
  createAssetMeta as createAssetMetaCommand,
  createScene3d,
  createSceneFromModel,
  modelInfoAt,
  updateAssetMeta,
  type AssetMetaInit,
  type ModelStatsInit,
} from '@hmicraft/model';

// ---- P1: node-rename refactoring (01 § 1.6) -----------------------------------------------------

export {
  isIdentifier,
  previewNodeRename,
  type NodeNameReference,
  type NodeRenamePreview,
} from '@hmicraft/model';

// ---- Project settings: themes, locales, device profiles (02 § 2.10, § 2.11, § 2.15) -----------

export {
  DEVICE_CLASSES,
  DEVICE_LIMITS,
  addDeviceProfile,
  addLocale,
  addTheme,
  deviceProfileIdFor,
  isLocaleCode,
  removeDeviceProfile,
  removeLocale,
  removeTheme,
  setActiveDeviceProfile,
  setDefaultLocale,
  setDefaultTheme,
  updateDeviceProfile,
  type DeviceClass,
  type DeviceLimitKey,
  type DeviceProfileChanges,
  type JsonObject,
} from '@hmicraft/model';

// ---- Assets panel (07 § 7.11): re-link to another file name, size readout --------------------

export { imageDimensions, renameDocument as moveDocument, textureBytes } from '@hmicraft/model';

/**
 * Create component from selection (07 § 7.13): moves sibling nodes into a new component and puts
 * an instance in their place. Returns the new component and instance ids, or null.
 */
export function createComponent(
  store: ProjectStore,
  docId: string,
  nodeIds: readonly string[],
  name: string,
  bounds: { x: number; y: number; width: number; height: number },
): { componentId: string; instanceId: string } | null {
  const cmd = createComponentFromSelection(docId, nodeIds, {
    name,
    path: freePath(store, 'component', name),
    bounds,
  });
  return store.apply(cmd) ? cmd.result : null;
}
