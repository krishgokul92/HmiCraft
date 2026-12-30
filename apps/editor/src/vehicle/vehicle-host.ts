/** What the in-vehicle view of Play (07 § 7.15) needs from the editor, and how it gets it. */
import type { Doc, ProjectStore } from '@hmicraft/model';
import type { AssetBytes, ShownText } from '@hmicraft/protocol';
import type { BundleDocument, DeviceProfile } from '@hmicraft/schema';

import { basename, joinPath } from '../platform/paths';
import { bundleWithoutFeeds } from '../play/feed-consent';
import type { PathTarget } from '../play/node-path';
import type { PlatformServices, RecentProject } from '../platform/types';
import { assetBytesOf } from '../project/asset-bytes';
import { findNode, rootNode } from '../project/nodes';
import * as M from '../shell/model-commands';
import { isOpen, isOwn } from './cars';
import {
  inVehicle,
  runOf,
  screensOf,
  toSaved,
  vehiclePlan,
  type Screen,
  type VehiclePlan,
  type VehicleRun,
} from './displays';
import { noteFindings } from './findings';
import { capHeightOf } from './letters';
import { INTER_CAPS, OTHER_CAPS } from './numbers';
import { activeDeviceOf, folderFrom, otherProject, OtherProjectReader } from './other-projects';
import { OwnCabinReader } from './own-cabin';
import { findingsOf, type CapHeights } from './seen';
import { arrangementKey, coverOf, useSeen } from './seen-store';
import type { SeenTexts } from './use-watched';
import { useVehicle, type Seat } from './vehicle-store';

export interface VehicleHost {
  plan(): VehiclePlan;
  screens(): Screen[];
  readOnly(): boolean;
  /** Saves the displays in the project, as one undo step. */
  change(plan: VehiclePlan, label: string): void;
  /** Reads what a plan needs from disk: a model of one's own, other projects on its displays. */
  prepare(plan: VehiclePlan): void;
  /**
   * Asks for a cabin model, puts it into the project folder and shows the displays in it; `false`: the
   * one the project has.
   */
  useModel(plan: VehiclePlan, ask?: boolean): Promise<void>;
  /** Projects whose screens a display can show, the last opened ones first. */
  otherProjects(): Promise<{ folder: string; name: string }[]>;
  /** Asks for the folder of another project; null: none was chosen, or it is no project. */
  pickProject(): Promise<string | null>;
  /** Reads another project, so that its screens are known. */
  readProject(folder: string): void;
  /** Another project for a run, without its feeds. */
  otherProject(
    folder: string,
  ): Promise<{ bundle: BundleDocument; assets: Record<string, AssetBytes> } | null>;
  dispose(): void;
  /** Asks for a folder, makes the picture and saves it there. */
  savePicture(take: () => Promise<Uint8Array>, seat: Seat): Promise<void>;
  /** What Play runs while the view is on; null: the flat view. */
  run(startScreen: string | null): VehicleRun | null;
  /** Letter heights of the project's fonts. */
  capHeights(): Promise<CapHeights>;
  /** Tells the Problems list what is wrong with these texts for an average driver. */
  note(
    plan: VehiclePlan,
    texts: SeenTexts,
    caps: CapHeights,
    where: (path: string) => PathTarget | null,
  ): void;
}

/** What the findings of a view belong to: another car or other displays have others. */
export const viewKey = (plan: VehiclePlan): string =>
  JSON.stringify([
    arrangementKey(plan),
    plan.steering,
    [plan.cluster, plan.center].map(
      (d) => d && [d.project ?? '', d.screen, d.device.width, d.device.height],
    ),
  ]);

/** What a project on the start page is called. */
function projectNameOf(p: RecentProject): string {
  try {
    const { name } = JSON.parse(p.project ?? '') as { name?: unknown };
    if (typeof name === 'string' && name !== '') return name;
  } catch {
    // Unreadable: its folder is its name.
  }
  return basename(p.path);
}

/** What a text is called, whatever its value is at the moment. */
function labelOf(store: ProjectStore, text: ShownText, target: PathTarget | null): string {
  if (target?.nodeId === undefined) return text.text;
  const node = findNode(rootNode(store.getDoc(target.docId)), target.nodeId)?.node;
  const content = node?.props?.['text'];
  const bound = typeof content === 'object' && content !== null && '$bind' in content;
  return bound && typeof node?.name === 'string' ? node.name : text.text;
}

export interface VehicleHostDeps {
  store(): ProjectStore;
  device(): DeviceProfile;
  platform: PlatformServices;
  /** The project folder. */
  root: string;
  projectName(): string;
  readAsset(asset: Doc): Promise<ArrayBuffer>;
  toast(message: string, kind?: 'error'): void;
}

/** The first name of this kind that is still free. */
export function freeName(base: string, extension: string, taken: ReadonlySet<string>): string {
  for (let n = 1; ; n++) {
    const name = `${base}${n === 1 ? '' : `-${n}`}.${extension}`;
    if (!taken.has(name.toLowerCase())) return name;
  }
}

export function createVehicleHost(deps: VehicleHostDeps): VehicleHost {
  const { store, device, platform, toast } = deps;
  const plan = (): VehiclePlan => vehiclePlan(store(), device());
  /** By file. */
  const heights = new Map<string, Promise<number | null>>();
  const cabins = new OwnCabinReader(platform, deps.root);
  const others = new OtherProjectReader(platform, deps.root, (s) =>
    screensOf(s, activeDeviceOf(s)),
  );
  const say = (e: unknown): string => (e instanceof Error ? e.message : String(e));
  return {
    plan,
    prepare(next) {
      if (isOwn(next.vehicle) && next.model !== undefined) void cabins.open(next.model);
      for (const d of [next.cluster, next.center])
        if (d?.project !== undefined && d.screen !== null) others.open(d.project);
    },
    async useModel(now, ask = true) {
      try {
        const file = ask ? await cabins.choose() : (now.model ?? null);
        if (file === null) return;
        await cabins.open(file);
        this.change({ ...inVehicle(now, 'own'), model: file }, 'Use my own cabin model');
      } catch (e) {
        toast(`The model cannot be used. ${say(e)}`, 'error');
      }
    },
    async otherProjects() {
      const list = await platform.recents.list();
      return list
        .filter((p) => p.exists && p.path !== deps.root)
        .map((p) => ({ folder: folderFrom(deps.root, p.path), name: projectNameOf(p) }));
    },
    async pickProject() {
      const known = (await platform.recents.list()).map((p) => p.path);
      const picked = await platform.dialogs.pickFolder();
      if (picked === null) return null;
      const isProject = await platform.fs
        .readText(joinPath(picked, 'project.hmc.json'))
        .then(() => true)
        .catch(() => false);
      if (isProject && picked !== deps.root) return folderFrom(deps.root, picked);
      // The dialog put it on the list of projects.
      if (!isProject && !known.includes(picked)) await platform.recents.forget(picked);
      toast(
        isProject
          ? 'This is the project itself: its screens are in the list.'
          : 'This folder holds no HmiCraft project (project.hmc.json).',
        'error',
      );
      return null;
    },
    readProject: (folder) => others.open(folder),
    async otherProject(folder) {
      const other = otherProject(folder);
      if (other?.store === undefined) return null;
      const { store: s, root } = other;
      const assets: Record<string, AssetBytes> = {};
      await Promise.all(
        s.listDocs('asset').map(async (doc) => {
          const bytes = await assetBytesOf(doc, (rel) =>
            platform.fs.readBinary(joinPath(root, rel)),
          ).catch(() => null);
          if (bytes) assets[doc.id] = bytes;
        }),
      );
      return { bundle: bundleWithoutFeeds(M.bundle(s, () => '')), assets };
    },
    dispose() {
      cabins.dispose();
      others.dispose();
    },
    screens: () => screensOf(store(), device()),
    readOnly: () => store().readOnly,
    change(next, label) {
      const id = store().listDocs('project')[0]?.id;
      if (id === undefined) return;
      try {
        store().apply(M.setDocField(id, '/settings/vehicleView', toSaved(next), label));
      } catch (e) {
        toast(e instanceof Error ? e.message : String(e), 'error');
      }
    },
    async savePicture(take, seat) {
      const pick = platform.dialogs.pickExportFolder;
      if (pick === undefined) {
        toast('Saving pictures needs the HmiCraft desktop app.', 'error');
        return;
      }
      try {
        // The moment that is seen, not the one after the dialog.
        const png = await take();
        // Any folder, for listing and writing files only (src-tauri preview_cmd.rs).
        const dir = await pick({ title: 'Save the picture to folder', anyFolder: true });
        if (dir === null) return;
        const files = await platform.fs.list(dir, { recursive: false }).catch(() => []);
        const taken = new Set(files.map((f) => basename(f.path).toLowerCase()));
        const from = isOpen(plan().vehicle) ? { driver: 'rider', passenger: 'beside' }[seat] : seat;
        const base = `${M.kebabName(deps.projectName())}-in-vehicle-${from}`;
        const path = joinPath(dir, freeName(base, 'png', taken));
        await platform.fs.writeBinaryAtomic(path, png);
        toast(`Saved the picture to ${path}`);
      } catch (e) {
        toast(`The picture was not saved: ${e instanceof Error ? e.message : String(e)}`, 'error');
      }
    },
    run(startScreen) {
      if (!useVehicle.getState().on) return null;
      const from = screensOf(store(), device()).find((s) => s.id === startScreen) ?? null;
      const start = store().listDocs('project')[0]?.data['startScreen'];
      return runOf(plan(), from, {
        device: device(),
        startScreen: startScreen ?? (typeof start === 'string' ? start : null),
      });
    },
    async capHeights() {
      const parts = new Map([['Inter', INTER_CAPS]]);
      for (const asset of store().listDocs('asset')) {
        const { kind, family } = asset.data;
        if (kind !== 'font' || typeof family !== 'string') continue;
        const height =
          heights.get(asset.path) ?? deps.readAsset(asset).then(capHeightOf, () => null);
        heights.set(asset.path, height);
        const part = await height;
        if (part !== null) parts.set(family, part);
      }
      return (family) => parts.get(family) ?? OTHER_CAPS;
    },
    note(seen, texts, caps, where) {
      const { covers } = useSeen.getState();
      const s = store();
      const findings = findingsOf(
        seen,
        texts,
        (role) => coverOf(covers, seen, role, 'average'),
        caps,
        (t) => labelOf(s, t, where(t.path)),
      );
      const paths = [...(texts.cluster ?? []), ...(texts.center ?? [])].map((t) => t.path);
      noteFindings(s, viewKey(seen), paths, findings, where);
    },
  };
}
