/**
 * The editor window (07 § 7.1): toolbar, dockable panels (dockview) and status bar. Documents
 * open as tabs in the center group; Layers and Inspector follow the active tab.
 */
import {
  DockviewReact,
  type DockviewApi,
  type DockviewReadyEvent,
  type DockviewTheme,
  type IDockviewPanelProps,
} from 'dockview-react';
import 'dockview-react/dist/styles/dockview.css';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type FunctionComponent,
  type MouseEvent,
  type ReactNode,
} from 'react';

import { CanvasView } from '../canvas/CanvasView';
import { Inspector } from '../panels/Inspector';
import { LayersPanel } from '../panels/LayersPanel';
import { ProblemsPanel } from '../panels/ProblemsPanel';
import { AssetsPanel } from '../assets/AssetsPanel';
import { ImagePicker } from '../assets/ImagePicker';
import { ProjectPanel } from '../panels/ProjectPanel';
import { ConsolePanel } from '../panels/ConsolePanel';
import { DataPanel } from '../panels/DataPanel';
import { StatesPanel } from '../panels/StatesPanel';
import { PlayView } from '../play/PlayView';
import { LiveValuesPanel } from '../play/LiveValuesPanel';
import {
  arrangeLiveValues,
  arrangePlayPanel,
  playPanelPosition,
  syncPickedToSelection,
  useLiveEdit,
} from '../play/live-edit';
import { HistoryPanel } from '../panels/HistoryPanel';
import { LearnPanel } from '../learn/LearnPanel';
import { useLearn } from '../learn/learn-store';
import { useUiRequests } from '../state/ui-requests';
import { RenameNodeDialog } from './RenameNodeDialog';
import { usePlay } from '../state/play-store';
import { StringTable } from '../panels/StringTable';
import { TriggersPanel } from '../panels/TriggersPanel';
import { TimelinePanel } from '../panels/TimelinePanel';
import { TokenEditor } from '../panels/TokenEditor';
import { docView, useEditor, type AuxKind } from '../state/editor-store';
import { useStateMap } from '../state-map/map-store';
import { StateMapView } from '../state-map/StateMapView';
import {
  buildCommands,
  CONTEXT_MENU,
  PANELS,
  SCENE_CONTEXT_MENU,
  type AppCommand,
} from './command-list';
import { sceneViewFor } from '../scene3d/scene-registry';
import { CommandPalette } from './CommandPalette';
import { ConflictDialog, RecoveryDialog, Toasts } from './Dialogs';
import { ExportDialog } from '../export/ExportDialog';
import { DeployDialog } from '../export/DeployDialog';
import { ClientDemoDialog } from '../client-demo/ClientDemoDialog';
import { PreviewDialog } from '../preview/PreviewDialog';
import { AgentDialog } from '../agent/AgentDialog';
import { ChatPanel } from '../agent/chat/ChatPanel';
import { CanPanel } from '../can/CanPanel';
import { DbcImportHost } from '../can/DbcImportDialog';
import { hasCanCatalog } from '../can/catalog';
import { useChat } from '../agent/chat/chat-store';
import type { EditorController } from './editor-controller';
import { watchFocus } from './focus-watch';
import type { PanelKeys } from './key-target';
import { Toolbar } from './Toolbar';
import { TitleBar } from './TitleBar';
import { MenuBar } from './MenuBar';
import { appMenus } from './app-menus';
import { NO_APP, type AppActions } from './app-actions';
import { AppSettingsDialog, useAppSettings } from './AppSettings';
import { useRecents } from '../state/recents-store';
import { ProjectSettingsDialog } from './ProjectSettingsDialog';
import { useProjectSettings } from '../state/settings-request';
import { commitActiveField } from '../ui/commit-field';

/** dockview's dark theme with the editor's colors (styles.css), by night and by day. */
const DOCK_THEME: DockviewTheme = {
  name: 'hmicraft',
  className: 'dockview-theme-dark dock-theme',
};

/** Titles of the tabs that open beside the documents. */
const AUX_TITLES: Record<AuxKind, string> = {
  tokens: 'Tokens',
  strings: 'Strings',
  stateMap: 'State map',
};

/** Width of the Claude panel when it first opens, in px. */
const CHAT_WIDTH = 400;

/** The default panel arrangement (07 § 7.1); also what View → Reset panel layout restores. */
function buildDefaultLayout(api: DockviewApi): void {
  // Columns first (project | documents | inspector), then split the side columns vertically:
  // splitting a lone group would create full-width rows instead.
  api.addPanel({ id: 'inspector', component: 'inspector', title: 'Inspector' });
  api.addPanel({
    id: 'project',
    component: 'project',
    title: 'Project',
    position: { referencePanel: 'inspector', direction: 'left' },
  });
  api.addPanel({
    id: 'welcome',
    component: 'welcome',
    title: 'Start',
    position: { referencePanel: 'inspector', direction: 'left' },
  });
  api.addPanel({
    id: 'layers',
    component: 'layers',
    title: 'Layers',
    position: { referencePanel: 'project', direction: 'below' },
  });
  api.addPanel({
    id: 'states',
    component: 'states',
    title: 'States',
    position: { referencePanel: 'layers', direction: 'within' },
    inactive: true,
  });
  api.addPanel({
    id: 'problems',
    component: 'problems',
    title: 'Problems',
    position: { referencePanel: 'inspector', direction: 'below' },
  });
  api.addPanel({
    id: 'console',
    component: 'console',
    title: 'Console',
    position: { referencePanel: 'problems', direction: 'within' },
    inactive: true,
  });
  api.addPanel({
    id: 'data',
    component: 'data',
    title: 'Data',
    position: { referencePanel: 'layers', direction: 'within' },
    inactive: true,
  });
  api.addPanel({
    id: 'triggers',
    component: 'triggers',
    title: 'Triggers',
    position: { referencePanel: 'inspector', direction: 'within' },
    inactive: true,
  });
  addTimeline(api);
  addAssets(api);
  api.getPanel('project')?.api.setSize({ width: 240 });
  api.getPanel('inspector')?.api.setSize({ width: 290 });
  api.getPanel('problems')?.api.setSize({ height: 160 });
}

/** The Assets panel (07 § 7.11) joins the bottom dock, behind the Timeline. */
function addAssets(api: DockviewApi, active = false): void {
  const anchor = api.getPanel('timeline') ?? api.getPanel('problems');
  api.addPanel({
    id: 'assets',
    component: 'assets',
    title: 'Assets',
    position: anchor
      ? { referencePanel: anchor.id, direction: 'within' }
      : { referencePanel: 'inspector', direction: 'below' },
    inactive: !active,
  });
}

/** The Timeline (07 § 7.8) docks below the documents: it needs the width. */
function addTimeline(api: DockviewApi): void {
  const anchor = api.panels.find((p) => p.id.startsWith('doc:')) ?? api.getPanel('welcome');
  api.addPanel({
    id: 'timeline',
    component: 'timeline',
    title: 'Timeline',
    position: anchor
      ? { referencePanel: anchor.id, direction: 'below' }
      : { referencePanel: 'inspector', direction: 'left' },
  });
  api.getPanel('timeline')?.api.setSize({ height: 220 });
}

const FIXED_PANELS = ['inspector', 'project', 'layers', 'problems'];

/** Tabs of the center group besides the State map: in front, the Inspector shows theirs. */
const CENTER_TABS = /^(doc:|welcome$|tokens$|strings$|play$)/;

/** Where a closed panel comes back: beside the first of these that is there. */
const HOME_OF: Readonly<Record<string, readonly string[]>> = {
  project: ['layers'],
  layers: ['states', 'data', 'project'],
  states: ['layers', 'data', 'project'],
  data: ['layers', 'states', 'project'],
  inspector: ['triggers', 'history', 'claude', 'can'],
  triggers: ['inspector', 'history', 'claude', 'can'],
  // P1 (07 § 7.23): the CAN tab sits beside the Inspector.
  can: ['inspector', 'triggers', 'history', 'claude'],
  problems: ['console', 'timeline'],
  console: ['problems', 'timeline'],
};

/** Brings a panel forward, and back when it was closed (View › Panels, 07 § 7.1). */
function showPanel(api: DockviewApi, id: string): void {
  const existing = api.getPanel(id);
  if (existing) {
    existing.api.setActive();
    return;
  }
  const title = PANELS.find((p) => p.id === id)?.title;
  if (title === undefined) return;
  if (id === 'timeline') addTimeline(api);
  else if (id === 'assets') addAssets(api, true);
  else {
    const beside = HOME_OF[id]?.find((p) => api.getPanel(p));
    const left = id === 'project' || id === 'layers' || id === 'states' || id === 'data';
    const panel = api.addPanel({
      id,
      component: id,
      title,
      position:
        beside !== undefined
          ? {
              referencePanel: beside,
              direction:
                id === 'project'
                  ? 'above'
                  : id === 'layers' && beside === 'project'
                    ? 'below'
                    : 'within',
            }
          : { direction: left ? 'left' : 'right' },
    });
    if (beside === undefined) panel.api.setSize({ width: left ? 240 : 290 });
  }
  api.getPanel(id)?.api.setActive();
}

/**
 * Around a panel with things of its own to select (`key-target.ts`): the canvas does not hear the
 * keys that are pressed there. Around States only Delete stays: the others are for the layer.
 */
const own = (panel: ReactNode, keys: PanelKeys = 'all') => <div data-keys={keys}>{panel}</div>;

/** A click on a tab goes on into its panel. With the focus on the tab, Delete would close it. */
function intoPanel(e: MouseEvent): void {
  const tab = (e.target as Element).closest('.dv-tab');
  const area = tab && document.getElementById(tab.getAttribute('aria-controls') ?? '');
  area?.focus({ preventScroll: true });
}

function docTitle(c: EditorController, docId: string): string {
  const d = c.session.store.getDoc(docId);
  const name = d?.data.name;
  return typeof name === 'string' ? name : docId;
}

export function Workbench({
  controller,
  app = NO_APP,
}: {
  controller: EditorController;
  app?: AppActions;
}) {
  const apiRef = useRef<DockviewApi | null>(null);
  const openDocs = useEditor((s) => s.openDocs);
  const activeDocId = useEditor((s) => s.activeDocId);
  const revision = useEditor((s) => s.revision);
  const problems = useEditor((s) => s.problems);
  const selection = useEditor((s) => docView(s, s.activeDocId).selection);
  const view = useEditor((s) => docView(s, s.activeDocId).view);

  useEffect(watchFocus, []);

  // The State map edits through the controller, and keeps where boxes were moved (07 § 7.22).
  useEffect(() => {
    const map = useStateMap.getState();
    map.setActions(controller);
    void map.loadPlaces();
    return () => useStateMap.getState().setActions(null);
  }, [controller]);

  const components = useMemo<Record<string, FunctionComponent<IDockviewPanelProps>>>(
    () => ({
      project: () => own(<ProjectPanel actions={controller} />),
      layers: () => <LayersPanel actions={controller} />,
      states: () => own(<StatesPanel actions={controller} />, 'delete'),
      data: () => own(<DataPanel actions={controller} />),
      triggers: () => own(<TriggersPanel actions={controller} />),
      timeline: () => own(<TimelinePanel actions={controller} />),
      inspector: () => <Inspector actions={controller} />,
      problems: () => own(<ProblemsPanel actions={controller} />),
      assets: () => own(<AssetsPanel actions={controller.assets} />),
      console: () => own(<ConsolePanel actions={controller} />),
      play: () => own(<PlayView attach={controller.playAttach} vehicle={controller.vehicle} />),
      // P1: Edit → History (07 § 7.17) and live edit's Live values tab (07 § 7.15).
      history: () => own(<HistoryPanel />),
      liveValues: () => own(<LiveValuesPanel />),
      // P1 onboarding (07 § 7.21): the Learn panel's interactive tutorial.
      learn: () => <LearnPanel actions={controller} />,
      // The chat with Claude (11 § 11.7).
      claude: () => own(<ChatPanel chat={controller.chat} />),
      tokens: () => own(<TokenEditor actions={controller} />),
      strings: () => own(<StringTable actions={controller} />),
      // 07 § 7.22: the project's state machines as boxes and arrows.
      stateMap: () => own(<StateMapView />),
      // P1 (07 § 7.23): the CAN bus of the project's signals.
      can: () => own(<CanPanel actions={controller} />),
      welcome: () => (
        <p className="panel-empty">
          Open a screen or component from the Project panel. Documents open as tabs here.
        </p>
      ),
      document: (props: IDockviewPanelProps<{ docId: string }>) => (
        <CanvasView
          docId={props.params.docId}
          deps={controller.engineDeps}
          actions={controller.canvasActions(props.params.docId)}
          device={controller.device}
          pickImage={controller.pickImage}
        />
      ),
    }),
    [controller],
  );

  /** Restores the saved layout; false if there is none or it does not fit this project. */
  const restoreLayout = (api: DockviewApi): boolean => {
    const saved = controller.takeInitialLayout();
    if (!saved || typeof saved !== 'object') return false;
    try {
      api.fromJSON(saved as Parameters<DockviewApi['fromJSON']>[0]);
    } catch {
      api.clear();
      return false;
    }
    if (FIXED_PANELS.some((id) => !api.getPanel(id))) {
      api.clear();
      return false;
    }
    const ui = useEditor.getState();
    for (const p of [...api.panels]) {
      const docId = (p.params as { docId?: string } | undefined)?.docId;
      if (!docId) continue;
      if (controller.session.store.getDoc(docId)) ui.openDoc(docId);
      else p.api.close();
    }
    // Panels added in later versions join their default group.
    if (!api.getPanel('states')) {
      api.addPanel({
        id: 'states',
        component: 'states',
        title: 'States',
        position: { referencePanel: 'layers', direction: 'within' },
        inactive: true,
      });
    }
    if (!api.getPanel('console')) {
      api.addPanel({
        id: 'console',
        component: 'console',
        title: 'Console',
        position: { referencePanel: 'problems', direction: 'within' },
        inactive: true,
      });
    }
    if (!api.getPanel('data')) {
      api.addPanel({
        id: 'data',
        component: 'data',
        title: 'Data',
        position: { referencePanel: 'layers', direction: 'within' },
        inactive: true,
      });
    }
    if (!api.getPanel('triggers')) {
      api.addPanel({
        id: 'triggers',
        component: 'triggers',
        title: 'Triggers',
        position: { referencePanel: 'inspector', direction: 'within' },
        inactive: true,
      });
    }
    // A run never survives a reload.
    api.getPanel('play')?.api.close();
    api.getPanel('liveValues')?.api.close();
    if (!api.getPanel('welcome') && !api.panels.some((p) => p.id.startsWith('doc:'))) {
      api.addPanel({
        id: 'welcome',
        component: 'welcome',
        title: 'Start',
        position: { referencePanel: 'inspector', direction: 'left' },
      });
    }
    if (!api.getPanel('timeline')) addTimeline(api);
    if (!api.getPanel('assets')) addAssets(api);
    return true;
  };

  const onReady = (e: DockviewReadyEvent) => {
    const api = e.api;
    apiRef.current = api;
    if (!restoreLayout(api)) buildDefaultLayout(api);
    // Save the arrangement (debounced) to .hmicraft/workspace.json.
    let saveTimer: ReturnType<typeof setTimeout> | null = null;
    api.onDidLayoutChange(() => {
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(
        () => void controller.session.writeWorkspace({ layout: api.toJSON() }),
        1000,
      );
    });
    api.onDidActivePanelChange((e) => {
      // The Inspector shows the State map's selection while the map is in front.
      const id = e.panel?.id;
      if (id === 'stateMap') useStateMap.getState().setFront(true);
      else if (id !== undefined && CENTER_TABS.test(id)) useStateMap.getState().setFront(false);
      const docId = (e.panel?.params as { docId?: string } | undefined)?.docId;
      if (docId && useEditor.getState().activeDocId !== docId)
        useEditor.getState().setActiveDoc(docId);
    });
    api.onDidRemovePanel((p) => {
      if (p.id === 'stateMap') useStateMap.getState().setFront(false);
      const docId = (p.params as { docId?: string } | undefined)?.docId;
      if (docId) useEditor.getState().closeDoc(docId);
      // Closing the Play tab stops the run.
      if (p.id === 'play' && usePlay.getState().status !== 'stopped') usePlay.getState().stop();
    });
    controller.openStartDocument();
  };

  // Keep document tabs in sync with the store's open documents.
  const syncDocPanels = () => {
    const api = apiRef.current;
    if (!api) return;
    const openDocs = useEditor.getState().openDocs;
    for (const docId of openDocs) {
      const id = `doc:${docId}`;
      const existing = api.getPanel(id);
      if (existing) {
        existing.api.setTitle(docTitle(controller, docId));
        continue;
      }
      const anchor = api.panels.find((p) => p.id.startsWith('doc:')) ?? api.getPanel('welcome');
      api.addPanel({
        id,
        component: 'document',
        title: docTitle(controller, docId),
        params: { docId },
        position: anchor
          ? { referencePanel: anchor.id, direction: 'within' }
          : { referencePanel: 'inspector', direction: 'left' },
      });
    }
    for (const p of [...api.panels]) {
      const docId = (p.params as { docId?: string } | undefined)?.docId;
      if (docId && !openDocs.includes(docId)) p.api.close();
    }
  };
  // View → Reset panel layout: rebuild the default arrangement and reopen the documents.
  const layoutResetSeq = useEditor((s) => s.layoutResetSeq);
  const lastReset = useRef(layoutResetSeq);
  useEffect(() => {
    const api = apiRef.current;
    if (!api || layoutResetSeq === lastReset.current) return;
    lastReset.current = layoutResetSeq;
    const docs = [...useEditor.getState().openDocs];
    const active = useEditor.getState().activeDocId;
    api.clear();
    buildDefaultLayout(api);
    const ui = useEditor.getState();
    for (const d of docs) ui.openDoc(d);
    if (active) ui.setActiveDoc(active);
    syncDocPanels();
  });

  useEffect(syncDocPanels, [openDocs, controller, revision]);

  // Play mode (07 § 7.15): the Play tab exists while a run does; the Console comes forward.
  const playStatus = usePlay((s) => s.status);
  useEffect(() => {
    const api = apiRef.current;
    if (!api) return;
    const panel = api.getPanel('play');
    if (playStatus === 'stopped') {
      panel?.api.close();
      arrangeLiveValues(api, false);
      return;
    }
    if (panel) return;
    // P1 live edit: Play opens beside the documents (split view) instead of among them.
    const liveEdit = useLiveEdit.getState().on;
    api.addPanel({
      id: 'play',
      component: 'play',
      title: '▶ Play',
      // Keep the iframe in the page while another tab is in front: detaching it unloads the
      // prototype.
      renderer: 'always',
      position: playPanelPosition(api, liveEdit),
    });
    arrangeLiveValues(api, liveEdit);
    api.getPanel('console')?.api.setActive();
    // P1 (07 § 7.23): a project with CAN signals shows its bus beside the Inspector.
    if (hasCanCatalog(controller.session.store)) showPanel(api, 'can');
    api.getPanel('play')?.api.setActive();
  }, [playStatus, controller]);

  // Switching live edit during a run moves the Play tab; a picked node is selected in the design.
  const liveEdit = useLiveEdit((s) => s.on);
  useEffect(() => {
    const api = apiRef.current;
    if (!api || usePlay.getState().status === 'stopped') return;
    arrangePlayPanel(api, liveEdit);
    arrangeLiveValues(api, liveEdit);
  }, [liveEdit]);
  useEffect(() => syncPickedToSelection(), []);

  // Edit → History (P1): show the History panel, next to the Inspector the first time.
  const historySeq = useUiRequests((s) => s.historySeq);
  useEffect(() => {
    const api = apiRef.current;
    if (!api || historySeq === 0) return;
    const existing = api.getPanel('history');
    if (existing) {
      existing.api.setActive();
      return;
    }
    api.addPanel({
      id: 'history',
      component: 'history',
      title: 'History',
      position: api.getPanel('inspector')
        ? { referencePanel: 'inspector', direction: 'within' }
        : { referencePanel: 'layers', direction: 'within' },
    });
  }, [historySeq]);

  // Help → Learn (P1, 07 § 7.21): show the Learn panel, next to the Inspector the first time.
  const learnSeq = useLearn((s) => s.showSeq);
  useEffect(() => {
    const api = apiRef.current;
    if (!api || learnSeq === 0) return;
    const existing = api.getPanel('learn');
    if (existing) {
      existing.api.setActive();
      return;
    }
    api.addPanel({
      id: 'learn',
      component: 'learn',
      title: 'Learn',
      position: api.getPanel('inspector')
        ? { referencePanel: 'inspector', direction: 'within' }
        : { referencePanel: 'layers', direction: 'within' },
    });
  }, [learnSeq]);

  // ✳ Claude (11 § 11.7): show the chat panel, next to the Inspector the first time.
  const chatSeq = useChat((s) => s.showSeq);
  useEffect(() => {
    const api = apiRef.current;
    if (!api || chatSeq === 0) return;
    const existing = api.getPanel('claude');
    if (existing) {
      existing.api.setActive();
      return;
    }
    const panel = api.addPanel({
      id: 'claude',
      component: 'claude',
      title: 'Claude',
      position: api.getPanel('inspector')
        ? { referencePanel: 'inspector', direction: 'within' }
        : { direction: 'right' },
    });
    // A conversation needs more room than the Inspector's fields.
    if (panel.api.width < CHAT_WIDTH) panel.api.setSize({ width: CHAT_WIDTH });
  }, [chatSeq]);

  // Panel requests from commands (e.g. States › On enter… shows Triggers).
  const panelRequest = useEditor((s) => s.panelRequest);
  useEffect(() => {
    const api = apiRef.current;
    if (!api || !panelRequest) return;
    showPanel(api, panelRequest.id);
  }, [panelRequest]);

  // F5 plays or stops; Shift+F5 plays from the active screen. Heard before the field that has the
  // focus: some fields keep their keys to themselves, and the web view would load the page again.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'F5') return;
      e.preventDefault();
      const play = usePlay.getState();
      if (play.status !== 'stopped') {
        play.stop();
        return;
      }
      const st = useEditor.getState();
      const active = st.activeDocId;
      const isScreen = active !== null && st.session?.store.getDoc(active)?.kind === 'screen';
      if (e.shiftKey && !isScreen) return;
      commitActiveField();
      play.start(e.shiftKey ? active : null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // Command palette and quick open (07 § 7.18), wherever the focus is.
  const commands = useMemo(() => buildCommands(controller, app), [controller, app]);
  const menus = useMemo(
    () =>
      appMenus(commands, app, () => useRecents.getState().projects ?? [], controller.session.root),
    [commands, app, controller],
  );
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const ctrl = e.ctrlKey || e.metaKey;
      if (!ctrl || e.altKey) return;
      if (e.key === ',' && !e.shiftKey) {
        e.preventDefault();
        useAppSettings.getState().setOpen(true);
        return;
      }
      if (e.key.toLowerCase() !== 'p') return;
      e.preventDefault();
      useEditor.getState().setPalette(e.shiftKey ? 'commands' : 'open');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Token editor and string table open as tabs in the center group (07 § 7.16).
  const auxRequest = useEditor((s) => s.auxRequest);
  useEffect(() => {
    const api = apiRef.current;
    if (!api || !auxRequest) return;
    const existing = api.getPanel(auxRequest.kind);
    if (existing) {
      existing.api.setActive();
      return;
    }
    const anchor = api.panels.find((p) => p.id.startsWith('doc:')) ?? api.getPanel('welcome');
    api.addPanel({
      id: auxRequest.kind,
      component: auxRequest.kind,
      title: AUX_TITLES[auxRequest.kind],
      position: anchor
        ? { referencePanel: anchor.id, direction: 'within' }
        : { referencePanel: 'inspector', direction: 'left' },
    });
  }, [auxRequest]);

  useEffect(() => {
    const api = apiRef.current;
    if (!api || !activeDocId) return;
    const p = api.getPanel(`doc:${activeDocId}`);
    if (p && !p.api.isActive) p.api.setActive();
  }, [activeDocId]);

  const errors = problems.filter((p) => p.severity === 'error').length;
  const warnings = problems.filter((p) => p.severity === 'warning').length;
  const devices = controller.devices();
  const store = controller.session.store;
  const dirty = store.readOnly ? 0 : store.dirtyDocs().length + store.removedDocs().length;
  void revision;

  return (
    <div className="workbench">
      <TitleBar
        frame={controller.session.platform.frame}
        title={`${dirty > 0 ? '● ' : ''}${controller.projectName()}`}
        path={controller.session.root}
      >
        <MenuBar menus={menus} />
      </TitleBar>
      <Toolbar
        themes={controller.themes()}
        locales={controller.locales()}
        defaultTheme={controller.defaultTheme()}
        defaultLocale={controller.defaultLocale()}
        devices={devices}
        activeDevice={controller.device().id}
        onDevice={(id) => controller.setActiveDevice(id)}
        onSave={() => void controller.save()}
        onUndo={() => controller.undo()}
        onRedo={() => controller.redo()}
        onSettings={() => useProjectSettings.getState().show('devices')}
      />
      <div className="dock" onClick={intoPanel}>
        <DockviewReact
          className="dockview"
          theme={DOCK_THEME}
          components={components}
          onReady={onReady}
        />
      </div>
      <footer className="statusbar">
        <span>{dirty > 0 ? `● ${dirty} unsaved` : 'Saved'}</span>
        <span>
          {errors} errors · {warnings} warnings
        </span>
        <span>{controller.device().name}</span>
        <span>{selection.length > 0 ? `${selection.length} selected` : ''}</span>
        <span className="spacer" />
        <CursorReadout />
        <span>{view ? `${Math.round(view.scale * 100)}%` : ''}</span>
      </footer>
      <DbcImportHost actions={controller} />
      <RecoveryDialog
        onRestore={(c) => void controller.restore(c)}
        onDiscard={() => void controller.discardRecovery()}
      />
      <ConflictDialog
        onKeepMine={(p, t) => controller.keepMine(p, t)}
        onTakeDisk={(p) => void controller.takeDisk(p)}
        onLater={(p) => controller.decideLater(p)}
      />
      <CommandPalette
        commands={() => commands}
        documents={() =>
          store
            .listDocs()
            .filter((d) => d.kind === 'screen' || d.kind === 'component')
            .map((d) => ({
              id: d.id,
              kind: d.kind,
              path: d.path,
              name: typeof d.data.name === 'string' ? d.data.name : d.id,
            }))
        }
        openDoc={(id) => useEditor.getState().openDoc(id)}
      />
      <CanvasContextMenu commands={commands} />
      <RenameNodeDialog actions={controller} />
      <ImagePicker />
      <PreviewDialog preview={controller.preview} />
      <AgentDialog link={controller.agent} />
      <ExportDialog exporter={controller.exporter} />
      <ClientDemoDialog exporter={controller.clientDemo} choices={controller.exporter} />
      <DeployDialog deployer={controller.native} choices={controller.exporter} />
      <ProjectSettingsDialog
        actions={controller.resources}
        openTokens={() => {
          useProjectSettings.getState().close();
          controller.openTokens();
        }}
        openStrings={() => {
          useProjectSettings.getState().close();
          controller.openStrings();
        }}
      />
      <AppSettingsDialog platform={controller.session.platform} />
      <Toasts />
    </div>
  );
}

/** Pointer position in design px; its own component so moves do not re-render the workbench. */
function CursorReadout() {
  const cursor = useEditor((s) => s.cursor);
  return <span className="cursor-readout">{cursor ? `x ${cursor[0]}  y ${cursor[1]}` : ''}</span>;
}

/** Canvas right-click menu (07 § 7.3), built from the command list. */
function CanvasContextMenu({ commands }: { commands: readonly AppCommand[] }) {
  const menu = useEditor((s) => s.contextMenu);
  const ref = useRef<HTMLUListElement>(null);
  // Keep the menu inside the window: shift it up or left once its size is known.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !menu) return;
    const r = el.getBoundingClientRect();
    el.style.left = `${Math.max(4, Math.min(menu.x, window.innerWidth - r.width - 4))}px`;
    el.style.top = `${Math.max(4, Math.min(menu.y, window.innerHeight - r.height - 4))}px`;
  }, [menu]);
  useEffect(() => {
    if (!menu) return;
    const close = () => useEditor.getState().setContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', onKey);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', close);
    };
  }, [menu]);
  if (!menu) return null;
  const byId = new Map(commands.map((c) => [c.id, c]));
  const menuIds = sceneViewFor(useEditor.getState().activeDocId)
    ? SCENE_CONTEXT_MENU
    : CONTEXT_MENU;
  const items = menuIds
    .map((id) => (id === null ? null : byId.get(id)))
    .filter((c): c is AppCommand | null => c !== undefined);
  const goTo = commands.find((c) => c.id === 'go.component');
  if (goTo?.enabled()) items.unshift(goTo, null);
  // Everything drawn under the pointer (07 § 7.3 "Select layer"), when more than one thing is.
  const layers = menu.layers ?? [];
  return (
    <ul
      className="menu context-menu"
      role="menu"
      ref={ref}
      style={{ left: menu.x, top: menu.y }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {layers.length > 1 && (
        <>
          <li className="menu-heading" role="presentation">
            Select layer
          </li>
          {layers.map((l) => (
            <li key={`layer:${l.id}`} role="none">
              <button
                role="menuitemradio"
                aria-checked={l.selected}
                className="layer-choice"
                style={{ paddingLeft: 10 + 12 * Math.min(l.depth, 6) }}
                onClick={() => {
                  useEditor.getState().setContextMenu(null);
                  l.select();
                }}
              >
                <span>{l.label}</span>
                <span className="muted">{l.selected ? '✓' : ''}</span>
              </button>
            </li>
          ))}
          <li className="separator" role="separator" />
        </>
      )}
      {items.map((c, i) =>
        c === null ? (
          <li key={`sep${i}`} className="separator" role="separator" />
        ) : (
          <li key={c.id} role="none">
            <button
              role="menuitem"
              disabled={!c.enabled()}
              onClick={() => {
                useEditor.getState().setContextMenu(null);
                c.run();
              }}
            >
              <span>{c.title}</span>
              <span className="muted">{c.shortcut ?? ''}</span>
            </button>
          </li>
        ),
      )}
    </ul>
  );
}
