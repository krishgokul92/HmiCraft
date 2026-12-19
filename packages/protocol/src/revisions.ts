/**
 * Player-side document revisions (08 § 8.3 `docPatch`): a patch applies only if its `baseRev`
 * is the player's revision of that document; otherwise the player asks for `resync` and the
 * editor answers with `docSet`. Every document of the `init` bundle starts at revision 0.
 *
 * While a resync is outstanding, further patches of that document are dropped (the coming
 * `docSet` contains them), so one mismatch produces one `resync`.
 */

export type PatchDecision = 'apply' | 'resync' | 'ignore';

export class DocRevisions {
  private readonly revs = new Map<string, number>();
  private readonly resyncing = new Set<string>();

  /** Current revision of a document (0 if never changed). */
  get(docId: string): number {
    return this.revs.get(docId) ?? 0;
  }

  /** True while a `resync` of the document is outstanding. */
  isResyncing(docId: string): boolean {
    return this.resyncing.has(docId);
  }

  /**
   * What to do with a `docPatch`: `apply` it, send `resync` (revision mismatch; now marked as
   * outstanding), or `ignore` it (a resync is already outstanding).
   */
  checkPatch(docId: string, baseRev: number): PatchDecision {
    if (this.resyncing.has(docId)) return 'ignore';
    if (baseRev === this.get(docId)) return 'apply';
    this.resyncing.add(docId);
    return 'resync';
  }

  /** Records an applied patch. */
  applied(docId: string, rev: number): void {
    this.revs.set(docId, rev);
  }

  /**
   * Records a patch that matched but could not be applied. Returns true if a `resync` should be
   * sent (false if one is already outstanding).
   */
  failed(docId: string): boolean {
    if (this.resyncing.has(docId)) return false;
    this.resyncing.add(docId);
    return true;
  }

  /** Records a `docSet`: the document is at `rev` and any outstanding resync is answered. */
  set(docId: string, rev: number): void {
    this.revs.set(docId, rev);
    this.resyncing.delete(docId);
  }

  /** Records a `docRemove`. */
  remove(docId: string): void {
    this.revs.delete(docId);
    this.resyncing.delete(docId);
  }

  /** Forgets everything (a new `init`). */
  reset(): void {
    this.revs.clear();
    this.resyncing.clear();
  }
}
