/** P1 accessibility lint (07 § 7.9): text contrast per theme and touch-target size. */
import { describe, expect, it } from 'vitest';

import { setDocField, setProps } from './commands';
import {
  ACCESS_LINT_CODES,
  blendOver,
  contrastRatio,
  parseColor,
  relativeLuminance,
} from './lint-access';
import { LINT_CODES } from './lint';
import { loadProject } from './store';
import { baseProjectFiles, screenFile } from './test-utils';
import type { JsonObject, Problem } from './types';

const TOKENS = {
  format: 'hmicraft.tokens',
  formatVersion: 1,
  tokens: {
    'color.surface': { type: 'color', values: { day: '#FFFFFFFF', night: '#000000FF' } },
    'color.text': { type: 'color', values: { day: '#000000FF', night: '#333333FF' } },
    'color.alias': { type: 'color', value: { $token: 'color.text' } },
    'opacity.dim': { type: 'number', value: 0.5 },
  },
};

const text = (id: string, props: JsonObject = {}, extra: JsonObject = {}): JsonObject => ({
  id,
  type: 'text',
  name: id.slice(2),
  props: { text: 'Hello', ...props },
  ...extra,
});

function screenStore(children: JsonObject[], rootProps: JsonObject = { fill: '#FFFFFFFF' }) {
  const files = baseProjectFiles([
    screenFile({
      format: 'hmicraft.screen',
      formatVersion: 1,
      id: 'scr_home',
      name: 'Home',
      designSize: [1920, 1080],
      root: { id: 'n_root', type: 'group', name: 'root', props: rootProps, children },
    }),
  ]).map((f) => (f.path === 'themes/tokens.json' ? { ...f, text: JSON.stringify(TOKENS) } : f));
  return loadProject(files).store;
}

const contrast = (problems: readonly Problem[]) =>
  problems
    .filter((p) => p.code === ACCESS_LINT_CODES.lowTextContrast)
    .map((p) => `${p.nodeId ?? ''} ${p.path} ${p.message}`);

const lintOf = (store: ReturnType<typeof screenStore>) => contrast(store.validate(['scr_home']));

describe('WCAG color math', () => {
  it('parses #RGB, #RRGGBB and #RRGGBBAA', () => {
    expect(parseColor('#fff')).toEqual({ r: 1, g: 1, b: 1, a: 1 });
    expect(parseColor('#00000080')?.a).toBeCloseTo(128 / 255, 6);
    expect(parseColor('red')).toBeUndefined();
    expect(parseColor('#12345')).toBeUndefined();
  });

  it('computes relative luminance and contrast like WCAG 2', () => {
    const white = parseColor('#FFFFFF')!;
    const black = parseColor('#000000')!;
    expect(relativeLuminance(white)).toBeCloseTo(1, 10);
    expect(relativeLuminance(black)).toBe(0);
    expect(contrastRatio(white, black)).toBeCloseTo(21, 10);
    expect(contrastRatio(black, white)).toBeCloseTo(21, 10);
    // The well-known AA boundary greys on white.
    expect(contrastRatio(parseColor('#767676')!, white)).toBeCloseTo(4.54, 2);
    expect(contrastRatio(parseColor('#777777')!, white)).toBeCloseTo(4.48, 2);
  });

  it('blends a translucent color over an opaque one in sRGB', () => {
    const c = blendOver({ r: 0, g: 0, b: 0, a: 0.5 }, { r: 1, g: 1, b: 1, a: 1 });
    expect(c).toEqual({ r: 0.5, g: 0.5, b: 0.5, a: 1 });
  });
});

describe('lint.lowTextContrast (07 § 7.9)', () => {
  it('is registered among the lint codes', () => {
    expect(LINT_CODES.lowTextContrast).toBe('lint.lowTextContrast');
    expect(LINT_CODES.smallTouchTarget).toBe('lint.smallTouchTarget');
  });

  it('checks literal colors against the root fill, at the 4.5:1 boundary', () => {
    const store = screenStore([
      text('n_ok', { color: '#767676FF' }),
      text('n_low', { color: '#777777FF' }),
    ]);
    expect(lintOf(store)).toEqual([
      'n_low /root/children/1/props/color Text contrast 4.47:1 against its background is below 4.5:1',
    ]);
    const p = store.validate(['scr_home']).find((x) => x.nodeId === 'n_low');
    expect(p?.severity).toBe('warning');
  });

  it('checks every theme, with token aliases and the default text color', () => {
    const store = screenStore(
      [text('n_tok', { color: { $token: 'color.alias' } }), text('n_default')],
      { fill: { $token: 'color.surface' } },
    );
    // Night: #333333 on black; the default #000000 text on black.
    expect(lintOf(store)).toEqual([
      'n_tok /root/children/0/props/color Text contrast 1.66:1 in night against its background is below 4.5:1',
      'n_default /root/children/1 Text contrast 1:1 in night against its background is below 4.5:1',
    ]);
  });

  it('uses the nearest opaque background under the text, not the root', () => {
    const store = screenStore([
      {
        id: 'n_card',
        type: 'rect',
        name: 'card',
        props: { x: 100, y: 100, width: 400, height: 200, fill: '#202020FF' },
      },
      // Origin on the card (hug size): over it.
      text('n_on', { x: 120, y: 120, color: '#FFFFFFFF' }),
      text('n_dark', { x: 120, y: 160, color: '#303030FF' }),
      // Beside the card: over the white root.
      text('n_off', { x: 600, y: 120, color: '#303030FF' }),
      // A full-bleed rect inside a later group covers that group's text.
      {
        id: 'n_panel',
        type: 'group',
        name: 'panel',
        props: { x: 0, y: 400, width: 600, height: 200 },
        children: [
          {
            id: 'n_bg',
            type: 'rect',
            name: 'bg',
            props: { width: 'fill', height: 'fill', fill: '#000000FF' },
          },
          text('n_inpanel', { color: '#111111FF' }),
        ],
      },
    ]);
    expect(lintOf(store).map((l) => l.split(' ')[0])).toEqual(['n_dark', 'n_inpanel']);
  });

  it('blends translucent layers and multiplies opacity down the tree', () => {
    // A 50% black scrim over white gives #808080; white text on it is 4:1.
    const scrim = screenStore([
      {
        id: 'n_scrim',
        type: 'rect',
        name: 'scrim',
        props: { width: 'fill', height: 'fill', fill: '#00000080' },
      },
      text('n_t', { color: '#FFFFFFFF' }),
    ]);
    expect(lintOf(scrim)).toEqual([
      'n_t /root/children/1/props/color Text contrast 4:1 against its background is below 4.5:1',
    ]);
    // Black text in a group at half opacity (a token), on white: blended to #808080.
    const faded = screenStore([
      {
        id: 'n_g',
        type: 'group',
        name: 'g',
        props: { opacity: { $token: 'opacity.dim' } },
        children: [text('n_t', { color: '#000000FF' })],
      },
    ]);
    expect(lintOf(faded)).toEqual([
      'n_t /root/children/0/children/0/props/color Text contrast 3.97:1 against its background is below 4.5:1',
    ]);
    // A group's opacity applies to its own fill and its text alike: no change in contrast.
    const box = screenStore([
      {
        id: 'n_g',
        type: 'group',
        name: 'g',
        props: { opacity: 0.2, fill: '#000000FF', width: 300, height: 100 },
        children: [text('n_t', { color: '#FFFFFFFF' })],
      },
    ]);
    expect(lintOf(box)).toEqual([]);
  });

  it('ignores flow siblings of a stack and checks hidden text not at all', () => {
    const store = screenStore([
      {
        id: 'n_row',
        type: 'group',
        name: 'row',
        props: { layout: 'stack', direction: 'row' },
        children: [
          { id: 'n_chip', type: 'rect', name: 'chip', props: { fill: '#000000FF' } },
          text('n_label', { color: '#EEEEEEFF' }),
        ],
      },
      text('n_hidden', { color: '#FFFFFFFF', visible: false }),
    ]);
    expect(lintOf(store).map((l) => l.split(' ')[0])).toEqual(['n_label']);
  });

  it('reports nothing when the background or color cannot be known statically', () => {
    const store = screenStore(
      [
        text('n_bound', { color: { $bind: "'#FFFFFFFF'" } }),
        { id: 'n_photo', type: 'image', name: 'photo', props: { width: 'fill', height: 'fill' } },
        text('n_onphoto', { color: '#FFFFFFFF' }),
      ],
      {},
    );
    expect(lintOf(store)).toEqual([]);
    // Without any background in the document (a component's text over its host), nothing.
    const bare = screenStore([text('n_t', { color: '#FFFFFFFF' })], {});
    expect(lintOf(bare)).toEqual([]);
    // A rect that may or may not be under the text.
    const maybe = screenStore([
      {
        id: 'n_r',
        type: 'rect',
        name: 'r',
        props: { x: 0, y: 0, width: 50, height: 50, fill: '#000000FF' },
      },
      text('n_t', { x: 40, y: 40, width: 100, height: 30, color: '#FFFFFFFF' }),
    ]);
    expect(lintOf(maybe)).toEqual([]);
  });

  it('follows edits: fixing the color clears the warning', () => {
    const store = screenStore([text('n_t', { color: '#999999FF' })]);
    expect(lintOf(store)).toHaveLength(1);
    store.apply(setProps('scr_home', [{ nodeId: 'n_t', prop: 'color', value: '#595959FF' }]));
    expect(lintOf(store)).toEqual([]);
  });
});

describe('lint.smallTouchTarget (07 § 7.9)', () => {
  const touchStore = () =>
    screenStore([
      {
        id: 'n_small',
        type: 'rect',
        name: 'small',
        props: { width: 40, height: 40 },
        behaviors: { pressable: {} },
      },
      {
        id: 'n_ok',
        type: 'rect',
        name: 'ok',
        props: { width: 48, height: 48 },
        behaviors: { pressable: {} },
      },
      {
        id: 'n_thin',
        type: 'rect',
        name: 'thin',
        props: { width: 200, height: 30 },
        behaviors: { pressable: {} },
      },
      { id: 'n_hug', type: 'group', name: 'hug', behaviors: { pressable: {} } },
      { id: 'n_plain', type: 'rect', name: 'plain', props: { width: 10, height: 10 } },
    ]);
  const touch = (problems: readonly Problem[]) =>
    problems
      .filter((p) => p.code === ACCESS_LINT_CODES.smallTouchTarget)
      .map((p) => `${p.nodeId ?? ''} ${p.path}`);

  it('applies to android and web profiles only, in dp = design px', () => {
    const store = touchStore();
    expect(touch(store.validate(['scr_home']))).toEqual([]); // embedded
    for (const cls of ['android', 'web']) {
      store.apply(setDocField('prj_test', '/deviceProfiles/0/class', cls));
      // A high-density profile: still 48 design px.
      store.apply(setDocField('prj_test', '/deviceProfiles/0/dpr', 2.625));
      const problems = store.validate(['scr_home']);
      expect(touch(problems)).toEqual([
        'n_small /root/children/0/behaviors/pressable',
        'n_thin /root/children/2/behaviors/pressable',
      ]);
      expect(problems.find((p) => p.nodeId === 'n_small')?.message).toBe(
        `Pressable "small" is 40×40, smaller than the 48×48 dp touch target ${cls} profiles need (A)`,
      );
    }
    store.apply(setDocField('prj_test', '/deviceProfiles/0/class', 'desktop'));
    expect(touch(store.validate(['scr_home']))).toEqual([]);
  });
});
