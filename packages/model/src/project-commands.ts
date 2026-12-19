/**
 * Device profile commands (02 § 2.15): add, change and remove the profiles of
 * `project.hmc.json`. A profile's `id` never changes (expressions may compare `device.id`); the
 * project always keeps at least one profile, and `activeDeviceProfile` always names one of them.
 */
import { cloneJson, deepEqual, isJsonObject } from './json';
import type { Command, DraftProject, JsonObject, JsonValue } from './types';

/** Device classes of 02 § 2.15. */
export const DEVICE_CLASSES = ['embedded', 'desktop', 'android', 'web'] as const;
export type DeviceClass = (typeof DEVICE_CLASSES)[number];

/** The budgets of a profile (07 § 7.9) and the values each accepts (project.schema.json). */
export const DEVICE_LIMITS = [
  { key: 'maxTextureSize', integer: true, min: 1 },
  { key: 'textureMemoryMB', integer: false, min: 0 },
  { key: 'maxTriangles', integer: true, min: 0 },
  { key: 'maxViewports3d', integer: true, min: 0 },
] as const;
export type DeviceLimitKey = (typeof DEVICE_LIMITS)[number]['key'];

const DEVICE_ID_RE = /^dev_[A-Za-z0-9]{1,32}$/;
const PROFILE_FIELDS = new Set(['id', 'name', 'width', 'height', 'dpr', 'class', 'limits']);

/** True for a device profile id (`dev_` plus 1–32 letters and digits, 04 § 4.2). */
export function isDeviceProfileId(id: string): boolean {
  return DEVICE_ID_RE.test(id);
}

/**
 * A readable, unused profile id from a name: `Android phone` → `dev_androidPhone`, then
 * `dev_androidPhone2`… Ids are what expressions compare (`device.id == 'dev_phone'`).
 */
export function deviceProfileIdFor(name: string, isTaken: (id: string) => boolean): string {
  const words = name.replace(/×/g, 'x').match(/[A-Za-z0-9]+/g) ?? [];
  const camel = words
    .map((w, i) =>
      i === 0 ? w.charAt(0).toLowerCase() + w.slice(1) : w.charAt(0).toUpperCase() + w.slice(1),
    )
    .join('')
    .slice(0, 28);
  const stem = `dev_${camel === '' ? 'device' : camel}`;
  if (!isTaken(stem)) return stem;
  for (let n = 2; ; n++) if (!isTaken(`${stem}${n}`)) return `${stem}${n}`;
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Why a profile is not valid (02 § 2.15, project.schema.json `DeviceProfile`), or null. */
export function deviceProfileProblem(profile: JsonObject): string | null {
  for (const k of Object.keys(profile))
    if (!PROFILE_FIELDS.has(k)) return `Unknown device profile field "${k}"`;
  const id = profile['id'];
  if (typeof id !== 'string' || !isDeviceProfileId(id))
    return 'The id must be dev_ followed by 1–32 letters or digits';
  const name = profile['name'];
  if (typeof name !== 'string' || name.trim() === '') return 'The name must not be empty';
  for (const side of ['width', 'height'] as const) {
    const v = profile[side];
    if (!isNum(v) || !Number.isInteger(v) || v < 1)
      return `The ${side} must be a whole number of pixels, 1 or more`;
  }
  const dpr = profile['dpr'];
  if (dpr !== undefined && (!isNum(dpr) || dpr <= 0))
    return 'The pixel ratio (dpr) must be more than 0';
  const cls = profile['class'];
  if (typeof cls !== 'string' || !(DEVICE_CLASSES as readonly string[]).includes(cls))
    return `The class must be one of ${DEVICE_CLASSES.join(', ')}`;
  const limits = profile['limits'];
  if (limits !== undefined) {
    if (!isJsonObject(limits)) return 'The limits must be an object';
    for (const k of Object.keys(limits)) {
      const def = DEVICE_LIMITS.find((l) => l.key === k);
      if (def === undefined) return `Unknown limit "${k}"`;
      const v = limits[k];
      if (!isNum(v) || (def.integer && !Number.isInteger(v)) || v < def.min)
        return `${k} must be ${def.integer ? 'a whole number' : 'a number'}, ${def.min} or more`;
    }
  }
  return null;
}

function draftProject(draft: DraftProject): JsonObject {
  const base = draft.base.listDocs('project')[0];
  const doc = base === undefined ? undefined : draft.doc(base.id);
  if (doc === undefined) throw new Error('The project has no project document');
  return doc;
}

function draftProfiles(project: JsonObject): JsonObject[] {
  if (!Array.isArray(project['deviceProfiles'])) project['deviceProfiles'] = [];
  return (project['deviceProfiles'] as JsonValue[]).filter(isJsonObject);
}

function indexOfProfile(project: JsonObject, id: string): number {
  const list = project['deviceProfiles'];
  return Array.isArray(list) ? list.findIndex((p) => isJsonObject(p) && p['id'] === id) : -1;
}

/**
 * Adds a device profile at the end of `deviceProfiles`. With `activate`, it also becomes the
 * active profile (same undo entry).
 */
export function addDeviceProfile(profile: JsonObject, opts: { activate?: boolean } = {}): Command {
  const problem = deviceProfileProblem(profile);
  if (problem !== null) throw new Error(problem);
  return {
    label: `Add device profile ${String(profile['name'])}`,
    run(draft) {
      const project = draftProject(draft);
      const id = String(profile['id']);
      if (indexOfProfile(project, id) >= 0)
        throw new Error(`Device profile "${id}" already exists`);
      draftProfiles(project);
      (project['deviceProfiles'] as JsonValue[]).push(cloneJson(profile));
      if (opts.activate === true) project['activeDeviceProfile'] = id;
    },
  };
}

/** Fields of a profile that can change; `undefined` removes `dpr` or `limits`. */
export interface DeviceProfileChanges {
  name?: string;
  width?: number;
  height?: number;
  dpr?: number | undefined;
  class?: DeviceClass;
  limits?: Readonly<Partial<Record<DeviceLimitKey, number>>> | undefined;
}

/**
 * Changes fields of a device profile (not its id). The result is validated as a whole. Pass a
 * `coalesceKey` while a field keeps focus.
 */
export function updateDeviceProfile(
  id: string,
  changes: DeviceProfileChanges,
  opts: { coalesceKey?: string } = {},
): Command {
  const cmd: Command = {
    label: `Change device profile ${id}`,
    run(draft) {
      const project = draftProject(draft);
      const i = indexOfProfile(project, id);
      if (i < 0) throw new Error(`No device profile "${id}"`);
      const profile = (project['deviceProfiles'] as JsonObject[])[i]!;
      const name = profile['name'];
      if (typeof name === 'string') this.label = `Change device profile ${name}`;
      for (const [k, v] of Object.entries(changes) as [string, JsonValue | undefined][]) {
        if (k === 'id') throw new Error('A device profile id cannot change');
        if (v === undefined) {
          if (Object.hasOwn(profile, k)) delete profile[k];
        } else if (!Object.hasOwn(profile, k) || !deepEqual(profile[k], v))
          profile[k] = cloneJson(v);
      }
      if (isJsonObject(profile['limits']) && Object.keys(profile['limits']).length === 0)
        delete profile['limits'];
      const problem = deviceProfileProblem(profile);
      if (problem !== null) throw new Error(problem);
    },
  };
  if (opts.coalesceKey !== undefined) cmd.coalesceKey = opts.coalesceKey;
  return cmd;
}

/**
 * Removes a device profile. The last one cannot be removed; removing the active profile makes
 * the first remaining one active.
 */
export function removeDeviceProfile(id: string): Command {
  return {
    label: 'Remove device profile',
    run(draft) {
      const project = draftProject(draft);
      const i = indexOfProfile(project, id);
      if (i < 0) throw new Error(`No device profile "${id}"`);
      const list = project['deviceProfiles'] as JsonValue[];
      if (list.length <= 1) throw new Error('A project needs at least one device profile');
      const name = (list[i] as JsonObject)['name'];
      if (typeof name === 'string') this.label = `Remove device profile ${name}`;
      list.splice(i, 1);
      if (project['activeDeviceProfile'] === id) {
        const first = list.find(isJsonObject)?.['id'];
        if (typeof first === 'string') project['activeDeviceProfile'] = first;
      }
    },
  };
}

/** Makes one of the profiles the active one (02 § 2.15: canvas size, Play and budgets). */
export function setActiveDeviceProfile(id: string): Command {
  return {
    label: 'Change device profile',
    run(draft) {
      const project = draftProject(draft);
      if (indexOfProfile(project, id) < 0) throw new Error(`No device profile "${id}"`);
      if (project['activeDeviceProfile'] !== id) project['activeDeviceProfile'] = id;
    },
  };
}
