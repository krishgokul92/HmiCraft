/**
 * Validation layer 4: semantics (04 § 4.6). Component recursion through `instance.component` and
 * `repeater.template` (02 § 2.9); token alias cycles and tokens without a value for a theme
 * (02 § 2.10); expression errors (expressions.ts); `setState`/`cycleState` on an automatic state
 * group (03 § 3.4); param values whose literal has the wrong type, and `emit` actions missing a
 * declared arg (02 § 2.9); duplicate event and data source names; trigger events that cannot
 * reach their trigger, unknown custom events, filters the event does not take, state filters
 * naming no state (03 § 3.1–3.2, event-reach.ts); `setData` on a path that is not writable
 * (03 § 3.3); CAN catalogs and links (can-checks.ts, 02 § 2.13.1).
 *
 * Duplicate node ids and names, and duplicate state group, animation and state names, are
 * reported by the schema package's validator (layer 2 run), so they are not repeated here.
 * Unknown params are layer-3 problems (`ref.unknownParam`).
 */
import { CAN_CODES, checkCan } from './can-checks';
import { isValidId } from './ids';
import type { ProjectContext } from './context';
import { checkNoValue } from './no-value';
import { EventReachability, nodeEventReaches } from './event-reach';
import { checkExpressions, EXPR_API, type ExprApi, type ProblemDraft } from './expressions';
import { isJsonObject, toPointer, type JsonPath } from './json';
import { walkTriggers } from './logic-walk';
import {
  REFERENCE_CODES,
  nodeIdAt,
  type DataFieldSummary,
  type HostSummary,
  type ParamSummary,
} from './references';
import { checkRuntimeFeatures } from './runtime-checks';
import { nodeIndex, walkNodes } from './tree';
import { TRIGGER_EVENTS, TRIGGER_FILTERS, type EventSource } from './trigger-events';
import { schemaValidator } from './validate-shared';
import type { Doc, Problem } from './types';

/** Stable layer-4 problem codes. Expression problems use the `expr.*` codes of `@hmicraft/expr`. */
export const SEMANTIC_CODES = {
  /** A component places itself, directly or through other components (02 § 2.9). */
  componentRecursion: 'semantic.componentRecursion',
  /** Token aliases form a cycle in some theme (02 § 2.10). */
  tokenCycle: 'semantic.tokenCycle',
  /** A token has neither `values[theme]` nor `value` for a declared theme (02 § 2.10). */
  tokenUnresolved: 'semantic.tokenUnresolved',
  /** `setState`/`cycleState` on a group with auto rules: ignored at runtime (03 § 3.4). */
  setStateOnAutoGroup: 'semantic.setStateOnAutoGroup',
  /** A param value (or default) whose literal does not match the param's type (02 § 2.9). */
  paramType: 'semantic.paramType',
  /** An `emit` action that does not supply a declared arg (02 § 2.9). */
  missingEventArg: 'semantic.missingEventArg',
  /** Two events of one document share a name (same code as the schema package's). */
  duplicateName: 'semantic.duplicateName',
  /** Two data sources share a `name` (02 § 2.13). */
  duplicateDataSourceName: 'semantic.duplicateDataSourceName',
  /**
   * A trigger event that can never reach where the trigger is (03 § 3.1–3.2): a document event
   * on a node, a node event in the document's triggers, a page event outside a screen, or a
   * behavior event (drag, scroll, hover…) with nothing below the node raising it (warning).
   */
  invalidTriggerEvent: 'semantic.invalidTriggerEvent',
  /** A trigger filter the trigger's event does not take, e.g. `key` on `click` (warning). */
  filterNotApplicable: 'semantic.filterNotApplicable',
  /** `setData` on a signal, sequence, object or `writable: false` field (03 § 3.3, 02 § 2.13). */
  setDataNotWritable: 'semantic.setDataNotWritable',
} as const;

const C = SEMANTIC_CODES;

/** What a node needs for a behavior event to reach it, for messages. */
const SOURCE_TEXT: Readonly<Record<EventSource, string>> = {
  pointer: 'pressable',
  hover: 'pressable (a pressable behavior or a pointer trigger)',
  swipe: 'pressable with swipe',
  drag: 'draggable',
  value: 'draggable in value mode',
  scroll: 'scrollable',
  focus: 'focusable',
};

function str(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

/** Turns drafts into problems of a document: JSON Pointer, document id, innermost node id. */
export function finishDrafts(doc: Doc, drafts: readonly ProblemDraft[]): Problem[] {
  return drafts.map(({ at, ...rest }) => {
    const p: Problem = { ...rest, docId: doc.id, path: toPointer(at) };
    const nodeId = nodeIdAt(doc.data, at);
    if (nodeId !== undefined) p.nodeId = nodeId;
    return p;
  });
}

// ---- literal types ---------------------------------------------------------------------------

const COLOR_RE = /^#([0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})$/;
const DOC_REF_RE = /^(scr|cmp|s3d)_[A-Za-z0-9]{1,32}$/;

function numberList(v: unknown, n: number): boolean {
  return Array.isArray(v) && v.length === n && v.every((x) => typeof x === 'number');
}

/**
 * Does a literal match a property type (02 § 2.2)? `null` is accepted for every type (a missing
 * value; params have no `nullable` flag). Value kinds other than `$t` are not literals.
 */
export function literalMatchesType(
  type: string,
  values: readonly string[] | undefined,
  v: unknown,
): boolean {
  if (v === null) return true;
  switch (type) {
    case 'number':
      return typeof v === 'number';
    case 'integer':
      return Number.isInteger(v);
    case 'boolean':
      return typeof v === 'boolean';
    case 'string':
    case 'text':
      return typeof v === 'string';
    case 'color':
      return typeof v === 'string' && COLOR_RE.test(v);
    case 'paint':
      return (
        (typeof v === 'string' && COLOR_RE.test(v)) ||
        (isJsonObject(v) &&
          schemaValidator().validateFragment('urn:hmicraft:schema:common:1#/$defs/Gradient', v)
            .length === 0)
      );
    case 'vec2':
      return numberList(v, 2);
    case 'vec3':
      return numberList(v, 3);
    case 'corners':
    case 'insets':
      return typeof v === 'number' || numberList(v, 4);
    case 'size':
      return (typeof v === 'number' && v >= 0) || v === 'hug' || v === 'fill';
    case 'enum':
      return typeof v === 'string' && (values === undefined || values.includes(v));
    case 'assetRef':
      return typeof v === 'string' && isValidId(v, 'ast');
    case 'docRef':
      return typeof v === 'string' && DOC_REF_RE.test(v);
    case 'list':
      return Array.isArray(v);
    case 'object':
      return isJsonObject(v);
    default:
      return true;
  }
}

function describeType(p: ParamSummary): string {
  return p.type === 'enum' && p.values !== undefined
    ? `enum (${p.values.join(', ')})`
    : (p.type ?? 'unknown');
}

/** The problem of one param value against its declaration, or undefined. */
function paramValueProblem(
  name: string,
  decl: ParamSummary | undefined,
  v: unknown,
  at: JsonPath,
): ProblemDraft | undefined {
  if (decl?.type === undefined) return undefined;
  if (isJsonObject(v)) {
    if (v['$t'] !== undefined) {
      if (decl.type === 'text' || decl.type === 'string') return undefined;
      return {
        severity: 'error',
        code: C.paramType,
        message: `Param "${name}" is a ${describeType(decl)}; translated text is only valid for text and string params`,
        at,
      };
    }
    if (v['$bind'] !== undefined || v['$token'] !== undefined) return undefined;
  }
  if (literalMatchesType(decl.type, decl.values, v)) return undefined;
  return {
    severity: 'error',
    code: C.paramType,
    message: `Param "${name}" expects ${describeType(decl)}, not ${JSON.stringify(v)}`,
    at,
  };
}

// ---- host documents --------------------------------------------------------------------------

class HostChecker {
  readonly out: ProblemDraft[] = [];
  private readonly nodes;
  private readonly own: HostSummary | undefined;

  constructor(
    private readonly doc: Doc,
    private readonly ctx: ProjectContext,
  ) {
    this.nodes = nodeIndex(doc.data);
    this.own = ctx.index.hosts.get(doc.id);
  }

  private host(id: unknown): HostSummary | undefined {
    return typeof id === 'string' ? this.ctx.index.hosts.get(id) : undefined;
  }

  /** The host document an action's `target` addresses (03 § 3.3), or the own one. */
  private targetHost(target: unknown): HostSummary | undefined {
    if (target === undefined) return this.own;
    if (typeof target !== 'string') return undefined;
    const segs = target.split('/');
    const first = this.nodes.get(segs[0] ?? '')?.node;
    let ref = str(first?.['component']) ?? str(first?.['scene']);
    for (let i = 1; i < segs.length && ref !== undefined; i++) {
      const inner = this.ctx.index.hosts.get(ref)?.nodes.get(segs[i] ?? '');
      ref = inner?.ref;
    }
    return this.host(ref);
  }

  private params(values: unknown, host: HostSummary | undefined, at: JsonPath): void {
    if (host === undefined || !isJsonObject(values)) return;
    for (const [k, v] of Object.entries(values)) {
      const p = paramValueProblem(k, host.params.get(k), v, [...at, k]);
      if (p !== undefined) this.out.push(p);
    }
  }

  private actions(list: unknown, at: JsonPath): void {
    if (!Array.isArray(list)) return;
    list.forEach((a, i) => {
      if (!isJsonObject(a)) return;
      const aat = [...at, i];
      switch (a['action']) {
        case 'setState':
        case 'cycleState': {
          const group = str(a['group']);
          const host = this.targetHost(a['target']);
          if (group !== undefined && host?.groups.get(group)?.auto === true) {
            this.out.push({
              severity: 'warning',
              code: C.setStateOnAutoGroup,
              message: `State group "${group}" is automatic (it has auto rules): ${String(a['action'])} is ignored`,
              at: [...aat, 'group'],
            });
          }
          break;
        }
        case 'setData': {
          const path = str(a['path']);
          const problem = path === undefined ? undefined : this.notWritable(path);
          if (problem !== undefined) {
            this.out.push({
              severity: 'error',
              code: C.setDataNotWritable,
              message: problem,
              at: [...aat, 'path'],
            });
          }
          const limit = path === undefined ? undefined : this.dataField(path)?.canLimit;
          if (problem === undefined && limit !== undefined) {
            this.out.push({
              severity: 'warning',
              code: CAN_CODES.writtenTimeout,
              message: `"${path ?? ''}" is sent in CAN message "${limit.message}", whose values stand ${limit.timeoutMs} ms: without an answer from the car, what is written here is gone after that. If only this HMI sends the message, set its time limit to 0`,
              at: [...aat, 'path'],
            });
          }
          break;
        }
        case 'navigate':
          this.params(a['params'], this.host(a['to']), [...aat, 'params']);
          break;
        case 'openOverlay':
          this.params(a['params'], this.host(a['component']), [...aat, 'params']);
          break;
        case 'emit': {
          const event = str(a['event']);
          const decl = event === undefined ? undefined : this.own?.events.get(event);
          if (decl === undefined) break;
          const args = isJsonObject(a['args']) ? a['args'] : {};
          for (const name of decl) {
            if (!Object.hasOwn(args, name)) {
              this.out.push({
                severity: 'error',
                code: C.missingEventArg,
                message: `emit "${event ?? ''}" must supply the declared arg "${name}"`,
                at: [...aat, 'event'],
              });
            }
          }
          break;
        }
        case 'if':
          this.actions(a['then'], [...aat, 'then']);
          this.actions(a['else'], [...aat, 'else']);
          break;
        default:
          break;
      }
    });
  }

  private triggers(list: unknown, at: JsonPath): void {
    if (!Array.isArray(list)) return;
    list.forEach((t, i) => {
      if (isJsonObject(t)) this.actions(t['do'], [...at, i, 'do']);
    });
  }

  /** The field a data path names exactly. */
  private dataField(path: string): DataFieldSummary | undefined {
    const [root, source, ...names] = path.split('.');
    let fields = root === 'data' ? this.ctx.index.dataSources.get(source ?? '') : undefined;
    let field: DataFieldSummary | undefined;
    for (const name of names) {
      field = fields?.get(name);
      fields = field?.fields;
    }
    return field;
  }

  /** Why `setData` cannot write a data path (03 § 3.3, 05 § 5.9), or undefined. */
  private notWritable(path: string): string | undefined {
    const segs = path.split('.');
    let fields: Map<string, DataFieldSummary> | undefined =
      segs[0] === 'data' ? this.ctx.index.dataSources.get(segs[1] ?? '') : undefined;
    if (fields === undefined) return undefined; // unknown: reported by layer 3
    if (segs.length === 2) return `"${path}" is a whole data source: setData writes value fields`;
    for (let i = 2; i < segs.length && fields !== undefined; i++) {
      const f: DataFieldSummary | undefined = fields.get(segs[i] ?? '');
      if (f === undefined) return undefined;
      const name = segs.slice(0, i + 1).join('.');
      switch (f.kind) {
        case 'object':
          if (i === segs.length - 1)
            return `"${name}" is an object field: setData writes value fields only`;
          fields = f.fields;
          break;
        case 'value':
          return f.writable === false
            ? `"${name}" is read-only (writable: false): setData changes nothing`
            : undefined;
        case 'signal':
        case 'sequence':
          return `"${name}" is a ${f.kind} field: it is generated and setData cannot write it`;
        default:
          return undefined;
      }
    }
    return undefined;
  }

  /**
   * Trigger events and filters (03 § 3.1–3.2): events that cannot reach the trigger, unknown
   * custom events, filters the event does not take, and state filters without a group naming a
   * state no group has.
   */
  private triggerEvents(): void {
    const reach = new EventReachability(this.ctx.index);
    const groups = [...(this.own?.groups.values() ?? [])];
    walkTriggers(this.doc.data, ({ trigger, path, nodeId }) => {
      const on = str(trigger['on']);
      if (on === undefined) return;
      const info = TRIGGER_EVENTS.get(on);
      const at = [...path, 'on'];
      const warn = (message: string): void => {
        this.out.push({ severity: 'warning', code: C.invalidTriggerEvent, message, at });
      };
      if (nodeId === null) {
        if (info === undefined) {
          this.out.push({
            severity: 'error',
            code: REFERENCE_CODES.unknownEvent,
            message: `Unknown document event "${on}" (custom events reach the triggers of the node that places this document)`,
            at,
          });
        } else if (info.scope === 'node') {
          warn(
            `"${on}" is a node event: it never reaches the document's triggers (put the trigger on a node)`,
          );
        } else if (info.docKinds !== undefined && !info.docKinds.includes(this.doc.kind)) {
          warn(`"${on}" is raised only for ${info.docKinds.join(', ')} documents`);
        }
      } else if (info?.scope === 'document') {
        warn(`"${on}" is a document event: it only reaches the document's own triggers`);
      } else {
        const node = this.nodes.get(nodeId)?.node;
        const r = node === undefined ? undefined : reach.subtree(node);
        if (r !== undefined && info === undefined && !r.sources.has('any') && !r.custom.has(on)) {
          this.out.push({
            severity: 'error',
            code: REFERENCE_CODES.unknownEvent,
            message: `Unknown event "${on}": not a built-in event, and no component or scene placed here declares it`,
            at,
          });
        } else if (r !== undefined && info !== undefined && !nodeEventReaches(info, r)) {
          warn(
            `"${on}" never reaches this node: nothing here is ${SOURCE_TEXT[info.source ?? 'pointer']}`,
          );
        }
      }
      const allowed = new Set<string>(info?.filters ?? []);
      for (const f of TRIGGER_FILTERS) {
        if (!Object.hasOwn(trigger, f) || allowed.has(f)) continue;
        this.out.push({
          severity: 'warning',
          code: C.filterNotApplicable,
          message: `The "${f}" filter does not apply to "${on}" triggers`,
          at: [...path, f],
        });
      }
      const state = str(trigger['state']);
      if (
        allowed.has('state') &&
        trigger['group'] === undefined &&
        state !== undefined &&
        this.own !== undefined &&
        !groups.some((g) => g.states.has(state))
      ) {
        this.out.push({
          severity: 'error',
          code: REFERENCE_CODES.unknownState,
          message: `No state group of this document has a state "${state}"`,
          at: [...path, 'state'],
        });
      }
    });
  }

  run(): void {
    const d = this.doc.data;
    walkNodes(d, (node, loc) => {
      const type = node['type'];
      if (type === 'instance' || type === 'repeater') {
        const field = type === 'instance' ? 'component' : 'template';
        const ref = str(node[field]);
        if (ref !== undefined) {
          if (this.doc.kind === 'component' && this.ctx.isRecursiveEdge(this.doc.id, ref)) {
            const chain = this.ctx.cycleThrough(this.doc.id, ref).map((id) => this.ctx.nameOf(id));
            this.out.push({
              severity: 'error',
              code: C.componentRecursion,
              message: `Component recursion: ${chain.join(' → ')}`,
              at: [...loc.path, field],
            });
          }
          const host = this.host(ref);
          if (type === 'instance') this.params(node['params'], host, [...loc.path, 'params']);
          else this.params(node['itemParams'], host, [...loc.path, 'itemParams']);
        }
      } else if (type === 'viewport3d') {
        this.params(node['params'], this.host(node['scene']), [...loc.path, 'params']);
      }
      this.triggers(node['triggers'], [...loc.path, 'triggers']);
    });
    this.triggers(d['triggers'], ['triggers']);
    this.triggerEvents();

    const params = d['params'];
    if (isJsonObject(params)) {
      for (const [name, decl] of Object.entries(params)) {
        if (!isJsonObject(decl) || !Object.hasOwn(decl, 'default')) continue;
        const p = paramValueProblem(name, this.own?.params.get(name), decl['default'], [
          'params',
          name,
          'default',
        ]);
        if (p !== undefined) this.out.push(p);
      }
    }

    const groups = d['stateGroups'];
    if (Array.isArray(groups)) {
      groups.forEach((g, gi) => {
        if (!isJsonObject(g) || !Array.isArray(g['states'])) return;
        g['states'].forEach((s, si) => {
          if (!isJsonObject(s) || !Array.isArray(s['overrides'])) return;
          s['overrides'].forEach((o, oi) => {
            const param = isJsonObject(o) ? str(o['param']) : undefined;
            if (!isJsonObject(o) || param === undefined) return;
            const target = this.nodes.get(str(o['target']) ?? '')?.node;
            const host = this.host(target?.['component'] ?? target?.['scene']);
            const p = paramValueProblem(param, host?.params.get(param), o['value'], [
              'stateGroups',
              gi,
              'states',
              si,
              'overrides',
              oi,
              'value',
            ]);
            if (p !== undefined) this.out.push(p);
          });
        });
      });
    }

    const events = d['events'];
    if (Array.isArray(events)) {
      const seen = new Set<string>();
      events.forEach((e, i) => {
        const name = isJsonObject(e) ? str(e['name']) : undefined;
        if (name === undefined) return;
        if (seen.has(name)) {
          this.out.push({
            severity: 'error',
            code: C.duplicateName,
            message: `Duplicate event name "${name}"`,
            at: ['events', i, 'name'],
          });
        }
        seen.add(name);
      });
    }
  }
}

// ---- tokens ----------------------------------------------------------------------------------

function checkTokens(doc: Doc, ctx: ProjectContext): ProblemDraft[] {
  const out: ProblemDraft[] = [];
  const tokens = doc.data['tokens'];
  if (!isJsonObject(tokens)) return out;
  const names = Object.keys(tokens);
  const themes = ctx.themes;
  const alias = (name: string, theme: string | undefined): string | undefined => {
    const v = ctx.tokenValue(name, theme);
    return isJsonObject(v) && typeof v['$token'] === 'string' ? v['$token'] : undefined;
  };
  const aliasPath = (name: string, theme: string | undefined): JsonPath => {
    const def = tokens[name];
    const values = isJsonObject(def) ? def['values'] : undefined;
    return theme !== undefined && isJsonObject(values) && Object.hasOwn(values, theme)
      ? ['tokens', name, 'values', theme, '$token']
      : ['tokens', name, 'value', '$token'];
  };
  const reported = new Set<string>();
  for (const theme of themes.length > 0 ? themes : [undefined]) {
    for (const start of names) {
      const chain: string[] = [];
      let cur: string | undefined = start;
      while (cur !== undefined && !chain.includes(cur) && Object.hasOwn(tokens, cur)) {
        chain.push(cur);
        cur = alias(cur, theme);
      }
      if (cur === undefined || !chain.includes(cur) || cur !== start) continue;
      const at = aliasPath(start, theme);
      const key = toPointer(at);
      if (reported.has(key)) continue;
      reported.add(key);
      const themed = at[2] === 'values' ? ` (theme ${theme ?? ''})` : '';
      out.push({
        severity: 'error',
        code: C.tokenCycle,
        message: `Token alias cycle${themed}: ${[...chain, start].join(' → ')}`,
        at,
      });
    }
  }
  for (const name of names) {
    const def = tokens[name];
    if (!isJsonObject(def)) continue;
    const missing = themes.filter((t) => ctx.tokenValue(name, t) === undefined);
    if (missing.length === 0) continue;
    out.push({
      severity: 'error',
      code: C.tokenUnresolved,
      message: `Token "${name}" has no value for theme${missing.length > 1 ? 's' : ''} ${missing.join(', ')} (add "values" for ${missing.length > 1 ? 'them' : 'it'} or a "value")`,
      at: ['tokens', name],
    });
  }
  return out;
}

// ---- data sources ----------------------------------------------------------------------------

function checkDataSource(doc: Doc, ctx: ProjectContext): ProblemDraft[] {
  const out = checkCan(doc.data);
  const name = str(doc.data['name']);
  if (name === undefined) return out;
  const first = ctx.dataDocs.find((d) => d.data['name'] === name);
  if (first === undefined || first.id === doc.id) return out;
  out.push({
    severity: 'error',
    code: C.duplicateDataSourceName,
    message: `Data source name "${name}" is already used by ${first.path}`,
    at: ['name'],
  });
  return out;
}

/** Layer-4 problems of one document (without `file`). */
export function checkSemantics(doc: Doc, ctx: ProjectContext, api: ExprApi = EXPR_API): Problem[] {
  switch (doc.kind) {
    case 'screen':
    case 'component':
    case 'scene3d': {
      const checker = new HostChecker(doc, ctx);
      checker.run();
      return finishDrafts(doc, [
        ...checker.out,
        ...checkExpressions(doc, ctx, api),
        ...checkNoValue(doc, ctx),
        ...checkRuntimeFeatures(doc),
      ]);
    }
    case 'strings':
      return finishDrafts(doc, checkRuntimeFeatures(doc));
    case 'tokens':
      return finishDrafts(doc, checkTokens(doc, ctx));
    case 'data':
      return finishDrafts(doc, checkDataSource(doc, ctx));
    default:
      return [];
  }
}
