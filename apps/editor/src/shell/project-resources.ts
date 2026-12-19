/**
 * Project-level resources and screen settings, as the Project settings dialog, the token editor,
 * the string table and the Inspector's screen and navigator sections edit them: themes
 * (02 § 2.10), locales (02 § 2.11), the default page transition (03 § 3.6), device profiles
 * (02 § 2.15), the start screen, and a screen's `designSize` (04 § 4.3.2). Every committed edit is
 * one undo step. A rejected edit (taken name, invalid size…) returns its message instead of
 * throwing, so the UI can show it next to the field.
 */
import type { Command, ProjectStore } from '@hmicraft/model';
import type { DeviceProfile } from '@hmicraft/schema';

import { useEditor } from '../state/editor-store';
import * as M from './model-commands';

export type DeviceClass = M.DeviceClass;
export type DeviceLimitKey = M.DeviceLimitKey;
export type DeviceLimits = Partial<Record<DeviceLimitKey, number>>;

/** An authored page transition (common.schema.json `PageTransition`). */
export interface PageTransitionValue {
  kind?: string;
  durationMs?: number;
  easing?: unknown;
}

/** The project settings the dialog shows. */
export interface ProjectInfo {
  name: string;
  startScreen: string | null;
  themes: string[];
  defaultTheme: string | null;
  /** `settings.themeTransitionMs`; null when unset (300 ms, 02 § 2.10). */
  themeTransitionMs: number | null;
  locales: string[];
  defaultLocale: string | null;
  /** `settings.defaultPageTransition`; null when unset (the built-in default applies). */
  defaultPageTransition: PageTransitionValue | null;
  deviceProfiles: DeviceProfile[];
  activeDeviceProfile: string | null;
}

/** A new device profile; its id is made from the name. */
export interface DeviceProfileInit {
  name: string;
  width: number;
  height: number;
  dpr?: number;
  class: DeviceClass;
  limits?: DeviceLimits;
}

/** What the project settings surfaces can do. `string` results are error messages. */
export interface ProjectResourceActions {
  readOnly(): boolean;
  project(): ProjectInfo;
  screens(): { id: string; name: string }[];
  /** Translation keys that have no text in `locale` (02 § 2.11). */
  missingStrings(locale: string): number;
  setProjectName(name: string): string | null;
  setStartScreen(docId: string): string | null;
  addTheme(name: string, copyFrom?: string): string | null;
  removeTheme(name: string): string | null;
  setDefaultTheme(name: string): string | null;
  /** `undefined` removes the setting (300 ms). */
  setThemeTransitionMs(ms: number | undefined): string | null;
  addLocale(code: string): string | null;
  removeLocale(code: string): string | null;
  setDefaultLocale(code: string): string | null;
  /** `undefined` removes the setting (the built-in fade, 250 ms, easeInOutCubic). */
  setDefaultPageTransition(t: PageTransitionValue | undefined): string | null;
  /** Adds a profile; returns its id, or an error. */
  addDeviceProfile(init: DeviceProfileInit, activate: boolean): { id: string } | { error: string };
  updateDeviceProfile(id: string, changes: M.DeviceProfileChanges): string | null;
  removeDeviceProfile(id: string): string | null;
  setActiveDevice(id: string): string | null;
  /**
   * A screen's design size (04 § 4.3.2); `undefined` = the active device profile's size. `live`
   * edits (scrubbing) merge into one undo step that the next non-live edit ends.
   */
  setDesignSize(
    docId: string,
    size: readonly [number, number] | undefined,
    opts?: { live?: boolean },
  ): string | null;
  /** The active device profile (the default design size). */
  device(): { width: number; height: number; name: string };
}

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Reads the project document as the dialog shows it. */
export function projectInfo(store: ProjectStore): ProjectInfo {
  const d = store.listDocs('project')[0]?.data ?? {};
  const settings = isObject(d['settings']) ? d['settings'] : {};
  const ms = settings['themeTransitionMs'];
  const transition = settings['defaultPageTransition'];
  return {
    name: str(d['name']) ?? '',
    startScreen: str(d['startScreen']),
    themes: strings(d['themes']),
    defaultTheme: str(d['defaultTheme']),
    themeTransitionMs: typeof ms === 'number' ? ms : null,
    locales: strings(d['locales']),
    defaultLocale: str(d['defaultLocale']),
    defaultPageTransition: isObject(transition) ? (transition as PageTransitionValue) : null,
    deviceProfiles: Array.isArray(d['deviceProfiles'])
      ? (d['deviceProfiles'].filter(isObject) as unknown as DeviceProfile[])
      : [],
    activeDeviceProfile: str(d['activeDeviceProfile']),
  };
}

/**
 * `folder/Name` typed where a new screen or component is named (07 § 7.12): the subfolder (each
 * segment in kebab-case, as file names are) and the document name. A plain name has no folder.
 */
export function splitFolderName(input: string): { folder: string; name: string } {
  const parts = input
    .split(/[\\/]/)
    .map((p) => p.trim())
    .filter((p) => p !== '' && p !== '.' && p !== '..');
  const name = parts.pop() ?? '';
  return { folder: parts.map((p) => M.kebabName(p)).join('/'), name };
}

/** The subfolder of a document under its kind's folder (`screens/media/x.screen.json` → `media`). */
export function docFolder(path: string, kindFolder: string): string {
  const dir = path.slice(0, Math.max(0, path.lastIndexOf('/')));
  return dir.startsWith(`${kindFolder}/`) ? dir.slice(kindFolder.length + 1) : '';
}

export function createProjectResources(getStore: () => ProjectStore): ProjectResourceActions {
  const projectId = (): string | null => getStore().listDocs('project')[0]?.id ?? null;
  /** Applies a command; its error message if the model rejects it. */
  const run = (make: () => Command): string | null => {
    try {
      getStore().apply(make());
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  };
  const field = (pointer: string, value: unknown, label: string): string | null => {
    const id = projectId();
    return id === null
      ? 'The project has no project document'
      : run(() => M.setDocField(id, pointer, value, label));
  };

  return {
    readOnly: () => getStore().readOnly,
    project: () => projectInfo(getStore()),
    screens: () =>
      getStore()
        .listDocs('screen')
        .map((d) => ({ id: d.id, name: typeof d.data.name === 'string' ? d.data.name : d.id })),
    missingStrings(locale) {
      const store = getStore();
      const keys = new Set<string>();
      for (const doc of store.listDocs('strings'))
        if (isObject(doc.data.strings)) for (const k of Object.keys(doc.data.strings)) keys.add(k);
      const own = store.getDoc(`strings:${locale}`)?.data.strings;
      const table = isObject(own) ? own : {};
      return [...keys].filter((k) => typeof table[k] !== 'string' || table[k] === '').length;
    },
    setProjectName(name) {
      const n = name.trim();
      if (n === '') return 'The name must not be empty';
      return field('/name', n, 'Rename project');
    },
    setStartScreen: (docId) => field('/startScreen', docId, 'Set start screen'),
    addTheme: (name, copyFrom) => run(() => M.addTheme(name.trim(), copyFrom)),
    removeTheme(name) {
      const error = run(() => M.removeTheme(name));
      const ui = useEditor.getState();
      if (error === null && ui.previewTheme === name) ui.setPreview({ theme: null });
      return error;
    },
    setDefaultTheme(name) {
      const error = run(() => M.setDefaultTheme(name));
      // The toolbar previews "the default" when no other theme is picked.
      const ui = useEditor.getState();
      if (error === null && ui.previewTheme === name) ui.setPreview({ theme: null });
      return error;
    },
    setThemeTransitionMs(ms) {
      if (ms !== undefined && (!Number.isFinite(ms) || ms < 0))
        return 'The theme transition must be 0 ms or more';
      return field('/settings/themeTransitionMs', ms, 'Change theme transition');
    },
    addLocale: (code) => run(() => M.addLocale(code.trim())),
    removeLocale(code) {
      const error = run(() => M.removeLocale(code));
      const ui = useEditor.getState();
      if (error === null && ui.previewLocale === code) ui.setPreview({ locale: null });
      return error;
    },
    setDefaultLocale(code) {
      const error = run(() => M.setDefaultLocale(code));
      const ui = useEditor.getState();
      if (error === null && ui.previewLocale === code) ui.setPreview({ locale: null });
      return error;
    },
    setDefaultPageTransition(t) {
      if (t?.durationMs !== undefined && (!Number.isFinite(t.durationMs) || t.durationMs < 0))
        return 'The duration must be 0 ms or more';
      return field('/settings/defaultPageTransition', t, 'Change default page transition');
    },
    addDeviceProfile(init, activate) {
      const taken = new Set(projectInfo(getStore()).deviceProfiles.map((p) => p.id));
      const id = M.deviceProfileIdFor(init.name, (x) => taken.has(x));
      const profile: Record<string, unknown> = {
        id,
        name: init.name,
        width: init.width,
        height: init.height,
      };
      if (init.dpr !== undefined) profile['dpr'] = init.dpr;
      profile['class'] = init.class;
      if (init.limits !== undefined && Object.keys(init.limits).length > 0)
        profile['limits'] = { ...init.limits };
      const error = run(() => M.addDeviceProfile(profile as M.JsonObject, { activate }));
      return error === null ? { id } : { error };
    },
    updateDeviceProfile: (id, changes) => run(() => M.updateDeviceProfile(id, changes)),
    removeDeviceProfile: (id) => run(() => M.removeDeviceProfile(id)),
    setActiveDevice: (id) => run(() => M.setActiveDeviceProfile(id)),
    setDesignSize(docId, size, opts = {}) {
      const store = getStore();
      if (store.getDoc(docId)?.kind !== 'screen') return 'Only screens have a design size';
      if (size !== undefined && !size.every((n) => Number.isFinite(n) && n > 0))
        return 'The design size must be more than 0 in both directions';
      const error = run(() => ({
        ...M.setDocField(
          docId,
          '/designSize',
          size === undefined ? undefined : [size[0], size[1]],
          'Change design size',
        ),
        coalesceKey: `designSize:${docId}`,
      }));
      if (opts.live !== true) store.breakCoalescing();
      return error;
    },
    device() {
      const p = projectInfo(getStore());
      const d = p.deviceProfiles.find((x) => x.id === p.activeDeviceProfile) ?? p.deviceProfiles[0];
      return d
        ? { width: d.width, height: d.height, name: d.name }
        : { width: 1920, height: 1080, name: 'Default' };
    },
  };
}
