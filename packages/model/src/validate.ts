/**
 * Validation layers 1–5 and the lint rules (04 § 4.6, 07 § 7.9). Layer 2 runs the schema
 * package's validator; layer 3 checks references (references.ts); layer 4 semantics
 * (semantics.ts, expressions.ts, animation-checks.ts); layer 5 budgets and lint (lint.ts).
 * Duplicate animation names found by the schema validator get the `anim.duplicateName` code, so
 * every animation problem has an `anim.*` code (07 § 7.8). Results are cached per
 * immutable document data (and per project index or context), so validating the documents
 * touched by an edit costs only those documents.
 */
import { FORMAT_TO_KIND, PROBLEM_CODES } from '@hmicraft/schema';
import { ANIMATION_CODES, checkAnimations } from './animation-checks';
import { buildContext, type ProjectContext } from './context';
import { EXPR_API, type ExprApi } from './expressions';
import { compareStrings, comparePointers } from './json';
import { lintDocument } from './lint';
import { buildIndex, checkReferences, type ProjectIndex } from './references';
import { checkSemantics, finishDrafts } from './semantics';
import type { Snapshot } from './snapshot';
import type { Doc, DocId, Problem } from './types';
import { schemaValidator } from './validate-shared';

export { schemaValidator };

/** Stable problem codes of this package beyond the schema and reference codes. */
export const MODEL_CODES = {
  /** Layer 1: unparseable JSON (same code as the schema package). */
  invalidJson: 'parse.invalidJson',
  /** The file's root is not a JSON object. */
  notAnObject: 'format.missing',
  /** The `format` field names another kind than the file pattern. */
  kindMismatch: 'format.kindMismatch',
  /** An older `formatVersion` without a registered migration. */
  noMigration: 'format.noMigration',
  /** A file whose text cannot be had: locked, or not UTF-8. */
  unreadableFile: 'load.unreadable',
  /** A document without a usable id (no `id` field, or a strings file without a locale). */
  missingId: 'load.missingId',
  /** Two documents share an id: the second one loaded is ignored (04 § 4.1). */
  duplicateDocId: 'semantic.duplicateDocId',
  /** A strings file whose name does not match its `locale` field. */
  localeFileMismatch: 'ref.localeFileMismatch',
} as const;

/** Pointer of an animation's name (03 § 3.5). */
const ANIMATION_NAME_RE = /^\/animations\/\d+\/name$/;

function isHostKind(kind: Doc['kind']): boolean {
  return kind === 'screen' || kind === 'component' || kind === 'scene3d';
}

/** Deterministic problem order: file, JSON Pointer (numeric-aware), code, message. */
export function compareProblems(a: Problem, b: Problem): number {
  return (
    compareStrings(a.file ?? '', b.file ?? '') ||
    comparePointers(a.path, b.path) ||
    compareStrings(a.code, b.code) ||
    compareStrings(a.message, b.message) ||
    compareStrings(a.severity, b.severity)
  );
}

/** Drops exact duplicates and sorts. */
export function sortProblems(problems: readonly Problem[]): Problem[] {
  const seen = new Set<string>();
  const out: Problem[] = [];
  for (const p of problems) {
    const key = `${p.file ?? ''}\u0000${p.docId ?? ''}\u0000${p.path}\u0000${p.code}\u0000${p.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(p);
  }
  return out.sort(compareProblems);
}

/** Per-store validation with caches. */
export class ValidationEngine {
  private readonly layer2 = new WeakMap<object, readonly Problem[]>();
  private readonly layer3 = new WeakMap<
    object,
    { index: ProjectIndex; problems: readonly Problem[] }
  >();
  private readonly layer45 = new WeakMap<
    object,
    { ctx: ProjectContext; problems: readonly Problem[] }
  >();
  private index: ProjectIndex | undefined;
  private indexState: object | undefined;
  private context: ProjectContext | undefined;
  private contextState: object | undefined;

  /** `exprApi` replaces `@hmicraft/expr` for expression checks (tests). */
  constructor(private readonly exprApi: ExprApi = EXPR_API) {}

  /** Layers 2–5 for the given documents (all when omitted). Layer-1 problems are added by the store. */
  validate(
    snapshot: Snapshot,
    docIds: readonly DocId[] | undefined,
    isNewer: (doc: Doc) => boolean,
  ): Problem[] {
    const docs =
      docIds === undefined ? snapshot.listDocs() : docIds.map((id) => snapshot.getDoc(id));
    const index = this.indexFor(snapshot);
    const ctx = this.contextFor(snapshot, index);
    const out: Problem[] = [];
    for (const doc of docs) {
      if (doc === undefined) continue;
      const withFile = (p: Problem): Problem => ({ ...p, docId: doc.id, file: doc.path });
      for (const p of this.schemaProblems(doc)) out.push(withFile(p));
      if (doc.kind === 'strings') {
        const locale = doc.data['locale'];
        const expected = `locales/${typeof locale === 'string' ? locale : ''}.strings.json`;
        if (typeof locale === 'string' && doc.path !== expected) {
          out.push({
            severity: 'warning',
            code: MODEL_CODES.localeFileMismatch,
            message: `Locale ${locale} is stored in ${doc.path}; expected ${expected}`,
            docId: doc.id,
            file: doc.path,
            path: '/locale',
          });
        }
      }
      if (isNewer(doc)) continue;
      for (const p of this.referenceProblems(doc, index)) out.push(withFile(p));
      for (const p of this.semanticProblems(doc, ctx)) out.push(withFile(p));
    }
    return out;
  }

  private indexFor(snapshot: Snapshot): ProjectIndex {
    if (this.index !== undefined && this.indexState === snapshot.state) return this.index;
    this.index = buildIndex(snapshot.listDocs(), this.index);
    this.indexState = snapshot.state;
    return this.index;
  }

  private contextFor(snapshot: Snapshot, index: ProjectIndex): ProjectContext {
    if (this.context !== undefined && this.contextState === snapshot.state) return this.context;
    this.context = buildContext(snapshot.listDocs(), index, this.context);
    this.contextState = snapshot.state;
    return this.context;
  }

  /** Layers 4 and 5 of one document, cached against the project context. */
  private semanticProblems(doc: Doc, ctx: ProjectContext): readonly Problem[] {
    const cached = this.layer45.get(doc.data);
    if (cached !== undefined && cached.ctx === ctx) return cached.problems;
    const problems = [
      ...checkSemantics(doc, ctx, this.exprApi),
      ...(isHostKind(doc.kind) ? finishDrafts(doc, checkAnimations(doc, ctx)) : []),
      ...lintDocument(doc, ctx),
    ];
    if (Object.isFrozen(doc.data)) this.layer45.set(doc.data, { ctx, problems });
    return problems;
  }

  private schemaProblems(doc: Doc): readonly Problem[] {
    const cached = this.layer2.get(doc.data);
    if (cached !== undefined) return cached;
    const problems: Problem[] = schemaValidator()
      .validate(doc.data)
      .map((p) =>
        p.code === PROBLEM_CODES.duplicateName && ANIMATION_NAME_RE.test(p.path)
          ? { ...p, code: ANIMATION_CODES.duplicateName }
          : p,
      );
    const format = doc.data['format'];
    if (
      typeof format === 'string' &&
      Object.hasOwn(FORMAT_TO_KIND, format) &&
      FORMAT_TO_KIND[format] !== doc.kind
    ) {
      problems.push({
        severity: 'error',
        code: MODEL_CODES.kindMismatch,
        message: `A ${doc.kind} file holds a "${format}" document`,
        path: '/format',
      });
    }
    if (Object.isFrozen(doc.data)) this.layer2.set(doc.data, problems);
    return problems;
  }

  private referenceProblems(doc: Doc, index: ProjectIndex): readonly Problem[] {
    const cached = this.layer3.get(doc.data);
    if (cached !== undefined && cached.index === index) return cached.problems;
    const problems = checkReferences(doc, index);
    if (Object.isFrozen(doc.data)) this.layer3.set(doc.data, { index, problems });
    return problems;
  }
}
