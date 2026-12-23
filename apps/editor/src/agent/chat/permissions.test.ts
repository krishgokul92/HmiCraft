import { quickFixes, setDocField } from '@hmicraft/model';
import { describe, expect, it } from 'vitest';

import { testHost } from '../test-host';
import { TOOLS } from '../tools';
import { DEFAULT_PERMISSIONS, decide, needsOf, type Need } from './permissions';

const host = testHost();
const ids = (tool: string, args: Record<string, unknown>) =>
  needsOf(host, tool, args).map((n) => n.id);
const edit = (...operations: object[]) => ({ label: 'Edit', operations });

describe('11.7.5 what a call needs', () => {
  it.each<[string, Record<string, unknown>, string[]]>([
    ['save_project', {}, ['save']],
    ['remember', { about: 'project', note: 'Always blue' }, ['memory']],
    ['undo', {}, ['change']],
    ['import_asset', { name: 'mark.svg', text: '<svg/>' }, ['import']],
    ['import_svg', { doc: 'Home', name: 'mark.svg', text: '<svg/>' }, ['change', 'import']],
    ['make_picture', { as: 'Glow' }, ['change']],
    ['make_picture', { as: 'Glow', preview: true }, []],
    ['picture_from_reference', { file: 'a.png' }, ['change']],
    ['add_from_library', { item: 'suv' }, ['import']],
    ['add_from_library', { item: 'car' }, ['change', 'import']],
    ['add_from_library', { item: 'driver-assistance' }, ['change', 'data', 'import']],
    ['add_from_library', { item: 'driver-assistance', demo: false }, ['change', 'import']],
    ['edit_project', edit({ op: 'delete_document', doc: 'media' }), ['delete', 'data']],
    ['edit_project', edit({ op: 'delete_document', doc: 'Settings' }), ['delete']],
    ['edit_project', edit({ op: 'create_document', kind: 'data', name: 'trip' }), ['data']],
    ['edit_project', edit({ op: 'create_document', kind: 'screen', name: 'Trip' }), ['change']],
    [
      'edit_project',
      edit({ op: 'remove', doc: 'Car', path: '/root/children/0' }),
      ['change', 'delete'],
    ],
    // The same as it is.
    ['edit_project', edit({ op: 'set', doc: 'media', path: '/name', value: 'media' }), []],
  ])('%s %j', (tool, args, needs) => {
    expect(ids(tool, args)).toEqual(needs);
  });

  it('knows every tool that changes something', () => {
    // A new one needs a line above; without one it counts as a change of the project.
    expect(TOOLS.flatMap((t) => (t.edits === true ? [t.name] : [])).sort()).toEqual([
      'add_from_library',
      'edit_project',
      'fix_problem',
      'import_asset',
      'import_svg',
      'make_picture',
      'picture_from_reference',
      'remember',
      'save_project',
      'undo',
    ]);
  });

  it('looks at what a quick fix does', () => {
    const mine = testHost();
    const home = mine.store.listDocs('screen').find((d) => d.data['name'] === 'Home')!;
    mine.store.apply(setDocField(home.id, '/root/children/0/props/text', { $t: 'a.b' }));
    const problems = mine.store.validate();
    const fixable = problems.findIndex((p) => quickFixes(mine.store, p).some((f) => f.command));
    const { code } = problems[fixable]!;
    const before = mine.store.history().applied;
    const [need, ...more] = needsOf(mine, 'fix_problem', { number: fixable + 1, code });
    expect(need).toEqual({ id: 'change', items: ['Create missing translation key'] });
    expect(more).toEqual([]);
    expect(needsOf(mine, 'fix_problem', { number: fixable + 1, code: 'old' })).toEqual([]);
    expect(mine.store.history().applied).toBe(before);
  });

  it('names everything on the card once, and says how much more there is', () => {
    const many: Need = { id: 'delete', items: Array.from({ length: 20 }, (_, i) => `n${i}`) };
    const both: Need[] = [many, { id: 'data', items: ['n1'] }];
    const asked = decide(both, { ...DEFAULT_PERMISSIONS, data: 'ask' }, new Set());
    expect(asked).toMatchObject({
      do: 'ask',
      approval: { title: 'Claude wants to delete and change data', ids: ['delete', 'data'] },
    });
    const items = asked.do === 'ask' ? asked.approval.items : [];
    expect(items).toHaveLength(13);
    expect(items.at(-1)).toBe('and 8 more');
    expect(decide(both, DEFAULT_PERMISSIONS, new Set(['delete']))).toEqual({ do: 'run' });
    expect(decide([], DEFAULT_PERMISSIONS, new Set())).toEqual({ do: 'run' });
  });
});
