import { describe, expect, it } from 'vitest';
import { setDocField } from './commands';
import { loadProject } from './store';
import { goldenDemoFiles } from './test-utils';

const summary = (
  problems: readonly {
    severity: string;
    code: string;
    file?: string;
    path: string;
    message: string;
  }[],
): string[] => problems.map((p) => `${p.severity} ${p.code} ${p.file ?? ''}${p.path} ${p.message}`);

describe('10.2 golden demo sample', () => {
  it('10.2 loads with no problems at all', () => {
    const { store, problems } = loadProject(goldenDemoFiles());
    expect(problems).toEqual([]);
    expect(summary(store.validate())).toEqual([]);
  });

  it('10.2 has no problems in both themes and both locales (M2 exit criterion)', () => {
    const { store } = loadProject(goldenDemoFiles());
    for (const theme of ['day', 'night']) {
      for (const locale of ['en-US', 'de-DE']) {
        store.apply(setDocField('prj_drive', '/defaultTheme', theme));
        store.apply(setDocField('prj_drive', '/defaultLocale', locale));
        expect(summary(store.validate()), `${theme} ${locale}`).toEqual([]);
      }
    }
  });
});
