import { describe, expect, it } from 'vitest';
import {
  addAnimation,
  addTrack,
  animationNamesOf,
  freeAnimationName,
  moveKeys,
  recordAnimationKeys,
  removeAnimation,
  removeKeys,
  removeTrack,
  renameAnimation,
  setAnimationSettings,
  setKeys,
  setTrackLeadEasing,
  updateKeys,
  type AnimationSettings,
} from './animation-commands';
import { duplicateNodes, removeNodes, setDocField, ungroupNodes } from './commands';
import { triggerFilterChoices } from './event-reach';
import { createSeededRng } from './ids';
import { getAtPath } from './json';
import { addTrigger } from './logic-commands';
import { loadProject, type Store } from './store';
import { applyWithUndoCheck, goldenDemoFiles } from './test-utils';
import type { JsonObject } from './types';

const data = (store: Store, id: string): JsonObject => store.getDoc(id)?.data ?? {};
const at = (store: Store, id: string, path: (string | number)[]): unknown =>
  getAtPath(data(store, id), path);
const anims = (store: Store, docId: string): JsonObject[] =>
  (data(store, docId)['animations'] ?? []) as JsonObject[];
const anim = (store: Store, docId: string, name: string): JsonObject =>
  anims(store, docId).find((a) => a['name'] === name) ?? {};
const tracks = (store: Store, docId: string, name: string): JsonObject[] =>
  (anim(store, docId, name)['tracks'] ?? []) as JsonObject[];
const keys = (store: Store, docId: string, name: string, target: string, prop: string) =>
  tracks(store, docId, name).find((t) => t['target'] === target && t['prop'] === prop)?.['keys'] as
    JsonObject[] | undefined;
const errors = (store: Store): string[] =>
  store
    .validate()
    .filter((p) => p.severity === 'error' || p.code.startsWith('anim.'))
    .map((p) => `${p.code} ${p.file ?? ''}${p.path}`);

const INTRO_KEYS = [
  { t: 0, v: 0, easing: 'easeOutCubic' },
  { t: 900, v: 1 },
];

function golden(): Store {
  return loadProject(goldenDemoFiles()).store;
}

/**
 * The golden demo plus animation references: Home plays, stops and resumes `intro`, has an
 * `animationEnd` filter and custom page transitions; the Button component has a `press`
 * animation that the Shell plays through an instance (and the Shell its own `press`); Media has
 * an `enter` animation; the car scene a `spin` animation played through the Vehicle viewport.
 */
function fixture(): Store {
  const store = golden();
  store.apply(addAnimation('cmp_button', 'press', { durationMs: 200 }));
  store.apply(
    addTrigger('cmp_button', null, {
      on: 'created',
      do: [{ action: 'pauseAnimation', animation: 'press' }],
    }),
  );
  store.apply(addAnimation('scr_shell', 'press'));
  store.apply(addAnimation('scr_media', 'enter', { durationMs: 300 }));
  store.apply(addAnimation('s3d_car', 'spin', { loop: 'loop' }));
  store.apply(
    addTrigger('scr_vehicle', null, {
      on: 'created',
      do: [{ action: 'playAnimation', target: 'n_vp', animation: 'spin' }],
    }),
  );
  store.apply(
    addTrigger('scr_home', null, {
      on: 'created',
      do: [
        { action: 'playAnimation', animation: 'intro' },
        {
          action: 'if',
          when: 'true',
          then: [{ action: 'stopAnimation', animation: 'intro', fill: 'release' }],
        },
        { action: 'resumeAnimation', animation: 'intro', disabled: true },
      ],
    }),
  );
  store.apply(addTrigger('scr_home', null, { on: 'animationEnd', animation: 'intro' }));
  store.apply(
    addTrigger('scr_home', 'n_logo', {
      on: 'click',
      do: [
        {
          action: 'navigate',
          to: 'scr_media',
          transition: { kind: 'custom', outAnimation: 'intro', inAnimation: 'enter' },
        },
        {
          action: 'back',
          transition: { kind: 'custom', outAnimation: 'intro', inAnimation: 'intro' },
        },
      ],
    }),
  );
  store.apply(
    addTrigger('scr_shell', null, {
      on: 'keyDown',
      key: 'h',
      do: [
        {
          action: 'navigate',
          to: 'scr_home',
          host: 'n_pages',
          transition: { kind: 'custom', outAnimation: 'intro', inAnimation: 'intro' },
        },
        { action: 'playAnimation', target: 'n_tabHome', animation: 'press' },
        { action: 'playAnimation', animation: 'press' },
      ],
    }),
  );
  store.breakCoalescing();
  return store;
}

describe('03.5 / 07.8 animations', () => {
  it('07.8 adds an animation with defaults; freeAnimationName gives animation1, animation2…', () => {
    const store = golden();
    expect(freeAnimationName(store, 'scr_media')).toBe('animation1');
    const cmd = addAnimation('scr_media', freeAnimationName(store, 'scr_media'));
    applyWithUndoCheck(store, cmd);
    expect(cmd.label).toBe('Add animation animation1');
    expect(anims(store, 'scr_media')).toEqual([
      { name: 'animation1', durationMs: 1000, tracks: [] },
    ]);
    expect(freeAnimationName(store, 'scr_media')).toBe('animation2');
    expect(freeAnimationName(store, 'scr_media', 'fade')).toBe('fade1');
    expect(freeAnimationName(store, 'scr_nope')).toBe('animation1');

    const full = addAnimation('scr_home', 'outro', {
      durationMs: 1500,
      loop: 'pingpong',
      repeat: 2,
      autoplay: false,
      fill: 'release',
    });
    applyWithUndoCheck(store, full);
    expect(anim(store, 'scr_home', 'outro')).toEqual({
      name: 'outro',
      durationMs: 1500,
      loop: 'pingpong',
      repeat: 2,
      autoplay: false,
      fill: 'release',
      tracks: [],
    });
    expect(store.serialize('scr_home')).toContain('"name": "outro"');
    expect(errors(store)).toEqual([]);

    expect(() => store.apply(addAnimation('scr_home', 'intro'))).toThrow(/already exists/);
    expect(() => addAnimation('scr_home', '')).toThrow(/non-empty/);
    expect(() => addAnimation('scr_home', 'x', { durationMs: -1 })).toThrow(/durationMs/);
    expect(() => addAnimation('scr_home', 'x', { repeat: 1.5 })).toThrow(/repeat/);
    expect(() => addAnimation('scr_home', 'x', { loop: 'forever' as 'loop' })).toThrow(/loop/);
    expect(() => addAnimation('scr_home', 'x', { fill: 'hold' as 'commit' })).toThrow(/fill/);
    expect(() => store.apply(addAnimation('ds_vehicle01', 'x'))).toThrow(/no animations/);
    expect(() => store.apply(addAnimation('scr_nope', 'x'))).toThrow(/No document/);
  });

  it('07.8 changes settings: undefined removes optional ones; continuous edits coalesce', () => {
    const store = golden();
    const cmd = setAnimationSettings('scr_home', 'intro', {
      loop: 'loop',
      repeat: 3,
      fill: 'release',
    });
    applyWithUndoCheck(store, cmd);
    expect(cmd.label).toBe('Change animation intro');
    expect(anim(store, 'scr_home', 'intro')).toMatchObject({
      loop: 'loop',
      repeat: 3,
      fill: 'release',
    });
    const off = setAnimationSettings('scr_home', 'intro', {
      autoplay: undefined,
      repeat: undefined,
    });
    applyWithUndoCheck(store, off);
    expect(Object.keys(anim(store, 'scr_home', 'intro'))).toEqual([
      'name',
      'durationMs',
      'tracks',
      'loop',
      'fill',
    ]);
    expect(store.apply(setAnimationSettings('scr_home', 'intro', { loop: 'loop' }))).toBeNull();

    store.breakCoalescing();
    const before = store.undoLabel();
    for (const d of [950, 1000, 1200])
      store.apply(
        setAnimationSettings('scr_home', 'intro', { durationMs: d }, { coalesceKey: 'dur' }),
      );
    expect(store.undoLabel()).toBe('Change duration of intro');
    expect(anim(store, 'scr_home', 'intro')['durationMs']).toBe(1200);
    store.undo();
    expect(anim(store, 'scr_home', 'intro')['durationMs']).toBe(900);
    expect(store.undoLabel()).toBe(before);

    // The type forbids it; plain JavaScript callers get an error.
    const noDuration = { durationMs: undefined } as unknown as AnimationSettings;
    expect(() => setAnimationSettings('scr_home', 'intro', noDuration)).toThrow(
      /cannot be removed/,
    );
    expect(() =>
      setAnimationSettings('scr_home', 'intro', { speed: 2 } as unknown as AnimationSettings),
    ).toThrow(/Unknown animation setting/);
    expect(() => store.apply(setAnimationSettings('scr_home', 'nope', { repeat: 1 }))).toThrow(
      /No animation "nope"/,
    );
  });

  it('07.8 removes an animation; references are left for validation', () => {
    const store = fixture();
    const cmd = removeAnimation('scr_home', 'intro');
    applyWithUndoCheck(store, cmd);
    expect(cmd.label).toBe('Delete animation intro');
    expect(data(store, 'scr_home')['animations']).toBeUndefined();
    expect(errors(store)).toEqual([
      'anim.unknownTransitionAnimation screens/home.screen.json/root/children/4/triggers/0/do/0/transition/outAnimation',
      'anim.unknownTransitionAnimation screens/home.screen.json/root/children/4/triggers/0/do/1/transition/outAnimation',
      'anim.unknownAnimation screens/home.screen.json/triggers/1/do/0/animation',
      'anim.unknownAnimation screens/home.screen.json/triggers/1/do/1/then/0/animation',
      'anim.unknownAnimation screens/home.screen.json/triggers/1/do/2/animation',
      'anim.unknownEndFilter screens/home.screen.json/triggers/2/animation',
      'anim.unknownTransitionAnimation screens/shell.screen.json/triggers/1/do/0/transition/inAnimation',
    ]);
    expect(() => store.apply(removeAnimation('scr_home', 'intro'))).toThrow(/No animation/);
  });
});

describe('03.5 renaming an animation rewrites its references', () => {
  it('03.5 actions acting on the document, animationEnd filters and resolvable custom transitions', () => {
    const store = fixture();
    expect(errors(store)).toEqual([]);
    const cmd = renameAnimation('scr_home', 'intro', 'reveal');
    applyWithUndoCheck(store, cmd);
    expect(cmd.label).toBe('Rename animation intro to reveal');
    expect(anims(store, 'scr_home').map((a) => a['name'])).toEqual(['reveal']);
    const created = at(store, 'scr_home', ['triggers', 1, 'do']) as JsonObject[];
    expect(created[0]?.['animation']).toBe('reveal');
    expect(at(store, 'scr_home', ['triggers', 1, 'do', 1, 'then', 0, 'animation'])).toBe('reveal');
    expect(created[2]?.['animation']).toBe('reveal');
    expect(at(store, 'scr_home', ['triggers', 2, 'animation'])).toBe('reveal');
    const logo = ['root', 'children', 4, 'triggers', 0, 'do'];
    // navigate from this screen: the outgoing page is Home; the incoming one is Media.
    expect(at(store, 'scr_home', [...logo, 0, 'transition'])).toEqual({
      kind: 'custom',
      outAnimation: 'reveal',
      inAnimation: 'enter',
    });
    // back: the outgoing page is Home; the revealed one is not known statically.
    expect(at(store, 'scr_home', [...logo, 1, 'transition'])).toEqual({
      kind: 'custom',
      outAnimation: 'reveal',
      inAnimation: 'intro',
    });
    // From the Shell into its navigator node: Home is incoming; the outgoing page is not known.
    expect(at(store, 'scr_shell', ['triggers', 1, 'do', 0, 'transition'])).toEqual({
      kind: 'custom',
      outAnimation: 'intro',
      inAnimation: 'reveal',
    });
    expect(errors(store)).toEqual([]);
    expect(triggerFilterChoices(store, 'scr_home', 'animation')).toEqual(['reveal']);
  });

  it('03.5 actions reaching a component instance or a viewport are renamed; others are not', () => {
    const store = fixture();
    applyWithUndoCheck(store, renameAnimation('cmp_button', 'press', 'tap'));
    expect(at(store, 'cmp_button', ['animations', 0, 'name'])).toBe('tap');
    expect(at(store, 'cmp_button', ['triggers', 0, 'do', 0, 'animation'])).toBe('tap');
    const shell = at(store, 'scr_shell', ['triggers', 1, 'do']) as JsonObject[];
    expect(shell[1]).toEqual({ action: 'playAnimation', target: 'n_tabHome', animation: 'tap' });
    // Without a target the Shell plays its own `press`.
    expect(shell[2]).toEqual({ action: 'playAnimation', animation: 'press' });
    expect(errors(store)).toEqual([]);

    applyWithUndoCheck(store, renameAnimation('s3d_car', 'spin', 'turntable'));
    expect(at(store, 'scr_vehicle', ['triggers', 0, 'do', 0, 'animation'])).toBe('turntable');
    applyWithUndoCheck(store, renameAnimation('scr_media', 'enter', 'slideIn'));
    expect(
      at(store, 'scr_home', ['root', 'children', 4, 'triggers', 0, 'do', 0, 'transition']),
    ).toEqual({
      kind: 'custom',
      outAnimation: 'intro',
      inAnimation: 'slideIn',
    });
    expect(errors(store)).toEqual([]);
  });

  it('03.5 a taken name throws; the same name changes nothing; names may be any text', () => {
    const store = fixture();
    store.apply(addAnimation('scr_home', 'outro'));
    expect(() => store.apply(renameAnimation('scr_home', 'intro', 'outro'))).toThrow(
      /already exists/,
    );
    expect(store.apply(renameAnimation('scr_home', 'intro', 'intro'))).toBeNull();
    expect(() => store.apply(renameAnimation('scr_home', 'nope', 'x'))).toThrow(/No animation/);
    expect(() => renameAnimation('scr_home', 'intro', '')).toThrow(/non-empty/);
    applyWithUndoCheck(store, renameAnimation('scr_home', 'intro', 'Intro (slow)'));
    expect(errors(store)).toEqual([]);
  });
});

describe('07.8 tracks', () => {
  it('07.8 adds a track (keys sorted, optional lead easing); a second one for the same prop throws', () => {
    const store = golden();
    const cmd = addTrack('scr_home', 'intro', {
      target: 'n_clock',
      prop: 'y',
      keys: [
        { t: 600, v: 40 },
        { t: 200, v: 80, easing: { cubicBezier: [0.2, 0, 0, 1] } },
      ],
      leadEasing: 'easeOutQuad',
    });
    applyWithUndoCheck(store, cmd);
    expect(cmd.label).toBe('Add clock.y track');
    expect(tracks(store, 'scr_home', 'intro')[1]).toEqual({
      target: 'n_clock',
      prop: 'y',
      keys: [
        { t: 200, v: 80, easing: { cubicBezier: [0.2, 0, 0, 1] } },
        { t: 600, v: 40 },
      ],
      leadEasing: 'easeOutQuad',
    });
    expect(errors(store)).toEqual([]);
    const again = addTrack('scr_home', 'intro', {
      target: 'n_clock',
      prop: 'y',
      keys: [{ t: 0, v: 1 }],
    });
    expect(() => store.apply(again)).toThrow(/already has a y track/);
    expect(() => addTrack('scr_home', 'intro', { target: 'n_clock', prop: 'x', keys: [] })).toThrow(
      /at least one key/,
    );
    expect(() =>
      addTrack('scr_home', 'intro', {
        target: 'n_clock',
        prop: 'x',
        keys: [
          { t: 10, v: 1 },
          { t: 10.00001, v: 2 },
        ],
      }),
    ).toThrow(/same time/);
    expect(() =>
      store.apply(
        addTrack('scr_home', 'intro', { target: 'n_nope', prop: 'x', keys: [{ t: 0, v: 1 }] }),
      ),
    ).toThrow(/No node/);
  });

  it('07.8 removes a track and sets or clears its lead easing', () => {
    const store = golden();
    const lead = setTrackLeadEasing('scr_home', 'intro', 'n_gauge', 'opacity', 'easeInSine');
    applyWithUndoCheck(store, lead);
    expect(lead.label).toBe('Change lead easing');
    expect(tracks(store, 'scr_home', 'intro')[0]?.['leadEasing']).toBe('easeInSine');
    expect(
      store.apply(setTrackLeadEasing('scr_home', 'intro', 'n_gauge', 'opacity', 'easeInSine')),
    ).toBeNull();
    applyWithUndoCheck(store, setTrackLeadEasing('scr_home', 'intro', 'n_gauge', 'opacity', null));
    expect(tracks(store, 'scr_home', 'intro')[0]).toEqual({
      target: 'n_gauge',
      prop: 'opacity',
      keys: INTRO_KEYS,
    });
    const rm = removeTrack('scr_home', 'intro', 'n_gauge', 'opacity');
    applyWithUndoCheck(store, rm);
    expect(rm.label).toBe('Delete gauge.opacity track');
    expect(anim(store, 'scr_home', 'intro')['tracks']).toEqual([]);
    expect(() => store.apply(removeTrack('scr_home', 'intro', 'n_gauge', 'opacity'))).toThrow(
      /No opacity track/,
    );
    expect(() =>
      store.apply(setTrackLeadEasing('scr_home', 'intro', 'n_gauge', 'x', 'linear')),
    ).toThrow(/No x track/);
  });
});

describe('07.8 keys', () => {
  it('07.8 setKeys upserts: replaces a key at the same time, creates missing tracks, rounds times', () => {
    const store = golden();
    const cmd = setKeys('scr_home', 'intro', [
      { target: 'n_gauge', prop: 'opacity', t: 450, v: 0.4, easing: 'easeInOutQuad' },
      { target: 'n_gauge', prop: 'opacity', t: 900.00001, v: 0.8 },
      { target: 'n_clock', prop: 'opacity', t: 300, v: 0 },
    ]);
    applyWithUndoCheck(store, cmd);
    expect(cmd.label).toBe('Set 3 keys');
    expect(keys(store, 'scr_home', 'intro', 'n_gauge', 'opacity')).toEqual([
      { t: 0, v: 0, easing: 'easeOutCubic' },
      { t: 450, v: 0.4, easing: 'easeInOutQuad' },
      { t: 900, v: 0.8 },
    ]);
    expect(keys(store, 'scr_home', 'intro', 'n_clock', 'opacity')).toEqual([{ t: 300, v: 0 }]);
    // A replaced key takes the new easing (none: removed).
    applyWithUndoCheck(
      store,
      setKeys('scr_home', 'intro', [{ target: 'n_gauge', prop: 'opacity', t: 0, v: 0.1 }]),
    );
    expect(keys(store, 'scr_home', 'intro', 'n_gauge', 'opacity')?.[0]).toEqual({ t: 0, v: 0.1 });
    expect(errors(store)).toEqual([]);
    expect(() =>
      setKeys('scr_home', 'intro', [{ target: 'n_gauge', prop: 'opacity', t: -1, v: 0 }]),
    ).toThrow(/≥ 0/);
    expect(() =>
      setKeys('scr_home', 'intro', [{ target: 'n_gauge', prop: 'opacity', t: Number.NaN, v: 0 }]),
    ).toThrow(/≥ 0/);
    expect(() =>
      store.apply(setKeys('scr_home', 'intro', [{ target: 'n_nope', prop: 'x', t: 0, v: 0 }])),
    ).toThrow(/No node/);
    expect(() =>
      store.apply(setKeys('scr_home', 'nope', [{ target: 'n_gauge', prop: 'x', t: 0, v: 0 }])),
    ).toThrow(/No animation/);
    expect(
      store.apply(
        setKeys('scr_home', 'intro', [{ target: 'n_gauge', prop: 'opacity', t: 0, v: 0.1 }]),
      ),
    ).toBeNull();
  });

  it('07.8 updateKeys changes values and easings (null removes); a missing key throws', () => {
    const store = golden();
    const ease = updateKeys('scr_home', 'intro', [
      { target: 'n_gauge', prop: 'opacity', t: 0, easing: null },
      { target: 'n_gauge', prop: 'opacity', t: 900, easing: { cubicBezier: [0.3, 0, 0.2, 1] } },
    ]);
    applyWithUndoCheck(store, ease);
    expect(ease.label).toBe('Change easing of 2 keys');
    expect(keys(store, 'scr_home', 'intro', 'n_gauge', 'opacity')).toEqual([
      { t: 0, v: 0 },
      { t: 900, v: 1, easing: { cubicBezier: [0.3, 0, 0.2, 1] } },
    ]);
    const value = updateKeys('scr_home', 'intro', [
      { target: 'n_gauge', prop: 'opacity', t: 900, v: 0.5 },
    ]);
    applyWithUndoCheck(store, value);
    expect(value.label).toBe('Change key');
    expect(keys(store, 'scr_home', 'intro', 'n_gauge', 'opacity')?.[1]).toEqual({
      t: 900,
      v: 0.5,
      easing: { cubicBezier: [0.3, 0, 0.2, 1] },
    });
    expect(
      updateKeys('scr_home', 'intro', [
        { target: 'n_gauge', prop: 'opacity', t: 0, easing: 'linear' },
      ]).label,
    ).toBe('Change easing');
    expect(() =>
      store.apply(
        updateKeys('scr_home', 'intro', [{ target: 'n_gauge', prop: 'opacity', t: 5, v: 1 }]),
      ),
    ).toThrow(/no key at 5 ms/);
    expect(() =>
      store.apply(
        updateKeys('scr_home', 'intro', [{ target: 'n_clock', prop: 'opacity', t: 0, v: 1 }]),
      ),
    ).toThrow(/No opacity track/);

    // Scrubbing a key's value coalesces.
    store.breakCoalescing();
    for (const v of [0.6, 0.7, 0.8])
      store.apply(
        updateKeys('scr_home', 'intro', [{ target: 'n_gauge', prop: 'opacity', t: 900, v }], {
          coalesceKey: 'key-value',
        }),
      );
    expect(keys(store, 'scr_home', 'intro', 'n_gauge', 'opacity')?.[1]?.['v']).toBe(0.8);
    store.undo();
    expect(keys(store, 'scr_home', 'intro', 'n_gauge', 'opacity')?.[1]?.['v']).toBe(0.5);
  });

  it('07.8 moveKeys applies all moves at once: shift a selection, swap, replace, last move wins', () => {
    const store = golden();
    store.apply(
      setKeys('scr_home', 'intro', [{ target: 'n_gauge', prop: 'opacity', t: 450, v: 0.5 }]),
    );
    const shift = moveKeys(
      'scr_home',
      'intro',
      [0, 450, 900].map((t) => ({ target: 'n_gauge', prop: 'opacity', fromT: t, toT: t + 100 })),
    );
    applyWithUndoCheck(store, shift);
    expect(shift.label).toBe('Move 3 keys');
    expect(keys(store, 'scr_home', 'intro', 'n_gauge', 'opacity')).toEqual([
      { t: 100, v: 0, easing: 'easeOutCubic' },
      { t: 550, v: 0.5 },
      { t: 1000, v: 1 },
    ]);
    // Swap the first and last keys.
    applyWithUndoCheck(
      store,
      moveKeys('scr_home', 'intro', [
        { target: 'n_gauge', prop: 'opacity', fromT: 100, toT: 1000 },
        { target: 'n_gauge', prop: 'opacity', fromT: 1000, toT: 100 },
      ]),
    );
    expect(keys(store, 'scr_home', 'intro', 'n_gauge', 'opacity')).toEqual([
      { t: 100, v: 1 },
      { t: 550, v: 0.5 },
      { t: 1000, v: 0, easing: 'easeOutCubic' },
    ]);
    // A moved key replaces the key at its new time.
    const one = moveKeys('scr_home', 'intro', [
      { target: 'n_gauge', prop: 'opacity', fromT: 550, toT: 100 },
    ]);
    applyWithUndoCheck(store, one);
    expect(one.label).toBe('Move key');
    expect(keys(store, 'scr_home', 'intro', 'n_gauge', 'opacity')).toEqual([
      { t: 100, v: 0.5 },
      { t: 1000, v: 0, easing: 'easeOutCubic' },
    ]);
    // Two moved keys landing on the same time: the later move wins.
    applyWithUndoCheck(
      store,
      moveKeys('scr_home', 'intro', [
        { target: 'n_gauge', prop: 'opacity', fromT: 100, toT: 0 },
        { target: 'n_gauge', prop: 'opacity', fromT: 1000, toT: 0 },
      ]),
    );
    expect(keys(store, 'scr_home', 'intro', 'n_gauge', 'opacity')).toEqual([
      { t: 0, v: 0, easing: 'easeOutCubic' },
    ]);
    expect(() =>
      store.apply(
        moveKeys('scr_home', 'intro', [
          { target: 'n_gauge', prop: 'opacity', fromT: 0, toT: 10 },
          { target: 'n_gauge', prop: 'opacity', fromT: 0, toT: 20 },
        ]),
      ),
    ).toThrow(/moved twice/);
    expect(() =>
      moveKeys('scr_home', 'intro', [{ target: 'n_gauge', prop: 'opacity', fromT: 0, toT: -5 }]),
    ).toThrow(/≥ 0/);
    expect(() =>
      store.apply(
        moveKeys('scr_home', 'intro', [{ target: 'n_gauge', prop: 'opacity', fromT: 7, toT: 8 }]),
      ),
    ).toThrow(/no key at 7 ms/);
  });

  it('07.17 a key drag coalesces into one undo entry', () => {
    const store = golden();
    store.breakCoalescing();
    let t = 900;
    for (const to of [920, 960, 1000]) {
      store.apply(
        moveKeys('scr_home', 'intro', [{ target: 'n_gauge', prop: 'opacity', fromT: t, toT: to }], {
          coalesceKey: 'drag-keys',
        }),
      );
      t = to;
    }
    expect(keys(store, 'scr_home', 'intro', 'n_gauge', 'opacity')?.[1]).toEqual({ t: 1000, v: 1 });
    expect(store.undoLabel()).toBe('Move key');
    store.undo();
    expect(keys(store, 'scr_home', 'intro', 'n_gauge', 'opacity')).toEqual(INTRO_KEYS);
    expect(store.canUndo()).toBe(false);
  });

  it('07.8 removeKeys; removing a track’s last key removes the track', () => {
    const store = golden();
    store.apply(setKeys('scr_home', 'intro', [{ target: 'n_clock', prop: 'opacity', t: 0, v: 1 }]));
    const cmd = removeKeys('scr_home', 'intro', [
      { target: 'n_gauge', prop: 'opacity', t: 0 },
      { target: 'n_clock', prop: 'opacity', t: 0 },
    ]);
    applyWithUndoCheck(store, cmd);
    expect(cmd.label).toBe('Delete 2 keys');
    expect(tracks(store, 'scr_home', 'intro')).toEqual([
      { target: 'n_gauge', prop: 'opacity', keys: [{ t: 900, v: 1 }] },
    ]);
    const last = removeKeys('scr_home', 'intro', [{ target: 'n_gauge', prop: 'opacity', t: 900 }]);
    applyWithUndoCheck(store, last);
    expect(last.label).toBe('Delete key');
    expect(tracks(store, 'scr_home', 'intro')).toEqual([]);
    expect(errors(store)).toEqual([]);
    expect(() =>
      store.apply(
        removeKeys('scr_home', 'intro', [{ target: 'n_gauge', prop: 'opacity', t: 900 }]),
      ),
    ).toThrow(/No opacity track/);
  });

  it('07.8 a track a file had out of order is sorted when a command touches it', () => {
    const store = golden();
    store.apply(
      setDocField('scr_home', '/animations/0/tracks/0/keys', [
        { t: 900, v: 1 },
        { t: 0, v: 0 },
      ]),
    );
    applyWithUndoCheck(
      store,
      setKeys('scr_home', 'intro', [{ target: 'n_gauge', prop: 'opacity', t: 450, v: 0.5 }]),
    );
    expect(keys(store, 'scr_home', 'intro', 'n_gauge', 'opacity')?.map((k) => k['t'])).toEqual([
      0, 450, 900,
    ]);
  });
});

describe('07.8 auto-key', () => {
  it('07.8 records setProps-shaped edits as keys at the playhead, keeping an existing easing', () => {
    const store = golden();
    const cmd = recordAnimationKeys('scr_home', 'intro', 0, [
      { nodeId: 'n_gauge', prop: 'opacity', value: 0.2 },
      { nodeId: 'n_clock', prop: 'x', value: 120 },
    ]);
    applyWithUndoCheck(store, cmd);
    expect(cmd.label).toBe('Change props in animation intro');
    expect(keys(store, 'scr_home', 'intro', 'n_gauge', 'opacity')).toEqual([
      { t: 0, v: 0.2, easing: 'easeOutCubic' },
      { t: 900, v: 1 },
    ]);
    expect(keys(store, 'scr_home', 'intro', 'n_clock', 'x')).toEqual([{ t: 0, v: 120 }]);
    // The authored values are untouched.
    expect(at(store, 'scr_home', ['root', 'children', 1, 'props', 'x'])).not.toBe(120);
    const mid = recordAnimationKeys('scr_home', 'intro', 450, [
      { nodeId: 'n_gauge', prop: 'opacity', value: 0.6 },
    ]);
    applyWithUndoCheck(store, mid);
    expect(mid.label).toBe('Change opacity in animation intro');
    expect(keys(store, 'scr_home', 'intro', 'n_gauge', 'opacity')?.[1]).toEqual({ t: 450, v: 0.6 });
    // A reset (`undefined`) removes the key at the playhead; the last key takes its track.
    const reset = recordAnimationKeys('scr_home', 'intro', 0, [
      { nodeId: 'n_clock', prop: 'x', value: undefined },
      { nodeId: 'n_gauge', prop: 'opacity', value: undefined },
      { nodeId: 'n_gear', prop: 'x', value: undefined },
    ]);
    applyWithUndoCheck(store, reset);
    expect(keys(store, 'scr_home', 'intro', 'n_clock', 'x')).toBeUndefined();
    expect(keys(store, 'scr_home', 'intro', 'n_gauge', 'opacity')?.map((k) => k['t'])).toEqual([
      450, 900,
    ]);
    expect(errors(store)).toEqual([]);
    expect(() => recordAnimationKeys('scr_home', 'intro', -1, [])).toThrow(/≥ 0/);
    // Params of an instance are not props: they cannot be animated (route them elsewhere).
    expect(() =>
      store.apply(
        recordAnimationKeys('scr_home', 'intro', 0, [
          { nodeId: 'n_themeBtn', prop: 'variant', value: 'primary' },
        ]),
      ),
    ).toThrow(/"variant" is a param of themeButton/);
    applyWithUndoCheck(
      store,
      recordAnimationKeys('scr_home', 'intro', 0, [
        { nodeId: 'n_themeBtn', prop: 'opacity', value: 0 },
      ]),
    );
    expect(() =>
      store.apply(
        recordAnimationKeys('scr_home', 'intro', 0, [{ nodeId: 'n_nope', prop: 'x', value: 1 }]),
      ),
    ).toThrow(/No node/);
  });

  it('07.17 a recorded drag coalesces into one undo entry', () => {
    const store = golden();
    store.breakCoalescing();
    for (const x of [650, 680, 700])
      store.apply(
        recordAnimationKeys(
          'scr_home',
          'intro',
          300,
          [{ nodeId: 'n_gauge', prop: 'x', value: x }],
          {
            coalesceKey: 'drag:n_gauge',
          },
        ),
      );
    expect(keys(store, 'scr_home', 'intro', 'n_gauge', 'x')).toEqual([{ t: 300, v: 700 }]);
    store.undo();
    expect(keys(store, 'scr_home', 'intro', 'n_gauge', 'x')).toBeUndefined();
    expect(store.canUndo()).toBe(false);
  });
});

describe('03.5 node removal and animation tracks', () => {
  function withTracks(): Store {
    const store = golden();
    store.apply(
      setKeys('scr_home', 'intro', [
        { target: 'n_valueArc', prop: 'endAngle', t: 0, v: -135 },
        { target: 'n_clock', prop: 'opacity', t: 0, v: 0 },
      ]),
    );
    store.apply(addAnimation('scr_home', 'blink'));
    store.apply(
      setKeys('scr_home', 'blink', [{ target: 'n_valueArc', prop: 'opacity', t: 0, v: 1 }]),
    );
    store.breakCoalescing();
    return store;
  }
  const targets = (store: Store, name: string): unknown[] =>
    tracks(store, 'scr_home', name).map((t) => `${String(t['target'])}.${String(t['prop'])}`);

  it('03.5 deleting nodes removes the tracks of the whole subtree in the same undo entry', () => {
    const store = withTracks();
    const cmd = removeNodes('scr_home', ['n_gauge']);
    applyWithUndoCheck(store, cmd);
    expect(targets(store, 'intro')).toEqual(['n_clock.opacity']);
    expect(targets(store, 'blink')).toEqual([]);
    expect(errors(store).filter((e) => e.includes('/animations/'))).toEqual([]);
    store.undo();
    expect(targets(store, 'intro')).toEqual([
      'n_gauge.opacity',
      'n_valueArc.endAngle',
      'n_clock.opacity',
    ]);
    expect(targets(store, 'blink')).toEqual(['n_valueArc.opacity']);
  });

  it('03.5 ungrouping removes the group’s own tracks; its children keep theirs', () => {
    const store = withTracks();
    applyWithUndoCheck(store, ungroupNodes('scr_home', ['n_gauge']));
    expect(targets(store, 'intro')).toEqual(['n_valueArc.endAngle', 'n_clock.opacity']);
    expect(targets(store, 'blink')).toEqual(['n_valueArc.opacity']);
    expect(errors(store)).toEqual([]);
  });

  it('03.5 duplicating nodes does not copy their tracks', () => {
    const store = withTracks();
    applyWithUndoCheck(store, duplicateNodes('scr_home', ['n_gauge'], { rng: createSeededRng(1) }));
    expect(targets(store, 'intro')).toEqual([
      'n_gauge.opacity',
      'n_valueArc.endAngle',
      'n_clock.opacity',
    ]);
    expect(targets(store, 'blink')).toEqual(['n_valueArc.opacity']);
  });
});

describe('07.7 / 07.8 pickers', () => {
  it('07.7 animation names of a document or of the document a target places', () => {
    const store = fixture();
    expect(animationNamesOf(store, 'scr_home')).toEqual(['intro']);
    expect(animationNamesOf(store, 'scr_shell', 'n_tabHome')).toEqual(['press']);
    expect(animationNamesOf(store, 'scr_vehicle', 'n_vp')).toEqual(['spin']);
    expect(animationNamesOf(store, 'scr_shell', 'n_pages')).toEqual([]);
    expect(animationNamesOf(store, 'scr_nope')).toEqual([]);
  });

  it('07.7 filter choices: animationEnd animations, groups, states, timers', () => {
    const store = fixture();
    store.apply(addAnimation('scr_home', 'outro'));
    store.apply(
      addTrigger('scr_home', null, {
        on: 'keyDown',
        key: 't',
        do: [
          { action: 'startTimer', name: 'tick', delayMs: 100 },
          { action: 'startTimer', name: 'tick', delayMs: 200 },
          { action: 'startTimer', name: { $bind: "'x'" }, delayMs: 1 },
        ],
      }),
    );
    expect(triggerFilterChoices(store, 'scr_home', 'animation')).toEqual(['intro', 'outro']);
    expect(triggerFilterChoices(store, 'scr_home', 'group')).toEqual(['speedMode']);
    expect(triggerFilterChoices(store, 'scr_home', 'state')).toEqual(['normal', 'warning']);
    expect(triggerFilterChoices(store, 'scr_home', 'state', { group: 'nope' })).toEqual([]);
    expect(triggerFilterChoices(store, 'scr_home', 'timer')).toEqual(['tick']);
    expect(triggerFilterChoices(store, 'scr_home', 'path')).toEqual([]);
    expect(triggerFilterChoices(store, 'ds_vehicle01', 'animation')).toEqual([]);
  });
});
