import type { ErrorObject, ValidateFunction } from 'ajv';
import { validators as PRECOMPILED } from './generated/validators.js';
import { FORMAT_TO_KIND, FORMAT_VERSIONS, schemaIdOf } from './schemas';

/** Problem severity (04 § 4.6). `info` is for lint findings such as unused documents (07 § 7.9). */
export type Severity = 'error' | 'warning' | 'info';

/** Stable problem codes. Never rename a code: the editor and tests match on them. */
export const PROBLEM_CODES = {
  /** Layer 1: the text is not valid JSON. */
  invalidJson: 'parse.invalidJson',
  /** The document is not a JSON object or has no string `format`. */
  missingFormat: 'format.missing',
  /** `format` is not a known HmiCraft document format. */
  unknownFormat: 'format.unknown',
  /** `formatVersion` is newer than this editor supports (04 § 4.5). */
  unsupportedVersion: 'format.unsupportedVersion',
  required: 'schema.required',
  type: 'schema.type',
  enum: 'schema.enum',
  pattern: 'schema.pattern',
  range: 'schema.range',
  count: 'schema.count',
  duplicateItem: 'schema.duplicateItem',
  /** A value matches none of the allowed forms (e.g. size, paint, value kinds). */
  invalidValue: 'schema.invalidValue',
  /** A map key (token name, string key, param name…) has the wrong form. */
  invalidKey: 'schema.invalidKey',
  /** Unknown field. A warning: newer minor versions may add fields (04 § 4.4 rule 6). */
  unknownKey: 'schema.unknownKey',
  /** Unknown prop for the node type. A warning, like unknownKey. */
  unknownProp: 'schema.unknownProp',
  unknownNodeType: 'schema.unknownNodeType',
  unknownAction: 'schema.unknownAction',
  unknownVariant: 'schema.unknownVariant',
  schemaOther: 'schema.invalid',
  /** Layer 4 (within one document): two nodes share an id. */
  duplicateNodeId: 'semantic.duplicateNodeId',
  /** Layer 4 (within one document): two nodes share a name. */
  duplicateNodeName: 'semantic.duplicateNodeName',
  /** Layer 4: two state groups or two animations share a name. */
  duplicateName: 'semantic.duplicateName',
  /** Layer 4: a behavior configuration combination the spec forbids. */
  invalidBehaviorConfig: 'semantic.invalidBehaviorConfig',
  /** Layer 3 (within one document): a state name that the group does not declare. */
  unknownState: 'ref.unknownState',
} as const;
export type ProblemCode = (typeof PROBLEM_CODES)[keyof typeof PROBLEM_CODES];

/** A validation problem: `{ severity, code, message, docId, nodeId?, path? }` (04 § 4.6). */
export interface Problem {
  severity: Severity;
  code: ProblemCode;
  message: string;
  /** Id of the document, when it has one (tokens and strings documents have none). */
  docId?: string;
  /** Innermost node containing `path`. */
  nodeId?: string;
  /** JSON Pointer into the document. `""` is the document itself. */
  path: string;
}

/** Validates HmiCraft documents. */
export interface Validator {
  /** Validates a parsed document, chosen by its `format` field (layers 2 and partial 3–4). */
  validate(doc: unknown): Problem[];
  /** Parses and validates document text (layer 1 included). `doc` is undefined if parsing failed. */
  validateText(text: string): { doc: unknown; problems: Problem[] };
  /**
   * Validates a value against any schema or definition, e.g.
   * `urn:hmicraft:schema:logic:1#/$defs/Trigger`. Semantic checks are not run.
   */
  validateFragment(schemaRef: string, value: unknown): Problem[];
}

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function escapePointer(segment: string): string {
  return segment.replace(/~/g, '~0').replace(/\//g, '~1');
}

function unescapePointer(segment: string): string {
  return segment.replace(/~1/g, '/').replace(/~0/g, '~');
}

function pointerSegments(pointer: string): string[] {
  return pointer === '' ? [] : pointer.slice(1).split('/').map(unescapePointer);
}

function isUnder(ancestor: string, path: string): boolean {
  return path === ancestor || path.startsWith(`${ancestor}/`);
}

/** The value at each step of a JSON Pointer, starting with the root. */
function valuesAlong(doc: unknown, pointer: string): unknown[] {
  const out: unknown[] = [doc];
  let current: unknown = doc;
  for (const segment of pointerSegments(pointer)) {
    if (Array.isArray(current)) current = current[Number(segment)];
    else if (isObject(current)) current = current[segment];
    else current = undefined;
    out.push(current);
  }
  return out;
}

function isNodeLike(value: unknown): value is JsonObject {
  return (
    isObject(value) &&
    typeof value['id'] === 'string' &&
    value['id'].startsWith('n_') &&
    typeof value['type'] === 'string'
  );
}

/** Id of the innermost node that contains the pointer. */
function nodeIdAt(doc: unknown, pointer: string): string | undefined {
  let found: string | undefined;
  for (const value of valuesAlong(doc, pointer)) {
    if (isNodeLike(value)) found = value['id'] as string;
  }
  return found;
}

function isValueKindMarker(value: unknown): boolean {
  return isObject(value) && ('$bind' in value || '$token' in value || '$t' in value);
}

const COMBINATORS = new Set(['anyOf', 'oneOf']);
const SPECIFIC_KEYWORDS = new Set([
  'enum',
  'const',
  'pattern',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'minLength',
  'maxLength',
  'multipleOf',
]);

function describeSchema(schema: unknown): string | undefined {
  return isObject(schema) && typeof schema['description'] === 'string'
    ? schema['description']
    : undefined;
}

interface Draft {
  code: ProblemCode;
  severity: Severity;
  message: string;
  path: string;
}

/** Turns one Ajv error into a problem draft. */
function draftFromError(e: ErrorObject, doc: unknown): Draft | undefined {
  const params = e.params as Record<string, unknown>;
  const path = e.instancePath;
  const error = (code: ProblemCode, message: string, at: string = path): Draft => ({
    code,
    severity: 'error',
    message,
    path: at,
  });
  switch (e.keyword) {
    case 'required': {
      const name = String(params['missingProperty']);
      return error(
        PROBLEM_CODES.required,
        `Missing required field "${name}"`,
        `${path}/${escapePointer(name)}`,
      );
    }
    case 'additionalProperties': {
      const name = String(params['additionalProperty']);
      const at = `${path}/${escapePointer(name)}`;
      if (path.endsWith('/props')) {
        const node = valuesAlong(doc, path.slice(0, -'/props'.length)).at(-1);
        const type = isObject(node) ? String(node['type']) : 'this node';
        return {
          code: PROBLEM_CODES.unknownProp,
          severity: 'warning',
          message: `Unknown prop "${name}" for node type "${type}"`,
          path: at,
        };
      }
      return {
        code: PROBLEM_CODES.unknownKey,
        severity: 'warning',
        message: `Unknown field "${name}"`,
        path: at,
      };
    }
    case 'propertyNames': {
      const name = String(params['propertyName']);
      return error(
        PROBLEM_CODES.invalidKey,
        `Invalid key "${name}"`,
        `${path}/${escapePointer(name)}`,
      );
    }
    case 'type':
      return error(PROBLEM_CODES.type, `Expected ${String(params['type'])}`);
    case 'enum': {
      const allowed = Array.isArray(params['allowedValues']) ? params['allowedValues'] : [];
      return error(
        PROBLEM_CODES.enum,
        `Must be one of: ${allowed.map((v) => JSON.stringify(v)).join(', ')}`,
      );
    }
    case 'const':
      return error(PROBLEM_CODES.enum, `Must be ${JSON.stringify(params['allowedValue'])}`);
    case 'pattern':
      return error(
        PROBLEM_CODES.pattern,
        `Invalid format (expected ${describeSchema(e.parentSchema) ?? `pattern ${String(params['pattern'])}`})`,
      );
    case 'minimum':
    case 'maximum':
    case 'exclusiveMinimum':
    case 'exclusiveMaximum':
    case 'multipleOf':
      return error(
        PROBLEM_CODES.range,
        `Must be ${String(params['comparison'] ?? e.keyword)} ${String(params['limit'] ?? params['multipleOf'])}`,
      );
    case 'minItems':
    case 'maxItems':
    case 'minProperties':
    case 'maxProperties':
    case 'minLength':
    case 'maxLength':
      return error(PROBLEM_CODES.count, e.message ?? `Wrong length`);
    case 'uniqueItems':
      return error(
        PROBLEM_CODES.duplicateItem,
        `Duplicate items at ${String(params['j'])} and ${String(params['i'])}`,
      );
    case 'discriminator': {
      const tag = String(params['tag']);
      const value = JSON.stringify(params['tagValue']);
      if (tag === 'type')
        return error(PROBLEM_CODES.unknownNodeType, `Unknown node type ${value}`, `${path}/type`);
      if (tag === 'action')
        return error(PROBLEM_CODES.unknownAction, `Unknown action ${value}`, `${path}/action`);
      return error(
        PROBLEM_CODES.unknownVariant,
        `Unknown ${tag} ${value}`,
        `${path}/${escapePointer(tag)}`,
      );
    }
    case 'not':
    case 'anyOf':
    case 'oneOf': {
      // Value schemas describe themselves as "<type> · default … · notes": keep the type part.
      const what = describeSchema(e.parentSchema)?.split(' · ')[0];
      return error(
        PROBLEM_CODES.invalidValue,
        what !== undefined ? `Invalid value: expected ${what}` : 'Invalid value',
      );
    }
    case 'if':
      return undefined;
    default:
      return error(PROBLEM_CODES.schemaOther, e.message ?? `Invalid (${e.keyword})`);
  }
}

/**
 * Maps Ajv errors to problem drafts. Errors inside an anyOf/oneOf (value kinds, size, paint…)
 * are collapsed into one problem: the most specific branch error when there is an obvious one,
 * otherwise "invalid value" with the expected forms.
 */
function draftsFromErrors(errors: readonly ErrorObject[], doc: unknown): Draft[] {
  const relevant = errors.filter((e) => e.keyword !== 'if' && e.propertyName === undefined);
  const combinators = relevant
    .map((e, i) => ({ e, i }))
    .filter(({ e }) => COMBINATORS.has(e.keyword));
  const roots = combinators.filter(
    ({ e, i }) =>
      !combinators.some(
        (other) =>
          other.e !== e &&
          ((other.e.instancePath !== e.instancePath &&
            isUnder(other.e.instancePath, e.instancePath)) ||
            (other.e.instancePath === e.instancePath && other.i > i)),
      ),
  );
  const drafts: Draft[] = [];
  const consumed = new Set<ErrorObject>();
  for (const { e: root } of roots) {
    const branch = relevant.filter((e) => e !== root && isUnder(root.instancePath, e.instancePath));
    branch.forEach((e) => consumed.add(e));
    consumed.add(root);
    let chosen: ErrorObject[] = [];
    if (isValueKindMarker(root.data)) {
      chosen = branch.filter(
        (e) => e.instancePath !== root.instancePath && !COMBINATORS.has(e.keyword),
      );
    } else if (!branch.some((e) => COMBINATORS.has(e.keyword))) {
      const specific = branch.filter(
        (e) => e.instancePath === root.instancePath && SPECIFIC_KEYWORDS.has(e.keyword),
      );
      if (specific.length === 1) chosen = specific;
    }
    const source = chosen.length > 0 ? chosen : [root];
    for (const e of source) {
      const d = draftFromError(e, doc);
      if (d !== undefined) drafts.push(d);
    }
  }
  for (const e of relevant) {
    if (consumed.has(e)) continue;
    const d = draftFromError(e, doc);
    if (d !== undefined) drafts.push(d);
  }
  return drafts;
}

function finish(drafts: readonly Draft[], doc: unknown): Problem[] {
  const docId = isObject(doc) && typeof doc['id'] === 'string' ? doc['id'] : undefined;
  const seen = new Set<string>();
  const problems: Problem[] = [];
  for (const d of drafts) {
    const key = `${d.code}\u0000${d.path}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const problem: Problem = {
      severity: d.severity,
      code: d.code,
      message: d.message,
      path: d.path,
    };
    if (docId !== undefined) problem.docId = docId;
    const nodeId = nodeIdAt(doc, d.path);
    if (nodeId !== undefined) problem.nodeId = nodeId;
    problems.push(problem);
  }
  return problems;
}

/** Calls fn for every node of a node tree, with its JSON Pointer. */
function walkNodes(
  node: unknown,
  path: string,
  fn: (node: JsonObject, path: string) => void,
): void {
  if (!isObject(node)) return;
  fn(node, path);
  const children = node['children'];
  if (Array.isArray(children))
    children.forEach((child, i) => walkNodes(child, `${path}/children/${i}`, fn));
}

/** Semantic checks within one host document (layers 3–4, the parts that need no other documents). */
function semanticDrafts(doc: JsonObject): Draft[] {
  const drafts: Draft[] = [];
  const ids = new Map<string, string>();
  const names = new Map<string, string>();
  walkNodes(doc['root'], '/root', (node, path) => {
    const id = node['id'];
    if (typeof id === 'string') {
      const first = ids.get(id);
      if (first !== undefined) {
        drafts.push({
          code: PROBLEM_CODES.duplicateNodeId,
          severity: 'error',
          message: `Node id "${id}" is already used at ${first}`,
          path: `${path}/id`,
        });
      } else ids.set(id, path);
    }
    const name = node['name'];
    if (typeof name === 'string') {
      const first = names.get(name);
      if (first !== undefined) {
        drafts.push({
          code: PROBLEM_CODES.duplicateNodeName,
          severity: 'error',
          message: `Node name "${name}" is already used at ${first}`,
          path: `${path}/name`,
        });
      } else names.set(name, path);
    }
    const behaviors = node['behaviors'];
    const draggable = isObject(behaviors) ? behaviors['draggable'] : undefined;
    if (isObject(draggable) && draggable['axis'] === 'both' && draggable['mode'] !== 'move') {
      drafts.push({
        code: PROBLEM_CODES.invalidBehaviorConfig,
        severity: 'error',
        message: 'draggable axis "both" is only valid in move mode',
        path: `${path}/behaviors/draggable/axis`,
      });
    }
  });

  const checkUnique = (list: unknown, listPath: string, what: string): void => {
    if (!Array.isArray(list)) return;
    const seen = new Set<string>();
    list.forEach((item, i) => {
      const name = isObject(item) ? item['name'] : undefined;
      if (typeof name !== 'string') return;
      if (seen.has(name)) {
        drafts.push({
          code: PROBLEM_CODES.duplicateName,
          severity: 'error',
          message: `Duplicate ${what} name "${name}"`,
          path: `${listPath}/${i}/name`,
        });
      }
      seen.add(name);
    });
  };
  checkUnique(doc['stateGroups'], '/stateGroups', 'state group');
  checkUnique(doc['animations'], '/animations', 'animation');
  checkUnique(doc['animationLayers'], '/animationLayers', 'animation layer');

  const groups = doc['stateGroups'];
  if (Array.isArray(groups)) {
    groups.forEach((group, g) => {
      if (!isObject(group) || !Array.isArray(group['states'])) return;
      const base = `/stateGroups/${g}`;
      const states = new Set(group['states'].map((s) => (isObject(s) ? s['name'] : undefined)));
      checkUnique(group['states'], `${base}/states`, 'state');
      const check = (value: unknown, path: string, allowWildcard: boolean): void => {
        if (typeof value !== 'string' || states.has(value) || (allowWildcard && value === '*'))
          return;
        drafts.push({
          code: PROBLEM_CODES.unknownState,
          severity: 'error',
          message: `State group "${String(group['name'])}" has no state "${value}"`,
          path,
        });
      };
      check(group['initial'], `${base}/initial`, false);
      check(group['autoElse'], `${base}/autoElse`, false);
      if (Array.isArray(group['auto'])) {
        group['auto'].forEach(
          (rule, r) => isObject(rule) && check(rule['state'], `${base}/auto/${r}/state`, false),
        );
      }
      if (Array.isArray(group['transitions'])) {
        group['transitions'].forEach((t, r) => {
          if (!isObject(t)) return;
          check(t['from'], `${base}/transitions/${r}/from`, true);
          check(t['to'], `${base}/transitions/${r}/to`, true);
        });
      }
    });
  }
  return drafts;
}

const HOST_KINDS = new Set(['screen', 'component', 'scene3d']);

/**
 * Creates a validator. The validate functions are generated at build time (`pnpm codegen`, see
 * `precompiled.ts`): nothing is compiled or evaluated at runtime, so validation works under a
 * Content Security Policy without `unsafe-eval` (09 § 9.7).
 */
export function createValidator(): Validator {
  const getValidator = (ref: string): ValidateFunction => {
    const fn = Object.hasOwn(PRECOMPILED, ref) ? PRECOMPILED[ref] : undefined;
    if (fn === undefined) {
      throw new Error(
        `Schema ${ref} is not precompiled: add it to FRAGMENT_REFS in src/precompiled.ts and run \`pnpm codegen\``,
      );
    }
    return fn;
  };

  const validate = (doc: unknown): Problem[] => {
    if (!isObject(doc)) {
      return finish(
        [
          {
            code: PROBLEM_CODES.missingFormat,
            severity: 'error',
            message: 'A document must be a JSON object',
            path: '',
          },
        ],
        doc,
      );
    }
    const format = doc['format'];
    if (typeof format !== 'string') {
      return finish(
        [
          {
            code: PROBLEM_CODES.missingFormat,
            severity: 'error',
            message: 'Missing "format" field',
            path: '/format',
          },
        ],
        doc,
      );
    }
    const kind = Object.hasOwn(FORMAT_TO_KIND, format) ? FORMAT_TO_KIND[format] : undefined;
    if (kind === undefined) {
      return finish(
        [
          {
            code: PROBLEM_CODES.unknownFormat,
            severity: 'error',
            message: `Unknown format "${format}"`,
            path: '/format',
          },
        ],
        doc,
      );
    }
    const version = doc['formatVersion'];
    if (
      typeof version === 'number' &&
      Number.isInteger(version) &&
      version > FORMAT_VERSIONS[kind]
    ) {
      return finish(
        [
          {
            code: PROBLEM_CODES.unsupportedVersion,
            severity: 'error',
            message: `formatVersion ${version} is newer than this editor supports (${FORMAT_VERSIONS[kind]}); the project opens read-only`,
            path: '/formatVersion',
          },
        ],
        doc,
      );
    }
    const fn = getValidator(schemaIdOf(kind));
    const drafts = fn(doc) ? [] : draftsFromErrors(fn.errors ?? [], doc);
    if (HOST_KINDS.has(kind)) drafts.push(...semanticDrafts(doc));
    return finish(drafts, doc);
  };

  return {
    validate,
    validateText(text) {
      let doc: unknown;
      try {
        doc = JSON.parse(text) as unknown;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          doc: undefined,
          problems: [{ severity: 'error', code: PROBLEM_CODES.invalidJson, message, path: '' }],
        };
      }
      return { doc, problems: validate(doc) };
    },
    validateFragment(schemaRef, value) {
      const fn = getValidator(schemaRef);
      return fn(value) ? [] : finish(draftsFromErrors(fn.errors ?? [], value), value);
    },
  };
}
