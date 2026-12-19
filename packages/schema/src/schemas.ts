import asset from '../schemas/asset.schema.json' with { type: 'json' };
import bundle from '../schemas/bundle.schema.json' with { type: 'json' };
import common from '../schemas/common.schema.json' with { type: 'json' };
import component from '../schemas/component.schema.json' with { type: 'json' };
import data from '../schemas/data.schema.json' with { type: 'json' };
import logic from '../schemas/logic.schema.json' with { type: 'json' };
import node from '../schemas/node.schema.json' with { type: 'json' };
import project from '../schemas/project.schema.json' with { type: 'json' };
import propsFile from '../schemas/props-file.schema.json' with { type: 'json' };
import scene3d from '../schemas/scene3d.schema.json' with { type: 'json' };
import screen from '../schemas/screen.schema.json' with { type: 'json' };
import strings from '../schemas/strings.schema.json' with { type: 'json' };
import tokens from '../schemas/tokens.schema.json' with { type: 'json' };

/** A JSON Schema as a plain object. */
export type JsonSchema = Readonly<Record<string, unknown>>;

/** Document kinds stored in a project (02 § 2.1). */
export const DOCUMENT_KINDS = [
  'project',
  'screen',
  'component',
  'scene3d',
  'tokens',
  'strings',
  'data',
  'asset',
] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

/** Every validatable kind: the stored document kinds plus the in-memory player bundle (04 § 4.8). */
export type SchemaKind = DocumentKind | 'bundle';

/** `format` value → kind. */
export const FORMAT_TO_KIND: Readonly<Record<string, SchemaKind>> = {
  'hmicraft.project': 'project',
  'hmicraft.screen': 'screen',
  'hmicraft.component': 'component',
  'hmicraft.scene3d': 'scene3d',
  'hmicraft.tokens': 'tokens',
  'hmicraft.strings': 'strings',
  'hmicraft.data': 'data',
  'hmicraft.asset': 'asset',
  'hmicraft.bundle': 'bundle',
};

/**
 * The `formatVersion` this package writes and understands, per kind (04 § 4.5). Scenes are at 2:
 * since then directional lights and spotlights shine from their node, not from 1 m above it.
 */
export const FORMAT_VERSIONS: Readonly<Record<SchemaKind, number>> = {
  project: 1,
  screen: 1,
  component: 1,
  scene3d: 2,
  tokens: 1,
  strings: 1,
  data: 1,
  asset: 1,
  bundle: 1,
};

/** The highest `formatVersion` of any kind. */
export const SUPPORTED_FORMAT_VERSION = Math.max(...Object.values(FORMAT_VERSIONS));

/** `$id` of the schema of a kind: `urn:hmicraft:schema:<kind>:<formatVersion>` (04 § 4.7). */
export function schemaIdOf(kind: SchemaKind): string {
  return `urn:hmicraft:schema:${kind}:${FORMAT_VERSIONS[kind]}`;
}

/** Document schemas by kind. */
export const DOCUMENT_SCHEMAS: Readonly<Record<SchemaKind, JsonSchema>> = {
  project,
  screen,
  component,
  scene3d,
  tokens,
  strings,
  data,
  asset,
  bundle,
};

/** Shared definition schemas referenced by the document schemas. */
export const SHARED_SCHEMAS: Readonly<Record<'common' | 'logic' | 'node', JsonSchema>> = {
  common,
  logic,
  node,
};

/** Schema of props.json itself. */
export const PROPS_FILE_SCHEMA: JsonSchema = propsFile;

/** Every schema, for registering with a validator. */
export const ALL_SCHEMAS: readonly JsonSchema[] = [
  ...Object.values(SHARED_SCHEMAS),
  ...Object.values(DOCUMENT_SCHEMAS),
  PROPS_FILE_SCHEMA,
];
