import { describe, expect, it } from 'vitest';

import { toPointer } from './json';
import { RUNTIME_CHECK_CODES as C, checkRuntimeFeatures } from './runtime-checks';
import type { Doc, DocKind, JsonObject } from './types';

const doc = (kind: DocKind, data: JsonObject): Doc => ({ id: 'x', kind, path: 'x', data });
const summary = (d: Doc): string[] =>
  checkRuntimeFeatures(d).map((p) => `${p.severity} ${p.code} ${toPointer(p.at)}`);

const screen = (children: JsonObject[], extra: JsonObject = {}): Doc =>
  doc('screen', {
    format: 'hmicraft.screen',
    formatVersion: 1,
    id: 'scr_a',
    name: 'A',
    root: { id: 'n_root', type: 'group', name: 'root', children },
    ...extra,
  });

describe('02.3 smoothMs checks', () => {
  it('allows prop and state-override bindings; warns where it has no effect', () => {
    const smooth = { $bind: 'data.v.x', smoothMs: 100 };
    const d = screen(
      [
        { id: 'n_box', type: 'rect', name: 'box', props: { x: smooth, visible: { ...smooth } } },
        {
          id: 'n_card',
          type: 'instance',
          name: 'card',
          component: 'cmp_card',
          params: { level: { ...smooth } },
        },
      ],
      {
        stateGroups: [
          {
            id: 'sg_m',
            name: 'm',
            initial: 'a',
            states: [
              {
                name: 'a',
                overrides: [
                  { target: 'n_box', prop: 'y', value: { ...smooth } },
                  { target: 'n_box', prop: 'visible', value: { ...smooth } },
                  { target: 'n_card', param: 'level', value: { ...smooth } },
                ],
              },
            ],
          },
        ],
        triggers: [
          {
            on: 'created',
            do: [{ action: 'setData', path: 'data.v.x', value: { ...smooth } }],
          },
        ],
      },
    );
    expect(summary(d)).toEqual([
      'warning semantic.smoothNotInterpolable /root/children/0/props/visible/smoothMs',
      'warning semantic.smoothNotInterpolable /stateGroups/0/states/0/overrides/1/value/smoothMs',
      'warning semantic.smoothIgnored /root/children/1/params/level/smoothMs',
      'warning semantic.smoothIgnored /stateGroups/0/states/0/overrides/2/value/smoothMs',
      'warning semantic.smoothIgnored /triggers/0/do/0/value/smoothMs',
    ]);
  });
});

describe('03.3 await checks', () => {
  it('replacing the own screen never resumes; endless loops wait until stopped', () => {
    const d = screen([], {
      animations: [
        { name: 'once', durationMs: 100, tracks: [] },
        { name: 'forever', durationMs: 100, loop: 'loop', tracks: [] },
        { name: 'thrice', durationMs: 100, loop: 'pingpong', repeat: 3, tracks: [] },
      ],
      triggers: [
        {
          on: 'created',
          do: [
            { action: 'navigate', to: 'scr_b', await: true },
            { action: 'navigate', to: 'scr_b', mode: 'replace', await: true },
            { action: 'navigate', to: 'scr_b', mode: 'reset', host: 'root', await: true },
            { action: 'navigate', to: 'scr_b', mode: 'replace', host: 'n_host', await: true },
            { action: 'playAnimation', animation: 'once', await: true },
            { action: 'playAnimation', animation: 'forever', await: true },
            { action: 'playAnimation', animation: 'forever', loop: 'none', await: true },
            { action: 'playAnimation', animation: 'thrice', await: true },
            { action: 'playClip', target: 'n_vp/n_m', clip: 'Spin', loop: 'loop', await: true },
            { action: 'playAnimation', animation: 'forever' },
          ],
        },
      ],
    });
    expect(summary(d)).toEqual([
      `warning ${C.awaitNeverResumes} /triggers/0/do/1/await`,
      `warning ${C.awaitNeverResumes} /triggers/0/do/2/await`,
      `info ${C.awaitUntilStopped} /triggers/0/do/5/await`,
      `info ${C.awaitUntilStopped} /triggers/0/do/8/await`,
    ]);
  });
});

describe('02.11 plural-form checks', () => {
  const strings = (locale: string, table: JsonObject): Doc =>
    doc('strings', { format: 'hmicraft.strings', formatVersion: 1, locale, strings: table });

  it('reports malformed plural blocks and cases the locale never selects', () => {
    const d = strings('en-US', {
      ok: '{n, plural, =0 {none} one {# track} other {# tracks}}',
      bad: '{n, plural, one {# track}}',
      few: '{n, plural, one {#} few {#} other {#}}',
      plain: 'plural of {n}',
    });
    expect(summary(d)).toEqual([
      'error semantic.pluralSyntax /strings/bad',
      'warning semantic.pluralCategory /strings/few',
    ]);
    // Russian uses few and many; a language without rules is not checked for categories.
    expect(
      summary(strings('ru-RU', { x: '{n, plural, one {#} few {#} many {#} other {#}}' })),
    ).toEqual([]);
    expect(summary(strings('xx-YY', { x: '{n, plural, two {#} other {#}}' }))).toEqual([]);
  });
});
