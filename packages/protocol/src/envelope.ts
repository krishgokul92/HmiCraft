/**
 * The message envelope (08 § 8.3): `{ v, type, seq, re, payload }`.
 *
 * `seq` increases per sender, starting at 1. `re` is the `seq` of the message being answered,
 * or null. A different `v` closes the session with an error; an unknown `type` is ignored with
 * a warning, so newer and older builds can coexist.
 */

/** The protocol version this package speaks. */
export const PROTOCOL_VERSION = 1;

export interface Envelope<T extends string = string, P = unknown> {
  readonly v: number;
  readonly type: T;
  readonly seq: number;
  readonly re: number | null;
  readonly payload: P;
}

/** Result of checking a decoded message. */
export type EnvelopeCheck =
  | { ok: true; envelope: Envelope }
  | { ok: false; reason: 'malformed'; message: string }
  | { ok: false; reason: 'version'; version: unknown; message: string };

function isRecord(v: unknown): v is Readonly<Record<string, unknown>> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isSeq(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0;
}

/**
 * Checks the shape of a decoded message. The version is checked first, so a peer with a
 * different envelope layout is reported as a version mismatch whenever it sends a `v`.
 */
export function checkEnvelope(data: unknown): EnvelopeCheck {
  if (!isRecord(data)) return { ok: false, reason: 'malformed', message: 'not an object' };
  const v = data['v'];
  if (v !== PROTOCOL_VERSION) {
    if (v === undefined) return { ok: false, reason: 'malformed', message: 'missing v' };
    return {
      ok: false,
      reason: 'version',
      version: v,
      message: `Protocol version ${JSON.stringify(v)} is not supported (expected ${PROTOCOL_VERSION})`,
    };
  }
  const type = data['type'];
  if (typeof type !== 'string' || type === '') {
    return { ok: false, reason: 'malformed', message: 'missing type' };
  }
  const seq = data['seq'];
  if (!isSeq(seq)) return { ok: false, reason: 'malformed', message: `bad seq in '${type}'` };
  const re = data['re'] ?? null;
  if (re !== null && !isSeq(re)) {
    return { ok: false, reason: 'malformed', message: `bad re in '${type}'` };
  }
  const payload = data['payload'] ?? {};
  if (!isRecord(payload)) {
    return { ok: false, reason: 'malformed', message: `payload of '${type}' is not an object` };
  }
  return { ok: true, envelope: { v, type, seq, re, payload } };
}

/** Builds an envelope of the current version. */
export function envelope<T extends string, P>(
  type: T,
  seq: number,
  re: number | null,
  payload: P,
): Envelope<T, P> {
  return { v: PROTOCOL_VERSION, type, seq, re, payload };
}
