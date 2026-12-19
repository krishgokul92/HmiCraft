/**
 * The rules by which a run of a conformance fixture is compared with its `expected.json`
 * (`conformance/README.md`): today's runner (`conformance.test.ts`) and the native engine's
 * (`native/tools/conformance.ts`) use the same ones.
 */
import type { LogEntry, TraceEntry } from './player';

/** `{"$approx": n}` accepts a relative difference up to this. */
export const RELATIVE_TOLERANCE = 1e-9;

export function isApprox(v: unknown): v is { $approx: number } {
  return (
    typeof v === 'object' &&
    v !== null &&
    !Array.isArray(v) &&
    typeof (v as Record<string, unknown>)['$approx'] === 'number'
  );
}

/**
 * Compares `actual` with `expected`. Numbers must be identical; `{"$approx": n}` accepts a
 * relative difference up to 1e-9 (transcendental results, 05 § 5.15).
 */
export function compare(actual: unknown, expected: unknown, where: string, out: string[]): void {
  if (isApprox(expected)) {
    const e = expected.$approx;
    const ok =
      typeof actual === 'number' &&
      Math.abs(actual - e) <= RELATIVE_TOLERANCE * Math.max(Math.abs(e), Math.abs(actual), 1e-300);
    if (!ok && !(typeof actual === 'number' && e === 0 && Math.abs(actual) <= RELATIVE_TOLERANCE)) {
      out.push(`${where}: expected ≈${e}, got ${JSON.stringify(actual)}`);
    }
    return;
  }
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual) || actual.length !== expected.length) {
      out.push(`${where}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
      return;
    }
    expected.forEach((e, i) => compare(actual[i], e, `${where}[${i}]`, out));
    return;
  }
  if (typeof expected === 'object' && expected !== null) {
    if (typeof actual !== 'object' || actual === null || Array.isArray(actual)) {
      out.push(`${where}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
      return;
    }
    const a = actual as Record<string, unknown>;
    const e = expected as Record<string, unknown>;
    const keys = new Set([...Object.keys(a), ...Object.keys(e)]);
    for (const k of [...keys].sort()) compare(a[k], e[k], `${where}.${k}`, out);
    return;
  }
  if (!Object.is(actual, expected)) {
    out.push(`${where}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

export function isAbsent(v: unknown): boolean {
  return (
    typeof v === 'object' &&
    v !== null &&
    !Array.isArray(v) &&
    (v as Record<string, unknown>)['$absent'] === true
  );
}

/** `{"$partial": true, …}`: only the listed keys of an object field are compared. */
export function isPartial(v: unknown): v is Record<string, unknown> {
  return (
    typeof v === 'object' &&
    v !== null &&
    !Array.isArray(v) &&
    (v as Record<string, unknown>)['$partial'] === true
  );
}

/** A node of the backend's mirror, as `NullRenderBackend` keeps it. */
export interface MirrorNode {
  props: Readonly<Record<string, unknown>>;
}

/**
 * Compares the listed fields of backend mirror nodes (`backend` checkpoints). `live` gives the
 * live nodes of a render node type in creation order.
 */
export function checkBackendNodes(
  live: (type: string) => readonly MirrorNode[],
  want: Record<string, Record<string, unknown>[]>,
  at: string,
  out: string[],
): void {
  for (const [type, nodes] of Object.entries(want)) {
    const actual = live(type);
    if (actual.length !== nodes.length) {
      out.push(`${at} backend ${type}: expected ${nodes.length} nodes, got ${actual.length}`);
      continue;
    }
    nodes.forEach((expected, i) => {
      const node = actual[i] as MirrorNode;
      const where = `${at} backend ${type}[${i}]`;
      for (const [field, value] of Object.entries(expected)) {
        if (field === 'props') {
          for (const [prop, v] of Object.entries(value as Record<string, unknown>)) {
            if (isAbsent(v)) {
              if (Object.hasOwn(node.props, prop)) out.push(`${where}.props.${prop}: was sent`);
            } else {
              compare(node.props[prop], v, `${where}.props.${prop}`, out);
            }
          }
        } else if (isPartial(value)) {
          const actual = (node as unknown as Record<string, unknown>)[field];
          for (const [k, v] of Object.entries(value)) {
            if (k === '$partial') continue;
            const a =
              typeof actual === 'object' && actual !== null
                ? (actual as Record<string, unknown>)[k]
                : undefined;
            compare(a, v, `${where}.${field}.${k}`, out);
          }
        } else {
          compare(
            (node as unknown as Record<string, unknown>)[field],
            value,
            `${where}.${field}`,
            out,
          );
        }
      }
    });
  }
}

export function projectLog(
  entry: LogEntry,
  expected: Record<string, unknown> | undefined,
): unknown {
  const out: Record<string, unknown> = { t: entry.t, level: entry.level };
  if (expected === undefined || Object.hasOwn(expected, 'message')) out['message'] = entry.message;
  if (entry.docId !== undefined) out['docId'] = entry.docId;
  if (entry.nodeId !== undefined) out['nodeId'] = entry.nodeId;
  return out;
}

export function projectTrace(entry: TraceEntry): Record<string, unknown> {
  const out: Record<string, unknown> = { t: entry.t, kind: entry.kind };
  if (entry.path !== undefined) out['path'] = entry.path;
  const d = entry.detail;
  if (typeof d === 'object' && d !== null && !Array.isArray(d)) {
    const detail = d as Record<string, unknown>;
    for (const key of ['code', 'prop', 'name', 'group', 'state', 'value', 'key']) {
      if (detail[key] !== undefined) out[key] = detail[key];
    }
  }
  return out;
}
