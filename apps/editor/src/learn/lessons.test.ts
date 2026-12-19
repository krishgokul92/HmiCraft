/**
 * The lessons of the Learn panel (07 § 7.21): each starts unticked on its own project, and each
 * step is ticked once the project shows what the step asks for. The changes below are what the
 * steps' instructions make in the editor, written straight into the documents.
 */
import { describe, expect, it } from 'vitest';

import { TEMPLATES, templateFiles, type TemplateId } from '../project/templates';
import * as M from '../shell/model-commands';
import { LESSONS, lessonOf } from './lessons';
import type { LearnContext, Obj } from './steps';

type Files = { path: string; kind: string; data: Obj }[];
type Change = (files: Files) => void;

const fileOf = (files: Files, id: string): Obj => {
  const f = files.find((x) => x.data['id'] === id);
  if (f === undefined) throw new Error(`no document ${id}`);
  return f.data;
};
const kindOf = (files: Files, kind: string) => files.filter((f) => f.kind === kind);
const childrenOf = (doc: Obj): Obj[] => (doc['root'] as Obj)['children'] as Obj[];
const button = (id: string, actions: Obj[]): Obj => ({
  id,
  type: 'instance',
  name: id.slice(2),
  component: 'cmp_stdButton',
  params: { label: 'Test' },
  props: { x: 10, y: 10 },
  triggers: [{ on: 'activated', do: actions }],
});

/** For each lesson after the first: the change each step asks for, by step id. */
const CHANGES: Record<string, Record<string, Change>> = {
  states: {
    hazard: (f) => {
      const g = (fileOf(f, 'scr_lights')['stateGroups'] as Obj[]).find(
        (x) => x['name'] === 'signal',
      )!;
      (g['states'] as Obj[]).push({ name: 'hazard', overrides: [] });
    },
    button: (f) =>
      childrenOf(fileOf(f, 'scr_lights')).push(
        button('n_hazardButton', [{ action: 'setState', group: 'signal', state: 'hazard' }]),
      ),
    faster: (f) => {
      const created = (fileOf(f, 'scr_lights')['triggers'] as Obj[])[0]!;
      ((created['do'] as Obj[])[0] as Obj)['delayMs'] = 300;
    },
    key: (f) =>
      (fileOf(f, 'scr_lights')['triggers'] as Obj[]).push({
        on: 'keyDown',
        key: 'h',
        do: [{ action: 'cycleState', group: 'lights' }],
      }),
  },
  data: {
    signal: (f) => {
      const car = kindOf(f, 'data').find((d) => d.data['name'] === 'car')!.data;
      ((car['fields'] as Obj)['speed'] as Obj)['max'] = 200;
    },
    bind: (f) =>
      childrenOf(fileOf(f, 'scr_gauge')).push({
        id: 'n_percent',
        type: 'text',
        name: 'percent',
        props: { text: { $bind: "fixed(data.car.battery, 0) + ' %'" } },
      }),
    warn: (f) =>
      ((fileOf(f, 'scr_gauge')['stateGroups'] ??= []) as Obj[]).push({
        id: 'sg_speedMode',
        name: 'speedMode',
        initial: 'normal',
        states: [
          { name: 'normal', overrides: [] },
          {
            name: 'fast',
            overrides: [{ target: 'n_speed', prop: 'color', value: { $token: 'color.danger' } }],
          },
        ],
        auto: [{ when: 'data.car.speed > 120', state: 'fast' }],
        autoElse: 'normal',
      }),
    write: (f) =>
      childrenOf(fileOf(f, 'scr_gauge')).push(
        button('n_charge', [{ action: 'setData', path: 'data.car.battery', value: 100 }]),
      ),
  },
  pages: {
    transition: (f) => {
      const tab = childrenOf(fileOf(f, 'scr_shell')).find((n) => n['id'] === 'n_tab1')!;
      const nav = ((tab['triggers'] as Obj[])[0]!['do'] as Obj[])[0]!;
      nav['transition'] = { kind: 'slideLeft', durationMs: 300 };
    },
    screen: (f) =>
      f.push({
        path: 'screens/phone.screen.json',
        kind: 'screen',
        data: {
          format: 'hmicraft.screen',
          formatVersion: 1,
          id: 'scr_phone',
          name: 'Phone',
          designSize: [1280, 608],
          root: { id: 'n_root', type: 'group', name: 'root' },
        },
      }),
    tab: (f) =>
      childrenOf(fileOf(f, 'scr_shell')).push(
        button('n_tab3', [{ action: 'navigate', to: 'scr_phone', host: 'n_pages', mode: 'push' }]),
      ),
    back: (f) =>
      ((fileOf(f, 'scr_phone')['root'] as Obj)['children'] = [
        button('n_back', [{ action: 'back', host: 'n_pages' }]),
      ]),
  },
  animation: {
    duration: (f) => {
      ((fileOf(f, 'scr_welcome')['animations'] as Obj[])[0] as Obj)['durationMs'] = 2400;
    },
    easing: (f) => {
      const intro = (fileOf(f, 'scr_welcome')['animations'] as Obj[])[0]!;
      const y = (intro['tracks'] as Obj[]).find(
        (t) => t['target'] === 'n_title' && t['prop'] === 'y',
      )!;
      ((y['keys'] as Obj[])[1] as Obj)['easing'] = 'easeOutBack';
    },
    track: (f) => {
      const intro = (fileOf(f, 'scr_welcome')['animations'] as Obj[])[0]!;
      (intro['tracks'] as Obj[]).push({
        target: 'n_battery',
        prop: 'opacity',
        keys: [
          { t: 0, v: 0 },
          { t: 1500, v: 1 },
        ],
      });
    },
    tap: (f) => {
      const ring = childrenOf(fileOf(f, 'scr_welcome')).find((n) => n['id'] === 'n_ring')!;
      ring['behaviors'] = { pressable: {} };
      ring['triggers'] = [{ on: 'click', do: [{ action: 'playAnimation', animation: 'intro' }] }];
    },
  },
  lists: {
    song: (f) => {
      const music = kindOf(f, 'data').find((d) => d.data['name'] === 'music')!.data;
      (((music['fields'] as Obj)['songs'] as Obj)['value'] as Obj[]).push({
        title: 'Seventh',
        artist: 'Test',
        length: '1:00',
      });
    },
    param: (f) => {
      (fileOf(f, 'cmp_songRow')['params'] as Obj)['liked'] = { type: 'boolean', default: false };
    },
    show: (f) =>
      childrenOf(fileOf(f, 'cmp_songRow')).push({
        id: 'n_heart',
        type: 'text',
        name: 'heart',
        props: { text: '♥', visible: { $bind: 'param.liked' } },
      }),
    pass: (f) => {
      const scroller = childrenOf(fileOf(f, 'scr_playlist')).find((n) => n['id'] === 'n_scroller')!;
      const songs = (scroller['children'] as Obj[])[0]!;
      (songs['itemParams'] as Obj)['liked'] = { $bind: 'index % 2 == 0' };
    },
  },
  themes: {
    accent: (f) => {
      const tokens = kindOf(f, 'tokens')[0]!.data['tokens'] as Obj;
      ((tokens['color.accent'] as Obj)['values'] as Obj)['day'] = '#C2410CFF';
    },
    token: (f) => {
      const tokens = kindOf(f, 'tokens')[0]!.data['tokens'] as Obj;
      tokens['color.header'] = { type: 'color', values: { day: '#FFEEDDFF', night: '#221100FF' } };
      const header = childrenOf(fileOf(f, 'scr_home')).find((n) => n['id'] === 'n_header')!;
      (header['props'] as Obj)['fill'] = { $token: 'color.header' };
    },
    string: (f) => {
      for (const s of kindOf(f, 'strings')) {
        (s.data['strings'] as Obj)['home.welcome'] =
          s.data['locale'] === 'de-DE' ? 'Willkommen' : 'Welcome';
      }
    },
    locale: (f) => {
      const project = kindOf(f, 'project')[0]!.data;
      (project['locales'] as string[]).push('fr-FR');
    },
  },
};

function load(files: Files) {
  return M.modelApi.loadProject(
    files.map((f) => ({ path: f.path, text: M.serialize(f.kind as never, f.data as never) })),
  ).store;
}

describe('07.21 lessons', () => {
  it('has the tutorial first, then one lesson per lesson template, each with its own steps', () => {
    expect(LESSONS[0]!.id).toBe('first-screens');
    const lessonTemplates = TEMPLATES.filter((t) => t.kind === 'lesson').map((t) => t.id);
    expect(LESSONS.slice(1).map((l) => l.template)).toEqual(lessonTemplates);
    expect(new Set(LESSONS.map((l) => l.id)).size).toBe(LESSONS.length);
    for (const l of LESSONS) {
      expect(new Set(l.steps.map((s) => s.id)).size, l.id).toBe(l.steps.length);
      for (const s of l.steps) {
        expect(s.title.length, `${l.id}/${s.id}`).toBeGreaterThan(3);
        expect(s.goal.length, `${l.id}/${s.id}`).toBeGreaterThan(10);
        expect(s.instructions.length, `${l.id}/${s.id}`).toBeGreaterThan(0);
      }
    }
    expect(lessonOf('nope').id).toBe('first-screens');
  });

  describe.each(LESSONS.slice(1).map((l) => [l.id, l] as const))('%s', (_id, lesson) => {
    it('starts with no step done, and ticks each step as the project shows it', () => {
      let n = 0;
      const files = templateFiles(
        lesson.template as TemplateId,
        'Lesson',
        (p) => `${p}_t${++n}`,
      ).map((f) => ({ ...f, data: f.data as Obj }));
      const before: LearnContext = { played: false, errors: 0 };
      const store = load(files);
      expect(lesson.steps.filter((s) => s.check(store, before)).map((s) => s.id)).toEqual([]);

      const changes = CHANGES[lesson.id]!;
      const ctx: LearnContext = { played: true, errors: 0 };
      const done = new Set<string>(['play']);
      for (const step of lesson.steps) {
        if (step.id === 'play') {
          expect(step.check(load(files), ctx)).toBe(true);
          continue;
        }
        const change = changes[step.id];
        expect(change, `a change for ${lesson.id}/${step.id}`).toBeDefined();
        const s0 = load(files);
        expect(step.check(s0, ctx), `${step.id} before its change`).toBe(false);
        change!(files);
        done.add(step.id);
        const s1 = load(files);
        expect(step.check(s1, ctx), `${step.id} after its change`).toBe(true);
        // The steps already done stay done.
        for (const other of lesson.steps.filter((x) => done.has(x.id))) {
          expect(other.check(s1, ctx), `${other.id} after ${step.id}`).toBe(true);
        }
      }
    });
  });
});
