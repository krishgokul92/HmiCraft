/**
 * RFC 6902 `add`/`remove`/`replace` on immutable JSON documents (08 § 8.3 hot reload). Patches
 * are applied copy-on-write: only the objects along each path are copied, every other object
 * keeps its identity. The player relies on that to find what changed cheaply.
 */
import type { DocPatchOp } from './player';

/** Thrown internally for an op that cannot be applied; never escapes the player. */
export class PatchError extends Error {}

/** Splits an RFC 6901 JSON Pointer into unescaped reference tokens. `""` is the whole document. */
export function parsePointer(pointer: string): string[] {
  if (pointer === '') return [];
  if (!pointer.startsWith('/')) throw new PatchError(`Invalid JSON Pointer "${pointer}"`);
  return pointer
    .slice(1)
    .split('/')
    .map((t) => t.replace(/~1/g, '/').replace(/~0/g, '~'));
}

type Container = Record<string, unknown> | unknown[];

function isContainer(v: unknown): v is Container {
  return typeof v === 'object' && v !== null;
}

function copyOf(c: Container): Container {
  return Array.isArray(c) ? c.slice() : { ...c };
}

function arrayIndex(arr: readonly unknown[], token: string, forAdd: boolean): number {
  if (forAdd && token === '-') return arr.length;
  if (!/^(0|[1-9][0-9]*)$/.test(token)) throw new PatchError(`Invalid array index "${token}"`);
  const i = Number(token);
  if (i > arr.length || (!forAdd && i === arr.length)) {
    throw new PatchError(`Array index ${i} out of range`);
  }
  return i;
}

function applyAt(
  target: unknown,
  tokens: readonly string[],
  depth: number,
  op: DocPatchOp,
): unknown {
  if (!isContainer(target)) throw new PatchError(`Path "${op.path}" does not exist`);
  const token = tokens[depth] as string;
  const last = depth === tokens.length - 1;
  const out = copyOf(target);
  if (Array.isArray(out)) {
    if (last) {
      const i = arrayIndex(out, token, op.op === 'add');
      if (op.op === 'add') out.splice(i, 0, op.value);
      else if (op.op === 'remove') out.splice(i, 1);
      else out[i] = op.value;
      return out;
    }
    const i = arrayIndex(out, token, false);
    out[i] = applyAt(out[i], tokens, depth + 1, op);
    return out;
  }
  const has = Object.hasOwn(out, token);
  if (last) {
    if (op.op === 'add') out[token] = op.value;
    else if (!has) throw new PatchError(`Path "${op.path}" does not exist`);
    else if (op.op === 'remove') delete out[token];
    else out[token] = op.value;
    return out;
  }
  if (!has) throw new PatchError(`Path "${op.path}" does not exist`);
  out[token] = applyAt(out[token], tokens, depth + 1, op);
  return out;
}

/**
 * Applies one op and returns the new document; the input is not modified. An op on the root
 * path `""` returns its `value` (`add`/`replace`) or undefined (`remove`). Throws `PatchError`.
 */
export function applyOp(doc: unknown, op: DocPatchOp): unknown {
  if (op.op !== 'add' && op.op !== 'remove' && op.op !== 'replace') {
    throw new PatchError(`Unsupported op "${String(op.op)}"`);
  }
  if ((op.op === 'add' || op.op === 'replace') && !Object.hasOwn(op, 'value')) {
    throw new PatchError(`Op "${op.op}" at "${op.path}" has no value`);
  }
  const tokens = parsePointer(op.path);
  if (tokens.length === 0) return op.op === 'remove' ? undefined : op.value;
  return applyAt(doc, tokens, 0, op);
}

/** Applies ops in order (atomically: throws before anything is returned). */
export function applyPatch(doc: unknown, ops: readonly DocPatchOp[]): unknown {
  let out = doc;
  for (const op of ops) out = applyOp(out, op);
  return out;
}
