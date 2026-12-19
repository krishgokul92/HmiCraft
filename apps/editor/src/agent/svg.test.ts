/** 11 § 11.13: Claude reads the layers of an SVG and imports them as nodes. */
import { describe, expect, it } from 'vitest';

import { setupTools, templateStore, testHost } from './test-host';

const DIAL = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100">
  <defs><style>.ring{fill:none;stroke:#3D8BFF;stroke-width:4}</style>
  <linearGradient id="g"><stop stop-color="#111"/><stop offset="1" stop-color="#333"/></linearGradient></defs>
  <g id="Dial"><circle id="face" cx="50" cy="50" r="40" fill="url(#g)"/><circle id="ring" class="ring" cx="50" cy="50" r="40"/>
  <path id="needle" d="M48 50L50 15L52 50Z" fill="#E0405A"/></g>
  <g id="Labels"><text id="value" x="150" y="50" text-anchor="middle" font-family="Eurostile" font-size="30" fill="#fff">88</text></g>
</svg>`;

async function setup(files: Record<string, string> = {}) {
  const host = testHost(templateStore('cluster'));
  const base = host.readProjectFile.bind(host);
  host.readProjectFile = (path) => {
    const text = files[path];
    return text === undefined
      ? base(path).catch(() => Promise.reject(new Error('missing')))
      : Promise.resolve(new TextEncoder().encode(text));
  };
  return { ...setupTools(host), host };
}

describe('11.13 SVG tools', () => {
  it('read_svg lists the layers, all or one', async () => {
    const { call } = await setup({ 'design/references/dial.svg': DIAL });
    const all = await call('read_svg', { file: 'dial.svg', picture: false });
    expect(all.ok, all.text).toBe(true);
    expect(all.text).toContain('dial.svg: 200×100 px, 2 groups, 2 ellipses, 1 path, 1 text.');
    expect(all.text).toContain(
      'group dial at 8, 8 84×84\n  ellipse face at 2, 2 80×80: fill linear gradient #111111FF → #333333FF',
    );
    expect(all.text).toContain('text value at');
    expect(all.text).toContain('Fonts the project does not have: Eurostile');
    const one = await call('read_svg', {
      file: 'design/references/dial.svg',
      layer: 'Dial',
      depth: 0,
      picture: false,
    });
    expect(one.text).toContain('group dial at 8, 8 84×84 (+3 in it)');
    expect(one.text).not.toContain('Labels');
    const none = await call('read_svg', { file: 'dial.svg', layer: 'hub' });
    expect(none.ok).toBe(false);
    expect(none.text).toContain('Named layers: dial, face, ring, needle, labels, value');
  });

  it('import_svg makes nodes with the names of the layers, in one Undo', async () => {
    const { host, call } = await setup({ 'import/dial.svg': DIAL });
    const r = await call('import_svg', {
      file: 'import/dial.svg',
      doc: 'Home',
      x: 100,
      y: 40,
      width: 400,
    });
    expect(r.ok, r.text).toBe(true);
    expect(r.text).toContain(
      'group dialDrawing at 100, 40 400×200\n  group dial at 16, 16 168×168',
    );
    expect(r.text).toContain('Done (one Undo step; not saved yet).');
    const at = await call('read_document', { doc: 'Home', node: 'needle' });
    // Twice the size of the drawing.
    expect(at.text).toContain('"height":70');
    // The named parts work like any other node.
    const bound = await call('edit_project', {
      label: 'Needle',
      operations: [
        {
          op: 'set_props',
          doc: 'Home',
          node: 'needle',
          props: { pivotY: 1, rotation: { $bind: 'time.ms / 100' } },
        },
      ],
    });
    expect(bound.ok, bound.text).toBe(true);
    host.store.undo();
    host.store.undo();
    expect((await call('find_in_project', { text: 'needle' })).text).toContain('Nothing contains');
  });

  it('import_svg takes only the layers asked for, at their place or a new one', async () => {
    const { call } = await setup({ 'import/dial.svg': DIAL });
    const r = await call('import_svg', {
      file: 'import/dial.svg',
      doc: 'Home',
      layers: ['needle', 'Labels'],
    });
    expect(r.ok, r.text).toBe(true);
    expect(r.text).toContain('Imported needle, labels');
    const needle = await call('read_document', { doc: 'Home', node: 'needle' });
    expect(needle.text).toContain('"x":48');
    expect(needle.text).toContain('"y":15');
    const moved = await call('import_svg', {
      file: 'import/dial.svg',
      doc: 'Home',
      layers: ['ring'],
      x: 0,
      y: 0,
    });
    expect(moved.text).toContain('ring');
    const ring = await call('read_document', { doc: 'Home', node: 'ring' });
    expect(ring.text).toContain('"x":0');
  });

  it('takes the text of an SVG, and says what is wrong', async () => {
    const { call } = await setup({ 'import/a.txt': 'hello' });
    const ok = await call('import_svg', { text: DIAL, doc: 'Home', name: 'Speed dial' });
    expect(ok.text).toContain('group speedDial');
    for (const [args, message] of [
      [{ doc: 'Home' }, 'Give one of'],
      [{ doc: 'Home', file: 'gone.svg' }, 'There is no file "gone.svg"'],
      [{ doc: 'Home', file: 'import/a.txt' }, 'is not an SVG file'],
      [{ doc: 'Home', text: '<svg' }, 'SVG document'],
      [{ doc: 'Home', file: '../secret.svg' }, 'inside the project folder'],
    ] as const) {
      const r = await call('import_svg', args);
      expect(r.ok).toBe(false);
      expect(r.text).toContain(message);
    }
  });
});
