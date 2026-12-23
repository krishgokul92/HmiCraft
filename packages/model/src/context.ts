/**
 * Project-wide facts for validation layers 4 and 5 (04 § 4.6) and the lint rules (07 § 7.9):
 * token resolution per theme, the active device profile, the component placement graph, what is
 * used, and the static types of the data tree for expression checking.
 *
 * Host documents contribute only their *facts* (placements, models, used ids), cached per
 * immutable data object and fingerprinted; other documents contribute their data. A context is
 * reused as long as the layer-3 index, every host document's facts and every other document's
 * data are unchanged, so per-document results cached against it stay valid (validate.ts).
 */
import type { ExprType } from '@hmicraft/expr';
import { isJsonObject } from './json';
import { walkActions } from './logic-walk';
import type { ProjectIndex } from './references';
import { SHADOW_MAP_TEXEL_BYTES, shadowMapSide, textureBytes } from './textures';
import { walkNodes } from './tree';
import type { Doc, DocId, JsonObject, JsonValue } from './types';

/** A document placed by a node of a host document. */
export interface Placement {
  /**
   * `component` for instance/repeater nodes, `scene` for viewport3d nodes, `navigator` for page
   * hosts (`ref` = the literal `initialScreen`).
   */
  kind: 'component' | 'scene' | 'navigator';
  ref: string;
  /** False when the node or an ancestor has a literal `visible: false`. */
  visible: boolean;
  /** Id of the placing node. */
  nodeId: string;
  /** Set on `component` placements by a repeater (its items cannot be addressed by node paths). */
  repeater?: true;
}

/** A `navigate` action with a literal `to` (03 § 3.3). */
export interface Navigation {
  to: string;
  /** The literal `host`: a node path, `root`, or null when omitted (the current navigator). */
  host: string | null;
}

/** A param that a binding gives to a placed component or scene, when it reads data or a param. */
export interface GivenParam {
  /** The component or scene. */
  host: DocId;
  param: string;
  source: string;
  fallback?: JsonValue;
}

/** What a document uses, for the "unused" lint rules. */
export interface UsageFacts {
  assets: string[];
  components: string[];
  dataNames: string[];
  fonts: string[];
}

/** Facts of one document that other documents' results depend on. */
export interface DocFacts {
  /** The document `name`, for messages. */
  name: string | undefined;
  placements: Placement[];
  /** Asset ids of `model` nodes (3D scenes). */
  models: string[];
  /**
   * 3D scenes: the side (texels) of the shadow map of the first directional light with a literal
   * `castShadow: true` that is not hidden by a literal `visible: false` (05 § 5.12, P1: one per
   * scene), or 0.
   */
  shadowMap: number;
  /** `navigate` actions with a literal target, for the screens a navigator node can show. */
  navigations: Navigation[];
  /** Bindings of params, for the values that can be missing in a component (no-value.ts). */
  given: GivenParam[];
  /** Names of the tokens the document uses (`$token`), sorted. */
  tokens: string[];
  usage: UsageFacts;
}

const ASSET_ID_RE = /^ast_[A-Za-z0-9]{1,32}$/;
const COMPONENT_ID_RE = /^cmp_[A-Za-z0-9]{1,32}$/;
/** An id as a text inside an expression: `param.kind == 'van' ? 'ast_van' : 'ast_car'`. */
const QUOTED_ID_RE = /['"]((?:ast|cmp)_[A-Za-z0-9]{1,32})['"]/g;
/** An expression that reads the data tree or a param. */
export const READS_VALUES = /(?<![\w.$])(?:data|param)\b/;
const DATA_NAME_RE = /(?<![A-Za-z0-9_.$])data\s*\.\s*([A-Za-z_][A-Za-z0-9_]*)/g;

function str(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

function sorted(set: Set<string>): string[] {
  return [...set].sort();
}

/** Every string leaf of a value with the key it is stored under. */
function eachString(value: unknown, fn: (s: string, key: string) => void, key = ''): void {
  if (typeof value === 'string') fn(value, key);
  else if (Array.isArray(value)) for (const v of value) eachString(v, fn, key);
  else if (isJsonObject(value)) for (const [k, v] of Object.entries(value)) eachString(v, fn, k);
}

function computeFacts(doc: Doc): DocFacts {
  const assets = new Set<string>();
  const components = new Set<string>();
  const dataNames = new Set<string>();
  const fonts = new Set<string>();
  const tokens = new Set<string>();
  const ownId = str(doc.data['id']);
  eachString(doc.data, (s, key) => {
    if (key === '$token') tokens.add(s);
    if (s === ownId) return;
    if (ASSET_ID_RE.test(s)) assets.add(s);
    else if (COMPONENT_ID_RE.test(s)) components.add(s);
    else if (key === '$bind' && /(?:ast|cmp)_/.test(s))
      for (const m of s.matchAll(QUOTED_ID_RE))
        (m[1]!.startsWith('ast_') ? assets : components).add(m[1]!);
    if (key === 'fontFamily') fonts.add(s);
    if (s.includes('data')) for (const m of s.matchAll(DATA_NAME_RE)) dataNames.add(m[1] ?? '');
  });
  if (doc.kind === 'tokens') {
    const tokens = doc.data['tokens'];
    if (isJsonObject(tokens)) {
      for (const t of Object.values(tokens)) {
        if (!isJsonObject(t) || t['type'] !== 'string') continue;
        eachString(t['value'], (s) => fonts.add(s));
        eachString(t['values'], (s) => fonts.add(s));
      }
    }
  }
  if (doc.kind === 'project') {
    const settings = doc.data['settings'];
    if (isJsonObject(settings)) eachString(settings['fontFallback'], (s) => fonts.add(s));
  }
  const placements: Placement[] = [];
  const given: GivenParam[] = [];
  const models: string[] = [];
  let shadowMap = 0;
  const navigations: Navigation[] = [];
  if (doc.kind === 'screen' || doc.kind === 'component' || doc.kind === 'scene3d') {
    const hidden = new Set<JsonObject>();
    walkNodes(doc.data, (node, loc) => {
      const props = isJsonObject(node['props']) ? node['props'] : undefined;
      const visible =
        props?.['visible'] !== false && (loc.parent === undefined || !hidden.has(loc.parent));
      if (!visible) hidden.add(node);
      const nodeId = str(node['id']) ?? '';
      const component = str(node['component']) ?? str(node['template']);
      if (component !== undefined && node['type'] === 'instance')
        placements.push({ kind: 'component', ref: component, visible, nodeId });
      if (component !== undefined && node['type'] === 'repeater')
        placements.push({ kind: 'component', ref: component, visible, nodeId, repeater: true });
      const scene = str(node['scene']);
      if (scene !== undefined && node['type'] === 'viewport3d')
        placements.push({ kind: 'scene', ref: scene, visible, nodeId });
      const host = component ?? scene;
      const params = node[node['type'] === 'repeater' ? 'itemParams' : 'params'];
      if (host !== undefined && isJsonObject(params))
        for (const [param, v] of Object.entries(params)) {
          const source = isJsonObject(v) ? v['$bind'] : undefined;
          if (!isJsonObject(v) || typeof source !== 'string' || !READS_VALUES.test(source))
            continue;
          const g: GivenParam = { host, param, source };
          if (v['fallback'] !== undefined) g.fallback = v['fallback'];
          given.push(g);
        }
      const initial = str(props?.['initialScreen']);
      if (initial !== undefined && node['type'] === 'navigator')
        placements.push({ kind: 'navigator', ref: initial, visible, nodeId });
      const asset = str(props?.['asset']);
      if (node['type'] === 'model' && asset !== undefined) models.push(asset);
      if (
        doc.kind === 'scene3d' &&
        shadowMap === 0 &&
        visible &&
        node['type'] === 'light' &&
        (props?.['kind'] ?? 'directional') === 'directional' &&
        props?.['castShadow'] === true
      ) {
        shadowMap = shadowMapSide(props['shadowMapSize']);
      }
    });
    walkActions(doc.data, (a) => {
      const to = a['to'];
      const host = a['host'];
      if (a['action'] !== 'navigate' || typeof to !== 'string') return;
      if (host === undefined) navigations.push({ to, host: null });
      else if (typeof host === 'string') navigations.push({ to, host });
    });
  }
  return {
    name: str(doc.data['name']),
    placements,
    models,
    shadowMap,
    navigations,
    given,
    tokens: sorted(tokens),
    usage: {
      assets: sorted(assets),
      components: sorted(components),
      dataNames: sorted(dataNames),
      fonts: sorted(fonts),
    },
  };
}

const factsCache = new WeakMap<object, { facts: DocFacts; fingerprint: string }>();

/** Facts of a document, cached per immutable data object. */
export function factsOf(doc: Doc): { facts: DocFacts; fingerprint: string } {
  const cached = factsCache.get(doc.data);
  if (cached !== undefined) return cached;
  const facts = computeFacts(doc);
  const entry = { facts, fingerprint: JSON.stringify(facts) };
  if (Object.isFrozen(doc.data)) factsCache.set(doc.data, entry);
  return entry;
}

function isHost(doc: Doc): boolean {
  return doc.kind === 'screen' || doc.kind === 'component' || doc.kind === 'scene3d';
}

/** A resolved token value (02 § 2.10) and the token that finally holds it. */
export interface ResolvedToken {
  value: JsonValue;
  type: string | undefined;
}

/**
 * Budget totals of one host document (07 § 7.9), counted as if it were the screen on the root
 * navigator: its own nodes, the components it places (recursively, each repeater once), the
 * scenes of its viewports, and for each navigator node the worst of the screens it can show.
 */
export interface Budget {
  /** Triangles of the scenes of the visible viewport3d nodes. */
  triangles: number;
  /** viewport3d nodes that can be visible at once. */
  viewports: number;
  /** Assets whose textures can be in memory at once (sorted; any kind, fonts and data included). */
  assets: readonly string[];
  /**
   * Estimated texture bytes: `textureBytes` of each asset meta in `assets`, plus
   * `shadowMapBytes`.
   */
  textureBytes: number;
  /**
   * Shadow maps of the scenes of the visible viewport3d nodes (P1, 05 § 5.12): one per scene
   * instance with a shadow-casting light, side² × `SHADOW_MAP_TEXEL_BYTES` (a 32-bit depth texel
   * and the RGBA8 color texel of a WebGL render target).
   */
  shadowMapBytes: number;
}

/** Project-wide facts for layers 4 and 5. Create with `buildContext`. */
export class ProjectContext {
  readonly project: JsonObject | undefined;
  readonly tokens: JsonObject | undefined;
  /** Strings documents by locale. */
  readonly strings: ReadonlyMap<string, Doc>;
  readonly assets: ReadonlyMap<DocId, JsonObject>;
  readonly dataDocs: readonly Doc[];
  readonly facts: ReadonlyMap<DocId, DocFacts>;
  private readonly kinds: ReadonlyMap<DocId, Doc['kind']>;
  private memo = new Map<string, unknown>();

  constructor(
    readonly index: ProjectIndex,
    docs: readonly Doc[],
    /** Keys that decide whether a rebuilt context equals this one. */
    readonly keys: readonly unknown[],
  ) {
    let project: JsonObject | undefined;
    let tokens: JsonObject | undefined;
    const strings = new Map<string, Doc>();
    const assets = new Map<DocId, JsonObject>();
    const dataDocs: Doc[] = [];
    const facts = new Map<DocId, DocFacts>();
    const kinds = new Map<DocId, Doc['kind']>();
    for (const doc of docs) {
      kinds.set(doc.id, doc.kind);
      if (doc.kind !== 'asset' && doc.kind !== 'strings') facts.set(doc.id, factsOf(doc).facts);
      switch (doc.kind) {
        case 'project':
          project ??= doc.data;
          break;
        case 'tokens':
          tokens ??= doc.data;
          break;
        case 'strings': {
          const locale = str(doc.data['locale']);
          if (locale !== undefined && !strings.has(locale)) strings.set(locale, doc);
          break;
        }
        case 'asset':
          assets.set(doc.id, doc.data);
          break;
        case 'data':
          dataDocs.push(doc);
          break;
        default:
          break;
      }
    }
    this.project = project;
    this.tokens = tokens;
    this.strings = strings;
    this.assets = assets;
    this.dataDocs = dataDocs;
    this.facts = facts;
    this.kinds = kinds;
  }

  private cached<T>(key: string, fn: () => T): T {
    if (this.memo.has(key)) return this.memo.get(key) as T;
    const v = fn();
    this.memo.set(key, v);
    return v;
  }

  /** Themes declared by the project. */
  get themes(): readonly string[] {
    return this.cached('themes', () => {
      const t = this.project?.['themes'];
      return Array.isArray(t) ? t.filter((x): x is string => typeof x === 'string') : [];
    });
  }

  /** Locales declared by the project. */
  get locales(): readonly string[] {
    return this.cached('locales', () => {
      const l = this.project?.['locales'];
      return Array.isArray(l) ? l.filter((x): x is string => typeof x === 'string') : [];
    });
  }

  get defaultLocale(): string | undefined {
    return str(this.project?.['defaultLocale']);
  }

  /**
   * The active device profile (02 § 2.15): `activeDeviceProfile`, or the first profile when it
   * is absent (props.json `project.activeDeviceProfile`: null = the first device profile).
   * Undefined when the project names a profile that does not exist (layer 3 reports it).
   */
  get activeProfile(): JsonObject | undefined {
    return this.cached('profile', () => {
      const profiles = this.project?.['deviceProfiles'];
      const list = Array.isArray(profiles) ? profiles.filter(isJsonObject) : [];
      const active = str(this.project?.['activeDeviceProfile']);
      return active === undefined ? list[0] : list.find((p) => p['id'] === active);
    });
  }

  /** Index of the active profile in `deviceProfiles`, for problem paths. */
  get activeProfileIndex(): number {
    const profiles = this.project?.['deviceProfiles'];
    const p = this.activeProfile;
    return Array.isArray(profiles) && p !== undefined ? profiles.indexOf(p) : -1;
  }

  /** Display name of a document (its `name`), else its id. */
  nameOf(id: DocId): string {
    return this.facts.get(id)?.name ?? id;
  }

  /** Kind of a document id, if it exists. */
  kindOf(id: DocId): Doc['kind'] | undefined {
    return this.kinds.get(id);
  }

  // ---- tokens --------------------------------------------------------------------------------

  /** Token definition by name. */
  tokenDef(name: string): JsonObject | undefined {
    const tokens = this.tokens?.['tokens'];
    if (!isJsonObject(tokens) || !Object.hasOwn(tokens, name)) return undefined;
    const def = tokens[name];
    return isJsonObject(def) ? def : undefined;
  }

  /**
   * The raw value of a token for a theme (02 § 2.10: `values[theme]`, then `value`), without
   * following aliases. `theme` undefined uses `value` only. Undefined if neither exists.
   */
  tokenValue(name: string, theme: string | undefined): JsonValue | undefined {
    const def = this.tokenDef(name);
    if (def === undefined) return undefined;
    const values = def['values'];
    if (theme !== undefined && isJsonObject(values) && Object.hasOwn(values, theme))
      return values[theme];
    return Object.hasOwn(def, 'value') ? def['value'] : undefined;
  }

  /** Follows aliases; undefined for unknown tokens, missing values and alias cycles. */
  resolveToken(name: string, theme: string | undefined): ResolvedToken | undefined {
    const seen = new Set<string>();
    let current = name;
    for (;;) {
      if (seen.has(current)) return undefined;
      seen.add(current);
      const value = this.tokenValue(current, theme);
      if (value === undefined) return undefined;
      if (isJsonObject(value) && typeof value['$token'] === 'string') {
        current = value['$token'];
        continue;
      }
      return { value, type: str(this.tokenDef(current)?.['type']) };
    }
  }

  // ---- placements and budgets ----------------------------------------------------------------

  /** Component → components it places (instance `component`, repeater `template`). */
  get componentGraph(): ReadonlyMap<DocId, readonly DocId[]> {
    return this.cached('graph', () => {
      const graph = new Map<DocId, DocId[]>();
      for (const [id, f] of this.facts) {
        if (this.kinds.get(id) !== 'component') continue;
        graph.set(
          id,
          f.placements.filter((p) => p.kind === 'component').map((p) => p.ref),
        );
      }
      return graph;
    });
  }

  /** Strongly connected component number of each component on a cycle (Tarjan). */
  private get cycleGroups(): ReadonlyMap<DocId, number> {
    return this.cached('scc', () => {
      const graph = this.componentGraph;
      const index = new Map<DocId, number>();
      const low = new Map<DocId, number>();
      const onStack = new Set<DocId>();
      const stack: DocId[] = [];
      const groups = new Map<DocId, number>();
      let counter = 0;
      let group = 0;
      const visit = (v: DocId): void => {
        index.set(v, counter);
        low.set(v, counter);
        counter++;
        stack.push(v);
        onStack.add(v);
        for (const w of graph.get(v) ?? []) {
          if (!graph.has(w)) continue;
          if (!index.has(w)) {
            visit(w);
            low.set(v, Math.min(low.get(v) ?? 0, low.get(w) ?? 0));
          } else if (onStack.has(w)) low.set(v, Math.min(low.get(v) ?? 0, index.get(w) ?? 0));
        }
        if (low.get(v) !== index.get(v)) return;
        const members: DocId[] = [];
        for (;;) {
          const w = stack.pop();
          if (w === undefined) break;
          onStack.delete(w);
          members.push(w);
          if (w === v) break;
        }
        const selfLoop = (graph.get(v) ?? []).includes(v);
        if (members.length > 1 || selfLoop) {
          for (const m of members) groups.set(m, group);
          group++;
        }
      };
      for (const v of [...graph.keys()].sort()) if (!index.has(v)) visit(v);
      return groups;
    });
  }

  /** True if placing `to` inside `from` closes a cycle of components (02 § 2.9). */
  isRecursiveEdge(from: DocId, to: DocId): boolean {
    const groups = this.cycleGroups;
    const g = groups.get(from);
    return g !== undefined && groups.get(to) === g;
  }

  /** Shortest chain of components from `from` back to itself through `to`, for messages. */
  cycleThrough(from: DocId, to: DocId): DocId[] {
    const graph = this.componentGraph;
    const prev = new Map<DocId, DocId>();
    const queue: DocId[] = [to];
    const seen = new Set<DocId>([to]);
    while (queue.length > 0) {
      const v = queue.shift() as DocId;
      if (v === from) break;
      for (const w of graph.get(v) ?? []) {
        if (seen.has(w)) continue;
        seen.add(w);
        prev.set(w, v);
        queue.push(w);
      }
    }
    const chain: DocId[] = [from];
    let cur: DocId | undefined = from;
    const back: DocId[] = [];
    while (cur !== undefined && cur !== to) {
      cur = prev.get(cur);
      if (cur !== undefined) back.push(cur);
    }
    chain.push(...back.reverse(), from);
    return chain;
  }

  /** Triangles of a scene: the sum of its model assets' `stats.triangles` (02 § 2.12). */
  sceneTriangles(sceneId: DocId): number {
    return this.cached(`tri:${sceneId}`, () => {
      let total = 0;
      for (const asset of this.facts.get(sceneId)?.models ?? []) {
        const stats = this.assets.get(asset)?.['stats'];
        const t = isJsonObject(stats) ? stats['triangles'] : undefined;
        if (typeof t === 'number') total += t;
      }
      return total;
    });
  }

  /** Bytes of the shadow map of one instance of a scene (P1), 0 without a shadow-casting light. */
  sceneShadowMapBytes(sceneId: DocId): number {
    const side = this.facts.get(sceneId)?.shadowMap ?? 0;
    return side * side * SHADOW_MAP_TEXEL_BYTES;
  }

  /** The default theme: `defaultTheme`, else the first theme. */
  get defaultTheme(): string | undefined {
    return str(this.project?.['defaultTheme']) ?? this.themes[0];
  }

  /**
   * Assets a document refers to itself: literal asset ids anywhere in it, and the values of the
   * `assetRef` tokens it uses in the default theme.
   */
  docAssets(docId: DocId): readonly string[] {
    return this.cached(`assets:${docId}`, () => {
      const facts = this.facts.get(docId);
      const out = new Set(facts?.usage.assets ?? []);
      for (const name of facts?.tokens ?? []) {
        const resolved = this.resolveToken(name, this.defaultTheme);
        if (resolved?.type === 'assetRef' && typeof resolved.value === 'string')
          out.add(resolved.value);
      }
      return [...out].sort();
    });
  }

  /** Screens another document's triggers navigate to without a `host`, through its components. */
  private hostlessTargets(docId: DocId, stack: readonly DocId[] = []): readonly string[] {
    const out = new Set<string>();
    for (const n of this.facts.get(docId)?.navigations ?? []) if (n.host === null) out.add(n.to);
    for (const p of this.facts.get(docId)?.placements ?? []) {
      if (p.kind !== 'component' || p.ref === docId || stack.includes(p.ref)) continue;
      for (const s of this.hostlessTargets(p.ref, [...stack, docId])) out.add(s);
    }
    return [...out];
  }

  /**
   * Screens a navigator node can show (03 § 3.3 Navigators): its `initialScreen`, the targets of
   * `navigate` actions in its own document whose `host` is the navigator node's id, the `extra`
   * targets (navigations from documents that place this one, through instance paths such as
   * `n_inst/n_pages`, see `budget`), and, transitively, the targets of `navigate` actions without
   * `host` in the screens it shows (and their components). Bound targets are not followed.
   */
  pagesOf(docId: DocId, navigator: Placement, extra: readonly string[] = []): readonly DocId[] {
    const key = `pages:${docId}:${navigator.nodeId}:${[...new Set(extra)].sort().join(',')}`;
    return this.cached(key, () => {
      const pages = new Set<DocId>();
      const queue: DocId[] = [];
      const add = (id: DocId): void => {
        if (pages.has(id) || this.kinds.get(id) !== 'screen') return;
        pages.add(id);
        queue.push(id);
      };
      add(navigator.ref);
      for (const n of this.facts.get(docId)?.navigations ?? [])
        if (n.host === navigator.nodeId) add(n.to);
      for (const to of extra) add(to);
      for (let i = 0; i < queue.length; i++) {
        for (const s of this.hostlessTargets(queue[i] as DocId)) add(s);
      }
      return [...pages].sort();
    });
  }

  /**
   * `navigate` targets addressed to navigator nodes inside the components a document places, by
   * instance path (03 § 3.3: `n_inst/n_pages`, `n_a/n_b/n_pages`), keyed by the path below the
   * instance: the document's own navigations plus `extra` (those addressed to this document from
   * the documents that place it, already relative to it). Paths through repeaters are not
   * resolvable and are ignored; so are paths that end at no navigator node.
   */
  private addressedInside(
    docId: DocId,
    instance: Placement,
    extra: ReadonlyMap<string, readonly string[]>,
  ): Map<string, string[]> {
    const out = new Map<string, string[]>();
    if (instance.kind !== 'component' || instance.repeater === true) return out;
    const prefix = `${instance.nodeId}/`;
    const add = (host: string, to: string): void => {
      if (!host.startsWith(prefix) || host.length === prefix.length) return;
      const rest = host.slice(prefix.length);
      const list = out.get(rest);
      if (list === undefined) out.set(rest, [to]);
      else if (!list.includes(to)) list.push(to);
    };
    for (const n of this.facts.get(docId)?.navigations ?? [])
      if (n.host !== null) add(n.host, n.to);
    for (const [host, targets] of extra) for (const to of targets) add(host, to);
    return out;
  }

  /**
   * Budget of a host document (see `Budget`). Placements hidden by a literal `visible: false`
   * (on the node or an ancestor) count for neither triangles nor viewports, but their assets
   * count: hidden content is still loaded. For a navigator node, triangles, viewports and assets each
   * take the worst page (assets: the page with the most texture bytes); its pages include the
   * targets of `navigate` actions addressed to it through instance paths (`n_inst/n_pages`) from
   * the documents above it, so a component's navigator node can count differently per placement.
   * Recursive placements are cut.
   */
  budget(docId: DocId): Budget {
    return this.budgetOf(docId, [], new Map()).budget;
  }

  /** Estimated texture bytes of a set of assets. */
  textureBytesOf(assets: readonly string[]): number {
    let total = 0;
    for (const a of assets) {
      const meta = this.assets.get(a);
      if (meta !== undefined) total += textureBytes(meta);
    }
    return total;
  }

  /**
   * `extra`: screens that documents placing this one navigate to on its navigator nodes, by node path
   * relative to this document (`n_pages`, or `n_inner/n_pages` for a navigator node in a component it
   * places).
   */
  private budgetOf(
    docId: DocId,
    stack: readonly DocId[],
    extra: ReadonlyMap<string, readonly string[]>,
  ): { budget: Budget; cut: boolean } {
    const extraKey = [...extra]
      .map(([host, targets]) => `${host}=${[...targets].sort().join(',')}`)
      .sort()
      .join(';');
    const memoKey = `budget:${docId}${extraKey === '' ? '' : `|${extraKey}`}`;
    const memo = this.memo.get(memoKey) as Budget | undefined;
    if (memo !== undefined) return { budget: memo, cut: false };
    // A scene on its own (the 3D editor's stats bar): its models' triangles.
    let triangles = this.kinds.get(docId) === 'scene3d' ? this.sceneTriangles(docId) : 0;
    let shadowMapBytes = this.kinds.get(docId) === 'scene3d' ? this.sceneShadowMapBytes(docId) : 0;
    let viewports = 0;
    let cut = false;
    const assets = new Set(this.docAssets(docId));
    const inner = (
      ref: DocId,
      innerExtra: ReadonlyMap<string, readonly string[]> = new Map(),
    ): Budget | undefined => {
      if (ref === docId || stack.includes(ref)) {
        cut = true;
        return undefined;
      }
      const r = this.budgetOf(ref, [...stack, docId], innerExtra);
      if (r.cut) cut = true;
      return r.budget;
    };
    for (const p of this.facts.get(docId)?.placements ?? []) {
      if (p.kind === 'scene') {
        if (this.kinds.get(p.ref) !== 'scene3d') continue;
        for (const a of this.docAssets(p.ref)) assets.add(a);
        if (!p.visible) continue;
        triangles += this.sceneTriangles(p.ref);
        shadowMapBytes += this.sceneShadowMapBytes(p.ref);
        viewports++;
      } else if (p.kind === 'component') {
        if (this.kinds.get(p.ref) !== 'component') continue;
        const b = inner(p.ref, this.addressedInside(docId, p, extra));
        if (b === undefined) continue;
        for (const a of b.assets) assets.add(a);
        if (!p.visible) continue;
        triangles += b.triangles;
        shadowMapBytes += b.shadowMapBytes;
        viewports += b.viewports;
      } else {
        let worstTriangles = 0;
        let worstViewports = 0;
        let worstShadows = 0;
        let worstAssets: readonly string[] = [];
        let worstWeight = -1;
        for (const page of this.pagesOf(docId, p, extra.get(p.nodeId))) {
          const b = inner(page);
          if (b === undefined) continue;
          worstTriangles = Math.max(worstTriangles, b.triangles);
          worstViewports = Math.max(worstViewports, b.viewports);
          const w = b.textureBytes;
          if (w > worstWeight) {
            worstWeight = w;
            worstAssets = b.assets;
            worstShadows = b.shadowMapBytes;
          }
        }
        for (const a of worstAssets) assets.add(a);
        if (!p.visible) continue;
        triangles += worstTriangles;
        shadowMapBytes += worstShadows;
        viewports += worstViewports;
      }
    }
    const sorted = [...assets].sort();
    const budget: Budget = {
      triangles,
      viewports,
      assets: sorted,
      textureBytes: this.textureBytesOf(sorted) + shadowMapBytes,
      shadowMapBytes,
    };
    if (!cut) this.memo.set(memoKey, budget);
    return { budget, cut };
  }

  // ---- usage ---------------------------------------------------------------------------------

  /** Everything referenced anywhere in the project. */
  get usage(): {
    assets: Set<string>;
    components: Set<string>;
    dataNames: Set<string>;
    fonts: Set<string>;
  } {
    return this.cached('usage', () => {
      const out = {
        assets: new Set<string>(),
        components: new Set<string>(),
        dataNames: new Set<string>(),
        fonts: new Set<string>(),
      };
      for (const f of this.facts.values()) {
        for (const a of f.usage.assets) out.assets.add(a);
        for (const c of f.usage.components) out.components.add(c);
        for (const d of f.usage.dataNames) out.dataNames.add(d);
        for (const x of f.usage.fonts) out.fonts.add(x);
      }
      return out;
    });
  }

  // ---- expression types ----------------------------------------------------------------------

  /** Static type of the `data` root (06 § 6.8): declared field types, inferred list elements. */
  get dataType(): ExprType {
    return this.cached('dataType', () => {
      const fields: Record<string, ExprType> = {};
      for (const doc of this.dataDocs) {
        const name = str(doc.data['name']);
        if (name === undefined || Object.hasOwn(fields, name)) continue;
        fields[name] = fieldsType(doc.data['fields']);
      }
      return { kind: 'object', fields };
    });
  }
}

const ANY: ExprType = { kind: 'any' };

/** Static type of a JSON value (for list elements and records). */
export function typeOfJson(v: unknown): ExprType {
  if (typeof v === 'number') return { kind: 'number' };
  if (typeof v === 'boolean') return { kind: 'boolean' };
  if (typeof v === 'string') return { kind: 'string' };
  if (Array.isArray(v)) return { kind: 'list', of: v.length > 0 ? typeOfJson(v[0]) : ANY };
  if (isJsonObject(v)) {
    const fields: Record<string, ExprType> = {};
    for (const [k, x] of Object.entries(v)) fields[k] = typeOfJson(x);
    return { kind: 'object', fields };
  }
  return ANY;
}

function fieldsType(v: unknown): ExprType {
  const fields: Record<string, ExprType> = {};
  if (isJsonObject(v)) for (const [k, f] of Object.entries(v)) fields[k] = fieldType(f);
  return { kind: 'object', fields };
}

function fieldType(f: unknown): ExprType {
  if (!isJsonObject(f)) return ANY;
  switch (f['kind']) {
    case 'object':
      return fieldsType(f['fields']);
    case 'signal':
      return { kind: 'number' };
    case 'sequence':
      return f['type'] === undefined || f['type'] === 'number' ? { kind: 'number' } : ANY;
    case 'value':
      switch (f['type']) {
        case 'number':
        case 'integer':
          return { kind: 'number' };
        case 'boolean':
          return { kind: 'boolean' };
        case 'string':
          return { kind: 'string' };
        case 'color':
          return { kind: 'color' };
        case 'list': {
          const sample = Array.isArray(f['designValue'])
            ? f['designValue']
            : Array.isArray(f['value'])
              ? f['value']
              : [];
          return { kind: 'list', of: sample.length > 0 ? typeOfJson(sample[0]) : ANY };
        }
        case 'object':
          return { kind: 'object', fields: null };
        default:
          return ANY;
      }
    default:
      return ANY;
  }
}

/**
 * Builds the context of a project. Returns `previous` itself when nothing it depends on changed:
 * the same index, the same host-document facts and the same other documents.
 */
export function buildContext(
  docs: readonly Doc[],
  index: ProjectIndex,
  previous?: ProjectContext,
): ProjectContext {
  const keys: unknown[] = [index];
  for (const doc of docs) {
    keys.push(doc.id, isHost(doc) ? factsOf(doc).fingerprint : doc.data);
  }
  if (
    previous !== undefined &&
    previous.keys.length === keys.length &&
    previous.keys.every((k, i) => k === keys[i])
  ) {
    return previous;
  }
  return new ProjectContext(index, docs, keys);
}
