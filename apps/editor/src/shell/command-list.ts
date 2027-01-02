/**
 * Every editor command in one list (07 § 7.18: "All commands are reachable from the command
 * palette, which shows each command's shortcut"). The palette, the canvas context menu and the
 * alignment bar all draw from here.
 */
import { LIBRARY_SCENES } from '@hmicraft/std-library';

import type { AlignMode } from '../canvas/align';
import type { CanvasController } from '../canvas/controller';
import { controllerFor } from '../canvas/registry';
import { sceneViewFor, type SceneViewCommands } from '../scene3d/scene-registry';
import { findNode, rootNode } from '../project/nodes';
import { TOOL_KEYS, useEditor, type Tool } from '../state/editor-store';
import { useExportUi } from '../export/exporter';
import { useDeployUi } from '../export/native-deploy';
import { useClientDemo } from '../client-demo/demo-exporter';
import { useAgent } from '../agent/agent-store';
import { useChat } from '../agent/chat/chat-store';
import { usePreview } from '../preview/preview-store';
import { useLiveEdit } from '../play/live-edit';
import { useLearn } from '../learn/learn-store';
import { useUiRequests } from '../state/ui-requests';
import { renameTarget } from './RenameNodeDialog';
import { useAbout } from './AboutDialog';
import { NO_APP, type AppActions } from './app-actions';
import { useAppSettings } from './AppSettings';
import { useProjectSettings } from '../state/settings-request';
import { useAppTheme, type Appearance } from '../state/app-theme';
import { useCanvasPrefs } from '../state/canvas-prefs';
import { usePlay } from '../state/play-store';
import type { EditorController } from './editor-controller';

export interface AppCommand {
  id: string;
  title: string;
  group: string;
  shortcut?: string;
  enabled(): boolean;
  /** For switches: whether it is on. */
  checked?(): boolean;
  run(): void;
}

const isMac = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform);
const mod = isMac ? '⌘' : 'Ctrl+';

function copyText(text: string): void {
  void navigator.clipboard?.writeText(text);
}

/** The panels of the workbench (07 § 7.1), in the order of View › Panels. */
export const PANELS: readonly { id: string; title: string }[] = [
  { id: 'project', title: 'Project' },
  { id: 'layers', title: 'Layers' },
  { id: 'states', title: 'States' },
  { id: 'data', title: 'Data' },
  { id: 'inspector', title: 'Inspector' },
  { id: 'triggers', title: 'Triggers' },
  { id: 'can', title: 'CAN' },
  { id: 'timeline', title: 'Timeline' },
  { id: 'assets', title: 'Assets' },
  { id: 'problems', title: 'Problems' },
  { id: 'console', title: 'Console' },
];

const APPEARANCES: readonly [Appearance, string][] = [
  ['night', 'Night'],
  ['day', 'Day'],
  ['system', 'Like the system'],
];

export function buildCommands(ec: EditorController, app: AppActions = NO_APP): AppCommand[] {
  const canvas = (): CanvasController | undefined =>
    controllerFor(useEditor.getState().activeDocId);
  const selection = () => {
    const st = useEditor.getState();
    return st.activeDocId ? (st.docViews[st.activeDocId]?.selection ?? []) : [];
  };
  const writable = () => !ec.store.readOnly;
  const selectedType = (id: string): string | undefined => {
    const st = useEditor.getState();
    return st.activeDocId
      ? findNode(rootNode(ec.store.getDoc(st.activeDocId)), id)?.node.type
      : undefined;
  };
  /** Component or template of the single selected instance or repeater. */
  const selectedSource = (): string | null => {
    const st = useEditor.getState();
    const ids = selection();
    if (ids.length !== 1 || !st.activeDocId) return null;
    const n = findNode(rootNode(ec.store.getDoc(st.activeDocId)), ids[0]!)?.node;
    const target =
      n?.type === 'instance' ? n.component : n?.type === 'repeater' ? n.template : undefined;
    return typeof target === 'string' && ec.store.getDoc(target) ? target : null;
  };
  const has = (n: number) => () => canvas() !== undefined && selection().length >= n && writable();
  /** The 2D canvas or the 3D scene view of the active tab, for the shared Edit/Arrange commands. */
  type EditTarget = Pick<
    SceneViewCommands,
    | 'cut'
    | 'copy'
    | 'paste'
    | 'duplicateSelection'
    | 'deleteSelection'
    | 'selectAll'
    | 'group'
    | 'ungroup'
  >;
  const editTarget = (): EditTarget | undefined =>
    canvas() ?? sceneViewFor(useEditor.getState().activeDocId);
  const hasEdit = (n: number) => () =>
    editTarget() !== undefined && selection().length >= n && writable();
  const onEdit = (
    title: string,
    group: string,
    run: (c: EditTarget) => void,
    shortcut?: string,
    need = 1,
  ): AppCommand => ({
    id: `${group}.${title}`.toLowerCase().replace(/[^a-z0-9.]+/g, '-'),
    title,
    group,
    ...(shortcut ? { shortcut } : {}),
    enabled: hasEdit(need),
    run: () => {
      const c = editTarget();
      if (c) run(c);
    },
  });
  const onCanvas = (
    title: string,
    group: string,
    run: (c: CanvasController) => void,
    shortcut?: string,
    need = 1,
  ): AppCommand => ({
    id: `${group}.${title}`.toLowerCase().replace(/[^a-z0-9.]+/g, '-'),
    title,
    group,
    ...(shortcut ? { shortcut } : {}),
    enabled: has(need),
    run: () => {
      const c = canvas();
      if (c) run(c);
    },
  });
  const tools = Object.entries(TOOL_KEYS).map(([key, tool]: [string, Tool]) => ({
    id: `tool.${tool}`,
    title: `Tool: ${tool}`,
    group: 'Tools',
    shortcut: key.toUpperCase(),
    enabled: () => writable() || tool === 'select',
    run: () => useEditor.getState().setTool(tool),
  }));
  const aligns: [AlignMode, string][] = [
    ['left', 'Align left'],
    ['center', 'Align horizontal centers'],
    ['right', 'Align right'],
    ['top', 'Align top'],
    ['middle', 'Align vertical centers'],
    ['bottom', 'Align bottom'],
  ];

  const activeScreen = (): string | null => {
    const id = useEditor.getState().activeDocId;
    return id !== null && ec.store.getDoc(id)?.kind === 'screen' ? id : null;
  };
  const always = () => true;

  return [
    {
      id: 'file.new',
      title: 'New project…',
      group: 'File',
      enabled: always,
      run: () => app.newProject(),
    },
    {
      id: 'file.open',
      title: 'Open folder…',
      group: 'File',
      enabled: always,
      run: () => app.openFolder(),
    },
    {
      id: 'file.projects',
      title: 'Show all projects',
      group: 'File',
      enabled: always,
      run: () => app.showProjects(),
    },
    {
      id: 'file.save',
      title: 'Save',
      group: 'File',
      shortcut: `${mod}S`,
      enabled: writable,
      run: () => void ec.save(),
    },
    {
      id: 'file.close',
      title: 'Close project',
      group: 'File',
      enabled: () => true,
      run: () => void ec.close(),
    },
    {
      id: 'file.reveal',
      title: 'Show project in the file manager',
      group: 'File',
      enabled: () => ec.session.platform.kind === 'tauri',
      run: () => ec.session.platform.shell.reveal(ec.session.root),
    },
    ...(app.exit !== undefined
      ? [{ id: 'file.exit', title: 'Exit', group: 'File', enabled: always, run: app.exit }]
      : []),
    {
      // P1 several windows (07 § 7.2): the desktop app only.
      id: 'file.newWindow',
      title: 'New window',
      group: 'File',
      shortcut: `${mod}Shift+N`,
      enabled: () => ec.session.platform.windows !== undefined,
      run: () => {
        ec.session.platform.windows
          ?.open()
          .catch((e: unknown) => useEditor.getState().toast(String(e), 'error'));
      },
    },
    {
      id: 'file.export',
      title: 'Export prototype…',
      group: 'File',
      enabled: () => true,
      run: () => useExportUi.getState().setOpen(true),
    },
    {
      id: 'file.client-demo',
      title: 'Client demo…',
      group: 'File',
      enabled: always,
      run: () => useClientDemo.getState().setOpen(true),
    },
    {
      id: 'file.deploy-qnx',
      title: 'Deploy a kit for QNX (cluster)…',
      group: 'File',
      enabled: () => ec.session.platform.native !== undefined,
      run: () => useDeployUi.getState().setOpen(true, 'qnx'),
    },
    {
      id: 'file.deploy-android',
      title: 'Deploy a kit for Android (infotainment)…',
      group: 'File',
      enabled: () => ec.session.platform.native !== undefined,
      run: () => useDeployUi.getState().setOpen(true, 'android'),
    },
    {
      id: 'file.deploy-other',
      title: 'Deploy a kit for another platform…',
      group: 'File',
      enabled: () => ec.session.platform.native !== undefined,
      run: () => useDeployUi.getState().setOpen(true, 'other'),
    },
    {
      id: 'file.deploy-windows',
      title: 'Deploy for Windows…',
      group: 'File',
      enabled: () => ec.session.platform.native !== undefined,
      run: () => useDeployUi.getState().setOpen(true, 'windows'),
    },
    {
      id: 'play.start',
      title: 'Play',
      group: 'Play',
      shortcut: 'F5',
      enabled: () => usePlay.getState().status === 'stopped',
      run: () => usePlay.getState().start(null),
    },
    {
      id: 'play.from-here',
      title: 'Play from this screen',
      group: 'Play',
      shortcut: 'Shift+F5',
      enabled: () => usePlay.getState().status === 'stopped' && activeScreen() !== null,
      run: () => {
        const id = activeScreen();
        if (id !== null) usePlay.getState().start(id);
      },
    },
    {
      id: 'play.stop',
      title: 'Stop',
      group: 'Play',
      shortcut: 'F5',
      enabled: () => usePlay.getState().status !== 'stopped',
      run: () => usePlay.getState().stop(),
    },
    {
      id: 'play.native',
      title: 'Play in a Windows program',
      group: 'Play',
      enabled: () => ec.session.platform.native !== undefined && !ec.nativeStarting,
      run: () => void ec.playNative(null),
    },
    {
      id: 'play.native-here',
      title: 'Play this screen in a Windows program',
      group: 'Play',
      enabled: () =>
        ec.session.platform.native !== undefined && !ec.nativeStarting && activeScreen() !== null,
      run: () => {
        const id = activeScreen();
        if (id !== null) void ec.playNative(id);
      },
    },
    {
      id: 'play.live-edit',
      title: 'Live edit (Play beside the design)',
      group: 'Play',
      enabled: () => true,
      checked: () => useLiveEdit.getState().on,
      run: () => useLiveEdit.getState().setOn(!useLiveEdit.getState().on),
    },
    {
      id: 'play.preview-device',
      title: 'Preview on device…',
      group: 'Play',
      enabled: () => true,
      run: () => usePreview.getState().setDialogOpen(true),
    },
    {
      id: 'file.connect-claude',
      title: 'Connect Claude…',
      group: 'File',
      enabled: () => true,
      run: () => useAgent.getState().setDialogOpen(true),
    },
    {
      id: 'edit.undo',
      title: 'Undo',
      group: 'Edit',
      shortcut: `${mod}Z`,
      enabled: () => ec.store.canUndo(),
      run: () => ec.undo(),
    },
    {
      id: 'edit.redo',
      title: 'Redo',
      group: 'Edit',
      shortcut: `${mod}Shift+Z`,
      enabled: () => ec.store.canRedo(),
      run: () => ec.redo(),
    },
    // P1 (07 § 7.17): the undo history; clicking an entry reverts to it.
    {
      id: 'edit.history',
      title: 'History…',
      group: 'Edit',
      enabled: () => true,
      run: () => useUiRequests.getState().showHistory(),
    },
    // P1 node-rename refactoring (01 § 1.6): expressions reading the node follow.
    {
      id: 'edit.rename-node',
      title: 'Rename node…',
      group: 'Edit',
      shortcut: 'F2',
      enabled: () => renameTarget() !== null,
      run: () => {
        const target = renameTarget();
        if (target) useUiRequests.getState().openRename(target);
      },
    },
    onEdit('Cut', 'Edit', (c) => c.cut(), `${mod}X`),
    onEdit('Copy', 'Edit', (c) => c.copy(), `${mod}C`),
    { ...onEdit('Paste', 'Edit', (c) => c.paste(false), `${mod}V`, 0) },
    { ...onEdit('Paste in place', 'Edit', (c) => c.paste(true), `${mod}Shift+V`, 0) },
    onEdit('Duplicate', 'Edit', (c) => c.duplicateSelection(), `${mod}D`),
    onEdit('Delete', 'Edit', (c) => c.deleteSelection(), 'Delete'),
    { ...onEdit('Select all', 'Edit', (c) => c.selectAll(), `${mod}A`, 0) },
    onEdit('Group', 'Arrange', (c) => c.group(), `${mod}G`),
    {
      ...onEdit('Ungroup', 'Arrange', (c) => c.ungroup(), `${mod}Shift+G`),
      enabled: () =>
        hasEdit(1)() &&
        selection().some((id) => {
          const t = selectedType(id);
          return t === 'group' || t === 'group3d';
        }),
    },
    onCanvas(
      'Create component from selection',
      'Arrange',
      (c) => c.createComponentFromSelection(),
      `${mod}Alt+K`,
    ),
    onCanvas('Wrap in stack', 'Arrange', (c) => c.wrapInStack()),
    // P1 (02 § 2.6.1): motion guides.
    {
      ...onCanvas('Follow guide', 'Arrange', (c) => c.followGuide(), undefined, 2),
      enabled: () => has(2)() && canvas()?.canFollowGuide() === true,
    },
    {
      ...onCanvas('Leave guide', 'Arrange', (c) => c.leaveGuide()),
      enabled: () => has(1)() && canvas()?.canLeaveGuide() === true,
    },
    onCanvas('Bring forward', 'Arrange', (c) => c.reorder(1), `${mod}]`),
    onCanvas('Send backward', 'Arrange', (c) => c.reorder(-1), `${mod}[`),
    onCanvas('Bring to front', 'Arrange', (c) => c.reorder(Infinity), `${mod}Shift+]`),
    onCanvas('Send to back', 'Arrange', (c) => c.reorder(-Infinity), `${mod}Shift+[`),
    onCanvas('Lock / unlock', 'Arrange', (c) => c.toggleFlag('locked'), `${mod}L`),
    onCanvas('Hide / show in editor', 'Arrange', (c) => c.toggleFlag('hidden'), `${mod}Shift+H`),
    ...aligns.map(([mode, title]) => onCanvas(title, 'Align', (c) => c.align(mode), undefined, 2)),
    onCanvas('Distribute horizontally', 'Align', (c) => c.distribute('x'), undefined, 3),
    onCanvas('Distribute vertically', 'Align', (c) => c.distribute('y'), undefined, 3),
    onCanvas('Match width', 'Align', (c) => c.matchSize('width'), undefined, 2),
    onCanvas('Match height', 'Align', (c) => c.matchSize('height'), undefined, 2),
    {
      id: 'edit.copy-path',
      title: 'Copy path',
      group: 'Edit',
      enabled: () => canvas() !== undefined && selection().length === 1,
      run: () => {
        const p = canvas()?.selectionPath();
        if (p) copyText(p);
      },
    },
    {
      id: 'edit.copy-json',
      title: 'Copy as JSON',
      group: 'Edit',
      enabled: () => canvas() !== undefined && selection().length > 0,
      run: () => {
        const c = canvas();
        if (c) copyText(c.selectionJson());
      },
    },
    {
      id: 'view.fit',
      title: 'Zoom to fit',
      group: 'View',
      shortcut: `${mod}0`,
      enabled: () => canvas() !== undefined,
      run: () => canvas()?.fit(),
    },
    {
      id: 'view.100',
      title: 'Zoom to 100%',
      group: 'View',
      shortcut: `${mod}1`,
      enabled: () => canvas() !== undefined,
      run: () => canvas()?.zoom100(),
    },
    {
      id: 'view.selection',
      title: 'Zoom to selection',
      group: 'View',
      shortcut: 'Shift+2',
      enabled: () => canvas() !== undefined && selection().length > 0,
      run: () => canvas()?.zoomToSelection(),
    },
    {
      id: 'view.all',
      title: 'Show everything',
      group: 'View',
      shortcut: 'Shift+1',
      enabled: () => canvas() !== undefined,
      run: () => canvas()?.showAll(),
    },
    {
      id: 'view.zoom-in',
      title: 'Zoom in',
      group: 'View',
      shortcut: `${mod}=`,
      enabled: () => canvas() !== undefined,
      run: () => canvas()?.zoomStep(1),
    },
    {
      id: 'view.zoom-out',
      title: 'Zoom out',
      group: 'View',
      shortcut: `${mod}-`,
      enabled: () => canvas() !== undefined,
      run: () => canvas()?.zoomStep(-1),
    },
    {
      // 07 § 7.3: the whole screen, small, while part of it is off the canvas.
      id: 'view.minimap',
      title: 'Minimap',
      group: 'View',
      enabled: always,
      checked: () => useCanvasPrefs.getState().minimap,
      run: () => useCanvasPrefs.getState().setMinimap(!useCanvasPrefs.getState().minimap),
    },
    {
      // 07 § 7.3: from the numbers of the in-vehicle view (07 § 7.15).
      id: 'view.covered',
      title: 'Covered by the steering wheel',
      group: 'View',
      enabled: always,
      checked: () => useCanvasPrefs.getState().covered,
      run: () => useCanvasPrefs.getState().setCovered(!useCanvasPrefs.getState().covered),
    },
    {
      // 07 § 7.22: the project's state machines as boxes and arrows.
      id: 'view.state-map',
      title: 'State map',
      group: 'View',
      enabled: always,
      run: () => ec.openStateMap(),
    },
    {
      id: 'view.snap',
      title: 'Snap to edges and guides',
      group: 'View',
      enabled: always,
      checked: () => useEditor.getState().snapping,
      run: () => useEditor.getState().setSnapping(!useEditor.getState().snapping),
    },
    {
      id: 'view.grid',
      title: 'Snap to the grid',
      group: 'View',
      enabled: always,
      checked: () => useEditor.getState().grid.snap,
      run: () => useEditor.getState().setGrid({ snap: !useEditor.getState().grid.snap }),
    },
    ...PANELS.map(({ id, title }) => ({
      // A closed panel comes back where it was by default.
      id: `view.panel.${id}`,
      title,
      group: 'Show panel',
      enabled: always,
      run: () => useEditor.getState().showPanel(id),
    })),
    ...APPEARANCES.map(([id, title]) => ({
      id: `view.appearance.${id}`,
      title,
      group: 'Appearance',
      enabled: always,
      checked: () => useAppTheme.getState().appearance === id,
      run: () => useAppTheme.getState().setAppearance(id),
    })),
    {
      id: 'view.reset-layout',
      title: 'Reset panel layout',
      group: 'View',
      enabled: () => true,
      run: () => useEditor.getState().requestLayoutReset(),
    },
    {
      id: 'go.quick-open',
      title: 'Quick open document…',
      group: 'Go',
      shortcut: `${mod}P`,
      enabled: () => true,
      run: () => useEditor.getState().setPalette('open'),
    },
    {
      id: 'go.palette',
      title: 'Command palette…',
      group: 'Go',
      shortcut: `${mod}Shift+P`,
      enabled: always,
      run: () => useEditor.getState().setPalette('commands'),
    },
    {
      id: 'go.component',
      title: 'Go to component',
      group: 'Go',
      enabled: () => selectedSource() !== null,
      run: () => {
        const id = selectedSource();
        if (id) useEditor.getState().openDoc(id);
      },
    },
    {
      id: 'go.tokens',
      title: 'Open token editor',
      group: 'Go',
      enabled: () => true,
      run: () => ec.openTokens(),
    },
    {
      id: 'go.strings',
      title: 'Open string table',
      group: 'Go',
      enabled: () => true,
      run: () => ec.openStrings(),
    },
    {
      // 07 § 7.11: the Assets panel (it comes back if it was closed).
      id: 'go.assets',
      title: 'Show Assets panel',
      group: 'Go',
      enabled: () => true,
      run: () => useEditor.getState().showPanel('assets'),
    },
    {
      // P1 onboarding (07 § 7.21): the interactive tutorial that builds a mini Drive Demo.
      id: 'help.learn',
      title: 'Learn panel (tutorial)',
      group: 'Help',
      enabled: () => true,
      run: () => useLearn.getState().show(),
    },
    {
      // 11 § 11.7: the chat panel.
      id: 'help.claude',
      title: 'Claude panel',
      group: 'Help',
      enabled: () => true,
      run: () => useChat.getState().show(),
    },
    {
      id: 'project.new-screen',
      title: 'New screen…',
      group: 'Project',
      enabled: writable,
      run: () => ec.newDocument('screen'),
    },
    {
      id: 'project.new-component',
      title: 'New component…',
      group: 'Project',
      enabled: writable,
      run: () => ec.newDocument('component'),
    },
    {
      id: 'project.import',
      title: 'Import assets…',
      group: 'Project',
      enabled: writable,
      run: () => void ec.importAssets(),
    },
    ...LIBRARY_SCENES.map((scene) => ({
      // 07 § 7.13: the 3D library.
      id: `project.library.${scene.id}`,
      title: `Add from library: ${scene.title}`,
      group: 'Project' as const,
      enabled: writable,
      run: () => void ec.addFromLibrary(scene.id),
    })),
    {
      // P1 (01 § 1.6): an SVG file as nodes of the active document, with its layers.
      id: 'project.import-svg-layers',
      title: 'Import SVG as layers…',
      group: 'Project',
      enabled: () => writable() && canvas() !== undefined,
      run: () => void ec.importSvgLayers(),
    },
    {
      id: 'project.new-scene3d',
      title: 'New 3D scene…',
      group: 'Project',
      enabled: writable,
      run: () => ec.newDocument('scene3d'),
    },
    {
      // 07 § 7.12: a data source (`data.<name>`), shown in the Data panel (07 § 7.10).
      id: 'project.new-data',
      title: 'New data source…',
      group: 'Project',
      enabled: writable,
      run: () => ec.newDocument('data'),
    },
    {
      // project.hmc.json: name, start screen, themes, locales, page transition, device profiles.
      id: 'project.settings',
      title: 'Project settings…',
      group: 'Project',
      enabled: () => true,
      run: () => useProjectSettings.getState().show('general'),
    },
    {
      id: 'project.themes',
      title: 'Themes…',
      group: 'Project',
      enabled: () => true,
      run: () => useProjectSettings.getState().show('themes'),
    },
    {
      id: 'project.locales',
      title: 'Locales…',
      group: 'Project',
      enabled: () => true,
      run: () => useProjectSettings.getState().show('locales'),
    },
    {
      id: 'project.devices',
      title: 'Device profiles…',
      group: 'Project',
      enabled: () => true,
      run: () => useProjectSettings.getState().show('devices'),
    },
    {
      // The version and the licenses shipped with the app (09 § 9.8).
      id: 'help.about',
      title: 'About HmiCraft',
      group: 'Help',
      enabled: () => true,
      run: () => useAbout.getState().show('about'),
    },
    {
      id: 'help.credits',
      title: 'Credits',
      group: 'Help',
      enabled: always,
      run: () => useAbout.getState().show('credits'),
    },
    {
      id: 'help.licenses',
      title: 'Licenses',
      group: 'Help',
      enabled: always,
      run: () => useAbout.getState().show('licenses'),
    },
    {
      id: 'help.shortcuts',
      title: 'Keyboard shortcuts',
      group: 'Help',
      enabled: always,
      run: () => useAbout.getState().show('shortcuts'),
    },
    {
      id: 'app.settings',
      title: 'Settings…',
      group: 'Help',
      shortcut: `${mod},`,
      enabled: always,
      run: () => useAppSettings.getState().setOpen(true),
    },
    ...tools,
    ...sceneCommands(),
  ];
}

/** Commands of the active 3D scene tab (07 § 7.14). */
function sceneCommands(): AppCommand[] {
  const view = () => sceneViewFor(useEditor.getState().activeDocId);
  const cmd = (
    id: string,
    title: string,
    shortcut: string,
    run: (v: NonNullable<ReturnType<typeof view>>) => void,
  ): AppCommand => ({
    id: `scene.${id}`,
    title,
    group: '3D scene',
    shortcut,
    enabled: () => view() !== undefined,
    run: () => {
      const v = view();
      if (v) run(v);
    },
  });
  return [
    cmd('frame', 'Frame selection', 'F', (v) => v.frameSelection()),
    cmd('view-through', 'View through camera', `${mod}Alt+C`, (v) => v.toggleViewThrough()),
    cmd('move', 'Move gizmo', 'W', (v) => v.setGizmo('move')),
    cmd('rotate', 'Rotate gizmo', 'E', (v) => v.setGizmo('rotate')),
    cmd('scale', 'Scale gizmo', 'R', (v) => v.setGizmo('scale')),
    cmd('space', 'Toggle local/world space', 'Q', (v) => v.toggleSpace()),
    {
      id: 'scene.view-through-selected',
      title: 'View through this camera',
      group: '3D scene',
      enabled: () => view()?.selectedCamera() != null,
      run: () => view()?.viewThroughSelected(),
    },
  ];
}

/** Right-click menu of a 3D scene tab (07 § 7.14), by command id; null is a separator. */
export const SCENE_CONTEXT_MENU: readonly (string | null)[] = [
  'edit.cut',
  'edit.copy',
  'edit.paste',
  'edit.duplicate',
  'edit.delete',
  null,
  'arrange.group',
  'arrange.ungroup',
  null,
  'edit.rename-node',
  'scene.frame',
  'scene.view-through-selected',
];

/** Ids of the commands in the canvas context menu (07 § 7.3), with separators as null. */
export const CONTEXT_MENU: readonly (string | null)[] = [
  'edit.cut',
  'edit.copy',
  'edit.paste',
  'edit.duplicate',
  'edit.delete',
  null,
  'arrange.group',
  'arrange.ungroup',
  'arrange.create-component-from-selection',
  'arrange.wrap-in-stack',
  'arrange.follow-guide',
  'arrange.leave-guide',
  null,
  'arrange.bring-forward',
  'arrange.send-backward',
  'arrange.bring-to-front',
  'arrange.send-to-back',
  null,
  'arrange.lock-unlock',
  'arrange.hide-show-in-editor',
  null,
  'edit.rename-node',
  'edit.copy-path',
  'edit.copy-json',
];
