/**
 * The Learn panel (07 § 7.21, P1): the ten steps with progress, ticked from the project; Back,
 * Next and Mark as done; the step links; and the Help command that shows the panel in the
 * workbench.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ProjectStore } from '@hmicraft/model';
import { App } from '../App';
import { MemoryPlatform } from '../platform/memory';
import { SAMPLE_PROJECT_FILES, SAMPLE_PROJECT_ROOT } from '../platform/sample-project';
import type { ProjectSession } from '../project/session';
import { templateFiles } from '../project/templates';
import * as M from '../shell/model-commands';
import { useEditor } from '../state/editor-store';
import { usePlay } from '../state/play-store';
import { LearnPanel, type LearnActions } from './LearnPanel';
import { useLearn } from './learn-store';
import { LEARN_STEPS } from './steps';
import { openSample } from '../test-app';

function templateStore(): ProjectStore {
  let n = 0;
  const files = templateFiles('center', 'Mini', (prefix) => `${prefix}_t${++n}`).map((f) => ({
    path: f.path,
    text: M.serialize(f.kind, f.data),
  }));
  return M.modelApi.loadProject(files).store;
}

function mount(store: ProjectStore, actions: LearnActions) {
  store.subscribe(() => useEditor.getState().bump());
  act(() => useEditor.setState({ session: { store } as unknown as ProjectSession, problems: [] }));
  return render(<LearnPanel actions={actions} />);
}

const fakeActions = (): LearnActions => ({
  openTokens: vi.fn(),
  openStrings: vi.fn(),
  close: vi.fn(),
});

const progress = () => screen.getByRole('progressbar', { name: 'Tutorial progress' });
const stepButton = (title: string) => screen.getByRole('button', { name: new RegExp(title) });

beforeEach(() => {
  localStorage.removeItem('hmicraft.learn');
  act(() => useLearn.setState({ lesson: 'first-screens', others: {} }));
  act(() => useLearn.getState().reset());
});

afterEach(() => {
  cleanup();
  usePlay.getState().stop();
  useEditor.getState().session?.dispose?.();
  useEditor.getState().setSession(null);
});

describe('07.21 Learn panel', () => {
  it('lists the ten steps with progress; the template project has the first one done', () => {
    mount(templateStore(), fakeActions());
    expect(screen.getByRole('region', { name: 'Learn tutorial' })).toBeTruthy();
    const steps = screen.getAllByRole('button', { expanded: false });
    expect(steps).toHaveLength(LEARN_STEPS.length - 1);
    expect(progress().getAttribute('aria-valuenow')).toBe('1');
    expect(progress().getAttribute('aria-valuemax')).toBe('10');
    expect(screen.getByText(/1 of 10 steps done/)).toBeTruthy();
    // Step 1 is open and ticked from the project.
    expect(stepButton(LEARN_STEPS[0]!.title).getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('status').textContent).toMatch(/Done: the project shows this step/);
    // UI labels are bold, code is code.
    expect(screen.getByText('Create project').tagName).toBe('STRONG');
  });

  it('Next, Back and Mark as done; the next open step', () => {
    mount(templateStore(), fakeActions());
    fireEvent.click(screen.getByRole('button', { name: 'Next →' }));
    expect(stepButton('A clock bound to the time').getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('status').textContent).toMatch(/Not done yet/);
    fireEvent.click(screen.getByRole('button', { name: 'Mark as done' }));
    expect(screen.getByText(/2 of 10 steps done/)).toBeTruthy();
    expect(useLearn.getState().manual).toEqual(['clock']);
    fireEvent.click(screen.getByRole('button', { name: 'Unmark' }));
    expect(useLearn.getState().manual).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: '← Back' }));
    expect(useLearn.getState().current).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Go to the next open step' }));
    expect(useLearn.getState().current).toBe(1);
    // Progress is kept per user.
    expect(JSON.parse(localStorage.getItem('hmicraft.learn') ?? '{}')).toMatchObject({
      current: 1,
    });
  });

  it('ticks a step as soon as the project shows it', () => {
    const store = templateStore();
    mount(store, fakeActions());
    act(() => useLearn.getState().select(1));
    const home = store.listDocs('screen')[0]!;
    act(() => {
      store.apply(
        M.insertNode(home.id, (home.data['root'] as { id: string }).id, 0, {
          id: 'n_clock',
          type: 'text',
          name: 'clock',
          props: { text: { $bind: "formatTime(time.now, 'HH:mm')" } },
        } as never),
      );
    });
    expect(screen.getByRole('status').textContent).toMatch(/Done: the project shows this step/);
    expect(progress().getAttribute('aria-valuenow')).toBe('2');
  });

  it('links open the panel or document a step needs; Play counts for the last step', () => {
    const actions = fakeActions();
    const store = templateStore();
    mount(store, actions);
    fireEvent.click(screen.getByRole('button', { name: 'Open the start screen' }));
    expect(useEditor.getState().activeDocId).toBe(store.listDocs('screen')[0]!.id);
    fireEvent.click(screen.getByRole('button', { name: 'Show Project' }));
    expect(useEditor.getState().panelRequest?.id).toBe('project');
    act(() => useLearn.getState().select(5));
    fireEvent.click(screen.getByRole('button', { name: 'Open token editor' }));
    expect(actions.openTokens).toHaveBeenCalledOnce();
    act(() => useLearn.getState().select(9));
    expect(screen.getByRole('status').textContent).toMatch(/Not done yet/);
    act(() => usePlay.setState({ status: 'running' }));
    expect(useLearn.getState().played).toBe(true);
    expect(screen.getByRole('status').textContent).toMatch(/Done/);
    fireEvent.click(screen.getByRole('button', { name: 'Close project…' }));
    expect(actions.close).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Start over' }));
    expect(useLearn.getState()).toMatchObject({ current: 0, manual: [], played: false });
  });
});

describe('07.21 lessons in the Learn panel', () => {
  it('shows the lesson started last, keeps each lesson’s progress, and switches with the picker', () => {
    const store = templateStore();
    act(() => useLearn.getState().select(3));
    act(() => useLearn.getState().start('states'));
    mount(store, fakeActions());
    expect(screen.getByRole('heading', { name: 'States and triggers' })).toBeTruthy();
    expect(
      screen.getAllByRole('button', { name: /^\d+\s|Play with it|state|blink|key/i }).length,
    ).toBeGreaterThan(0);
    const picker = screen.getByRole('combobox', { name: 'Lesson' });
    fireEvent.change(picker, { target: { value: 'first-screens' } });
    expect(screen.getByRole('heading', { name: 'Build a mini Drive Demo' })).toBeTruthy();
    // The tutorial is where it was left: its fourth step is open.
    expect(stepButton(LEARN_STEPS[3]!.title).getAttribute('aria-expanded')).toBe('true');
    fireEvent.change(picker, { target: { value: 'states' } });
    expect(useLearn.getState().lesson).toBe('states');
    expect(useLearn.getState().current).toBe(0);
  });
});

describe('07.21 Help › Learn panel in the workbench', () => {
  it('the command palette command shows the Learn panel', async () => {
    const platform = new MemoryPlatform({ files: SAMPLE_PROJECT_FILES });
    render(<App platform={platform} sampleRoot={SAMPLE_PROJECT_ROOT} />);
    openSample();
    await screen.findByRole('toolbar', { name: 'Main toolbar' });
    expect(screen.queryByRole('region', { name: 'Learn tutorial' })).toBeNull();
    act(() => useEditor.getState().setPalette('commands'));
    const palette = await screen.findByRole('dialog', { name: 'Command palette' });
    fireEvent.change(within(palette).getByRole('textbox', { name: 'Type a command' }), {
      target: { value: 'Learn panel' },
    });
    fireEvent.click(
      within(palette).getByRole('option', { name: /Help: Learn panel \(tutorial\)/ }),
    );
    // The dock group takes the active panel's title as its name; the panel is "Learn tutorial".
    const panel = await screen.findByRole('region', { name: 'Learn tutorial' });
    expect(within(panel).getByRole('heading', { name: 'Build a mini Drive Demo' })).toBeTruthy();
  });
});
