/**
 * The data contract of a project (Docs/plans/deployment-and-can.md § 3.3): every value the HMI
 * reads and every value it writes back, from the project's data sources (02 § 2.13), with type,
 * unit, range, named values and the CAN signal it comes from. Written as JSON for tools and as a
 * C header for the car's code, which then sets values by name and type.
 */
import type { JsonObject, JsonValue } from '@hmicraft/model';

import { cString, inComment, oneLine, plainJson } from './plain';

export type ContractType =
  'number' | 'integer' | 'boolean' | 'string' | 'color' | 'list' | 'object';

export interface ContractValue {
  /** `data.vehicle.speed` */
  path: string;
  type: ContractType;
  /** How the editor makes it when nothing comes from outside (02 § 2.13). */
  kind: 'value' | 'signal' | 'sequence';
  /** The value at the start, for `value` fields. */
  start?: JsonValue;
  /** How the editor simulates it, for signals and sequences. */
  simulation?: string;
  unit?: string;
  min?: number;
  max?: number;
  /** Raw value → name, from the CAN signal. */
  names?: Readonly<Record<string, string>>;
  /** The value is raw × factor + offset of the frame's bits (05 § 5.9.1). */
  can?: {
    message: string;
    id: number;
    extended: boolean;
    signal: string;
    factor: number;
    offset: number;
    /** How often the message comes; 0: only when something changed. */
    cycleMs?: number;
    /** After that long without a frame the value is gone (null). Absent: the last one stays. */
    timeoutMs?: number;
  };
  /** A `setData` action of the project writes it (or a part of it). */
  writtenByHmi: boolean;
}

export interface DataContract {
  project: string;
  values: ContractValue[];
}

interface CanSignal {
  name: string;
  factor: number;
  offset: number;
  unit?: string;
  min?: number;
  max?: number;
  values?: Record<string, string>;
}

interface CanMessage {
  name: string;
  id: number;
  extended: boolean;
  cycleMs?: number;
  timeoutMs?: number;
  signals: CanSignal[];
}

const obj = (v: unknown): JsonObject | undefined =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as JsonObject) : undefined;
const num = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

function canMessages(data: JsonObject): CanMessage[] {
  const can = obj(data['can']);
  const messages = Array.isArray(can?.['messages']) ? (can['messages'] as JsonValue[]) : [];
  const out: CanMessage[] = [];
  for (const m of messages) {
    const message = obj(m);
    const name = str(message?.['name']);
    const id = num(message?.['id']);
    if (message === undefined || name === undefined || id === undefined) continue;
    const signals: CanSignal[] = [];
    for (const s of Array.isArray(message['signals']) ? (message['signals'] as JsonValue[]) : []) {
      const signal = obj(s);
      const signalName = str(signal?.['name']);
      if (signal === undefined || signalName === undefined) continue;
      const values = obj(signal['values']);
      const entry: CanSignal = {
        name: signalName,
        factor: num(signal['factor']) ?? 1,
        offset: num(signal['offset']) ?? 0,
      };
      const unit = str(signal['unit']);
      const min = num(signal['min']);
      const max = num(signal['max']);
      if (unit !== undefined) entry.unit = unit;
      if (min !== undefined) entry.min = min;
      if (max !== undefined) entry.max = max;
      if (values !== undefined) {
        entry.values = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, String(v)]));
      }
      signals.push(entry);
    }
    const entry: CanMessage = { name, id, extended: message['extended'] === true, signals };
    const cycleMs = num(message['cycleMs']);
    const timeoutMs = num(message['timeoutMs']);
    if (cycleMs !== undefined) entry.cycleMs = cycleMs;
    if (timeoutMs !== undefined && timeoutMs > 0) entry.timeoutMs = timeoutMs;
    out.push(entry);
  }
  return out;
}

/** Every `setData` path with a literal text, anywhere in the project. */
function writtenPaths(docs: readonly { data: Readonly<JsonObject> }[]): Set<string> {
  const out = new Set<string>();
  const walk = (v: JsonValue): void => {
    if (Array.isArray(v)) {
      for (const x of v) walk(x);
      return;
    }
    const o = obj(v);
    if (o === undefined) return;
    const path = str(o['path']);
    if (o['action'] === 'setData' && path !== undefined && path.startsWith('data.')) out.add(path);
    for (const x of Object.values(o)) walk(x);
  };
  for (const d of docs) walk(d.data as JsonObject);
  return out;
}

function simulationOf(field: JsonObject): string | undefined {
  if (field['kind'] === 'signal') {
    const wave = str(field['wave']) ?? 'sine';
    const min = num(field['min']) ?? 0;
    const max = num(field['max']) ?? 1;
    const period = num(field['periodMs']) ?? 1000;
    return wave === 'constant'
      ? `constant ${min}`
      : `${wave} between ${min} and ${max}${wave === 'randomWalk' ? '' : `, every ${period} ms`}`;
  }
  if (field['kind'] === 'sequence') {
    const column = str(field['column']) ?? '?';
    return `the column ${column} of a recording${field['loop'] === true ? ', looping' : ''}`;
  }
  return undefined;
}

/**
 * The contract of the data documents among `docs`; `docs` are all documents of the project, so
 * that the values the HMI writes are found.
 */
export function dataContract(
  projectName: string,
  docs: readonly { kind: string; data: Readonly<JsonObject> }[],
): DataContract {
  const written = writtenPaths(docs);
  const values: ContractValue[] = [];
  const sources = docs
    .filter((d) => d.kind === 'data')
    .map((d) => d.data)
    .filter((d) => typeof d['name'] === 'string')
    .sort((a, b) => String(a['name']).localeCompare(String(b['name'])));
  for (const source of sources) {
    const messages = canMessages(source as JsonObject);
    const visit = (fields: JsonObject, prefix: string): void => {
      for (const [name, def] of Object.entries(fields)) {
        const field = obj(def);
        if (field === undefined) continue;
        const path = `${prefix}.${name}`;
        if (field['kind'] === 'object') {
          visit(obj(field['fields']) ?? {}, path);
          continue;
        }
        const kind =
          field['kind'] === 'signal' || field['kind'] === 'sequence' ? field['kind'] : 'value';
        const type = (str(field['type']) ?? 'number') as ContractType;
        const link = obj(field['can']);
        const message = messages.find((m) => m.name === link?.['message']);
        const signal = message?.signals.find((s) => s.name === link?.['signal']);
        const min = num(field['min']) ?? signal?.min;
        const max = num(field['max']) ?? signal?.max;
        const simulation = simulationOf(field);
        const value: ContractValue = {
          path,
          type,
          kind,
          writtenByHmi: [...written].some((w) => w === path || w.startsWith(`${path}.`)),
        };
        if (kind === 'value' && field['value'] !== undefined) value.start = field['value'];
        if (simulation !== undefined) value.simulation = simulation;
        if (signal?.unit !== undefined && signal.unit !== '') value.unit = signal.unit;
        // A signal's own range, else the CAN signal's.
        const ranged = kind === 'signal' ? field : signal !== undefined ? signal : undefined;
        if (ranged !== undefined) {
          const lo = kind === 'signal' ? (num(field['min']) ?? 0) : min;
          const hi = kind === 'signal' ? (num(field['max']) ?? 1) : max;
          if (lo !== undefined) value.min = lo;
          if (hi !== undefined) value.max = hi;
        }
        if (signal?.values !== undefined) value.names = signal.values;
        if (message !== undefined && signal !== undefined) {
          value.can = {
            message: message.name,
            id: message.id,
            extended: message.extended,
            signal: signal.name,
            factor: signal.factor,
            offset: signal.offset,
          };
          if (message.cycleMs !== undefined) value.can.cycleMs = message.cycleMs;
          if (message.timeoutMs !== undefined) value.can.timeoutMs = message.timeoutMs;
        }
        values.push(value);
      }
    };
    visit(obj(source['fields']) ?? {}, `data.${String(source['name'])}`);
  }
  return { project: projectName, values };
}

/** Number values without a unit or a range: worth a look before the car's team gets them. */
export function contractGaps(contract: DataContract): string[] {
  return contract.values
    .filter((v) => (v.type === 'number' || v.type === 'integer') && v.kind === 'value')
    .filter((v) => v.unit === undefined && (v.min === undefined || v.max === undefined))
    .map((v) => v.path);
}

/**
 * CAN messages of the contract whose last values stay when they stop coming: no time limit in the
 * design, though they come in a cycle.
 */
export function messagesWithoutLimit(contract: DataContract): string[] {
  const names = contract.values
    .filter((v) => v.can !== undefined && v.can.timeoutMs === undefined && v.can.cycleMs !== 0)
    .map((v) => v.can!.message);
  return [...new Set(names)];
}

/**
 * Values that show what the design starts with until the car sets them, and that can look real.
 * Not what the HMI writes itself (its own settings), nor the fields of a CAN message with a time
 * limit: those wait for their first frame.
 */
export function startValues(contract: DataContract): ContractValue[] {
  return contract.values.filter(
    (v) =>
      v.kind === 'value' &&
      !v.writtenByHmi &&
      v.can?.timeoutMs === undefined &&
      (typeof v.start === 'number' ||
        v.start === true ||
        (typeof v.start === 'string' && v.start !== '')),
  );
}

/** `drive_demo` from "Drive Demo": a C name of lower-case letters, digits and `_`. */
export function cName(text: string, fallback = 'hmi'): string {
  const words = text
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter((w) => w !== '')
    .map((w) => w.toLowerCase());
  let name = words.join('_');
  if (name === '') name = fallback;
  if (/^[0-9]/.test(name)) name = `${fallback}_${name}`;
  return name;
}

export interface ContractJsonInfo {
  /** The package's file name and SHA-256, so tools can tell which design the contract belongs to. */
  package: string;
  sha256: string;
}

export function contractJson(contract: DataContract, info: ContractJsonInfo): string {
  return `${plainJson({
    format: 'hmicraft.contract',
    formatVersion: 1,
    project: contract.project,
    package: info.package,
    packageSha256: info.sha256,
    values: contract.values,
  })}\n`;
}

function comment(v: ContractValue): string {
  const parts: string[] = [];
  const range = v.min !== undefined && v.max !== undefined ? `${v.min} to ${v.max}` : undefined;
  if (v.unit !== undefined || range !== undefined) {
    parts.push([v.unit, range].filter((x) => x !== undefined).join(', '));
  }
  parts.push(
    v.type === 'integer'
      ? 'A whole number'
      : v.type === 'number'
        ? 'A number'
        : v.type === 'boolean'
          ? 'Yes or no'
          : v.type === 'string'
            ? 'A text'
            : v.type === 'color'
              ? 'A color, "#RRGGBB"'
              : v.type === 'list'
                ? 'A list, as JSON'
                : 'An object, as JSON',
  );
  if (v.simulation !== undefined) {
    parts.push('No value until the car sets it', `In the editor and with --demo: ${v.simulation}`);
  }
  if (v.kind === 'value' && v.can?.timeoutMs !== undefined) {
    parts.push('No value until its first frame');
  } else if (v.start !== undefined && v.type !== 'list' && v.type !== 'object') {
    parts.push(`At the start: ${oneLine(JSON.stringify(v.start))}`);
  }
  if (v.can !== undefined) {
    const id = `0x${v.can.id.toString(16).toUpperCase()}`;
    const limit =
      v.can.timeoutMs !== undefined ? `, no value after ${v.can.timeoutMs} ms without it` : '';
    parts.push(
      `CAN: ${v.can.message}.${v.can.signal} (${id}${v.can.extended ? ', extended' : ''})${limit}`,
    );
  }
  if (v.writtenByHmi) parts.push('The HMI writes it (artz_on_write)');
  return inComment(parts.join('. '), 600);
}

/** The header `<prefix>_data.h`: a setter for every value, and the paths as macros. */
export function contractHeader(contract: DataContract, prefix: string): string {
  const upper = prefix.toUpperCase();
  const guard = `${upper}_DATA_H`;
  const inline = `${upper}_INLINE`;
  // Every macro once: the header's own, the paths' and the named values'.
  const macros = new Set<string>([guard, inline, `${upper}_CONTRACT_VALUES`]);
  const uniqueMacro = (name: string): string => {
    let n = name;
    for (let i = 2; macros.has(n); i++) n = `${name}_${i}`;
    macros.add(n);
    return n;
  };
  const lines: string[] = [
    `/*`,
    ` * ${prefix}_data.h: the data contract of "${inComment(contract.project, 80)}", made by HmiCraft`,
    ` * from the project's data sources. Do not edit: deploy again when they change.`,
    ` *`,
    ` * A setter for every value the HMI reads, by name and type; call them from the thread of the`,
    ` * graphics context (app/signals.cpp). A value that is not known now, because a sensor or a`,
    ` * service failed, is taken away with artz_set_none and its path; the macros below are the paths.`,
    ` * The values the HMI writes back arrive through artz_on_write with their path. Plain C; C++ can`,
    ` * use it too.`,
    ` */`,
    `#ifndef ${guard}`,
    `#define ${guard}`,
    ``,
    `#include "artz_engine.h"`,
    ``,
    `#if defined(__cplusplus) || (defined(__STDC_VERSION__) && __STDC_VERSION__ >= 199901L)`,
    `#define ${inline} static inline`,
    `#else`,
    `#define ${inline} static __inline`,
    `#endif`,
    ``,
    `/** How many values the contract has. */`,
    `#define ${upper}_CONTRACT_VALUES ${contract.values.length}`,
  ];
  for (const v of contract.values) {
    const macro = uniqueMacro(
      `${upper}_${cName(v.path.replace(/^data\./, ''), 'value').toUpperCase()}`,
    );
    const fn = `${prefix}_set_${macro.slice(upper.length + 1).toLowerCase()}`;
    lines.push('', `/** ${comment(v)}. */`, `#define ${macro} ${cString(v.path)}`);
    switch (v.type) {
      case 'number':
      case 'integer':
        lines.push(
          `${inline} void ${fn}(artz_engine* engine, double value) {`,
          `  artz_set_number(engine, ${macro}, value);`,
          `}`,
        );
        break;
      case 'boolean':
        lines.push(
          `${inline} void ${fn}(artz_engine* engine, int on) { artz_set_bool(engine, ${macro}, on); }`,
        );
        break;
      case 'string':
      case 'color':
        lines.push(
          `${inline} void ${fn}(artz_engine* engine, const char* text) {`,
          `  artz_set_text(engine, ${macro}, text);`,
          `}`,
        );
        break;
      default:
        lines.push(
          `/** 0 if \`json\` is not JSON. */`,
          `${inline} int ${fn}(artz_engine* engine, const char* json) {`,
          `  return artz_set_json(engine, ${macro}, json);`,
          `}`,
        );
    }
    if (v.names !== undefined) {
      for (const [raw, name] of Object.entries(v.names)) {
        const id = uniqueMacro(`${macro}_${cName(name, 'value').toUpperCase()}`);
        // A text field takes the name; a number field the physical value of the raw one.
        const factor = v.can?.factor ?? 1;
        const offset = v.can?.offset ?? 0;
        const value = v.type === 'string' ? cString(name) : String(Number(raw) * factor + offset);
        lines.push(`#define ${id} ${value}`);
      }
    }
  }
  lines.push('', `#endif /* ${guard} */`, '');
  return lines.join('\n');
}
