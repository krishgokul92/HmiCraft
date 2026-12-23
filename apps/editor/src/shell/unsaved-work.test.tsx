/**
 * 07 § 7.2, in the whole editor: Ctrl+S while a value is being typed, closing with unsaved
 * changes, and the questions about files that changed on disk or were never saved.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ChatFiles } from '../agent/chat/chat-files';
import { useChat } from '../agent/chat/chat-store';
import { FakeClaudeApi, type FakeReply } from '../agent/chat/fake-api';
import { allow, call, operations, resetChat } from '../agent/chat/test-chat';
import { App } from '../App';
import type { MemoryPlatform } from '../platform/memory';
import { SAMPLE_PROJECT_ROOT } from '../platform/sample-project';
import type { PlatformServices } from '../platform/types';
import { AUTOSAVE_PATH, type RecoveryCandidate } from '../project/session';
import {
  autosaved,
  filesOf,
  HOME,
  platformWith,
  refuse,
  ROOT,
  SAMPLE,
  screenText,
  setOpacity,
} from '../project/test-project';
import { useEditor, type Conflict } from '../state/editor-store';
import { menu, openSample } from '../test-app';
import { useCloseQuestion } from './close-question';
import { ConflictDialog, RecoveryDialog } from './Dialogs';
import * as M from './model-commands';

afterEach(() => {
  act(() => useCloseQuestion.getState().answer('cancel'));
  cleanup();
  useEditor.getState().session?.dispose();
  useEditor.getState().setSession(null);
  useEditor.setState({ toasts: [], conflicts: [], recovery: [] });
  vi.restoreAllMocks();
});

const wait = (ms = 0) => act(() => new Promise<void>((r) => setTimeout(r, ms)));
const store = () => useEditor.getState().session!.store;
const question = () => screen.queryByRole('dialog', { name: 'Save changes to Drive Demo?' });
const click = (name: string) =>
  act(async () => fireEvent.click(within(question()!).getByRole('button', { name })));

/** The app with the sample open; `altF4` is what the window asks before it closes. */
async function openApp(platform: MemoryPlatform = platformWith()) {
  let onClose: () => Promise<boolean> = async () => true;
  const p: PlatformServices = platform;
  p.frame = {
    buttons: true,
    onCloseRequest: (fn) => {
      onClose = fn;
      return () => {};
    },
    close: () => {},
    minimize: () => {},
    toggleMaximize: () => {},
    onMaximized: () => () => {},
    setTitle: () => {},
  };
  render(<App platform={p} sampleRoot={SAMPLE_PROJECT_ROOT} />);
  openSample();
  await screen.findByRole('toolbar', { name: 'Main toolbar' });
  act(() => {
    useEditor.getState().openDoc('scr_home');
    useEditor.getState().setSelection('scr_home', ['n_root']);
    useEditor.getState().showPanel('inspector');
  });
  await wait(20);
  return { platform, altF4: () => onClose() };
}

/** Types into the Inspector's opacity field, and stays there. */
function typeOpacity(value: string): HTMLInputElement {
  const field = screen.getAllByLabelText('opacity')[0] as HTMLInputElement;
  act(() => field.focus());
  fireEvent.change(field, { target: { value } });
  return field;
}

describe('07.18 Ctrl+S while something is typed', () => {
  it('saves the value too, and the field keeps the focus', async () => {
    const { platform, altF4 } = await openApp();
    const field = typeOpacity('0.25');
    fireEvent.keyDown(field, { key: 's', ctrlKey: true });
    await wait(30);
    expect((await filesOf(platform))[HOME]).toContain('"opacity": 0.25');
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe('0.25');
    // Nothing is left to ask about.
    expect(await act(altF4)).toBe(true);
    expect(question()).toBeNull();
  });

  it('in a field that keeps its keys to itself, such as a new name', async () => {
    const { platform } = await openApp();
    act(() => useEditor.getState().showPanel('layers'));
    const other = document.createElement('input');
    other.type = 'text';
    other.addEventListener('keydown', (e) => e.stopPropagation());
    other.addEventListener('blur', () => store().apply(M.renameNode('scr_home', 'n_root', 'top')));
    document.body.append(other);
    other.focus();
    fireEvent.keyDown(other, { key: 's', ctrlKey: true });
    await wait(30);
    other.remove();
    expect((await filesOf(platform))[HOME]).toContain('"name": "top"');
  });

  it('a value that was only looked at keeps all its digits', async () => {
    await openApp();
    act(() => void store().apply(setOpacity('scr_home', 0.123456)));
    await wait();
    const field = screen.getAllByLabelText('opacity')[0] as HTMLInputElement;
    expect(field.value).toBe('0.12');
    act(() => field.focus());
    act(() => field.blur());
    expect(store().serialize('scr_home')).toContain('"opacity": 0.123456');
    // Escape drops what was typed.
    act(() => field.focus());
    fireEvent.change(field, { target: { value: '0.9' } });
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(field.value).toBe('0.12');
    expect(store().serialize('scr_home')).toContain('"opacity": 0.123456');
  });
});

describe('07.2 closing with unsaved changes', () => {
  it('Save: also what is still in its field', async () => {
    const { platform, altF4 } = await openApp();
    typeOpacity('0.25');
    let closes: Promise<boolean>;
    await act(async () => void (closes = altF4()));
    expect(question()!.textContent).toContain('Home');
    expect(document.activeElement?.textContent).toBe('Save');
    await click('Save');
    expect(await closes!).toBe(true);
    expect((await filesOf(platform))[HOME]).toContain('0.25');
    expect(question()).toBeNull();
  });

  it('Don’t save: the changes are gone, also from the autosave', async () => {
    const { platform, altF4 } = await openApp();
    act(() => void store().apply(setOpacity('scr_home', 0.5)));
    await act(() => useEditor.getState().session!.autosave());
    expect(await autosaved(platform)).toEqual([HOME]);
    let closes: Promise<boolean>;
    await act(async () => void (closes = altF4()));
    await click('Don’t save');
    expect(await closes!).toBe(true);
    expect(await filesOf(platform)).toEqual(SAMPLE);
    expect(await autosaved(platform)).toEqual([]);
  });

  it('Cancel, Escape and a second Alt+F4 keep everything', async () => {
    const { altF4 } = await openApp();
    act(() => void store().apply(setOpacity('scr_home', 0.5)));
    const answers: boolean[] = [];
    await act(async () => {
      void altF4().then((a) => answers.push(a));
      void altF4().then((a) => answers.push(a));
    });
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    await click('Cancel');
    expect(answers).toEqual([false, false]);
    await act(async () => void altF4().then((a) => answers.push(a)));
    await act(async () => fireEvent.keyDown(question()!, { key: 'Escape' }));
    expect(answers).toEqual([false, false, false]);
    expect(question()).toBeNull();
    expect(useEditor.getState().session!.isDirty()).toBe(true);
  });

  it('stays open when the save does not work', async () => {
    const { platform, altF4 } = await openApp();
    act(() => void store().apply(setOpacity('scr_home', 0.5)));
    refuse(platform, 'writeTextAtomic', HOME);
    let closes: Promise<boolean>;
    await act(async () => void (closes = altF4()));
    await click('Save');
    expect(await act(() => closes)).toBe(false);
    expect(await screen.findByText(/^Could not save screens\/home\.screen\.json: /)).toBeTruthy();
    expect(useEditor.getState().session!.isDirty()).toBe(true);
  });

  it('File › Close project asks the same, and names what is not saved', async () => {
    const { platform } = await openApp(
      platformWith({ 'screens/old.screen.json': screenText('scr_old', 'Old') }),
    );
    act(() => {
      store().apply(M.deleteDocument('scr_old'));
      store().apply(setOpacity('scr_home', 0.5));
    });
    await wait();
    expect(screen.getByText('● 2 unsaved')).toBeTruthy();
    await menu('File', 'Close project');
    expect(
      within(question()!)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['Home', 'screens/old.screen.json (deleted)']);
    await click('Save');
    expect(await screen.findByRole('button', { name: 'Open folder…' })).toBeTruthy();
    expect([...platform.trashed.keys()]).toEqual([`${ROOT}/screens/old.screen.json`]);
  });

  it('the Enter that ran the command in the palette does not answer the question', async () => {
    await openApp();
    act(() => void store().apply(setOpacity('scr_home', 0.5)));
    act(() => useEditor.getState().setPalette('commands'));
    const field = screen.getByRole('textbox', { name: 'Type a command' });
    fireEvent.change(field, { target: { value: 'Close project' } });
    // Not prevented, the browser goes on with this press where the focus is by then: on Save.
    let goesOn = true;
    await act(async () => void (goesOn = fireEvent.keyDown(field, { key: 'Enter' })));
    expect(goesOn).toBe(false);
    expect(question()).not.toBeNull();
    expect(document.activeElement?.textContent).toBe('Save');
  });

  it('a long list is cut short', () => {
    render(<App platform={platformWith()} sampleRoot={null} />);
    act(
      () =>
        void useCloseQuestion.getState().ask({
          project: 'Drive Demo',
          unsaved: Array.from({ length: 11 }, (_, i) => `Screen ${i + 1}`),
        }),
    );
    const names = within(question()!).getAllByRole('listitem');
    expect(names).toHaveLength(9);
    expect(names[8]!.textContent).toBe('and 3 more');
  });
});

describe('07.2 closing while Claude works', () => {
  beforeEach(resetChat);

  /** The app with the sample open and a message to Claude on its way. */
  async function openAtWork(...script: FakeReply[]) {
    const api = new FakeClaudeApi(script);
    const app = await openApp(platformWith({}, { claudeApi: api }));
    act(() => useChat.getState().show());
    fireEvent.change(await screen.findByRole('textbox', { name: 'Message to Claude' }), {
      target: { value: 'Dim it' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    const chats = async () => {
      const files = new ChatFiles(app.platform.fs, ROOT);
      return Promise.all((await files.list()).map((c) => files.read(c.id)));
    };
    return { ...app, api, chats };
  }
  const dim = operations('Dim', {
    op: 'set_props',
    doc: 'Home',
    node: 'root',
    props: { opacity: 0.25 },
  });
  const writing: FakeReply = { blocks: [{ text: 'Next I' }], hang: true };

  it('ends the work, and keeps its edits and the chat', async () => {
    const { platform, altF4, api, chats } = await openAtWork(dim, writing);
    await screen.findByText('Next I');
    let closes: Promise<boolean>;
    await act(async () => void (closes = altF4()));
    await click('Save');
    expect(await act(() => closes)).toBe(true);
    expect(api.cancelled).toBe(1);
    expect((await filesOf(platform))[HOME]).toContain('"opacity": 0.25');
    const [chat] = await chats();
    expect(chat!.title).toBe('Dim it');
    expect(chat!.rows.map((r) => r.kind)).toEqual(['user', 'tool', 'text', 'notice', 'end']);
  });

  it('Cancel lets it go on', async () => {
    const { altF4, api } = await openAtWork(dim, writing);
    await screen.findByText('Next I');
    let closes: Promise<boolean>;
    await act(async () => void (closes = altF4()));
    await click('Cancel');
    expect(await closes!).toBe(false);
    expect(api.cancelled).toBe(0);
    expect(useChat.getState().busy).toBe(true);
  });

  it('asks when its last step has changed something', async () => {
    const text = '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>';
    allow({ import: 'allow' });
    const { altF4, platform, chats } = await openAtWork(
      { blocks: [call('import_asset', { name: 'mark.svg', text })] },
      writing,
    );
    // The file takes a while to write; until then nothing is unsaved.
    const write = platform.fs.writeBinaryAtomic.bind(platform.fs);
    let written = null as (() => void) | null;
    platform.fs.writeBinaryAtomic = async (...args) => {
      await new Promise<void>((done) => (written = done));
      await write(...args);
    };
    await waitFor(() => expect(written).not.toBeNull());
    expect(useEditor.getState().session!.isDirty()).toBe(false);
    let closes: Promise<boolean>;
    await act(async () => void (closes = altF4()));
    expect(question()).toBeNull();
    written!();
    await waitFor(() => expect(question()).not.toBeNull());
    await click('Save');
    expect(await act(() => closes)).toBe(true);
    expect(Object.keys(await filesOf(platform)).join()).toContain('mark.svg.meta.json');
    expect((await chats())[0]!.rows.at(-2)).toMatchObject({ text: 'Stopped.' });
  });
});

describe('07.2 the questions about files', () => {
  const ask = (c: Partial<Conflict>) => {
    const conflict: Conflict = { path: HOME, diskText: 'x', problem: null, ...c };
    act(() => useEditor.setState({ conflicts: [conflict] }));
    return screen.getByRole('dialog');
  };

  it('a file that changed, was deleted, or cannot be read', () => {
    const answers: string[] = [];
    render(
      <ConflictDialog
        onKeepMine={(p, text) => answers.push(`mine ${p} ${text}`)}
        onTakeDisk={(p) => answers.push(`disk ${p}`)}
        onLater={(p) => answers.push(`later ${p}`)}
      />,
    );
    const changed = ask({});
    expect(changed.textContent).toContain('File changed on disk');
    for (const name of ['Keep mine', 'Take disk version', 'Decide later'])
      fireEvent.click(within(changed).getByRole('button', { name }));
    expect(answers).toEqual([`mine ${HOME} x`, `disk ${HOME}`, `later ${HOME}`]);

    const deleted = ask({ diskText: null });
    expect(deleted.textContent).toContain('File deleted on disk');
    expect(within(deleted).getByRole('button', { name: 'Delete here too' })).toBeTruthy();

    const broken = ask({ problem: 'Invalid JSON at line 5, column 1' });
    expect(broken.textContent).toContain('Invalid JSON at line 5, column 1');
    const take = within(broken).getByRole('button', { name: 'Take disk version' });
    expect((take as HTMLButtonElement).disabled).toBe(true);
  });

  it('Restore: the ticked files; one that is older than the file on disk starts unticked', () => {
    const recovery: RecoveryCandidate[] = [
      { path: 'screens/a.screen.json', text: '{}', savedAtMs: 0, diskText: null },
      { path: 'screens/b.screen.json', text: '{}', savedAtMs: 0, diskText: '', newerOnDisk: true },
      { path: 'screens/c.screen.json', text: '{}', savedAtMs: 0, diskText: '', from: HOME },
      { path: 'screens/d.screen.json', text: null, savedAtMs: 0, diskText: '' },
    ];
    useEditor.setState({ recovery });
    const onRestore = vi.fn();
    render(<RecoveryDialog onRestore={onRestore} onDiscard={() => {}} />);
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'screens/a.screen.jsonnew',
      'screens/b.screen.jsonthe file on disk is newer',
      `screens/c.screen.jsonwas ${HOME}`,
      'screens/d.screen.jsondeleted',
    ]);
    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
    expect(boxes.map((b) => b.checked)).toEqual([true, false, true, true]);
    fireEvent.click(boxes[0]!);
    fireEvent.click(boxes[1]!);
    const restore = screen.getByRole('button', { name: 'Restore' }) as HTMLButtonElement;
    fireEvent.click(restore);
    expect(onRestore).toHaveBeenCalledWith(recovery.slice(1));
    for (const b of boxes.slice(1)) fireEvent.click(b);
    expect(restore.disabled).toBe(true);
  });

  it('opens the project after a crash with the changes ready to restore', async () => {
    const platform = platformWith();
    const text = screenText('scr_new', 'New work');
    const docs = { 'screens/new-work.screen.json': text };
    await platform.fs.writeTextAtomic(
      `${ROOT}/${AUTOSAVE_PATH}`,
      JSON.stringify({ savedAtMs: 1, docs }),
    );
    render(<App platform={platform} sampleRoot={SAMPLE_PROJECT_ROOT} />);
    openSample();
    const dialog = await screen.findByRole('dialog', { name: 'Restore unsaved changes?' });
    // Neither Ctrl+S nor Alt+F4 loses them.
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    await wait(20);
    expect(await autosaved(platform)).toEqual(Object.keys(docs));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Restore' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Restore unsaved changes?' })).toBeNull(),
    );
    expect(store().serialize('scr_new')).toBe(text);
    await act(async () => fireEvent.keyDown(window, { key: 's', ctrlKey: true }));
    await wait(20);
    expect((await filesOf(platform))['screens/new-work.screen.json']).toBe(text);
  });
});
