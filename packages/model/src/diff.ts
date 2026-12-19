/**
 * Structural diff and patch application for immutable JSON trees.
 *
 * Immer's own patch generator emits a `replace` for every shifted array index (inserting one node
 * at the front of 2,000 siblings gives 2,000 replaces), which would flood runtime-core and the
 * undo history. Instead, patches are computed here by diffing the state before and after a
 * command. Immer's structural sharing makes this cheap: unchanged subtrees are the same objects
 * and are skipped by reference. Arrays are diffed by identity and by `id` (nodes, state groups),
 * so inserts, removals and moves become single `add`/`remove` operations.
 */
import type { Immer } from 'immer';
import { isJsonObject } from './json';

/** A patch in Immer's format: path segments instead of a JSON Pointer (RFC 6902 semantics). */
export interface Patch {
  op: 'add' | 'remove' | 'replace';
  path: (string | number)[];
  value?: unknown;
}

/** Appends to `out` the patches that turn `a` into `b`. Values in patches are shared, not copied. */
export function diffValues(a: unknown, b: unknown, path: (string | number)[], out: Patch[]): void {
  if (a === b) return;
  if (isJsonObject(a) && isJsonObject(b)) {
    if (path.length > 0 && !keyOrderSurvives(a, b)) {
      // Key-level patches append added keys at the end; when that would not give b's key order
      // (a renamed map key keeps its position), replace the object so order survives undo/redo.
      out.push({ op: 'replace', path, value: b });
      return;
    }
    for (const k of Object.keys(a)) {
      if (!Object.hasOwn(b, k)) out.push({ op: 'remove', path: [...path, k] });
    }
    for (const k of Object.keys(b)) {
      if (!Object.hasOwn(a, k)) out.push({ op: 'add', path: [...path, k], value: b[k] });
      else diffValues(a[k], b[k], [...path, k], out);
    }
    return;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    diffArrays(a, b, path, out);
    return;
  }
  if (typeof a === 'number' && typeof b === 'number' && Number.isNaN(a) && Number.isNaN(b)) return;
  out.push({ op: 'replace', path, value: b });
}

/**
 * True if removing a's keys missing from b and then appending b's new keys (what key-level
 * patches do) gives exactly b's key order. Map order is significant in files (04 § 4.4).
 */
function keyOrderSurvives(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const bKeys = Object.keys(b);
  let i = 0;
  for (const k of Object.keys(a)) {
    if (!Object.hasOwn(b, k)) continue;
    if (bKeys[i] !== k) return false;
    i++;
  }
  for (; i < bKeys.length; i++) if (Object.hasOwn(a, bKeys[i] ?? '')) return false;
  return true;
}

function entityId(v: unknown): string | undefined {
  if (!isJsonObject(v)) return undefined;
  const id = v['id'];
  return typeof id === 'string' ? id : undefined;
}

/**
 * Keys for a run of array elements: `id:<id>` for objects with an id, an identity token for other
 * objects. Undefined if an element is a primitive or a key repeats (then elements pair by index).
 */
function keysOf(
  arr: readonly unknown[],
  from: number,
  to: number,
  identity: Map<object, number>,
): string[] | undefined {
  const keys: string[] = [];
  const seen = new Set<string>();
  for (let i = from; i < to; i++) {
    const v = arr[i];
    if (typeof v !== 'object' || v === null) return undefined;
    const id = entityId(v);
    let key: string;
    if (id !== undefined) key = `id:${id}`;
    else {
      let token = identity.get(v);
      if (token === undefined) {
        token = identity.size;
        identity.set(v, token);
      }
      key = `ref:${token}`;
    }
    if (seen.has(key)) return undefined;
    seen.add(key);
    keys.push(key);
  }
  return keys;
}

/** Longest strictly increasing subsequence of `seq` (values ≥ 0), as indices into `seq`. */
function longestIncreasing(seq: readonly number[]): number[] {
  const tails: number[] = [];
  const prev = new Array<number>(seq.length).fill(-1);
  for (let i = 0; i < seq.length; i++) {
    const v = seq[i] ?? -1;
    if (v < 0) continue;
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((seq[tails[mid] ?? 0] ?? 0) < v) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[i] = tails[lo - 1] ?? -1;
    tails[lo] = i;
  }
  const out: number[] = [];
  let k = tails.length > 0 ? (tails[tails.length - 1] ?? -1) : -1;
  while (k >= 0) {
    out.push(k);
    k = prev[k] ?? -1;
  }
  return out.reverse();
}

function diffArrays(
  a: readonly unknown[],
  b: readonly unknown[],
  path: (string | number)[],
  out: Patch[],
): void {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  if (start === endA && start === endB) return;

  // Anchors: elements present on both sides (same object or same id), in a longest common order.
  const anchors: [number, number][] = [];
  const identity = new Map<object, number>();
  const keysA = keysOf(a, start, endA, identity);
  const keysB = keysA === undefined ? undefined : keysOf(b, start, endB, identity);
  if (keysA !== undefined && keysB !== undefined) {
    const posA = new Map<string, number>();
    keysA.forEach((k, i) => posA.set(k, start + i));
    const seq = keysB.map((k) => posA.get(k) ?? -1);
    for (const i of longestIncreasing(seq)) anchors.push([seq[i] ?? 0, start + i]);
  }
  anchors.push([endA, endB]);

  let ia = start;
  let ib = start;
  let pos = start;
  for (const [na, nb] of anchors) {
    const gapA = na - ia;
    const gapB = nb - ib;
    // Elements without ids that changed in place are paired and diffed; entities are replaced.
    let paired = 0;
    if (gapA > 0 && gapB > 0) {
      let pairable = true;
      for (let t = 0; t < gapA && pairable; t++)
        if (entityId(a[ia + t]) !== undefined) pairable = false;
      for (let t = 0; t < gapB && pairable; t++)
        if (entityId(b[ib + t]) !== undefined) pairable = false;
      if (pairable) paired = Math.min(gapA, gapB);
    }
    for (let t = 0; t < paired; t++) {
      diffValues(a[ia + t], b[ib + t], [...path, pos], out);
      pos++;
    }
    for (let t = paired; t < gapA; t++) out.push({ op: 'remove', path: [...path, pos] });
    for (let t = paired; t < gapB; t++) {
      out.push({ op: 'add', path: [...path, pos], value: b[ib + t] });
      pos++;
    }
    ia = na;
    ib = nb;
    if (na < endA && nb < endB) {
      diffValues(a[na], b[nb], [...path, pos], out);
      pos++;
      ia++;
      ib++;
    }
  }
}

/**
 * Applies patches to an immutable state through Immer. Patch values are inserted as they are
 * (not cloned), so the result shares structure with them: undoing restores the original objects.
 */
export function applyPatchList<T extends object>(
  immer: Immer,
  state: T,
  patches: readonly Patch[],
): T {
  if (patches.length === 0) return state;
  return immer.produce(state, (draft: unknown) => {
    for (const p of patches) {
      let parent: unknown = draft;
      for (let i = 0; i < p.path.length - 1; i++) {
        const seg = p.path[i];
        if (Array.isArray(parent)) parent = parent[Number(seg)];
        else if (isJsonObject(parent)) parent = parent[String(seg)];
        else parent = undefined;
        if (typeof parent !== 'object' || parent === null) {
          throw new Error(
            `Cannot apply patch: no container at ${p.path.slice(0, i + 1).join('/')}`,
          );
        }
      }
      const key = p.path[p.path.length - 1];
      if (key === undefined) throw new Error('Cannot apply a patch to the root');
      if (Array.isArray(parent)) {
        const index = key === '-' ? parent.length : Number(key);
        if (p.op === 'add') parent.splice(index, 0, p.value);
        else if (p.op === 'remove') parent.splice(index, 1);
        else parent[index] = p.value;
      } else if (typeof parent === 'object' && parent !== null) {
        const obj = parent as Record<string, unknown>;
        if (p.op === 'remove') delete obj[String(key)];
        else obj[String(key)] = p.value;
      }
    }
  }) as T;
}

/** Rough memory estimate of patches in bytes (UTF-16 text of paths and values, plus overhead). */
export function estimatePatchBytes(patches: readonly Patch[]): number {
  let chars = 0;
  for (const p of patches) {
    chars += 24;
    for (const seg of p.path) chars += String(seg).length + 1;
    if (p.value !== undefined) chars += JSON.stringify(p.value)?.length ?? 4;
  }
  return chars * 2;
}
