/** 07 § 7.13, 11 § 11.12: the 3D library in a project, through the tool and the menu's function. */
import { LIBRARY_MODELS, LIBRARY_SCENES } from '@hmicraft/std-library';
import { isJsonObject, type JsonObject } from '@hmicraft/model';
import { describe, expect, it } from 'vitest';

import { addLibraryScene } from '../assets/library';
import { setupTools, templateStore, testHost } from './test-host';

const setup = () => {
  const host = testHost(templateStore('cluster'));
  const problems = () => host.store.validate().filter((p) => p.severity !== 'info');
  return { ...setupTools(host), host, problems };
};

/** The node a tool answer offers. */
const nodeIn = (text: string) =>
  JSON.parse(/^Show it with this node: (.*)$/m.exec(text)![1]!) as JsonObject;

describe('add_from_library', () => {
  it('adds the driver assistance scene with a drive that moves it', async () => {
    const { call, host, problems } = setup();
    const before = problems().length;
    const added = await call('add_from_library', { item: 'driver-assistance' });
    expect(added.ok, added.text).toBe(true);
    // One undo step for the models, the scene and the data.
    expect(host.store.undoLabel()).toBe('Claude: Add driver assistance scene');
    expect(host.store.listDocs('scene3d')).toHaveLength(1);
    expect(host.store.listDocs('data').map((d) => d.data['name'])).toEqual(['drive']);
    for (const line of ['- leadZ (number, 34): Metres ahead', '- turn (string, "")'])
      expect(added.text).toContain(line);

    const edit = await call('edit_project', {
      label: 'Show it',
      operations: [{ op: 'add_nodes', doc: 'Home', nodes: [nodeIn(added.text)] }],
    });
    expect(edit.ok, edit.text).toBe(true);
    expect(problems()).toHaveLength(before);
    host.store.undo();
    host.store.undo();
    expect(host.store.listDocs('scene3d')).toHaveLength(0);
    expect(host.store.listDocs('data')).toHaveLength(0);
  });

  it('uses the files again and finds free names', async () => {
    const { host } = setup();
    const first = await addLibraryScene(host.library, 'driver-assistance', { car: 'sport' });
    const second = await addLibraryScene(host.library, 'driver-assistance', { car: 'sport' });
    expect(first.added).toContain('sport');
    expect(second.added).toEqual([]);
    expect(second.ids).toEqual(first.ids);
    expect([first.source, second.source]).toEqual(['drive', 'drive2']);
    const car = await addLibraryScene(host.library, 'car', { car: 'sedan', name: 'My car' });
    expect(car.added).toEqual(['sedan', 'stage']);
    expect(car.source).toBeUndefined();
    expect(host.store.getDoc(car.docId)!.path).toBe('scenes/my-car.scene3d.json');
  });

  it('changes params of the view by set_props', async () => {
    const { call, host, problems } = setup();
    const before = problems().length;
    const { text } = await call('add_from_library', { item: 'car', car: 'sport' });
    const node = { ...nodeIn(text), id: 'n_car' };
    await call('edit_project', {
      label: 'Show it',
      operations: [
        { op: 'add_nodes', doc: 'Home', nodes: [node] },
        { op: 'set_props', doc: 'Home', node: 'n_car', params: { heading: 30, turn: 'both' } },
      ],
    });
    const home = JSON.stringify(host.store.listDocs('screen')[0]!.data);
    expect(home).toContain('"params":{"heading":30,"turn":"both"}');
    expect(problems()).toHaveLength(before);
  });

  it('adds one model, and refuses what does not fit', async () => {
    const { call, host } = setup();
    const added = await call('add_from_library', { item: 'truck' });
    expect(added.text).toMatch(/^Imported: ast_/);
    expect(added.text).toContain('"kind":"model"');
    expect((await call('add_from_library', { item: 'truck' })).text).toContain('has it already');
    expect(host.store.listDocs('asset').filter((d) => d.path.includes('truck'))).toHaveLength(1);
    for (const args of [{ item: 'truck', car: 'suv' }, { item: 'tank' }, {}])
      expect((await call('add_from_library', args)).ok).toBe(false);
  });
});

describe('the library', () => {
  it.each(LIBRARY_SCENES.map((s) => [s.id, s] as const))(
    '%s: every param is used and explained',
    (_id, scene) => {
      const ids = Object.fromEntries(Object.keys(LIBRARY_MODELS).map((k) => [k, `ast_${k}`]));
      const root = JSON.stringify(scene.build(ids as never, 'suv')['root']);
      for (const [name, p] of Object.entries(scene.params)) {
        expect(root, name).toMatch(new RegExp(`param\\.${name}\\b`));
        expect(isJsonObject(p) && String(p['description']).length, name).toBeGreaterThan(5);
      }
      for (const name of Object.keys(scene.demo?.params('drive') ?? {}))
        expect(scene.params).toHaveProperty(name);
    },
  );
});
