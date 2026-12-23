/**
 * Contracts of the project model (09 § 9.3). Implementations live next to this file.
 * Headless: no DOM, no React, no rendering libraries.
 */
import type { DocumentKind, Problem as SchemaProblem } from '@hmicraft/schema';

/**
 * Project-unique document id.
 * - Documents with an `id` field (project, screen, component, scene3d, data, asset) use it.
 * - `themes/tokens.json` uses `tokens`.
 * - `locales/<locale>.strings.json` uses `strings:<locale>`.
 */
export type DocId = string;

/** The eight document kinds of 02 § 2.1. */
export type DocKind = DocumentKind;

export type JsonValue = null | boolean | number | string | JsonValue[] | JsonObject;
export interface JsonObject {
  [key: string]: JsonValue;
}

/** A loaded document. Immutable: change it only through commands. */
export interface Doc {
  readonly id: DocId;
  readonly kind: DocKind;
  /** Path relative to the project root, forward slashes (04 § 4.1). */
  readonly path: string;
  readonly data: Readonly<JsonObject>;
}

/** RFC 6902 operation. `path` is a JSON Pointer into one document. */
export interface JsonPatchOp {
  op: 'add' | 'remove' | 'replace';
  path: string;
  value?: JsonValue;
}

/**
 * A patch operation on one document. Adding or removing a whole document uses `path: ""`
 * (`add` carries `{ kind, path, data }` of the new document as `value`). A change of the
 * document's file path (rename or move) is a `replace` with `path: ""` whose value is the
 * whole document `{ kind, path, data }` with the new path; it comes after the document's other
 * patches in the list.
 */
export interface DocPatch extends JsonPatchOp {
  docId: DocId;
}

export interface StoreChange {
  label: string;
  docIds: readonly DocId[];
  /** Forward patches, in order. */
  patches: readonly DocPatch[];
  /** Patches that undo `patches`, in order. */
  inverse: readonly DocPatch[];
  origin: 'command' | 'undo' | 'redo' | 'external';
}

/** Read-only view of the project. */
export interface ProjectSnapshot {
  getDoc(id: DocId): Doc | undefined;
  /** Documents sorted by path. */
  listDocs(kind?: DocKind): readonly Doc[];
  docByPath(path: string): Doc | undefined;
  /**
   * Why the file at this path could not be read as a document (broken JSON, an id that is taken);
   * undefined if it was, or if there is no such file. Commands make no document there: the next
   * save would replace a file that the user may still repair.
   */
  unreadable(path: string): string | undefined;
}

/** What a command's `run` receives. Document data are Immer drafts: mutate them directly. */
export interface DraftProject {
  /** Mutable draft of a document's data, or undefined if there is no such document. */
  doc(id: DocId): JsonObject | undefined;
  /**
   * Adds a document. Throws if its id or path is already used, or if the file at the path could
   * not be read (`ProjectSnapshot.unreadable`), unless `replaceFile` says that it may go.
   */
  addDoc(doc: {
    id: DocId;
    kind: DocKind;
    path: string;
    data: JsonObject;
    replaceFile?: boolean;
  }): void;
  removeDoc(id: DocId): void;
  /** Changes the file path of a document (rename or move). Throws as `addDoc` does. */
  setPath(id: DocId, path: string): void;
  /** The project as it was before this command. */
  readonly base: ProjectSnapshot;
}

export interface Command {
  /** Undo-history label, e.g. "Move 3 nodes", "Change fill". */
  label: string;
  /**
   * Consecutive commands with the same key merge into one undo entry (drags, scrubbing,
   * typing in one Inspector field) until `breakCoalescing()` is called.
   */
  coalesceKey?: string;
  run(draft: DraftProject): void;
}

export type Unsubscribe = () => void;

/**
 * Problems from validation layers 1–5 and the lint rules (04 § 4.6, 07 § 7.9). Codes extend the
 * schema package's codes. Severity `info` is used by lint rules only (unused documents).
 */
export type Problem = Omit<SchemaProblem, 'code'> & {
  code: string;
  /** Path of the file, relative to the project root. Set on every problem from this package. */
  file?: string;
  /** 1-based line and column of a layer-1 parse error. */
  line?: number;
  column?: number;
  /**
   * Expression problems (`expr.*`): the character range `[start, end)` inside the expression
   * string that `path` points to.
   */
  exprRange?: { start: number; end: number };
};

/** File-system work needed to save (04 § 4.4 rule 7: writes are atomic, done by the caller). */
export interface SavePlan {
  /** Documents to write, with their deterministic text. */
  writes: readonly { docId: DocId; path: string; text: string }[];
  /** Renamed documents whose old file must be moved: performed before writes. */
  renames: readonly { from: string; to: string }[];
  /** Files of removed documents, to move to the trash. */
  deletes: readonly string[];
}

/** One entry of the undo history (07 § 7.17). */
export interface HistoryEntry {
  readonly label: string;
  /** Documents the entry touched. */
  readonly docIds: readonly DocId[];
}

/** The undo history: `entries.slice(0, applied)` can be undone, the rest redone. */
export interface HistoryView {
  readonly entries: readonly HistoryEntry[];
  /** How many entries are applied (the undo stack's depth). */
  readonly applied: number;
  /** True when older entries were dropped by the limits (1,000 entries or 200 MB). */
  readonly trimmed: boolean;
}

export interface ProjectStore extends ProjectSnapshot {
  readonly projectId: string;
  /** True when a document has a newer `formatVersion` than supported (04 § 4.5). */
  readonly readOnly: boolean;

  /** Runs a command. Returns null if it changed nothing or the store is read-only. */
  apply(cmd: Command): StoreChange | null;
  undo(): StoreChange | null;
  redo(): StoreChange | null;
  canUndo(): boolean;
  canRedo(): boolean;
  undoLabel(): string | null;
  redoLabel(): string | null;
  /** The next command starts a new undo entry, even with the same coalesce key. */
  breakCoalescing(): void;
  /** P1 Edit → History (07 § 7.17): the undo and redo entries, oldest first. */
  history(): HistoryView;
  /**
   * Undoes or redoes entries until exactly `applied` history entries are applied (0 = the oldest
   * state kept). One undo or redo per step, so listeners see the usual changes. Returns the
   * number of steps taken; out-of-range positions are clamped.
   */
  revertTo(applied: number): number;

  subscribe(fn: (change: StoreChange) => void): Unsubscribe;

  /**
   * Validation layers 1–5 and the P0 lint rules (04 § 4.6, 07 § 7.9) for the given documents, or
   * all. Budgets and lint use the project's active device profile. Sorted deterministically.
   */
  validate(docIds?: readonly DocId[]): readonly Problem[];

  /** Deterministic file text of a document (04 § 4.4). */
  serialize(docId: DocId): string;
  /**
   * Documents changed since they were loaded or last saved, including added ones. Removed
   * documents are not listed (getDoc would not find them): their files are in
   * `savePlan().deletes`.
   */
  dirtyDocs(): readonly DocId[];
  /** Documents removed since they were loaded or last saved, whose files are still there. */
  removedDocs(): readonly DocId[];
  /** Everything a save must do. */
  savePlan(): SavePlan;
  /**
   * Records what of a save plan was carried out: those documents are clean again. `done` may be a
   * part of `plan`, such as one write, so that a save that fails half way goes on from there.
   */
  markSaved(done: SavePlan, plan?: SavePlan): void;

  /**
   * The path of a document's file on disk, undefined if it has none yet. For a document that was
   * renamed here and not saved since, that is its old path; removed documents have theirs too.
   */
  fileOf(docId: DocId): string | undefined;
  /** The document whose file on disk has this path (see `fileOf`). */
  docOfFile(path: string): Doc | undefined;
  /** The file is gone from the disk, but its document stays: the next save writes it anew. */
  fileGone(path: string): void;
  /**
   * The file is there, but its text cannot be had (`why`); its document stays as it is. Null: it
   * can be read again.
   */
  fileUnreadable(path: string, why: string | null): void;
  /**
   * Someone else renamed or moved files (07 § 7.2): the documents follow, except those renamed
   * here too. Not undoable. Returns the change, or null if nothing changed.
   */
  filesMoved(moves: ReadonlyMap<DocId, string>): StoreChange | null;
  /**
   * Gives a document another path, because someone else's file has taken its own. Not undoable.
   */
  relocate(docId: DocId, path: string): StoreChange | null;

  /**
   * Applies a change made on disk by someone else (07 § 7.2 "External changes"). `text` null
   * means the file was deleted. Not undoable: undo entries touching the document are dropped.
   * Returns the change, or null if nothing changed. Parse/schema problems go to `validate`.
   */
  reloadFromDisk(path: string, text: string | null): StoreChange | null;
}

/** A file handed to `loadProject`. */
export interface ProjectFile {
  /** Path relative to the project root, forward slashes. */
  path: string;
  text: string;
}

export interface LoadResult {
  store: ProjectStore;
  /** Layer 1 problems (unparseable files) and duplicate-id problems found while loading. */
  problems: readonly Problem[];
  /** Paths of documents with a newer `formatVersion` (the store is then read-only). */
  newerVersionPaths: readonly string[];
  /** Ids of documents that were migrated in memory (04 § 4.5). */
  migratedDocIds: readonly DocId[];
}
