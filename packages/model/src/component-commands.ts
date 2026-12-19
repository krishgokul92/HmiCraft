/**
 * Component commands (07 § 7.13, 02 § 2.9): *Create component from selection*, params (add,
 * update, remove, rename, *Expose as param*) and custom events. Params exist on components,
 * 3D scenes and screens; events on components and 3D scenes.
 *
 * `renameParam` rewrites `param.<name>` reads with the `@hmicraft/expr` AST and renames the
 * param in every place that passes it: instance `params`, repeater `itemParams`, viewport3d
 * `params`, `openOverlay`/`navigate` params and state overrides of such instances.
 */
import { getPropDefault, props as propsFile } from '@hmicraft/schema';
import {
  adjustForRemoval,
  at,
  baseData,
  draftData,
  ensureChildren,
  locateAll,
  parentPath,
  removeLocations,
  type CommandWithResult,
} from './commands';
import { applyLeafEdits, renameKeyInPlace, valueAt } from './draft-utils';
import { findLeafEdits, isExpressionKey, renameParamInExpression } from './expr-rewrite';
import { ID_PREFIX, generateUniqueId, isIdentifier, isValidId, uniqueName, type Rng } from './ids';
import { cloneJson, comparePaths, deepEqual, isJsonObject, type JsonPath } from './json';
import { kebabCase } from './paths';
import { propDef } from './props-info';
import {
  collectNodeIds,
  collectNodeNames,
  walkNodes,
  walkSubtree,
  type NodeLocation,
} from './tree';
import type { Command, DocId, DocKind, DraftProject, JsonObject, JsonValue } from './types';

/** A box in the parent's coordinate space. */
export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Options of `createComponentFromSelection`. */
export interface CreateComponentOptions {
  /** Component name (also gives the file name and the instance name). */
  name: string;
  /** File path; default `components/<kebab-name>.component.json`, suffixed when taken. */
  path?: string;
  /** Component id; generated (`cmp_…`) when omitted. */
  id?: string;
  rng?: Rng;
  /**
   * Bounding box of the selection in the parent's space. Required when a selected node's
   * x/y/width/height is not a number (`hug`, `fill`, a token or a binding).
   */
  bounds?: Bounds;
}

const PARAM_HOSTS: ReadonlySet<DocKind> = new Set(['screen', 'component', 'scene3d']);
const EVENT_HOSTS: ReadonlySet<DocKind> = new Set(['component', 'scene3d']);

function hostKind(draft: DraftProject, docId: DocId, allowed: ReadonlySet<DocKind>): DocKind {
  const doc = draft.base.getDoc(docId);
  if (doc === undefined) throw new Error(`No document "${docId}"`);
  if (!allowed.has(doc.kind)) throw new Error(`A ${doc.kind} document cannot have this`);
  return doc.kind;
}

/** `Speed gauge` → `speedGauge`: an identifier for the instance node's name. */
function identifierFrom(name: string): string {
  const words = name.split(/[^A-Za-z0-9]+/).filter((w) => w !== '');
  const joined = words
    .map((w, i) =>
      i === 0 ? w.charAt(0).toLowerCase() + w.slice(1) : w.charAt(0).toUpperCase() + w.slice(1),
    )
    .join('');
  if (joined === '') return 'instance';
  return /^[0-9]/.test(joined) ? `_${joined}` : joined;
}

function numberProp(node: JsonObject, prop: string): number | undefined {
  const props = isJsonObject(node['props']) ? node['props'] : {};
  const v = Object.hasOwn(props, prop) ? props[prop] : getPropDefault(String(node['type']), prop);
  return typeof v === 'number' ? v : undefined;
}

function selectionBounds(locs: readonly NodeLocation[]): Bounds | undefined {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const { node } of locs) {
    const x = numberProp(node, 'x');
    const y = numberProp(node, 'y');
    const w = numberProp(node, 'width');
    const h = numberProp(node, 'height');
    if (x === undefined || y === undefined || w === undefined || h === undefined) return undefined;
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x + w);
    y1 = Math.max(y1, y + h);
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** A node moved by (-dx, -dy): numeric x/y only; zero results fall back to the default. */
function shifted(node: JsonObject, dx: number, dy: number): JsonObject {
  if (dx === 0 && dy === 0) return node;
  const props: JsonObject = { ...(isJsonObject(node['props']) ? node['props'] : {}) };
  for (const [key, d] of [
    ['x', dx],
    ['y', dy],
  ] as const) {
    const v = numberProp(node, key);
    if (v === undefined || d === 0) continue;
    const next = v - d;
    if (next === getPropDefault(String(node['type']), key)) delete props[key];
    else props[key] = next;
  }
  const out: JsonObject = { ...node };
  if (Object.keys(props).length === 0) delete out['props'];
  else out['props'] = props;
  return out;
}

/** Rewrites action `target`s (outside the moved nodes) that point at moved nodes. */
function retargetActions(
  data: JsonObject,
  moved: ReadonlySet<string>,
  movedRoots: readonly JsonObject[],
  instanceId: string,
): { path: JsonPath; value: string }[] {
  const edits: { path: JsonPath; value: string }[] = [];
  const actions = (list: unknown, path: JsonPath): void => {
    if (!Array.isArray(list)) return;
    list.forEach((a, i) => {
      if (!isJsonObject(a)) return;
      const target = a['target'];
      if (typeof target === 'string' && moved.has(target.split('/')[0] ?? ''))
        edits.push({ path: [...path, i, 'target'], value: `${instanceId}/${target}` });
      actions(a['then'], [...path, i, 'then']);
      actions(a['else'], [...path, i, 'else']);
    });
  };
  const triggers = (list: unknown, path: JsonPath): void => {
    if (!Array.isArray(list)) return;
    list.forEach((t, i) => {
      if (isJsonObject(t)) actions(t['do'], [...path, i, 'do']);
    });
  };
  walkNodes(data, (node, loc) => {
    if (movedRoots.includes(node)) return false;
    triggers(node['triggers'], [...loc.path, 'triggers']);
    return undefined;
  });
  triggers(data['triggers'], ['triggers']);
  return edits;
}

/**
 * *Create component from selection* (07 § 7.13). The selected sibling nodes move into a new
 * component whose root group wraps them; its authored size is their bounding box (from their
 * numeric x/y/width/height, or `bounds`). They are replaced, at the topmost one's place, by an
 * instance at the same position. Moved nodes keep their ids and names. Action targets elsewhere
 * in the document that pointed at moved nodes now reach into the instance (`n_inst/n_moved`);
 * state overrides and animation tracks of moved nodes are left for validation to report (quick
 * fixes: *Remove dangling override*, *Remove track*). One undo entry.
 */
export function createComponentFromSelection(
  docId: DocId,
  nodeIds: readonly string[],
  opts: CreateComponentOptions,
): CommandWithResult<{ componentId: string; instanceId: string }> {
  const result = { componentId: '', instanceId: '' };
  return {
    label: `Create component ${opts.name}`,
    result,
    run(draft) {
      hostKind(draft, docId, new Set(['screen', 'component']));
      const base = baseData(draft, docId);
      const locs = locateAll(base, nodeIds);
      const first = locs[0];
      if (first === undefined) throw new Error('Nothing selected');
      if (locs.some((l) => l.parent !== first.parent))
        throw new Error('Create component needs sibling nodes');
      const bounds = opts.bounds ?? selectionBounds(locs);
      if (bounds === undefined)
        throw new Error('The selection has non-numeric positions or sizes: pass bounds');

      const componentId =
        opts.id ??
        generateUniqueId(ID_PREFIX.component, (x) => draft.base.getDoc(x) !== undefined, opts.rng);
      if (
        !isValidId(componentId, ID_PREFIX.component) ||
        draft.base.getDoc(componentId) !== undefined
      )
        throw new Error(`Invalid or used component id "${componentId}"`);
      let path = opts.path;
      if (path === undefined) {
        const stem = `components/${kebabCase(opts.name)}`;
        path = `${stem}.component.json`;
        for (let n = 2; draft.base.docByPath(path) !== undefined; n++)
          path = `${stem}-${n}.component.json`;
      }

      // The component: a root group sized to the bounds, holding the moved nodes.
      const movedIds = new Set<string>();
      const movedNames = new Set<string>();
      for (const l of locs) {
        walkSubtree(l.node, (n) => {
          if (typeof n['id'] === 'string') movedIds.add(n['id']);
          if (typeof n['name'] === 'string') movedNames.add(n['name']);
        });
      }
      const rootId = movedIds.has('n_root')
        ? generateUniqueId(ID_PREFIX.node, (x) => movedIds.has(x), opts.rng)
        : 'n_root';
      const component: JsonObject = {
        format: 'hmicraft.component',
        formatVersion: 1,
        id: componentId,
        name: opts.name,
        root: {
          id: rootId,
          type: 'group',
          name: uniqueName('root', (x) => movedNames.has(x)),
          props: { width: bounds.width, height: bounds.height },
          children: locs.map((l) => shifted(l.node, bounds.x, bounds.y)),
        },
      };

      // The instance that replaces the selection.
      const ids = collectNodeIds(base);
      const instanceId = generateUniqueId(ID_PREFIX.node, (x) => ids.has(x), opts.rng);
      const names = collectNodeNames(base);
      for (const n of movedNames) names.delete(n);
      const instanceProps: JsonObject = {};
      if (bounds.x !== 0) instanceProps['x'] = bounds.x;
      if (bounds.y !== 0) instanceProps['y'] = bounds.y;
      const instance: JsonObject = {
        id: instanceId,
        type: 'instance',
        name: uniqueName(identifierFrom(opts.name), (x) => names.has(x)),
        component: componentId,
      };
      if (Object.keys(instanceProps).length > 0) instance['props'] = instanceProps;

      const doc = draftData(draft, docId);
      const edits = retargetActions(
        base,
        movedIds,
        locs.map((l) => l.node),
        instanceId,
      );
      applyLeafEdits(doc, edits);
      const top = locs.reduce((a, b) => (b.index > a.index ? b : a));
      const index = top.index - locs.filter((l) => l.index < top.index).length;
      const target = [...parentPath(first)];
      removeLocations(doc, locs);
      for (const l of [...locs].sort((a, b) => comparePaths(b.path, a.path)))
        adjustForRemoval(target, l.path);
      ensureChildren(at(doc, target)).splice(index, 0, instance);
      draft.addDoc({ id: componentId, kind: 'component', path, data: component });
      result.componentId = componentId;
      result.instanceId = instanceId;
    },
  };
}

// ---- params ----------------------------------------------------------------------------------

function draftParams(draft: DraftProject, docId: DocId, create: boolean): JsonObject | undefined {
  const doc = draftData(draft, docId);
  if (!isJsonObject(doc['params'])) {
    if (!create) return undefined;
    doc['params'] = {};
  }
  return doc['params'] as JsonObject;
}

function baseParams(draft: DraftProject, docId: DocId): JsonObject {
  const p = baseData(draft, docId)['params'];
  return isJsonObject(p) ? p : {};
}

function checkDecl(decl: JsonObject): void {
  const type = decl['type'];
  if (typeof type !== 'string' || !Object.hasOwn(propsFile.propertyTypes, type))
    throw new Error(`Unknown param type "${String(type)}"`);
  if (type === 'enum' && !Array.isArray(decl['values']))
    throw new Error('An enum param needs "values"');
}

/** Declares a param (`{ type, default?, values?, description? }`, 02 § 2.9). */
export function addParam(docId: DocId, name: string, decl: JsonObject): Command {
  if (!isIdentifier(name)) throw new Error(`"${name}" is not a valid param name`);
  checkDecl(decl);
  return {
    label: `Add param ${name}`,
    run(draft) {
      hostKind(draft, docId, PARAM_HOSTS);
      if (Object.hasOwn(baseParams(draft, docId), name))
        throw new Error(`Param "${name}" already exists`);
      (draftParams(draft, docId, true) as JsonObject)[name] = cloneJson(decl);
    },
  };
}

/**
 * Changes fields of a param declaration (`type`, `default`, `values`, `description`);
 * `undefined` removes a field. Pass a `coalesceKey` while a field keeps focus.
 */
export function updateParam(
  docId: DocId,
  name: string,
  changes: Readonly<Record<string, JsonValue | undefined>>,
  opts: { coalesceKey?: string } = {},
): Command {
  const cmd: Command = {
    label: `Change param ${name}`,
    run(draft) {
      hostKind(draft, docId, PARAM_HOSTS);
      const decl = draftParams(draft, docId, false)?.[name];
      if (!isJsonObject(decl)) throw new Error(`No param "${name}"`);
      for (const [k, v] of Object.entries(changes)) {
        if (v === undefined) {
          if (Object.hasOwn(decl, k)) delete decl[k];
        } else if (!Object.hasOwn(decl, k) || !deepEqual(decl[k], v)) decl[k] = cloneJson(v);
      }
      checkDecl(decl);
    },
  };
  if (opts.coalesceKey !== undefined) cmd.coalesceKey = opts.coalesceKey;
  return cmd;
}

/**
 * Removes a param declaration. `param.<name>` reads and values passed by instances are left for
 * validation to report.
 */
export function removeParam(docId: DocId, name: string): Command {
  return {
    label: `Remove param ${name}`,
    run(draft) {
      hostKind(draft, docId, PARAM_HOSTS);
      const params = draftParams(draft, docId, false);
      if (params === undefined || !Object.hasOwn(params, name))
        throw new Error(`No param "${name}"`);
      delete params[name];
      if (Object.keys(params).length === 0) delete draftData(draft, docId)['params'];
    },
  };
}

/** Paths of param maps (and override `param` fields) that pass params to `target`. */
function paramUses(
  data: JsonObject,
  target: DocId,
  from: string,
): { maps: JsonPath[]; overrides: JsonPath[] } {
  const maps: JsonPath[] = [];
  const overrides: JsonPath[] = [];
  const placing = new Set<string>();
  const actions = (list: unknown, path: JsonPath): void => {
    if (!Array.isArray(list)) return;
    list.forEach((a, i) => {
      if (!isJsonObject(a)) return;
      const ap = [...path, i];
      const passes =
        (a['action'] === 'openOverlay' && a['component'] === target) ||
        (a['action'] === 'navigate' && a['to'] === target);
      if (passes && isJsonObject(a['params']) && Object.hasOwn(a['params'], from))
        maps.push([...ap, 'params']);
      actions(a['then'], [...ap, 'then']);
      actions(a['else'], [...ap, 'else']);
    });
  };
  const triggers = (list: unknown, path: JsonPath): void => {
    if (!Array.isArray(list)) return;
    list.forEach((t, i) => {
      if (isJsonObject(t)) actions(t['do'], [...path, i, 'do']);
    });
  };
  walkNodes(data, (node, loc) => {
    const type = node['type'];
    const field =
      (type === 'instance' && node['component'] === target) ||
      (type === 'viewport3d' && node['scene'] === target)
        ? 'params'
        : type === 'repeater' && node['template'] === target
          ? 'itemParams'
          : undefined;
    if (field !== undefined) {
      if (type !== 'repeater' && typeof node['id'] === 'string') placing.add(node['id']);
      const map = node[field];
      if (isJsonObject(map) && Object.hasOwn(map, from)) maps.push([...loc.path, field]);
    }
    triggers(node['triggers'], [...loc.path, 'triggers']);
  });
  triggers(data['triggers'], ['triggers']);
  const groups = data['stateGroups'];
  if (Array.isArray(groups)) {
    groups.forEach((g, gi) => {
      if (!isJsonObject(g) || !Array.isArray(g['states'])) return;
      g['states'].forEach((s, si) => {
        if (!isJsonObject(s) || !Array.isArray(s['overrides'])) return;
        s['overrides'].forEach((o, oi) => {
          if (isJsonObject(o) && o['param'] === from && placing.has(String(o['target'])))
            overrides.push(['stateGroups', gi, 'states', si, 'overrides', oi, 'param']);
        });
      });
    });
  }
  return { maps, overrides };
}

/**
 * Renames a param, keeping its place. Updates `param.<from>` reads in the document's
 * expressions (on the expr AST) and the param name wherever it is passed: instance `params`,
 * repeater `itemParams`, viewport3d `params`, `openOverlay`/`navigate` `params`, and state
 * overrides of instances, in every document.
 */
export function renameParam(docId: DocId, from: string, to: string): Command {
  if (!isIdentifier(to)) throw new Error(`"${to}" is not a valid param name`);
  return {
    label: `Rename param ${from} to ${to}`,
    run(draft) {
      hostKind(draft, docId, PARAM_HOSTS);
      const params = baseParams(draft, docId);
      if (!Object.hasOwn(params, from)) throw new Error(`No param "${from}"`);
      if (from === to) return;
      if (Object.hasOwn(params, to)) throw new Error(`Param "${to}" already exists`);
      const own = baseData(draft, docId);
      applyLeafEdits(
        draftData(draft, docId),
        findLeafEdits(own, (v, k) =>
          isExpressionKey(k) ? renameParamInExpression(v, from, to) : undefined,
        ),
      );
      for (const doc of draft.base.listDocs()) {
        if (doc.kind !== 'screen' && doc.kind !== 'component' && doc.kind !== 'scene3d') continue;
        const uses = paramUses(doc.data, docId, from);
        if (uses.maps.length === 0 && uses.overrides.length === 0) continue;
        const data = draftData(draft, doc.id);
        applyLeafEdits(
          data,
          uses.overrides.map((path) => ({ path, value: to })),
        );
        for (const path of uses.maps) {
          const map = valueAt(data, path);
          if (isJsonObject(map)) renameKeyInPlace(map, from, to);
        }
      }
      const draftMap = draftParams(draft, docId, false);
      if (draftMap !== undefined) renameKeyInPlace(draftMap, from, to);
    },
  };
}

/**
 * *Expose as param* (07 § 7.13): declares a param of the prop's type (with its enum values)
 * whose default is the prop's current value (or its props.json default), and binds the prop to
 * `param.<paramName>`. A prop that is already bound cannot be exposed.
 */
export function exposeAsParam(
  docId: DocId,
  nodeId: string,
  prop: string,
  paramName: string,
): Command {
  if (!isIdentifier(paramName)) throw new Error(`"${paramName}" is not a valid param name`);
  return {
    label: `Expose ${prop} as param ${paramName}`,
    run(draft) {
      hostKind(draft, docId, PARAM_HOSTS);
      const base = baseData(draft, docId);
      if (Object.hasOwn(baseParams(draft, docId), paramName))
        throw new Error(`Param "${paramName}" already exists`);
      const loc = locateAll(base, [nodeId], true)[0];
      if (loc === undefined) throw new Error(`No node "${nodeId}"`);
      const def = propDef(String(loc.node['type']), prop);
      if (def === undefined) throw new Error(`Unknown prop "${prop}"`);
      const props = isJsonObject(loc.node['props']) ? loc.node['props'] : {};
      const current = Object.hasOwn(props, prop) ? props[prop] : (def.default as JsonValue);
      if (isJsonObject(current) && current['$bind'] !== undefined)
        throw new Error(`"${prop}" is already bound`);
      const decl: JsonObject = { type: def.type };
      if (def.values !== undefined) decl['values'] = [...def.values];
      if (current !== undefined) decl['default'] = cloneJson(current);
      (draftParams(draft, docId, true) as JsonObject)[paramName] = decl;
      const node = at(draftData(draft, docId), loc.path);
      const binding: JsonObject = { $bind: `param.${paramName}` };
      if (isJsonObject(node['props'])) node['props'][prop] = binding;
      else node['props'] = { [prop]: binding };
    },
  };
}

// ---- events ----------------------------------------------------------------------------------

/** Declares a custom event (02 § 2.9), with optional typed args (`{ name: { type } }`). */
export function addEvent(docId: DocId, name: string, args?: JsonObject): Command {
  if (!isIdentifier(name)) throw new Error(`"${name}" is not a valid event name`);
  return {
    label: `Add event ${name}`,
    run(draft) {
      hostKind(draft, docId, EVENT_HOSTS);
      const doc = draftData(draft, docId);
      const existing = baseData(draft, docId)['events'];
      if (Array.isArray(existing) && existing.some((e) => isJsonObject(e) && e['name'] === name))
        throw new Error(`Event "${name}" already exists`);
      const event: JsonObject = { name };
      if (args !== undefined && Object.keys(args).length > 0) event['args'] = cloneJson(args);
      if (Array.isArray(doc['events'])) doc['events'].push(event);
      else doc['events'] = [event];
    },
  };
}

/** Checks one event arg declaration (`{ type, values? }`, common.schema.json `EventArgDecl`). */
function checkArgDecl(name: string, decl: unknown): void {
  if (!isIdentifier(name)) throw new Error(`"${name}" is not a valid arg name`);
  if (!isJsonObject(decl)) throw new Error(`Arg "${name}" needs a declaration`);
  for (const k of Object.keys(decl))
    if (k !== 'type' && k !== 'values') throw new Error(`Unknown arg field "${k}"`);
  const type = decl['type'];
  if (typeof type !== 'string' || !Object.hasOwn(propsFile.propertyTypes, type))
    throw new Error(`Unknown arg type "${String(type)}"`);
  const values = decl['values'];
  if (values === undefined) return;
  if (
    !Array.isArray(values) ||
    values.length === 0 ||
    values.some((v) => typeof v !== 'string') ||
    new Set(values).size !== values.length
  )
    throw new Error(`The values of arg "${name}" must be distinct strings`);
}

/**
 * Replaces the typed args of a custom event (`{ name: { type, values? } }`, 02 § 2.9), so that
 * `emit` can pass them and listeners can read `event.<arg>`. `undefined` or `{}` removes them.
 * `emit` args and reads of removed args are left for validation to report.
 */
export function setEventArgs(docId: DocId, name: string, args: JsonObject | undefined): Command {
  for (const [k, d] of Object.entries(args ?? {})) checkArgDecl(k, d);
  return {
    label: `Change args of event ${name}`,
    run(draft) {
      hostKind(draft, docId, EVENT_HOSTS);
      const events = draftData(draft, docId)['events'];
      const event = Array.isArray(events)
        ? events.find((e) => isJsonObject(e) && e['name'] === name)
        : undefined;
      if (!isJsonObject(event)) throw new Error(`No event "${name}"`);
      if (args === undefined || Object.keys(args).length === 0) {
        if (Object.hasOwn(event, 'args')) delete event['args'];
      } else if (!deepEqual(event['args'], args)) event['args'] = cloneJson(args);
    },
  };
}

/** Removes a custom event. `emit` actions and listeners are left for validation to report. */
export function removeEvent(docId: DocId, name: string): Command {
  return {
    label: `Remove event ${name}`,
    run(draft) {
      hostKind(draft, docId, EVENT_HOSTS);
      const doc = draftData(draft, docId);
      const events = doc['events'];
      const i = Array.isArray(events)
        ? events.findIndex((e) => isJsonObject(e) && e['name'] === name)
        : -1;
      if (!Array.isArray(events) || i < 0) throw new Error(`No event "${name}"`);
      events.splice(i, 1);
      if (events.length === 0) delete doc['events'];
    },
  };
}
