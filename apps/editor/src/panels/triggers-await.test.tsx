/**
 * P1 `await` flag in the Triggers panel (03 § 3.3, 05 § 5.13) and the Add-action menu groups
 * (07 § 7.7): the flag is offered on exactly the four actions that can wait, with a hint of what
 * they wait for, and the whole edit is one undo step.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { ProjectStore } from '@hmicraft/model';
import type { ProjectSession } from '../project/session';
import * as M from '../shell/model-commands';
import { useEditor } from '../state/editor-store';
import { TriggersPanel, type TriggersActions } from './TriggersPanel';
import { ACTION_DEFS, actionDef, summarizeAction, type Trigger } from './triggers-schema';

function project(triggers: Trigger[]): ProjectStore {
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
        root: { id: 'n_root', type: 'group', name: 'root', children: [] },
        triggers,
      }),
    },
  ];
  return M.modelApi.loadProject(files).store;
}

function mount(store: ProjectStore) {
  store.subscribe(() => useEditor.getState().bump());
  act(() =>
    useEditor.setState({
      session: { store } as unknown as ProjectSession,
      activeDocId: 'scr_home',
    }),
  );
  const actions: TriggersActions = {
    triggerSources: () => ({
      screens: [{ id: 'scr_home', name: 'Home' }],
      components: [],
      themes: [],
      locales: ['en-US'],
      dataPaths: [],
    }),
    componentEvents: () => [],
    exprServices: () => ({ complete: () => null }),
    setTriggers: (docId, _nodeId, triggers, label, coalesceKey) => {
      const cmd = M.setDocField(
        docId,
        '/triggers',
        triggers.length > 0 ? triggers : undefined,
        label,
      );
      store.apply(coalesceKey ? { ...cmd, coalesceKey } : cmd);
    },
  };
  return render(<TriggersPanel actions={actions} />);
}

const triggersOf = (store: ProjectStore): Trigger[] =>
  (store.getDoc('scr_home')!.data.triggers as Trigger[] | undefined) ?? [];

afterEach(() => {
  cleanup();
  useEditor.setState({ session: null, activeDocId: null });
});

describe('03.3 await flag (P1) in the Triggers panel', () => {
  it('is an argument of navigate, openOverlay, playAnimation and playClip only', () => {
    const withAwait = ACTION_DEFS.filter((d) => d.args.some((a) => a.name === 'await')).map(
      (d) => d.name,
    );
    expect(withAwait.sort()).toEqual(['navigate', 'openOverlay', 'playAnimation', 'playClip']);
    for (const name of withAwait) {
      const arg = actionDef(name)!.args.find((a) => a.name === 'await')!;
      expect(arg.kind).toBe('flag');
      expect(arg.required).toBeUndefined();
      expect(arg.hint).toMatch(/^Wait until/);
    }
    expect(actionDef('openOverlay')!.args.find((a) => a.name === 'await')!.hint).toMatch(/closed/);
    expect(summarizeAction({ action: 'navigate', to: 'scr_a', await: true })).toBe(
      '→ scr_a · await',
    );
    expect(summarizeAction({ action: 'playClip', target: 'n_car', clip: 'Open' })).toBe('Open');
  });

  it('lists focus under Navigation, not Debug', () => {
    expect(actionDef('focus')!.group).toBe('Navigation');
    expect(ACTION_DEFS.filter((d) => d.group === 'Debug').map((d) => d.name)).toEqual(['log']);
  });

  it('turns await on and off from a checkbox with a hint, one undo step each', () => {
    const store = project([{ on: 'created', do: [{ action: 'navigate', to: 'scr_home' }] }]);
    mount(store);
    const card = screen.getByRole('region', { name: 'Trigger 1: created' });
    const box = within(card).getByRole('checkbox', { name: 'await' }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    expect(within(card).getByText('Wait until the new screen is shown (after pageShown)'));
    const before = store.history().applied;
    fireEvent.click(box);
    expect(triggersOf(store)[0]!.do[0]).toEqual({
      action: 'navigate',
      to: 'scr_home',
      await: true,
    });
    expect(store.history().applied).toBe(before + 1);
    expect(within(card).getByText('→ scr_home · await')).toBeTruthy();
    fireEvent.click(within(card).getByRole('checkbox', { name: 'await' }));
    // Off removes the argument rather than storing `false`.
    expect(triggersOf(store)[0]!.do[0]).toEqual({ action: 'navigate', to: 'scr_home' });
  });

  it('is not offered on actions that cannot wait', () => {
    mount(project([{ on: 'created', do: [{ action: 'setTheme', theme: 'day' }] }]));
    expect(screen.queryByRole('checkbox', { name: 'await' })).toBeNull();
  });
});
