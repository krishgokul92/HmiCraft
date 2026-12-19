/** Rename node… (F2): node-rename refactoring with a preview (01 § 1.6, P1). */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ProjectStore } from '@hmicraft/model';
import type { ProjectSession } from '../project/session';
import { useEditor } from '../state/editor-store';
import { useUiRequests } from '../state/ui-requests';
import { buildCommands } from './command-list';
import type { EditorController } from './editor-controller';
import * as M from './model-commands';
import { RenameNodeDialog, renameTarget, type RenameNodeActions } from './RenameNodeDialog';

function project(): ProjectStore {
  const files = [
    {
      path: 'project.hmc.json',
      text: JSON.stringify({
        format: 'hmicraft.project',
        formatVersion: 1,
        id: 'prj_t',
        name: 'T',
        startScreen: 'scr_home',
        locales: ['en-US'],
        defaultLocale: 'en-US',
        deviceProfiles: [{ id: 'dev', name: 'D', width: 800, height: 600, class: 'desktop' }],
      }),
    },
    {
      path: 'screens/home.screen.json',
      text: JSON.stringify({
        format: 'hmicraft.screen',
        formatVersion: 1,
        id: 'scr_home',
        name: 'Home',
        designSize: [800, 600],
        root: {
          id: 'n_root',
          type: 'group',
          name: 'root',
          children: [
            {
              id: 'n_knob',
              type: 'rect',
              name: 'knob',
              behaviors: { pressable: {} },
            },
            {
              id: 'n_label',
              type: 'text',
              name: 'label',
              props: { text: { $bind: "nodes.knob.pressed ? 'down' : 'up'" } },
            },
            { id: 'n_other', type: 'rect', name: 'other' },
          ],
        },
        stateGroups: [
          {
            id: 'sg_i',
            name: 'interaction',
            initial: 'idle',
            states: [{ name: 'idle' }, { name: 'pressed' }],
            auto: [{ when: 'nodes.knob.pressed', state: 'pressed' }],
            autoElse: 'idle',
          },
        ],
      }),
    },
  ];
  return M.modelApi.loadProject(files).store;
}

let store: ProjectStore;
let actions: RenameNodeActions;

beforeEach(() => {
  store = project();
  store.subscribe(() => useEditor.getState().bump());
  actions = {
    renameNode: vi.fn((docId: string, nodeId: string, name: string, opts = {}) => {
      store.apply(M.renameNode(docId, nodeId, name, opts));
    }),
  };
  act(() => {
    useEditor.setState({ session: { store } as unknown as ProjectSession });
    useEditor.getState().openDoc('scr_home');
    useEditor.getState().setActiveDoc('scr_home');
    useEditor.getState().setSelection('scr_home', ['n_knob']);
  });
});

afterEach(() => {
  cleanup();
  useUiRequests.getState().closeRename();
  useEditor.getState().closeDoc('scr_home');
  useEditor.setState({ session: null });
});

const text = () => JSON.stringify(store.getDoc('scr_home')!.data);

describe('01.6 Rename node… (P1)', () => {
  it('opens with F2 on the selected node and previews the expressions that follow', () => {
    render(<RenameNodeDialog actions={actions} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.keyDown(window, { key: 'F2' });
    const dialog = screen.getByRole('dialog', { name: 'Rename node' });
    const input = within(dialog).getByRole('textbox', { name: 'Node name' });
    expect((input as HTMLInputElement).value).toBe('knob');
    expect(
      (within(dialog).getByRole('button', { name: 'Rename' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.change(input, { target: { value: 'dial' } });
    expect(within(dialog).getByText('Update 2 expressions that read nodes.knob')).toBeTruthy();
    const refs = within(dialog).getByRole('list', { name: 'Affected expressions' });
    expect(within(refs).getByText('label › props.text.$bind')).toBeTruthy();
    expect(within(refs).getByText("nodes.dial.pressed ? 'down' : 'up'")).toBeTruthy();
    expect(within(refs).getByText('state group interaction › auto[0].when')).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Rename' }));
    expect(actions.renameNode).toHaveBeenCalledWith('scr_home', 'n_knob', 'dial', {
      updateReferences: true,
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(text()).toContain('"name":"dial"');
    expect(text()).toContain('nodes.dial.pressed');
    expect(text()).not.toContain('nodes.knob');
    // One undo entry restores the name and the expressions.
    store.undo();
    expect(text()).toContain('nodes.knob.pressed');
    expect(text()).toContain('"name":"knob"');
  });

  it('validates the name, shows the auto-suffixed one, and can leave references alone', () => {
    render(<RenameNodeDialog actions={actions} />);
    act(() => useUiRequests.getState().openRename({ docId: 'scr_home', nodeId: 'n_knob' }));
    const input = screen.getByRole('textbox', { name: 'Node name' });
    fireEvent.change(input, { target: { value: '2fast' } });
    expect(screen.getByText(/don’t start with a digit/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Rename' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    fireEvent.change(input, { target: { value: 'other' } });
    expect(screen.getByText('other_2')).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: /Update 2 expressions/ }));
    // Unticked: the list shows the expressions unchanged.
    expect(screen.getAllByText("nodes.knob.pressed ? 'down' : 'up'")).toHaveLength(2);
    fireEvent.submit(screen.getByRole('dialog'));
    expect(text()).toContain('"name":"other_2"');
    expect(text()).toContain('nodes.knob.pressed');
  });

  it('closes with Escape and says when nothing reads the node', () => {
    act(() => useEditor.getState().setSelection('scr_home', ['n_other']));
    render(<RenameNodeDialog actions={actions} />);
    fireEvent.keyDown(window, { key: 'F2' });
    fireEvent.change(screen.getByRole('textbox', { name: 'Node name' }), {
      target: { value: 'spare' },
    });
    expect(screen.getByText('No expression reads this node by name')).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('is a command with F2, enabled for one selected node', () => {
    const commands = buildCommands({ store } as unknown as EditorController);
    const rename = commands.find((c) => c.id === 'edit.rename-node');
    expect(rename?.shortcut).toBe('F2');
    expect(rename?.enabled()).toBe(true);
    rename?.run();
    expect(useUiRequests.getState().rename).toEqual({ docId: 'scr_home', nodeId: 'n_knob' });
    act(() => useEditor.getState().setSelection('scr_home', ['n_knob', 'n_other']));
    expect(renameTarget()).toBeNull();
    expect(rename?.enabled()).toBe(false);
    const history = commands.find((c) => c.id === 'edit.history');
    const before = useUiRequests.getState().historySeq;
    history?.run();
    expect(useUiRequests.getState().historySeq).toBe(before + 1);
  });
});
