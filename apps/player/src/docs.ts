/**
 * The shell's own copy of the bundle's documents, kept current by `docPatch`/`docSet`/
 * `docRemove`. The runtime owns the live instances; the shell only reads documents to find the
 * node paths it outlines for "layout bounds".
 */
import type { JsonPatchOp } from '@hmicraft/protocol';
import { docIdOf } from '@hmicraft/runtime-core';

export type DocData = Readonly<Record<string, unknown>>;

function isRecord(v: unknown): v is Readonly<Record<string, unknown>> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Decodes a JSON Pointer (RFC 6901) into reference tokens. */
export function parsePointer(pointer: string): string[] {
  if (pointer === '') return [];
  if (!pointer.startsWith('/')) throw new Error(`invalid JSON pointer '${pointer}'`);
  return pointer
    .slice(1)
    .split('/')
    .map((t) => t.replace(/~1/g, '/').replace(/~0/g, '~'));
}

function arrayIndex(token: string, max: number, path: string): number {
  if (!/^(0|[1-9][0-9]*)$/.test(token)) throw new Error(`bad array index in '${path}'`);
  const i = Number(token);
  if (i > max) throw new Error(`index out of range in '${path}'`);
  return i;
}

function applyAt(node: unknown, tokens: readonly string[], i: number, op: JsonPatchOp): unknown {
  const key = tokens[i] ?? '';
  const last = i === tokens.length - 1;
  if (Array.isArray(node)) {
    const arr: unknown[] = node.slice();
    if (last && op.op === 'add') {
      arr.splice(key === '-' ? arr.length : arrayIndex(key, arr.length, op.path), 0, op.value);
    } else {
      const idx = arrayIndex(key, arr.length - 1, op.path);
      if (!last) arr[idx] = applyAt(arr[idx], tokens, i + 1, op);
      else if (op.op === 'remove') arr.splice(idx, 1);
      else arr[idx] = op.value;
    }
    return arr;
  }
  if (isRecord(node)) {
    const obj: Record<string, unknown> = { ...node };
    const has = Object.prototype.hasOwnProperty.call(obj, key);
    if (!last) {
      if (!has) throw new Error(`'${op.path}' does not exist`);
      obj[key] = applyAt(obj[key], tokens, i + 1, op);
    } else if (op.op === 'remove') {
      if (!has) throw new Error(`'${op.path}' does not exist`);
      delete obj[key];
    } else {
      if (op.op === 'replace' && !has) throw new Error(`'${op.path}' does not exist`);
      obj[key] = op.value;
    }
    return obj;
  }
  throw new Error(`'${op.path}' does not exist`);
}

/** Applies RFC 6902 `add`/`remove`/`replace` ops without mutating `doc`. Throws if one fails. */
export function applyPatch(doc: unknown, ops: readonly JsonPatchOp[]): unknown {
  let out = doc;
  for (const op of ops) {
    const tokens = parsePointer(op.path);
    if (tokens.length === 0) {
      if (op.op === 'remove') throw new Error('cannot remove the document root');
      out = op.value;
    } else {
      out = applyAt(out, tokens, 0, op);
    }
  }
  return out;
}

export class DocStore {
  private readonly docs = new Map<string, DocData>();
  /** Bumped on every change, so derived data can be refreshed. */
  version = 0;

  /** Indexes the documents of a bundle by document id (first wins, like the runtime). */
  constructor(documents: readonly unknown[]) {
    for (const doc of documents) {
      const id = docIdOf(doc);
      if (id !== null && isRecord(doc) && !this.docs.has(id)) this.docs.set(id, doc);
    }
  }

  get(docId: string): DocData | undefined {
    return this.docs.get(docId);
  }

  set(docId: string, doc: DocData): void {
    this.docs.set(docId, doc);
    this.version++;
  }

  remove(docId: string): void {
    if (this.docs.delete(docId)) this.version++;
  }

  /** Applies ops to a document. Returns false (and keeps the document) if they do not apply. */
  patch(docId: string, ops: readonly JsonPatchOp[]): boolean {
    const doc = this.docs.get(docId);
    if (doc === undefined) return false;
    try {
      const next = applyPatch(doc, ops);
      if (!isRecord(next)) return false;
      this.docs.set(docId, next);
      this.version++;
      return true;
    } catch {
      return false;
    }
  }
}
