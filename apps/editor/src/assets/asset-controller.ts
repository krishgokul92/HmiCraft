/**
 * The Assets panel's actions (07 § 7.11): import by dialog or by dropping OS files, re-link,
 * delete with a reference check, meta edits from the asset inspector, hot reload of changed
 * files, *Create 3D scene with this model*, and clip previews.
 *
 * Every committed edit is one undo step: importing several files creates their metas in one
 * step; a re-link moves the meta (if the file name changed) and refreshes its stats in one step.
 * File writes themselves are not undoable (07 § 7.17 covers the documents).
 */
import type { Command, Doc, JsonValue, ProjectStore } from '@hmicraft/model';

import { controllerFor, engineFor } from '../canvas/registry';
import { joinPath } from '../platform/paths';
import type { ProjectSession } from '../project/session';
import { rootNode, walk } from '../project/nodes';
import { sceneEngineFor } from '../scene3d/scene-registry';
import { useScene3d } from '../scene3d/scene-store';
import * as M from '../shell/model-commands';
import { useEditor } from '../state/editor-store';
import {
  bumpAssetFile,
  notifyAssetFileChanged,
  resetAssetFiles,
  versionedUrl,
} from './asset-files';
import {
  assetFile,
  assetFileName,
  assetKind,
  assetKindOfFile,
  ASSET_KINDS,
  extensionOf,
  IMPORT_EXTENSIONS,
  kindInfo,
  type AssetKind,
} from './asset-info';
import {
  folderOf,
  freeAssetFile,
  isCompanionFile,
  prepareAsset,
  refreshedFields,
  sourceFromPath,
  sourcesFromFiles,
  type ImportSource,
  type PreparedAsset,
} from './asset-import';
import { useAssetPanel } from './asset-store';
import type { Also } from './library';
import { ifConfirmed } from '../ui/confirm';

/** What the Assets panel and the asset inspector ask for. */
export interface AssetsActions {
  /** Import… (file dialog). Resolves to the new asset ids. */
  importAssets(): Promise<string[]>;
  /** Files dropped from the OS. */
  importFiles(files: readonly File[]): Promise<string[]>;
  /** A URL of the asset's file (with its hot-reload version), for thumbnails. */
  assetFileUrl(assetId: string): string | null;
  /** File sizes in bytes by asset id (files that cannot be listed are left out). */
  fileSizes(): Promise<Record<string, number>>;
  /** Sets meta fields (`undefined` removes one); `coalesceKey` merges a drag into one step. */
  updateAssetMeta(
    assetId: string,
    fields: Readonly<Record<string, unknown>>,
    label: string,
    coalesceKey?: string,
  ): void;
  /** Re-link (07 § 7.11): another file for the asset, same id. Without files, asks for one. */
  relinkAsset(assetId: string, files?: readonly File[]): Promise<boolean>;
  /** Names of the documents that use the asset (07 § 7.12 reference check). */
  assetUsers(assetId: string): string[];
  /** Deletes the asset after a confirmation listing its users; the file goes to the trash on save. */
  deleteAsset(assetId: string): void;
  /** *Create 3D scene with this model* in the active screen or component. */
  createSceneWithModel(assetId: string): void;
  /** Previews a clip on the model in an open scene that uses it; false if there is none. */
  previewClip(assetId: string, clip: string | null): boolean;
  /** Shows the asset's file in the OS file manager. */
  showAssetFile(assetId: string): void;
  breakCoalescing(): void;
}

/** Drag payload of an asset dragged from the Assets panel onto a canvas or scene. */
export const ASSET_DRAG_TYPE = 'application/x-hmicraft-asset';

const hosts: AssetController[] = [];

/** The open project's asset actions, for drop targets outside the Assets panel. */
export function assetHost(): AssetController | null {
  return hosts[hosts.length - 1] ?? null;
}

export class AssetController implements AssetsActions {
  constructor(private readonly session: ProjectSession) {
    hosts.push(this);
  }

  /** A clip preview waiting for a scene tab that was just opened. */
  private previewTimer: ReturnType<typeof setInterval> | null = null;

  dispose(): void {
    if (this.previewTimer !== null) clearInterval(this.previewTimer);
    const i = hosts.indexOf(this);
    if (i >= 0) hosts.splice(i, 1);
    resetAssetFiles();
    useAssetPanel.getState().reset();
  }

  private get store(): ProjectStore {
    return this.session.store;
  }

  private toast(text: string, kind: 'info' | 'error' = 'info'): void {
    useEditor.getState().toast(text, kind);
  }

  private asset(assetId: string): Doc | undefined {
    const d = this.store.getDoc(assetId);
    return d?.kind === 'asset' ? d : undefined;
  }

  // ---- import --------------------------------------------------------------------------------

  async importAssets(): Promise<string[]> {
    const files = await this.session.platform.dialogs.pickFiles([
      { name: 'All supported', extensions: [...IMPORT_EXTENSIONS] },
      ...ASSET_KINDS.map((k) => ({ name: k.label, extensions: [...k.extensions] })),
    ]);
    return this.importSources(files.map((f) => sourceFromPath(this.session.platform.fs, f)));
  }

  importFiles(files: readonly File[]): Promise<string[]> {
    // A dropped `.gltf` reads its `.bin` buffers from the same drop; they are not assets.
    const sources = sourcesFromFiles(files).filter(
      (s) => !isCompanionFile(s.name) || files.every((f) => !/\.gltf$/i.test(f.name)),
    );
    return this.importSources(sources);
  }

  /**
   * Imports files: each is checked and converted, copied into `assets/<kind folder>/` under a
   * free name, and gets a meta document. All metas are created in one undo step. `options` is for
   * callers that report failures themselves and mark their undo steps (the agent, 11 § 11.4).
   */
  async importSources(
    sources: readonly ImportSource[],
    options: {
      labelPrefix?: string;
      /** Undo label; default `Import …`. */
      label?: string;
      /** Runs in the same undo step, with the new ids in the order of `sources`; then all files
       * must be good, or nothing is imported. */
      also?: Also;
      onProblem?(text: string): void;
    } = {},
  ): Promise<string[]> {
    if (this.store.readOnly || sources.length === 0) return [];
    const problem = (text: string): void => {
      this.toast(text, 'error');
      options.onProblem?.(text);
    };
    const taken = new Set<string>();
    const isTaken = (rel: string) =>
      taken.has(rel.toLowerCase()) || M.pathTaken(this.store, `${rel}.meta.json`);
    const commands: { cmd: ReturnType<typeof M.createAssetMetaCommand>; name: string }[] = [];
    for (const source of sources) {
      const kind = assetKindOfFile(source.name);
      if (kind === null) {
        problem(`${source.name}: not a file type HmiCraft imports`);
        continue;
      }
      let prepared: PreparedAsset;
      try {
        prepared = await prepareAsset(kind, source);
      } catch (e) {
        problem(`Import failed for ${source.name}: ${message(e)}`);
        continue;
      }
      let rel: string;
      try {
        rel = await this.freeFile(folderOf(kind), prepared, isTaken);
        await this.session.writeAsset(rel, prepared.bytes);
      } catch (e) {
        problem(`Import failed for ${source.name}: ${message(e)}`);
        continue;
      }
      taken.add(rel.toLowerCase());
      for (const w of prepared.warnings) problem(`${source.name}: ${w}`);
      commands.push({ cmd: M.createAssetMetaCommand(rel, prepared.meta), name: source.name });
    }
    // What runs along needs every file.
    if (commands.length === 0 || (options.also && commands.length < sources.length)) return [];
    const label =
      options.label ??
      (commands.length === 1 ? `Import ${commands[0]!.name}` : `Import ${commands.length} assets`);
    try {
      this.store.apply({
        label: (options.labelPrefix ?? '') + label,
        run(draft) {
          for (const c of commands) c.cmd.run(draft);
          options.also?.(
            draft,
            commands.map((c) => c.cmd.result.assetId),
          );
        },
      });
    } catch (e) {
      problem(`Import failed: ${message(e)}`);
      return [];
    }
    const ids = commands.map((c) => c.cmd.result.assetId).filter((id) => id !== '');
    this.toast(`Imported ${ids.length} asset${ids.length === 1 ? '' : 's'}`);
    if (ids.length > 0) useAssetPanel.getState().select(ids[ids.length - 1]!);
    return ids;
  }

  /** Where a new file goes: a path that neither a document nor a file on disk has. */
  private freeFile(
    folder: string,
    file: PreparedAsset,
    taken = (rel: string) => M.pathTaken(this.store, `${rel}.meta.json`),
  ): Promise<string> {
    const { fs } = this.session.platform;
    return freeAssetFile(fs, this.session.root, folder, file.fileName, file.bytes, taken);
  }

  // ---- re-link and hot reload -----------------------------------------------------------------

  async relinkAsset(assetId: string, files?: readonly File[]): Promise<boolean> {
    const doc = this.asset(assetId);
    const kind = doc ? assetKind(doc) : null;
    if (!doc || !kind || this.store.readOnly) return false;
    let source: ImportSource | undefined;
    if (files) {
      source = sourcesFromFiles(files).find((s) => !isCompanionFile(s.name));
    } else {
      const info = kindInfo(kind)!;
      const picked = await this.session.platform.dialogs.pickFiles([
        { name: info.label, extensions: [...info.extensions] },
      ]);
      if (picked[0] !== undefined) source = sourceFromPath(this.session.platform.fs, picked[0]);
    }
    if (!source) return false;
    if (assetKindOfFile(source.name) !== kind) {
      this.toast(
        `${source.name} is not ${articleFor(kind)}: re-link needs a file of the same kind`,
        'error',
      );
      return false;
    }
    let prepared: PreparedAsset;
    try {
      prepared = await prepareAsset(kind, source);
    } catch (e) {
      this.toast(`Re-link failed for ${source.name}: ${message(e)}`, 'error');
      return false;
    }
    // Same file type: the file is replaced in place. Another type (e.g. .png → .webp): the new
    // file goes next to the old one and the meta follows it; the old file stays (undo needs it).
    const current = assetFile(doc);
    const sameType = extensionOf(current) === extensionOf(prepared.fileName);
    const folder = current.slice(0, current.lastIndexOf('/'));
    let rel = current;
    try {
      if (!sameType) rel = await this.freeFile(folder, prepared);
      await this.session.writeAsset(rel, prepared.bytes);
    } catch (e) {
      this.toast(`Re-link failed for ${source.name}: ${message(e)}`, 'error');
      return false;
    }
    for (const w of prepared.warnings) this.toast(`${source.name}: ${w}`, 'error');
    const fields = refreshedFields(prepared.meta);
    const move = rel === current ? null : M.moveDocument(assetId, `${rel}.meta.json`);
    const update = M.updateAssetMeta(assetId, fields as Record<string, JsonValue | undefined>);
    const cmd: Command = {
      label: `Re-link ${assetFileName(doc)}`,
      run(draft) {
        move?.run(draft);
        update.run(draft);
      },
    };
    this.reloadWith(assetId, cmd);
    this.toast(`Re-linked ${assetFileName(doc)} to ${source.name}`);
    return true;
  }

  /**
   * An asset's file changed on disk (07 § 7.11 hot reload): its stats are recomputed (04 § 4.3.3)
   * and the canvas, scene tabs, thumbnails and Play load the new file.
   */
  async onFileChanged(assetId: string, bytes: Uint8Array | null): Promise<void> {
    const doc = this.asset(assetId);
    const kind = doc ? assetKind(doc) : null;
    if (!doc || !kind) return;
    if (bytes === null) {
      bumpAssetFile(assetId);
      notifyAssetFileChanged(assetId);
      this.toast(`${assetFileName(doc)} was removed from disk`, 'error');
      return;
    }
    let prepared: PreparedAsset;
    try {
      prepared = await prepareAsset(kind, {
        name: assetFileName(doc),
        read: () => Promise.resolve(bytes),
      });
    } catch (e) {
      this.toast(
        `${assetFileName(doc)} changed on disk but cannot be read: ${message(e)}`,
        'error',
      );
      return;
    }
    const fields = refreshedFields(prepared.meta);
    const changed = Object.entries(fields).some(
      ([k, v]) => JSON.stringify(doc.data[k]) !== JSON.stringify(v),
    );
    this.reloadWith(
      assetId,
      changed && !this.store.readOnly
        ? M.updateAssetMeta(assetId, fields as Record<string, JsonValue | undefined>, {
            label: `Update ${assetFileName(doc)} stats`,
          })
        : null,
    );
    this.toast(`Reloaded ${assetFileName(doc)} (changed on disk)`);
  }

  /**
   * Bumps the asset's file version, then applies `cmd`. A meta change reloads every view through
   * the store; without one, views are told directly.
   */
  private reloadWith(assetId: string, cmd: Command | null): void {
    bumpAssetFile(assetId);
    let applied = false;
    if (cmd) {
      try {
        applied = this.store.apply(cmd) !== null;
      } catch (e) {
        this.toast(message(e), 'error');
      }
    }
    if (!applied) notifyAssetFileChanged(assetId);
  }

  // ---- panel helpers -------------------------------------------------------------------------

  assetFileUrl(assetId: string): string | null {
    const doc = this.asset(assetId);
    if (!doc) return null;
    return versionedUrl(this.session.platform.assetUrl(this.session.root, assetFile(doc)), assetId);
  }

  async fileSizes(): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    let entries: { path: string; size: number; isDir: boolean }[];
    try {
      entries = await this.session.platform.fs.list(joinPath(this.session.root, 'assets'), {
        recursive: true,
      });
    } catch {
      return out;
    }
    const prefix = `${this.session.root.replace(/\/+$/, '')}/`;
    for (const e of entries) {
      if (e.isDir || !e.path.startsWith(prefix)) continue;
      const rel = e.path.slice(prefix.length);
      const doc = this.store.docByPath(`${rel}.meta.json`);
      if (doc?.kind === 'asset') out[doc.id] = e.size;
    }
    return out;
  }

  updateAssetMeta(
    assetId: string,
    fields: Readonly<Record<string, unknown>>,
    label: string,
    coalesceKey?: string,
  ): void {
    const cmd = M.updateAssetMeta(assetId, fields as Record<string, JsonValue | undefined>, {
      label,
    });
    try {
      this.store.apply(coalesceKey === undefined ? cmd : { ...cmd, coalesceKey });
    } catch (e) {
      this.toast(message(e), 'error');
    }
  }

  breakCoalescing(): void {
    this.store.breakCoalescing();
  }

  assetUsers(assetId: string): string[] {
    return M.referencesTo(this.store, assetId);
  }

  deleteAsset(assetId: string): void {
    const doc = this.asset(assetId);
    if (!doc || this.store.readOnly) return;
    const users = this.assetUsers(assetId);
    const file = assetFile(doc);
    const msg =
      users.length > 0
        ? `Delete ${file}? It is used by: ${users.join(', ')}. Those references will be reported as missing. The file moves to the trash when you save.`
        : `Delete ${file}? The file moves to the trash when you save.`;
    ifConfirmed(msg, () => {
      this.store.apply(M.deleteDocument(assetId));
      if (useAssetPanel.getState().selected === assetId) useAssetPanel.getState().select(null);
    });
  }

  showAssetFile(assetId: string): void {
    const doc = this.asset(assetId);
    if (doc) this.session.platform.shell.reveal(joinPath(this.session.root, assetFile(doc)));
  }

  // ---- 3D -------------------------------------------------------------------------------------

  /**
   * *Create 3D scene with this model* (07 § 7.11): a scene with the model, a camera framing it
   * and two lights, and a viewport showing it in `screenId` (default: the active screen or
   * component) at `at` in the parent's space (default: centered in the view). One undo step.
   */
  createSceneWithModel(
    assetId: string,
    target?: { screenId: string; parentId?: string; at: { x: number; y: number } },
  ): void {
    const active = useEditor.getState().activeDocId;
    const screenId = target?.screenId ?? active;
    const host = screenId ? this.store.getDoc(screenId) : undefined;
    if (!screenId || !host || (host.kind !== 'screen' && host.kind !== 'component')) {
      this.toast('Open a screen or component to place the scene in', 'error');
      return;
    }
    let at = target?.at;
    if (!at) {
      const frame = engineFor(screenId)?.frameRect();
      at = frame
        ? { x: Math.round(frame.width / 2 - 320), y: Math.round(frame.height / 2 - 180) }
        : { x: 0, y: 0 };
    }
    const cmd = M.createSceneFromModel({
      screenId,
      modelAssetId: assetId,
      at,
      ...(target?.parentId !== undefined ? { parentId: target.parentId } : {}),
    });
    try {
      if (!this.store.apply(cmd)) return;
    } catch (e) {
      this.toast(message(e), 'error');
      return;
    }
    const ui = useEditor.getState();
    ui.setSelection(screenId, [cmd.result.viewportId]);
    const name = this.store.getDoc(cmd.result.sceneId)?.data.name;
    this.toast(`Created the 3D scene ${typeof name === 'string' ? name : cmd.result.scenePath}`);
  }

  /** Scenes (and their model nodes) that use a model asset; open tabs first. */
  private modelUsers(assetId: string): { sceneId: string; nodeId: string }[] {
    const open = useEditor.getState().openDocs;
    const out: { sceneId: string; nodeId: string }[] = [];
    for (const scene of this.store.listDocs('scene3d')) {
      const root = rootNode(scene);
      if (!root) continue;
      for (const { node } of walk(root))
        if (node.type === 'model' && node.props?.asset === assetId)
          out.push({ sceneId: scene.id, nodeId: node.id });
    }
    return out.sort((a, b) => Number(open.includes(b.sceneId)) - Number(open.includes(a.sceneId)));
  }

  previewClip(assetId: string, clip: string | null): boolean {
    const use = this.modelUsers(assetId)[0];
    if (!use) return false;
    const ui = useEditor.getState();
    ui.openDoc(use.sceneId);
    ui.setSelection(use.sceneId, [use.nodeId]);
    const run = () => {
      const engine = sceneEngineFor(use.sceneId);
      if (!engine) return false;
      engine.previewClip(use.nodeId, clip);
      useScene3d.getState().setPreviewing(use.sceneId, use.nodeId, clip);
      return true;
    };
    // A scene tab opened just now creates its engine on the next frames.
    if (this.previewTimer !== null) clearInterval(this.previewTimer);
    this.previewTimer = null;
    if (!run()) {
      let tries = 0;
      this.previewTimer = setInterval(() => {
        if (!run() && ++tries <= 50) return;
        if (this.previewTimer !== null) clearInterval(this.previewTimer);
        this.previewTimer = null;
      }, 100);
    }
    return true;
  }

  // ---- drops on a canvas -------------------------------------------------------------------

  /**
   * Files or an asset dropped on a 2D canvas (07 § 7.11): images become `image` nodes at their
   * natural size; a glTF model offers *Create 3D scene with this model*. Other kinds are only
   * imported. `at` is the drop point in screen px of the canvas.
   */
  async dropOnCanvas(
    docId: string,
    drop: { files: readonly File[] } | { assetId: string },
    at: readonly [number, number],
  ): Promise<void> {
    const ids = 'files' in drop ? await this.importFiles(drop.files) : [drop.assetId];
    const canvas = controllerFor(docId);
    let offset = 0;
    for (const id of ids) {
      const doc = this.asset(id);
      if (!doc) continue;
      if (doc.data.kind === 'image' && canvas) {
        const stats = doc.data.stats as { width?: unknown; height?: unknown } | undefined;
        const size =
          typeof stats?.width === 'number' && typeof stats.height === 'number'
            ? { width: stats.width, height: stats.height }
            : null;
        canvas.insertImage(id, assetFileName(doc), size, [at[0] + offset, at[1] + offset]);
        offset += 16;
      } else if (doc.data.kind === 'model' && canvas) {
        const where = canvas.dropTarget([at[0], at[1]]);
        if (where)
          ifConfirmed(
            `Create 3D scene with this model? A new scene with ${assetFileName(doc)}, a camera and lights, shown in a viewport here.`,
            () =>
              this.createSceneWithModel(id, {
                screenId: docId,
                parentId: where.parentId,
                at: where,
              }),
          );
      } else if ('assetId' in drop) {
        this.toast(
          'Drop images or glTF models on the canvas; other assets are used from the Inspector.',
        );
      }
    }
  }

  /** Files or a model asset dropped on a scene tab: each model becomes a `model` node. */
  async dropOnScene(
    drop: { files: readonly File[] } | { assetId: string },
    addModel: (assetId: string) => void,
  ): Promise<void> {
    const ids = 'files' in drop ? await this.importFiles(drop.files) : [drop.assetId];
    for (const id of ids) if (this.asset(id)?.data.kind === 'model') addModel(id);
  }
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function articleFor(kind: AssetKind): string {
  return {
    image: 'an image',
    font: 'a font',
    model: 'a glTF model',
    environment: 'an environment map',
    data: 'a CSV file',
  }[kind];
}
