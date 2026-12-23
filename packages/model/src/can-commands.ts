/**
 * CAN commands (P1, 02 § 2.13.1, 07 § 7.10): import a signal catalog (read from a DBC by
 * dbc.ts) into a data source, choosing which signals feed which fields; link or unlink one field;
 * remove a catalog. Importing again updates the messages it brings and keeps the links.
 */
import { draftData, type CommandWithResult } from './commands';
import {
  checkDataDoc,
  checkFieldDef,
  createDataSource,
  fieldAt,
  parentMap,
  splitFieldPath,
  type DataSourceCreated,
} from './data-commands';
import type { CanMessageDef, CanSignalDef } from './dbc';
import { linkedSignals, usualCanTimeout, walkDataFields } from './can-checks';
import { isIdentifier } from './ids';
import { cloneJson, deepEqual, isJsonObject } from './json';
import type { Command, DocId, JsonObject } from './types';

/** A field's link to a signal of its document's catalog. */
export interface CanLink {
  message: string;
  signal: string;
}

/** A signal to bring in, and the field (path in the data source) it feeds. */
export interface CanImportPick extends CanLink {
  field: string;
}

/** Options of `importCanCatalog`. */
export interface CanImportOptions {
  /** The file the messages come from. */
  catalog?: string;
  picks: readonly CanImportPick[];
  /** Field paths whose link to a signal goes. */
  unlink?: readonly string[];
}

/** The value of a signal whose raw bits are all zero, kept inside min…max. */
function restValue(sig: CanSignalDef): number {
  const v = sig.offset ?? 0;
  const lo = sig.min;
  const hi = sig.max;
  if (lo !== undefined && hi !== undefined && lo <= hi) return Math.min(hi, Math.max(lo, v));
  return v;
}

/**
 * The definition of a new value field fed by a signal: a string for signals with named values,
 * a boolean for single bits, an integer when scaling keeps whole numbers, else a number.
 */
export function fieldForSignal(sig: CanSignalDef): JsonObject {
  const values = sig.values ?? {};
  const labels = Object.keys(values);
  if (labels.length > 0) {
    const first = values['0'] ?? values[labels[0]!] ?? '';
    return { kind: 'value', type: 'string', value: first };
  }
  const factor = sig.factor ?? 1;
  const offset = sig.offset ?? 0;
  if (sig.length === 1 && factor === 1 && offset === 0) {
    return { kind: 'value', type: 'boolean', value: false };
  }
  const float = sig.valueType === 'float32' || sig.valueType === 'float64';
  const whole = !float && Number.isInteger(factor) && Number.isInteger(offset);
  const v = restValue(sig);
  return whole
    ? { kind: 'value', type: 'integer', value: Math.round(v) }
    : { kind: 'value', type: 'number', value: v };
}

/** A message as it goes into the catalog. It keeps the time limit it had there. */
function cleanMessage(m: CanMessageDef, old?: JsonObject): JsonObject {
  const out = cloneJson(m as unknown as JsonObject);
  const had = old?.['timeoutMs'];
  if (typeof had === 'number') out['timeoutMs'] = had;
  return out;
}

/**
 * Imports messages into a data source's catalog and links fields to signals. Messages named
 * by `picks`, or already in the catalog, are written from `messages` (replacing the old
 * definitions, except their time limits); other messages already there stay, so links into them
 * stay valid. A message whose cycle the file gives gets a time limit (`usualCanTimeout`). A pick
 * whose field exists gets the link (its kind and value stay); a new field is made from the signal
 * (`fieldForSignal`). `catalog` records the file name. Fields in `unlink` lose their link (the
 * picker's unchecked signals). Throws for a pick naming no signal of `messages`, or a field path
 * that is not an identifier path.
 */
export function importCanCatalog(
  docId: DocId,
  messages: readonly CanMessageDef[],
  opts: CanImportOptions,
): Command {
  const byName = new Map(messages.map((m) => [m.name, m]));
  for (const p of opts.picks) {
    const m = byName.get(p.message);
    if (m === undefined) throw new Error(`No CAN message "${p.message}" in the file`);
    if (!m.signals.some((s) => s.name === p.signal))
      throw new Error(`CAN message "${p.message}" has no signal "${p.signal}"`);
    for (const seg of splitFieldPath(p.field))
      if (!isIdentifier(seg)) throw new Error(`"${p.field}" is not a valid field name`);
  }
  const picked = new Set(opts.picks.map((p) => p.message));
  return {
    label:
      opts.picks.length === 0
        ? 'Unlink CAN signals'
        : opts.picks.length === 1
          ? 'Import CAN signal'
          : 'Import CAN signals',
    run(draft) {
      // A data source this command's caller added in the same draft is not in `base` yet.
      if (draft.base.getDoc(docId) !== undefined) checkDataDoc(draft, docId);
      const data =
        draft.base.getDoc(docId) !== undefined ? draftData(draft, docId) : draft.doc(docId);
      if (data === undefined) throw new Error(`No document "${docId}"`);
      const can = isJsonObject(data['can']) ? data['can'] : { messages: [] };
      const old = Array.isArray(can['messages']) ? can['messages'] : [];
      const next: JsonObject[] = [];
      const written = new Set<string>();
      for (const m of old) {
        if (!isJsonObject(m)) continue;
        const name = String(m['name']);
        const fresh = byName.get(name);
        next.push(fresh !== undefined ? cleanMessage(fresh, m) : m);
        if (fresh !== undefined) written.add(name);
      }
      for (const m of messages) {
        if (picked.has(m.name) && !written.has(m.name)) {
          next.push(cleanMessage(m));
          written.add(m.name);
        }
      }
      const out: JsonObject = { ...(opts.catalog !== undefined ? { catalog: opts.catalog } : {}) };
      if (opts.catalog === undefined && typeof can['catalog'] === 'string')
        out['catalog'] = can['catalog'];
      out['messages'] = next;
      if (!deepEqual(data['can'], out)) data['can'] = out;
      for (const p of opts.picks) {
        const link = { message: p.message, signal: p.signal };
        const segs = splitFieldPath(p.field);
        const map = parentMap(data, segs, p.field);
        const name = segs[segs.length - 1]!;
        const f = Object.hasOwn(map, name) ? map[name] : undefined;
        if (isJsonObject(f)) {
          if (f['kind'] === 'object') throw new Error(`"${p.field}" is an object field`);
          if (!deepEqual(f['can'], link)) f['can'] = link;
        } else {
          const sig = byName.get(p.message)!.signals.find((s) => s.name === p.signal)!;
          const def = { ...fieldForSignal(sig), can: link };
          checkFieldDef(def);
          map[name] = def;
        }
      }
      for (const path of opts.unlink ?? []) {
        if (opts.picks.some((p) => p.field === path)) continue;
        const f = fieldAt(data, path);
        if (Object.hasOwn(f, 'can')) delete f['can'];
      }
      // Last, as the usual limit goes by the signals that are linked.
      const linked = linkedSignals(data);
      for (const m of (data['can'] as { messages: JsonObject[] }).messages) {
        const name = String(m['name']);
        if (!written.has(name) || m['timeoutMs'] !== undefined) continue;
        if (typeof m['cycleMs'] === 'number' && m['cycleMs'] > 0)
          m['timeoutMs'] = usualCanTimeout(m, linked.get(name));
      }
    },
  };
}

/** `importCanCatalog` into a new data source named `name`, as one undo step. */
export function importCanCatalogNew(
  name: string,
  messages: readonly CanMessageDef[],
  opts: CanImportOptions,
): CommandWithResult<DataSourceCreated> {
  const create = createDataSource({ name });
  // Checks the picks now, as importCanCatalog does.
  importCanCatalog('ds_check', messages, opts);
  return {
    label: opts.picks.length === 1 ? 'Import CAN signal' : 'Import CAN signals',
    result: create.result,
    run(draft) {
      create.run(draft);
      importCanCatalog(create.result.docId, messages, opts).run(draft);
    },
  };
}

/** Links a field to a signal of its document's catalog, or with `null` removes the link. */
export function setDataFieldCan(docId: DocId, fieldPath: string, link: CanLink | null): Command {
  return {
    label: link === null ? 'Unlink CAN signal' : 'Link CAN signal',
    run(draft) {
      fieldAt(checkDataDoc(draft, docId), fieldPath);
      const f = fieldAt(draftData(draft, docId), fieldPath);
      if (f['kind'] === 'object') throw new Error('An object field cannot take a CAN signal');
      if (link === null) {
        if (Object.hasOwn(f, 'can')) delete f['can'];
      } else {
        const next = { message: link.message, signal: link.signal };
        if (!deepEqual(f['can'], next)) f['can'] = next;
      }
    },
  };
}

/**
 * Sets how long the values of messages stand without a frame, in ms by name (05 § 5.9.1); 0: for
 * ever. Throws when the catalog has no such message.
 */
export function setCanTimeouts(docId: DocId, limits: ReadonlyMap<string, number>): Command {
  for (const timeoutMs of limits.values()) {
    if (!Number.isFinite(timeoutMs) || timeoutMs < 0)
      throw new Error('A time limit is 0 or more milliseconds');
  }
  return {
    label: 'Set CAN time limits',
    run(draft) {
      const find = (data: JsonObject, message: string): JsonObject | undefined => {
        const can = data['can'];
        const list = isJsonObject(can) && Array.isArray(can['messages']) ? can['messages'] : [];
        return list.filter(isJsonObject).find((m) => m['name'] === message);
      };
      for (const [message, timeoutMs] of limits) {
        const base = find(checkDataDoc(draft, docId), message);
        if (base === undefined) throw new Error(`No CAN message "${message}"`);
        if (base['timeoutMs'] === timeoutMs) continue;
        find(draftData(draft, docId), message)!['timeoutMs'] = timeoutMs;
      }
    },
  };
}

/** `setCanTimeouts` for one message. */
export function setCanTimeout(docId: DocId, message: string, timeoutMs: number): Command {
  return {
    ...setCanTimeouts(docId, new Map([[message, timeoutMs]])),
    label: 'Set CAN time limit',
    coalesceKey: `can:${docId}:${message}:timeout`,
  };
}

/** Removes a data source's CAN catalog and every link to it; the fields stay. */
export function removeCanCatalog(docId: DocId): Command {
  return {
    label: 'Remove CAN signals',
    run(draft) {
      const base = checkDataDoc(draft, docId);
      if (!Object.hasOwn(base, 'can')) return;
      const data = draftData(draft, docId);
      delete data['can'];
      const linked: string[] = [];
      walkDataFields(data['fields'], (path, def) => {
        if (Object.hasOwn(def, 'can')) linked.push(path);
      });
      for (const path of linked) delete fieldAt(data, path)['can'];
    },
  };
}

/** The links of a data document's fields, by field path. */
export function canLinksOf(data: JsonObject): Map<string, CanLink> {
  const out = new Map<string, CanLink>();
  walkDataFields(data['fields'], (path, def) => {
    const c = def['can'];
    if (isJsonObject(c) && typeof c['message'] === 'string' && typeof c['signal'] === 'string')
      out.set(path, { message: c['message'], signal: c['signal'] });
  });
  return out;
}
