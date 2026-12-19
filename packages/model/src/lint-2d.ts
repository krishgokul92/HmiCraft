/**
 * P1 2D lint (07 § 7.9) for the 2D P1 features of 01 § 1.6:
 *
 * - `lint.pathData` (warning): a `path` node's literal `d` has a syntax error. The runtime draws
 *   the path up to the last complete segment before it (SVG 2 error handling, 02 § 2.6.7).
 * - `lint.virtualizeIgnored` (info): `virtualize: true` on a repeater whose `layout` is not
 *   `stack`, or that wraps: it instantiates every item (02 § 2.6.11; see runtime-core's
 *   `virtual.ts`).
 * - `lint.guideHidden` (warning): the motion guide a node follows, or a group around it, has
 *   `visible: false`. It has no box then, so the node stays at its own place (05 § 5.4.6).
 * - `lint.guideCycle` (warning): a motion guide that moves with the node that follows it.
 * - `lint.fontFallbackMissing` (warning, on the project): a family in
 *   `settings.fontFallback` that no font asset of the project provides (02 § 2.11). The player
 *   can then only use it where the system has a font of that name.
 */
import { parsePathData } from '@hmicraft/schema';
import type { ProjectContext } from './context';
import type { ProblemDraft } from './expressions';
import { isJsonObject } from './json';
import { nodeIndex, walkNodes } from './tree';
import type { Doc, JsonObject } from './types';

export const LINT_2D_CODES = {
  /** P1: a path's `d` has a syntax error; it is drawn up to the error (warning). */
  pathData: 'lint.pathData',
  /** P1: `virtualize` on a repeater that is not a non-wrapping stack has no effect (info). */
  virtualizeIgnored: 'lint.virtualizeIgnored',
  /** P1: a motion guide that is hidden gives its followers no place (warning). */
  guideHidden: 'lint.guideHidden',
  /** P1: a motion guide that moves with its own follower (warning). */
  guideCycle: 'lint.guideCycle',
  /** P1: a per-locale fallback family no font asset provides (warning, on the project). */
  fontFallbackMissing: 'lint.fontFallbackMissing',
} as const;

/** Motion guides that give their followers no place (05 § 5.4.6). */
function lintGuides(doc: Doc): ProblemDraft[] {
  const out: ProblemDraft[] = [];
  const nodes = nodeIndex(doc.data);
  const guideOf = (n: JsonObject | undefined): string | undefined => {
    const g = isJsonObject(n?.['props']) ? n['props']['guide'] : undefined;
    return typeof g === 'string' && nodes.has(g) ? g : undefined;
  };
  /** The node and its parents, innermost first. */
  const line = (id: string): string[] => {
    const ids: string[] = [];
    for (let at: string | undefined = id; at !== undefined;) {
      ids.push(at);
      const parent: unknown = nodes.get(at)?.parent?.['id'];
      at = typeof parent === 'string' && !ids.includes(parent) ? parent : undefined;
    }
    return ids;
  };
  /** Does `id` move with `start`, through parents and guides? */
  const follows = (id: string, start: string, seen: Set<string>): boolean =>
    line(id).some((x) => {
      if (x === start) return true;
      const g = guideOf(nodes.get(x)?.node);
      if (g === undefined || seen.has(x)) return false;
      seen.add(x);
      return follows(g, start, seen);
    });
  for (const [id, loc] of nodes) {
    const guide = guideOf(loc.node);
    if (guide === undefined) continue;
    const at = [...loc.path, 'props', 'guide'];
    const name = String(nodes.get(guide)?.node['name'] ?? guide);
    if (follows(guide, id, new Set())) {
      out.push({
        severity: 'warning',
        code: LINT_2D_CODES.guideCycle,
        message: `The guide "${name}" moves with the node that follows it: the node stays at its own place`,
        at,
      });
    } else if (
      line(guide).some((x) => {
        const p = nodes.get(x)?.node['props'];
        return isJsonObject(p) && p['visible'] === false;
      })
    ) {
      out.push({
        severity: 'warning',
        code: LINT_2D_CODES.guideHidden,
        message: `The guide "${name}" is not visible, so the node stays at its own place. To hide a guide, take away its fill and stroke`,
        at,
      });
    }
  }
  return out;
}

/** Path data, virtualization and motion guide problems of a screen or component. */
export function lint2dNodes(doc: Doc): ProblemDraft[] {
  const out: ProblemDraft[] = lintGuides(doc);
  walkNodes(doc.data, (node, loc) => {
    const props = node['props'];
    if (!isJsonObject(props)) return;
    if (node['type'] === 'path' && typeof props['d'] === 'string') {
      const error = parsePathData(props['d']).error;
      if (error !== null) {
        out.push({
          severity: 'warning',
          code: LINT_2D_CODES.pathData,
          message: `Path data has an error at character ${error.offset + 1} (${error.message}); the path is drawn up to it`,
          at: [...loc.path, 'props', 'd'],
        });
      }
    }
    if (node['type'] === 'repeater' && props['virtualize'] === true) {
      // props.json default layout of a repeater: stack.
      const layout = props['layout'] ?? 'stack';
      if (layout !== 'stack' || props['wrap'] === true) {
        out.push({
          severity: 'info',
          code: LINT_2D_CODES.virtualizeIgnored,
          message:
            'virtualize only applies to a repeater with layout "stack" that does not wrap; every item is built',
          at: [...loc.path, 'props', 'virtualize'],
        });
      }
    }
  });
  return out;
}

/** Fallback families of `settings.fontFallback` that no font asset provides. */
export function lintFontFallback(ctx: ProjectContext): ProblemDraft[] {
  const settings = ctx.project?.['settings'];
  const table = isJsonObject(settings) ? settings['fontFallback'] : undefined;
  if (!isJsonObject(table)) return [];
  const families = new Set<string>();
  for (const meta of ctx.assets.values()) {
    if (meta['kind'] === 'font' && typeof meta['family'] === 'string') families.add(meta['family']);
  }
  const out: ProblemDraft[] = [];
  for (const [locale, list] of Object.entries(table)) {
    if (!Array.isArray(list)) continue;
    list.forEach((family, i) => {
      if (typeof family !== 'string' || family.trim() === '' || families.has(family.trim())) return;
      out.push({
        severity: 'warning',
        code: LINT_2D_CODES.fontFallbackMissing,
        message: `Fallback font "${family}" for ${locale} is not a font asset of the project; it is only used where the system has it`,
        at: ['settings', 'fontFallback', locale, i],
      });
    });
  }
  return out;
}
