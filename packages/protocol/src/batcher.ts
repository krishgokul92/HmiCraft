/**
 * Editor-side patch batching (08 § 8.3 "Hot-reload rules"): while Play runs, document changes
 * are coalesced per document and sent every 50 ms.
 *
 * Per document, pending work is one of:
 * - `patch`: RFC 6902 ops in order (sent as one `docPatch`),
 * - `set`: the whole current document (sent as `docSet`; read when flushing),
 * - `remove`: the document is gone (sent as `docRemove`).
 *
 * Later changes merge into earlier ones: ops after a `set` are already in the document read at
 * flush time; a `set` or `remove` replaces anything pending. A flush sends `set`s first (new
 * documents exist before patches reference them), then `patch`es, then `remove`s, each group in
 * the order the documents were first touched.
 */
import type { JsonPatchOp } from './messages';
import type { Timers } from './timers';

export type PendingChange =
  { kind: 'patch'; ops: JsonPatchOp[] } | { kind: 'set' } | { kind: 'remove' };

/** A model-style patch: one op on one document; `path: ""` adds, removes or moves the document. */
export interface DocScopedPatch {
  docId: string;
  op: 'add' | 'remove' | 'replace';
  path: string;
  value?: unknown;
}

const ORDER: Record<PendingChange['kind'], number> = { set: 0, patch: 1, remove: 2 };

export class PatchBatcher {
  private readonly pending = new Map<string, PendingChange>();
  private timer: unknown = null;
  private held = false;

  constructor(
    private readonly timers: Timers,
    private readonly intervalMs: number,
    private readonly onFlush: (changes: readonly [string, PendingChange][]) => void,
  ) {}

  /**
   * While held, changes accumulate but nothing is sent (the editor holds them until `init` is
   * out). Releasing schedules a flush if anything is pending.
   */
  setHeld(held: boolean): void {
    this.held = held;
    if (held) this.stopTimer();
    else if (this.pending.size > 0) this.schedule();
  }

  /** Number of documents with pending changes. */
  get size(): number {
    return this.pending.size;
  }

  /** Queues ops on a document. */
  patch(docId: string, ops: readonly JsonPatchOp[]): void {
    if (ops.length === 0) return;
    const cur = this.pending.get(docId);
    if (cur === undefined) {
      this.pending.set(docId, { kind: 'patch', ops: ops.map(copyOp) });
    } else if (cur.kind === 'patch') {
      for (const op of ops) cur.ops.push(copyOp(op));
    } else if (cur.kind === 'remove') {
      // A removed document that changes again was re-added: send it whole.
      this.pending.set(docId, { kind: 'set' });
    }
    this.schedule();
  }

  /** Queues sending the whole document. */
  set(docId: string): void {
    this.pending.set(docId, { kind: 'set' });
    this.schedule();
  }

  /** Queues removing the document. */
  remove(docId: string): void {
    this.pending.set(docId, { kind: 'remove' });
    this.schedule();
  }

  /**
   * Queues model patches (e.g. `StoreChange.patches`), grouped by document. A document with a
   * whole-document op (`path: ""`) becomes `set`, or `remove` if its last such op removes it.
   * `include` filters documents (e.g. leave out asset documents, sent as `assetChanged`).
   */
  queuePatches(patches: readonly DocScopedPatch[], include?: (docId: string) => boolean): void {
    const byDoc = new Map<string, DocScopedPatch[]>();
    for (const p of patches) {
      if (include && !include(p.docId)) continue;
      const list = byDoc.get(p.docId);
      if (list) list.push(p);
      else byDoc.set(p.docId, [p]);
    }
    for (const [docId, list] of byDoc) {
      let whole: DocScopedPatch | undefined;
      for (const p of list) if (p.path === '') whole = p;
      if (whole?.op === 'remove') this.remove(docId);
      else if (whole) this.set(docId);
      else
        this.patch(
          docId,
          list.map(({ op, path, value }) => opOf(op, path, value)),
        );
    }
  }

  /** Drops pending work for one document (e.g. a `resync` answers it with `docSet`). */
  cancel(docId: string): void {
    this.pending.delete(docId);
  }

  /** Drops everything pending and the timer. */
  clear(): void {
    this.pending.clear();
    this.stopTimer();
  }

  /** Sends everything pending now (unless held). */
  flush(): void {
    if (this.held) return;
    this.stopTimer();
    if (this.pending.size === 0) return;
    const entries = [...this.pending].map((e, i) => ({ e, i }));
    this.pending.clear();
    entries.sort((a, b) => ORDER[a.e[1].kind] - ORDER[b.e[1].kind] || a.i - b.i);
    this.onFlush(entries.map(({ e }) => e));
  }

  private schedule(): void {
    if (this.held || this.timer !== null) return;
    this.timer = this.timers.setTimeout(() => {
      this.timer = null;
      this.flush();
    }, this.intervalMs);
  }

  private stopTimer(): void {
    if (this.timer === null) return;
    this.timers.clearTimeout(this.timer);
    this.timer = null;
  }
}

function opOf(op: JsonPatchOp['op'], path: string, value: unknown): JsonPatchOp {
  return value === undefined ? { op, path } : { op, path, value };
}

function copyOp(op: JsonPatchOp): JsonPatchOp {
  return opOf(op.op, op.path, op.value);
}
