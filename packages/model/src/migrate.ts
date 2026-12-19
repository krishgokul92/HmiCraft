/** Format versioning and migrations (04 § 4.5). */
import { FORMAT_VERSIONS } from '@hmicraft/schema';
import { isJsonObject } from './json';
import { aimLampsFromTheirNode } from './migrate-lamps';
import type { DocKind, JsonObject } from './types';

/** A pure migration of one document from `formatVersion` n to n + 1. */
export type Migration = (data: JsonObject) => JsonObject;

/** Migrations by kind and source version: `migrate(kind, n → n+1)`. */
export interface MigrationRegistry {
  /** The `formatVersion` this editor writes and understands for a kind. */
  versionOf(kind: DocKind): number;
  /** Registers the step `from → from + 1` for a kind. Throws if one is already registered. */
  register(kind: DocKind, from: number, migration: Migration): void;
  get(kind: DocKind, from: number): Migration | undefined;
}

/**
 * Creates an empty migration registry. `versions`: the current version of every kind, or one
 * number for all (tests). Default: `FORMAT_VERSIONS`.
 */
export function createMigrationRegistry(
  versions: number | Readonly<Record<DocKind, number>> = FORMAT_VERSIONS,
): MigrationRegistry {
  const steps = new Map<string, Migration>();
  return {
    versionOf: (kind) => (typeof versions === 'number' ? versions : versions[kind]),
    register(kind, from, migration) {
      const key = `${kind}:${from}`;
      if (steps.has(key))
        throw new Error(`Migration ${kind} ${from} → ${from + 1} is already registered`);
      steps.set(key, migration);
    },
    get(kind, from) {
      return steps.get(`${kind}:${from}`);
    },
  };
}

/** The registry used when `loadProject` gets none. */
export const defaultMigrations: MigrationRegistry = createMigrationRegistry();
defaultMigrations.register('scene3d', 1, aimLampsFromTheirNode);

/** Outcome of `migrateDocument`. */
export type MigrationResult =
  /** Already at the current version, or without an integer `formatVersion` (left to validation). */
  | { status: 'current'; data: JsonObject }
  | { status: 'migrated'; data: JsonObject; from: number; to: number }
  /** Newer than this editor: the project opens read-only. */
  | { status: 'newer'; data: JsonObject; version: number }
  /** Older, but a step is missing: loaded as it is, and reported. */
  | { status: 'noMigration'; data: JsonObject; version: number };

/**
 * Brings a document to the current format version by running each step in memory. Each step's
 * result gets `formatVersion` n + 1.
 */
export function migrateDocument(
  kind: DocKind,
  data: JsonObject,
  registry: MigrationRegistry,
): MigrationResult {
  const version = data['formatVersion'];
  if (typeof version !== 'number' || !Number.isInteger(version)) return { status: 'current', data };
  const target = registry.versionOf(kind);
  if (version > target) return { status: 'newer', data, version };
  if (version === target) return { status: 'current', data };
  let current = data;
  for (let v = version; v < target; v++) {
    const step = registry.get(kind, v);
    if (step === undefined) return { status: 'noMigration', data, version };
    const next = step(current);
    if (!isJsonObject(next))
      throw new Error(`Migration ${kind} ${v} → ${v + 1} did not return an object`);
    current = { ...next, formatVersion: v + 1 };
  }
  return { status: 'migrated', data: current, from: version, to: target };
}
