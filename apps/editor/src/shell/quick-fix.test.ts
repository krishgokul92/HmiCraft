import { describe, expect, it } from 'vitest';

import { DRIVE_DEMO_FILES, DRIVE_DEMO_ROOT } from '../platform/drive-demo';
import * as M from './model-commands';

function demoStore() {
  const files = Object.entries(DRIVE_DEMO_FILES).map(([path, text]) => ({
    path: path.slice(DRIVE_DEMO_ROOT.length + 1),
    text,
  }));
  return M.modelApi.loadProject(files).store;
}

describe('07.9 quick fixes that take input', () => {
  it('renames a duplicate to the given name, or a free one when blank', () => {
    const store = demoStore();
    store.apply(M.setDocField('scr_settings', '/root/children/2/name', 'title', 'dup'));
    const problem = store.validate().find((p) => p.code === 'semantic.duplicateNodeName')!;
    const fix = M.quickFixFor(store, problem)!;
    expect(fix).toMatchObject({ label: 'Rename duplicate', needsInput: 'name' });
    expect(fix.run('2bad')).toBe(false);
    expect(fix.run('resetButton')).toBe(true);
    const root = store.getDoc('scr_settings')!.data.root as { children: { name: string }[] };
    expect(root.children[2]!.name).toBe('resetButton');
    expect(store.validate().filter((p) => p.code === 'semantic.duplicateNodeName')).toEqual([]);
  });

  it('offers only assets of a fitting kind for re-linking', () => {
    const store = demoStore();
    store.apply(
      M.insertNode('scr_settings', 'n_root', 0, {
        id: 'n_pic',
        type: 'image',
        name: 'pic',
        props: { source: 'ast_gone' },
      }),
    );
    const problem = store
      .validate()
      .find((p) => p.code === 'ref.unknownAsset' && p.docId === 'scr_settings')!;
    const fix = M.quickFixFor(store, problem)!;
    expect(fix.needsInput).toBe('asset');
    // The demo has a font but no image: nothing fits, so the panel disables the button.
    expect(fix.choices).toEqual([]);
    expect(fix.run('ast_stdInter')).toBe(false);
  });
});
