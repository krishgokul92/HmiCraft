/**
 * Problems of a data document's CAN catalog and its links (P1, 02 § 2.13.1): fields linked to a
 * message or signal the catalog lacks, links on fields whose type a signal cannot give,
 * repeated message names or ids, repeated signal names, standard ids above 0x7FF, signals whose
 * bits do not fit the message, two fields fed by one signal, and time limits that are missing or
 * over before the message has brought every value again.
 */
import type { CanMessageDef } from './dbc';
import type { ProblemDraft } from './expressions';
import { isJsonObject, type JsonPath } from './json';
import type { JsonObject } from './types';

export const CAN_CODES = {
  /** A field's `can` names a message or signal the document's catalog does not have. */
  unknownSignal: 'semantic.canUnknownSignal',
  /** `can` on a value field whose type is not number, integer, boolean or string. */
  fieldType: 'semantic.canFieldType',
  /** Two messages with one name, or one id. */
  duplicateMessage: 'semantic.canDuplicateMessage',
  /** Two signals with one name in a message. */
  duplicateSignal: 'semantic.canDuplicateSignal',
  /** A standard (11-bit) id above 0x7FF. */
  idRange: 'semantic.canIdRange',
  /** A signal whose bits run past the message's length. */
  signalOutside: 'semantic.canSignalOutside',
  /** Two fields take their value from one signal. */
  sharedSignal: 'semantic.canSharedSignal',
  /** A message sent in cycles feeds fields, and nothing says how long its values stand. */
  noTimeout: 'semantic.canNoTimeout',
  /** A time limit that is over before the next frame comes. */
  shortTimeout: 'semantic.canShortTimeout',
  /** `setData` on a field whose message has a time limit: what it writes goes after that time. */
  writtenTimeout: 'semantic.canWrittenTimeout',
} as const;

const C = CAN_CODES;

/** How often a message comes; without `cycleMs` it is taken to be 100 ms (02 § 2.13.1). */
const cycleOf = (message: JsonObject): number =>
  typeof message['cycleMs'] === 'number' ? message['cycleMs'] : 100;

/** A warning about several messages names this many of them. */
const NAMED_MESSAGES = 3;

/** The signals of a data document's catalog that feed fields, by message. */
export function linkedSignals(data: JsonObject): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  walkDataFields(data['fields'], (_path, def) => {
    const link = def['can'];
    if (!isJsonObject(link) || typeof link['message'] !== 'string') return;
    const signals = out.get(link['message']) ?? new Set();
    out.set(link['message'], signals.add(String(link['signal'])));
  });
  return out;
}

/**
 * The time after which a message has brought each of `signals` once: how often it comes or, when
 * one of them is multiplexed, a round of all its pages, as they come one after the other.
 */
function canRoundMs(message: JsonObject, signals: ReadonlySet<string> | undefined): number {
  const all = Array.isArray(message['signals']) ? message['signals'].filter(isJsonObject) : [];
  const paged = all.filter((s) => typeof s['multiplexValue'] === 'number');
  if (!paged.some((s) => signals?.has(String(s['name'])))) return cycleOf(message);
  return cycleOf(message) * new Set(paged.map((s) => s['multiplexValue'])).size;
}

/**
 * The usual time limit of a message whose `signals` feed fields: each of them stayed away five
 * times in a row, and at least a second went by.
 */
export function usualCanTimeout(
  message: JsonObject | CanMessageDef,
  signals: ReadonlySet<string> | undefined,
): number {
  return Math.max(1000, Math.ceil(5 * canRoundMs(message as JsonObject, signals)));
}

/**
 * The messages of a data document's catalog that come in cycles, feed fields and have no time
 * limit (05 § 5.9.1): their name, their place in the catalog and the limit that is usual for them.
 */
export function messagesWithoutTimeout(
  data: JsonObject,
): { name: string; index: number; usual: number }[] {
  const can = data['can'];
  const list = isJsonObject(can) && Array.isArray(can['messages']) ? can['messages'] : [];
  const linked = linkedSignals(data);
  return list.flatMap((m, index) => {
    if (!isJsonObject(m) || typeof m['name'] !== 'string') return [];
    const signals = linked.get(m['name']);
    // `delete`: a message that is listed twice counts once.
    if (!linked.delete(m['name']) || m['cycleMs'] === 0 || m['timeoutMs'] !== undefined) return [];
    return [{ name: m['name'], index, usual: usualCanTimeout(m, signals) }];
  });
}

/** Types a CAN signal can give a value field (02 § 2.13.1). */
const LINKABLE_TYPES = new Set(['number', 'integer', 'boolean', 'string']);

/** CAN FD lengths are steps of these sizes. */
const FD_LENGTHS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 12, 16, 20, 24, 32, 48, 64];

/**
 * The bytes a signal reaches, as `[first, last]`: little-endian signals count up from the start
 * bit; big-endian ones start at their most significant bit and count down, jumping to the next
 * byte's top bit (DBC numbering).
 */
export function canSignalBytes(start: number, length: number, big: boolean): [number, number] {
  if (!big) return [Math.floor(start / 8), Math.floor((start + length - 1) / 8)];
  let pos = start;
  for (let i = 1; i < length; i++) pos = pos % 8 === 0 ? pos + 15 : pos - 1;
  return [Math.floor(start / 8), Math.floor(pos / 8)];
}

/** Each field with its path in `fields` (object fields included) and its JSON path. */
export function walkDataFields(
  fields: unknown,
  visit: (name: string, def: JsonObject, at: JsonPath) => void,
  prefix = '',
  at: JsonPath = ['fields'],
): void {
  if (!isJsonObject(fields)) return;
  for (const [name, def] of Object.entries(fields)) {
    if (!isJsonObject(def)) continue;
    const path = prefix === '' ? name : `${prefix}.${name}`;
    visit(path, def, [...at, name]);
    if (def['kind'] === 'object')
      walkDataFields(def['fields'], visit, path, [...at, name, 'fields']);
  }
}

export function checkCan(data: JsonObject): ProblemDraft[] {
  const out: ProblemDraft[] = [];
  const can = isJsonObject(data['can']) ? data['can'] : undefined;
  const messages = can !== undefined && Array.isArray(can['messages']) ? can['messages'] : [];
  const signalsOf = new Map<string, Set<string>>();
  const names = new Set<string>();
  const ids = new Map<string, string>();
  messages.forEach((m, i) => {
    if (!isJsonObject(m)) return;
    const name = typeof m['name'] === 'string' ? m['name'] : '';
    const id = typeof m['id'] === 'number' ? m['id'] : 0;
    const extended = m['extended'] === true;
    const at: JsonPath = ['can', 'messages', i];
    if (names.has(name)) {
      out.push({
        severity: 'error',
        code: C.duplicateMessage,
        message: `CAN message "${name}" is listed twice`,
        at: [...at, 'name'],
      });
    }
    names.add(name);
    const idKey = `${extended ? 'x' : 's'}${id}`;
    const other = ids.get(idKey);
    if (other !== undefined) {
      out.push({
        severity: 'error',
        code: C.duplicateMessage,
        message: `CAN messages "${other}" and "${name}" have the same id 0x${id.toString(16).toUpperCase()}`,
        at: [...at, 'id'],
      });
    } else ids.set(idKey, name);
    if (!extended && id > 0x7ff) {
      out.push({
        severity: 'error',
        code: C.idRange,
        message: `CAN message "${name}": id 0x${id.toString(16).toUpperCase()} needs "extended" (standard ids go up to 0x7FF)`,
        at: [...at, 'id'],
      });
    }
    const fd = m['fd'] === true;
    const length = typeof m['length'] === 'number' ? m['length'] : 8;
    if ((!fd && length > 8) || !FD_LENGTHS.includes(length)) {
      out.push({
        severity: 'error',
        code: C.signalOutside,
        message: fd
          ? `CAN FD message "${name}": ${length} bytes is not a CAN FD length (${FD_LENGTHS.slice(9).join(', ')})`
          : `CAN message "${name}": ${length} bytes needs "fd" (classic CAN carries up to 8)`,
        at: [...at, 'length'],
      });
    }
    const sigNames = new Set<string>();
    const signals = Array.isArray(m['signals']) ? m['signals'] : [];
    signals.forEach((s, k) => {
      if (!isJsonObject(s)) return;
      const sig = typeof s['name'] === 'string' ? s['name'] : '';
      const sat: JsonPath = [...at, 'signals', k];
      if (sigNames.has(sig)) {
        out.push({
          severity: 'error',
          code: C.duplicateSignal,
          message: `CAN message "${name}" lists signal "${sig}" twice`,
          at: [...sat, 'name'],
        });
      }
      sigNames.add(sig);
      const start = typeof s['start'] === 'number' ? s['start'] : 0;
      const bits = typeof s['length'] === 'number' ? s['length'] : 1;
      const [first, last] = canSignalBytes(start, bits, s['byteOrder'] === 'big');
      if (
        first < 0 ||
        last >= length ||
        (s['valueType'] === 'float32' && bits !== 32) ||
        (s['valueType'] === 'float64' && bits !== 64)
      ) {
        out.push({
          severity: 'error',
          code: C.signalOutside,
          message:
            last >= length
              ? `CAN signal "${name}.${sig}" reaches byte ${last}, past the message's ${length} bytes`
              : `CAN signal "${name}.${sig}": a ${String(s['valueType'])} takes ${s['valueType'] === 'float32' ? 32 : 64} bits`,
          at: [...sat, 'start'],
        });
      }
    });
    if (!signalsOf.has(name)) signalsOf.set(name, sigNames);
  });
  const fedBy = new Map<string, string>();
  walkDataFields(data['fields'], (path, def, at) => {
    const link = def['can'];
    if (!isJsonObject(link)) return;
    const message = typeof link['message'] === 'string' ? link['message'] : '';
    const signal = typeof link['signal'] === 'string' ? link['signal'] : '';
    const sigs = signalsOf.get(message);
    if (sigs === undefined || !sigs.has(signal)) {
      out.push({
        severity: 'error',
        code: C.unknownSignal,
        message:
          sigs === undefined
            ? `Field "${path}" takes its value from CAN message "${message}", which this data source's catalog does not have`
            : `Field "${path}" takes its value from CAN signal "${message}.${signal}", which this data source's catalog does not have`,
        at: [...at, 'can'],
      });
    }
    if (def['kind'] === 'value' && !LINKABLE_TYPES.has(String(def['type']))) {
      out.push({
        severity: 'error',
        code: C.fieldType,
        message: `Field "${path}" is a ${String(def['type'])}; a CAN signal gives a number, integer, boolean or string`,
        at: [...at, 'can'],
      });
    }
    const key = `${message}.${signal}`;
    const first = fedBy.get(key);
    if (first !== undefined) {
      out.push({
        severity: 'warning',
        code: C.sharedSignal,
        message: `Fields "${first}" and "${path}" both take their value from CAN signal ${key}; writes to either send it`,
        at: [...at, 'can'],
      });
    } else fedBy.set(key, path);
  });
  const linked = linkedSignals(data);
  messages.forEach((m, i) => {
    if (!isJsonObject(m) || typeof m['name'] !== 'string') return;
    const signals = linked.get(m['name']);
    // `delete`: one warning for a message that is listed twice.
    if (!linked.delete(m['name'])) return;
    const round = canRoundMs(m, signals);
    const limit = m['timeoutMs'];
    if (round > 0 && typeof limit === 'number' && limit > 0 && limit <= round) {
      const every =
        round > cycleOf(m)
          ? `brings a multiplexed value every ${round} ms`
          : `comes every ${round} ms`;
      out.push({
        severity: 'warning',
        code: C.shortTimeout,
        message: `CAN message "${m['name']}" ${every}, but its values stand only ${limit} ms: they come and go`,
        at: ['can', 'messages', i, 'timeoutMs'],
      });
    }
  });
  // One warning for all of them: a project from before there were time limits has none at all.
  const unlimited = messagesWithoutTimeout(data);
  if (unlimited.length === 1) {
    out.push({
      severity: 'warning',
      code: C.noTimeout,
      message: `CAN message "${unlimited[0]!.name}" has no time limit: when it stops coming, the display keeps its last values for ever`,
      at: ['can', 'messages', unlimited[0]!.index],
    });
  } else if (unlimited.length > 1) {
    const names = unlimited.slice(0, NAMED_MESSAGES).map((m) => `"${m.name}"`);
    if (unlimited.length > names.length) names.push(`${unlimited.length - names.length} more`);
    out.push({
      severity: 'warning',
      code: C.noTimeout,
      message: `${unlimited.length} CAN messages have no time limit (${names.join(', ')}): when one stops coming, the display keeps its last values for ever`,
      at: ['can', 'messages'],
    });
  }
  return out;
}
