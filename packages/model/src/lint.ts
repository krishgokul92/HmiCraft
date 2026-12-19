/**
 * Validation layer 5 (budgets) and the P0 lint rules (04 § 4.6, 07 § 7.9), measured against the
 * project's active device profile (02 § 2.15):
 *
 * - a texture larger than `maxTextureSize`, on the asset meta: an image after `maxSize`, a
 *   model's largest texture (`stats.maxTextureSize`), an environment map's width or height (per
 *   face). Metas without these stats (written before they existed) are skipped;
 * - per screen: estimated texture memory over `textureMemoryMB`, triangles over `maxTriangles`
 *   and visible `viewport3d` nodes over `maxViewports3d`.
 *
 *   A screen is counted as if it were on the root navigator (`ProjectContext.budget`): its own
 *   nodes; the components it places, recursively (a repeater counts its template once); the
 *   scene of each viewport3d; and for each navigator node the worst of the screens it can show (its
 *   `initialScreen` and the literal targets of `navigate` actions addressed to it, also through
 *   instance paths such as `n_inst/n_pages`, see `ProjectContext.pagesOf`). Triangles are the
 *   scenes' model `stats.triangles` (each model node counts its asset once); nodes hidden by a
 *   literal `visible: false` count for neither triangles nor viewports. Texture memory sums the
 *   assets the screen can have loaded at once, each once: every asset id the documents mention
 *   (hidden content included) and `assetRef` tokens in the default theme; images decoded to
 *   RGBA8 after `maxSize` (×4/3 with mipmaps), models by `stats.textureMB`, environment maps by
 *   their `stats` (RGBA8 per face, ×4/3 when the file stores mip levels; 0 without stats); P1:
 *   plus one shadow map per visible viewport whose scene has a shadow-casting directional light
 *   (side² × 8 bytes, `Budget.shadowMapBytes`).
 *   Overlays and screen transitions (two screens at once) are not counted. A screen shown inside
 *   a navigator node is also checked on its own, so an overload can be reported on both screens;
 * - text smaller than 10 px on `embedded` profiles (literal font sizes, and token font sizes in
 *   every theme);
 * - missing translations in non-default locales (an empty string counts as missing);
 * - unused assets, components and data sources (info);
 * - `startTimer` without a document-level `timer` trigger for that timer (info);
 * - P1 3D scenes (`lintScene3d`): shadow lights that cannot cast, a shadow map over
 *   `maxTextureSize`, shadows nothing casts, orbit cameras without a target;
 * - P1 sequences, from the CSV meta's `stats`: rows with the wrong number of cells (on the meta),
 *   a sequence column with cells that are not numbers, a time column that goes back in time.
 *
 * A profile without `limits` (props.json `deviceProfile.limits`: null = no budget checks) or
 * without one of the limit fields skips that rule.
 */
import type { DeviceLimits } from '@hmicraft/schema';
import { buildContext, type Budget, type ProjectContext } from './context';
import type { ProblemDraft } from './expressions';
import { isJsonObject, type JsonPath } from './json';
import { walkActions, walkTriggers } from './logic-walk';
import { buildIndex } from './references';
import { finishDrafts } from './semantics';
import {
  MIB,
  environmentDimensions,
  imageDimensions,
  largestTextureSide,
  shadowMapSide,
} from './textures';
import { walkNodes } from './tree';
import { ACCESS_LINT_CODES, lintTextContrast, lintTouchTargets } from './lint-access';
import { LINT_2D_CODES, lint2dNodes, lintFontFallback } from './lint-2d';
import type { Doc, DocId, JsonObject, Problem, ProjectSnapshot } from './types';

export {
  environmentDimensions,
  imageDimensions,
  largestTextureSide,
  textureBytes,
  type EnvironmentDimensions,
} from './textures';

/** Stable lint problem codes (07 § 7.9). */
export const LINT_CODES = {
  /**
   * An image (after `maxSize`), a model's largest texture or an environment map larger than the
   * profile's `maxTextureSize` (warning, on the asset meta).
   */
  textureTooLarge: 'lint.textureTooLarge',
  /** Estimated texture memory of one screen over the profile's `textureMemoryMB` (warning). */
  textureMemory: 'lint.textureMemory',
  /** Triangles of the scenes on one screen over `maxTriangles` (warning). */
  triangles: 'lint.triangles',
  /** More visible viewport3d nodes on one screen than `maxViewports3d` (warning). */
  viewports3d: 'lint.viewports3d',
  /** Text below 10 px on an `embedded` profile (warning). */
  textTooSmall: 'lint.textTooSmall',
  /** A key of the default locale missing or empty in another locale (warning). */
  missingTranslation: 'lint.missingTranslation',
  /** An asset nothing refers to (info). */
  unusedAsset: 'lint.unusedAsset',
  /** A component nothing places or opens (info). */
  unusedComponent: 'lint.unusedComponent',
  /** A data source no expression or data path reads (info). */
  unusedDataSource: 'lint.unusedDataSource',
  /** `startTimer` for a timer no document-level `timer` trigger handles (info, 03 § 3.3). */
  unhandledTimer: 'lint.unhandledTimer',
  /** P1: a CSV data asset has rows with the wrong number of cells (warning, on the meta). */
  csvBadRows: 'lint.csvBadRows',
  /** P1: a sequence's column or time column has cells that are not numbers (warning). */
  sequenceNotNumeric: 'lint.sequenceNotNumeric',
  /** P1: a sequence's time column goes back in time somewhere (warning). */
  sequenceTimeOrder: 'lint.sequenceTimeOrder',
  /** P1: `castShadow` on a point, spot or ambient light; only directional lights cast (warning). */
  shadowLightKind: 'lint.shadowLightKind',
  /** P1: a second directional light with `castShadow` in one scene; one casts (warning). */
  shadowExtraLight: 'lint.shadowExtraLight',
  /** P1: a shadow map larger than the profile's `maxTextureSize` (warning). */
  shadowMapTooLarge: 'lint.shadowMapTooLarge',
  /** P1: models cast shadows but no light does, or a light casts but no model does (info). */
  shadowsUnused: 'lint.shadowsUnused',
  /** P1: an `orbit` camera without a `target` orbits the origin and looks at it (info). */
  orbitWithoutTarget: 'lint.orbitWithoutTarget',
  ...ACCESS_LINT_CODES,
  ...LINT_2D_CODES,
} as const;

/**
 * A document's budget (see `ProjectContext.budget`) and the active profile's limits (02 § 2.15;
 * an absent limit is not checked).
 */
export interface BudgetReport extends Budget {
  limits: DeviceLimits;
}

/**
 * Budget of a screen, component or 3D scene, counted like the per-screen lint rules (for a scene:
 * its own models' triangles and textures), with the active device profile's limits. For stats
 * bars and readouts; builds the project index, so call it on demand, not per frame.
 */
export function budgetReport(snapshot: ProjectSnapshot, docId: DocId): BudgetReport {
  const docs = snapshot.listDocs();
  const ctx = buildContext(docs, buildIndex(docs));
  const limits: DeviceLimits = {};
  const raw = limitsOf(ctx);
  for (const key of [
    'maxTextureSize',
    'textureMemoryMB',
    'maxTriangles',
    'maxViewports3d',
  ] as const) {
    const v = num(raw?.[key]);
    if (v !== undefined) limits[key] = v;
  }
  return { ...ctx.budget(docId), limits };
}

/** Smallest legible text size on embedded displays, in design px (07 § 7.9). */
export const MIN_EMBEDDED_TEXT_PX = 10;

const C = LINT_CODES;

function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

function limitsOf(ctx: ProjectContext): JsonObject | undefined {
  const limits = ctx.activeProfile?.['limits'];
  return isJsonObject(limits) ? limits : undefined;
}

function profileName(ctx: ProjectContext): string {
  const p = ctx.activeProfile;
  return str(p?.['name']) ?? str(p?.['id']) ?? 'the device profile';
}

function formatMB(bytes: number): string {
  return (Math.round((bytes / MIB) * 10) / 10).toString();
}

/**
 * `lint.textureTooLarge` on an image, model or environment meta: the largest texture side
 * (`largestTextureSide`) over the profile's `maxTextureSize`. Only an image can be scaled down by
 * its meta (`maxSize`); a model's textures and an environment map have to be re-exported.
 */
function lintTextureSize(meta: JsonObject, ctx: ProjectContext): ProblemDraft | undefined {
  const max = num(limitsOf(ctx)?.['maxTextureSize']);
  const side = largestTextureSide(meta);
  if (max === undefined || side === undefined || side <= max) return undefined;
  const limit = `the ${max} px limit of ${profileName(ctx)}`;
  const problem = (message: string, at: JsonPath): ProblemDraft => ({
    severity: 'warning',
    code: C.textureTooLarge,
    message,
    at,
  });
  if (meta['kind'] === 'image') {
    const dims = imageDimensions(meta);
    if (dims === undefined) return undefined;
    return problem(
      `Texture ${dims.width}×${dims.height} is larger than ${limit} (set maxSize to scale it down)`,
      ['stats'],
    );
  }
  if (meta['kind'] === 'model') {
    return problem(
      `The largest texture of this model is ${side} px, larger than ${limit} (scale its textures down and re-import it)`,
      ['stats', 'maxTextureSize'],
    );
  }
  const env = environmentDimensions(meta);
  if (env === undefined) return undefined;
  const faces = env.faces === 6 ? ' (per face)' : '';
  return problem(
    `Environment map ${env.width}×${env.height}${faces} is larger than ${limit} (re-export it smaller)`,
    ['stats'],
  );
}

/** The read-only stats of a CSV data asset (02 § 2.12), or undefined (older metas have none). */
function csvStatsOf(
  meta: JsonObject | undefined,
): { numeric: Set<string>; ascending: Set<string>; badRows: number } | undefined {
  const stats = meta?.['stats'];
  if (meta?.['kind'] !== 'data' || !isJsonObject(stats)) return undefined;
  const list = (v: unknown): Set<string> =>
    new Set(Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : []);
  return {
    numeric: list(stats['numeric']),
    ascending: list(stats['ascending']),
    badRows: num(stats['badRows']) ?? 0,
  };
}

/**
 * P1 sequences (02 § 2.13, 05 § 5.9) against their CSV's stats: a column whose cells are not all
 * numbers, and a time column that goes back in time (rows the player skips). Unknown columns are
 * reference errors (`ref.unknownColumn`), not lint.
 */
function lintSequences(doc: Doc, ctx: ProjectContext): ProblemDraft[] {
  const out: ProblemDraft[] = [];
  const visit = (fields: unknown, at: JsonPath): void => {
    if (!isJsonObject(fields)) return;
    for (const [name, f] of Object.entries(fields)) {
      if (!isJsonObject(f)) continue;
      if (f['kind'] === 'object') visit(f['fields'], [...at, name, 'fields']);
      if (f['kind'] !== 'sequence') continue;
      const source = str(f['source']);
      const meta = source === undefined ? undefined : ctx.assets.get(source);
      const stats = csvStatsOf(meta);
      if (stats === undefined || meta === undefined) continue;
      const columns = new Set(
        Array.isArray(meta['columns'])
          ? meta['columns'].filter((c): c is string => typeof c === 'string')
          : [],
      );
      for (const key of ['column', 'timeColumn'] as const) {
        const col = str(f[key]);
        if (col === undefined || !columns.has(col)) continue;
        if (!stats.numeric.has(col)) {
          out.push({
            severity: 'warning',
            code: C.sequenceNotNumeric,
            message: `Column "${col}" has cells that are not numbers; the sequence skips those rows`,
            at: [...at, name, key],
          });
        } else if (key === 'timeColumn' && !stats.ascending.has(col)) {
          out.push({
            severity: 'warning',
            code: C.sequenceTimeOrder,
            message: `Time column "${col}" goes back in time; the sequence skips the rows that do`,
            at: [...at, name, key],
          });
        }
      }
    }
  };
  visit(doc.data['fields'], ['fields']);
  return out;
}

function lintAsset(doc: Doc, ctx: ProjectContext): ProblemDraft[] {
  const out: ProblemDraft[] = [];
  const meta = doc.data;
  const tooLarge = lintTextureSize(meta, ctx);
  if (tooLarge !== undefined) out.push(tooLarge);
  const csv = csvStatsOf(meta);
  if (csv !== undefined && csv.badRows > 0) {
    out.push({
      severity: 'warning',
      code: C.csvBadRows,
      message: `${csv.badRows} row${csv.badRows === 1 ? ' has' : 's have'} a different number of cells than the header; sequences skip ${csv.badRows === 1 ? 'it' : 'them'}`,
      at: ['stats', 'badRows'],
    });
  }
  const usage = ctx.usage;
  const family = str(meta['family']);
  const used =
    usage.assets.has(doc.id) ||
    (meta['kind'] === 'font' && (family === undefined || usage.fonts.has(family)));
  if (!used) {
    out.push({
      severity: 'info',
      code: C.unusedAsset,
      message: `Asset ${doc.path} is not used`,
      at: [],
    });
  }
  return out;
}

function lintScreen(doc: Doc, ctx: ProjectContext): ProblemDraft[] {
  const limits = limitsOf(ctx);
  if (limits === undefined) return [];
  const out: ProblemDraft[] = [];
  const budget = ctx.budget(doc.id);
  const maxTriangles = num(limits['maxTriangles']);
  if (maxTriangles !== undefined && budget.triangles > maxTriangles) {
    out.push({
      severity: 'warning',
      code: C.triangles,
      message: `The 3D scenes on this screen have ${budget.triangles} triangles, over the ${maxTriangles} limit of ${profileName(ctx)}`,
      at: [],
    });
  }
  const maxMB = num(limits['textureMemoryMB']);
  if (maxMB !== undefined && budget.textureBytes > maxMB * MIB) {
    out.push({
      severity: 'warning',
      code: C.textureMemory,
      message: `The textures this screen can show take an estimated ${formatMB(budget.textureBytes)} MB, over the ${maxMB} MB budget of ${profileName(ctx)}`,
      at: [],
    });
  }
  const maxViewports = num(limits['maxViewports3d']);
  if (maxViewports !== undefined && budget.viewports > maxViewports) {
    out.push({
      severity: 'warning',
      code: C.viewports3d,
      message: `${budget.viewports} viewport3d nodes can be visible at once, over the ${maxViewports} limit of ${profileName(ctx)}`,
      at: [],
    });
  }
  return out;
}

/** Themes (or `[undefined]` without themes) in which a font size is too small. */
function smallIn(ctx: ProjectContext, value: unknown): (string | undefined)[] {
  const n = num(value);
  if (n !== undefined) return n < MIN_EMBEDDED_TEXT_PX ? [undefined] : [];
  const token = isJsonObject(value) ? str(value['$token']) : undefined;
  if (token === undefined) return [];
  const themes = ctx.themes.length > 0 ? ctx.themes : [undefined];
  return themes.filter((theme) => {
    const v = num(ctx.resolveToken(token, theme)?.value);
    return v !== undefined && v < MIN_EMBEDDED_TEXT_PX;
  });
}

function lintTextSize(doc: Doc, ctx: ProjectContext): ProblemDraft[] {
  if (ctx.activeProfile?.['class'] !== 'embedded') return [];
  const out: ProblemDraft[] = [];
  const textNodes = new Set<string>();
  const check = (value: unknown, at: JsonPath): void => {
    const themes = smallIn(ctx, value);
    if (themes.length === 0) return;
    const named = themes.filter((t): t is string => t !== undefined);
    const where =
      named.length > 0 ? ` in theme${named.length > 1 ? 's' : ''} ${named.join(', ')}` : '';
    out.push({
      severity: 'warning',
      code: C.textTooSmall,
      message: `Text smaller than ${MIN_EMBEDDED_TEXT_PX} px${where} is hard to read on ${profileName(ctx)}`,
      at,
    });
  };
  walkNodes(doc.data, (node, loc) => {
    if (node['type'] !== 'text') return;
    if (typeof node['id'] === 'string') textNodes.add(node['id']);
    const props = node['props'];
    if (isJsonObject(props) && Object.hasOwn(props, 'fontSize'))
      check(props['fontSize'], [...loc.path, 'props', 'fontSize']);
  });
  const groups = doc.data['stateGroups'];
  if (Array.isArray(groups)) {
    groups.forEach((g, gi) => {
      if (!isJsonObject(g) || !Array.isArray(g['states'])) return;
      g['states'].forEach((s, si) => {
        if (!isJsonObject(s) || !Array.isArray(s['overrides'])) return;
        s['overrides'].forEach((o, oi) => {
          if (!isJsonObject(o) || o['prop'] !== 'fontSize') return;
          if (!textNodes.has(str(o['target']) ?? '')) return;
          check(o['value'], ['stateGroups', gi, 'states', si, 'overrides', oi, 'value']);
        });
      });
    });
  }
  return out;
}

function lintStrings(doc: Doc, ctx: ProjectContext): ProblemDraft[] {
  const locale = str(doc.data['locale']);
  const def = ctx.defaultLocale;
  if (locale === undefined || def === undefined || locale === def) return [];
  if (!ctx.locales.includes(locale)) return [];
  const defaults = ctx.strings.get(def)?.data['strings'];
  if (!isJsonObject(defaults)) return [];
  const own = isJsonObject(doc.data['strings']) ? doc.data['strings'] : {};
  const out: ProblemDraft[] = [];
  for (const key of Object.keys(defaults)) {
    const v = Object.hasOwn(own, key) ? own[key] : undefined;
    if (typeof v === 'string' && v !== '') continue;
    out.push({
      severity: 'warning',
      code: C.missingTranslation,
      message:
        v === undefined
          ? `"${key}" is not translated to ${locale}`
          : `"${key}" is empty in ${locale}`,
      at: ['strings', key],
    });
  }
  return out;
}

function lintUnusedComponent(doc: Doc, ctx: ProjectContext): ProblemDraft[] {
  if (ctx.usage.components.has(doc.id)) return [];
  return [
    {
      severity: 'info',
      code: C.unusedComponent,
      message: `Component ${ctx.nameOf(doc.id)} is not used`,
      at: [],
    },
  ];
}

function lintUnusedData(doc: Doc, ctx: ProjectContext): ProblemDraft[] {
  const name = str(doc.data['name']);
  if (name === undefined || ctx.usage.dataNames.has(name)) return [];
  return [
    {
      severity: 'info',
      code: C.unusedDataSource,
      message: `Data source "${name}" is not used`,
      at: [],
    },
  ];
}

/**
 * `startTimer` actions whose timer no document-level `timer` trigger handles (a `timer` trigger
 * without a `timer` filter handles every timer). Timers fire in the document that started them.
 */
function lintTimers(doc: Doc): ProblemDraft[] {
  const handled = new Set<string>();
  let catchAll = false;
  walkTriggers(doc.data, ({ trigger, nodeId }) => {
    if (nodeId !== null || trigger['on'] !== 'timer') return;
    const name = str(trigger['timer']);
    if (name === undefined) catchAll = true;
    else handled.add(name);
  });
  if (catchAll) return [];
  const out: ProblemDraft[] = [];
  walkActions(doc.data, (a, path) => {
    const name = str(a['name']);
    if (a['action'] !== 'startTimer' || name === undefined || handled.has(name)) return;
    out.push({
      severity: 'info',
      code: C.unhandledTimer,
      message: `Timer "${name}" is started but no document trigger handles it (add a "timer" trigger)`,
      at: [...path, 'name'],
    });
  });
  return out;
}

/**
 * 3D P1 rules of a scene (02 § 2.14.2–2.14.3, 05 § 5.12): lights that cannot cast shadows (not
 * directional, or a second directional one: one shadow map per scene), a shadow map over the
 * profile's `maxTextureSize`, shadows nothing casts or nothing lights, and orbit cameras
 * without a target. Literal values only.
 */
function lintScene3d(doc: Doc, ctx: ProjectContext): ProblemDraft[] {
  const out: ProblemDraft[] = [];
  const maxTexture = num(limitsOf(ctx)?.['maxTextureSize']);
  let caster: string | undefined;
  let castingLight: JsonPath | undefined;
  let castingModel = false;
  walkNodes(doc.data, (node, loc) => {
    const props = isJsonObject(node['props']) ? node['props'] : {};
    const name = str(node['name']) ?? str(node['id']) ?? '?';
    if (node['type'] === 'model' && props['castShadow'] === true) castingModel = true;
    if (node['type'] === 'light' && props['castShadow'] === true) {
      const kind = props['kind'] ?? 'directional';
      if (typeof kind === 'string' && kind !== 'directional') {
        out.push({
          severity: 'warning',
          code: C.shadowLightKind,
          message: `Only directional lights cast shadows; ${kind} light "${name}" casts none`,
          at: [...loc.path, 'props', 'castShadow'],
        });
      } else if (caster !== undefined) {
        out.push({
          severity: 'warning',
          code: C.shadowExtraLight,
          message: `One light per scene casts shadows: "${caster}" does, "${name}" casts none`,
          at: [...loc.path, 'props', 'castShadow'],
        });
      } else {
        caster = name;
        castingLight = [...loc.path, 'props', 'castShadow'];
        const side = shadowMapSide(props['shadowMapSize']);
        if (maxTexture !== undefined && side > maxTexture) {
          out.push({
            severity: 'warning',
            code: C.shadowMapTooLarge,
            message: `The ${side} × ${side} shadow map of "${name}" is larger than the ${maxTexture} px limit of ${profileName(ctx)}`,
            at: [
              ...loc.path,
              'props',
              Object.hasOwn(props, 'shadowMapSize') ? 'shadowMapSize' : 'castShadow',
            ],
          });
        }
      }
    }
    const b = node['behaviors'];
    if (node['type'] === 'camera' && isJsonObject(b) && isJsonObject(b['orbit'])) {
      const target = props['target'];
      if (target === undefined || target === null) {
        out.push({
          severity: 'info',
          code: C.orbitWithoutTarget,
          message: `Camera "${name}" has no target: its orbit turns around the origin and looks at it`,
          at: [...loc.path, 'behaviors', 'orbit'],
        });
      }
    }
  });
  if (castingLight !== undefined && !castingModel) {
    out.push({
      severity: 'info',
      code: C.shadowsUnused,
      message: `Light "${caster ?? ''}" casts shadows but no model has castShadow`,
      at: castingLight,
    });
  } else if (castingLight === undefined && castingModel) {
    out.push({
      severity: 'info',
      code: C.shadowsUnused,
      message: 'Models cast shadows but no directional light has castShadow',
      at: [],
    });
  }
  return out;
}

/** Layer-5 and lint problems of one document (without `file`). */
export function lintDocument(doc: Doc, ctx: ProjectContext): Problem[] {
  switch (doc.kind) {
    case 'asset':
      return finishDrafts(doc, lintAsset(doc, ctx));
    case 'screen':
      return finishDrafts(doc, [
        ...lintScreen(doc, ctx),
        ...lintTextSize(doc, ctx),
        ...lintTimers(doc),
        ...lintTextContrast(doc, ctx),
        ...lintTouchTargets(doc, ctx),
        ...lint2dNodes(doc),
      ]);
    case 'component':
      return finishDrafts(doc, [
        ...lintTextSize(doc, ctx),
        ...lintUnusedComponent(doc, ctx),
        ...lintTimers(doc),
        ...lintTextContrast(doc, ctx),
        ...lintTouchTargets(doc, ctx),
        ...lint2dNodes(doc),
      ]);
    case 'project':
      return finishDrafts(doc, lintFontFallback(ctx));
    case 'scene3d':
      return finishDrafts(doc, [...lintScene3d(doc, ctx), ...lintTimers(doc)]);
    case 'strings':
      return finishDrafts(doc, lintStrings(doc, ctx));
    case 'data':
      return finishDrafts(doc, [...lintSequences(doc, ctx), ...lintUnusedData(doc, ctx)]);
    default:
      return [];
  }
}
