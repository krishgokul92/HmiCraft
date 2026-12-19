/** P1 animation layers (03 § 3.5) and motion guides (02 § 2.6.1): commands, checks, references. */
import { describe, expect, it } from 'vitest';

import {
  addAnimation,
  addAnimationLayer,
  addTrack,
  animationLayerNames,
  moveAnimationLayer,
  removeAnimationLayer,
  renameAnimationLayer,
  setAnimationLayer,
  setAnimationSettings,
} from './animation-commands';
import { duplicateNodes, removeNodes } from './commands';
import { renameDataField } from './data-commands';
import { createSeededRng } from './ids';
import { quickFixes } from './quick-fixes';
import { loadProject, type Store } from './store';
import { applyWithUndoCheck, baseProjectFiles, screenFile } from './test-utils';
import type { JsonObject } from './types';

function project(children: JsonObject[], more: JsonObject = {}): Store {
  return loadProject([
    ...baseProjectFiles([
      screenFile({
        format: 'hmicraft.screen',
        formatVersion: 1,
        id: 'scr_home',
        name: 'Home',
        root: { id: 'n_root', type: 'group', name: 'root', children },
        ...more,
      }),
      {
        path: 'data/car.data.json',
        text: JSON.stringify({
          format: 'hmicraft.data',
          formatVersion: 1,
          id: 'ds_car',
          name: 'car',
          fields: { sport: { kind: 'value', type: 'number', value: 0 } },
        }),
      },
    ]),
  ]).store;
}
const home = (s: Store): JsonObject => s.getDoc('scr_home')?.data ?? {};
const found = (s: Store): string[] =>
  s
    .validate(['scr_home'])
    .filter((p) => p.severity !== 'info' || p.code.startsWith('anim.'))
    .map((p) => `${p.severity} ${p.code} ${p.path}`);
const box = (id: string, props: JsonObject = {}): JsonObject => ({
  id,
  type: 'rect',
  name: id.slice(2),
  props,
});

describe('03.5 animation layer commands', () => {
  it('adds, changes, moves, renames and removes layers; defaults are not stored', () => {
    const s = project([box('n_a')]);
    applyWithUndoCheck(s, addAnimationLayer('scr_home', 'low', { blend: 'override', weight: 1 }));
    applyWithUndoCheck(s, addAnimationLayer('scr_home', 'high', { blend: 'add', weight: 0.5 }));
    expect(home(s)['animationLayers']).toEqual([
      { name: 'low' },
      { name: 'high', blend: 'add', weight: 0.5 },
    ]);
    applyWithUndoCheck(s, addAnimation('scr_home', 'go', { layer: 'low', fadeInMs: 200 }));
    applyWithUndoCheck(s, setAnimationSettings('scr_home', 'go', { fadeInMs: 0, fadeOutMs: 80 }));
    expect(home(s)['animations']).toEqual([
      { name: 'go', durationMs: 1000, layer: 'low', fadeOutMs: 80, tracks: [] },
    ]);
    applyWithUndoCheck(
      s,
      setAnimationLayer('scr_home', 'low', { weight: { $bind: 'data.car.sport' } }),
    );
    applyWithUndoCheck(s, setAnimationLayer('scr_home', 'high', { blend: undefined, weight: 1 }));
    applyWithUndoCheck(s, moveAnimationLayer('scr_home', 'low', 5));
    expect(animationLayerNames(s.snapshot(), 'scr_home')).toEqual(['high', 'low']);
    applyWithUndoCheck(s, renameAnimationLayer('scr_home', 'low', 'sport'));
    expect(home(s)['animationLayers']).toEqual([
      { name: 'high' },
      { name: 'sport', weight: { $bind: 'data.car.sport' } },
    ]);
    expect((home(s)['animations'] as JsonObject[])[0]?.['layer']).toBe('sport');
    applyWithUndoCheck(s, removeAnimationLayer('scr_home', 'sport'));
    applyWithUndoCheck(s, removeAnimationLayer('scr_home', 'high'));
    expect(home(s)['animationLayers']).toBeUndefined();
    expect((home(s)['animations'] as JsonObject[])[0]).not.toHaveProperty('layer');
  });

  it('refuses bad values and names', () => {
    const s = project([]);
    s.apply(addAnimationLayer('scr_home', 'a'));
    s.apply(addAnimationLayer('scr_home', 'b'));
    expect(() => addAnimationLayer('scr_home', '')).toThrow('non-empty name');
    expect(() => s.apply(addAnimationLayer('scr_home', 'a'))).toThrow('already exists');
    expect(() => s.apply(renameAnimationLayer('scr_home', 'a', 'b'))).toThrow('already exists');
    expect(() => s.apply(removeAnimationLayer('scr_home', 'x'))).toThrow('No animation layer');
    expect(() => setAnimationLayer('scr_home', 'a', { weight: 2 })).toThrow('0 to 1');
    expect(() => addAnimation('scr_home', 'x', { fadeInMs: -1 })).toThrow('≥ 0');
  });

  it('a renamed data field is followed by a layer weight', () => {
    const s = project([], {
      animationLayers: [{ name: 'a', weight: { $bind: 'data.car.sport' } }],
    });
    s.apply(renameDataField('ds_car', 'sport', 'mode'));
    expect(home(s)['animationLayers']).toEqual([{ name: 'a', weight: { $bind: 'data.car.mode' } }]);
  });
});

describe('07.9 animation layer checks', () => {
  it('reports unknown and unused layers, tracks that cannot be added, and bad weights', () => {
    const s = project([box('n_a')], {
      animationLayers: [
        { name: 'shake', blend: 'add' },
        { name: 'idle' },
        { name: 'wrong', weight: { $bind: 'data.car.nope' } },
      ],
    });
    s.apply(addAnimation('scr_home', 'lost', { layer: 'gone' }));
    s.apply(addAnimation('scr_home', 'bump', { layer: 'shake' }));
    for (const [prop, v] of [
      ['x', 0],
      ['fill', '#FF0000FF'],
    ] as const)
      s.apply(addTrack('scr_home', 'bump', { target: 'n_a', prop, keys: [{ t: 0, v }] }));
    expect(found(s).sort()).toEqual([
      'error anim.unknownLayer /animations/0/layer',
      'info anim.addReplaces /animations/1/tracks/1',
      'info anim.unusedLayer /animationLayers/1',
      'info anim.unusedLayer /animationLayers/2',
      expect.stringMatching(/^(error|warning) expr\.\w+ \/animationLayers\/2\/weight/),
    ]);
  });

  it('smoothMs on a weight is fine', () => {
    const s = project([], {
      animationLayers: [{ name: 'a', weight: { $bind: 'data.car.sport', smoothMs: 200 } }],
    });
    expect(found(s)).toEqual(['info anim.unusedLayer /animationLayers/0']);
  });

  it('reports two layers of one name', () => {
    const s = project([], { animationLayers: [{ name: 'a' }, { name: 'a' }] });
    expect(found(s)).toContain('error semantic.duplicateName /animationLayers/1/name');
  });
});

describe('02.6.1 motion guides', () => {
  const line = (id = 'n_line', props: JsonObject = {}): JsonObject => ({
    id,
    type: 'path',
    name: id.slice(2),
    props: { d: 'M0 0 H100', ...props },
  });

  it('checks the guide: a node of the document, of a type with an outline', () => {
    const s = project([
      line(),
      { id: 'n_txt', type: 'text', name: 'txt', props: { text: 'x' } },
      box('n_ok', { guide: 'n_line', guideProgress: 0.5 }),
      box('n_gone', { guide: 'n_x' }),
      box('n_bad', { guide: 'n_txt' }),
    ]);
    expect(found(s)).toEqual([
      'error ref.unknownNode /root/children/3/props/guide',
      'error ref.wrongNodeType /root/children/4/props/guide',
    ]);
  });

  it('warns about a hidden guide and one that moves with its follower', () => {
    const s = project([
      line('n_hidden', { visible: false }),
      box('n_a', { guide: 'n_hidden' }),
      { id: 'n_g', type: 'group', name: 'g', props: { guide: 'n_in' }, children: [line('n_in')] },
      box('n_c', { guide: 'n_d' }),
      box('n_d', { guide: 'n_c' }),
      box('n_e', { guide: 'n_d' }),
    ]);
    expect(found(s)).toEqual([
      'warning lint.guideHidden /root/children/1/props/guide',
      'warning lint.guideCycle /root/children/2/props/guide',
      'warning lint.guideCycle /root/children/3/props/guide',
      'warning lint.guideCycle /root/children/4/props/guide',
    ]);
  });

  it('a copied guide and follower belong together; a follower copied alone keeps its guide', () => {
    const s = project([
      {
        id: 'n_g',
        type: 'group',
        name: 'g',
        children: [line(), box('n_dot', { guide: 'n_line' })],
      },
    ]);
    s.apply(duplicateNodes('scr_home', ['n_g'], { rng: createSeededRng(1) }));
    s.apply(duplicateNodes('scr_home', ['n_dot'], { rng: createSeededRng(2) }));
    const root = home(s)['root'] as { children: { children: JsonObject[] }[] };
    const [first, copy] = root.children;
    const guideOf = (n: JsonObject | undefined): unknown => (n?.['props'] as JsonObject)['guide'];
    expect(guideOf(copy?.children[1])).toBe(copy?.children[0]?.['id']);
    expect(copy?.children[0]?.['id']).not.toBe('n_line');
    expect(first?.children.map((c) => c['id'])).toHaveLength(3);
    expect(guideOf(first?.children[2])).toBe('n_line');
    expect(found(s)).toEqual([]);
  });

  it('deleting a guide sends its followers back to their own place, in one undo step', () => {
    const s = project([line(), box('n_dot', { x: 5, guide: 'n_line', guideProgress: 0.5 })]);
    applyWithUndoCheck(s, removeNodes('scr_home', ['n_line']));
    const root = home(s)['root'] as { children: JsonObject[] };
    expect(root.children[0]?.['props']).toEqual({ x: 5, guideProgress: 0.5 });
    expect(found(s)).toEqual([]);
  });

  it('07.9 quick fixes: remove a bad guide, add a missing layer', () => {
    const s = project([box('n_a', { guide: 'n_x' })]);
    s.apply(addAnimation('scr_home', 'go', { layer: 'top' }));
    for (const title of ['Remove guide', 'Add animation layer top']) {
      const fix = s
        .validate()
        .flatMap((p) => quickFixes(s, p))
        .find((f) => f.title === title);
      applyWithUndoCheck(s, fix!.command!);
    }
    expect(found(s)).toEqual([]);
  });
});
