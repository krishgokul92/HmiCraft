/**
 * Validation layer 3: references (04 § 4.6). Unknown doc, asset, token and node ids; unknown
 * params, state groups, states, events and data paths; glTF material, part and clip
 * names missing from the asset meta's `stats` (skipped when the meta has no stats); viewport
 * cameras that the scene does not have, and scenes without any camera (warning); translation keys missing in the default locale
 * (error) or in another locale (warning). References to animations, and animation tracks, are
 * checked with the `anim.*` codes (animation-checks.ts).
 *
 * Cross-document facts come from a ProjectIndex built from per-document summaries. Summaries are
 * cached per (immutable) data object and fingerprinted, so editing a prop rebuilds nothing, and
 * the index object stays the same as long as no summary changed. Per-document results are cached
 * against the index object (see validate.ts).
 */
import { isJsonObject, toPointer, type JsonPath } from './json';
import { propDef, typeInfo } from './props-info';
import { nodeIndex, walkNodes } from './tree';
import { nodeRaises } from './trigger-events';
import type { Doc, DocId, DocKind, JsonObject, Problem } from './types';

/** Stable layer-3 problem codes. Never rename a code: the editor and tests match on them. */
export const REFERENCE_CODES = {
  unknownDoc: 'ref.unknownDoc',
  wrongDocKind: 'ref.wrongDocKind',
  unknownAsset: 'ref.unknownAsset',
  assetKindMismatch: 'ref.assetKindMismatch',
  unknownToken: 'ref.unknownToken',
  unknownNode: 'ref.unknownNode',
  wrongNodeType: 'ref.wrongNodeType',
  unknownProp: 'ref.unknownProp',
  unknownParam: 'ref.unknownParam',
  unknownStateGroup: 'ref.unknownStateGroup',
  unknownState: 'ref.unknownState',
  /** No longer reported: animation names have `anim.*` codes (animation-checks.ts). */
  unknownAnimation: 'ref.unknownAnimation',
  unknownEvent: 'ref.unknownEvent',
  unknownEventArg: 'ref.unknownEventArg',
  unknownDataPath: 'ref.unknownDataPath',
  unknownMaterial: 'ref.unknownMaterial',
  unknownPart: 'ref.unknownPart',
  unknownClip: 'ref.unknownClip',
  unknownCamera: 'ref.unknownCamera',
  /** A viewport3d (with `camera: ""`) whose scene has no camera node (warning). */
  noCamera: 'ref.noCamera',
  unknownColumn: 'ref.unknownColumn',
  unknownStringKey: 'ref.unknownStringKey',
  missingTranslation: 'ref.missingTranslation',
  missingStrings: 'ref.missingStrings',
  unknownLocale: 'ref.unknownLocale',
  unknownTheme: 'ref.unknownTheme',
  unknownDeviceProfile: 'ref.unknownDeviceProfile',
} as const;

const C = REFERENCE_CODES;

/** A declared param of a host document (02 § 2.9). */
export interface ParamSummary {
  type: string | undefined;
  /** Allowed values of an enum param. */
  values: string[] | undefined;
}

interface NodeSummary {
  type: string;
  name?: string;
  /** Placed document (instance component, viewport scene, repeater template). */
  ref?: string;
  /** Model asset. */
  asset?: string;
}

/** Cross-document facts of a screen, component or 3D scene. */
export interface HostSummary {
  kind: 'host';
  docKind: DocKind;
  params: Map<string, ParamSummary>;
  events: Map<string, Set<string>>;
  groups: Map<string, { states: Set<string>; auto: boolean }>;
  animations: Set<string>;
  /** Nodes reachable from other documents (components and scenes only). */
  nodes: Map<string, NodeSummary>;
  cameras: Set<string>;
  /**
   * Behavior event sources of all its nodes (`nodeRaises`: hover, swipe, drag, value, scroll,
   * focus, and `any` for a navigator node), for events bubbling out of placements (03 § 3.2).
   */
  raises: Set<string>;
}

interface AssetSummary {
  kind: 'asset';
  assetKind: string | undefined;
  materials: Set<string> | undefined;
  parts: Set<string> | undefined;
  clips: Set<string> | undefined;
  columns: Set<string> | undefined;
}

export interface DataFieldSummary {
  kind: string;
  type?: string;
  /** Present (false) only for a value field with `writable: false`. */
  writable?: false;
  /** The field's CAN message, if that has a time limit (02 § 2.13.1). */
  canLimit?: { message: string; timeoutMs: number };
  fields?: Map<string, DataFieldSummary>;
}

type Summary =
  | HostSummary
  | AssetSummary
  | { kind: 'tokens'; names: Set<string> }
  | { kind: 'strings'; locale: string | undefined; keys: Set<string> }
  | { kind: 'project'; locales: string[]; defaultLocale: string | undefined; themes: string[] }
  | { kind: 'data'; name: string | undefined; fields: Map<string, DataFieldSummary> };

/** Cross-document facts used by layer 3. */
export interface ProjectIndex {
  readonly docs: ReadonlyMap<DocId, DocKind>;
  readonly hosts: ReadonlyMap<DocId, HostSummary>;
  readonly assets: ReadonlyMap<DocId, AssetSummary>;
  /** Token names, or undefined without a tokens document. */
  readonly tokens: ReadonlySet<string> | undefined;
  /** String keys per locale. */
  readonly strings: ReadonlyMap<string, ReadonlySet<string>>;
  readonly project:
    { locales: string[]; defaultLocale: string | undefined; themes: string[] } | undefined;
  readonly dataSources: ReadonlyMap<string, Map<string, DataFieldSummary>>;
  /** Fingerprint per document, to detect whether a rebuild changed anything. */
  readonly fingerprints: ReadonlyMap<DocId, string>;
}

function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

function objectKeys(v: unknown): string[] {
  return isJsonObject(v) ? Object.keys(v) : [];
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

/** The time limits of a data document's CAN messages, by name. */
function canLimits(can: unknown): Map<string, number> {
  const out = new Map<string, number>();
  const messages = isJsonObject(can) && Array.isArray(can['messages']) ? can['messages'] : [];
  for (const m of messages) {
    if (!isJsonObject(m) || typeof m['name'] !== 'string') continue;
    if (typeof m['timeoutMs'] === 'number' && m['timeoutMs'] > 0)
      out.set(m['name'], m['timeoutMs']);
  }
  return out;
}

function summarizeDataFields(
  v: unknown,
  limits: ReadonlyMap<string, number>,
): Map<string, DataFieldSummary> {
  const out = new Map<string, DataFieldSummary>();
  if (!isJsonObject(v)) return out;
  for (const [name, f] of Object.entries(v)) {
    if (!isJsonObject(f)) continue;
    const s: DataFieldSummary = { kind: str(f['kind']) ?? '' };
    const type = str(f['type']);
    if (type !== undefined) s.type = type;
    if (f['writable'] === false) s.writable = false;
    const message = isJsonObject(f['can']) ? str(f['can']['message']) : undefined;
    const timeoutMs = message === undefined ? undefined : limits.get(message);
    if (message !== undefined && timeoutMs !== undefined) s.canLimit = { message, timeoutMs };
    if (s.kind === 'object') s.fields = summarizeDataFields(f['fields'], limits);
    out.set(name, s);
  }
  return out;
}

function summarizeParams(v: unknown): Map<string, ParamSummary> {
  const out = new Map<string, ParamSummary>();
  if (!isJsonObject(v)) return out;
  for (const [name, decl] of Object.entries(v)) {
    const d = isJsonObject(decl) ? decl : {};
    out.set(name, {
      type: str(d['type']),
      values: Array.isArray(d['values']) ? strings(d['values']) : undefined,
    });
  }
  return out;
}

function summarize(doc: Doc): Summary {
  const d = doc.data;
  switch (doc.kind) {
    case 'screen':
    case 'component':
    case 'scene3d': {
      const events = new Map<string, Set<string>>();
      if (Array.isArray(d['events'])) {
        for (const e of d['events']) {
          if (isJsonObject(e) && typeof e['name'] === 'string')
            events.set(e['name'], new Set(objectKeys(e['args'])));
        }
      }
      const groups = new Map<string, { states: Set<string>; auto: boolean }>();
      if (Array.isArray(d['stateGroups'])) {
        for (const g of d['stateGroups']) {
          if (!isJsonObject(g) || typeof g['name'] !== 'string') continue;
          const states = new Set<string>();
          if (Array.isArray(g['states']))
            for (const s of g['states'])
              if (isJsonObject(s) && typeof s['name'] === 'string') states.add(s['name']);
          groups.set(g['name'], { states, auto: Array.isArray(g['auto']) && g['auto'].length > 0 });
        }
      }
      const animations = new Set<string>();
      if (Array.isArray(d['animations'])) {
        for (const a of d['animations'])
          if (isJsonObject(a) && typeof a['name'] === 'string') animations.add(a['name']);
      }
      const nodes = new Map<string, NodeSummary>();
      const cameras = new Set<string>();
      const raises = new Set<string>();
      walkNodes(d, (node) => {
        for (const r of nodeRaises(node)) raises.add(r);
      });
      if (doc.kind !== 'screen') {
        walkNodes(d, (node) => {
          const id = str(node['id']);
          const type = str(node['type']);
          if (id === undefined || type === undefined) return;
          const s: NodeSummary = { type };
          const name = str(node['name']);
          if (name !== undefined) s.name = name;
          const ref = str(node['component']) ?? str(node['scene']) ?? str(node['template']);
          if (ref !== undefined) s.ref = ref;
          const props = node['props'];
          const asset = isJsonObject(props) ? str(props['asset']) : undefined;
          if (asset !== undefined) s.asset = asset;
          if (!nodes.has(id)) nodes.set(id, s);
          if (type === 'camera' && name !== undefined) cameras.add(name);
        });
      }
      return {
        kind: 'host',
        docKind: doc.kind,
        params: summarizeParams(d['params']),
        events,
        groups,
        animations,
        nodes,
        cameras,
        raises,
      };
    }
    case 'asset': {
      const stats = isJsonObject(d['stats']) ? d['stats'] : undefined;
      const set = (v: unknown): Set<string> | undefined =>
        Array.isArray(v) ? new Set(strings(v)) : undefined;
      return {
        kind: 'asset',
        assetKind: str(d['kind']),
        materials: set(stats?.['materials']),
        parts: set(stats?.['nodes']),
        clips: set(stats?.['clips']),
        columns: set(d['columns']),
      };
    }
    case 'tokens':
      return { kind: 'tokens', names: new Set(objectKeys(d['tokens'])) };
    case 'strings':
      return { kind: 'strings', locale: str(d['locale']), keys: new Set(objectKeys(d['strings'])) };
    case 'project':
      return {
        kind: 'project',
        locales: strings(d['locales']),
        defaultLocale: str(d['defaultLocale']),
        themes: strings(d['themes']),
      };
    case 'data':
      return {
        kind: 'data',
        name: str(d['name']),
        fields: summarizeDataFields(d['fields'], canLimits(d['can'])),
      };
  }
}

function fingerprintOf(s: Summary): string {
  return JSON.stringify(s, (_k, v: unknown) => {
    if (v instanceof Set) return [...(v as Set<unknown>)];
    if (v instanceof Map) return Object.fromEntries(v as Map<string, unknown>);
    return v;
  });
}

const summaryCache = new WeakMap<
  object,
  { kind: DocKind; summary: Summary; fingerprint: string }
>();

function summaryOf(doc: Doc): { summary: Summary; fingerprint: string } {
  const cached = summaryCache.get(doc.data);
  if (cached !== undefined && cached.kind === doc.kind) return cached;
  const summary = summarize(doc);
  const entry = { kind: doc.kind, summary, fingerprint: `${doc.kind}|${fingerprintOf(summary)}` };
  if (Object.isFrozen(doc.data)) summaryCache.set(doc.data, entry);
  return entry;
}

/**
 * Builds the index of a project. Returns `previous` itself when no document summary changed, so
 * results cached against it stay valid.
 */
export function buildIndex(docs: readonly Doc[], previous?: ProjectIndex): ProjectIndex {
  const entries = docs.map((doc) => ({ doc, ...summaryOf(doc) }));
  if (previous !== undefined && previous.fingerprints.size === entries.length) {
    let same = true;
    for (const e of entries) {
      if (previous.fingerprints.get(e.doc.id) !== e.fingerprint) {
        same = false;
        break;
      }
    }
    if (same) return previous;
  }
  const docKinds = new Map<DocId, DocKind>();
  const hosts = new Map<DocId, HostSummary>();
  const assets = new Map<DocId, AssetSummary>();
  const stringsByLocale = new Map<string, Set<string>>();
  const dataSources = new Map<string, Map<string, DataFieldSummary>>();
  const fingerprints = new Map<DocId, string>();
  let tokens: Set<string> | undefined;
  let project: ProjectIndex['project'];
  for (const { doc, summary, fingerprint } of entries) {
    docKinds.set(doc.id, doc.kind);
    fingerprints.set(doc.id, fingerprint);
    switch (summary.kind) {
      case 'host':
        hosts.set(doc.id, summary);
        break;
      case 'asset':
        assets.set(doc.id, summary);
        break;
      case 'tokens':
        tokens = summary.names;
        break;
      case 'strings':
        if (summary.locale !== undefined) stringsByLocale.set(summary.locale, summary.keys);
        break;
      case 'project':
        project = {
          locales: summary.locales,
          defaultLocale: summary.defaultLocale,
          themes: summary.themes,
        };
        break;
      case 'data':
        if (summary.name !== undefined && !dataSources.has(summary.name))
          dataSources.set(summary.name, summary.fields);
        break;
    }
  }
  return {
    docs: docKinds,
    hosts,
    assets,
    tokens,
    strings: stringsByLocale,
    project,
    dataSources,
    fingerprints,
  };
}

type ProblemDraft = Omit<Problem, 'path'> & { at: JsonPath };

/** Id of the innermost node that contains `path`. */
export function nodeIdAt(data: JsonObject, path: JsonPath): string | undefined {
  let found: string | undefined;
  let cur: unknown = data;
  for (const seg of path) {
    if (Array.isArray(cur)) cur = cur[Number(seg)];
    else if (isJsonObject(cur)) cur = cur[String(seg)];
    else break;
    if (
      isJsonObject(cur) &&
      typeof cur['id'] === 'string' &&
      cur['id'].startsWith('n_') &&
      typeof cur['type'] === 'string'
    ) {
      found = cur['id'];
    }
  }
  return found;
}

/** A node as layer 3 sees it: in this document (full) or in a placed document (summary). */
interface ResolvedNode {
  type: string;
  ref?: string | undefined;
  asset?: string | undefined;
}

const HOSTING_TYPES = new Set(['instance', 'viewport3d']);

class Checker {
  readonly problems: ProblemDraft[] = [];
  private readonly nodes;
  private readonly own: HostSummary | undefined;

  constructor(
    private readonly doc: Doc,
    private readonly index: ProjectIndex,
  ) {
    this.nodes = nodeIndex(doc.data);
    this.own =
      index.hosts.get(doc.id) ??
      (isHostKind(doc.kind) ? (summarize(doc) as HostSummary) : undefined);
  }

  add(severity: 'error' | 'warning', code: string, message: string, at: JsonPath): void {
    this.problems.push({ severity, code, message, docId: this.doc.id, at });
  }

  // ---- shared checks -------------------------------------------------------------------------

  docRef(id: string, kind: string | undefined, at: JsonPath): HostSummary | undefined {
    const actual = this.index.docs.get(id);
    if (actual === undefined) {
      this.add('error', C.unknownDoc, `No ${kind ?? 'document'} with id "${id}"`, at);
      return undefined;
    }
    if (kind !== undefined && actual !== kind) {
      this.add('error', C.wrongDocKind, `"${id}" is a ${actual}, not a ${kind}`, at);
      return undefined;
    }
    return this.index.hosts.get(id);
  }

  assetRef(id: string, assetKind: string | undefined, at: JsonPath): AssetSummary | undefined {
    const asset = this.index.assets.get(id);
    if (asset === undefined) {
      this.add('error', C.unknownAsset, `No asset with id "${id}"`, at);
      return undefined;
    }
    if (assetKind !== undefined && asset.assetKind !== assetKind) {
      this.add(
        'error',
        C.assetKindMismatch,
        `Asset "${id}" is a ${asset.assetKind ?? 'unknown'} asset, not ${assetKind}`,
        at,
      );
    }
    return asset;
  }

  token(name: string, at: JsonPath): void {
    if (this.index.tokens?.has(name) !== true)
      this.add('error', C.unknownToken, `Unknown token "${name}"`, at);
  }

  stringKey(key: string, at: JsonPath): void {
    const project = this.index.project;
    if (project === undefined || project.defaultLocale === undefined) return;
    const def = project.defaultLocale;
    if (this.index.strings.get(def)?.has(key) !== true) {
      this.add(
        'error',
        C.unknownStringKey,
        `Translation key "${key}" is missing in the default locale ${def}`,
        at,
      );
      return;
    }
    for (const locale of project.locales) {
      if (locale === def) continue;
      const keys = this.index.strings.get(locale);
      if (keys !== undefined && !keys.has(key)) {
        this.add(
          'warning',
          C.missingTranslation,
          `Translation key "${key}" is missing in ${locale}`,
          at,
        );
      }
    }
  }

  dataPath(path: string, at: JsonPath): void {
    const segs = path.split('.');
    const source = segs[1] === undefined ? undefined : this.index.dataSources.get(segs[1]);
    if (segs[0] !== 'data' || source === undefined) {
      this.add('error', C.unknownDataPath, `No data source "${segs[1] ?? ''}" for "${path}"`, at);
      return;
    }
    let fields: Map<string, DataFieldSummary> | undefined = source;
    for (let i = 2; i < segs.length; i++) {
      const f: DataFieldSummary | undefined = fields?.get(segs[i] ?? '');
      if (f === undefined) {
        this.add(
          'error',
          C.unknownDataPath,
          `Unknown data field "${segs.slice(0, i + 1).join('.')}"`,
          at,
        );
        return;
      }
      if (f.kind === 'object') {
        fields = f.fields;
        continue;
      }
      if (f.kind === 'value' && (f.type === 'list' || f.type === 'object')) return;
      if (i < segs.length - 1) {
        this.add(
          'error',
          C.unknownDataPath,
          `"${segs.slice(0, i + 1).join('.')}" has no fields`,
          at,
        );
      }
      return;
    }
  }

  /** Deep walk: `$token` and `$t` anywhere in the document. */
  valueKinds(value: unknown, at: (string | number)[]): void {
    if (Array.isArray(value)) {
      value.forEach((v, i) => this.valueKinds(v, [...at, i]));
      return;
    }
    if (!isJsonObject(value)) return;
    const token = value['$token'];
    if (typeof token === 'string') this.token(token, [...at, '$token']);
    const t = value['$t'];
    if (typeof t === 'string') this.stringKey(t, [...at, '$t']);
    for (const [k, v] of Object.entries(value))
      if (typeof v === 'object' && v !== null) this.valueKinds(v, [...at, k]);
  }

  // ---- host documents ------------------------------------------------------------------------

  /** Resolves a node path (`n_a` or `n_inst/n_inner`, 03 § 3.3). Reports and returns undefined on failure. */
  nodePath(path: string, at: JsonPath): ResolvedNode | undefined {
    const segs = path.split('/');
    const first = this.nodes.get(segs[0] ?? '');
    if (first === undefined) {
      this.add('error', C.unknownNode, `No node "${segs[0] ?? ''}" in this document`, at);
      return undefined;
    }
    const props = first.node['props'];
    let cur: ResolvedNode = {
      type: str(first.node['type']) ?? '',
      ref: str(first.node['component']) ?? str(first.node['scene']) ?? str(first.node['template']),
      asset: isJsonObject(props) ? str(props['asset']) : undefined,
    };
    for (let i = 1; i < segs.length; i++) {
      if (!HOSTING_TYPES.has(cur.type)) {
        this.add('error', C.wrongNodeType, `Cannot reach into a ${cur.type} node in "${path}"`, at);
        return undefined;
      }
      const host = cur.ref === undefined ? undefined : this.index.hosts.get(cur.ref);
      if (host === undefined) return undefined;
      const inner = host.nodes.get(segs[i] ?? '');
      if (inner === undefined) {
        this.add(
          'error',
          C.unknownNode,
          `No node "${segs[i] ?? ''}" in ${cur.ref ?? ''} for "${path}"`,
          at,
        );
        return undefined;
      }
      cur = inner;
    }
    return cur;
  }

  /** A prop that names a node of the document by id, like `guide` (02 § 2.6.1). */
  nodeRef(id: string, types: readonly string[], at: JsonPath): void {
    const node = this.nodes.get(id);
    if (node === undefined) {
      this.add('error', C.unknownNode, `No node "${id}" in this document`, at);
      return;
    }
    const type = str(node.node['type']) ?? '';
    if (types.includes(type)) return;
    this.add(
      'error',
      C.wrongNodeType,
      `"${str(node.node['name']) ?? id}" is a ${type}; a guide is a ${types.join(', ')}`,
      at,
    );
  }

  /** Summary of the document a node places (instance/viewport3d), reporting wrong node types. */
  placed(node: ResolvedNode, what: string, at: JsonPath): HostSummary | undefined {
    if (!HOSTING_TYPES.has(node.type)) {
      this.add(
        'error',
        C.wrongNodeType,
        `${what} needs an instance or viewport3d node, not ${node.type}`,
        at,
      );
      return undefined;
    }
    return node.ref === undefined ? undefined : this.index.hosts.get(node.ref);
  }

  /** Material/part override key against the model asset's stats. */
  keyed(node: ResolvedNode, prop: string, at: JsonPath): void {
    if (node.type !== 'model' || node.asset === undefined) return;
    const asset = this.index.assets.get(node.asset);
    if (asset === undefined) return;
    const last = prop.lastIndexOf('.');
    if (prop.startsWith('material.')) {
      const name = prop.slice('material.'.length, last);
      if (asset.materials !== undefined && !asset.materials.has(name)) {
        this.add('error', C.unknownMaterial, `Asset "${node.asset}" has no material "${name}"`, at);
      }
    } else if (prop.startsWith('part.')) {
      const name = prop.slice('part.'.length, last);
      if (asset.parts !== undefined && !asset.parts.has(name)) {
        this.add('error', C.unknownPart, `Asset "${node.asset}" has no node "${name}"`, at);
      }
    }
  }

  propName(node: ResolvedNode, prop: string, at: JsonPath): void {
    if (!typeInfo(node.type).known) return;
    const d = propDef(node.type, prop);
    if (d === undefined) {
      this.add('warning', C.unknownProp, `Unknown prop "${prop}" for node type "${node.type}"`, at);
      return;
    }
    if (d.source === 'keyed') this.keyed(node, prop, at);
  }

  params(host: HostSummary | undefined, value: unknown, at: JsonPath): void {
    if (host === undefined || !isJsonObject(value)) return;
    for (const key of Object.keys(value)) {
      if (!host.params.has(key))
        this.add('error', C.unknownParam, `Unknown param "${key}"`, [...at, key]);
    }
  }

  checkNode(node: JsonObject, at: JsonPath): void {
    const type = str(node['type']);
    if (type === undefined) return;
    const info = typeInfo(type);
    let placedDoc: HostSummary | undefined;
    for (const [field, f] of info.fields) {
      const v = node[field];
      if (f.docKind !== undefined && typeof v === 'string')
        placedDoc = this.docRef(v, f.docKind, [...at, field]);
    }
    if (type === 'instance' || type === 'viewport3d')
      this.params(placedDoc, node['params'], [...at, 'params']);
    if (type === 'repeater') this.params(placedDoc, node['itemParams'], [...at, 'itemParams']);
    const props = node['props'];
    const self: ResolvedNode = {
      type,
      asset: isJsonObject(props) ? str(props['asset']) : undefined,
    };
    if (isJsonObject(props)) {
      for (const [k, v] of Object.entries(props)) {
        const d = propDef(type, k);
        if (d === undefined) continue;
        const pat = [...at, 'props', k];
        if (d.type === 'assetRef' && typeof v === 'string') this.assetRef(v, d.assetKind, pat);
        else if (d.type === 'docRef' && typeof v === 'string') this.docRef(v, d.docKind, pat);
        else if (d.nodeTypes !== undefined && typeof v === 'string')
          this.nodeRef(v, d.nodeTypes, pat);
        if (d.source === 'keyed') this.keyed(self, k, pat);
      }
      const camera = props['camera'];
      if (
        type === 'viewport3d' &&
        typeof camera === 'string' &&
        camera !== '' &&
        placedDoc !== undefined
      ) {
        if (!placedDoc.cameras.has(camera)) {
          this.add('error', C.unknownCamera, `Scene has no camera named "${camera}"`, [
            ...at,
            'props',
            'camera',
          ]);
        }
      }
    }
    if (type === 'viewport3d' && placedDoc?.docKind === 'scene3d' && placedDoc.cameras.size === 0) {
      const camera = isJsonObject(props) ? props['camera'] : undefined;
      if (camera === undefined || camera === '') {
        this.add(
          'warning',
          C.noCamera,
          `Scene "${String(node['scene'])}" has no camera, so this viewport has no view (add a camera to the scene)`,
          [...at, 'scene'],
        );
      }
    }
    this.triggers(node['triggers'], [...at, 'triggers']);
  }

  triggers(list: unknown, at: JsonPath): void {
    if (!Array.isArray(list)) return;
    list.forEach((t, i) => {
      if (!isJsonObject(t)) return;
      const tat = [...at, i];
      const on = str(t['on']);
      const path = str(t['path']);
      if (on === 'dataChanged' && path !== undefined) this.dataPath(path, [...tat, 'path']);
      const group = str(t['group']);
      if ((on === 'stateEntered' || on === 'stateExited') && group !== undefined) {
        this.stateRef(this.own, group, str(t['state']), tat);
      }
      this.actions(t['do'], [...tat, 'do']);
    });
  }

  stateRef(
    host: HostSummary | undefined,
    group: string,
    state: string | undefined,
    at: JsonPath,
  ): void {
    if (host === undefined) return;
    const g = host.groups.get(group);
    if (g === undefined) {
      this.add('error', C.unknownStateGroup, `No state group "${group}"`, [...at, 'group']);
      return;
    }
    if (state !== undefined && !g.states.has(state)) {
      this.add('error', C.unknownState, `State group "${group}" has no state "${state}"`, [
        ...at,
        'state',
      ]);
    }
  }

  /** Host document addressed by an action's optional `target`. */
  targetDoc(action: JsonObject, at: JsonPath): HostSummary | undefined {
    const target = str(action['target']);
    if (target === undefined) return this.own;
    const node = this.nodePath(target, [...at, 'target']);
    return node === undefined
      ? undefined
      : this.placed(node, `"${str(action['action']) ?? ''}" target`, [...at, 'target']);
  }

  host(host: unknown, at: JsonPath): void {
    if (typeof host !== 'string' || host === 'root') return;
    const node = this.nodePath(host, at);
    if (node !== undefined && node.type !== 'navigator') {
      this.add(
        'error',
        C.wrongNodeType,
        `Navigator host must be a navigator node, not ${node.type}`,
        at,
      );
    }
  }

  actions(list: unknown, at: JsonPath): void {
    if (!Array.isArray(list)) return;
    list.forEach((a, i) => {
      if (isJsonObject(a)) this.action(a, [...at, i]);
    });
  }

  action(a: JsonObject, at: JsonPath): void {
    switch (a['action']) {
      case 'setState':
      case 'cycleState': {
        const doc = this.targetDoc(a, at);
        const group = str(a['group']);
        if (group !== undefined)
          this.stateRef(doc, group, a['action'] === 'setState' ? str(a['state']) : undefined, at);
        break;
      }
      case 'setProperty':
      case 'resetProperty': {
        const target = str(a['target']);
        const prop = str(a['prop']);
        const node = target === undefined ? undefined : this.nodePath(target, [...at, 'target']);
        if (node !== undefined && prop !== undefined) this.propName(node, prop, [...at, 'prop']);
        break;
      }
      case 'setData': {
        const path = str(a['path']);
        if (path !== undefined) this.dataPath(path, [...at, 'path']);
        break;
      }
      case 'navigate': {
        const to = str(a['to']);
        const screen = to === undefined ? undefined : this.docRef(to, 'screen', [...at, 'to']);
        this.params(screen, a['params'], [...at, 'params']);
        this.host(a['host'], [...at, 'host']);
        break;
      }
      case 'back':
        this.host(a['host'], [...at, 'host']);
        break;
      case 'openOverlay': {
        const component = str(a['component']);
        const doc =
          component === undefined
            ? undefined
            : this.docRef(component, 'component', [...at, 'component']);
        this.params(doc, a['params'], [...at, 'params']);
        break;
      }
      case 'playAnimation':
      case 'stopAnimation':
      case 'pauseAnimation':
      case 'resumeAnimation':
        // The animation name is checked with the anim.* codes (animation-checks.ts).
        this.targetDoc(a, at);
        break;
      case 'playClip':
      case 'stopClip': {
        const target = str(a['target']);
        const node = target === undefined ? undefined : this.nodePath(target, [...at, 'target']);
        if (node === undefined) break;
        if (node.type !== 'model') {
          this.add(
            'error',
            C.wrongNodeType,
            `"${String(a['action'])}" needs a model node, not ${node.type}`,
            [...at, 'target'],
          );
          break;
        }
        const clip = str(a['clip']);
        const asset = node.asset === undefined ? undefined : this.index.assets.get(node.asset);
        if (clip !== undefined && asset?.clips !== undefined && !asset.clips.has(clip)) {
          this.add('error', C.unknownClip, `Asset "${node.asset ?? ''}" has no clip "${clip}"`, [
            ...at,
            'clip',
          ]);
        }
        break;
      }
      case 'emit': {
        const event = str(a['event']);
        if (event === undefined) break;
        const decl = this.own?.events.get(event);
        if (decl === undefined) {
          this.add('error', C.unknownEvent, `This document declares no event "${event}"`, [
            ...at,
            'event',
          ]);
          break;
        }
        const args = a['args'];
        if (isJsonObject(args)) {
          for (const k of Object.keys(args)) {
            if (!decl.has(k))
              this.add('error', C.unknownEventArg, `Event "${event}" has no arg "${k}"`, [
                ...at,
                'args',
                k,
              ]);
          }
        }
        break;
      }
      case 'focus': {
        const target = str(a['target']);
        if (target !== undefined) this.nodePath(target, [...at, 'target']);
        break;
      }
      case 'if':
        this.actions(a['then'], [...at, 'then']);
        this.actions(a['else'], [...at, 'else']);
        break;
      default:
        break;
    }
  }

  checkHostDoc(): void {
    const d = this.doc.data;
    walkNodes(d, (node, loc) => this.checkNode(node, loc.path));
    if (Array.isArray(d['stateGroups'])) {
      d['stateGroups'].forEach((g, gi) => {
        if (!isJsonObject(g) || !Array.isArray(g['states'])) return;
        g['states'].forEach((s, si) => {
          if (!isJsonObject(s) || !Array.isArray(s['overrides'])) return;
          s['overrides'].forEach((o, oi) => {
            if (isJsonObject(o))
              this.override(o, ['stateGroups', gi, 'states', si, 'overrides', oi]);
          });
        });
      });
    }
    if (Array.isArray(d['animations'])) {
      d['animations'].forEach((an, ai) => {
        if (!isJsonObject(an) || !Array.isArray(an['tracks'])) return;
        an['tracks'].forEach((t, ti) => {
          if (!isJsonObject(t)) return;
          // Unknown targets and props have anim.* codes (animation-checks.ts); keyed props
          // (`material.*`, `part.*`) are checked against the model asset here.
          const target = this.nodes.get(str(t['target']) ?? '')?.node;
          const type = str(target?.['type']);
          const prop = str(t['prop']);
          if (target === undefined || type === undefined || prop === undefined) return;
          if (propDef(type, prop)?.source !== 'keyed') return;
          const props = target['props'];
          const node: ResolvedNode = {
            type,
            asset: isJsonObject(props) ? str(props['asset']) : undefined,
          };
          this.keyed(node, prop, ['animations', ai, 'tracks', ti, 'prop']);
        });
      });
    }
    this.triggers(d['triggers'], ['triggers']);
    this.valueKinds(d, []);
  }

  override(o: JsonObject, at: JsonPath): void {
    const target = str(o['target']);
    if (target === undefined) return;
    const node = this.nodePath(target, [...at, 'target']);
    if (node === undefined) return;
    const param = str(o['param']);
    if (param !== undefined) {
      const host = this.placed(node, 'A param override', [...at, 'target']);
      if (host !== undefined && !host.params.has(param)) {
        this.add('error', C.unknownParam, `Unknown param "${param}"`, [...at, 'param']);
      }
    }
    const prop = str(o['prop']);
    if (prop !== undefined) this.propName(node, prop, [...at, 'prop']);
  }

  // ---- other kinds ---------------------------------------------------------------------------

  checkProject(): void {
    const d = this.doc.data;
    const start = str(d['startScreen']);
    if (start !== undefined) this.docRef(start, 'screen', ['startScreen']);
    const locales = strings(d['locales']);
    const def = str(d['defaultLocale']);
    if (def !== undefined && !locales.includes(def)) {
      this.add('error', C.unknownLocale, `Default locale "${def}" is not in locales`, [
        'defaultLocale',
      ]);
    }
    const themes = strings(d['themes']);
    const theme = str(d['defaultTheme']);
    if (theme !== undefined && !themes.includes(theme)) {
      this.add('error', C.unknownTheme, `Default theme "${theme}" is not in themes`, [
        'defaultTheme',
      ]);
    }
    const active = str(d['activeDeviceProfile']);
    const profiles = Array.isArray(d['deviceProfiles'])
      ? d['deviceProfiles'].map((p) => (isJsonObject(p) ? str(p['id']) : undefined))
      : [];
    if (active !== undefined && !profiles.includes(active)) {
      this.add('error', C.unknownDeviceProfile, `No device profile "${active}"`, [
        'activeDeviceProfile',
      ]);
    }
    locales.forEach((locale, i) => {
      if (!this.index.strings.has(locale)) {
        const isDefault = locale === def;
        this.add(
          isDefault ? 'error' : 'warning',
          C.missingStrings,
          `No strings document for locale ${locale} (locales/${locale}.strings.json)`,
          ['locales', i],
        );
      }
    });
  }

  checkTokens(): void {
    const tokens = this.doc.data['tokens'];
    const themes = this.index.project?.themes;
    if (isJsonObject(tokens)) {
      for (const [name, t] of Object.entries(tokens)) {
        if (!isJsonObject(t)) continue;
        const at = ['tokens', name];
        if (t['type'] === 'assetRef') {
          if (typeof t['value'] === 'string')
            this.assetRef(t['value'], undefined, [...at, 'value']);
          if (isJsonObject(t['values'])) {
            for (const [k, v] of Object.entries(t['values']))
              if (typeof v === 'string') this.assetRef(v, undefined, [...at, 'values', k]);
          }
        }
        if (themes !== undefined && isJsonObject(t['values'])) {
          for (const k of Object.keys(t['values'])) {
            if (!themes.includes(k))
              this.add('warning', C.unknownTheme, `Theme "${k}" is not declared in the project`, [
                ...at,
                'values',
                k,
              ]);
          }
        }
      }
    }
    this.valueKinds(this.doc.data, []);
  }

  checkStrings(): void {
    const locale = str(this.doc.data['locale']);
    const locales = this.index.project?.locales;
    if (locale !== undefined && locales !== undefined && !locales.includes(locale)) {
      this.add('warning', C.unknownLocale, `Locale ${locale} is not listed in the project`, [
        'locale',
      ]);
    }
  }

  checkData(): void {
    const visit = (fields: unknown, at: (string | number)[]): void => {
      if (!isJsonObject(fields)) return;
      for (const [name, f] of Object.entries(fields)) {
        if (!isJsonObject(f)) continue;
        const fat = [...at, name];
        if (f['kind'] === 'object') visit(f['fields'], [...fat, 'fields']);
        if (f['kind'] !== 'sequence') continue;
        const source = str(f['source']);
        const asset =
          source === undefined ? undefined : this.assetRef(source, 'data', [...fat, 'source']);
        for (const key of ['column', 'timeColumn']) {
          const col = str(f[key]);
          if (col !== undefined && asset?.columns !== undefined && !asset.columns.has(col)) {
            this.add('error', C.unknownColumn, `Asset "${source ?? ''}" has no column "${col}"`, [
              ...fat,
              key,
            ]);
          }
        }
      }
    };
    visit(this.doc.data['fields'], ['fields']);
  }
}

function isHostKind(kind: DocKind): boolean {
  return kind === 'screen' || kind === 'component' || kind === 'scene3d';
}

/** Layer-3 problems of one document (without `file`), in discovery order. */
export function checkReferences(doc: Doc, index: ProjectIndex): Problem[] {
  const checker = new Checker(doc, index);
  switch (doc.kind) {
    case 'screen':
    case 'component':
    case 'scene3d':
      checker.checkHostDoc();
      break;
    case 'project':
      checker.checkProject();
      break;
    case 'tokens':
      checker.checkTokens();
      break;
    case 'strings':
      checker.checkStrings();
      break;
    case 'data':
      checker.checkData();
      break;
    case 'asset':
      break;
  }
  return checker.problems.map(({ at, ...rest }) => {
    const p: Problem = { ...rest, path: toPointer(at) };
    const nodeId = nodeIdAt(doc.data, at);
    if (nodeId !== undefined) p.nodeId = nodeId;
    return p;
  });
}
