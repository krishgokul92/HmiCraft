/**
 * The menus of the editor (07 § 7.1), built from the command list, so a menu entry, its palette
 * entry and its shortcut are one thing. Built when a menu opens: check marks and what is possible
 * are then current.
 */
import { tidy, type MenuEntry, type MenuItem } from '../ui/Menu';
import type { RecentCard } from '../state/recents-store';
import { sceneViewFor } from '../scene3d/scene-registry';
import { useEditor } from '../state/editor-store';
import type { AppActions } from './app-actions';
import type { AppCommand } from './command-list';

export interface AppMenu {
  title: string;
  entries(): MenuEntry[];
}

/** Recent projects in File › Open recent. */
const RECENT_LIMIT = 8;

export function appMenus(
  commands: readonly AppCommand[],
  app: AppActions,
  recents: () => readonly RecentCard[],
  currentRoot: string,
): AppMenu[] {
  const byId = new Map(commands.map((c) => [c.id, c]));
  /** The entry of a command; `title` when the menu says it shorter than the palette. */
  const item = (id: string, title?: string): MenuItem | undefined => {
    const c = byId.get(id);
    if (c === undefined) return undefined;
    return {
      id,
      title: title ?? c.title,
      ...(c.shortcut !== undefined ? { shortcut: c.shortcut } : {}),
      ...(c.checked !== undefined ? { checked: c.checked() } : {}),
      disabled: !c.enabled(),
      run: () => c.run(),
    };
  };
  const menu = (...entries: (MenuEntry | undefined)[]): MenuEntry[] =>
    tidy(entries.filter((e): e is MenuEntry => e !== undefined));
  const sub = (title: string, entries: MenuEntry[]): MenuItem => ({
    id: `sub:${title}`,
    title,
    items: entries,
  });
  const group = (prefix: string): (MenuItem | undefined)[] =>
    commands.filter((c) => c.id.startsWith(prefix)).map((c) => item(c.id));

  const recentMenu = (): MenuItem => {
    const list = recents()
      .filter((r) => r.exists && r.path !== currentRoot)
      .slice(0, RECENT_LIMIT);
    return sub(
      'Open recent',
      menu(
        ...list.map((r) => ({
          id: `recent:${r.path}`,
          title: r.info.name,
          picture: (
            <span className="menu-picture">
              {r.thumbnailUrl !== null && <img src={r.thumbnailUrl} alt="" />}
            </span>
          ),
          run: () => app.openRecent(r.path),
        })),
        null,
        item('file.projects', 'Show all projects'),
      ),
    );
  };

  return [
    {
      title: 'File',
      entries: () =>
        menu(
          item('file.new'),
          item('file.open'),
          recentMenu(),
          item('file.newWindow'),
          null,
          item('file.save'),
          item('file.reveal'),
          null,
          item('project.import'),
          item('project.import-svg-layers'),
          item('file.export'),
          item('file.client-demo'),
          sub(
            'Deploy',
            menu(
              item('file.deploy-qnx', 'QNX (cluster)…'),
              item('file.deploy-android', 'Android (infotainment)…'),
              item('file.deploy-other', 'Other platform…'),
              null,
              item('file.deploy-windows', 'Windows…'),
            ),
          ),
          null,
          item('file.close'),
          item('file.exit'),
        ),
    },
    {
      title: 'Edit',
      entries: () =>
        menu(
          item('edit.undo'),
          item('edit.redo'),
          item('edit.history'),
          null,
          item('edit.cut'),
          item('edit.copy'),
          item('edit.paste'),
          item('edit.paste-in-place'),
          item('edit.duplicate'),
          item('edit.delete'),
          item('edit.select-all'),
          null,
          item('edit.rename-node'),
          item('edit.copy-path'),
          item('edit.copy-json'),
        ),
    },
    {
      title: 'View',
      entries: () =>
        menu(
          item('view.zoom-in'),
          item('view.zoom-out'),
          item('view.fit'),
          item('view.100'),
          item('view.selection'),
          item('view.all'),
          item('view.minimap'),
          item('view.covered'),
          null,
          item('view.state-map'),
          null,
          item('view.snap'),
          item('view.grid'),
          null,
          sub('Panels', menu(...group('view.panel.'))),
          item('view.reset-layout'),
          null,
          sub('Appearance', menu(...group('view.appearance.'))),
        ),
    },
    {
      title: 'Insert',
      entries: () =>
        menu(
          item('tool.rect', 'Rectangle'),
          item('tool.ellipse', 'Ellipse'),
          item('tool.arc', 'Arc'),
          item('tool.text', 'Text'),
          item('tool.image', 'Image'),
          item('tool.path', 'Path'),
          item('tool.frame', 'Group frame'),
          null,
          item('project.new-screen'),
          item('project.new-component'),
          item('project.new-scene3d'),
          item('project.new-data'),
          null,
          sub(
            'From the 3D library',
            menu(
              ...commands
                .filter((c) => c.id.startsWith('project.library.'))
                .map((c) => item(c.id, c.title.replace(/^Add from library: /, ''))),
            ),
          ),
        ),
    },
    {
      title: 'Arrange',
      entries: () =>
        sceneViewFor(useEditor.getState().activeDocId)
          ? menu(item('arrange.group'), item('arrange.ungroup'), null, ...group('scene.'))
          : menu(
              item('arrange.group'),
              item('arrange.ungroup'),
              item('arrange.wrap-in-stack'),
              item('arrange.create-component-from-selection'),
              item('go.component'),
              null,
              item('arrange.follow-guide'),
              item('arrange.leave-guide'),
              null,
              item('arrange.bring-forward'),
              item('arrange.send-backward'),
              item('arrange.bring-to-front'),
              item('arrange.send-to-back'),
              null,
              sub('Align', menu(...group('align.'))),
              null,
              item('arrange.lock-unlock'),
              item('arrange.hide-show-in-editor'),
            ),
    },
    {
      title: 'Project',
      entries: () =>
        menu(
          item('go.quick-open'),
          null,
          item('go.tokens'),
          item('go.strings'),
          item('go.assets'),
          null,
          item('project.themes'),
          item('project.locales'),
          item('project.devices'),
          item('project.settings'),
        ),
    },
    {
      title: 'Play',
      entries: () =>
        menu(
          item('play.start'),
          item('play.from-here'),
          item('play.stop'),
          null,
          item('play.native'),
          item('play.native-here'),
          null,
          item('play.live-edit'),
          null,
          item('play.preview-device'),
        ),
    },
    {
      title: 'Tools',
      entries: () =>
        menu(
          item('help.claude', 'Ask Claude'),
          item('file.connect-claude', 'Connect Claude Code…'),
          null,
          item('go.palette'),
          null,
          item('app.settings'),
        ),
    },
    {
      title: 'Help',
      entries: () =>
        menu(
          item('help.learn', 'Tutorial'),
          item('help.shortcuts'),
          null,
          item('help.credits'),
          item('help.licenses'),
          item('help.about', 'About HmiCraft'),
        ),
    },
  ];
}
