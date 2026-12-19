import { describe, expect, it } from 'vitest';
import { getPropDef } from '@hmicraft/schema';
import { ANIMATION_CODES, keyValueProblem } from './animation-checks';
import { addAnimation } from './animation-commands';
import { setDocField } from './commands';
import { getAtPath } from './json';
import { addTrigger } from './logic-commands';
import {
  extendDurationFix,
  quickFixes,
  removeDuplicateKeyFix,
  removeTrackFix,
  removeTriggerFilterFix,
  renameDuplicateFix,
  sortKeysFix,
} from './quick-fixes';
import { loadProject, type Store } from './store';
import { applyWithUndoCheck, goldenDemoFiles } from './test-utils';
import type { Command, JsonObject, Problem } from './types';

const summary = (problems: readonly Problem[]): string[] =>
  problems
    .filter((p) => p.code.startsWith('anim.'))
    .map((p) => `${p.severity} ${p.code} ${p.docId ?? ''}${p.path}`);

function golden(): Store {
  return loadProject(goldenDemoFiles()).store;
}

function must<T>(v: T | null | undefined): T {
  if (v === null || v === undefined) throw new Error('expected a value');
  return v;
}

function find(store: Store, code: string, path?: string): Problem {
  return must(
    store.validate().find((p) => p.code === code && (path === undefined || p.path === path)),
  );
}

/** The golden demo plus an animation `bad` in Home with one problem of each track kind. */
function broken(): Store {
  const store = golden();
  store.apply(
    setDocField('scr_home', '/animations/-', {
      name: 'bad',
      durationMs: 500,
      tracks: [
        { target: 'n_ghost', prop: 'opacity', keys: [{ t: 0, v: 1 }] },
        { target: 'n_clock', prop: 'endAngle', keys: [{ t: 0, v: 1 }] },
        {
          target: 'n_clock',
          prop: 'opacity',
          keys: [
            { t: 300, v: 0.5 },
            { t: 100, v: 0 },
            { t: 300, v: 1 },
            { t: 800, v: 1 },
            { t: 900, v: 1 },
          ],
        },
        { target: 'n_clock', prop: 'opacity', keys: [{ t: 0, v: 1 }] },
        {
          target: 'n_clock',
          prop: 'fontSize',
          keys: [
            { t: 0, v: null },
            { t: 10, v: '12' },
            { t: 20, v: 12 },
            { t: 30, v: { $token: 'text.caption' } },
            { t: 40, v: { $bind: '24' } },
          ],
        },
        {
          target: 'n_clock',
          prop: 'wrap',
          keys: [
            { t: 0, v: 'sideways' },
            { t: 10, v: 'none' },
          ],
        },
        {
          target: 'n_clock',
          prop: 'color',
          keys: [
            { t: 0, v: 'red' },
            { t: 10, v: { $t: 'home.title' } },
            { t: 20, v: '#FF0000' },
          ],
        },
        { target: 'n_clock', prop: 'fontFamily', keys: [{ t: 0, v: null }] },
        { target: 'n_clock', prop: 'text', keys: [{ t: 0, v: { $t: 'home.title' } }] },
      ],
    }),
  );
  return store;
}

describe('07.9 animation checks: tracks and keys', () => {
  it('07.9 reports each track and key problem with its code, severity and pointer', () => {
    const store = broken();
    const problems = store.validate(['scr_home']);
    expect(summary(problems)).toEqual([
      'error anim.unknownTarget scr_home/animations/1/tracks/0/target',
      'error anim.unknownProp scr_home/animations/1/tracks/1/prop',
      'error anim.keysUnsorted scr_home/animations/1/tracks/2/keys',
      'error anim.duplicateKeyTime scr_home/animations/1/tracks/2/keys/2/t',
      'warning anim.keyAfterEnd scr_home/animations/1/tracks/2/keys/3/t',
      'warning anim.duplicateTrack scr_home/animations/1/tracks/3',
      'error anim.valueType scr_home/animations/1/tracks/4/keys/0/v',
      'error anim.valueType scr_home/animations/1/tracks/4/keys/1/v',
      'error anim.valueType scr_home/animations/1/tracks/5/keys/0/v',
      'error anim.valueType scr_home/animations/1/tracks/6/keys/0/v',
      'error anim.valueType scr_home/animations/1/tracks/6/keys/1/v',
    ]);
    const byPath = (path: string): Problem => must(problems.find((p) => p.path === path));
    // Track problems select the target node when it exists.
    expect(byPath('/animations/1/tracks/0/target').nodeId).toBeUndefined();
    expect(byPath('/animations/1/tracks/1/prop')).toMatchObject({
      nodeId: 'n_clock',
      message: 'Unknown prop "endAngle" for node type "text"',
      file: 'screens/home.screen.json',
    });
    expect(byPath('/animations/1/tracks/2/keys/3/t').message).toBe(
      'The key of clock.opacity at 800 ms is after the end of "bad" (500 ms) (and 1 more): it is never reached',
    );
    expect(byPath('/animations/1/tracks/2/keys/2/t').message).toBe(
      'Two keys of clock.opacity are at 300 ms',
    );
    expect(byPath('/animations/1/tracks/3').message).toBe(
      'Animation "bad" already has a track for clock.opacity',
    );
    expect(byPath('/animations/1/tracks/4/keys/1/v').message).toBe(
      'Key value for clock.fontSize: "12" does not fit number',
    );
    expect(byPath('/animations/1/tracks/5/keys/0/v').message).toBe(
      'Key value for clock.wrap: "sideways" does not fit enum (none, word)',
    );
    expect(byPath('/animations/1/tracks/6/keys/1/v').message).toBe(
      'Key value for clock.color: translated text only fits text and string props, not paint',
    );
    // Layer 3 no longer reports animation tracks as unknown nodes or props.
    expect(
      problems.filter((p) => p.path.startsWith('/animations/') && !p.code.startsWith('anim.')),
    ).toEqual([]);
  });

  it('07.9 duplicate animation names have the anim.duplicateName code', () => {
    const store = golden();
    store.apply(
      setDocField('scr_home', '/animations/-', { name: 'intro', durationMs: 1, tracks: [] }),
    );
    const problems = store.validate(['scr_home']);
    expect(summary(problems)).toEqual(['error anim.duplicateName scr_home/animations/1/name']);
    expect(problems.some((p) => p.code === 'semantic.duplicateName')).toBe(false);
    const p = find(store, ANIMATION_CODES.duplicateName);
    expect(p.message).toBe('Duplicate animation name "intro"');
    expect(quickFixes(store, p).map((f) => f.command?.label)).toEqual([
      'Rename animation to intro_2',
    ]);
    applyWithUndoCheck(store, must(renameDuplicateFix(store, p)));
    expect(store.validate()).toEqual([]);
  });

  it('07.9 key values: literals by prop type, $t for text and string props, null when nullable', () => {
    const def = (type: string, prop: string) => must(getPropDef(type, prop));
    expect(keyValueProblem(def('rect', 'opacity'), 0.5)).toBeUndefined();
    expect(keyValueProblem(def('rect', 'opacity'), true)).toBe('true does not fit number');
    expect(keyValueProblem(def('rect', 'fill'), '#00FF00FF')).toBeUndefined();
    expect(keyValueProblem(def('rect', 'fill'), { $token: 'x' })).toBeUndefined();
    expect(keyValueProblem(def('rect', 'fill'), { $bind: 'x' })).toBeUndefined();
    expect(keyValueProblem(def('rect', 'width'), 'fill')).toBeUndefined();
    expect(keyValueProblem(def('text', 'fontWeight'), 650.5)).toBe('650.5 does not fit integer');
    expect(keyValueProblem(def('text', 'text'), { $t: 'k' })).toBeUndefined();
    expect(keyValueProblem(def('text', 'fontFamily'), null)).toBeUndefined();
    expect(keyValueProblem(def('text', 'fontSize'), null)).toBe('null does not fit number');
    expect(keyValueProblem(def('model', 'material.Paint.baseColor'), '#FFFFFFFF')).toBeUndefined();
    // Keyed props default to null (the glTF's own value).
    expect(keyValueProblem(def('model', 'material.Paint.metallic'), null)).toBeUndefined();
  });

  it('07.9 a well-formed animation of every value kind has no problems', () => {
    const store = golden();
    store.apply(
      setDocField('scr_home', '/animations/-', {
        name: 'good',
        durationMs: 1000,
        loop: 'pingpong',
        repeat: 2,
        tracks: [
          {
            target: 'n_clock',
            prop: 'color',
            keys: [
              { t: 0, v: { $token: 'color.accent' } },
              { t: 1000, v: '#FF0000FF', easing: { cubicBezier: [0.2, 0, 0, 1] } },
            ],
            leadEasing: 'easeOutBack',
          },
          { target: 'n_clock', prop: 'fontSize', keys: [{ t: 500, v: { $bind: '24 + 2' } }] },
        ],
      }),
    );
    expect(store.validate()).toEqual([]);
  });
});

describe('07.9 animation checks: references to animations', () => {
  function withReferences(): Store {
    const store = golden();
    store.apply(addAnimation('scr_media', 'enter'));
    store.apply(
      addTrigger('scr_home', null, {
        on: 'keyDown',
        key: 'a',
        do: [
          { action: 'playAnimation', animation: 'intro' },
          { action: 'playAnimation', animation: 'outro' },
          { action: 'stopAnimation', target: 'n_themeBtn', animation: 'press' },
          { action: 'pauseAnimation', target: 'n_clock', animation: 'x' },
          {
            action: 'if',
            when: 'true',
            then: [{ action: 'resumeAnimation', animation: 'outro' }],
          },
          {
            action: 'navigate',
            to: 'scr_media',
            transition: { kind: 'custom', outAnimation: 'intro', inAnimation: 'enter' },
          },
          {
            action: 'navigate',
            to: 'scr_media',
            transition: { kind: 'custom', outAnimation: 'gone', inAnimation: 'gone' },
          },
          {
            action: 'navigate',
            to: { $bind: "'scr_media'" },
            host: 'root',
            transition: { kind: 'custom', outAnimation: 'gone', inAnimation: 'gone' },
          },
          {
            action: 'back',
            transition: { kind: 'custom', outAnimation: 'gone', inAnimation: 'gone' },
          },
          {
            action: 'openOverlay',
            component: 'cmp_toast',
            transition: { kind: 'custom', outAnimation: 'gone', inAnimation: 'gone' },
          },
        ],
      }),
    );
    store.apply(addTrigger('scr_home', null, { on: 'animationEnd', animation: 'intro' }));
    store.apply(addTrigger('scr_home', null, { on: 'animationEnd', animation: 'outro' }));
    store.apply(
      addTrigger('cmp_button', null, {
        on: 'created',
        do: [
          {
            action: 'navigate',
            to: 'scr_home',
            transition: { kind: 'custom', outAnimation: 'gone', inAnimation: 'intro' },
          },
        ],
      }),
    );
    return store;
  }

  it('07.9 play/stop/pause/resume, animationEnd filters and resolvable custom transitions', () => {
    const store = withReferences();
    const problems = store.validate();
    expect(summary(problems)).toEqual([
      'error anim.unknownAnimation scr_home/triggers/1/do/1/animation',
      'error anim.unknownAnimation scr_home/triggers/1/do/2/animation',
      'error anim.unknownAnimation scr_home/triggers/1/do/4/then/0/animation',
      'error anim.unknownTransitionAnimation scr_home/triggers/1/do/6/transition/inAnimation',
      'error anim.unknownTransitionAnimation scr_home/triggers/1/do/6/transition/outAnimation',
      'error anim.unknownTransitionAnimation scr_home/triggers/1/do/8/transition/outAnimation',
      'warning anim.unknownEndFilter scr_home/triggers/3/animation',
    ]);
    const message = (path: string): string =>
      must(problems.find((p) => p.docId === 'scr_home' && p.path === path)).message;
    expect(message('/triggers/1/do/1/animation')).toBe('No animation "outro" in this document');
    expect(message('/triggers/1/do/2/animation')).toBe('Button has no animation "press"');
    expect(message('/triggers/1/do/6/transition/inAnimation')).toBe(
      'Screen Media has no animation "gone" for the incoming page',
    );
    expect(message('/triggers/1/do/6/transition/outAnimation')).toBe(
      'No animation "gone" in this screen for the outgoing page',
    );
    expect(message('/triggers/3/animation')).toBe(
      'No animation "outro" in this document: the trigger never runs',
    );
    // A target that places nothing is a layer-3 problem, not an animation one.
    expect(problems.find((p) => p.path === '/triggers/1/do/3/target')?.code).toBe(
      'ref.wrongNodeType',
    );
  });

  it('07.9 the problems go away when the animations exist', () => {
    const store = withReferences();
    store.apply(addAnimation('scr_home', 'outro'));
    store.apply(addAnimation('scr_home', 'gone'));
    store.apply(addAnimation('scr_media', 'gone'));
    store.apply(addAnimation('cmp_button', 'press'));
    expect(summary(store.validate())).toEqual([]);
  });
});

describe('07.9 animation quick fixes', () => {
  const fixOf = (store: Store, code: string, path: string): Command => {
    const p = find(store, code, path);
    const fixes = quickFixes(store, p);
    expect(fixes).toHaveLength(1);
    return must(fixes[0]?.command);
  };
  const tracksOf = (store: Store): JsonObject[] =>
    getAtPath(store.getDoc('scr_home')?.data, ['animations', 1, 'tracks']) as JsonObject[];

  it('07.9 Remove track for an unknown target or prop; Remove duplicate track', () => {
    const store = broken();
    const unknown = fixOf(store, ANIMATION_CODES.unknownTarget, '/animations/1/tracks/0/target');
    expect(unknown.label).toBe('Remove track');
    applyWithUndoCheck(store, unknown);
    expect(tracksOf(store)[0]?.['target']).toBe('n_clock');
    const prop = fixOf(store, ANIMATION_CODES.unknownProp, '/animations/1/tracks/0/prop');
    applyWithUndoCheck(store, prop);
    const dup = fixOf(store, ANIMATION_CODES.duplicateTrack, '/animations/1/tracks/1');
    expect(dup.label).toBe('Remove duplicate track');
    applyWithUndoCheck(store, dup);
    expect(tracksOf(store).map((t) => t['prop'])).toEqual([
      'opacity',
      'fontSize',
      'wrap',
      'color',
      'fontFamily',
      'text',
    ]);
    expect(tracksOf(store)[0]?.['keys']).toHaveLength(5);
  });

  it('07.9 Sort keys, Remove duplicate key, Extend duration', () => {
    const store = broken();
    const sort = fixOf(store, ANIMATION_CODES.keysUnsorted, '/animations/1/tracks/2/keys');
    expect(sort.label).toBe('Sort keys');
    applyWithUndoCheck(store, sort);
    expect((tracksOf(store)[2]?.['keys'] as JsonObject[]).map((k) => [k['t'], k['v']])).toEqual([
      [100, 0],
      [300, 0.5],
      [300, 1],
      [800, 1],
      [900, 1],
    ]);
    const dup = fixOf(store, ANIMATION_CODES.duplicateKeyTime, '/animations/1/tracks/2/keys/2/t');
    expect(dup.label).toBe('Remove duplicate key');
    applyWithUndoCheck(store, dup);
    expect((tracksOf(store)[2]?.['keys'] as JsonObject[]).map((k) => k['t'])).toEqual([
      100, 300, 800, 900,
    ]);
    const extend = fixOf(store, ANIMATION_CODES.keyAfterEnd, '/animations/1/tracks/2/keys/2/t');
    expect(extend.label).toBe('Extend duration to 900 ms');
    applyWithUndoCheck(store, extend);
    expect(getAtPath(store.getDoc('scr_home')?.data, ['animations', 1, 'durationMs'])).toBe(900);
    expect(summary(store.validate(['scr_home'])).filter((s) => /tracks\/[23]\b/.test(s))).toEqual([
      'warning anim.duplicateTrack scr_home/animations/1/tracks/3',
    ]);
  });

  it('07.9 Remove filter for an animationEnd filter naming no animation', () => {
    const store = golden();
    store.apply(addTrigger('scr_home', null, { on: 'animationEnd', animation: 'outro' }));
    const p = find(store, ANIMATION_CODES.unknownEndFilter);
    expect(quickFixes(store, p).map((f) => f.title)).toEqual(['Remove filter']);
    applyWithUndoCheck(store, must(removeTriggerFilterFix(store, p)));
    expect(getAtPath(store.getDoc('scr_home')?.data, ['triggers', 1])).toEqual({
      on: 'animationEnd',
      do: [],
    });
    expect(summary(store.validate())).toEqual([]);
  });

  it('07.9 Remove track for a keyed 3D prop whose material is gone from the asset', () => {
    const store = golden();
    store.apply(addAnimation('s3d_car', 'shine'));
    store.apply(
      setDocField('s3d_car', '/animations/0/tracks/-', {
        target: 'n_car',
        prop: 'material.Chrome.metallic',
        keys: [{ t: 0, v: 1 }],
      }),
    );
    const p = find(store, 'ref.unknownMaterial');
    expect(p.path).toBe('/animations/0/tracks/0/prop');
    const fix = must(removeTrackFix(store, p));
    applyWithUndoCheck(store, fix);
    expect(store.validate()).toEqual([]);
  });

  it('07.9 the fixes do not apply to other problems and fail cleanly after a change', () => {
    const store = broken();
    const all = store.validate();
    for (const p of all) {
      if (!p.code.startsWith('anim.')) {
        expect(removeTrackFix(store, p)).toBeNull();
        expect(sortKeysFix(store, p)).toBeNull();
        expect(removeDuplicateKeyFix(store, p)).toBeNull();
        expect(extendDurationFix(store, p)).toBeNull();
      }
    }
    expect(removeTriggerFilterFix(store, find(store, ANIMATION_CODES.keysUnsorted))).toBeNull();
    const fix = must(sortKeysFix(store, find(store, ANIMATION_CODES.keysUnsorted)));
    store.apply(setDocField('scr_home', '/animations/1/tracks/2/keys/0/v', 0.25));
    expect(() => store.apply(fix)).toThrow(/changed/);
    const extend = must(extendDurationFix(store, find(store, ANIMATION_CODES.keyAfterEnd)));
    store.apply(setDocField('scr_home', '/animations/1/name', 'renamed'));
    expect(() => store.apply(extend)).toThrow(/changed/);
  });
});
