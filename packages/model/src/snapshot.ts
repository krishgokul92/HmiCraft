/** Immutable project state and its read-only view. */
import { compareStrings } from './json';
import type { Doc, DocId, DocKind, ProjectSnapshot } from './types';

/** The whole project: documents by id. Immutable (frozen by Immer). */
export interface ProjectState {
  readonly docs: Readonly<Record<DocId, Doc>>;
}

/** Read-only view of a project state, with lazily built indexes. */
export class Snapshot implements ProjectSnapshot {
  private sorted: readonly Doc[] | undefined;
  private byKind: Map<DocKind, readonly Doc[]> | undefined;
  private byPath: Map<string, Doc> | undefined;

  /** `unread` answers `unreadable`: the state holds documents, not files. */
  constructor(
    readonly state: ProjectState,
    private readonly unread: (path: string) => string | undefined = () => undefined,
  ) {}

  getDoc(id: DocId): Doc | undefined {
    return Object.hasOwn(this.state.docs, id) ? this.state.docs[id] : undefined;
  }

  listDocs(kind?: DocKind): readonly Doc[] {
    if (this.sorted === undefined) {
      this.sorted = Object.values(this.state.docs).sort((a, b) => compareStrings(a.path, b.path));
    }
    if (kind === undefined) return this.sorted;
    this.byKind ??= new Map();
    let list = this.byKind.get(kind);
    if (list === undefined) {
      list = this.sorted.filter((d) => d.kind === kind);
      this.byKind.set(kind, list);
    }
    return list;
  }

  docByPath(path: string): Doc | undefined {
    if (this.byPath === undefined) {
      this.byPath = new Map();
      for (const d of Object.values(this.state.docs)) this.byPath.set(d.path, d);
    }
    return this.byPath.get(path);
  }

  unreadable(path: string): string | undefined {
    return this.unread(path);
  }
}

/**
 * Whether a new document (or `docId`) cannot have this path: another one has it, or a file that
 * could not be read. Upper and lower case do not count: Windows takes `Home` and `home` for one
 * file.
 */
export function pathTaken(project: ProjectSnapshot, path: string, docId?: DocId): boolean {
  const name = path.toLowerCase();
  return (
    project.unreadable(path) !== undefined ||
    project.listDocs().some((d) => d.id !== docId && d.path.toLowerCase() === name)
  );
}
