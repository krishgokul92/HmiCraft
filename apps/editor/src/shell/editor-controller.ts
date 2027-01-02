/**
 * Glue between the UI and the model: implements the actions of the panels and the canvas,
 * save/undo/redo, asset import, validation refresh and global shortcuts. All model commands go
 * through `./model-commands`, the one place that knows the model's command API.
 */
import { check } from '@hmicraft/expr';
import {
  collectNodeNames,
  type Doc,
  type JsonValue,
  sortProblems,
  type Problem,
  type ProjectStore,
} from '@hmicraft/model';
import { createNativeBackend } from '@hmicraft/renderer-native';
import { NATIVE_ENGINE_FILES } from '@hmicraft/renderer-native/files';
import { parseCsv, type CsvTable } from '@hmicraft/runtime-core';
import { getNodeProps, type DeviceProfile } from '@hmicraft/schema';
import type { LibraryScene } from '@hmicraft/std-library';

import type { CanvasActions } from '../canvas/controller';
import { createEnginePlayer, nativeLogicReady } from '../canvas/native-logic';
import type { PlayerAttach } from '../play/PlayView';
import { feedAllowed, useFeedConsent, waitingFeeds } from '../play/feed-consent';
import { createPlayAttach } from '../play/play-session';
import { assetBytesOf } from '../project/asset-bytes';
import { WebExporter } from '../export/exporter';
import { ClientDemoExporter } from '../client-demo/demo-exporter';
import { NativeDeployer } from '../export/native-deploy';
import { AGENT_LABEL } from '../agent/edits';
import { AgentLink } from '../agent/agent-link';
import { ClaudeChat } from '../agent/chat/chat';
import { DesignFolder } from '../agent/design-folder';
import type { AgentHost } from '../agent/tool-types';
import { ToolQueue } from '../agent/tools';
import { userNotes } from '../agent/user-notes';
import { version as editorVersion } from '../../package.json';
import { DevicePreview } from '../preview/device-preview';
import type { TokenUsageRow } from '../panels/TokenEditor';
import { useFindings, vehicleProblems } from '../vehicle/findings';
import { createVehicleHost, viewKey, type VehicleHost } from '../vehicle/vehicle-host';
import { useVehicle } from '../vehicle/vehicle-store';
import type { BehaviorConfig, BehaviorName } from '../panels/BehaviorsSection';
import type { TriggerSources } from '../panels/TriggersPanel';
import type { ExprServices } from '../ui/ExprInput';
import { exprServices, scopeEnv } from './expr-scope';
import { useStateMap } from '../state-map/map-store';
import { mapModelOf } from '../state-map/model';
import type { Trigger } from '../panels/triggers-schema';
import type {
  AnimationSettingsPatch,
  Easing,
  KeyEdit,
  TimelineActions,
} from '../panels/TimelinePanel';
import type { AnimationLayerPatch } from '../panels/AnimationLayers';
import { useTimeline, type KeyRef } from '../state/timeline-store';
import { sceneEngineFor } from '../scene3d/scene-registry';
import { useScene3d } from '../scene3d/scene-store';
import { controllerFor, engineFor } from '../canvas/registry';
import type { EngineDeps } from '../canvas/engine';
import type { InspectorActions } from '../panels/Inspector';
import type { ParamDef } from '../panels/ParamsSection';
import { NEW_ENUM_VALUES, defaultForType } from '../panels/param-types';
import type { StringActions } from '../panels/StringTable';
import type { TokenActions, TokenDef, TokenType } from '../panels/TokenEditor';
import type { ValueKindSources } from '../ui/value-kind';
import type { LayersActions } from '../panels/LayersPanel';
import type { ProjectActions } from '../panels/ProjectPanel';
import { basename, joinPath } from '../platform/paths';
import { findNode, freeName, rootNode, type NodeData } from '../project/nodes';
import { layerName, readSvgLayers } from '../project/svg/layers';
import { missingFonts, projectFonts, summary, svgNodes } from '../project/svg/nodes';
import { csvMeta, readCsv } from '../project/csv';
import { AssetController } from '../assets/asset-controller';
import { versionedUrl } from '../assets/asset-files';
import { freeAssetFile } from '../assets/asset-import';
import { useAssetPanel } from '../assets/asset-store';
import { addLibraryScene, readLibraryFile, type LibraryHost } from '../assets/library';
import { requestImagePick } from '../assets/ImagePicker';
import { useDocRename } from '../state/doc-rename';
import { dataRowOf, pointerSegments, settingsTabOf, useReveal } from '../state/reveal-request';
import { useProjectSettings } from '../state/settings-request';
import { ThumbnailWriter } from '../project/thumbnail';
import type { ProjectSession, RecoveryCandidate, SaveResult } from '../project/session';
import { TOOL_KEYS, useEditor } from '../state/editor-store';
import { usePlay } from '../state/play-store';
import { useDataSelection } from '../state/data-selection';
import { ProjectFollower } from '../state/follow-project';
import { recordingNow } from '../state/recording';
import { commitActiveField, holdsText } from '../ui/commit-field';
import { confirmAction, ifConfirmed } from '../ui/confirm';
import {
  dataSourceUsers,
  freeDataSourceName,
  listDataPaths,
  repeaterItemType,
  type ListDataPath,
} from './data-scope';
import { useCloseQuestion } from './close-question';
import { afterTyping } from './focus-watch';
import { fieldUndoes, isField, modalOpen, showsValue } from './key-target';
import * as M from './model-commands';
import { renamedReferences, stateGroupsOf } from './p1-helpers';
import {
  createProjectResources,
  splitFolderName,
  type ProjectResourceActions,
} from './project-resources';

const DEFAULT_DEVICE: DeviceProfile = {
  id: 'dev_default',
  name: 'Default 1920×1080',
  width: 1920,
  height: 1080,
  dpr: 1,
  class: 'desktop',
};
const CSV_EXT = ['csv'];

/**
 * A text file as text: UTF-8, else Windows-1252 (DBC files from older tools often are), which
 * maps every byte.
 */
function decodeText(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

export class EditorController
  implements
    ProjectActions,
    LayersActions,
    InspectorActions,
    TokenActions,
    StringActions,
    TimelineActions
{
  private readonly disposers: (() => void)[] = [];
  private validateTimer: ReturnType<typeof setTimeout> | null = null;
  /** Mounts a Play run into the Play tab (07 § 7.15). */
  readonly playAttach: PlayerAttach;
  /** The in-vehicle view of Play (07 § 7.15). */
  readonly vehicle: VehicleHost;
  /** On-device preview (08 § 8.4); stops when the project closes. */
  readonly preview: DevicePreview;
  /** File → Export prototype… (08 § 8.6). */
  readonly exporter: WebExporter;
  /** File → Client demo… (07 § 7.25). */
  readonly clientDemo: ClientDemoExporter;
  /** HmiCraft Player: Play native and Deploy › Windows (Docs/plans/native-engine.md, stage 6). */
  readonly native: NativeDeployer;
  private nativeBusy = false;
  /** A save waits for the user's answers about files that changed on disk. */
  private saveHeld = false;
  /** Connect Claude (11); stops when the project closes. */
  readonly agent: AgentLink;
  /** The Claude panel (11 § 11.7); ends when the project closes. */
  readonly chat: ClaudeChat;
  /** Keeps the project's picture for the start page up to date. */
  readonly thumbnail: ThumbnailWriter;
  /** The Assets panel (07 § 7.11): import, re-link, hot reload, asset inspector. */
  readonly assets: AssetController;

  /** Panel layout restored from `.hmicraft/workspace.json`, set before the workbench mounts. */
  initialLayout: unknown = null;

  /** Returns the saved layout once; later calls (e.g. a remount) get null. */
  takeInitialLayout(): unknown {
    const layout = this.initialLayout;
    this.initialLayout = null;
    return layout;
  }
  private readonly canvasActionCache = new Map<string, CanvasActions>();

  readonly engineDeps: EngineDeps;

  /** Themes, locales, device profiles, page transitions and screen sizes (Project settings). */
  readonly resources: ProjectResourceActions = createProjectResources(() => this.store);

  constructor(
    readonly session: ProjectSession,
    private readonly onClosed: () => void,
  ) {
    const store = session.store;
    this.engineDeps = {
      // The engine's logic and drawing (09 § 9.4). A view makes its player once its backend is
      // ready: the logic is loaded by then.
      createPlayer: createEnginePlayer,
      createBackend: async (o) => {
        const logic = nativeLogicReady();
        const backend = createNativeBackend({
          ...o,
          background: '#1B1E24',
          files: NATIVE_ENGINE_FILES,
        });
        // The drawing may fail while the logic still loads: its failure reaches the caller below,
        // so it is not one nobody handles meanwhile.
        backend.catch(() => undefined);
        try {
          await logic;
        } catch (e) {
          void backend.then(
            (b) => b.dispose(),
            () => undefined,
          );
          throw e;
        }
        return backend;
      },
      buildBundle: (s: ProjectStore) => M.bundle(s, (assetDoc: Doc) => this.assetUrl(assetDoc)),
      // P1 sequences on the design canvas: their first sample (02 § 2.13).
      readDataAsset: (asset) => this.readDataText(asset.id),
    };
    this.vehicle = createVehicleHost({
      store: () => this.store,
      device: this.device,
      platform: session.platform,
      root: session.root,
      projectName: () => this.projectName(),
      readAsset: async (assetDoc) => {
        const bytes = await this.session.platform.fs.readBinary(
          joinPath(this.session.root, this.assetFilePath(assetDoc)),
        );
        return new Uint8Array(bytes).buffer;
      },
      toast: (message, kind) => useEditor.getState().toast(message, kind),
    });
    this.playAttach = createPlayAttach({
      vehicle: (startScreen) => this.vehicle.run(startScreen),
      otherProject: (folder) => this.vehicle.otherProject(folder),
      // P1 feeds: the desktop app serves the Play page with its own CSP (09 § 9.7).
      ...(session.platform.playPage
        ? { playPage: (feeds: readonly string[]) => session.platform.playPage!(feeds) }
        : {}),
      store: () => this.store,
      root: session.root,
      device: this.device,
      bundle: () => M.bundle(this.store, (assetDoc: Doc) => this.assetUrl(assetDoc)),
      readAsset: (assetDoc) =>
        assetBytesOf(assetDoc, (rel) =>
          this.session.platform.fs.readBinary(joinPath(this.session.root, rel)),
        ),
    });
    this.preview = new DevicePreview({
      platform: session.platform,
      store: () => this.store,
      root: session.root,
      device: this.device,
      bundle: (assetUrl) => M.bundle(this.store, assetUrl),
    });
    // Sharing is off by default: a server left over from an earlier page load stops here.
    this.preview.stopStale();
    this.exporter = new WebExporter({
      platform: session.platform,
      store: () => this.store,
      root: session.root,
    });
    this.clientDemo = new ClientDemoExporter({
      platform: session.platform,
      store: () => this.store,
      root: session.root,
    });
    this.native = new NativeDeployer({
      platform: session.platform,
      store: () => this.store,
      root: session.root,
    });
    this.assets = new AssetController(session);
    const agentHost: AgentHost = {
      store,
      root: session.root,
      deps: this.engineDeps,
      device: this.device,
      save: () => this.saveForAgent(),
      importAsset: (name, bytes) => this.importForAgent(name, bytes),
      library: this.libraryHost(AGENT_LABEL),
      readProjectFile: (path) => session.platform.fs.readBinary(joinPath(session.root, path)),
      design: new DesignFolder(session.platform.fs, session.root),
      userNotes,
      view: () => {
        const { activeDocId, docViews } = useEditor.getState();
        return {
          activeDocId,
          selection: activeDocId === null ? [] : (docViews[activeDocId]?.selection ?? []),
        };
      },
      show: (docId, nodeIds) =>
        afterTyping(() => {
          useEditor.getState().openDoc(docId);
          useEditor.getState().setSelection(docId, nodeIds);
        }),
    };
    const queue = new ToolQueue();
    this.agent = new AgentLink(session.platform, agentHost, {
      version: editorVersion,
      onEdit: (label) => useEditor.getState().toast(`Claude: ${label}`),
      queue,
    });
    this.chat = new ClaudeChat(session.platform, agentHost, queue);
    this.thumbnail = new ThumbnailWriter(
      session,
      { store, deps: this.engineDeps, device: this.device },
      () => this.startDocId(),
    );
    this.disposers.push(() => this.vehicle.dispose());
    this.disposers.push(() => this.thumbnail.dispose());
    this.disposers.push(() => this.agent.dispose());
    this.disposers.push(() => this.chat.dispose());
    this.disposers.push(() => this.assets.dispose());
    this.disposers.push(() => this.preview.dispose());
    const views = new ProjectFollower(store);
    this.disposers.push(
      useFindings.subscribe(() => this.scheduleValidate()),
      store.subscribe((change) => {
        views.changed(change);
        useEditor.getState().bump();
        this.scheduleValidate();
      }),
      session.on((e) => {
        const ui = useEditor.getState();
        if (e.type === 'reloaded')
          ui.toast(
            `Reloaded ${e.paths.length === 1 ? e.paths[0] : `${e.paths.length} files`} (changed on disk)`,
          );
        else if (e.type === 'conflict')
          ui.addConflict({ path: e.path, diskText: e.diskText, problem: e.problem });
        else if (e.type === 'settled') {
          ui.resolveConflict(e.path);
          this.goOnSaving();
        } else if (e.type === 'notice') ui.toast(e.message);
        else if (e.type === 'error') ui.toast(e.message, 'error');
        else if (e.type === 'recovery') ui.setRecovery(e.candidates);
        else if (e.type === 'backup')
          ui.toast(
            `This project was upgraded to the current file format. The original files are in ${e.dir}.`,
          );
        else if (e.type === 'saved')
          ui.toast(
            e.count === 0 ? 'Nothing to save' : `Saved ${e.count} file${e.count === 1 ? '' : 's'}`,
          );
        if (e.type === 'saved' && e.count > 0) this.thumbnail.saved();
        // 07 § 7.11 hot reload of a changed asset file.
        else if (e.type === 'assetFile') void this.assets.onFileChanged(e.assetId, e.bytes);
        ui.bump();
      }),
    );
    // The keys are for the open project only.
    const isOpen = () => useEditor.getState().session === session;
    const onKey = (e: KeyboardEvent) => {
      if (isOpen()) this.onGlobalKey(e);
    };
    // Before the field that has the focus: some fields keep their keys to themselves.
    const onSaveKey = (e: KeyboardEvent) => {
      if (isOpen()) this.onSaveKey(e);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keydown', onSaveKey, true);
    this.disposers.push(() => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keydown', onSaveKey, true);
    });
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (session.isDirty()) e.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    this.disposers.push(() => window.removeEventListener('beforeunload', onBeforeUnload));
    this.validateNow();
  }

  get store(): ProjectStore {
    return this.session.store;
  }

  // ---- project-level ------------------------------------------------------------------------

  projectDoc(): Doc | undefined {
    return this.store.listDocs('project')[0];
  }

  projectName(): string {
    const n = this.projectDoc()?.data.name;
    return typeof n === 'string' ? n : basename(this.session.root);
  }

  private stringList(field: string, fallback: string): string[] {
    const v = this.projectDoc()?.data[field];
    return Array.isArray(v) && v.length > 0
      ? v.filter((s): s is string => typeof s === 'string')
      : [fallback];
  }

  themes(): string[] {
    return this.stringList('themes', 'day');
  }

  locales(): string[] {
    return this.stringList('locales', 'en-US');
  }

  defaultTheme(): string {
    const t = this.projectDoc()?.data.defaultTheme;
    return typeof t === 'string' ? t : (this.themes()[0] ?? 'day');
  }

  defaultLocale(): string {
    const l = this.projectDoc()?.data.defaultLocale;
    return typeof l === 'string' ? l : (this.locales()[0] ?? 'en-US');
  }

  devices(): DeviceProfile[] {
    const list = this.projectDoc()?.data.deviceProfiles;
    return Array.isArray(list) && list.length > 0
      ? (list as unknown as DeviceProfile[])
      : [DEFAULT_DEVICE];
  }

  /** The active device profile (02 § 2.15). Arrow function so it can be passed around. */
  readonly device = (): DeviceProfile => {
    const active = this.projectDoc()?.data.activeDeviceProfile;
    const list = this.devices();
    return list.find((d) => d.id === active) ?? list[0] ?? DEFAULT_DEVICE;
  };

  setActiveDevice(id: string): void {
    const p = this.projectDoc();
    if (p)
      this.store.apply(M.setDocField(p.id, '/activeDeviceProfile', id, 'Change device profile'));
  }

  openStartDocument(): void {
    const ui = useEditor.getState();
    if (ui.openDocs.length > 0) return;
    const first = this.startDocId();
    if (first !== null) ui.openDoc(first);
  }

  /** The start screen, or the first screen. */
  private startDocId(): string | null {
    const start = this.projectDoc()?.data.startScreen;
    return typeof start === 'string' && this.store.getDoc(start)
      ? start
      : (this.store.listDocs('screen')[0]?.id ?? null);
  }

  private assetFilePath(assetDoc: Doc): string {
    return assetDoc.path.replace(/\.meta\.json$/, '');
  }

  private assetUrl(assetDoc: Doc): string {
    // The hot-reload version makes the canvas and scene tabs fetch a changed file (07 § 7.11).
    return versionedUrl(
      this.session.platform.assetUrl(this.session.root, this.assetFilePath(assetDoc)),
      assetDoc.id,
    );
  }

  private scheduleValidate(): void {
    if (this.validateTimer !== null) clearTimeout(this.validateTimer);
    this.validateTimer = setTimeout(() => this.validateNow(), 300);
  }

  private validateNow(): void {
    this.validateTimer = null;
    // The State map's own checks (07 § 7.22) join the model's.
    const map = mapModelOf(this.store, useEditor.getState().revision);
    // And what the in-vehicle view found (07 § 7.15).
    const seen = vehicleProblems(this.store, () => viewKey(this.vehicle.plan()));
    useEditor
      .getState()
      .setProblems(sortProblems([...this.store.validate(), ...map.problems, ...seen]));
  }

  /** HmiCraft asks something that comes before saving. */
  private get asking(): boolean {
    const { conflicts, recovery } = useEditor.getState();
    return (
      conflicts.length > 0 || recovery.length > 0 || useCloseQuestion.getState().question !== null
    );
  }

  /** `save_project` (11 § 11.3): like Save, but a failure reaches Claude too. */
  private async saveForAgent(): Promise<number> {
    let failure: string | null = null;
    if (!this.asking) {
      const off = this.session.on((e) => {
        if (e.type === 'error') failure = e.message;
      });
      try {
        const { count, complete } = await this.save();
        if (complete) return count;
      } finally {
        off();
      }
    }
    throw new Error(
      failure ??
        'HmiCraft asks the user about files that changed. They must answer that question first.',
    );
  }

  /** `import_asset` (11 § 11.3): the Assets panel's import, with the reason when it fails. */
  private importForAgent(name: string, bytes: Uint8Array): Promise<string> {
    return this.importOne(name, bytes, AGENT_LABEL);
  }

  private async importOne(name: string, bytes: Uint8Array, labelPrefix: string): Promise<string> {
    const problems: string[] = [];
    const [id] = await this.assets.importSources([{ name, read: () => Promise.resolve(bytes) }], {
      labelPrefix,
      onProblem: (text) => problems.push(text),
    });
    if (id === undefined) throw new Error(problems.join('; ') || `${name} could not be imported`);
    return id;
  }

  /** The 3D library over this project; `labelPrefix` starts every undo label. */
  private libraryHost(labelPrefix: string): LibraryHost {
    return {
      store: this.store,
      readProjectFile: (path) =>
        this.session.platform.fs.readBinary(joinPath(this.session.root, path)),
      readLibraryFile,
      importAll: async (sources, label, also) => {
        const problems: string[] = [];
        const ids = await this.assets.importSources(sources, {
          labelPrefix,
          label,
          ...(also === undefined ? {} : { also }),
          onProblem: (text) => problems.push(text),
        });
        if (ids.length < sources.length)
          throw new Error(problems.join('; ') || 'The files could not be added');
        return ids;
      },
      apply: (cmd) => {
        this.store.apply({ label: labelPrefix + cmd.label, run: (draft) => cmd.run(draft) });
      },
    };
  }

  /**
   * Adds a scene of the 3D library (07 § 7.13). With a screen or component open, a 3D view of it
   * goes onto the canvas; otherwise the scene opens in its own tab.
   */
  async addFromLibrary(id: LibraryScene['id']): Promise<void> {
    const { toast } = useEditor.getState();
    try {
      const { docId, scene, params } = await addLibraryScene(this.libraryHost(''), id);
      const canvas = controllerFor(useEditor.getState().activeDocId);
      const name = scene.title.replace(/ scene$/, '');
      if (canvas) {
        // On an empty screen the view fills it.
        const active = this.store.getDoc(useEditor.getState().activeDocId ?? '');
        const empty = active?.kind === 'screen' && !rootNode(active)?.children?.length;
        const { width, height } = this.device();
        const props = { ...scene.viewport, ...(empty ? { x: 0, y: 0, width, height } : {}) };
        canvas.insertDocument('viewport3d', docId, name, null, { params, props });
      } else this.openDoc(docId);
      toast(`Added: ${scene.title}. Its params are in the Inspector.`);
    } catch (e) {
      toast(`The library: ${e instanceof Error ? e.message : String(e)}`, 'error');
    }
  }

  /** Whether Play native is packing or starting the program. */
  get nativeStarting(): boolean {
    return this.nativeBusy;
  }

  /**
   * Play › Play in a Windows program: packs the project as it is now and plays it in HmiCraft
   * Player, from `screen` or the start screen.
   */
  async playNative(screen: string | null): Promise<void> {
    if (this.nativeBusy) return;
    this.nativeBusy = true;
    const { toast } = useEditor.getState();
    toast('Packing the project for HmiCraft Player…');
    try {
      const { warnings, waiting } = await this.native.play(screen);
      toast(
        warnings.length > 0
          ? `HmiCraft Player started; packing gave ${warnings.length} warnings`
          : 'HmiCraft Player started',
      );
      if (waiting.length > 0)
        toast(`Not connected: ${waiting.join(', ')}. Allow it in the Data panel first.`);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      this.nativeBusy = false;
    }
  }

  async save(): Promise<SaveResult> {
    const result = await this.session.save();
    this.saveHeld = !result.complete && useEditor.getState().conflicts.length > 0;
    useEditor.getState().bump();
    return result;
  }

  /** A save that waited for the user's answers goes on after the last one. */
  private goOnSaving(): void {
    if (!this.saveHeld || useEditor.getState().conflicts.length > 0) return;
    this.saveHeld = false;
    void this.save();
  }

  undo(): void {
    this.store.undo();
  }

  redo(): void {
    this.store.redo();
  }

  /** What a save would write or remove, as the user knows it. */
  private unsavedNames(): string[] {
    return [
      ...this.store.dirtyDocs().map((id) => this.docName(id)),
      ...this.store.removedDocs().map((id) => `${this.store.fileOf(id) ?? id} (deleted)`),
    ];
  }

  /**
   * Before the project or its window closes: asks about unsaved changes, and saves them if the
   * user says so (07 § 7.2 "Close"). False keeps the project open, also when not everything
   * could be saved. Claude's work ends only when the project does close.
   */
  async mayClose(): Promise<boolean> {
    commitActiveField();
    if (!this.session.isDirty()) {
      await this.chat.finish();
      // Claude's last step has changed something.
      if (this.session.isDirty()) return this.mayClose();
    } else {
      const answer = await useCloseQuestion
        .getState()
        .ask({ project: this.projectName(), unsaved: this.unsavedNames() });
      if (answer === 'cancel') return false;
      await this.chat.finish();
      if (answer === 'save') {
        if (!(await this.save()).complete) return false;
        // Something was changed while the files were written.
        if (this.session.isDirty()) return this.mayClose();
      }
    }
    await this.session.forgetUnsaved();
    return true;
  }

  /** Closes the project; false if the user keeps it open. */
  async close(): Promise<boolean> {
    if (!(await this.mayClose())) return false;
    // A picture that a save just asked for is drawn first.
    await this.thumbnail.finish();
    this.dispose();
    this.onClosed();
    return true;
  }

  dispose(): void {
    for (const d of this.disposers) d();
    useTimeline.getState().reset();
    useScene3d.getState().reset();
    if (this.validateTimer !== null) clearTimeout(this.validateTimer);
    this.session.dispose();
  }

  async restore(c: readonly RecoveryCandidate[]): Promise<void> {
    const { setRecovery, toast } = useEditor.getState();
    let kept: Promise<void>;
    try {
      kept = this.session.restore(c, (cands) => M.restoreDocuments(this.store, cands));
    } catch (e) {
      // The question stays open: the changes are still in the autosave file only.
      toast(e instanceof Error ? e.message : String(e), 'error');
      return;
    }
    setRecovery([]);
    toast(`Restored ${c.length} document${c.length === 1 ? '' : 's'} from autosave`);
    await kept;
  }

  async discardRecovery(): Promise<void> {
    useEditor.getState().setRecovery([]);
    await this.session.discardAutosaves();
  }

  // The session closes an answered question itself (`settled`).
  keepMine(path: string, diskText: string | null): void {
    this.session.keepMine(path, diskText);
  }

  async takeDisk(path: string): Promise<void> {
    await this.session.takeDiskVersion(path);
  }

  /** Leaves the question about a file for the next save, which leaves the file alone until then. */
  decideLater(path: string): void {
    this.saveHeld = false;
    useEditor.getState().resolveConflict(path);
  }

  /** Quick fixes (07 § 7.9); bound to the model's fix helpers. */
  quickFix(problem: Problem): M.EditorQuickFix | null {
    return M.quickFixFor(this.store, problem);
  }

  docLabel(docId: string | undefined, file: string | undefined): string {
    const doc = docId ? this.store.getDoc(docId) : undefined;
    if (doc) return typeof doc.data.name === 'string' ? `${doc.data.name} — ${doc.path}` : doc.path;
    return file ?? docId ?? 'Project';
  }

  /**
   * Clicking a problem (07 § 7.9) shows its source: the node in a screen, component or scene;
   * the asset in the Assets panel; the key in the string table; the token in the token editor;
   * the source or field in the Data panel; the matching Project settings tab; and for a file
   * that could not be read, the file in the file manager.
   */
  revealProblem(docId: string | undefined, nodeId: string | undefined, problem?: Problem): void {
    const doc = docId ? this.store.getDoc(docId) : undefined;
    const pointer = problem?.path ?? '';
    const ui = useEditor.getState();
    if (!doc) {
      const file = (problem as { file?: string } | undefined)?.file;
      if (file) this.session.platform.shell.reveal(joinPath(this.session.root, file));
      return;
    }
    switch (doc.kind) {
      case 'screen':
      case 'component':
      case 'scene3d':
        ui.openDoc(doc.id);
        if (nodeId) ui.setSelection(doc.id, [nodeId]);
        return;
      case 'asset':
        useAssetPanel.getState().select(doc.id);
        ui.showPanel('assets');
        return;
      case 'strings': {
        ui.openAux('strings');
        const [first, key] = pointerSegments(pointer);
        if (first === 'strings' && key !== undefined) useReveal.getState().reveal('strings', key);
        return;
      }
      case 'tokens': {
        ui.openAux('tokens');
        const [first, name] = pointerSegments(pointer);
        if (first === 'tokens' && name !== undefined) useReveal.getState().reveal('tokens', name);
        return;
      }
      case 'data': {
        ui.showPanel('data');
        const name = typeof doc.data.name === 'string' ? doc.data.name : doc.id;
        useReveal.getState().reveal('data', dataRowOf(name, pointer));
        return;
      }
      case 'project':
        if (problem?.code.startsWith('vehicle.')) {
          useVehicle.getState().set({ on: true, panel: true });
          if (usePlay.getState().status === 'stopped') usePlay.getState().start(null);
          return;
        }
        useProjectSettings.getState().show(settingsTabOf(pointer));
        return;
    }
  }

  // ---- ProjectActions -----------------------------------------------------------------------

  openDoc(docId: string): void {
    useEditor.getState().openDoc(docId);
  }

  /**
   * 07 § 7.12: a new screen, component, 3D scene or data source is made at once with a free name
   * ("New screen", "New screen 2"…) and opened; its name waits in the Project panel, selected, to
   * be typed over (`commitRename`). No dialog.
   */
  newDocument(kind: 'screen' | 'component' | 'scene3d' | 'data'): void {
    if (kind === 'data') {
      this.newDataSource();
      return;
    }
    const base = { screen: 'New screen', component: 'New component', scene3d: 'New 3D scene' }[
      kind
    ];
    const name = M.freeDocName(this.store, kind, base);
    let created: string | null = null;
    if (kind === 'scene3d') {
      // A camera, a directional and an ambient light to start from (07 § 7.14).
      const cmd = M.createScene3d({ name });
      try {
        if (this.store.apply(cmd)) created = cmd.result.docId;
      } catch (e) {
        useEditor.getState().toast(e instanceof Error ? e.message : String(e), 'error');
      }
    } else {
      created = M.newHostDocument(this.store, kind, name, this.device());
    }
    if (created === null) return;
    this.openDoc(created);
    useDocRename.getState().start(created);
  }

  /** Rename: the name becomes editable in the Project panel (`commitRename`). */
  renameDocument(docId: string): void {
    if (this.store.getDoc(docId)) useDocRename.getState().start(docId);
  }

  /**
   * The name typed in the Project panel (07 § 7.12). For a screen or component, `folder/Name`
   * moves it into that subfolder (`screens/media/now-playing.screen.json`); a plain name keeps
   * its folder. A data source's name is its `data.<name>` path: references are rewritten
   * (02 § 2.13). Returns why it cannot be renamed, or null.
   */
  commitRename(docId: string, typed: string): string | null {
    const doc = this.store.getDoc(docId);
    if (!doc) return null;
    const old = typeof doc.data.name === 'string' ? doc.data.name : '';
    const text = typed.trim();
    if (text === '' || text === old) return null;
    if (doc.kind === 'data') return this.renameDataSource(docId, text);
    if (doc.kind === 'screen' || doc.kind === 'component') {
      const { folder, name } = splitFolderName(text);
      if (name === '') return null;
      M.renameHostDocument(this.store, docId, name, /[\\/]/.test(text) ? folder : null);
      return null;
    }
    M.renameHostDocument(this.store, docId, text);
    return null;
  }

  duplicateDocument(docId: string): void {
    const id = M.duplicateHostDocument(this.store, docId);
    if (id && this.store.getDoc(id)?.kind === 'data') this.openDataSource(id);
    else if (id) this.openDoc(id);
  }

  deleteDocument(docId: string): void {
    const doc = this.store.getDoc(docId);
    if (!doc) return;
    // Data sources are read by name (`data.<name>`), other documents by id.
    const users =
      doc.kind === 'data' && typeof doc.data.name === 'string'
        ? dataSourceUsers(this.store, doc.data.name)
        : M.referencesTo(this.store, docId);
    const msg =
      users.length > 0
        ? `Delete ${doc.path}? It is used by: ${users.join(', ')}. The file moves to the trash when you save.`
        : `Delete ${doc.path}? The file moves to the trash when you save.`;
    ifConfirmed(msg, () => {
      if (!this.store.getDoc(docId)) return;
      this.store.apply(M.deleteDocument(docId));
    });
  }

  setStartScreen(docId: string): void {
    const p = this.projectDoc();
    if (p) this.store.apply(M.setDocField(p.id, '/startScreen', docId, 'Set start screen'));
  }

  reveal(docId: string): void {
    const doc = this.store.getDoc(docId);
    if (doc) this.session.platform.shell.reveal(joinPath(this.session.root, doc.path));
  }

  /**
   * Imports images, fonts, glTF models, environments and CSV recordings (07 § 7.11, 02 § 2.12):
   * copies them into `assets/` and creates meta files in one undo step. A `.gltf` with external
   * files is packed into one `.glb`. See `AssetController.importSources`.
   */
  importAssets(): Promise<string[]> {
    return this.assets.importAssets();
  }

  /**
   * Import SVG as layers (P1, 01 § 1.6, 07 § 7.11): an SVG file as nodes of the active screen or
   * component, with its groups, names, gradients and texts. Pictures inside it become assets;
   * the file itself is not copied into the project (use Import… for an SVG image asset).
   */
  async importSvgLayers(): Promise<void> {
    const docId = useEditor.getState().activeDocId;
    const { toast } = useEditor.getState();
    if (!controllerFor(docId) || this.store.readOnly) {
      toast('Open a screen or component to import an SVG into', 'error');
      return;
    }
    const files = await this.session.platform.dialogs.pickFiles([
      { name: 'SVG', extensions: ['svg'] },
    ]);
    for (const file of files) {
      const name = basename(file);
      try {
        const drawing = readSvgLayers(await this.session.platform.fs.readText(file));
        if (drawing.count === 0) {
          toast(`${name}: there is nothing in it to import`, 'error');
          continue;
        }
        const images: (string | null)[] = [];
        for (const i of drawing.images)
          images.push(await this.importOne(i.name, i.bytes, '').catch(() => null));
        const canvas = controllerFor(docId);
        const doc = docId === null ? undefined : this.store.getDoc(docId);
        if (!canvas || !doc) return;
        const taken = collectNodeNames(doc.data);
        const fonts = projectFonts(this.store.listDocs('asset'));
        canvas.insertDrawing(
          svgNodes(drawing, layerName(name.replace(/\.svg$/i, '')) || 'drawing', {
            newId: () => canvas.newNodeId(),
            taken,
            images,
            fonts,
          }),
        );
        toast(`Imported ${name}: ${summary(drawing)}`);
        const missing = missingFonts(drawing, fonts);
        for (const w of [
          ...drawing.warnings,
          ...(missing.length > 0
            ? [`The project has no font ${missing.join(', ')}: its texts use the standard one`]
            : []),
        ])
          toast(`${name}: ${w}`, 'error');
      } catch (e) {
        toast(`Import failed for ${name}: ${e instanceof Error ? e.message : String(e)}`, 'error');
      }
    }
  }

  /** Per-locale font fallback families (02 § 2.11 `settings.fontFallback`, P1). */
  fontFallback(locale: string): string[] {
    const settings = this.projectDoc()?.data.settings;
    const table =
      typeof settings === 'object' && settings !== null && !Array.isArray(settings)
        ? (settings as Record<string, unknown>)['fontFallback']
        : undefined;
    const list =
      typeof table === 'object' && table !== null && !Array.isArray(table)
        ? (table as Record<string, unknown>)[locale]
        : undefined;
    return Array.isArray(list) ? list.filter((f): f is string => typeof f === 'string') : [];
  }

  /** Sets a locale's fallback families; an empty list removes the entry. */
  setFontFallback(locale: string, families: readonly string[]): void {
    const p = this.projectDoc();
    if (!p) return;
    const clean = [...new Set(families.map((f) => f.trim()).filter((f) => f !== ''))];
    const pointer = `/settings/fontFallback/${locale.replace(/~/g, '~0').replace(/\//g, '~1')}`;
    this.store.apply(
      M.setDocField(
        p.id,
        pointer,
        clean.length > 0 ? clean : undefined,
        `Font fallback for ${locale}`,
      ),
    );
  }

  /**
   * Image tool (07 § 7.3): the asset picker when the project has images (it can import one
   * too); otherwise straight to the file dialog. Resolves to an image asset id, or null.
   */
  readonly pickImage = async (): Promise<string | null> => {
    if (this.store.listDocs('asset').some((d) => d.data.kind === 'image'))
      return requestImagePick();
    const ids = await this.importAssets();
    return ids.find((id) => this.store.getDoc(id)?.data.kind === 'image') ?? null;
  };

  /** Shows an asset in the Assets panel, selected in the asset inspector (07 § 7.11). */
  showAsset(assetId: string): void {
    useAssetPanel.getState().select(assetId);
    useEditor.getState().showPanel('assets');
  }

  /** The nine-slice preview (02 § 2.6.8): an image asset's URL and natural size, or null. */
  imagePreview(assetId: string): { url: string; width: number; height: number } | null {
    const doc = this.store.getDoc(assetId);
    const stats = doc?.data.stats as { width?: unknown; height?: unknown } | undefined;
    if (doc?.data.kind !== 'image' || typeof stats?.width !== 'number') return null;
    if (typeof stats.height !== 'number') return null;
    const url = this.assets.assetFileUrl(assetId);
    return url === null ? null : { url, width: stats.width, height: stats.height };
  }

  imageAssets(): { id: string; label: string }[] {
    return this.store
      .listDocs('asset')
      .filter((d) => d.data.kind === 'image')
      .map((d) => ({
        id: d.id,
        label: d.path.replace(/^assets\//, '').replace(/\.meta\.json$/, ''),
      }));
  }

  // ---- Token editor and string table (07 § 7.16) -------------------------------------------

  /** Why `themes/tokens.json` is not in the project, although it is there. */
  tokensProblem(): string | null {
    return this.store.unreadable('themes/tokens.json') ?? null;
  }

  tokensDoc(): { tokens: Record<string, TokenDef> } | null {
    const d = this.store.getDoc('tokens');
    return d ? (d.data as unknown as { tokens: Record<string, TokenDef> }) : null;
  }

  setTokenValue(name: string, theme: string | null, value: unknown, coalesceKey?: string): void {
    this.store.apply(
      M.setTokenValue(
        name,
        theme,
        value as JsonValue | undefined,
        coalesceKey === undefined ? {} : { coalesceKey },
      ),
    );
  }

  addToken(name: string, type: TokenType): void {
    const value: JsonValue =
      type === 'number' ? 0 : type === 'string' ? '' : type === 'assetRef' ? null : '#808080FF';
    this.tryApply(() => M.setToken(name, { type, value }));
  }

  renameToken(oldName: string, newName: string): void {
    this.store.apply(M.renameToken(oldName, newName));
  }

  deleteToken(name: string): void {
    this.store.apply(M.deleteToken(name));
  }

  setBehavior(
    docId: string,
    nodeId: string,
    name: BehaviorName,
    config: BehaviorConfig | undefined,
  ): void {
    const ptr = M.nodePointerOf(this.store, docId, nodeId);
    const node = findNode(rootNode(this.store.getDoc(docId)), nodeId)?.node;
    if (ptr === null || !node) return;
    const before = (node.behaviors as Record<string, unknown> | undefined) ?? {};
    const current = { ...before };
    if (config === undefined) delete current[name];
    else
      current[name] = Object.fromEntries(Object.entries(config).filter(([, v]) => v !== undefined));
    const label =
      config === undefined ? `Remove ${name}` : name in before ? `Change ${name}` : `Add ${name}`;
    this.store.apply(
      M.setDocField(
        docId,
        `${ptr}/behaviors`,
        Object.keys(current).length > 0 ? current : undefined,
        label,
      ),
    );
  }

  // ---- StatesActions (07 § 7.5) -------------------------------------------------------------

  /** Applies a command; a rejected edit (e.g. a taken name) becomes a toast, not a crash. */
  /** Runs a command; a refusal shows as a toast. True if it ran. */
  private tryApply(make: () => Parameters<ProjectStore['apply']>[0]): boolean {
    try {
      this.store.apply(make());
      return true;
    } catch (e) {
      useEditor.getState().toast(e instanceof Error ? e.message : String(e), 'error');
      return false;
    }
  }

  private groupDef(
    docId: string,
    groupId: string,
  ): { name: string; states: { name: string }[] } | null {
    const groups = this.store.getDoc(docId)?.data.stateGroups;
    if (!Array.isArray(groups)) return null;
    return (
      (groups as { id: string; name: string; states: { name: string }[] }[]).find(
        (g) => g.id === groupId,
      ) ?? null
    );
  }

  addStateGroup(docId: string): void {
    this.tryApply(() =>
      M.addStateGroup(docId, 'group', { states: ['normal', 'active'], initial: 'normal' }),
    );
  }

  renameStateGroup(docId: string, groupId: string, name: string): void {
    this.tryApply(() => M.renameStateGroup(docId, groupId, name));
  }

  removeStateGroup(docId: string, groupId: string): void {
    this.tryApply(() => M.removeStateGroup(docId, groupId));
  }

  moveStateGroup(docId: string, groupId: string, index: number): void {
    this.tryApply(() => M.moveStateGroup(docId, groupId, index));
  }

  /** A group's default transition and its from → to rules, as stored. */
  private groupTiming(
    docId: string,
    groupId: string,
  ): { transition: Record<string, JsonValue>; transitions: Record<string, JsonValue>[] } {
    const groups = this.store.getDoc(docId)?.data.stateGroups;
    const g = Array.isArray(groups)
      ? (groups as Record<string, unknown>[]).find((x) => x['id'] === groupId)
      : undefined;
    const t = g?.['transition'];
    return {
      transition:
        t && typeof t === 'object' && !Array.isArray(t) ? (t as Record<string, JsonValue>) : {},
      transitions: Array.isArray(g?.['transitions'])
        ? (g['transitions'] as Record<string, JsonValue>[])
        : [],
    };
  }

  /** Sets the duration of a group's default transition, keeping its easing and delay. */
  setGroupDuration(docId: string, groupId: string, durationMs: number | undefined): void {
    this.setGroupTransition(docId, groupId, {
      durationMs: durationMs === undefined || durationMs <= 0 ? undefined : durationMs,
    });
  }

  /**
   * Changes fields of a group's default transition (`durationMs`, `easing`, `delayMs`; 03 § 3.4)
   * and keeps the others. `undefined` or `null` removes a field; a transition left empty is
   * removed. One undo step.
   */
  setGroupTransition(
    docId: string,
    groupId: string,
    changes: Readonly<Record<string, unknown>>,
  ): void {
    const next: Record<string, JsonValue> = { ...this.groupTiming(docId, groupId).transition };
    for (const [k, v] of Object.entries(changes)) {
      if (v === undefined || v === null) delete next[k];
      else next[k] = v as JsonValue;
    }
    this.tryApply(() =>
      M.setStateGroupTransition(docId, groupId, Object.keys(next).length > 0 ? next : undefined),
    );
  }

  /**
   * Sets a from → to transition of a group (03 § 3.4; `"*"` is a wildcard). `at` is the pair the
   * edited row had: when the row's states change, the rule keeps its place in the list (the first
   * match wins). `rule` undefined removes the `at` rule. One undo step.
   */
  setTransitionRule(
    docId: string,
    groupId: string,
    at: { from: string; to: string } | null,
    rule: Readonly<Record<string, unknown>> | undefined,
  ): void {
    if (rule === undefined) {
      if (at)
        this.tryApply(() => M.setStateTransitionRule(docId, groupId, at.from, at.to, undefined));
      return;
    }
    const { from, to, ...rest } = rule;
    if (typeof from !== 'string' || typeof to !== 'string') return;
    const timing: Record<string, JsonValue> = {};
    for (const [k, v] of Object.entries(rest))
      if (v !== undefined && v !== null) timing[k] = v as JsonValue;
    if (!at || (at.from === from && at.to === to)) {
      this.tryApply(() => M.setStateTransitionRule(docId, groupId, from, to, timing));
      return;
    }
    const index = this.groupTiming(docId, groupId).transitions.findIndex(
      (r) => r['from'] === at.from && r['to'] === at.to,
    );
    this.tryApply(() => {
      const remove = M.setStateTransitionRule(docId, groupId, at.from, at.to, undefined);
      const put = M.setStateTransitionRule(
        docId,
        groupId,
        from,
        to,
        timing,
        index < 0 ? {} : { index },
      );
      return {
        label: put.label,
        run(draft) {
          remove.run(draft);
          put.run(draft);
        },
      };
    });
  }

  /** Moves a from → to rule to `index` in the group's list (the first match wins). */
  moveTransitionRule(
    docId: string,
    groupId: string,
    from: string,
    to: string,
    index: number,
  ): void {
    const rule = this.groupTiming(docId, groupId).transitions.find(
      (r) => r['from'] === from && r['to'] === to,
    );
    if (!rule) return;
    const timing: Record<string, JsonValue> = { ...rule };
    delete timing['from'];
    delete timing['to'];
    this.tryApply(() => M.setStateTransitionRule(docId, groupId, from, to, timing, { index }));
  }

  addState(docId: string, groupId: string): void {
    const taken = new Set(this.groupDef(docId, groupId)?.states.map((s) => s.name) ?? []);
    let n = taken.size + 1;
    while (taken.has(`state${n}`)) n++;
    this.tryApply(() => M.addState(docId, groupId, `state${n}`));
  }

  renameState(docId: string, groupId: string, from: string, to: string): void {
    this.tryApply(() => M.renameState(docId, groupId, from, to));
  }

  removeState(docId: string, groupId: string, name: string): void {
    this.tryApply(() => M.removeState(docId, groupId, name));
  }

  setInitialState(docId: string, groupId: string, name: string): void {
    this.tryApply(() => M.setInitialState(docId, groupId, name));
  }

  setAutoRules(
    docId: string,
    groupId: string,
    rules: readonly { when: string; state: string }[],
    /** True while a rule's expression is typed: the keystrokes make one undo step. */
    typing = true,
  ): void {
    this.tryApply(() =>
      M.setAutoRules(
        docId,
        groupId,
        rules,
        typing ? { coalesceKey: `auto:${docId}:${groupId}` } : {},
      ),
    );
  }

  setAutoElse(docId: string, groupId: string, state: string | undefined): void {
    this.tryApply(() => M.setAutoElse(docId, groupId, state));
  }

  removeStateOverride(
    docId: string,
    groupId: string,
    state: string,
    o: { target: string; prop?: string; param?: string },
  ): void {
    const key: M.OverrideKey = o.param !== undefined ? { param: o.param } : { prop: o.prop ?? '' };
    this.tryApply(() => M.removeStateOverride(docId, groupId, state, o.target, key));
  }

  /** States panel: replaces an override's value (e.g. a binding's P1 `smoothMs`). */
  setStateOverrideValue(
    docId: string,
    groupId: string,
    state: string,
    o: { target: string; prop?: string; param?: string },
    value: unknown,
  ): void {
    const change =
      o.param !== undefined
        ? { nodeId: o.target, prop: o.param, value: value as JsonValue, param: true }
        : { nodeId: o.target, prop: o.prop ?? '', value: value as JsonValue };
    this.tryApply(() =>
      M.recordPropChanges(docId, groupId, state, [change], {
        label: `Change ${change.prop} in state ${state}`,
      }),
    );
  }

  addStateTrigger(
    docId: string,
    group: string,
    state: string,
    on: 'stateEntered' | 'stateExited',
  ): void {
    const current = (this.store.getDoc(docId)?.data.triggers as Trigger[] | undefined) ?? [];
    this.setTriggers(
      docId,
      null,
      [...current, { on, group, state, do: [] }],
      on === 'stateEntered' ? 'Add On enter' : 'Add On exit',
    );
    useEditor.getState().setSelection(docId, []);
    useEditor.getState().showPanel('triggers');
  }

  // ---- DataActions (07 § 7.10) --------------------------------------------------------------

  /** Applies a data command; returns the model's message instead of throwing (shown inline). */
  private applyData(make: () => Parameters<ProjectStore['apply']>[0]): string | null {
    try {
      this.store.apply(make());
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  }

  updateDataField(
    docId: string,
    fieldPath: string,
    changes: Readonly<Record<string, unknown>>,
  ): string | null {
    return this.applyData(() =>
      M.updateDataField(
        docId,
        fieldPath,
        changes as Readonly<Record<string, JsonValue | undefined>>,
        {
          coalesceKey: `data:${docId}:${fieldPath}:${Object.keys(changes).join(',')}`,
        },
      ),
    );
  }

  setDataFieldKind(
    docId: string,
    fieldPath: string,
    kind: 'value' | 'signal' | 'sequence',
    defaults?: Readonly<Record<string, unknown>>,
  ): string | null {
    return this.applyData(() =>
      M.setDataFieldKind(
        docId,
        fieldPath,
        kind,
        defaults !== undefined ? { defaults: defaults as Record<string, JsonValue> } : {},
      ),
    );
  }

  /** Adds a field at a dotted path (inside object fields too); default a number value. */
  addDataField(
    docId: string,
    fieldPath: string,
    def: Readonly<Record<string, unknown>> = { kind: 'value', type: 'number', value: 0 },
  ): string | null {
    return this.applyData(() => M.addDataField(docId, fieldPath, def as Record<string, JsonValue>));
  }

  /**
   * Creates a data source `data.<name>` (07 § 7.12), with initial fields in the same undo step
   * (e.g. sequences from an imported CSV), and selects it in the Data panel. Returns the model's
   * message when it refuses.
   */
  createDataSource(
    name: string,
    fields?: Readonly<Record<string, Readonly<Record<string, unknown>>>>,
  ): string | null {
    const cmd = (() => {
      try {
        return M.createDataSource({
          name,
          ...(fields !== undefined ? { fields: fields as Record<string, JsonValue> } : {}),
        });
      } catch (e) {
        return e instanceof Error ? e.message : String(e);
      }
    })();
    if (typeof cmd === 'string') return cmd;
    const err = this.applyData(() => cmd);
    if (err === null) {
      useDataSelection.getState().select(`data.${name}`);
      useEditor.getState().showPanel('data');
    }
    return err;
  }

  /**
   * Project panel and palette "New data source" (07 § 7.12): made at once with a free name, which
   * then waits in the Project panel to be typed over (bindings read it as `data.<name>`).
   */
  private newDataSource(): void {
    const name = freeDataSourceName(this.store);
    const err = this.createDataSource(name);
    if (err !== null) {
      useEditor.getState().toast(err, 'error');
      return;
    }
    const doc = this.store.listDocs('data').find((d) => d.data.name === name);
    if (doc) useDocRename.getState().start(doc.id);
  }

  /** Renames a data source and its file; references are rewritten (02 § 2.13). */
  renameDataSource(docId: string, name: string): string | null {
    const doc = this.store.getDoc(docId);
    if (doc === undefined) return `No data source ${docId}`;
    const folder = doc.path.slice(0, doc.path.lastIndexOf('/') + 1);
    let path = `${folder}${M.kebabCase(name)}.data.json`;
    for (let i = 2; path !== doc.path && M.pathTaken(this.store, path, docId); i++)
      path = `${folder}${M.kebabCase(name)}-${i}.data.json`;
    const err = this.applyData(() => M.renameDataSource(docId, name, { path }));
    if (err === null) useDataSelection.getState().select(`data.${name}`);
    return err;
  }

  /** Deletes a data source after a confirmation that lists its users (07 § 7.12). */
  deleteDataSource(docId: string): void {
    this.deleteDocument(docId);
  }

  /** Shows a data source in the Data panel (Project panel, 07 § 7.12). */
  openDataSource(docId: string): void {
    const name = this.store.getDoc(docId)?.data.name;
    if (typeof name === 'string') useDataSelection.getState().select(`data.${name}`);
    useEditor.getState().showPanel('data');
  }

  /** `project.settings.randomSeed` (05 § 5.9 randomWalk), for the Data panel's previews. */
  dataRandomSeed(): number {
    const settings = this.projectDoc()?.data.settings as { randomSeed?: unknown } | undefined;
    return typeof settings?.randomSeed === 'number' ? settings.randomSeed : 0;
  }

  // ---- Repeater list data (02 § 2.6.11) ------------------------------------------------------

  /** The data fields holding lists, for the repeater's List data picker. */
  listDataPaths(): ListDataPath[] {
    return listDataPaths(this.store);
  }

  /** Sets a repeater's `items` prop, one undo step. */
  setRepeaterItems(docId: string, nodeId: string, items: unknown): void {
    this.setProps(docId, [{ nodeId, prop: 'items', value: items }], 'Change items');
    this.store.breakCoalescing();
  }

  /**
   * Value-kind sources for a repeater's `itemParams` (02 § 2.6.11): bindings are checked and
   * completed with `item` (typed from the items' list) and `index` in scope (06 § 6.4).
   */
  itemValueKindSources(docId: string, nodeId: string): ValueKindSources {
    const item = repeaterItemType(this.store, docId, nodeId);
    return {
      ...this.valueKindSources(),
      checkBinding: (source, propType) =>
        check(source, scopeEnv(this.store, { docId, item, expectedPropType: propType }))
          .filter((d) => d.severity === 'error')
          .map((d) => d.message),
      bindingServices: (propType) =>
        exprServices(this.store, { docId, item, expectedPropType: propType }),
    };
  }

  /**
   * Adds several fields in one undo step, e.g. the sequences bound to the columns of an imported
   * CSV (07 § 7.10).
   */
  addDataFields(
    docId: string,
    fields: readonly { name: string; def: Record<string, unknown> }[],
  ): void {
    if (fields.length === 0) return;
    this.tryApply(() => {
      const cmds = fields.map((f) =>
        M.addDataField(docId, f.name, f.def as Record<string, JsonValue>),
      );
      return {
        label:
          fields.length === 1
            ? (cmds[0]?.label ?? 'Add data field')
            : `Add ${fields.length} data fields`,
        run(draft) {
          for (const c of cmds) c.run(draft);
        },
      };
    });
  }

  /**
   * Sets or removes (null) a data source's external feed (P1, 02 § 2.13, 08 § 8.5). An address
   * that the user types here, or turns on, is one that they allow.
   */
  setDataFeed(
    docId: string,
    feed: { url: string; enabled?: boolean; sendWrites?: boolean } | null,
  ): void {
    if (feed !== null) {
      const root = this.session.root;
      const next = { url: feed.url, sendWrites: feed.sendWrites === true };
      const before = this.store.getDoc(docId)?.data['feed'] as Partial<typeof feed> | undefined;
      const typed = before?.url?.trim() !== feed.url.trim();
      const turnedOn = feed.enabled === true && before?.enabled !== true;
      const wasAllowed = feedAllowed(root, { url: feed.url, sendWrites: false });
      if (typed || turnedOn || (next.sendWrites && before?.sendWrites !== true && wasAllowed))
        useFeedConsent.getState().allow(root, [next]);
    }
    this.tryApply(() => M.setDataFeed(docId, feed));
  }

  /** The user allows the address of a feed that came with the project (08 § 8.5). */
  allowDataFeed(docId: string): void {
    const root = this.session.root;
    const feeds = waitingFeeds(this.store, root).filter((f) => f.docId === docId);
    if (feeds.length > 0) useFeedConsent.getState().allow(root, feeds);
  }

  // ---- CAN signals (P1, 07 § 7.10, § 7.23) --------------------------------------------------

  /** Picks a file and reads it as text; null when none is picked (or it cannot be read). */
  private async pickText(filter: {
    name: string;
    extensions: string[];
  }): Promise<{ name: string; text: string } | null> {
    const files = await this.session.platform.dialogs.pickFiles([filter]);
    const file = files[0];
    if (file === undefined) return null;
    try {
      const bytes = await this.session.platform.fs.readBinary(file);
      return { name: basename(file), text: decodeText(bytes) };
    } catch (e) {
      useEditor
        .getState()
        .toast(
          `${basename(file)} cannot be read: ${e instanceof Error ? e.message : String(e)}`,
          'error',
        );
      return null;
    }
  }

  /** Import DBC… (07 § 7.10). */
  pickDbcFile(): Promise<{ name: string; text: string } | null> {
    return this.pickText({ name: 'CAN signal catalogs (DBC)', extensions: ['dbc'] });
  }

  /** Replay log… (07 § 7.23): candump `.log` or Vector `.asc`. */
  pickCanLog(): Promise<{ name: string; text: string } | null> {
    return this.pickText({
      name: 'CAN recordings (candump, Vector ASC)',
      extensions: ['log', 'asc'],
    });
  }

  importCanSignals(
    target: { docId: string } | { newSource: string },
    messages: readonly M.CanMessageDef[],
    opts: M.CanImportOptions,
  ): string | null {
    if ('docId' in target)
      return this.applyData(() => M.importCanCatalog(target.docId, messages, opts));
    try {
      const cmd = M.importCanCatalogNew(target.newSource, messages, opts);
      this.store.apply(cmd);
      useDataSelection.getState().select(`data.${target.newSource}`);
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  }

  setDataFieldCan(docId: string, fieldPath: string, link: M.CanLink | null): string | null {
    return this.applyData(() => M.setDataFieldCan(docId, fieldPath, link));
  }

  /** How long a CAN message's values stand without a frame (05 § 5.9.1); 0: for ever. */
  setCanTimeout(docId: string, message: string, timeoutMs: number): string | null {
    return this.applyData(() => M.setCanTimeout(docId, message, timeoutMs));
  }

  removeCanCatalog(docId: string): string | null {
    return this.applyData(() => M.removeCanCatalog(docId));
  }

  /** The CSV data assets (02 § 2.12) with their columns, for sequence fields. */
  csvAssets(): {
    id: string;
    label: string;
    columns: string[];
    numeric: string[];
    ascending: string[];
  }[] {
    const strings = (v: unknown): string[] =>
      Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : [];
    return this.store
      .listDocs('asset')
      .filter((d) => d.data.kind === 'data' && Array.isArray(d.data.columns))
      .map((d) => {
        const stats = (d.data.stats ?? {}) as Record<string, unknown>;
        return {
          id: d.id,
          label: d.path.replace(/^assets\//, '').replace(/\.meta\.json$/, ''),
          columns: strings(d.data.columns),
          numeric: strings(stats['numeric']),
          ascending: strings(stats['ascending']),
        };
      });
  }

  /** Parsed CSVs by asset id, kept while their meta document is unchanged. */
  private readonly csvCache = new Map<string, { meta: unknown; table: Promise<CsvTable | null> }>();

  /** The parsed CSV of a data asset (for previews), or null if it cannot be read. */
  csvTable(assetId: string): Promise<CsvTable | null> {
    const doc = this.store.getDoc(assetId);
    if (doc === undefined) return Promise.resolve(null);
    const cached = this.csvCache.get(assetId);
    if (cached !== undefined && cached.meta === doc.data) return cached.table;
    const table = this.readDataText(assetId)
      .then((text) => {
        const r = parseCsv(text);
        return r.ok ? r.table : null;
      })
      .catch(() => null);
    this.csvCache.set(assetId, { meta: doc.data, table });
    return table;
  }

  /** The text of a data asset's file (runtime-core `readDataAsset`, CSV previews). */
  private async readDataText(assetId: string): Promise<string> {
    const doc = this.store.getDoc(assetId);
    if (doc === undefined) throw new Error(`No asset ${assetId}`);
    const bytes = await this.session.platform.fs.readBinary(
      joinPath(this.session.root, this.assetFilePath(doc)),
    );
    return new TextDecoder('utf-8').decode(bytes);
  }

  /** Data panel "Import CSV…" (07 § 7.10–7.11): one CSV recording; its asset id or null. */
  async importCsv(): Promise<string | null> {
    const files = await this.session.platform.dialogs.pickFiles([
      { name: 'Data recordings (CSV)', extensions: CSV_EXT },
    ]);
    const file = files[0];
    if (file === undefined) return null;
    return this.importCsvFile(file, basename(file));
  }

  /**
   * Imports a CSV recording (02 § 2.12 `data`): checks it (09 § 9.7: ≤ 50 MB) with the runtime's
   * parser, copies it to `assets/data/` and writes its meta with the columns and stats. Problems
   * Play will skip are shown as warnings. Returns the asset id, or null (toast shown).
   */
  private async importCsvFile(file: string, name: string): Promise<string | null> {
    const fs = this.session.platform.fs;
    const toast = useEditor.getState().toast;
    try {
      const bytes = await fs.readBinary(file);
      const csv = readCsv(bytes);
      if (!csv.ok) {
        toast(`Import failed for ${name}: ${csv.error}`, 'error');
        return null;
      }
      const taken = (r: string) => M.pathTaken(this.store, `${r}.meta.json`);
      const rel = await freeAssetFile(fs, this.session.root, 'assets/data', name, bytes, taken);
      await this.session.writeAsset(rel, bytes);
      for (const w of csv.warnings) toast(`${name}: ${w}`, 'error');
      const cmd = M.createAssetMetaCommand(rel, csvMeta(csv.table, csv.stats));
      this.store.apply(cmd);
      return cmd.result.assetId;
    } catch (e) {
      toast(`Import failed for ${name}: ${e instanceof Error ? e.message : String(e)}`, 'error');
      return null;
    }
  }

  removeDataField(docId: string, fieldPath: string): string | null {
    return this.applyData(() => M.removeDataField(docId, fieldPath));
  }

  renameDataField(docId: string, fieldPath: string, name: string): string | null {
    return this.applyData(() => M.renameDataField(docId, fieldPath, name));
  }

  // ---- TriggersActions (07 § 7.7) -----------------------------------------------------------

  triggerSources(): TriggerSources {
    const named = (kind: 'screen' | 'component') =>
      this.store.listDocs(kind).map((d) => ({ id: d.id, name: this.docName(d.id) }));
    const dataPaths: string[] = [];
    const walkFields = (prefix: string, fields: unknown) => {
      if (!fields || typeof fields !== 'object') return;
      for (const [k, def] of Object.entries(fields as Record<string, { fields?: unknown }>)) {
        dataPaths.push(`${prefix}.${k}`);
        walkFields(`${prefix}.${k}`, def.fields);
      }
    };
    for (const d of this.store.listDocs('data'))
      walkFields(`data.${typeof d.data.name === 'string' ? d.data.name : d.id}`, d.data.fields);
    return {
      screens: named('screen'),
      components: named('component'),
      themes: this.themes(),
      locales: this.locales(),
      dataPaths: dataPaths.sort(),
    };
  }

  exprServices(docId: string, event: string): ExprServices {
    return exprServices(this.store, { docId, event });
  }

  triggerEvents(docId: string, nodeId: string | null): string[] {
    try {
      return M.triggerEventsFor(this.store, docId, nodeId).map((c) => c.name);
    } catch {
      return [];
    }
  }

  componentEvents(componentId: string): string[] {
    const events = this.store.getDoc(componentId)?.data.events;
    if (Array.isArray(events))
      return events
        .map((e) => (e && typeof e === 'object' ? (e as { name?: unknown }).name : null))
        .filter((n): n is string => typeof n === 'string');
    return events && typeof events === 'object' ? Object.keys(events) : [];
  }

  /**
   * Clip names of the model a `playClip`/`stopClip` target reaches (`n_car`, or `n_viewport/n_car`
   * into a 3D scene), from the asset's glTF stats (07 § 7.7). Null when the target is not a
   * model or its asset has no stats.
   */
  clipsAt(docId: string, path: string): readonly string[] | null {
    const info = M.modelInfoAt(this.store, docId, path);
    return info?.hasStats ? info.clips : null;
  }

  setTriggers(
    docId: string,
    nodeId: string | null,
    triggers: readonly Trigger[],
    label: string,
    coalesceKey?: string,
  ): void {
    const base = nodeId === null ? '' : M.nodePointerOf(this.store, docId, nodeId);
    if (base === null) return;
    const cmd = M.setDocField(
      docId,
      `${base}/triggers`,
      triggers.length > 0 ? triggers : undefined,
      label,
    );
    this.store.apply(coalesceKey ? { ...cmd, coalesceKey } : cmd);
  }

  tokenUsers(name: string): string[] {
    const names = new Set<string>();
    for (const u of M.tokenUsagesOf(this.store, name)) names.add(this.docName(u.docId));
    return [...names];
  }

  tokenUsages(name: string): TokenUsageRow[] {
    return M.tokenUsagesOf(this.store, name).map((u) => ({
      docId: u.docId,
      nodeId: u.nodeId,
      doc: this.docName(u.docId),
      label: u.label,
    }));
  }

  private docName(docId: string): string {
    const d = this.store.getDoc(docId);
    return typeof d?.data.name === 'string' ? d.data.name : (d?.path ?? docId);
  }

  strings(locale: string): Readonly<Record<string, string>> | null {
    const s = this.store.getDoc(`strings:${locale}`)?.data.strings;
    return s && typeof s === 'object' && !Array.isArray(s) ? (s as Record<string, string>) : null;
  }

  setString(locale: string, key: string, value: string | undefined): void {
    this.store.apply(M.setString(locale, key, value));
  }

  /** Why the strings file of a locale is not in the project, although it is there. */
  stringsProblem(locale: string): string | null {
    return this.store.unreadable(M.stringsPath(locale)) ?? null;
  }

  addStringKey(key: string, defaultText: string): boolean {
    return this.tryApply(() => M.addStringKey(key, defaultText));
  }

  renameStringKey(oldKey: string, newKey: string): void {
    this.store.apply(M.renameStringKey(oldKey, newKey));
  }

  deleteStringKey(key: string): void {
    this.store.apply(M.deleteStringKey(key));
  }

  /** String table "Import CSV…" (07 § 7.16, P1): the picked file's name and text, or null. */
  async pickStringsCsv(): Promise<{ name: string; text: string } | null> {
    const files = await this.session.platform.dialogs.pickFiles([
      { name: 'Translations (CSV)', extensions: ['csv'] },
    ]);
    const file = files[0];
    if (file === undefined) return null;
    try {
      const bytes = await this.session.platform.fs.readBinary(file);
      return { name: basename(file), text: new TextDecoder('utf-8').decode(bytes) };
    } catch (e) {
      useEditor
        .getState()
        .toast(
          `Could not read ${basename(file)}: ${e instanceof Error ? e.message : String(e)}`,
          'error',
        );
      return null;
    }
  }

  /**
   * String table "Export CSV…": writes `<project>-strings.csv` into a folder the user picks
   * (asking before replacing a file). Resolves with the file's path, or null.
   */
  async saveStringsCsv(text: string): Promise<string | null> {
    const { dialogs, fs } = this.session.platform;
    const toast = useEditor.getState().toast;
    if (!dialogs.pickExportFolder) {
      toast('Exporting files needs the HmiCraft desktop app.', 'error');
      return null;
    }
    // Any folder, for listing and writing files only (src-tauri preview_cmd.rs).
    const dir = await dialogs.pickExportFolder({
      title: 'Export strings to folder',
      anyFolder: true,
    });
    if (dir === null) return null;
    const name = `${M.kebabName(this.projectName())}-strings.csv`;
    const path = joinPath(dir, name);
    try {
      const exists = (await fs.list(dir, { recursive: false }).catch(() => [])).some(
        (e) => e.path === path,
      );
      if (exists && !(await confirmAction(`${name} already exists in that folder. Replace it?`)))
        return null;
      await fs.writeTextAtomic(path, text);
      toast(`Exported the string table to ${path}`);
      return path;
    } catch (e) {
      toast(`Export failed: ${e instanceof Error ? e.message : String(e)}`, 'error');
      return null;
    }
  }

  /** Applies a CSV import's translations as one undo step. */
  importStrings(
    edits: readonly { locale: string; key: string; value: string }[],
    label: string,
  ): void {
    this.tryApply(() => M.importStrings(edits, label));
  }

  insertDocument(kind: 'instance' | 'repeater' | 'navigator' | 'viewport3d', docId: string): void {
    const active = useEditor.getState().activeDocId;
    const controller = controllerFor(active);
    const doc = this.store.getDoc(docId);
    if (!controller || !doc) {
      useEditor.getState().toast('Open a screen or component first.', 'error');
      return;
    }
    controller.insertDocument(
      kind,
      docId,
      typeof doc.data.name === 'string' ? doc.data.name : docId,
      null,
    );
  }

  openTokens(): void {
    useEditor.getState().openAux('tokens');
  }

  openStrings(): void {
    useEditor.getState().openAux('strings');
  }

  /**
   * An edit made on the State map (07 § 7.22): applied as one undo step; a refusal shows as a
   * message. Returns whether it was applied.
   */
  runMapEdit(make: () => Parameters<ProjectStore['apply']>[0]): boolean {
    return this.tryApply(make);
  }

  /** Where boxes moved on the State map were left (`.hmicraft/state-map.json`). */
  readMapPlaces(): Promise<unknown> {
    return this.session.readEditorJson('state-map.json');
  }

  writeMapPlaces(data: unknown): void {
    void this.session.writeEditorJson('state-map.json', data);
  }

  /** The State map (07 § 7.22); with `docId`, showing that document's states. */
  openStateMap(docId?: string): void {
    if (docId !== undefined) useStateMap.getState().showDoc(docId);
    useEditor.getState().openAux('stateMap');
  }

  // ---- Component section (07 § 7.13) ---------------------------------------------------------

  /**
   * Declares a param of any property type with a default that fits it (02 § 2.9). An enum starts
   * with two values. A rejected name becomes a toast.
   */
  addParam(docId: string, name: string, type: string): void {
    const decl: Record<string, JsonValue> = { type };
    if (type === 'enum') decl['values'] = [...NEW_ENUM_VALUES];
    decl['default'] = defaultForType(type, NEW_ENUM_VALUES) as JsonValue;
    this.tryApply(() => M.addParam(docId, name, decl));
  }

  updateParamDefault(docId: string, name: string, value: unknown): void {
    this.tryApply(() => M.updateParam(docId, name, { default: value as JsonValue }));
  }

  /**
   * Changes fields of a param declaration (`type`, `values`, `default`, `description`) in one undo
   * step; `undefined` removes a field.
   */
  updateParam(docId: string, name: string, changes: Readonly<Record<string, unknown>>): void {
    this.tryApply(() =>
      M.updateParam(docId, name, changes as Readonly<Record<string, JsonValue | undefined>>),
    );
  }

  /** Replaces the typed args of a custom event (`{ name: { type, values? } }`, 02 § 2.9). */
  setEventArgs(docId: string, name: string, args: Readonly<Record<string, unknown>>): void {
    this.tryApply(() => M.setEventArgs(docId, name, args as Record<string, JsonValue>));
  }

  removeParam(docId: string, name: string): void {
    this.store.apply(M.removeParam(docId, name));
  }

  renameParam(docId: string, from: string, to: string): void {
    this.store.apply(M.renameParam(docId, from, to));
  }

  addEvent(docId: string, name: string): void {
    this.store.apply(M.addEvent(docId, name));
  }

  removeEvent(docId: string, name: string): void {
    this.store.apply(M.removeEvent(docId, name));
  }

  exposeAsParam(docId: string, nodeId: string, prop: string, paramName: string): void {
    try {
      this.store.apply(M.exposeAsParam(docId, nodeId, prop, paramName));
    } catch (e) {
      useEditor.getState().toast(e instanceof Error ? e.message : String(e), 'error');
    }
  }

  // ---- Inspector: components, params, value kinds -------------------------------------------

  components(): { id: string; name: string }[] {
    return this.store
      .listDocs('component')
      .map((d) => ({ id: d.id, name: typeof d.data.name === 'string' ? d.data.name : d.id }));
  }

  componentParams(componentId: string): Record<string, ParamDef> {
    const params = this.store.getDoc(componentId)?.data.params;
    return params && typeof params === 'object' && !Array.isArray(params)
      ? (params as unknown as Record<string, ParamDef>)
      : {};
  }

  setNodeField(docId: string, nodeId: string, field: string, value: unknown): void {
    const pointer = M.nodePointerOf(this.store, docId, nodeId);
    if (pointer !== null)
      this.store.apply(M.setDocField(docId, `${pointer}/${field}`, value, `Change ${field}`));
  }

  setParam(
    docId: string,
    nodeId: string,
    field: 'params' | 'itemParams',
    name: string,
    value: unknown,
    final = true,
  ): void {
    const pointer = M.nodePointerOf(this.store, docId, nodeId);
    if (pointer === null) return;
    const coalesceKey = `param:${docId}:${nodeId}:${field}:${name}`;
    // While a state is pinned, an instance (or viewport) param edit is recorded as a param
    // override of that state (07 § 7.5, 03 § 3.4); `undefined` removes the override.
    const state = field === 'params' ? recordingNow(docId).state : null;
    if (state !== null)
      this.tryApply(() =>
        M.recordPropChanges(
          docId,
          state.groupId,
          state.pin.state,
          [{ nodeId, prop: name, value: value as JsonValue | undefined, param: true }],
          { label: `Change ${name} in state ${state.pin.state}`, coalesceKey },
        ),
      );
    else
      this.store.apply(
        M.setDocField(
          docId,
          `${pointer}/${field}/${M.escapePointer(name)}`,
          value,
          `Change ${name}`,
          coalesceKey,
        ),
      );
    if (final) this.store.breakCoalescing();
  }

  private valueSources: ValueKindSources | null = null;

  valueKindSources(): ValueKindSources {
    this.valueSources ??= {
      tokensFor: (propType) =>
        M.tokensFor(this.store, propType, useEditor.getState().previewTheme ?? this.defaultTheme()),
      stringKeys: () => {
        const strings = this.store.getDoc(`strings:${this.defaultLocale()}`)?.data.strings;
        if (!strings || typeof strings !== 'object' || Array.isArray(strings)) return [];
        return Object.entries(strings)
          .filter((e): e is [string, string] => typeof e[1] === 'string')
          .map(([key, text]) => ({ key, text }))
          .sort((x, y) => (x.key < y.key ? -1 : 1));
      },
      addStringKey: (key, text) => this.addStringKey(key, text),
      checkBinding: (source, propType) => {
        const docId = useEditor.getState().activeDocId;
        if (!docId) return M.bindingErrors(source, propType);
        // Scope-aware check of the active document; only errors block (warnings show in Problems).
        return check(source, scopeEnv(this.store, { docId, expectedPropType: propType }))
          .filter((d) => d.severity === 'error')
          .map((d) => d.message);
      },
      withoutValue: ({ param, ...at }, source) => {
        if (param) return M.canLackValue(this.store, at, source) ? {} : undefined;
        const fallback = M.suggestFallback(this.store, at, source);
        return fallback === undefined ? undefined : { fallback };
      },
      bindingServices: (propType) =>
        exprServices(this.store, {
          docId: useEditor.getState().activeDocId ?? '',
          expectedPropType: propType,
        }),
      // P1 binding presets: Switch on state… (10 § 10.4).
      stateGroups: () => stateGroupsOf(this.store.getDoc(useEditor.getState().activeDocId ?? '')),
    };
    return this.valueSources;
  }

  // ---- LayersActions / InspectorActions ----------------------------------------------------

  /**
   * Renames a node; expressions that read it by name follow (P1 refactoring, 01 § 1.6) unless
   * `updateReferences` is false. A toast says how many were rewritten.
   */
  renameNode(
    docId: string,
    nodeId: string,
    name: string,
    opts: { updateReferences?: boolean } = {},
  ): void {
    const refs = renamedReferences(this.store, docId, nodeId, name, opts);
    if (this.store.apply(M.renameNode(docId, nodeId, name, opts)) && refs > 0)
      useEditor
        .getState()
        .toast(`Renamed; updated ${refs} expression${refs === 1 ? '' : 's'} that read the node`);
  }

  setEditorFlags(
    docId: string,
    nodeIds: readonly string[],
    flags: { locked?: boolean; hidden?: boolean },
  ): void {
    this.store.apply(M.setEditorFlags(docId, nodeIds, flags));
  }

  moveNodes(docId: string, nodeIds: readonly string[], parentId: string, index: number): void {
    this.store.apply(M.moveNodes(docId, nodeIds, parentId, index));
  }

  setProps(
    docId: string,
    edits: readonly { nodeId: string; prop: string; value: unknown }[],
    label: string,
    coalesceKey?: string,
  ): void {
    const { key, state } = recordingNow(docId);
    const changes = edits.map((e) => ({
      nodeId: e.nodeId,
      prop: e.prop,
      value: e.value as JsonValue,
    }));
    // Auto-key (07 § 7.8): edits become keys at the playhead of the animation shown in the
    // Timeline. It takes precedence over state recording.
    if (key !== null) {
      this.tryApply(() =>
        M.recordAnimationKeys(
          docId,
          key.animation,
          key.t,
          changes,
          coalesceKey ? { coalesceKey: `key:${coalesceKey}` } : {},
        ),
      );
      return;
    }
    // While a state is pinned, edits are recorded as overrides of that state (07 § 7.5).
    if (state !== null) {
      this.store.apply(
        M.recordPropChanges(
          docId,
          state.groupId,
          state.pin.state,
          changes,
          coalesceKey ? { coalesceKey: `rec:${coalesceKey}` } : {},
        ),
      );
      return;
    }
    this.store.apply(M.setProps(docId, edits, label, coalesceKey));
  }

  // ---- Timeline (07 § 7.8) -------------------------------------------------------------------

  addAnimation(docId: string): string | null {
    const name = M.freeAnimationName(this.store, docId);
    try {
      this.store.apply(M.addAnimation(docId, name));
      return name;
    } catch (e) {
      useEditor.getState().toast(e instanceof Error ? e.message : String(e), 'error');
      return null;
    }
  }

  renameAnimation(docId: string, from: string, to: string): void {
    this.tryApply(() => M.renameAnimation(docId, from, to));
  }

  removeAnimation(docId: string, name: string): void {
    this.tryApply(() => M.removeAnimation(docId, name));
  }

  // P1 animation layers (03 § 3.5).

  addAnimationLayer(docId: string): string | null {
    const taken = M.animationLayerNames(this.store, docId);
    let n = 1;
    while (taken.includes(`layer${n}`)) n++;
    const name = `layer${n}`;
    return this.tryApply(() => M.addAnimationLayer(docId, name)) ? name : null;
  }

  setAnimationLayer(
    docId: string,
    name: string,
    patch: AnimationLayerPatch,
    coalesceKey?: string,
  ): void {
    this.tryApply(() =>
      M.setAnimationLayer(
        docId,
        name,
        patch as M.AnimationLayerInit,
        coalesceKey ? { coalesceKey } : {},
      ),
    );
  }

  renameAnimationLayer(docId: string, from: string, to: string): void {
    this.tryApply(() => M.renameAnimationLayer(docId, from, to));
  }

  removeAnimationLayer(docId: string, name: string): void {
    this.tryApply(() => M.removeAnimationLayer(docId, name));
  }

  moveAnimationLayer(docId: string, name: string, index: number): void {
    this.tryApply(() => M.moveAnimationLayer(docId, name, index));
  }

  /**
   * P1 *Animate along the guide* (07 § 7.4): a new animation that moves the nodes along their
   * whole guide; a closed guide is followed round and round. Shown in the Timeline.
   */
  animateAlongGuide(docId: string, nodeIds: readonly string[]): void {
    const engine = engineFor(docId);
    const name = M.freeAnimationName(this.store, docId, 'followGuide');
    const closed = nodeIds.every((id) => engine?.guideOf(id)?.closed === true);
    const list = this.store.getDoc(docId)?.data.animations;
    const animation: JsonValue = {
      name,
      durationMs: 2000,
      ...(closed ? { loop: 'loop' } : {}),
      tracks: nodeIds.map((target) => ({
        target,
        prop: 'guideProgress',
        keys: [
          { t: 0, v: 0, ...(closed ? {} : { easing: 'easeInOutCubic' }) },
          { t: 2000, v: 1 },
        ],
      })),
    };
    const made = this.tryApply(() =>
      M.setDocField(
        docId,
        '/animations',
        [...(Array.isArray(list) ? (list as JsonValue[]) : []), animation],
        'Animate along the guide',
      ),
    );
    if (!made) return;
    useTimeline.getState().setAnimation(docId, name);
    useTimeline.getState().setPlayhead(docId, 0);
    useEditor.getState().showPanel('timeline');
  }

  setAnimationSettings(
    docId: string,
    name: string,
    patch: AnimationSettingsPatch,
    coalesceKey?: string,
  ): void {
    this.tryApply(() =>
      M.setAnimationSettings(docId, name, patch, coalesceKey ? { coalesceKey } : {}),
    );
  }

  addTrack(docId: string, name: string, target: string, prop: string, atMs: number): void {
    const v = this.valueAt(docId, target, prop);
    this.tryApply(() =>
      M.addTrack(docId, name, { target, prop, keys: [{ t: atMs, v: (v ?? null) as JsonValue }] }),
    );
  }

  removeTrack(docId: string, name: string, target: string, prop: string): void {
    this.tryApply(() => M.removeTrack(docId, name, target, prop));
  }

  setKeys(docId: string, name: string, keys: readonly KeyEdit[], coalesceKey?: string): void {
    this.tryApply(() =>
      M.setKeys(
        docId,
        name,
        keys.map((k) => ({ ...k, v: k.v as JsonValue })) as M.AnimationKeyEdit[],
        coalesceKey ? { coalesceKey } : {},
      ),
    );
  }

  updateKeys(
    docId: string,
    name: string,
    edits: readonly {
      target: string;
      prop: string;
      t: number;
      v?: unknown;
      easing?: Easing | null;
    }[],
    coalesceKey?: string,
  ): void {
    this.tryApply(() =>
      M.updateKeys(
        docId,
        name,
        edits as readonly M.AnimationKeyUpdate[],
        coalesceKey ? { coalesceKey } : {},
      ),
    );
  }

  moveKeys(
    docId: string,
    name: string,
    moves: readonly { target: string; prop: string; fromT: number; toT: number }[],
    coalesceKey?: string,
  ): void {
    this.tryApply(() => M.moveKeys(docId, name, moves, coalesceKey ? { coalesceKey } : {}));
  }

  removeKeys(docId: string, name: string, keys: readonly KeyRef[]): void {
    this.tryApply(() => M.removeKeys(docId, name, keys));
  }

  setLeadEasing(
    docId: string,
    name: string,
    target: string,
    prop: string,
    easing: Easing | null,
  ): void {
    this.tryApply(() =>
      M.setTrackLeadEasing(
        docId,
        name,
        target,
        prop,
        easing as Parameters<typeof M.setTrackLeadEasing>[4],
      ),
    );
  }

  animatableProps(docId: string, nodeId: string): readonly { name: string; type: string }[] {
    const node = findNode(rootNode(this.store.getDoc(docId)), nodeId)?.node;
    if (!node) return [];
    return getNodeProps(node.type).map((p) => ({ name: p.name, type: p.type }));
  }

  /** The displayed value at the playhead (the canvas shows the animation there), else authored. */
  valueAt(docId: string, nodeId: string, prop: string): unknown {
    const shown =
      engineFor(docId)?.displayed(nodeId, prop) ?? sceneEngineFor(docId)?.displayed(nodeId, prop);
    if (shown !== undefined) return shown;
    const node = findNode(rootNode(this.store.getDoc(docId)), nodeId)?.node;
    return node?.props?.[prop];
  }

  nodeLabel(docId: string, nodeId: string): string {
    const node = findNode(rootNode(this.store.getDoc(docId)), nodeId)?.node;
    return node ? `${node.name} · ${node.type}` : nodeId;
  }

  selectNode(docId: string, nodeId: string): void {
    useEditor.getState().setSelection(docId, [nodeId]);
  }

  breakCoalescing(): void {
    this.store.breakCoalescing();
  }

  /** Canvas actions bound to one document. */
  canvasActions(docId: string): CanvasActions {
    const cached = this.canvasActionCache.get(docId);
    if (cached) return cached;
    const a: CanvasActions = {
      setProps: (edits, label, key) => this.setProps(docId, edits, label, key),
      insertNode: (parentId, node: NodeData) => {
        const parent = findNode(rootNode(this.store.getDoc(docId)), parentId)?.node;
        this.store.apply(M.insertNode(docId, parentId, parent?.children?.length ?? 0, node));
      },
      pasteNodes: (parentId, nodes, offset) =>
        M.pasteNodes(this.store, docId, parentId, nodes, offset),
      removeNodes: (ids) => {
        this.store.apply(M.removeNodes(docId, ids));
      },
      duplicateNodes: (ids) => M.duplicateNodes(this.store, docId, ids),
      groupNodes: (ids, opts) => M.groupNodes(this.store, docId, ids, opts),
      ungroupNodes: (ids, boxes) => {
        this.store.apply(M.ungroupNodes(docId, ids, boxes));
      },
      reorderNodes: (ids, step) => M.reorderNodes(this.store, docId, ids, step),
      moveNodes: (ids, parentId, index) => this.moveNodes(docId, ids, parentId, index),
      createComponent: (ids, boxes) => {
        // Named in place in the Project panel afterwards, like a new component (07 § 7.12).
        const name = M.freeDocName(this.store, 'component', 'New component');
        try {
          const r = M.createComponent(this.store, docId, ids, name, boxes);
          if (r) {
            useEditor
              .getState()
              .toast(`Created component ${name}: type its name in the Project panel`);
            useEditor.getState().showPanel('project');
            useDocRename.getState().start(r.componentId);
          }
          return r?.instanceId ?? null;
        } catch (e) {
          useEditor.getState().toast(e instanceof Error ? e.message : String(e), 'error');
          return null;
        }
      },
      setEditorFlags: (ids, flags) => this.setEditorFlags(docId, ids, flags),
      setGuides: (guides) => {
        this.store.apply(M.setDocField(docId, '/editor/guides', guides, 'Change guides'));
      },
      breakCoalescing: () => this.store.breakCoalescing(),
      newNodeId: () => M.newId('n'),
    };
    this.canvasActionCache.set(docId, a);
    return a;
  }

  /** A free node name in a document (used by tools). */
  freeName(docId: string, base: string): string {
    return freeName(rootNode(this.store.getDoc(docId)), base);
  }

  // ---- shortcuts (07 § 7.18) ---------------------------------------------------------------

  /** Ctrl+S, wherever the focus is; also behind a dialog that is no question about files. */
  private onSaveKey(e: KeyboardEvent): void {
    if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 's') return;
    e.preventDefault();
    if (this.asking) return;
    commitActiveField();
    void this.save();
  }

  private onGlobalKey(e: KeyboardEvent): void {
    if (e.defaultPrevented || modalOpen()) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (ctrl && (k === 'z' || k === 'y')) {
      const redo = k === 'y' || e.shiftKey;
      const t = e.target;
      // Typed text has an undo of its own, as long as there is something to take back.
      if (fieldUndoes(t, redo)) return;
      e.preventDefault();
      if (redo && fieldUndoes(t)) return;
      // What the field holds counts first: a number set with its arrows, a name that is not new.
      if (holdsText(t) && !showsValue(t)) commitActiveField();
      if (redo) this.redo();
      else this.undo();
    } else if (isField(e.target)) return;
    else if (!ctrl && !e.altKey && TOOL_KEYS[k] && !this.store.readOnly) {
      // Scene tabs have their own keys (07 § 7.14: W/E/R/Q gizmos), not the 2D tools.
      if (this.store.getDoc(useEditor.getState().activeDocId ?? '')?.kind === 'scene3d') return;
      useEditor.getState().setTool(TOOL_KEYS[k]);
    }
  }
}
