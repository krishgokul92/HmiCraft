/**
 * The Learn panel's tutorial steps (07 § 7.21): ten steps, and checks that tick each one from
 * the project as the user builds the mini demo in a Center display project.
 */
import type { ProjectStore } from '@hmicraft/model';
import { describe, expect, it } from 'vitest';

import { templateFiles } from '../project/templates';
import * as M from '../shell/model-commands';
import { LEARN_STEPS, MINI_SPEED, firstOpenStep, parseMarkup, type LearnContext } from './steps';

/** A new project from the Center display template, as Create project writes it. */
function templateProject(): { store: ProjectStore; home: string; root: string } {
  let n = 0;
  const files = templateFiles('center', 'Mini', (prefix) => `${prefix}_t${++n}`).map((f) => ({
    path: f.path,
    text: M.serialize(f.kind, f.data),
  }));
  const store = M.modelApi.loadProject(files).store;
  const home = store.listDocs('screen')[0]!;
  return { store, home: home.id, root: (home.data['root'] as { id: string }).id };
}

const DEVICE = { id: 'dev_center', name: 'Center display', width: 1920, height: 1080 } as never;

const ctx: LearnContext = { played: false, errors: 0 };
const doneIds = (store: ProjectStore, c: LearnContext = ctx): string[] =>
  LEARN_STEPS.filter((s) => s.check(store, c)).map((s) => s.id);

describe('07.21 Learn panel steps', () => {
  it('has ten steps with unique ids, a goal and instructions', () => {
    expect(LEARN_STEPS).toHaveLength(10);
    expect(new Set(LEARN_STEPS.map((s) => s.id)).size).toBe(10);
    for (const s of LEARN_STEPS) {
      expect(s.title.length, s.id).toBeGreaterThan(0);
      expect(s.goal.length, s.id).toBeGreaterThan(0);
      expect(s.instructions.length, s.id).toBeGreaterThan(0);
      // Markup is balanced: no stray ** or backtick left after parsing.
      for (const line of s.instructions)
        for (const part of parseMarkup(line))
          if (part.kind === 'text') expect(part.text, line).not.toMatch(/\*\*|`/);
    }
  });

  it('a new Center display project has only the first step done', () => {
    const { store } = templateProject();
    expect(doneIds(store)).toEqual(['project']);
  });

  it('ticks every step as the mini demo is built, in any order', () => {
    const { store, home, root } = templateProject();
    const insert = (node: object, docId = home, parent = root) =>
      store.apply(M.insertNode(docId, parent, 0, node as never));

    // 2: a clock bound to formatTime.
    insert({
      id: 'n_clock',
      type: 'text',
      name: 'clock',
      props: { text: { $bind: "formatTime(time.now, 'HH:mm')", fallback: 'Text' } },
    });
    // 3: the gauge, its value bound to the simulated speed.
    insert({
      id: 'n_gauge',
      type: 'instance',
      name: 'gauge',
      component: 'cmp_stdRadialGauge',
      params: { value: { $bind: MINI_SPEED }, warnAt: 120 },
    });
    expect(doneIds(store)).toEqual(['project', 'clock', 'gauge']);

    // 4: speedMode with a rule and a recorded override.
    store.apply(
      M.setDocField(
        home,
        '/stateGroups',
        [
          {
            id: 'sg_speedMode',
            name: 'speedMode',
            initial: 'normal',
            states: [
              { name: 'normal' },
              {
                name: 'warning',
                overrides: [
                  { target: 'n_clock', prop: 'color', value: { $token: 'color.danger' } },
                ],
              },
            ],
            transition: { durationMs: 250 },
            auto: [{ when: `${MINI_SPEED} > 120`, state: 'warning' }],
          },
        ],
        'Add group',
      ),
    );
    // 5: a translated label (New key… adds the key to the string table first).
    store.apply(M.addStringKey('home.speed', 'Speed'));
    insert({ id: 'n_label', type: 'text', name: 'label', props: { text: { $t: 'home.speed' } } });
    // 6: the night accent in the token editor.
    store.apply(M.setTokenValue('color.accent', 'night', '#FF9F0AFF'));
    expect(doneIds(store)).toEqual(['project', 'clock', 'gauge', 'states', 'translate', 'tokens']);

    // 7: the day/night button (If › Set theme).
    insert({
      id: 'n_theme',
      type: 'instance',
      name: 'theme',
      component: 'cmp_stdButton',
      params: { label: 'Day / Night' },
      triggers: [
        {
          on: 'activated',
          do: [
            {
              action: 'if',
              when: "theme == 'night'",
              then: [{ action: 'setTheme', theme: 'day' }],
              else: [{ action: 'setTheme', theme: 'night' }],
            },
          ],
        },
      ],
    });
    // 8: Navigate to a second screen needs a Back there too.
    const settingsId = M.newHostDocument(store, 'screen', 'Settings', DEVICE)!;
    const settings = store.getDoc(settingsId)!;
    insert({
      id: 'n_go',
      type: 'instance',
      name: 'go',
      component: 'cmp_stdButton',
      triggers: [{ on: 'activated', do: [{ action: 'navigate', to: settings.id }] }],
    });
    expect(doneIds(store)).not.toContain('navigate');
    insert(
      {
        id: 'n_back',
        type: 'instance',
        name: 'back',
        component: 'cmp_stdButton',
        triggers: [{ on: 'activated', do: [{ action: 'back' }] }],
      },
      settings.id,
      (settings.data['root'] as { id: string }).id,
    );
    expect(doneIds(store)).toContain('navigate');

    // 9: an animation with two keys only counts once it plays (autoplay or a trigger).
    const intro = {
      name: 'intro',
      durationMs: 1000,
      tracks: [
        {
          target: 'n_gauge',
          prop: 'opacity',
          keys: [
            { t: 0, v: 0 },
            { t: 500, v: 1 },
          ],
        },
      ],
    };
    store.apply(M.setDocField(home, '/animations', [intro], 'New animation'));
    expect(doneIds(store)).not.toContain('animation');
    store.apply(M.setDocField(home, '/animations/0/autoplay', true, 'Autoplay'));
    expect(doneIds(store)).toContain('animation');
    // Not one that leaves the gauge invisible, as when both keys are 0.
    for (const [from, to, done] of [
      [0, 0, false],
      [1, 0, false],
      [0.2, 1, true],
    ] as const) {
      store.apply(M.setDocField(home, '/animations/0/tracks/0/keys/0/v', from, 'Key'));
      store.apply(M.setDocField(home, '/animations/0/tracks/0/keys/1/v', to, 'Key'));
      expect(doneIds(store).includes('animation'), `${from} to ${to}`).toBe(done);
    }

    // 10: Play has run and Problems shows no errors.
    expect(doneIds(store)).not.toContain('play');
    expect(doneIds(store, { played: true, errors: 1 })).not.toContain('play');
    expect(doneIds(store, { played: true, errors: 0 })).toEqual(LEARN_STEPS.map((s) => s.id));
    expect(store.validate().filter((p) => p.severity === 'error')).toEqual([]);
  });

  it('the animation step also accepts a created trigger that plays it', () => {
    const { store, home, root } = templateProject();
    store.apply(
      M.setDocField(
        home,
        '/animations',
        [
          {
            name: 'intro',
            durationMs: 500,
            tracks: [
              {
                target: root,
                prop: 'opacity',
                keys: [
                  { t: 0, v: 0 },
                  { t: 500, v: 1 },
                ],
              },
            ],
          },
        ],
        'New animation',
      ),
    );
    store.apply(
      M.setDocField(
        home,
        '/triggers',
        [{ on: 'created', do: [{ action: 'playAnimation', animation: 'intro' }] }],
        'Add trigger',
      ),
    );
    expect(doneIds(store)).toContain('animation');
  });

  it('firstOpenStep and parseMarkup', () => {
    expect(firstOpenStep([true, false, true])).toBe(1);
    expect(firstOpenStep([true, true])).toBe(2);
    expect(parseMarkup('Click **+ Group**, then type `speedMode`.')).toEqual([
      { kind: 'text', text: 'Click ' },
      { kind: 'label', text: '+ Group' },
      { kind: 'text', text: ', then type ' },
      { kind: 'code', text: 'speedMode' },
      { kind: 'text', text: '.' },
    ]);
  });
});
