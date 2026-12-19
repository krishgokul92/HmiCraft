/**
 * Documents as values (12.5). A value keeps everything the document says; only expressions, tokens
 * and localized texts get a form of their own, so that the engine finds them without looking at
 * keys, and expressions are already compiled.
 */
import type { TextTable } from './tables';
import { type ExpressionTable } from './tables';
import type { Writer } from './writer';

export type Json =
  null | boolean | number | string | readonly Json[] | { readonly [k: string]: Json };
type JsonObject = { readonly [k: string]: Json };

/** Kinds of documents by their number in the file. */
export const DOCUMENT_KINDS = [
  'project',
  'screen',
  'component',
  'scene3d',
  'tokens',
  'data',
] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

/** Values nest at most this deep (12.5). */
export const MAX_VALUE_DEPTH = 200;

const TAG = {
  null: 0,
  false: 1,
  true: 2,
  whole: 3,
  number: 4,
  text: 5,
  list: 6,
  object: 7,
  expression: 8,
  binding: 9,
  token: 10,
  localized: 11,
} as const;

/** Fields that only the editor and the file format use. */
const LEFT_OUT: ReadonlySet<string> = new Set(['format', 'formatVersion', 'editor', '$schema']);

const isObject = (v: Json | undefined): v is JsonObject =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** A document or a setting that nests too deep to be packed. */
export class TooDeepError extends Error {
  constructor() {
    super(`Values are nested more than ${MAX_VALUE_DEPTH} levels deep`);
  }
}

/**
 * The places of a document that hold expressions (06 § 6.4): objects with `$bind` where the
 * runtime evaluates them, and fields that are an expression as plain text. `$bind` inside other
 * literal data is data.
 */
export interface ExpressionPlaces {
  readonly bindings: ReadonlySet<Json>;
  /** Object → its fields that are expressions. */
  readonly sources: ReadonlyMap<Json, readonly string[]>;
}

export function expressionPlaces(data: JsonObject): ExpressionPlaces {
  const bindings = new Set<Json>();
  const sources = new Map<Json, string[]>();

  const source = (holder: JsonObject, field: string): void => {
    if (typeof holder[field] !== 'string') return;
    const fields = sources.get(holder);
    if (fields === undefined) sources.set(holder, [field]);
    else fields.push(field);
  };
  const value = (v: Json | undefined): void => {
    if (!isObject(v)) return;
    if (typeof v['$bind'] === 'string') bindings.add(v);
    else if (typeof v['$t'] === 'string') values(v['args']);
  };
  const values = (v: Json | undefined): void => {
    if (!isObject(v) || v['$bind'] !== undefined || v['$t'] !== undefined) return;
    Object.values(v).forEach(value);
  };
  const each = (v: Json | undefined, visit: (item: JsonObject) => void): void => {
    if (!Array.isArray(v)) return;
    for (const item of v as readonly Json[]) if (isObject(item)) visit(item);
  };

  const actions = (list: Json | undefined): void =>
    each(list, (action) => {
      for (const [k, v] of Object.entries(action)) {
        if (k === 'action' || k === 'disabled') continue;
        if (action['action'] === 'if' && k === 'when') source(action, k);
        else if (action['action'] === 'if' && (k === 'then' || k === 'else')) actions(v);
        else if (k === 'params' || (k === 'args' && action['action'] === 'emit')) values(v);
        else value(v);
      }
    });
  const triggers = (list: Json | undefined): void =>
    each(list, (trigger) => {
      source(trigger, 'when');
      actions(trigger['do']);
    });
  const node = (n: JsonObject): void => {
    values(n['props']);
    values(n['params']);
    if (n['type'] === 'repeater') {
      values(n['itemParams']);
      source(n, 'itemKey');
    }
    triggers(n['triggers']);
    each(n['children'], node);
  };

  if (isObject(data['root'])) node(data['root']);
  triggers(data['triggers']);
  if (isObject(data['params'])) {
    for (const declared of Object.values(data['params'])) {
      if (isObject(declared)) value(declared['default']);
    }
  }
  each(data['stateGroups'], (group) => {
    each(group['states'], (state) => each(state['overrides'], (o) => value(o['value'])));
    each(group['auto'], (rule) => source(rule, 'when'));
  });
  each(data['animations'], (animation) =>
    each(animation['tracks'], (track) => each(track['keys'], (key) => value(key['v']))),
  );
  each(data['animationLayers'], (layer) => value(layer['weight']));
  return { bindings, sources };
}

const NO_PLACES: ExpressionPlaces = { bindings: new Set(), sources: new Map() };

/** Writes values (12.5) with the tables of a package. */
export class ValueWriter {
  constructor(
    private readonly texts: TextTable,
    private readonly expressions: ExpressionTable,
  ) {}

  /** A document without the fields that the engine does not need. */
  document(out: Writer, data: JsonObject): void {
    const kept = Object.fromEntries(Object.entries(data).filter(([k]) => !LEFT_OUT.has(k)));
    this.write(out, kept, expressionPlaces(kept), 0);
  }

  /** A value without expressions. */
  plain(out: Writer, value: Json): void {
    this.write(out, value, NO_PLACES, 0);
  }

  private write(out: Writer, v: Json, places: ExpressionPlaces, depth: number): void {
    if (depth > MAX_VALUE_DEPTH) throw new TooDeepError();
    switch (typeof v) {
      case 'boolean':
        out.u8(v ? TAG.true : TAG.false);
        return;
      case 'number':
        if (Number.isInteger(v) && Math.abs(v) < 2 ** 31 && !Object.is(v, -0)) {
          out.u8(TAG.whole);
          out.z(v);
        } else {
          out.u8(TAG.number);
          out.f64(v);
        }
        return;
      case 'string':
        out.u8(TAG.text);
        out.v(this.texts.add(v));
        return;
      default:
        break;
    }
    if (v === null) {
      out.u8(TAG.null);
      return;
    }
    if (Array.isArray(v)) {
      const list = v as readonly Json[];
      out.u8(TAG.list);
      out.v(list.length);
      for (const item of list) this.write(out, item, places, depth + 1);
      return;
    }
    const object = v as JsonObject;
    const keys = Object.keys(object);
    if (places.bindings.has(object)) {
      out.u8(TAG.binding);
      this.expressions.write(out, object['$bind'] as string);
      this.fields(
        out,
        object,
        keys.filter((k) => k !== '$bind'),
        places,
        depth,
      );
    } else if (typeof object['$token'] === 'string' && keys.length === 1) {
      out.u8(TAG.token);
      out.v(this.texts.add(object['$token']));
    } else if (
      typeof object['$t'] === 'string' &&
      (keys.length === 1 || (keys.length === 2 && isObject(object['args'])))
    ) {
      out.u8(TAG.localized);
      out.v(this.texts.add(object['$t']));
      const args = isObject(object['args']) ? object['args'] : {};
      this.fields(out, args, Object.keys(args), places, depth);
    } else {
      out.u8(TAG.object);
      this.fields(out, object, keys, places, depth);
    }
  }

  private fields(
    out: Writer,
    object: JsonObject,
    keys: readonly string[],
    places: ExpressionPlaces,
    depth: number,
  ): void {
    const sources = places.sources.get(object) ?? [];
    out.v(keys.length);
    for (const key of keys) {
      out.v(this.texts.add(key));
      const value = object[key] as Json;
      if (sources.includes(key)) {
        out.u8(TAG.expression);
        this.expressions.write(out, value as string);
      } else {
        this.write(out, value, places, depth + 1);
      }
    }
  }
}
