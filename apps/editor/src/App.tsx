import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useChat } from './agent/chat/chat-store';
import { controllerFor } from './canvas/registry';
import { HomePage, type AfterCreate, type HomeActions } from './home/HomePage';
import { NewProjectDialog } from './home/NewProjectDialog';
import { useLearn } from './learn/learn-store';
import { joinPath } from './platform/paths';
import type { PlatformServices } from './platform/types';
import { installSample, installSampleAssets } from './project/sample';
import { ProjectSession } from './project/session';
import { installStdFont } from './project/std-font';
import {
  PROJECT_GITIGNORE,
  getTemplate,
  templateFiles,
  type TemplateId,
} from './project/templates';
import { AboutDialog } from './shell/AboutDialog';
import type { AppActions } from './shell/app-actions';
import { CloseDialog } from './shell/Dialogs';
import { EditorController } from './shell/editor-controller';
import * as M from './shell/model-commands';
import { Workbench } from './shell/Workbench';
import { useEditor } from './state/editor-store';
import { refreshRecents } from './state/recents-store';
import { useUiRequests } from './state/ui-requests';

export interface AppProps {
  platform: PlatformServices;
  /** Folder opened by "Open sample" (browser mode), or null when there is no sample. */
  sampleRoot: string | null;
}

/** The New project dialog, as the start page or the File menu asked for it. */
interface NewProjectRequest {
  template: TemplateId;
  after?: AfterCreate | undefined;
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** The name a new project starts with: the starter's or lesson's own, else a general one. */
const newName = (template: TemplateId): string => getTemplate(template).title ?? 'My HMI';

const AFTER_NOTE: Record<AfterCreate['do'], string> = {
  ask: 'Claude starts as soon as the project is there. Choose the display it is for.',
  library: 'The scene is added to the first screen of the new project.',
  learn: 'The lesson opens beside the first screen of the new project.',
};

export function App({ platform, sampleRoot }: AppProps) {
  const [controller, setController] = useState<EditorController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState<NewProjectRequest | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  /** The open project, for handlers that outlive a render. */
  const current = useRef<EditorController | null>(null);

  const report = useCallback((text: string) => {
    // Over an open project there is no start page to show it on.
    if (current.current !== null) useEditor.getState().toast(text, 'error');
    else setError(text);
  }, []);

  useEffect(() => void refreshRecents(platform), [platform]);

  // P1 several windows (07 § 7.2): Ctrl+Shift+N opens another editor window.
  useEffect(() => {
    const windows = platform.windows;
    if (windows === undefined) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || e.altKey || e.key.toLowerCase() !== 'n')
        return;
      e.preventDefault();
      windows.open().catch((err: unknown) => useEditor.getState().toast(String(err), 'error'));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [platform]);

  // Closing the window, by its button, the task bar or Alt+F4, asks about unsaved changes.
  useEffect(
    () =>
      platform.frame?.onCloseRequest(async () => {
        const c = current.current;
        if (c === null) return true;
        if (!(await c.mayClose())) return false;
        await c.thumbnail.finish();
        return true;
      }),
    [platform],
  );

  /** Opens a folder the platform granted access to. The open project was left before. */
  const open = useCallback(
    async (root: string): Promise<EditorController | null> => {
      setBusy(true);
      setError(null);
      // One project per window (07 § 7.2): a project open in another window comes to the front.
      const windows = platform.windows;
      if (windows !== undefined && !(await windows.claimProject(root).catch(() => true))) {
        setBusy(false);
        setError(`${root} is open in another window.`);
        return null;
      }
      try {
        const { session, load, recovery } = await ProjectSession.open(platform, root, M.modelApi);
        const ui = useEditor.getState();
        ui.setSession(session);
        const c = new EditorController(session, () => {
          useEditor.getState().setSession(null);
          // The next project does not inherit "show this panel".
          useChat.setState({ showSeq: 0 });
          useLearn.setState({ showSeq: 0 });
          useUiRequests.setState({ historySeq: 0, rename: null });
          current.current = null;
          setController(null);
          void windows?.releaseProject();
          void refreshRecents(platform);
        });
        if (load.newerVersionPaths.length > 0) {
          ui.toast(
            `Opened read-only: ${load.newerVersionPaths.join(', ')} need a newer HmiCraft.`,
            'error',
          );
        }
        if (recovery.length > 0) ui.setRecovery(recovery);
        const isProject = session.store.listDocs('project').length > 0;
        if (!isProject) {
          const problem = session.store.unreadable('project.hmc.json');
          ui.toast(
            problem === undefined
              ? 'This folder has no project.hmc.json, so it is not an HmiCraft project.'
              : `project.hmc.json cannot be used: ${problem}`,
            'error',
          );
        }
        c.initialLayout = (await session.readWorkspace())?.layout ?? null;
        await platform.recents.opened(root).catch(() => {});
        void refreshRecents(platform);
        if (isProject) c.thumbnail.opened();
        current.current = c;
        setController(c);
        return c;
      } catch (e) {
        void windows?.releaseProject();
        setError(`Could not open ${root}: ${message(e)}`);
        return null;
      } finally {
        setBusy(false);
      }
    },
    [platform],
  );

  /** Closes the open project, if any; false if the user keeps it. */
  const leave = useCallback(async () => (await current.current?.close()) ?? true, []);

  const openFolder = useCallback(async () => {
    try {
      const root = await platform.dialogs.pickFolder();
      if (root !== null && root !== current.current?.session.root && (await leave()))
        await open(root);
    } catch (e) {
      report(`Could not open the folder: ${message(e)}`);
    }
  }, [platform, leave, open, report]);

  const openRecent = useCallback(
    async (path: string) => {
      try {
        const root = await platform.dialogs.reopenFolder(path);
        if (root === null) {
          report(`${path} is not available any more. Use Open folder… to pick it again.`);
          void refreshRecents(platform);
        } else if (root !== current.current?.session.root && (await leave())) await open(root);
      } catch (e) {
        report(`Could not open ${path}: ${message(e)}`);
      }
    },
    [platform, leave, open, report],
  );

  const openSample = useCallback(async () => {
    // The bundled golden demo (07 § 7.21), copied into the sample folder first: the desktop
    // app's is in its app-data folder; the browser build preloads the documents (sampleRoot).
    setBusy(true);
    setError(null);
    const root = await (async (): Promise<string | null> => {
      try {
        const folder = sampleRoot ?? (await platform.dialogs.sampleFolder?.()) ?? null;
        if (folder === null) setError('This build has no sample project.');
        else if (sampleRoot !== null) await installSampleAssets(platform, folder);
        else await installSample(platform, folder);
        return folder;
      } catch (e) {
        setError(`Could not copy the sample project: ${message(e)}`);
        return null;
      } finally {
        setBusy(false);
      }
    })();
    if (root !== null) await open(root);
  }, [platform, sampleRoot, open]);

  const create = async (template: TemplateId, name: string) => {
    const after = creating?.after;
    setCreateError(null);
    if (!(await leave())) return;
    setBusy(true);
    let root: string;
    try {
      root = await platform.newProjects.create(name);
      for (const f of templateFiles(template, name, (prefix) => M.newId(prefix))) {
        await platform.fs.writeTextAtomic(joinPath(root, f.path), M.serialize(f.kind, f.data));
      }
      await platform.fs.writeTextAtomic(joinPath(root, '.gitignore'), PROJECT_GITIGNORE);
      await installStdFont(platform, root);
    } catch (e) {
      setCreateError(`Could not create the project: ${message(e)}`);
      setBusy(false);
      return;
    }
    const c = await open(root);
    setCreating(null);
    if (c !== null && after !== undefined) await continueWith(c, after, platform);
  };

  const home = useMemo<HomeActions>(
    () => ({
      openFolder: () => void openFolder(),
      openRecent: (path) => void openRecent(path),
      openSample: () => void openSample(),
      newProject: (template, after) => {
        setCreateError(null);
        setCreating({ template, after });
      },
    }),
    [openFolder, openRecent, openSample],
  );
  const { frame } = platform;
  const app = useMemo<AppActions>(
    () => ({
      newProject: () => home.newProject('cluster'),
      openFolder: home.openFolder,
      openRecent: home.openRecent,
      showProjects: () => void leave(),
      ...(frame !== undefined ? { exit: () => frame.close() } : {}),
    }),
    [home, leave, frame],
  );
  const cancel = useCallback(() => setCreating(null), []);

  return (
    <>
      {controller !== null ? (
        <Workbench key={controller.session.root} controller={controller} app={app} />
      ) : (
        <HomePage platform={platform} busy={busy} error={error} actions={home} />
      )}
      {creating !== null && (
        <NewProjectDialog
          platform={platform}
          initial={{ name: newName(creating.template), template: creating.template }}
          heading={creating.after?.do === 'ask' ? 'Design with Claude' : undefined}
          note={creating.after && AFTER_NOTE[creating.after.do]}
          error={createError}
          busy={busy}
          onCreate={(template, name) => void create(template, name)}
          onCancel={cancel}
        />
      )}
      {/* About HmiCraft and the shipped licenses (09 § 9.8), from the start page or a menu. */}
      <AboutDialog platform={platform} />
      {/* Last, so that it is in front: a window can be closed over any other dialog. */}
      <CloseDialog />
    </>
  );
}

/** Goes on in the new project with what the start page promised. */
async function continueWith(
  c: EditorController,
  after: AfterCreate,
  platform: PlatformServices,
): Promise<void> {
  if (after.do === 'learn') {
    useLearn.getState().start(after.lesson);
    useLearn.getState().show();
    return;
  }
  if (after.do === 'library') {
    // The scene goes onto the canvas of the first screen, which opens now.
    for (let i = 0; i < 100 && controllerFor(useEditor.getState().activeDocId) === undefined; i++)
      await new Promise((r) => setTimeout(r, 100));
    await c.addFromLibrary(after.scene);
    return;
  }
  const key = await platform.claudeApi?.key().catch(() => null);
  // Without a key the panel asks for one first, with the message waiting in the box.
  if (typeof key !== 'string') {
    useChat.getState().compose(after.text);
    useChat.getState().setPictures(after.images);
    return;
  }
  useChat.getState().show();
  await c.chat.send(after.text, after.images);
}
