/** P1 2D lint (07 § 7.9): path data, ignored virtualization, missing fallback fonts. */
import { describe, expect, it } from 'vitest';

import { LINT_CODES } from './lint';
import { LINT_2D_CODES } from './lint-2d';
import { loadProject } from './store';
import { baseProjectFiles, screenFile } from './test-utils';
import type { JsonObject, Problem } from './types';

function storeWith(
  children: JsonObject[],
  settings?: JsonObject,
  extra: { path: string; text: string }[] = [],
) {
  const files = baseProjectFiles([
    screenFile({
      format: 'hmicraft.screen',
      formatVersion: 1,
      id: 'scr_home',
      name: 'Home',
      root: { id: 'n_root', type: 'group', name: 'root', children },
    }),
    ...extra,
  ]).map((f) => {
    if (f.path !== 'project.hmc.json' || settings === undefined) return f;
    return { ...f, text: JSON.stringify({ ...(JSON.parse(f.text) as JsonObject), settings }) };
  });
  return loadProject(files).store;
}

const codes = (problems: readonly Problem[], code: string) =>
  problems.filter((p) => p.code === code).map((p) => `${p.docId} ${p.path} ${p.message}`);

describe('07.9 P1 2D lint', () => {
  it('exports its codes with the other lint codes', () => {
    expect(LINT_CODES.pathData).toBe(LINT_2D_CODES.pathData);
  });

  it('02.6.7 reports path data errors', () => {
    const store = storeWith([
      { id: 'n_ok', type: 'path', name: 'ok', props: { d: 'M0 0 L10 10 Z' } },
      { id: 'n_bad', type: 'path', name: 'bad', props: { d: 'M0 0 L10' } },
    ]);
    expect(codes(store.validate(['scr_home']), LINT_2D_CODES.pathData)).toEqual([
      'scr_home /root/children/1/props/d Path data has an error at character 9 (L needs 2 numbers); the path is drawn up to it',
    ]);
  });

  it('02.6.11 reports virtualize where it has no effect', () => {
    const rep = (id: string, props: JsonObject): JsonObject => ({
      id,
      type: 'repeater',
      name: id.slice(2),
      template: 'cmp_row',
      props: { virtualize: true, ...props },
    });
    const store = storeWith([
      rep('n_a', {}),
      rep('n_b', { layout: 'absolute' }),
      rep('n_c', { wrap: true }),
    ]);
    const found = codes(store.validate(['scr_home']), LINT_2D_CODES.virtualizeIgnored);
    expect(found.map((f) => f.split(' ')[1])).toEqual([
      '/root/children/1/props/virtualize',
      '/root/children/2/props/virtualize',
    ]);
  });

  it('02.11 reports fallback fonts that are not font assets', () => {
    const font = {
      path: 'assets/fonts/NotoSansJP.ttf.meta.json',
      text: JSON.stringify({
        format: 'hmicraft.asset',
        formatVersion: 1,
        id: 'ast_noto',
        kind: 'font',
        family: 'Noto Sans JP',
      }),
    };
    const store = storeWith([], { fontFallback: { 'ja-JP': ['Noto Sans JP', 'Noto Emoji'] } }, [
      font,
    ]);
    expect(codes(store.validate(), LINT_2D_CODES.fontFallbackMissing)).toEqual([
      'prj_test /settings/fontFallback/ja-JP/1 Fallback font "Noto Emoji" for ja-JP is not a font asset of the project; it is only used where the system has it',
    ]);
  });
});
