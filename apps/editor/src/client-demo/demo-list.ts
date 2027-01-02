/**
 * The list of the client demo (07 § 7.25) as its window shows and changes it: what the project
 * keeps (`settings.clientDemo`), else the likely suggestions, and beside each group the
 * suggestions that are not in it. Every change gives a new list; the window saves it.
 */
import {
  demoProblem,
  demoTarget,
  likelyClientDemo,
  suggestClientDemo,
  type ClientDemoList,
  type DemoSuggestion,
  type DemoSuggestionGroup,
  type ProjectStore,
} from '@hmicraft/model';
import type { DemoState } from '@hmicraft/player';
import type { ClientDemo, ClientDemoControl, DeviceProfile } from '@hmicraft/schema';

import { defaultExportOptions, type ExportOptions } from '../export/web-export';

export interface DemoView {
  demo: ClientDemoList;
  /** False while the buttons are only suggested: the project keeps no list yet. */
  saved: boolean;
  /** Data fields of buttons that nothing reads on the screens of this demo. */
  unread: ReadonlySet<string>;
  /** For each group of `demo`, the suggestions that are not in the list. */
  more: readonly (readonly DemoSuggestion[])[];
  /** Groups with suggestions of which nothing is in the list. */
  others: readonly DemoSuggestionGroup[];
}

const record = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const projectOf = (store: ProjectStore): Record<string, unknown> =>
  (store.listDocs('project')[0]?.data as Record<string, unknown> | undefined) ?? {};

/** What the project keeps of the demo; `groups` only if it has a list of its own. */
export function savedDemo(store: ProjectStore): ClientDemo | null {
  const settings = projectOf(store)['settings'];
  const demo = record(settings) ? settings['clientDemo'] : undefined;
  if (!record(demo)) return null;
  const { groups, ...setup } = demo;
  if (!Array.isArray(groups)) return setup as ClientDemo;
  const usable = groups.filter(
    (g) => record(g) && typeof g['name'] === 'string' && Array.isArray(g['controls']),
  );
  return { ...setup, groups: usable } as ClientDemo;
}

/** How the demo starts: what the list says, else the project's own, on a device of that size. */
export function demoOptions(store: ProjectStore, demo: ClientDemo | null): ExportOptions {
  const base = defaultExportOptions(store);
  const project = projectOf(store);
  const start = [demo?.startScreen, project['startScreen']].find(
    (id): id is string => typeof id === 'string' && store.getDoc(id)?.kind === 'screen',
  );
  const devices = (
    Array.isArray(project['deviceProfiles']) ? project['deviceProfiles'] : []
  ) as DeviceProfile[];
  const size = start === undefined ? undefined : store.getDoc(start)?.data['designSize'];
  const [width, height] = Array.isArray(size) ? (size as unknown[]) : [];
  const fits = (d: DeviceProfile): boolean => d.width === width && d.height === height;
  const active = devices.find((d) => d.id === base.deviceProfile);
  const device =
    devices.find((d) => d.id === demo?.deviceProfile) ??
    (active !== undefined && fits(active) ? active : (devices.find(fits) ?? active));
  const listed = (key: string, v: string | undefined, other: string): string =>
    v !== undefined && Array.isArray(project[key]) && (project[key] as unknown[]).includes(v)
      ? v
      : other;
  return {
    ...base,
    startScreen: start ?? null,
    deviceProfile: device?.id ?? base.deviceProfile,
    theme: listed('themes', demo?.theme, base.theme),
    locale: listed('locales', demo?.locale, base.locale),
    dataFeeds: false,
    badge: false,
  };
}

/** What the window shows. */
export function demoView(store: ProjectStore): DemoView {
  const kept = savedDemo(store);
  const suggested = suggestClientDemo(store, demoOptions(store, kept).startScreen ?? '');
  const saved = kept?.groups !== undefined;
  const demo = { ...likelyClientDemo(suggested), ...kept } as ClientDemoList;
  const known = new Set(suggested.flatMap((g) => g.suggestions.map((s) => demoTarget(s.control))));
  const unread = new Set(
    demo.groups
      .flatMap((g) => g.controls.map(demoTarget))
      .filter((t) => /^data\./.test(t) && !known.has(t)),
  );
  const inList = new Map<string, number>();
  demo.groups.forEach((g, i) => g.controls.forEach((c) => inList.set(demoTarget(c), i)));
  const more: DemoSuggestion[][] = demo.groups.map(() => []);
  const others: DemoSuggestionGroup[] = [];
  for (const g of suggested) {
    const left = g.suggestions.filter((s) => !inList.has(demoTarget(s.control)));
    if (left.length === 0) continue;
    // A renamed group is known by what is in it.
    const byName = demo.groups.findIndex((x) => x.name === g.name);
    const places = g.suggestions.map((s) => inList.get(demoTarget(s.control)));
    const at = byName >= 0 ? byName : (places.find((i) => i !== undefined) ?? -1);
    if (at >= 0) more[at]!.push(...left);
    else others.push({ name: g.name, suggestions: left });
  }
  return { demo, saved, unread, more, others };
}

// ---- changes ----------------------------------------------------------------------------------------

/**
 * Title, start screen and the like. While the buttons are only suggested they stay so: another start
 * screen brings its own ones. `undefined` takes an entry away.
 */
export function changeSetup(
  { demo, saved }: Pick<DemoView, 'demo' | 'saved'>,
  entries: { [K in Exclude<keyof ClientDemo, 'groups'>]?: ClientDemo[K] | undefined },
): ClientDemo | undefined {
  const next = Object.fromEntries(
    Object.entries({ ...demo, ...entries }).filter(
      ([k, v]) => v !== undefined && (saved || k !== 'groups'),
    ),
  );
  return Object.keys(next).length === 0 ? undefined : (next as ClientDemo);
}

const withGroups = (demo: ClientDemoList, groups: ClientDemoList['groups']): ClientDemoList => ({
  ...demo,
  // A group from which everything was taken goes.
  groups: groups.filter((g) => g.controls.length > 0),
});

const replaced = <T>(list: readonly T[], at: number, ...by: T[]): T[] => [
  ...list.slice(0, at),
  ...by,
  ...list.slice(at + 1),
];

function swapped<T>(list: readonly T[], at: number, by: number): T[] {
  const to = at + by;
  if (at < 0 || to < 0 || at >= list.length || to >= list.length) return [...list];
  const out = [...list];
  [out[at], out[to]] = [out[to]!, out[at]!];
  return out;
}

export function renameGroup(demo: ClientDemoList, group: number, name: string): ClientDemoList {
  const g = demo.groups[group]!;
  return withGroups(demo, replaced(demo.groups, group, { ...g, name }));
}

export const moveGroup = (demo: ClientDemoList, group: number, by: number): ClientDemoList =>
  withGroups(demo, swapped(demo.groups, group, by));

/** `null` takes the control out of the list. */
export function changeControl(
  demo: ClientDemoList,
  group: number,
  at: number,
  next: ClientDemoControl | null,
): ClientDemoList {
  const g = demo.groups[group]!;
  const controls = replaced(g.controls, at, ...(next === null ? [] : [next]));
  return withGroups(demo, replaced(demo.groups, group, { ...g, controls }));
}

export function setOn(control: ClientDemoControl, on: boolean): ClientDemoControl {
  const { off: _, ...rest } = control;
  return (on ? rest : { ...rest, off: true }) as ClientDemoControl;
}

export function moveControl(
  demo: ClientDemoList,
  group: number,
  at: number,
  by: number,
): ClientDemoList {
  const g = demo.groups[group]!;
  const controls = swapped(g.controls, at, by);
  return withGroups(demo, replaced(demo.groups, group, { ...g, controls }));
}

/** Adds controls to the end of a group; `group` may be a name that is not there yet. */
export function addControls(
  demo: ClientDemoList,
  group: number | string,
  controls: readonly ClientDemoControl[],
): ClientDemoList {
  const at = typeof group === 'number' ? group : demo.groups.findIndex((g) => g.name === group);
  const g = demo.groups[at];
  if (g === undefined)
    return withGroups(demo, [...demo.groups, { name: String(group), controls: [...controls] }]);
  return withGroups(
    demo,
    replaced(demo.groups, at, { ...g, controls: [...g.controls, ...controls] }),
  );
}

/** Puts a control into another group. */
export function regroup(
  demo: ClientDemoList,
  from: number,
  at: number,
  to: number | string,
): ClientDemoList {
  const control = demo.groups[from]!.controls[at]!;
  // The groups keep their places until the control is in its new one.
  return changeControl(addControls(demo, to, [control]), from, at, null);
}

/** "New group", or the next free name like it. */
export function freeGroupName(demo: ClientDemoList): string {
  for (let n = 1; ; n++) {
    const name = n === 1 ? 'New group' : `New group ${n}`;
    if (!demo.groups.some((g) => g.name === name)) return name;
  }
}

// ---- words and values -----------------------------------------------------------------------------------

/** What a control does, in short words. */
export function demoWhat(control: ClientDemoControl): string {
  switch (control.kind) {
    case 'start':
      return 'shows the start screen again';
    case 'key':
      return `presses the key ${control.key === ' ' ? 'Space' : control.key}`;
    case 'case':
      return 'use case';
    case 'choice':
      if (control.path === 'theme') return 'theme';
      if (control.path === 'locale') return 'language';
      if (control.path === 'screen') return 'screen';
      return control.path.slice('data.'.length);
    default:
      return control.path.slice('data.'.length);
  }
}

/** The number of buttons that the client gets, and of those that do not work any more. */
export function demoCount(
  store: ProjectStore,
  demo: ClientDemoList,
): { on: number; broken: number } {
  const on = demo.groups.flatMap((g) => g.controls).filter((c) => c.off !== true);
  const broken = on.filter((c) => demoProblem(store, c) !== null).length;
  return { on: on.length - broken, broken };
}

/** What the prototype shows at its start, for the preview of the panel. */
export function startState(store: ProjectStore, options: ExportOptions): DemoState {
  const data: Record<string, unknown> = {};
  const read = (fields: unknown, prefix: string): void => {
    if (!record(fields)) return;
    for (const [name, def] of Object.entries(fields)) {
      if (!record(def)) continue;
      const path = `${prefix}.${name}`;
      if (def['kind'] === 'object') read(def['fields'], path);
      else if (def['kind'] === 'value') data[path] = def['value'];
      else {
        const [min, max] = [def['min'], def['max']];
        data[path] =
          def['designValue'] ??
          (typeof min === 'number' && typeof max === 'number' ? (min + max) / 2 : undefined);
      }
    }
  };
  for (const doc of store.listDocs('data'))
    read(doc.data['fields'], `data.${String(doc.data['name'])}`);
  return {
    theme: options.theme,
    locale: options.locale,
    screen: options.startScreen ?? undefined,
    data,
  };
}
