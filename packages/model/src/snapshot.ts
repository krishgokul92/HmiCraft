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

  constructor(readonly state: ProjectState) {}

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
}
