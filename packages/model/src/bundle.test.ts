import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildBundle } from './bundle';
import { sha256Hex } from './sha256';
import { loadProject } from './store';
import { fixtureProjectFiles } from './test-utils';
import { schemaValidator } from './validate';

describe('04.8 player bundle', () => {
  const { store } = loadProject(fixtureProjectFiles());

  it('04.8 bundles the project, the documents and the assets, and validates against the bundle schema', () => {
    const bundle = buildBundle(store, { assetUrl: (d) => `blob:${d.path}` });
    expect(schemaValidator().validate(bundle)).toEqual([]);
    expect(bundle.project.id).toBe('prj_Fixture01');
    expect(
      bundle.documents.map((d) => ('id' in d ? d.id : 'locale' in d ? d.locale : d.format)),
    ).toEqual(['cmp_button', 'ds_vehicle', 'de-DE', 's3d_car', 'scr_home', 'hmicraft.tokens']);
    expect(bundle.assets.map((a) => [a.id, a.kind, a.url])).toEqual([
      ['ast_carGlb', 'model', 'blob:assets/car.glb.meta.json'],
      ['ast_inter', 'font', 'blob:assets/inter.ttf.meta.json'],
      ['ast_logo', 'image', 'blob:assets/logo.png.meta.json'],
      ['ast_studio', 'environment', 'blob:assets/studio.hdr.meta.json'],
      ['ast_tripCsv', 'data', 'blob:assets/trip.csv.meta.json'],
    ]);
    for (const a of bundle.assets) expect(a.hash).toMatch(/^sha256:[0-9a-f]{64}$/);
    // Deterministic, and the stand-in hash follows the URL.
    expect(buildBundle(store, { assetUrl: (d) => `blob:${d.path}` })).toEqual(bundle);
    expect(buildBundle(store, { assetUrl: () => 'other' }).assets[0]?.hash).not.toBe(
      bundle.assets[0]?.hash,
    );
  });

  it('04.8 leaves out what is the editor’s own: the in-vehicle view, the client demo', () => {
    const files = fixtureProjectFiles().map((f) => {
      if (f.path !== 'project.hmc.json') return f;
      const project = JSON.parse(f.text) as { settings?: Record<string, unknown> };
      const settings = { ...project.settings, randomSeed: 3, vehicleView: { vehicle: 'sedan' } };
      Object.assign(settings, { clientDemo: { groups: [] } });
      return { ...f, text: JSON.stringify({ ...project, settings }) };
    });
    const { project } = buildBundle(loadProject(files).store, { assetUrl: () => 'x' });
    expect(project.settings?.randomSeed).toBe(3);
    expect(Object.keys(project.settings ?? {})).not.toContain('vehicleView');
    expect(Object.keys(project.settings ?? {})).not.toContain('clientDemo');
  });

  it('04.8 uses the host’s asset hash when given', () => {
    const hash = `sha256:${'a'.repeat(64)}`;
    const bundle = buildBundle(store, { assetUrl: () => 'x', assetHash: () => hash });
    expect(bundle.assets.every((a) => a.hash === hash)).toBe(true);
  });

  it('04.8 needs a project document', () => {
    const { store: empty } = loadProject([]);
    expect(() => buildBundle(empty, { assetUrl: () => '' })).toThrow(/project/);
  });

  it('sha256 matches the standard test vectors', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    );
    for (const text of ['é', 'äöü → ✓ 😀', 'x'.repeat(55), 'y'.repeat(56), 'z'.repeat(1000)]) {
      expect(sha256Hex(text)).toBe(createHash('sha256').update(text, 'utf8').digest('hex'));
    }
  });
});
