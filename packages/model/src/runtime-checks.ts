/**
 * Checks of P1 runtime features (validation layer 4, 04 § 4.6):
 *
 * - `smoothMs` (02 § 2.3, 05 § 5.2) eases only bindings of node props and of state overrides of
 *   props: elsewhere (params, item params, action arguments, `$t` args, animation keys) it has
 *   no effect; on a prop that does not interpolate (02 § 2.2) the value switches at once.
 * - `await` (03 § 3.3, 05 § 5.13): a `navigate` that replaces or resets the navigator showing the
 *   trigger's own screen destroys the trigger's instance, so the rest of the list never runs; an
 *   awaited animation or clip that loops forever waits until it is stopped.
 * - Plural forms in strings (02 § 2.11): malformed plural blocks, and cases the locale never
 *   selects (its CLDR categories).
 */
import { hasPluralRules, parseMessage, pluralCategories, type MessagePart } from '@hmicraft/expr';
import { getInterpolation } from '@hmicraft/schema';

import type { ProblemDraft } from './expressions';
import { isJsonObject, type JsonPath } from './json';
import { walkActions } from './logic-walk';
import { nodeIndex, walkNodes } from './tree';
import type { Doc, JsonObject } from './types';

export const RUNTIME_CHECK_CODES = {
  /** `smoothMs` on a binding that is not a prop or state-override value: no effect (warning). */
  smoothIgnored: 'semantic.smoothIgnored',
  /** `smoothMs` on a prop that does not interpolate: the value switches at once (warning). */
  smoothNotInterpolable: 'semantic.smoothNotInterpolable',
  /** An awaited `navigate` replaces the trigger's own screen: the rest never runs (warning). */
  awaitNeverResumes: 'semantic.awaitNeverResumes',
  /** An awaited animation or clip loops forever: the list waits until it is stopped (info). */
  awaitUntilStopped: 'semantic.awaitUntilStopped',
  /** A strings value with a malformed plural block (error). */
  pluralSyntax: 'semantic.pluralSyntax',
  /** A plural case the string's locale never selects, e.g. `few` in en-US (warning). */
  pluralCategory: 'semantic.pluralCategory',
} as const;

const C = RUNTIME_CHECK_CODES;

function isSmoothed(v: unknown): v is JsonObject {
  return isJsonObject(v) && typeof v['$bind'] === 'string' && Object.hasOwn(v, 'smoothMs');
}

/** Calls `fn` for every `$bind` object with `smoothMs` in a JSON value. */
function eachSmoothed(
  value: unknown,
  path: JsonPath,
  fn: (binding: JsonObject, path: JsonPath) => void,
): void {
  if (Array.isArray(value)) {
    value.forEach((v, i) => eachSmoothed(v, [...path, i], fn));
    return;
  }
  if (!isJsonObject(value)) return;
  if (isSmoothed(value)) fn(value, path);
  for (const [k, v] of Object.entries(value)) {
    if (typeof v === 'object' && v !== null) eachSmoothed(v, [...path, k], fn);
  }
}

function notInterpolable(type: string, prop: string): boolean {
  return getInterpolation(type, prop) === 'switch';
}

/** `smoothMs` checks of a screen, component or scene. */
function checkSmooth(data: JsonObject, out: ProblemDraft[]): void {
  const allowed = new Set<JsonObject>();
  const nodes = nodeIndex(data);
  walkNodes(data, (node, loc) => {
    const props = node['props'];
    const type = node['type'];
    if (!isJsonObject(props) || typeof type !== 'string') return;
    for (const [prop, v] of Object.entries(props)) {
      if (!isSmoothed(v)) continue;
      allowed.add(v);
      if (notInterpolable(type, prop)) {
        out.push({
          severity: 'warning',
          code: C.smoothNotInterpolable,
          message: `"${prop}" does not interpolate, so smoothMs has no effect: it switches at once`,
          at: [...loc.path, 'props', prop, 'smoothMs'],
        });
      }
    }
  });
  const groups = data['stateGroups'];
  if (Array.isArray(groups)) {
    groups.forEach((g, gi) => {
      if (!isJsonObject(g) || !Array.isArray(g['states'])) return;
      g['states'].forEach((s, si) => {
        if (!isJsonObject(s) || !Array.isArray(s['overrides'])) return;
        s['overrides'].forEach((o, oi) => {
          if (!isJsonObject(o) || typeof o['prop'] !== 'string' || !isSmoothed(o['value'])) return;
          allowed.add(o['value']);
          const target = typeof o['target'] === 'string' ? nodes.get(o['target']) : undefined;
          const type = target?.node['type'];
          if (typeof type === 'string' && notInterpolable(type, o['prop'])) {
            out.push({
              severity: 'warning',
              code: C.smoothNotInterpolable,
              message: `"${o['prop']}" does not interpolate, so smoothMs has no effect: it switches at once`,
              at: ['stateGroups', gi, 'states', si, 'overrides', oi, 'value', 'smoothMs'],
            });
          }
        });
      });
    });
  }
  // P1: the weight of an animation layer (03 § 3.5).
  const layers = data['animationLayers'];
  if (Array.isArray(layers)) {
    for (const l of layers)
      if (isJsonObject(l) && isSmoothed(l['weight'])) allowed.add(l['weight']);
  }
  eachSmoothed(data, [], (binding, path) => {
    if (allowed.has(binding)) return;
    out.push({
      severity: 'warning',
      code: C.smoothIgnored,
      message:
        'smoothMs only eases bindings of props, state overrides and animation layer weights; it has no effect here',
      at: [...path, 'smoothMs'],
    });
  });
}

/** Does an animation of the document loop forever (`loop` ≠ none, `repeat` 0)? */
function loopsForever(data: JsonObject, name: string, loopOverride: unknown): boolean {
  const anims = data['animations'];
  if (!Array.isArray(anims)) return false;
  const a = anims.find((x) => isJsonObject(x) && x['name'] === name);
  if (!isJsonObject(a)) return false;
  const loop = loopOverride ?? a['loop'] ?? 'none';
  const repeat = typeof a['repeat'] === 'number' ? a['repeat'] : 0;
  return loop !== 'none' && repeat === 0;
}

/** `await` checks of a screen or component (scenes have no navigation, but clips). */
function checkAwait(doc: Doc, out: ProblemDraft[]): void {
  walkActions(doc.data, (a, path) => {
    if (a['await'] !== true) return;
    switch (a['action']) {
      case 'navigate': {
        const mode = a['mode'] ?? 'push';
        const host = a['host'];
        // The current navigator (or the root one) shows the trigger's own screen: replacing or
        // resetting it destroys the instance holding the rest of the list (05 § 5.13).
        if (
          (doc.kind === 'screen' || doc.kind === 'component') &&
          (mode === 'replace' || mode === 'reset') &&
          (host === undefined || host === 'root')
        ) {
          out.push({
            severity: 'warning',
            code: C.awaitNeverResumes,
            message: `navigate (${String(mode)}) replaces the screen this trigger belongs to, so the actions after it never run`,
            at: [...path, 'await'],
          });
        }
        return;
      }
      case 'playAnimation': {
        const name = a['animation'];
        if (
          a['target'] === undefined &&
          typeof name === 'string' &&
          loopsForever(doc.data, name, a['loop'])
        ) {
          out.push({
            severity: 'info',
            code: C.awaitUntilStopped,
            message: `"${name}" loops forever: the actions after it wait until it is stopped`,
            at: [...path, 'await'],
          });
        }
        return;
      }
      case 'playClip': {
        const loop = a['loop'] ?? 'none';
        if (loop !== 'none') {
          out.push({
            severity: 'info',
            code: C.awaitUntilStopped,
            message: `The clip loops (${String(loop)}): the actions after it wait until stopClip`,
            at: [...path, 'await'],
          });
        }
        return;
      }
      default:
        return;
    }
  });
}

/** The case keys of every plural block, nested ones too. */
function caseKeys(parts: readonly MessagePart[], out: string[]): void {
  for (const p of parts) {
    if (p.kind !== 'plural') continue;
    for (const c of p.cases) {
      out.push(c.key);
      caseKeys(c.parts, out);
    }
  }
}

/** Plural-form checks of a strings document (02 § 2.11). */
function checkPlurals(doc: Doc, out: ProblemDraft[]): void {
  const locale = typeof doc.data['locale'] === 'string' ? doc.data['locale'] : undefined;
  const table = doc.data['strings'];
  if (!isJsonObject(table)) return;
  const used =
    locale !== undefined && hasPluralRules(locale)
      ? new Set<string>(pluralCategories(locale))
      : null;
  for (const [key, value] of Object.entries(table)) {
    if (typeof value !== 'string' || !value.includes('plural')) continue;
    const parsed = parseMessage(value);
    if (!parsed.ok) {
      out.push({
        severity: 'error',
        code: C.pluralSyntax,
        message: `${parsed.message} (at character ${parsed.start + 1})`,
        at: ['strings', key],
      });
      continue;
    }
    if (used === null) continue;
    const keys: string[] = [];
    caseKeys(parsed.parts, keys);
    const unused = [...new Set(keys.filter((k) => !k.startsWith('=') && !used.has(k)))];
    if (unused.length > 0) {
      out.push({
        severity: 'warning',
        code: C.pluralCategory,
        message: `${locale ?? ''} never selects ${unused.map((k) => `"${k}"`).join(', ')} (it uses ${[...used].join(', ')})`,
        at: ['strings', key],
      });
    }
  }
}

/** The P1 runtime checks of one document. */
export function checkRuntimeFeatures(doc: Doc): ProblemDraft[] {
  const out: ProblemDraft[] = [];
  switch (doc.kind) {
    case 'screen':
    case 'component':
    case 'scene3d':
      checkSmooth(doc.data, out);
      checkAwait(doc, out);
      break;
    case 'strings':
      checkPlurals(doc, out);
      break;
    default:
      break;
  }
  return out;
}
