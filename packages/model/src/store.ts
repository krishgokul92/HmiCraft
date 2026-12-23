/**
 * ProjectStore (09 § 9.3): immutable project state, commands, one undo stack, dirty tracking,
 * save plans and external reloads.
 *
 * - Commands run on an Immer draft. Patches come from a structural diff of the states before and
 *   after (diff.ts); undo/redo apply them through Immer without copying values.
 * - Each live document has a revision number. An undo entry records each touched document's
 *   revision before and after, so undoing restores the revision too, and a document whose
 *   revision and path match the saved ones is clean again.
 * - Coalescing: an entry with a `coalesceKey` keeps the state it started from while it is open;
 *   merging recomputes its patches by diffing that state with the newest one (cheap thanks to
 *   structural sharing), so a long drag stays one small entry.
 */
import { Immer, freeze } from 'immer';
import { applyPatchList, diffValues, estimatePatchBytes, type Patch } from './diff';
import { compareStrings, isJsonObject, toPointer } from './json';
import { defaultMigrations, migrateDocument, type MigrationRegistry } from './migrate';
import { parseJsonText } from './parse';
import { classifyDocument, docIdOf, normalizeRelPath } from './paths';
import { serializeDocument } from './serialize';
import { Snapshot, type ProjectState } from './snapshot';
import { MODEL_CODES, ValidationEngine, sortProblems } from './validate';
import type {
  Command,
  Doc,
  DocId,
  DocKind,
  DocPatch,
  DraftProject,
  HistoryEntry,
  HistoryView,
  JsonObject,
  JsonValue,
  LoadResult,
  Problem,
  ProjectFile,
  ProjectSnapshot,
  ProjectStore,
  SavePlan,
  StoreChange,
  Unsubscribe,
} from './types';

/** Default undo limits (07 § 7.17): 1,000 entries or 200 MB of patch data. */
export const UNDO_LIMITS = { maxEntries: 1000, maxBytes: 200 * 1024 * 1024 } as const;

/** Options of `loadProject`. */
export interface LoadOptions {
  /** Migration registry (04 § 4.5). Default: `defaultMigrations` (empty in v1). */
  migrations?: MigrationRegistry;
  /** Undo history limits; defaults are `UNDO_LIMITS`. */
  maxUndoEntries?: number;
  maxUndoBytes?: number;
}

const immer = new Immer({ autoFreeze: true });

interface Entry {
  label: string;
  coalesceKey: string | undefined;
  /** State before the entry's first command; kept only while the entry may still coalesce. */
  base: ProjectState | undefined;
  patches: Patch[];
  inverse: Patch[];
  docIds: DocId[];
  revBefore: Map<DocId, number | undefined>;
  revAfter: Map<DocId, number | undefined>;
  bytes: number;
}

interface SavedState {
  path: string;
  rev: number;
}

function diffState(a: ProjectState, b: ProjectState): Patch[] {
  const out: Patch[] = [];
  if (a === b) return out;
  for (const id of Object.keys(a.docs)) {
    if (!Object.hasOwn(b.docs, id)) out.push({ op: 'remove', path: ['docs', id] });
  }
  for (const [id, rb] of Object.entries(b.docs)) {
    const ra = Object.hasOwn(a.docs, id) ? a.docs[id] : undefined;
    if (ra === undefined) out.push({ op: 'add', path: ['docs', id], value: rb });
    else if (ra !== rb) {
      if (ra.kind !== rb.kind || ra.id !== rb.id)
        out.push({ op: 'replace', path: ['docs', id], value: rb });
      else {
        diffValues(ra.data, rb.data, ['docs', id, 'data'], out);
        if (ra.path !== rb.path)
          out.push({ op: 'replace', path: ['docs', id, 'path'], value: rb.path });
      }
    }
  }
  return out;
}

function touchedDocs(patches: readonly Patch[]): DocId[] {
  const ids = new Set<DocId>();
  for (const p of patches) ids.add(String(p.path[1]));
  return [...ids].sort(compareStrings);
}

function docValue(doc: Doc): JsonValue {
  return { kind: doc.kind, path: doc.path, data: doc.data };
}

/** Converts internal patches to per-document JSON Patch operations (see DocPatch). */
function toDocPatches(patches: readonly Patch[], after: ProjectState): DocPatch[] {
  const out: DocPatch[] = [];
  const pathChanged: DocId[] = [];
  for (const p of patches) {
    const docId = String(p.path[1]);
    if (p.path.length === 2) {
      if (p.op === 'remove') out.push({ docId, op: 'remove', path: '' });
      else out.push({ docId, op: p.op, path: '', value: docValue(p.value as Doc) });
    } else if (p.path[2] === 'path') {
      if (!pathChanged.includes(docId)) pathChanged.push(docId);
    } else if (p.path[2] === 'data') {
      if (p.path.length === 3) {
        const doc = after.docs[docId];
        if (doc !== undefined) out.push({ docId, op: 'replace', path: '', value: docValue(doc) });
        continue;
      }
      const op: DocPatch = { docId, op: p.op, path: toPointer(p.path.slice(3)) };
      if (p.op !== 'remove') op.value = p.value as JsonValue;
      out.push(op);
    }
  }
  for (const docId of pathChanged) {
    const doc = after.docs[docId];
    if (doc !== undefined) out.push({ docId, op: 'replace', path: '', value: docValue(doc) });
  }
  return out;
}

/** DraftProject over an Immer draft of the project state. */
class DraftProjectImpl implements DraftProject {
  /** Documents by path in lower case: Windows takes `Home` and `home` for one file. */
  private readonly paths = new Map<string, DocId>();

  constructor(
    private readonly draft: {
      docs: Record<DocId, { id: DocId; kind: DocKind; path: string; data: JsonObject }>;
    },
    readonly base: ProjectSnapshot,
  ) {
    for (const d of base.listDocs()) this.paths.set(d.path.toLowerCase(), d.id);
  }

  doc(id: DocId): JsonObject | undefined {
    return Object.hasOwn(this.draft.docs, id) ? this.draft.docs[id]?.data : undefined;
  }

  /** Throws if another document has this path, or a file that could not be read. */
  private requireFree(path: string, id: DocId, replaceFile = false): void {
    if ((this.paths.get(path.toLowerCase()) ?? id) !== id)
      throw new Error(`Path "${path}" is already used`);
    const why = replaceFile ? undefined : this.base.unreadable(path);
    if (why !== undefined)
      throw new Error(`${path} cannot be used (${why}). Repair or remove that file first.`);
  }

  addDoc(doc: Parameters<DraftProject['addDoc']>[0]): void {
    const path = normalizeRelPath(doc.path);
    if (Object.hasOwn(this.draft.docs, doc.id))
      throw new Error(`Document id "${doc.id}" is already used`);
    this.requireFree(path, doc.id, doc.replaceFile);
    if (classifyDocument(path) !== doc.kind)
      throw new Error(`"${path}" is not a valid path for a ${doc.kind} document`);
    if (!isJsonObject(doc.data)) throw new Error('Document data must be a JSON object');
    this.draft.docs[doc.id] = { id: doc.id, kind: doc.kind, path, data: doc.data };
    this.paths.set(path.toLowerCase(), doc.id);
  }

  removeDoc(id: DocId): void {
    const rec = Object.hasOwn(this.draft.docs, id) ? this.draft.docs[id] : undefined;
    if (rec === undefined) throw new Error(`No document "${id}"`);
    this.paths.delete(rec.path.toLowerCase());
    delete this.draft.docs[id];
  }

  setPath(id: DocId, path: string): void {
    const rec = Object.hasOwn(this.draft.docs, id) ? this.draft.docs[id] : undefined;
    if (rec === undefined) throw new Error(`No document "${id}"`);
    const p = normalizeRelPath(path);
    if (p === rec.path) return;
    this.requireFree(p, id);
    if (classifyDocument(p) !== rec.kind)
      throw new Error(`"${p}" is not a valid path for a ${rec.kind} document`);
    this.paths.delete(rec.path.toLowerCase());
    this.paths.set(p.toLowerCase(), id);
    rec.path = p;
  }
}

/**
 * Topologically ordered renames; cycles go through a temporary name. `Home` and `home` are one
 * file on Windows.
 */
function orderRenames(renames: { from: string; to: string }[]): { from: string; to: string }[] {
  const pending = [...renames].sort((a, b) => compareStrings(a.from, b.from));
  const out: { from: string; to: string }[] = [];
  while (pending.length > 0) {
    const sources = new Map(pending.map((r) => [r.from.toLowerCase(), r]));
    const i = pending.findIndex((r) => (sources.get(r.to.toLowerCase()) ?? r) === r);
    if (i >= 0) {
      const [r] = pending.splice(i, 1);
      if (r !== undefined) out.push(r);
      continue;
    }
    // Every target is still occupied: a cycle. Park the first file under a temporary name.
    const r = pending[0];
    if (r === undefined) break;
    let temp = `${r.from}.renaming`;
    const taken = (path: string): boolean =>
      pending.some((x) => [x.from, x.to].some((p) => p.toLowerCase() === path.toLowerCase()));
    for (let n = 2; taken(temp); n++) temp = `${r.from}.renaming${n}`;
    out.push({ from: r.from, to: temp });
    pending[0] = { from: temp, to: r.to };
  }
  return out;
}

/** The ProjectStore implementation. Create it with `loadProject`. */
export class Store implements ProjectStore {
  private snap: Snapshot;
  private readonly revs = new Map<DocId, number>();
  private revCounter = 0;
  private readonly saved = new Map<DocId, SavedState>();
  private undoStack: Entry[] = [];
  private redoStack: Entry[] = [];
  private undoBytes = 0;
  /** Older entries were dropped (limits, external changes): history does not start at load. */
  private trimmed = false;
  private coalesceOpen = false;
  private readonly listeners = new Set<(change: StoreChange) => void>();
  private readonly fileProblems = new Map<string, Problem[]>();
  private readonly newerPaths = new Set<string>();
  private readonly validation = new ValidationEngine();
  private readonly serialized = new WeakMap<object, { kind: DocKind; text: string }>();
  private readonly planRevs = new WeakMap<SavePlan, Map<DocId, number>>();
  private readonly migrations: MigrationRegistry;
  private readonly maxEntries: number;
  private readonly maxBytes: number;

  /** @internal Use `loadProject`. */
  constructor(
    state: ProjectState,
    init: {
      dirty: ReadonlySet<DocId>;
      newerPaths: readonly string[];
      /** Problems of files, found while loading. */
      problems: readonly Problem[];
    },
    options: LoadOptions,
  ) {
    this.snap = this.view(state);
    for (const p of init.problems) {
      if (p.file === undefined) continue;
      this.fileProblems.set(p.file, [...(this.fileProblems.get(p.file) ?? []), p]);
    }
    for (const doc of this.snap.listDocs()) {
      const rev = this.nextRev();
      this.revs.set(doc.id, rev);
      this.saved.set(doc.id, { path: doc.path, rev: init.dirty.has(doc.id) ? -1 : rev });
    }
    for (const p of init.newerPaths) this.newerPaths.add(p);
    this.migrations = options.migrations ?? defaultMigrations;
    this.maxEntries = options.maxUndoEntries ?? UNDO_LIMITS.maxEntries;
    this.maxBytes = options.maxUndoBytes ?? UNDO_LIMITS.maxBytes;
  }

  private nextRev(): number {
    return ++this.revCounter;
  }

  private view(state: ProjectState): Snapshot {
    return new Snapshot(state, (path) => this.unreadable(path));
  }

  // ---- ProjectSnapshot -------------------------------------------------------------------------

  get projectId(): string {
    return this.snap.listDocs('project')[0]?.id ?? '';
  }

  get readOnly(): boolean {
    return this.newerPaths.size > 0;
  }

  getDoc(id: DocId): Doc | undefined {
    return this.snap.getDoc(id);
  }

  listDocs(kind?: DocKind): readonly Doc[] {
    return this.snap.listDocs(kind);
  }

  docByPath(path: string): Doc | undefined {
    return this.snap.docByPath(normalizeRelPath(path));
  }

  unreadable(path: string): string | undefined {
    const name = normalizeRelPath(path).toLowerCase();
    for (const [file, problems] of this.fileProblems) {
      if (file.toLowerCase() !== name) continue;
      // Without a migration the document is loaded all the same.
      const problem = problems.find((p) => p.code !== MODEL_CODES.noMigration);
      if (problem !== undefined) return problem.message;
    }
    return undefined;
  }

  /** The current immutable snapshot (useful for commands and bundles). */
  snapshot(): ProjectSnapshot {
    return this.snap;
  }

  // ---- commands and history --------------------------------------------------------------------

  apply(cmd: Command): StoreChange | null {
    if (this.readOnly) return null;
    const base = this.snap;
    const next = immer.produce(base.state, (draft) => {
      cmd.run(
        new DraftProjectImpl(
          draft as unknown as ConstructorParameters<typeof DraftProjectImpl>[0],
          base,
        ),
      );
    });
    if (next === base.state) return null;
    const patches = diffState(base.state, next);
    if (patches.length === 0) return null;
    const inverse = diffState(next, base.state);
    const docIds = touchedDocs(patches);

    const revBefore = new Map<DocId, number | undefined>();
    const revAfter = new Map<DocId, number | undefined>();
    for (const id of docIds) {
      const before = this.revs.get(id);
      revBefore.set(id, before);
      const exists = Object.hasOwn(next.docs, id);
      const dataChanged = patches.some((p) => p.path[1] === id && p.path[2] !== 'path');
      revAfter.set(
        id,
        !exists ? undefined : dataChanged || before === undefined ? this.nextRev() : before,
      );
    }

    const top = this.undoStack[this.undoStack.length - 1];
    const coalesce =
      cmd.coalesceKey !== undefined &&
      this.coalesceOpen &&
      top !== undefined &&
      top.coalesceKey === cmd.coalesceKey &&
      top.base !== undefined;
    if (coalesce) {
      const topBase = top.base as ProjectState;
      top.patches = diffState(topBase, next);
      top.inverse = diffState(next, topBase);
      for (const id of docIds) {
        if (!top.revBefore.has(id)) top.revBefore.set(id, revBefore.get(id));
        top.revAfter.set(id, revAfter.get(id));
      }
      top.docIds = [...new Set([...top.docIds, ...docIds])].sort(compareStrings);
      this.undoBytes -= top.bytes;
      top.bytes = estimatePatchBytes(top.patches) + estimatePatchBytes(top.inverse);
      this.undoBytes += top.bytes;
      if (top.patches.length === 0) {
        // The gesture came back to where it started: the entry is a no-op.
        this.undoStack.pop();
        this.undoBytes -= top.bytes;
        for (const [id, rev] of top.revBefore) revAfter.set(id, rev);
      } else this.enforceLimits();
    } else {
      if (top !== undefined) top.base = undefined;
      const entry: Entry = {
        label: cmd.label,
        coalesceKey: cmd.coalesceKey,
        base: cmd.coalesceKey === undefined ? undefined : base.state,
        patches,
        inverse,
        docIds,
        revBefore,
        revAfter,
        bytes: estimatePatchBytes(patches) + estimatePatchBytes(inverse),
      };
      this.undoStack.push(entry);
      this.undoBytes += entry.bytes;
      this.enforceLimits();
    }
    this.redoStack = [];
    this.coalesceOpen = true;
    for (const [id, rev] of revAfter) {
      if (rev === undefined) this.revs.delete(id);
      else this.revs.set(id, rev);
    }
    this.snap = this.view(next);
    const change: StoreChange = {
      label: cmd.label,
      docIds,
      patches: toDocPatches(patches, next),
      inverse: toDocPatches(inverse, base.state),
      origin: 'command',
    };
    this.notify(change);
    return change;
  }

  private enforceLimits(): void {
    while (
      this.undoStack.length > 1 &&
      (this.undoStack.length > this.maxEntries || this.undoBytes > this.maxBytes)
    ) {
      const dropped = this.undoStack.shift();
      if (dropped !== undefined) this.undoBytes -= dropped.bytes;
      this.trimmed = true;
    }
  }

  undo(): StoreChange | null {
    if (this.readOnly) return null;
    const entry = this.undoStack.pop();
    if (entry === undefined) return null;
    this.undoBytes -= entry.bytes;
    entry.base = undefined;
    this.coalesceOpen = false;
    this.redoStack.push(entry);
    return this.replay(entry, entry.inverse, entry.patches, entry.revBefore, 'undo');
  }

  redo(): StoreChange | null {
    if (this.readOnly) return null;
    const entry = this.redoStack.pop();
    if (entry === undefined) return null;
    this.coalesceOpen = false;
    this.undoStack.push(entry);
    this.undoBytes += entry.bytes;
    return this.replay(entry, entry.patches, entry.inverse, entry.revAfter, 'redo');
  }

  private replay(
    entry: Entry,
    forward: readonly Patch[],
    backward: readonly Patch[],
    revs: ReadonlyMap<DocId, number | undefined>,
    origin: 'undo' | 'redo',
  ): StoreChange {
    const prev = this.snap.state;
    const next = applyPatchList(immer, prev, forward);
    for (const [id, rev] of revs) {
      if (rev === undefined) this.revs.delete(id);
      else this.revs.set(id, rev);
    }
    this.snap = this.view(next);
    const change: StoreChange = {
      label: entry.label,
      docIds: entry.docIds,
      patches: toDocPatches(forward, next),
      inverse: toDocPatches(backward, prev),
      origin,
    };
    this.notify(change);
    return change;
  }

  canUndo(): boolean {
    return !this.readOnly && this.undoStack.length > 0;
  }

  canRedo(): boolean {
    return !this.readOnly && this.redoStack.length > 0;
  }

  undoLabel(): string | null {
    return this.canUndo() ? (this.undoStack[this.undoStack.length - 1]?.label ?? null) : null;
  }

  redoLabel(): string | null {
    return this.canRedo() ? (this.redoStack[this.redoStack.length - 1]?.label ?? null) : null;
  }

  breakCoalescing(): void {
    this.coalesceOpen = false;
    const top = this.undoStack[this.undoStack.length - 1];
    if (top !== undefined) top.base = undefined;
  }

  history(): HistoryView {
    const entries: HistoryEntry[] = [];
    for (const e of this.undoStack) entries.push({ label: e.label, docIds: e.docIds });
    for (let i = this.redoStack.length - 1; i >= 0; i--) {
      const e = this.redoStack[i];
      if (e !== undefined) entries.push({ label: e.label, docIds: e.docIds });
    }
    return { entries, applied: this.undoStack.length, trimmed: this.trimmed };
  }

  revertTo(applied: number): number {
    if (this.readOnly) return 0;
    const total = this.undoStack.length + this.redoStack.length;
    const target = Math.max(0, Math.min(total, Math.floor(applied)));
    let steps = 0;
    while (this.undoStack.length > target && this.undo() !== null) steps++;
    while (this.undoStack.length < target && this.redo() !== null) steps++;
    return steps;
  }

  /** Number of undo entries and their estimated size in bytes (for tests and diagnostics). */
  historyStats(): { undo: number; redo: number; bytes: number } {
    return { undo: this.undoStack.length, redo: this.redoStack.length, bytes: this.undoBytes };
  }

  subscribe(fn: (change: StoreChange) => void): Unsubscribe {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private notify(change: StoreChange): void {
    let error: unknown;
    let failed = false;
    for (const fn of [...this.listeners]) {
      try {
        fn(change);
      } catch (e) {
        if (!failed) error = e;
        failed = true;
      }
    }
    if (failed) throw error;
  }

  // ---- validation and serialization ------------------------------------------------------------

  validate(docIds?: readonly DocId[]): readonly Problem[] {
    const out = this.validation.validate(this.snap, docIds, (doc) => this.newerPaths.has(doc.path));
    const wanted = docIds === undefined ? undefined : new Set(docIds);
    for (const problems of this.fileProblems.values()) {
      for (const p of problems)
        if (wanted === undefined || (p.docId !== undefined && wanted.has(p.docId))) out.push(p);
    }
    return sortProblems(out);
  }

  serialize(docId: DocId): string {
    const doc = this.snap.getDoc(docId);
    if (doc === undefined) throw new Error(`No document "${docId}"`);
    const cached = this.serialized.get(doc.data);
    if (cached !== undefined && cached.kind === doc.kind) return cached.text;
    const text = serializeDocument(doc.kind, doc.data);
    this.serialized.set(doc.data, { kind: doc.kind, text });
    return text;
  }

  // ---- saving ----------------------------------------------------------------------------------

  private isDirty(doc: Doc): boolean {
    const saved = this.saved.get(doc.id);
    return saved === undefined || saved.rev !== this.revs.get(doc.id) || saved.path !== doc.path;
  }

  dirtyDocs(): readonly DocId[] {
    return this.snap
      .listDocs()
      .filter((d) => this.isDirty(d))
      .map((d) => d.id);
  }

  removedDocs(): readonly DocId[] {
    return [...this.saved.keys()].filter((id) => this.snap.getDoc(id) === undefined);
  }

  savePlan(): SavePlan {
    const writes: { docId: DocId; path: string; text: string }[] = [];
    const renames: { from: string; to: string }[] = [];
    const revs = new Map<DocId, number>();
    const targets = new Set<string>();
    for (const doc of this.snap.listDocs()) {
      const saved = this.saved.get(doc.id);
      const rev = this.revs.get(doc.id) ?? -1;
      if (saved !== undefined && saved.path !== doc.path) {
        renames.push({ from: saved.path, to: doc.path });
        targets.add(doc.path);
      }
      if (saved === undefined || saved.rev !== rev) {
        writes.push({ docId: doc.id, path: doc.path, text: this.serialize(doc.id) });
        revs.set(doc.id, rev);
        targets.add(doc.path);
      }
    }
    const deletes: string[] = [];
    for (const [id, saved] of this.saved) {
      if (this.snap.getDoc(id) === undefined && !targets.has(saved.path)) deletes.push(saved.path);
    }
    const plan: SavePlan = {
      writes,
      renames: orderRenames(renames),
      deletes: deletes.sort(compareStrings),
    };
    this.planRevs.set(plan, revs);
    return plan;
  }

  markSaved(done: SavePlan, plan: SavePlan = done): void {
    const revs = this.planRevs.get(plan);
    for (const r of done.renames) {
      for (const saved of this.saved.values()) if (saved.path === r.from) saved.path = r.to;
      this.fileProblems.delete(r.from);
      this.fileProblems.delete(r.to);
    }
    for (const w of done.writes) {
      this.fileProblems.delete(w.path);
      const doc = this.snap.getDoc(w.docId);
      let rev = revs?.get(w.docId);
      if (rev === undefined) {
        // A plan this store did not make: trust it only if it matches the current text.
        rev =
          doc !== undefined && this.serialize(doc.id) === w.text
            ? (this.revs.get(doc.id) ?? -1)
            : -1;
      }
      this.saved.set(w.docId, { path: w.path, rev });
    }
    // Files of removed documents are gone: trashed, or overwritten by another document's file.
    const deleted = new Set(done.deletes);
    for (const path of deleted) this.fileProblems.delete(path);
    const occupied = new Set<string>();
    for (const [id, saved] of this.saved)
      if (this.snap.getDoc(id) !== undefined) occupied.add(saved.path);
    for (const [id, saved] of [...this.saved]) {
      // A document that came back while its file went to the trash (undo) has no file now either.
      if (
        deleted.has(saved.path) ||
        (this.snap.getDoc(id) === undefined && occupied.has(saved.path))
      ) {
        this.saved.delete(id);
      }
    }
  }

  fileOf(docId: DocId): string | undefined {
    return this.saved.get(docId)?.path;
  }

  docOfFile(path: string): Doc | undefined {
    const p = normalizeRelPath(path);
    for (const [id, saved] of this.saved) {
      const doc = saved.path === p ? this.snap.getDoc(id) : undefined;
      if (doc !== undefined) return doc;
    }
    return undefined;
  }

  fileGone(path: string): void {
    const p = normalizeRelPath(path);
    for (const [id, saved] of [...this.saved]) if (saved.path === p) this.saved.delete(id);
    this.fileProblems.delete(p);
    this.newerPaths.delete(p);
  }

  fileUnreadable(path: string, why: string | null): void {
    const p = normalizeRelPath(path);
    this.fileProblems.delete(p);
    if (why === null || classifyDocument(p) === null) return;
    const problem: Problem = {
      severity: 'error',
      code: MODEL_CODES.unreadableFile,
      message: `The file cannot be read: ${why}`,
      path: '',
      file: p,
    };
    const doc = this.docOfFile(p) ?? this.snap.docByPath(p);
    if (doc !== undefined) problem.docId = doc.id;
    this.fileProblems.set(p, [problem]);
  }

  // ---- external changes ------------------------------------------------------------------------

  /** Drops undo/redo entries touching `docId`, and older entries that depend on dropped ones. */
  private dropHistory(docId: DocId): void {
    const filter = (entries: Entry[]): Entry[] => {
      const tainted = new Set([docId]);
      const keep: Entry[] = [];
      for (let i = entries.length - 1; i >= 0; i--) {
        const e = entries[i];
        if (e === undefined) continue;
        if (e.docIds.some((id) => tainted.has(id))) {
          for (const id of e.docIds) tainted.add(id);
        } else keep.push(e);
      }
      return keep.reverse();
    };
    const top = this.undoStack[this.undoStack.length - 1];
    const before = this.undoStack.length;
    this.undoStack = filter(this.undoStack);
    if (this.undoStack.length < before) this.trimmed = true;
    this.redoStack = filter(this.redoStack);
    this.undoBytes = this.undoStack.reduce((n, e) => n + e.bytes, 0);
    if (this.undoStack[this.undoStack.length - 1] !== top) this.coalesceOpen = false;
  }

  private commitExternal(next: ProjectState, label: string): StoreChange | null {
    const prev = this.snap.state;
    const patches = diffState(prev, next);
    if (patches.length === 0) return null;
    // An open undo step would be compared with its start again, and take this in.
    this.breakCoalescing();
    const inverse = diffState(next, prev);
    this.snap = this.view(next);
    const change: StoreChange = {
      label,
      docIds: touchedDocs(patches),
      patches: toDocPatches(patches, next),
      inverse: toDocPatches(inverse, prev),
      origin: 'external',
    };
    this.notify(change);
    return change;
  }

  filesMoved(moves: ReadonlyMap<DocId, string>): StoreChange | null {
    const paths = new Map<DocId, string>();
    for (const [id, path] of moves) {
      const doc = this.snap.getDoc(id);
      const saved = this.saved.get(id);
      const p = normalizeRelPath(path);
      if (doc === undefined || saved === undefined || classifyDocument(p) !== doc.kind) continue;
      if (saved.path === doc.path) paths.set(id, p);
      this.saved.set(id, { path: p, rev: saved.rev });
      this.fileProblems.delete(p);
    }
    const taken = new Set([...moves.keys()].map((id) => this.saved.get(id)?.path));
    for (const [id, saved] of [...this.saved])
      if (!moves.has(id) && taken.has(saved.path)) this.saved.delete(id);
    return this.setPaths(paths, 'Moved on disk');
  }

  /** This file holds this document now, as `rev`, and none that was there before. */
  private loadedFrom(path: string, id: DocId, rev: number): void {
    for (const [other, saved] of [...this.saved]) if (saved.path === path) this.saved.delete(other);
    this.saved.set(id, { path, rev });
  }

  relocate(docId: DocId, path: string): StoreChange | null {
    return this.setPaths(new Map([[docId, normalizeRelPath(path)]]), 'Moved on disk');
  }

  private setPaths(paths: ReadonlyMap<DocId, string>, label: string): StoreChange | null {
    const next = immer.produce(this.snap.state, (d) => {
      for (const [id, path] of paths) {
        const rec = d.docs[id];
        if (rec !== undefined) rec.path = path;
      }
    });
    return this.commitExternal(next, label);
  }

  reloadFromDisk(path: string, text: string | null): StoreChange | null {
    const p = normalizeRelPath(path);
    const kind = classifyDocument(p);
    if (kind === null) return null;
    // A document that is only going to be saved under this name has not lost its file.
    const existing = this.docOfFile(p) ?? (text === null ? undefined : this.snap.docByPath(p));
    const state = this.snap.state;

    if (text === null) {
      this.fileGone(p);
      if (existing === undefined) return null;
      const id = existing.id;
      const next = immer.produce(state, (d) => {
        delete d.docs[id];
      });
      this.revs.delete(id);
      this.saved.delete(id);
      this.dropHistory(id);
      return this.commitExternal(next, 'Deleted on disk');
    }

    const fileProblem = (problem: Omit<Problem, 'file'>): null => {
      const pr: Problem = { ...problem, file: p };
      if (existing !== undefined) pr.docId = existing.id;
      this.fileProblems.set(p, [pr]);
      return null;
    };
    const parsed = parseJsonText(text);
    if (!parsed.ok) {
      return fileProblem({
        severity: 'error',
        code: MODEL_CODES.invalidJson,
        message: `Invalid JSON at line ${parsed.line}, column ${parsed.column}: ${parsed.message}`,
        path: '',
        line: parsed.line,
        column: parsed.column,
      });
    }
    if (!isJsonObject(parsed.value)) {
      return fileProblem({
        severity: 'error',
        code: MODEL_CODES.notAnObject,
        message: 'A document must be a JSON object',
        path: '',
      });
    }
    const migrated = migrateDocument(kind, parsed.value, this.migrations);
    const data = migrated.data;
    const id = docIdOf(kind, data, p);
    if (id === undefined) {
      return fileProblem({
        severity: 'error',
        code: MODEL_CODES.missingId,
        message: 'The document has no id',
        path: '/id',
      });
    }
    const other = this.snap.getDoc(id);
    if (other !== undefined && other.id !== existing?.id) {
      return fileProblem({
        severity: 'error',
        code: MODEL_CODES.duplicateDocId,
        message: `Id "${id}" is already used by ${other.path}; this file is ignored`,
        path: '',
        docId: id,
      });
    }
    this.fileProblems.delete(p);
    if (migrated.status === 'newer') this.newerPaths.add(p);
    else this.newerPaths.delete(p);
    if (migrated.status === 'noMigration') {
      this.fileProblems.set(p, [
        {
          severity: 'error',
          code: MODEL_CODES.noMigration,
          message: `No migration from formatVersion ${migrated.version} for ${kind} documents`,
          path: '/formatVersion',
          docId: id,
          file: p,
        },
      ]);
    }
    freeze(data, true);
    const dirtyAfterLoad = migrated.status === 'migrated';

    if (existing !== undefined && existing.id === id) {
      const free = (this.snap.docByPath(p)?.id ?? id) === id;
      const next = immer.produce(state, (d) => {
        const rec = d.docs[id];
        if (rec === undefined) return;
        rec.data = data as typeof rec.data;
        // The disk's version of the document has the disk's name for it.
        if (free) rec.path = p;
      });
      const patches = diffState(state, next);
      if (patches.length === 0) {
        this.loadedFrom(p, id, dirtyAfterLoad ? -1 : (this.revs.get(id) ?? -1));
        return null;
      }
      const rev = this.nextRev();
      this.revs.set(id, rev);
      this.loadedFrom(p, id, dirtyAfterLoad ? -1 : rev);
      this.dropHistory(id);
      return this.commitExternal(next, 'Changed on disk');
    }

    const removedId = existing?.id;
    const next = immer.produce(state, (d) => {
      if (removedId !== undefined) delete d.docs[removedId];
      d.docs[id] = { id, kind, path: p, data: data as JsonObject };
    });
    if (removedId !== undefined) {
      this.revs.delete(removedId);
      this.saved.delete(removedId);
      this.dropHistory(removedId);
    }
    const rev = this.nextRev();
    this.revs.set(id, rev);
    this.loadedFrom(p, id, dirtyAfterLoad ? -1 : rev);
    this.dropHistory(id);
    return this.commitExternal(next, 'Added on disk');
  }
}

/**
 * Loads a project from its files (04 § 4.1). Files are classified by path (02 § 2.1) and read in
 * path order. Unparseable files (layer 1, with line and column) and documents whose id is already
 * used (the second one is ignored) are reported in `problems`. Older documents are migrated in
 * memory; a newer `formatVersion` makes the store read-only (04 § 4.5).
 */
export function loadProject(
  files: readonly ProjectFile[],
  options: LoadOptions = {},
): LoadResult & { store: Store } {
  const registry = options.migrations ?? defaultMigrations;
  const problems: Problem[] = [];
  const newerVersionPaths: string[] = [];
  const migratedDocIds: DocId[] = [];
  const docs: Record<DocId, Doc> = {};
  const dirty = new Set<DocId>();
  const sorted = files
    .map((f) => ({ path: normalizeRelPath(f.path), text: f.text }))
    .sort((a, b) => compareStrings(a.path, b.path));
  for (const file of sorted) {
    const kind = classifyDocument(file.path);
    if (kind === null) continue;
    const parsed = parseJsonText(file.text);
    if (!parsed.ok) {
      problems.push({
        severity: 'error',
        code: MODEL_CODES.invalidJson,
        message: `Invalid JSON at line ${parsed.line}, column ${parsed.column}: ${parsed.message}`,
        path: '',
        file: file.path,
        line: parsed.line,
        column: parsed.column,
      });
      continue;
    }
    if (!isJsonObject(parsed.value)) {
      problems.push({
        severity: 'error',
        code: MODEL_CODES.notAnObject,
        message: 'A document must be a JSON object',
        path: '',
        file: file.path,
      });
      continue;
    }
    const migrated = migrateDocument(kind, parsed.value, registry);
    const data = migrated.data;
    const id = docIdOf(kind, data, file.path);
    if (id === undefined) {
      problems.push({
        severity: 'error',
        code: MODEL_CODES.missingId,
        message: 'The document has no id and is not loaded',
        path: '/id',
        file: file.path,
      });
      continue;
    }
    const first = Object.hasOwn(docs, id) ? docs[id] : undefined;
    if (first !== undefined) {
      problems.push({
        severity: 'error',
        code: MODEL_CODES.duplicateDocId,
        message: `Id "${id}" is already used by ${first.path}; this file is ignored`,
        path: '',
        docId: id,
        file: file.path,
      });
      continue;
    }
    if (migrated.status === 'newer') newerVersionPaths.push(file.path);
    if (migrated.status === 'migrated') {
      migratedDocIds.push(id);
      dirty.add(id);
    }
    if (migrated.status === 'noMigration') {
      problems.push({
        severity: 'error',
        code: MODEL_CODES.noMigration,
        message: `No migration from formatVersion ${migrated.version} for ${kind} documents`,
        path: '/formatVersion',
        docId: id,
        file: file.path,
      });
    }
    docs[id] = freeze({ id, kind, path: file.path, data: freeze(data, true) });
  }
  const store = new Store(
    freeze({ docs }),
    { dirty, newerPaths: newerVersionPaths, problems },
    options,
  );
  return { store, problems: sortProblems(problems), newerVersionPaths, migratedDocIds };
}
