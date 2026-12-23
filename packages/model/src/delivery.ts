/**
 * What a program outside the editor gets of a data document: a package for a car, a Windows
 * program, a web export. The documents of the project itself stay as they are.
 *
 * - **The external feed** (08 § 8.5) only where the program connects it: its address names a
 *   computer on the desk or in a lab, and may hold a password.
 * - **The notes of a CAN catalog** never: the name of the DBC file it came from, and the comments
 *   in it. No program reads them, and they are often not meant for everyone who gets the design.
 */
import { isJsonObject } from './json';
import type { JsonObject, JsonValue } from './types';

/** Fields of a catalog, its messages and their signals that only people read. */
const CAN_NOTES: ReadonlySet<string> = new Set(['catalog', 'comment']);

function without(o: Readonly<JsonObject>, left: ReadonlySet<string>): JsonObject {
  return Object.fromEntries(Object.entries(o).filter(([k]) => !left.has(k)));
}

const each = (list: JsonValue | undefined, change: (o: JsonObject) => JsonObject): JsonValue[] =>
  Array.isArray(list) ? list.map((item) => (isJsonObject(item) ? change(item) : item)) : [];

function withoutNotes(can: JsonObject): JsonObject {
  const out = without(can, CAN_NOTES);
  if (Array.isArray(out['messages'])) {
    out['messages'] = each(out['messages'], (message) => {
      const m = without(message, CAN_NOTES);
      if (Array.isArray(m['signals']))
        m['signals'] = each(m['signals'], (signal) => without(signal, CAN_NOTES));
      return m;
    });
  }
  return out;
}

/** The data document `data` as it leaves the editor; `feed`: the program connects its feed. */
export function deliveredData(
  data: Readonly<JsonObject>,
  options: { feed: boolean },
): Readonly<JsonObject> {
  const out: JsonObject = {};
  for (const [key, value] of Object.entries(data)) {
    // A feed that is off is not connected anywhere.
    if (key === 'feed') {
      if (options.feed && isJsonObject(value) && value['enabled'] === true) out[key] = value;
    } else out[key] = key === 'can' && isJsonObject(value) ? withoutNotes(value) : value;
  }
  return out;
}
