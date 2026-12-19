/**
 * The standard component library (07 § 7.13: P0 and P1). The JSON files in `components/std/` are the
 * source of truth: ordinary component documents in serializer format (04 § 4.4), copied into
 * every new project's `components/std/` folder.
 */
import button from '../components/std/button.component.json';
import checkbox from '../components/std/checkbox.component.json';
import dialog from '../components/std/dialog.component.json';
import iconButton from '../components/std/icon-button.component.json';
import listRow from '../components/std/list-row.component.json';
import progressBar from '../components/std/progress-bar.component.json';
import radialGauge from '../components/std/radial-gauge.component.json';
import radioGroup from '../components/std/radio-group.component.json';
import scrollView from '../components/std/scroll-view.component.json';
import segmentedControl from '../components/std/segmented-control.component.json';
import slider from '../components/std/slider.component.json';
import tabBar from '../components/std/tab-bar.component.json';
import toast from '../components/std/toast.component.json';
import toggle from '../components/std/toggle.component.json';
import stepper from '../components/std/stepper.component.json';
import dropdown from '../components/std/dropdown.component.json';
import tooltip from '../components/std/tooltip.component.json';
import { asJsonObject, cloneJson, type JsonObject } from './json';

/** Folder of the standard library inside a project (and inside this package). */
export const STD_COMPONENT_DIR = 'components/std';

/** One standard component: its document id, display name and file name. */
export interface StdComponent {
  /** `cmp_std<Name>`; stable across projects. */
  id: string;
  name: string;
  /** File name inside `components/std/`. */
  file: string;
}

const SOURCES: readonly [file: string, data: unknown][] = [
  ['button.component.json', button],
  ['icon-button.component.json', iconButton],
  ['toggle.component.json', toggle],
  ['checkbox.component.json', checkbox],
  ['radio-group.component.json', radioGroup],
  ['segmented-control.component.json', segmentedControl],
  ['slider.component.json', slider],
  ['progress-bar.component.json', progressBar],
  ['radial-gauge.component.json', radialGauge],
  ['list-row.component.json', listRow],
  ['tab-bar.component.json', tabBar],
  ['scroll-view.component.json', scrollView],
  ['dialog.component.json', dialog],
  ['toast.component.json', toast],
  // P1
  ['stepper.component.json', stepper],
  ['dropdown.component.json', dropdown],
  ['tooltip.component.json', tooltip],
];

const DOCS: readonly { meta: StdComponent; data: JsonObject }[] = SOURCES.map(([file, raw]) => {
  const data = asJsonObject(raw, file);
  return { meta: { id: String(data['id']), name: String(data['name']), file }, data };
});

/** The 14 P0 and 3 P1 standard components, in the order of 07 § 7.13. */
export const STD_COMPONENTS: readonly StdComponent[] = DOCS.map((d) => d.meta);

/** A document file of a new project (`data` is fresh: callers may mutate or freeze it). */
export interface StdFile {
  /** Path relative to the project root, forward slashes. */
  path: string;
  kind: 'component';
  data: JsonObject;
}

/**
 * The standard library as project files: `components/std/<name>.component.json`, one per
 * component, with fresh copies of the documents. Component ids stay `cmp_std<Name>` in every
 * project.
 */
export function stdComponentFiles(): StdFile[] {
  return DOCS.map((d) => ({
    path: `${STD_COMPONENT_DIR}/${d.meta.file}`,
    kind: 'component',
    data: cloneJson(d.data),
  }));
}
