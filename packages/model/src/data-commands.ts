/**
 * Data source commands for the Data panel (07 § 7.10, 02 § 2.13).
 *
 * Fields are addressed by a dotted path relative to the data source: `"speed"`, or
 * `"doors.frontLeft"` through `object` fields. (Lists of records are `value` fields of type
 * `list`; their elements are values, not fields.)
 *
 * **Renames rewrite references project-wide.** `renameDataField` and `renameDataSource` rewrite
 * `data.<source>.<…>` reads in every expression (on the expr AST, `['…']` steps included, paths
 * below the renamed field too), `setData` `path` arguments and `dataChanged` `path` filters.
 * Removing a field leaves references for validation to report.
 */
import { applyLeafEdits, renameKeyInPlace } from './draft-utils';
import { draftData, type CommandWithResult } from './commands';
import {
  findLeafEdits,
  isExpressionKey,
  renameDataPathInExpression,
  renameDataPathString,
} from './expr-rewrite';
import { isFeedUrl } from './feeds';
import { ID_PREFIX, generateUniqueId, isIdentifier, isValidId, type Rng } from './ids';
import { cloneJson, deepEqual, isJsonObject } from './json';
import { classifyDocument, kebabCase, normalizeRelPath } from './paths';
import { pathTaken } from './snapshot';
import type { Command, DocId, DraftProject, JsonObject, JsonValue } from './types';

/** Data field kinds (02 § 2.13). */
export type DataFieldKind = 'value' | 'object' | 'signal' | 'sequence';

/** Signal waves (02 § 2.13, 05 § 5.9). */
export type SignalWave =
  'sine' | 'triangle' | 'saw' | 'square' | 'ramp' | 'randomWalk' | 'constant';

/** Signal parameters to change; `undefined` removes one (back to its default). */
export interface SignalParams {
  wave?: SignalWave;
  min?: number | undefined;
  max?: number | undefined;
  periodMs?: number | undefined;
  phase?: number | undefined;
  integer?: boolean | undefined;
  seed?: number | undefined;
  stepPerSec?: number | undefined;
}

/** Field changes: `undefined` removes a field. */
export type DataFieldChanges = Readonly<Record<string, JsonValue | undefined>>;

const KIND_KEYS: Readonly<Record<DataFieldKind, ReadonlySet<string>>> = {
  value: new Set(['kind', 'type', 'value', 'writable', 'designValue', 'can']),
  object: new Set(['kind', 'fields', 'designValue']),
  signal: new Set([
    'kind',
    'type',
    'wave',
    'min',
    'max',
    'periodMs',
    'phase',
    'stepPerSec',
    'seed',
    'integer',
    'designValue',
    'can',
  ]),
  sequence: new Set([
    'kind',
    'type',
    'source',
    'column',
    'timeColumn',
    'timeUnit',
    'sampleMs',
    'loop',
    'interpolate',
    'designValue',
    'can',
  ]),
};

const REQUIRED: Readonly<Record<DataFieldKind, readonly string[]>> = {
  value: ['type', 'value'],
  object: ['fields'],
  signal: ['wave'],
  sequence: ['source', 'column'],
};

const VALUE_TYPES = new Set(['number', 'integer', 'boolean', 'string', 'color', 'list', 'object']);
const WAVES = new Set(['sine', 'triangle', 'saw', 'square', 'ramp', 'randomWalk', 'constant']);

function isKind(k: unknown): k is DataFieldKind {
  return k === 'value' || k === 'object' || k === 'signal' || k === 'sequence';
}

export function splitFieldPath(fieldPath: string): string[] {
  const segs = fieldPath.split('.');
  if (segs.some((s) => s === '')) throw new Error(`Bad field path "${fieldPath}"`);
  return segs;
}

/** Throws unless `def` is a well-formed field definition (recursively for object fields). */
export function checkFieldDef(def: JsonObject): void {
  const kind = def['kind'];
  if (!isKind(kind)) throw new Error(`Unknown data field kind "${String(kind)}"`);
  for (const k of Object.keys(def))
    if (!KIND_KEYS[kind].has(k)) throw new Error(`A ${kind} field has no "${k}"`);
  for (const k of REQUIRED[kind])
    if (def[k] === undefined) throw new Error(`A ${kind} field needs "${k}"`);
  if (kind === 'value' && !VALUE_TYPES.has(String(def['type'])))
    throw new Error(`Unknown value type "${String(def['type'])}"`);
  if (kind === 'signal' && !WAVES.has(String(def['wave'])))
    throw new Error(`Unknown wave "${String(def['wave'])}"`);
  if (kind === 'object') {
    const fields = def['fields'];
    if (!isJsonObject(fields)) throw new Error('An object field needs a "fields" map');
    for (const [name, f] of Object.entries(fields)) {
      if (!isIdentifier(name)) throw new Error(`"${name}" is not a valid field name`);
      if (!isJsonObject(f)) throw new Error(`Field "${name}" must be an object`);
      checkFieldDef(f);
    }
  }
}

export function checkDataDoc(draft: DraftProject, docId: DocId): JsonObject {
  const doc = draft.base.getDoc(docId);
  if (doc === undefined) throw new Error(`No document "${docId}"`);
  if (doc.kind !== 'data') throw new Error(`"${docId}" is not a data source`);
  return doc.data;
}

/** The fields map holding the field at `segs` (all but the last segment must be object fields). */
export function parentMap(
  data: JsonObject,
  segs: readonly string[],
  fieldPath: string,
): JsonObject {
  let map = data['fields'];
  for (const seg of segs.slice(0, -1)) {
    const f = isJsonObject(map) && Object.hasOwn(map, seg) ? map[seg] : undefined;
    if (!isJsonObject(f) || f['kind'] !== 'object')
      throw new Error(`"${seg}" in "${fieldPath}" is not an object field`);
    map = f['fields'];
  }
  if (!isJsonObject(map)) throw new Error(`No fields at "${fieldPath}"`);
  return map;
}

/** The field at a path (base or draft data); throws if missing. */
export function fieldAt(data: JsonObject, fieldPath: string): JsonObject {
  const segs = splitFieldPath(fieldPath);
  const map = parentMap(data, segs, fieldPath);
  const name = segs[segs.length - 1] ?? '';
  const f = Object.hasOwn(map, name) ? map[name] : undefined;
  if (!isJsonObject(f)) throw new Error(`No data field "${fieldPath}"`);
  return f;
}

function withCoalesce(cmd: Command, coalesceKey: string | undefined): Command {
  if (coalesceKey !== undefined) cmd.coalesceKey = coalesceKey;
  return cmd;
}

/** Rewrites `data.<prefix…>` references to rename the prefix's last segment, project-wide. */
function rewriteDataRefs(draft: DraftProject, prefix: readonly string[], to: string): void {
  for (const doc of draft.base.listDocs()) {
    if (doc.kind === 'strings' || doc.kind === 'asset' || doc.kind === 'data') continue;
    const edits = findLeafEdits(doc.data, (v, k, holder) => {
      if (isExpressionKey(k)) return renameDataPathInExpression(v, prefix, to);
      if (k === 'path' && (holder['action'] === 'setData' || holder['on'] === 'dataChanged'))
        return renameDataPathString(v, prefix, to);
      // The buttons of the client demo (07 § 7.25).
      if (k === 'path' && doc.kind === 'project') return renameDataPathString(v, prefix, to);
      return undefined;
    });
    if (edits.length > 0) applyLeafEdits(draftData(draft, doc.id), edits);
  }
}

// ---- sources ---------------------------------------------------------------------------------

/** Options of `createDataSource`. */
export interface CreateDataSourceOptions {
  /** `data.<name>`: an identifier, unique among the project's data sources (02 § 2.13). */
  name: string;
  /** A `ds_…` id; default a new one. */
  id?: string;
  /** Project-relative `data/…/*.data.json` path; default `data/<kebab-name>.data.json` (free). */
  path?: string;
  /** Initial fields (`name → { kind, … }`), checked like `addDataField`'s. Default none. */
  fields?: JsonObject;
  rng?: Rng;
}

/** What `createDataSource` created. */
export interface DataSourceCreated {
  docId: DocId;
  path: string;
}

/**
 * Creates a data source document (02 § 2.13, 07 § 7.12 "New"): `{ format: "hmicraft.data", id,
 * name, fields }`, mounted at `data.<name>`. Initial fields come in the same undo entry, e.g. the
 * sequences bound to an imported CSV (07 § 7.10). Throws for a name that is not an identifier or
 * is taken, a bad field, a used id or a path outside `data/`.
 */
export function createDataSource(
  opts: CreateDataSourceOptions,
): CommandWithResult<DataSourceCreated> {
  const { name } = opts;
  if (!isIdentifier(name)) throw new Error(`"${name}" is not a valid data source name`);
  const fields = opts.fields ?? {};
  for (const [fieldName, f] of Object.entries(fields)) {
    if (!isIdentifier(fieldName)) throw new Error(`"${fieldName}" is not a valid field name`);
    if (!isJsonObject(f)) throw new Error(`Field "${fieldName}" must be an object`);
    checkFieldDef(f);
  }
  if (opts.id !== undefined && !isValidId(opts.id, ID_PREFIX.data))
    throw new Error(`"${opts.id}" is not a data source id (ds_…)`);
  let path: string | undefined;
  if (opts.path !== undefined) {
    path = normalizeRelPath(opts.path);
    if (classifyDocument(path) !== 'data') throw new Error(`"${path}" is not a data source path`);
  }
  const result: DataSourceCreated = { docId: '', path: '' };
  return {
    label: `New data source ${name}`,
    result,
    run(draft) {
      const base = draft.base;
      if (base.listDocs('data').some((d) => d.data['name'] === name))
        throw new Error(`Data source "${name}" already exists`);
      let id = opts.id;
      if (id !== undefined) {
        if (base.getDoc(id) !== undefined) throw new Error(`Document id "${id}" is already used`);
      } else id = generateUniqueId(ID_PREFIX.data, (x) => base.getDoc(x) !== undefined, opts.rng);
      let file = path;
      if (file === undefined) {
        const stem = `data/${kebabCase(name)}`;
        file = `${stem}.data.json`;
        for (let n = 2; pathTaken(base, file); n++) file = `${stem}-${n}.data.json`;
      }
      draft.addDoc({
        id,
        kind: 'data',
        path: file,
        data: { format: 'hmicraft.data', formatVersion: 1, id, name, fields: cloneJson(fields) },
      });
      result.docId = id;
      result.path = file;
    },
  };
}

// ---- fields ----------------------------------------------------------------------------------

/**
 * Adds a field (`{ kind, … }`, 02 § 2.13) at `fieldPath`, e.g. `"doors.rearLeft"` inside the
 * object field `doors`, at `index` among its siblings (default: last). Throws for a bad
 * definition, a name that is not an identifier or is taken.
 */
export function addDataField(
  docId: DocId,
  fieldPath: string,
  def: JsonObject,
  opts: { index?: number } = {},
): Command {
  const segs = splitFieldPath(fieldPath);
  const name = segs[segs.length - 1] ?? '';
  if (!isIdentifier(name)) throw new Error(`"${name}" is not a valid field name`);
  checkFieldDef(def);
  return {
    label: `Add data field ${name}`,
    run(draft) {
      const base = checkDataDoc(draft, docId);
      if (Object.hasOwn(parentMap(base, segs, fieldPath), name))
        throw new Error(`Data field "${fieldPath}" already exists`);
      const doc = draftData(draft, docId);
      if (!isJsonObject(doc['fields'])) doc['fields'] = {};
      const map = parentMap(doc, segs, fieldPath);
      const entries = Object.entries(map);
      const i =
        opts.index === undefined
          ? entries.length
          : Math.max(0, Math.min(Math.trunc(opts.index), entries.length));
      if (i === entries.length) {
        map[name] = cloneJson(def);
        return;
      }
      for (const [k] of entries) delete map[k];
      entries.splice(i, 0, [name, cloneJson(def)]);
      for (const [k, v] of entries) map[k] = v;
    },
  };
}

/** Removes a field (with its subfields). References are left for validation to report. */
export function removeDataField(docId: DocId, fieldPath: string): Command {
  const segs = splitFieldPath(fieldPath);
  const name = segs[segs.length - 1] ?? '';
  return {
    label: `Delete data field ${name}`,
    run(draft) {
      fieldAt(checkDataDoc(draft, docId), fieldPath);
      delete parentMap(draftData(draft, docId), segs, fieldPath)[name];
    },
  };
}

/**
 * Renames a field, keeping its place, and rewrites its references project-wide (see the module
 * comment). Throws if a sibling has the name.
 */
export function renameDataField(docId: DocId, fieldPath: string, name: string): Command {
  if (!isIdentifier(name)) throw new Error(`"${name}" is not a valid field name`);
  const segs = splitFieldPath(fieldPath);
  const from = segs[segs.length - 1] ?? '';
  return {
    label: `Rename data field ${from} to ${name}`,
    run(draft) {
      const base = checkDataDoc(draft, docId);
      fieldAt(base, fieldPath);
      if (from === name) return;
      if (Object.hasOwn(parentMap(base, segs, fieldPath), name))
        throw new Error(`Data field "${name}" already exists`);
      const source = base['name'];
      if (typeof source === 'string') rewriteDataRefs(draft, [source, ...segs], name);
      renameKeyInPlace(parentMap(draftData(draft, docId), segs, fieldPath), from, name);
    },
  };
}

/**
 * Renames a data source (`data.<name>`, 02 § 2.13) and rewrites its references project-wide.
 * With `path`, also moves its file, in the same undo entry. Throws if another data source has
 * the name.
 */
export function renameDataSource(
  docId: DocId,
  name: string,
  opts: { path?: string } = {},
): Command {
  if (!isIdentifier(name)) throw new Error(`"${name}" is not a valid data source name`);
  return {
    label: `Rename data source to ${name}`,
    run(draft) {
      const base = checkDataDoc(draft, docId);
      const from = base['name'];
      if (opts.path !== undefined) draft.setPath(docId, opts.path);
      if (from === name) return;
      if (draft.base.listDocs('data').some((d) => d.id !== docId && d.data['name'] === name))
        throw new Error(`Data source "${name}" already exists`);
      if (typeof from === 'string') {
        this.label = `Rename data source ${from} to ${name}`;
        rewriteDataRefs(draft, [from], name);
      }
      draftData(draft, docId)['name'] = name;
    },
  };
}

/**
 * Changes fields of a field definition (`type`, `value`, `writable`, signal and sequence
 * parameters, `designValue`); `undefined` removes one and `writable: true` (the default) is
 * stored as no `writable`. The kind cannot change this way (use `setDataFieldKind`), nor nested
 * `fields` (use the field commands); keys the kind does not have and removing required ones
 * throw. Pass a `coalesceKey` while a field keeps focus or a slider is dragged.
 */
export function updateDataField(
  docId: DocId,
  fieldPath: string,
  changes: DataFieldChanges,
  opts: { coalesceKey?: string; label?: string } = {},
): Command {
  if (Object.hasOwn(changes, 'kind')) throw new Error('Use setDataFieldKind to change the kind');
  if (Object.hasOwn(changes, 'fields')) throw new Error('Use the field commands for subfields');
  const name = fieldPath.slice(fieldPath.lastIndexOf('.') + 1);
  return withCoalesce(
    {
      label: opts.label ?? `Change data field ${name}`,
      run(draft) {
        const baseField = fieldAt(checkDataDoc(draft, docId), fieldPath);
        const kind = baseField['kind'];
        if (!isKind(kind)) throw new Error(`Unknown data field kind "${String(kind)}"`);
        const next: JsonObject = { ...baseField };
        for (const [k, v] of Object.entries(changes)) {
          if (!KIND_KEYS[kind].has(k)) throw new Error(`A ${kind} field has no "${k}"`);
          if (v === undefined || (k === 'writable' && v === true)) delete next[k];
          else next[k] = v;
        }
        checkFieldDef(next);
        const field = fieldAt(draftData(draft, docId), fieldPath);
        for (const [k, v] of Object.entries(changes)) {
          if (v === undefined || (k === 'writable' && v === true)) {
            if (Object.hasOwn(field, k)) delete field[k];
          } else if (!Object.hasOwn(field, k) || !deepEqual(field[k], v)) field[k] = cloneJson(v);
        }
      },
    },
    opts.coalesceKey,
  );
}

/** A data source's external feed settings (P1, 02 § 2.13 `feed`, 08 § 8.5). */
export interface DataFeedSettings {
  /** `ws://` or `wss://` URL. */
  url: string;
  /** Off unless true (09 § 9.7: no network traffic unless the user enables a feed). */
  enabled?: boolean;
  /** Send a `write` message for each `setData` under the branch. */
  sendWrites?: boolean;
}

/**
 * Sets (or with `null` removes) a data source's external WebSocket feed (P1, 02 § 2.13, 08 §
 * 8.5). `enabled` and `sendWrites` are stored only when true. Throws for a URL that is not
 * `ws://` or `wss://`.
 */
export function setDataFeed(docId: DocId, feed: DataFeedSettings | null): Command {
  let next: JsonObject | null = null;
  if (feed !== null) {
    const url = feed.url.trim();
    if (!isFeedUrl(url)) throw new Error(`"${feed.url}" is not a ws:// or wss:// URL`);
    next = { url };
    if (feed.enabled === true) next['enabled'] = true;
    if (feed.sendWrites === true) next['sendWrites'] = true;
  }
  return {
    label: feed === null ? 'Remove data feed' : 'Change data feed',
    run(draft) {
      checkDataDoc(draft, docId);
      const doc = draftData(draft, docId);
      if (next === null) {
        if (Object.hasOwn(doc, 'feed')) delete doc['feed'];
      } else if (!deepEqual(doc['feed'], next)) {
        doc['feed'] = cloneJson(next);
      }
    },
  };
}

/**
 * Changes signal parameters (`wave`, `min`, `max`, `periodMs`, `phase`, `integer`, `seed`,
 * `stepPerSec`; 02 § 2.13, 05 § 5.9). Throws for a field that is not a signal.
 */
export function setSignalParams(
  docId: DocId,
  fieldPath: string,
  params: SignalParams,
  opts: { coalesceKey?: string } = {},
): Command {
  const changes: Record<string, JsonValue | undefined> = {};
  for (const [k, v] of Object.entries(params) as [string, JsonValue | undefined][]) changes[k] = v;
  const inner = updateDataField(docId, fieldPath, changes, {
    ...opts,
    label: `Change signal ${fieldPath.slice(fieldPath.lastIndexOf('.') + 1)}`,
  });
  return withCoalesce(
    {
      label: inner.label,
      run(draft) {
        const field = fieldAt(checkDataDoc(draft, docId), fieldPath);
        if (field['kind'] !== 'signal') throw new Error(`"${fieldPath}" is not a signal`);
        inner.run(draft);
      },
    },
    opts.coalesceKey,
  );
}

/**
 * Sets the value the design canvas uses for a field (`designValue`, 05 § 5.16); `undefined`
 * removes it (signals then use (min + max)/2, value fields their `value`).
 */
export function setDesignValue(
  docId: DocId,
  fieldPath: string,
  value: JsonValue | undefined,
  opts: { coalesceKey?: string } = {},
): Command {
  return updateDataField(
    docId,
    fieldPath,
    { designValue: value },
    { ...opts, label: `Change design value of ${fieldPath.slice(fieldPath.lastIndexOf('.') + 1)}` },
  );
}

/** A numeric field's current design-time number. */
function designNumber(f: JsonObject): number | undefined {
  const d = f['designValue'];
  if (typeof d === 'number') return d;
  switch (f['kind']) {
    case 'value':
      return typeof f['value'] === 'number' ? f['value'] : undefined;
    case 'signal': {
      const min = typeof f['min'] === 'number' ? f['min'] : 0;
      const max = typeof f['max'] === 'number' ? f['max'] : 1;
      const mid = (min + max) / 2;
      return f['integer'] === true ? Math.round(mid) : mid;
    }
    default:
      return undefined;
  }
}

/**
 * Changes a field's kind between `value` (number or integer), `signal` and `sequence` (02 §
 * 2.13). The new definition keeps the design-time value:
 * - to `signal`: a sine wave centred on the value (`min`/`max` = 0 and twice the value, or ±1
 *   around 0), `integer` for integer values; an existing `designValue` is kept;
 * - to `value`: type `number` (`integer` for integer signals), value = the design value
 *   (`designValue`, else the signal's (min + max)/2, else 0);
 * - to `sequence`: needs `source` (a CSV asset) and `column` in `defaults`; `designValue` kept.
 * `defaults` adds or overrides fields of the new definition. Object fields and non-numeric value
 * fields cannot change kind.
 */
export function setDataFieldKind(
  docId: DocId,
  fieldPath: string,
  kind: 'value' | 'signal' | 'sequence',
  opts: { defaults?: JsonObject } = {},
): Command {
  return {
    label: `Make ${fieldPath.slice(fieldPath.lastIndexOf('.') + 1)} a ${kind}`,
    run(draft) {
      const f = fieldAt(checkDataDoc(draft, docId), fieldPath);
      const from = f['kind'];
      if (from === kind) return;
      if (from === 'object') throw new Error('An object field cannot change kind');
      if (from === 'value' && f['type'] !== 'number' && f['type'] !== 'integer')
        throw new Error(`A ${String(f['type'])} value cannot become a ${kind}`);
      const v = designNumber(f);
      const integer =
        (from === 'value' && f['type'] === 'integer') ||
        (from === 'signal' && f['integer'] === true);
      let next: JsonObject;
      if (kind === 'signal') {
        next = { kind: 'signal', wave: 'sine' };
        if (from === 'value' && v !== undefined) {
          next['min'] = v > 0 ? 0 : v < 0 ? 2 * v : -1;
          next['max'] = v > 0 ? 2 * v : v < 0 ? 0 : 1;
        }
        if (integer) next['integer'] = true;
      } else if (kind === 'value') {
        const value = v ?? 0;
        next = {
          kind: 'value',
          type: integer ? 'integer' : 'number',
          value: integer ? Math.round(value) : value,
        };
      } else next = { kind: 'sequence' };
      if (kind !== 'value' && f['designValue'] !== undefined)
        next['designValue'] = f['designValue'];
      // A CAN link stays with the field (02 § 2.13.1).
      if (f['can'] !== undefined) next['can'] = cloneJson(f['can']);
      if (opts.defaults !== undefined) {
        for (const [k, val] of Object.entries(opts.defaults)) next[k] = cloneJson(val);
        next['kind'] = kind;
      }
      checkFieldDef(next);
      const segs = splitFieldPath(fieldPath);
      parentMap(draftData(draft, docId), segs, fieldPath)[segs[segs.length - 1] ?? ''] = next;
    },
  };
}
