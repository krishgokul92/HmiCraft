/**
 * @hmicraft/schema: JSON Schemas, props.json and generated types for HmiCraft documents
 * (02-data-model.md, 03-behavior-model.md, 04-project-format.md).
 */
import type { BehaviorDef, Interpolation, NodeTypeDef, PropsFile } from './generated/types';
import { propsData } from './generated/props-data';
import {
  behaviorDefaultsIn,
  behaviorsForIn,
  getPropDefIn,
  interpolationOfIn,
  listNodePropsIn,
  nodeTypeDefIn,
  objectDefaultsIn,
  type ResolvedPropDef,
} from './props';

export type * from './generated/types';
export {
  BEHAVIOR_NAMES,
  NODE_TYPES,
  NODE_TYPES_2D,
  NODE_TYPES_3D,
  OBJECT_DEFAULT_NAMES,
  type BehaviorName,
  type NodeType,
  type NodeType2d,
  type NodeType3d,
  type ObjectDefaultsName,
} from './generated/props-data';
export {
  ALL_SCHEMAS,
  DOCUMENT_KINDS,
  DOCUMENT_SCHEMAS,
  FORMAT_TO_KIND,
  FORMAT_VERSIONS,
  PROPS_FILE_SCHEMA,
  SHARED_SCHEMAS,
  SUPPORTED_FORMAT_VERSION,
  schemaIdOf,
  type DocumentKind,
  type JsonSchema,
  type SchemaKind,
} from './schemas';
export {
  PROBLEM_CODES,
  createValidator,
  type Problem,
  type ProblemCode,
  type Severity,
  type Validator,
} from './validator';
export type { PropSource, ResolvedPropDef } from './props';
export {
  MAX_PATH_COMMANDS,
  MAX_PATH_DATA_LENGTH,
  arcToCubics,
  formatPathData,
  formatPathNumber,
  parsePathData,
  pathBounds,
  transformPath,
  type PathBounds,
  type PathCommand,
  type PathDataError,
  type PathMatrix,
  type PathParseResult,
} from './path-data';

/** The contents of props.json: the single source of prop metadata and defaults (04 § 4.7). */
export const props: PropsFile = propsData;

/** Definition of a node type, or undefined if the type is unknown. */
export function getNodeTypeDef(nodeType: string): NodeTypeDef | undefined {
  return nodeTypeDefIn(propsData, nodeType);
}

/**
 * Definition of a prop on a node type, with the type-specific default applied. Resolves named
 * props and keyed overrides such as `material.Paint.baseColor`. Undefined if unknown.
 */
export function getPropDef(nodeType: string, prop: string): ResolvedPropDef | undefined {
  return getPropDefIn(propsData, nodeType, prop);
}

/**
 * Type default (layer L0) of a prop. `null` with a nullable prop is a context-dependent default
 * documented in the prop's notes. Undefined if the prop is unknown.
 */
export function getPropDefault(nodeType: string, prop: string): unknown {
  return getPropDefIn(propsData, nodeType, prop)?.default;
}

/** All named props of a node type, in canonical serialization order (04 § 4.4). */
export function getNodeProps(nodeType: string): readonly ResolvedPropDef[] {
  return listNodePropsIn(propsData, nodeType);
}

/** Canonical order of a node type's named props (04 § 4.4 rule 2). */
export function getCanonicalPropOrder(nodeType: string): readonly string[] {
  return listNodePropsIn(propsData, nodeType).map((p) => p.name);
}

/** How a prop interpolates in transitions and animations (02 § 2.2). Undefined if unknown. */
export function getInterpolation(nodeType: string, prop: string): Interpolation | undefined {
  const def = getPropDefIn(propsData, nodeType, prop);
  return def === undefined ? undefined : interpolationOfIn(propsData, def);
}

/** Behaviors that may be put on a node type. */
export function getBehaviorsFor(nodeType: string): readonly string[] {
  return behaviorsForIn(propsData, nodeType).map(([name]) => name);
}

/** Definition of a behavior, or undefined. */
export function getBehaviorDef(name: string): BehaviorDef | undefined {
  return Object.hasOwn(propsData.behaviors, name) ? propsData.behaviors[name] : undefined;
}

/** Defaults of a behavior's configuration fields (e.g. pressable → `{ longPressMs: 500, … }`). */
export function getBehaviorDefaults(name: string): Readonly<Record<string, unknown>> | undefined {
  return behaviorDefaultsIn(propsData, name);
}

/** Defaults of an object kind (transitions, actions, animations, data fields, asset meta…). */
export function getObjectDefaults(name: string): Readonly<Record<string, unknown>> | undefined {
  return objectDefaultsIn(propsData, name);
}
