/**
 * Quick fixes for the Problems panel (07 § 7.9): *Create missing translation key*, *Remove
 * dangling override*, *Re-link asset…*, *Rename duplicate*, *Remove filter* (a trigger filter
 * its event does not take, or an `animationEnd` filter naming no animation) and the animation
 * fixes *Add animation layer*, *Remove track*, *Sort keys*, *Remove duplicate key* and *Extend duration* and for
 * motion guides *Remove guide*; for 3D, *Use
 * the first camera*, *Add a camera* and *Limit texture size* (07 § 7.9); for CAN messages, *Set a
 * time limit* and *No time limit*; for bindings that look real without a value, *Set what N
 * bindings show without a value* (no-value.ts). Each helper
 * returns a Command for a problem, or null when the fix does not apply to it. *Re-link asset…*
 * and *Rename duplicate* take user input (an asset id, a name) as a parameter; `quickFixes`
 * lists them with `needsInput`.
 */
import { PROBLEM_CODES } from '@hmicraft/schema';
import { ANIMATION_CODES } from './animation-checks';
import { addAnimationLayer } from './animation-commands';
import { CAN_CODES, linkedSignals, messagesWithoutTimeout, usualCanTimeout } from './can-checks';
import { setCanTimeout, setCanTimeouts } from './can-commands';
import { renameNode, setProps } from './commands';
import { isIdentifier, uniqueName } from './ids';
import { noValueFix } from './no-value';
import { parsePointer, deepEqual, getAtPath, isJsonObject } from './json';
import { LINT_CODES } from './lint';
import { assetFilePath } from './paths';
import { propDef } from './props-info';
import { REFERENCE_CODES } from './references';
import { addKeyToLocales, stringsDocId } from './resource-commands';
import { add3dNode, updateAssetMeta } from './scene3d-commands';
import { SEMANTIC_CODES } from './semantics';
import { roundNumber } from './serialize';
import { findNode, walkNodes } from './tree';
import type { Command, DocId, JsonValue, Problem, ProjectSnapshot } from './types';

const OVERRIDE_RE = /^\/stateGroups\/(\d+)\/states\/(\d+)\/overrides\/(\d+)(\/.*)?$/;

/** Problem codes for which an override no longer has a valid target. */
const DANGLING_CODES: ReadonlySet<string> = new Set([
  REFERENCE_CODES.unknownNode,
  REFERENCE_CODES.wrongNodeType,
  REFERENCE_CODES.unknownParam,
  REFERENCE_CODES.unknownProp,
  REFERENCE_CODES.unknownMaterial,
  REFERENCE_CODES.unknownPart,
]);

function projectLocales(snapshot: ProjectSnapshot): {
  locales: string[];
  defaultLocale: string | undefined;
} {
  const project = snapshot.listDocs('project')[0]?.data;
  const listed = project?.['locales'];
  const locales = Array.isArray(listed)
    ? listed.filter((l): l is string => typeof l === 'string')
    : [];
  const def = project?.['defaultLocale'];
  return { locales, defaultLocale: typeof def === 'string' ? def : undefined };
}

function hasKey(snapshot: ProjectSnapshot, locale: string, key: string): boolean {
  const strings = snapshot.getDoc(stringsDocId(locale))?.data['strings'];
  return isJsonObject(strings) && Object.hasOwn(strings, key);
}

/**
 * *Create missing translation key*, for:
 * - `ref.unknownStringKey` (the key is missing in the default locale): adds the key to every
 *   locale that lacks it, with `text` (default: the key itself) in the default locale and `""`
 *   elsewhere;
 * - `ref.missingTranslation` and `lint.missingTranslation` when the key is absent from a
 *   non-default locale: adds it there as `""`, so the string table shows the cell to translate
 *   (the lint rule keeps reporting it until it is filled).
 * Null for other problems, and when every locale already has the key.
 */
export function createMissingTranslationKeyFix(
  snapshot: ProjectSnapshot,
  problem: Problem,
  opts: { text?: string } = {},
): Command | null {
  const doc = problem.docId === undefined ? undefined : snapshot.getDoc(problem.docId);
  if (doc === undefined) return null;
  const { locales, defaultLocale } = projectLocales(snapshot);
  if (defaultLocale === undefined) return null;
  let key: string | undefined;
  let targets: string[];
  if (problem.code === LINT_CODES.missingTranslation) {
    const segs = parsePointer(problem.path);
    const locale = doc.data['locale'];
    if (segs.length !== 2 || segs[0] !== 'strings' || typeof locale !== 'string') return null;
    key = segs[1];
    targets = [locale];
  } else if (
    problem.code === REFERENCE_CODES.unknownStringKey ||
    problem.code === REFERENCE_CODES.missingTranslation
  ) {
    const value = getAtPath(doc.data, parsePointer(problem.path));
    key = typeof value === 'string' ? value : undefined;
    targets =
      problem.code === REFERENCE_CODES.unknownStringKey
        ? locales
        : locales.filter((l) => l !== defaultLocale);
  } else return null;
  if (key === undefined) return null;
  const k = key;
  const missing = targets.filter((l) => !hasKey(snapshot, l, k));
  if (missing.length === 0) return null;
  const text = opts.text ?? k;
  return {
    label: `Create translation key ${k}`,
    run(draft) {
      addKeyToLocales(draft, k, text, missing);
    },
  };
}

/**
 * *Remove dangling override*, for reference problems of a state override (its target node,
 * param or prop no longer exists, 03 § 3.4) and of a `material.*`/`part.*` override prop whose
 * glTF name is gone from the model asset (02 § 2.14.2). Null for other problems.
 */
export function removeDanglingOverrideFix(
  snapshot: ProjectSnapshot,
  problem: Problem,
): Command | null {
  if (!DANGLING_CODES.has(problem.code) || problem.docId === undefined) return null;
  const docId = problem.docId;
  const doc = snapshot.getDoc(docId);
  if (doc === undefined) return null;
  const m = OVERRIDE_RE.exec(problem.path);
  if (m !== null) {
    const [g, s, o] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const listPath = ['stateGroups', g, 'states', s, 'overrides'];
    const expected = getAtPath(doc.data, [...listPath, o]);
    if (!isJsonObject(expected)) return null;
    return {
      label: 'Remove dangling override',
      run(draft) {
        const list = getAtPath(draft.doc(docId), listPath);
        if (!Array.isArray(list)) throw new Error('The override is gone');
        const i = deepEqual(list[o], expected) ? o : list.findIndex((x) => deepEqual(x, expected));
        if (i < 0) throw new Error('The override is gone');
        list.splice(i, 1);
      },
    };
  }
  const segs = parsePointer(problem.path);
  const prop = segs[segs.length - 1];
  if (
    (problem.code === REFERENCE_CODES.unknownMaterial ||
      problem.code === REFERENCE_CODES.unknownPart) &&
    segs[segs.length - 2] === 'props' &&
    prop !== undefined &&
    (prop.startsWith('material.') || prop.startsWith('part.')) &&
    problem.nodeId !== undefined
  ) {
    return setProps(docId, [{ nodeId: problem.nodeId, prop, value: undefined }], {
      label: 'Remove dangling override',
    });
  }
  return null;
}

/** *Add animation layer*, for `anim.unknownLayer` (03 § 3.5): the document gets the named layer. */
export function addLayerFix(snapshot: ProjectSnapshot, problem: Problem): Command | null {
  if (problem.code !== ANIMATION_CODES.unknownLayer || problem.docId === undefined) return null;
  const data = snapshot.getDoc(problem.docId)?.data;
  const name = data === undefined ? undefined : getAtPath(data, parsePointer(problem.path));
  return typeof name === 'string' && name !== '' ? addAnimationLayer(problem.docId, name) : null;
}

const GUIDE_CODES: ReadonlySet<string> = new Set([
  REFERENCE_CODES.unknownNode,
  REFERENCE_CODES.wrongNodeType,
  LINT_CODES.guideCycle,
]);

/** *Remove guide*, for a motion guide that does not exist or cannot be followed (02 § 2.6.1). */
export function removeGuideFix(problem: Problem): Command | null {
  if (!GUIDE_CODES.has(problem.code) || !problem.path.endsWith('/props/guide')) return null;
  if (problem.docId === undefined || problem.nodeId === undefined) return null;
  return setProps(problem.docId, [{ nodeId: problem.nodeId, prop: 'guide', value: undefined }], {
    label: 'Remove guide',
  });
}

// ---- Re-link asset… --------------------------------------------------------------------------

/** Problem codes of an asset reference whose asset is missing or of the wrong kind. */
const RELINK_CODES: ReadonlySet<string> = new Set([
  REFERENCE_CODES.unknownAsset,
  REFERENCE_CODES.assetKindMismatch,
]);

/** The asset reference a problem points at. */
interface AssetRefSite {
  docId: DocId;
  /** Path of the reference string. */
  path: string[];
  /** The id it holds now. */
  current: string;
  /** Asset kind the reference needs; undefined accepts any kind (token values). */
  assetKind: string | undefined;
}

/**
 * The asset reference at a `ref.unknownAsset`/`ref.assetKindMismatch` problem's pointer: an
 * `assetRef` prop (keyed material maps included), an `assetRef` token value, or a data sequence's
 * `source`. Null for other problems.
 */
function assetRefSite(snapshot: ProjectSnapshot, problem: Problem): AssetRefSite | null {
  if (!RELINK_CODES.has(problem.code) || problem.docId === undefined) return null;
  const doc = snapshot.getDoc(problem.docId);
  if (doc === undefined) return null;
  const path = parsePointer(problem.path);
  const current = getAtPath(doc.data, path);
  const last = path[path.length - 1];
  if (typeof current !== 'string' || last === undefined) return null;
  const site = (assetKind: string | undefined): AssetRefSite => ({
    docId: doc.id,
    path,
    current,
    assetKind,
  });
  switch (doc.kind) {
    case 'screen':
    case 'component':
    case 'scene3d': {
      const node = getAtPath(doc.data, path.slice(0, -2));
      if (path[path.length - 2] !== 'props' || !isJsonObject(node)) return null;
      const type = node['type'];
      const def = typeof type === 'string' ? propDef(type, last) : undefined;
      return def?.type === 'assetRef' ? site(def.assetKind) : null;
    }
    case 'tokens': {
      const def = getAtPath(doc.data, path.slice(0, 2));
      const isValue =
        (path.length === 3 && last === 'value') || (path.length === 4 && path[2] === 'values');
      return path[0] === 'tokens' && isValue && isJsonObject(def) && def['type'] === 'assetRef'
        ? site(undefined)
        : null;
    }
    case 'data': {
      const field = getAtPath(doc.data, path.slice(0, -1));
      return last === 'source' && isJsonObject(field) && field['kind'] === 'sequence'
        ? site('data')
        : null;
    }
    default:
      return null;
  }
}

/**
 * *Re-link asset…*, for `ref.unknownAsset` and `ref.assetKindMismatch`: replaces the asset id at
 * the problem's pointer (only there) with `newAssetId`. The new asset must exist and fit: the
 * prop's `assetKind` (`image` for `image.source` and material maps, `model`, `environment`), a
 * `data` asset for a sequence's `source`, any kind for an `assetRef` token value. Null when the
 * problem does not apply, the asset does not fit, or it is the id already there. The editor can
 * offer the assets for which this returns a command. Running it throws if the reference changed
 * in between.
 */
export function relinkAssetFix(
  snapshot: ProjectSnapshot,
  problem: Problem,
  newAssetId: string,
): Command | null {
  const site = assetRefSite(snapshot, problem);
  if (site === null || newAssetId === site.current) return null;
  const asset = snapshot.getDoc(newAssetId);
  if (asset?.kind !== 'asset') return null;
  if (site.assetKind !== undefined && asset.data['kind'] !== site.assetKind) return null;
  const { docId, path, current } = site;
  const key = path[path.length - 1] ?? '';
  const file = assetFilePath(asset.path);
  return {
    label: `Re-link asset to ${file.slice(file.lastIndexOf('/') + 1)}`,
    run(draft) {
      const holder = getAtPath(draft.doc(docId), path.slice(0, -1));
      if (!isJsonObject(holder) || holder[key] !== current)
        throw new Error('The asset reference changed');
      holder[key] = newAssetId;
    },
  };
}

// ---- Rename duplicate ------------------------------------------------------------------------

/** What a duplicate-name problem is about. */
interface DuplicateSite {
  /** For the label: node, state group, state, animation, event, data source. */
  what: string;
  docId: DocId;
  /** Path of the name string. */
  path: string[];
  current: string;
  /** Names of the other items in the same scope; the duplicate is among them. */
  others: Set<string>;
  /** Names must be identifiers (else any non-empty string). */
  identifier: boolean;
  /** The node, for node names. */
  nodeId?: string;
}

const LIST_NAME_RE = /^\/(stateGroups|animations|events)\/(\d+)\/name$/;
const STATE_NAME_RE = /^\/stateGroups\/(\d+)\/states\/(\d+)\/name$/;
const LIST_WHAT: Readonly<Record<string, string>> = {
  stateGroups: 'state group',
  animations: 'animation',
  events: 'event',
};

/** Names of a list's items other than the one at `skip`. */
function otherNames(list: unknown, skip: number): Set<string> {
  const out = new Set<string>();
  if (!Array.isArray(list)) return out;
  list.forEach((item, i) => {
    const name = isJsonObject(item) ? item['name'] : undefined;
    if (i !== skip && typeof name === 'string') out.add(name);
  });
  return out;
}

function duplicateSite(snapshot: ProjectSnapshot, problem: Problem): DuplicateSite | null {
  if (problem.docId === undefined) return null;
  const doc = snapshot.getDoc(problem.docId);
  if (doc === undefined) return null;
  const path = parsePointer(problem.path);
  const current = getAtPath(doc.data, path);
  if (typeof current !== 'string') return null;
  const base = { docId: doc.id, path, current };
  let site: DuplicateSite | null = null;
  if (problem.code === PROBLEM_CODES.duplicateNodeName) {
    const node = getAtPath(doc.data, path.slice(0, -1));
    const id = isJsonObject(node) ? node['id'] : undefined;
    // With a repeated node id, renameNode could not address this node: no fix.
    if (path[path.length - 1] !== 'name' || typeof id !== 'string') return null;
    if (findNode(doc.data, id)?.node !== node) return null;
    const others = new Set<string>();
    walkNodes(doc.data, (n) => {
      if (n !== node && typeof n['name'] === 'string') others.add(n['name']);
    });
    site = { ...base, what: 'node', others, identifier: true, nodeId: id };
  } else if (
    problem.code === PROBLEM_CODES.duplicateName ||
    problem.code === ANIMATION_CODES.duplicateName
  ) {
    // The same code as SEMANTIC_CODES.duplicateName (events); animations: anim.duplicateName.
    const list = LIST_NAME_RE.exec(problem.path);
    const state = STATE_NAME_RE.exec(problem.path);
    if (list !== null) {
      const key = list[1] ?? '';
      site = {
        ...base,
        what: LIST_WHAT[key] ?? key,
        others: otherNames(doc.data[key], Number(list[2])),
        identifier: key !== 'animations',
      };
    } else if (state !== null) {
      const states = getAtPath(doc.data, ['stateGroups', Number(state[1]), 'states']);
      site = {
        ...base,
        what: 'state',
        others: otherNames(states, Number(state[2])),
        identifier: false,
      };
    }
  } else if (
    problem.code === SEMANTIC_CODES.duplicateDataSourceName &&
    doc.kind === 'data' &&
    problem.path === '/name'
  ) {
    const others = new Set<string>();
    for (const d of snapshot.listDocs('data')) {
      const name = d.data['name'];
      if (d.id !== doc.id && typeof name === 'string') others.add(name);
    }
    site = { ...base, what: 'data source', others, identifier: true };
  }
  // A duplicate resolved in the meantime needs no fix.
  return site !== null && site.others.has(current) ? site : null;
}

/**
 * *Rename duplicate*, for `semantic.duplicateNodeName`, `semantic.duplicateName` (state groups,
 * states, events), `anim.duplicateName` and `semantic.duplicateDataSourceName`: renames the item the
 * problem points at (the later one) to `newName`, or by default to a free auto-suffixed name
 * (`speed` → `speed_2`, 02 § 2.5). A `newName` that is taken in the item's scope is auto-suffixed
 * too, like `renameNode` does. The scope is the document's nodes, state groups, animations or
 * events, the group's states, or the project's data sources.
 *
 * Node names go through `renameNode`. References by name keep the name, so they keep resolving
 * to the item that already had it. Null when the problem does not apply, the duplicate is gone,
 * or `newName` is invalid (node, state group, event and data source names are identifiers; state
 * and animation names are non-empty). Running it throws if the item was renamed in between.
 */
export function renameDuplicateFix(
  snapshot: ProjectSnapshot,
  problem: Problem,
  newName?: string,
): Command | null {
  const site = duplicateSite(snapshot, problem);
  if (site === null) return null;
  const requested = newName ?? site.current;
  if (site.identifier ? !isIdentifier(requested) : requested === '') return null;
  const name = uniqueName(requested, (x) => site.others.has(x));
  const label = `Rename ${site.what} to ${name}`;
  if (site.nodeId !== undefined) {
    const cmd = renameNode(site.docId, site.nodeId, name);
    cmd.label = label;
    return cmd;
  }
  const { docId, path, current } = site;
  return {
    label,
    run(draft) {
      const holder = getAtPath(draft.doc(docId), path.slice(0, -1));
      if (!isJsonObject(holder) || holder['name'] !== current)
        throw new Error('The duplicate was renamed');
      holder['name'] = name;
    },
  };
}

// ---- Remove filter ---------------------------------------------------------------------------

const FILTER_RE = /^(.*\/triggers\/\d+)\/(path|key|group|state|timer|animation)$/;

/**
 * *Remove filter*, for `semantic.filterNotApplicable` (a trigger filter the trigger's event does
 * not take, 03 § 3.2) and `anim.unknownEndFilter` (an `animationEnd` filter naming no animation
 * of the document): removes the filter, which can never match. Null for other problems. Running
 * it throws if the trigger changed in between.
 */
export function removeTriggerFilterFix(
  snapshot: ProjectSnapshot,
  problem: Problem,
): Command | null {
  if (
    (problem.code !== SEMANTIC_CODES.filterNotApplicable &&
      problem.code !== ANIMATION_CODES.unknownEndFilter) ||
    problem.docId === undefined
  )
    return null;
  const docId = problem.docId;
  const doc = snapshot.getDoc(docId);
  const m = FILTER_RE.exec(problem.path);
  if (doc === undefined || m === null) return null;
  const triggerPath = parsePointer(m[1] ?? '');
  const filter = m[2] ?? '';
  if (problem.code === ANIMATION_CODES.unknownEndFilter && filter !== 'animation') return null;
  const expected = getAtPath(doc.data, triggerPath);
  if (!isJsonObject(expected) || !Object.hasOwn(expected, filter)) return null;
  return {
    label: `Remove ${filter} filter`,
    run(draft) {
      const trigger = getAtPath(draft.doc(docId), triggerPath);
      if (
        !isJsonObject(trigger) ||
        trigger['on'] !== expected['on'] ||
        !Object.hasOwn(trigger, filter)
      )
        throw new Error('The trigger changed');
      delete trigger[filter];
    },
  };
}

// ---- animations ------------------------------------------------------------------------------

const TRACK_RE = /^\/animations\/(\d+)\/tracks\/(\d+)(\/.*)?$/;
const KEY_RE = /^\/animations\/(\d+)\/tracks\/(\d+)\/keys\/(\d+)\/t$/;

/** Problem codes for which a track has no valid target or prop, or repeats another track. */
const TRACK_CODES: ReadonlySet<string> = new Set([
  ANIMATION_CODES.unknownTarget,
  ANIMATION_CODES.unknownProp,
  ANIMATION_CODES.duplicateTrack,
  REFERENCE_CODES.unknownMaterial,
  REFERENCE_CODES.unknownPart,
]);

/** The value at `path` of a document, as the problem saw it. */
function expectedAt(
  snapshot: ProjectSnapshot,
  problem: Problem,
  path: readonly (string | number)[],
): { docId: DocId; value: unknown } | null {
  if (problem.docId === undefined) return null;
  const doc = snapshot.getDoc(problem.docId);
  if (doc === undefined) return null;
  return { docId: doc.id, value: getAtPath(doc.data, path) };
}

/** A command that replaces the list at `listPath`, checking it is still `expected`. */
function replaceList(
  docId: DocId,
  listPath: readonly (string | number)[],
  expected: unknown,
  label: string,
  next: (list: readonly JsonValue[]) => JsonValue[],
): Command {
  return {
    label,
    run(draft) {
      const holder = getAtPath(draft.doc(docId), listPath.slice(0, -1));
      const key = String(listPath[listPath.length - 1]);
      const list = isJsonObject(holder) ? holder[key] : undefined;
      if (!isJsonObject(holder) || !Array.isArray(list) || !deepEqual(list, expected))
        throw new Error('The animation changed');
      holder[key] = next(expected as JsonValue[]);
    },
  };
}

/**
 * *Remove track*, for a track whose target node or prop does not exist (`anim.unknownTarget`,
 * `anim.unknownProp`, and `ref.unknownMaterial`/`ref.unknownPart` for a keyed prop) and *Remove
 * duplicate track* for `anim.duplicateTrack` (the later track goes). Null for other problems.
 */
export function removeTrackFix(snapshot: ProjectSnapshot, problem: Problem): Command | null {
  if (!TRACK_CODES.has(problem.code)) return null;
  const m = TRACK_RE.exec(problem.path);
  if (m === null) return null;
  const [a, t] = [Number(m[1]), Number(m[2])];
  const listPath = ['animations', a, 'tracks'];
  const found = expectedAt(snapshot, problem, listPath);
  if (found === null || !Array.isArray(found.value) || !isJsonObject(found.value[t])) return null;
  const label =
    problem.code === ANIMATION_CODES.duplicateTrack ? 'Remove duplicate track' : 'Remove track';
  return replaceList(found.docId, listPath, found.value, label, (list) =>
    list.filter((_, i) => i !== t),
  );
}

const keyTime = (k: unknown): number => {
  const t = isJsonObject(k) ? k['t'] : undefined;
  return typeof t === 'number' ? t : -1;
};

/** *Sort keys*, for `anim.keysUnsorted`: sorts the track's keys by time (stable). */
export function sortKeysFix(snapshot: ProjectSnapshot, problem: Problem): Command | null {
  if (problem.code !== ANIMATION_CODES.keysUnsorted) return null;
  const m = TRACK_RE.exec(problem.path);
  if (m === null || m[3] !== '/keys') return null;
  const listPath = ['animations', Number(m[1]), 'tracks', Number(m[2]), 'keys'];
  const found = expectedAt(snapshot, problem, listPath);
  if (found === null || !Array.isArray(found.value)) return null;
  return replaceList(found.docId, listPath, found.value, 'Sort keys', (list) =>
    [...list].sort((x, y) => keyTime(x) - keyTime(y)),
  );
}

/**
 * *Remove duplicate key*, for `anim.duplicateKeyTime`: removes the key the problem points at
 * (the later of the keys at that time).
 */
export function removeDuplicateKeyFix(snapshot: ProjectSnapshot, problem: Problem): Command | null {
  if (problem.code !== ANIMATION_CODES.duplicateKeyTime) return null;
  const m = KEY_RE.exec(problem.path);
  if (m === null) return null;
  const listPath = ['animations', Number(m[1]), 'tracks', Number(m[2]), 'keys'];
  const k = Number(m[3]);
  const found = expectedAt(snapshot, problem, listPath);
  if (found === null || !Array.isArray(found.value) || found.value[k] === undefined) return null;
  return replaceList(found.docId, listPath, found.value, 'Remove duplicate key', (list) =>
    list.filter((_, i) => i !== k),
  );
}

/**
 * *Extend duration to N ms*, for `anim.keyAfterEnd`: sets the animation's `durationMs` to its
 * latest key time, so every key is reached.
 */
export function extendDurationFix(snapshot: ProjectSnapshot, problem: Problem): Command | null {
  if (problem.code !== ANIMATION_CODES.keyAfterEnd) return null;
  const m = KEY_RE.exec(problem.path);
  if (m === null) return null;
  const animPath = ['animations', Number(m[1])];
  const found = expectedAt(snapshot, problem, animPath);
  const anim = found?.value;
  if (found === null || !isJsonObject(anim) || !Array.isArray(anim['tracks'])) return null;
  let end = -1;
  for (const t of anim['tracks']) {
    const keys = isJsonObject(t) ? t['keys'] : undefined;
    if (Array.isArray(keys)) for (const k of keys) end = Math.max(end, keyTime(k));
  }
  const duration = anim['durationMs'];
  if (typeof duration !== 'number' || end <= duration) return null;
  const docId = found.docId;
  const ms = roundNumber(end, 4);
  return {
    label: `Extend duration to ${ms} ms`,
    run(draft) {
      const target = getAtPath(draft.doc(docId), animPath);
      if (!isJsonObject(target) || target['name'] !== anim['name'])
        throw new Error('The animation changed');
      target['durationMs'] = ms;
    },
  };
}

// ---- 3D --------------------------------------------------------------------------------------

/**
 * *Use the first camera*, for `ref.unknownCamera` on a viewport's `camera` prop: removes the
 * prop, so the viewport uses the scene's first camera (02 § 2.6.13).
 */
export function useFirstCameraFix(snapshot: ProjectSnapshot, problem: Problem): Command | null {
  if (problem.code !== REFERENCE_CODES.unknownCamera || problem.docId === undefined) return null;
  const segs = parsePointer(problem.path);
  if (segs[segs.length - 1] !== 'camera' || segs[segs.length - 2] !== 'props') return null;
  const doc = snapshot.getDoc(problem.docId);
  const node = doc === undefined ? undefined : getAtPath(doc.data, segs.slice(0, -2));
  if (!isJsonObject(node) || node['type'] !== 'viewport3d' || typeof node['id'] !== 'string')
    return null;
  return setProps(problem.docId, [{ nodeId: node['id'], prop: 'camera', value: undefined }], {
    label: 'Use the first camera',
  });
}

/**
 * *Add a camera*, for `ref.noCamera`: adds a camera (`NODE_3D_DEFAULTS.camera`) to the root of
 * the scene the viewport shows.
 */
export function addCameraFix(snapshot: ProjectSnapshot, problem: Problem): Command | null {
  if (problem.code !== REFERENCE_CODES.noCamera || problem.docId === undefined) return null;
  const doc = snapshot.getDoc(problem.docId);
  const sceneId = doc === undefined ? undefined : getAtPath(doc.data, parsePointer(problem.path));
  if (typeof sceneId !== 'string' || snapshot.getDoc(sceneId)?.kind !== 'scene3d') return null;
  const cmd = add3dNode(sceneId, { type: 'camera' });
  cmd.label = 'Add a camera to the scene';
  return cmd;
}

/** `maxTextureSize` of the project's active device profile (02 § 2.15). */
function activeMaxTextureSize(snapshot: ProjectSnapshot): number | undefined {
  const project = snapshot.listDocs('project')[0]?.data;
  const profiles = project?.['deviceProfiles'];
  const list = Array.isArray(profiles) ? profiles.filter(isJsonObject) : [];
  const active = project?.['activeDeviceProfile'];
  const profile = typeof active === 'string' ? list.find((p) => p['id'] === active) : list[0];
  const limits = profile?.['limits'];
  const max = isJsonObject(limits) ? limits['maxTextureSize'] : undefined;
  return typeof max === 'number' && max >= 1 ? Math.floor(max) : undefined;
}

/**
 * *Limit to N px*, for `lint.textureTooLarge`: sets the image meta's `maxSize` to the active
 * profile's `maxTextureSize`, so the image is scaled down at load (02 § 2.12). Null for model and
 * environment metas: their meta cannot scale them, their files have to be re-exported.
 */
export function limitTextureSizeFix(snapshot: ProjectSnapshot, problem: Problem): Command | null {
  if (problem.code !== LINT_CODES.textureTooLarge || problem.docId === undefined) return null;
  const doc = snapshot.getDoc(problem.docId);
  const max = activeMaxTextureSize(snapshot);
  if (doc?.kind !== 'asset' || doc.data['kind'] !== 'image' || max === undefined) return null;
  return updateAssetMeta(doc.id, { maxSize: max }, { label: `Limit to ${max} px` });
}

// ---- CAN -------------------------------------------------------------------------------------

/**
 * *Set a time limit of N ms*, for a CAN message without one or with one shorter than its cycle,
 * *Set a time limit for each*, for several without one, and *No time limit for "M"*, for a write to
 * a field whose message has one (05 § 5.9.1).
 */
export function canTimeoutFix(snapshot: ProjectSnapshot, problem: Problem): Command | null {
  const doc = problem.docId === undefined ? undefined : snapshot.getDoc(problem.docId);
  if (doc === undefined) return null;
  if (problem.code === CAN_CODES.writtenTimeout) {
    const path = getAtPath(doc.data, parsePointer(problem.path));
    const [root, source, ...names] = typeof path === 'string' ? path.split('.') : [];
    const data = snapshot.listDocs('data').find((d) => d.data['name'] === source);
    if (root !== 'data' || data === undefined) return null;
    let field: unknown = { fields: data.data['fields'] };
    for (const name of names) {
      const fields: unknown = isJsonObject(field) ? field['fields'] : undefined;
      field = isJsonObject(fields) && Object.hasOwn(fields, name) ? fields[name] : undefined;
    }
    const link = isJsonObject(field) ? field['can'] : undefined;
    const message = isJsonObject(link) ? link['message'] : undefined;
    if (typeof message !== 'string') return null;
    return { ...setCanTimeout(data.id, message, 0), label: `No time limit for "${message}"` };
  }
  if (problem.code !== CAN_CODES.noTimeout && problem.code !== CAN_CODES.shortTimeout) return null;
  const at = parsePointer(problem.path).slice(0, 3);
  if (at.length < 3) {
    const each = messagesWithoutTimeout(doc.data).map((m) => [m.name, m.usual] as const);
    return each.length === 0
      ? null
      : { ...setCanTimeouts(doc.id, new Map(each)), label: 'Set a time limit for each' };
  }
  const message = getAtPath(doc.data, at);
  if (!isJsonObject(message) || typeof message['name'] !== 'string') return null;
  const limit = usualCanTimeout(message, linkedSignals(doc.data).get(message['name']));
  return {
    ...setCanTimeout(doc.id, message['name'], limit),
    label: `Set a time limit of ${limit} ms`,
  };
}

// ---- menu ------------------------------------------------------------------------------------

/**
 * A quick fix offered for a problem (07 § 7.9).
 *
 * - Without `needsInput`, run `command`.
 * - `needsInput: 'name'` (*Rename duplicate*): `command` renames to a free auto-suffixed name and
 *   can run as is. To let the user choose the name, build the command with
 *   `renameDuplicateFix(snapshot, problem, name)`.
 * - `needsInput: 'asset'` (*Re-link asset…*): there is no default asset, so there is no
 *   `command`. Ask the user for an asset (offer those for which `relinkAssetFix` returns a
 *   command), then run `relinkAssetFix(snapshot, problem, assetId)`.
 */
export interface QuickFix {
  /** Menu title, e.g. "Create missing translation key". */
  title: string;
  /** The fix, with default input where it takes some. Absent when `needsInput` is `'asset'`. */
  command?: Command;
  /** The fix takes user input: an asset id or a name. */
  needsInput?: 'asset' | 'name';
}

/** The quick fixes available for a problem, with their menu titles. */
export function quickFixes(snapshot: ProjectSnapshot, problem: Problem): QuickFix[] {
  const out: QuickFix[] = [];
  const translation = createMissingTranslationKeyFix(snapshot, problem);
  if (translation !== null)
    out.push({ title: 'Create missing translation key', command: translation });
  const override = removeDanglingOverrideFix(snapshot, problem);
  if (override !== null) out.push({ title: 'Remove dangling override', command: override });
  if (assetRefSite(snapshot, problem) !== null)
    out.push({ title: 'Re-link asset…', needsInput: 'asset' });
  const rename = renameDuplicateFix(snapshot, problem);
  if (rename !== null) out.push({ title: 'Rename duplicate', command: rename, needsInput: 'name' });
  const filter = removeTriggerFilterFix(snapshot, problem);
  if (filter !== null) out.push({ title: 'Remove filter', command: filter });
  const layer = addLayerFix(snapshot, problem);
  if (layer !== null) out.push({ title: layer.label, command: layer });
  const guide = removeGuideFix(problem);
  if (guide !== null) out.push({ title: 'Remove guide', command: guide });
  const track = removeTrackFix(snapshot, problem);
  if (track !== null) out.push({ title: track.label, command: track });
  const sort = sortKeysFix(snapshot, problem);
  if (sort !== null) out.push({ title: 'Sort keys', command: sort });
  const key = removeDuplicateKeyFix(snapshot, problem);
  if (key !== null) out.push({ title: 'Remove duplicate key', command: key });
  const extend = extendDurationFix(snapshot, problem);
  if (extend !== null) out.push({ title: extend.label, command: extend });
  const camera = useFirstCameraFix(snapshot, problem);
  if (camera !== null) out.push({ title: camera.label, command: camera });
  const addCamera = addCameraFix(snapshot, problem);
  if (addCamera !== null) out.push({ title: addCamera.label, command: addCamera });
  const limit = limitTextureSizeFix(snapshot, problem);
  if (limit !== null) out.push({ title: limit.label, command: limit });
  const can = canTimeoutFix(snapshot, problem);
  if (can !== null) out.push({ title: can.label, command: can });
  const noValue = noValueFix(snapshot, problem);
  if (noValue !== null) out.push({ title: noValue.label, command: noValue });
  return out;
}
