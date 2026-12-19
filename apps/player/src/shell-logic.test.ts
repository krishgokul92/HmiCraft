import { describe, expect, it, vi } from 'vitest';

import { AssetUrls, assetKindOf, type ObjectUrlApi } from './assets';
import { docIdOfInstancePath, layoutPaths } from './bounds';
import { DocStore, applyPatch, parsePointer } from './docs';
import { clampDt, designToView, fitDevice, insideFit, viewToDesign, wheelPixels } from './fit';
import { PerfMeter, percentile } from './perf';
import type { BundleDocument } from '@hmicraft/schema';

describe('fit', () => {
  it('letterboxes a wide device into a taller viewport, centered on whole pixels', () => {
    const fit = fitDevice(1000, 800, 1920, 1080);
    expect(fit.scale).toBeCloseTo(1000 / 1920);
    expect(fit).toMatchObject({ x: 0, width: 1000, height: 563 });
    expect(fit.y).toBe(Math.floor((800 - 563) / 2));
  });

  it('pillarboxes a tall device', () => {
    const fit = fitDevice(1000, 500, 1080, 1920);
    expect(fit.scale).toBeCloseTo(500 / 1920);
    expect(fit.height).toBe(500);
    expect(fit.x).toBe(Math.floor((1000 - fit.width) / 2));
    expect(fit.y).toBe(0);
  });

  it('maps viewport px to design px and back', () => {
    const fit = fitDevice(960, 700, 1920, 1080);
    const [x, y] = viewToDesign(fit, fit.x + 480, fit.y + 270);
    expect(x).toBeCloseTo(960);
    expect(y).toBeCloseTo(540);
    const [vx, vy] = designToView(fit, 960, 540);
    expect(vx).toBeCloseTo(fit.x + 480);
    expect(vy).toBeCloseTo(fit.y + 270);
    expect(insideFit(fit, fit.x + 1, fit.y + 1)).toBe(true);
    expect(insideFit(fit, fit.x - 1, fit.y + 1)).toBe(false);
    expect(insideFit(fit, fit.x + 1, fit.y + fit.height)).toBe(false);
  });

  it('survives degenerate sizes', () => {
    const fit = fitDevice(0, 0, 0, -5);
    expect(fit.scale).toBe(1);
    expect(fit.width).toBeGreaterThanOrEqual(1);
  });

  it('05.3 clamps dt to [0, 100] ms', () => {
    expect(clampDt(16.7)).toBe(16.7);
    expect(clampDt(-3)).toBe(0);
    expect(clampDt(5000)).toBe(100);
    expect(clampDt(Number.NaN)).toBe(0);
  });

  it('normalizes wheel deltas to CSS px', () => {
    expect(wheelPixels(0, 3, -4, 800, 600)).toEqual([3, -4]);
    expect(wheelPixels(1, 1, 2, 800, 600)).toEqual([16, 32]);
    expect(wheelPixels(2, 0, 1, 800, 600)).toEqual([0, 600]);
  });
});

describe('PerfMeter', () => {
  it('reports fps and CPU-time percentiles once per window', () => {
    const meter = new PerfMeter(1000);
    let out = null;
    for (let i = 0; i <= 60; i++) {
      const r = meter.frame(i * (1000 / 60), i % 10 === 0 ? 10 : 2);
      if (r) out = r;
    }
    expect(out).toEqual({ fps: 60, frameP50: 2, frameP95: 10 });
    expect(meter.frame(1020, 1)).toBeNull();
  });

  it('percentile uses nearest rank', () => {
    expect(percentile([], 50)).toBe(0);
    expect(percentile([1, 2, 3, 4], 50)).toBe(2);
    expect(percentile([1, 2, 3, 4], 95)).toBe(4);
  });
});

describe('AssetUrls', () => {
  function fakeApi(): ObjectUrlApi & { created: string[]; revoked: string[] } {
    let n = 0;
    const created: string[] = [];
    const revoked: string[] = [];
    return {
      created,
      revoked,
      create: () => {
        const url = `blob:test/${++n}`;
        created.push(url);
        return url;
      },
      revoke: (url) => revoked.push(url),
    };
  }

  const bundle = {
    format: 'hmicraft.bundle',
    project: {},
    documents: [],
    assets: [
      { id: 'ast_font', kind: 'font', url: 'asset://font.woff2', meta: {} },
      { id: 'ast_img', kind: 'image', url: 'http://localhost/img.png', meta: {} },
    ],
  } as unknown as BundleDocument;

  it('uses object URLs for assets sent as bytes and keeps the other URLs', () => {
    const api = fakeApi();
    const urls = new AssetUrls(api);
    const out = urls.prepareBundle(bundle, {
      ast_font: { bytes: new ArrayBuffer(4), mime: 'font/woff2' },
    }) as unknown as { assets: { url: string }[] };
    expect(out.assets.map((a) => a.url)).toEqual(['blob:test/1', 'http://localhost/img.png']);
    expect((bundle as unknown as { assets: { url: string }[] }).assets[0]!.url).toBe(
      'asset://font.woff2',
    );
    expect(urls.urlOf('ast_font')).toBe('blob:test/1');
    expect(urls.urlOf('ast_img')).toBe('http://localhost/img.png');
  });

  it('assetChanged bytes replace the URL; the old object URL is released after loading', () => {
    const api = fakeApi();
    const urls = new AssetUrls(api);
    urls.prepareBundle(bundle, { ast_font: { bytes: new ArrayBuffer(1) } });
    const { url, replaced } = urls.update('ast_font', '', new ArrayBuffer(2), 'font/woff2');
    expect(url).toBe('blob:test/2');
    expect(replaced).toBe('blob:test/1');
    expect(urls.urlOf('ast_font')).toBe('blob:test/2');
    urls.release(replaced!);
    urls.release('blob:test/2'); // current: kept
    expect(api.revoked).toEqual(['blob:test/1']);
    const plain = urls.update('ast_img', 'http://localhost/img2.png');
    expect(plain).toEqual({ url: 'http://localhost/img2.png', replaced: null });
    urls.dispose();
    expect(api.revoked).toEqual(['blob:test/1', 'blob:test/2']);
    expect(urls.urlOf('ast_font')).toBeUndefined();
  });

  it('reads the asset kind from meta first', () => {
    expect(assetKindOf({ kind: 'image' }, 'font')).toBe('image');
    expect(assetKindOf({}, 'font')).toBe('font');
    expect(assetKindOf({}, undefined)).toBeNull();
  });
});

describe('docs', () => {
  it('parses JSON pointers', () => {
    expect(parsePointer('')).toEqual([]);
    expect(parsePointer('/a~1b/c~0d/0')).toEqual(['a/b', 'c~d', '0']);
    expect(() => parsePointer('a')).toThrow();
  });

  it('applies add/remove/replace without mutating the input', () => {
    const doc = { root: { id: 'n', children: [{ id: 'a' }, { id: 'b' }] }, name: 'x' };
    const frozen = JSON.parse(JSON.stringify(doc)) as typeof doc;
    const out = applyPatch(doc, [
      { op: 'replace', path: '/name', value: 'y' },
      { op: 'add', path: '/root/children/1', value: { id: 'new' } },
      { op: 'add', path: '/root/children/-', value: { id: 'end' } },
      { op: 'remove', path: '/root/children/0' },
      { op: 'add', path: '/root/props', value: { x: 1 } },
    ]);
    expect(out).toEqual({
      root: { id: 'n', children: [{ id: 'new' }, { id: 'b' }, { id: 'end' }], props: { x: 1 } },
      name: 'y',
    });
    expect(doc).toEqual(frozen);
  });

  it('rejects ops on missing paths', () => {
    expect(() => applyPatch({ a: 1 }, [{ op: 'replace', path: '/b', value: 1 }])).toThrow();
    expect(() => applyPatch({ a: [] }, [{ op: 'remove', path: '/a/0' }])).toThrow();
    expect(() => applyPatch({ a: [] }, [{ op: 'add', path: '/a/2', value: 1 }])).toThrow();
    expect(() => applyPatch({}, [{ op: 'remove', path: '' }])).toThrow();
  });

  it('DocStore indexes by document id and keeps a document whose patch fails', () => {
    const store = new DocStore([
      { format: 'hmicraft.screen', id: 'scr_a', root: { id: 'n' } },
      { format: 'hmicraft.tokens', tokens: {} },
      { nope: true },
    ]);
    expect(store.get('scr_a')).toBeDefined();
    expect(store.get('tokens')).toBeDefined();
    const v = store.version;
    expect(store.patch('scr_a', [{ op: 'replace', path: '/missing', value: 1 }])).toBe(false);
    expect(store.version).toBe(v);
    expect(store.patch('scr_a', [{ op: 'add', path: '/name', value: 'A' }])).toBe(true);
    expect(store.get('scr_a')?.['name']).toBe('A');
    store.remove('scr_a');
    expect(store.get('scr_a')).toBeUndefined();
  });
});

describe('layoutPaths', () => {
  const docs: Record<string, Record<string, unknown>> = {
    scr_main: {
      root: {
        id: 'n_root',
        type: 'group',
        children: [
          { id: 'n_btn', type: 'instance', component: 'cmp_button' },
          { id: 'n_list', type: 'repeater', template: 'cmp_row' },
          { id: 'n_host', type: 'navigator' },
        ],
      },
    },
    cmp_button: {
      root: { id: 'b_root', type: 'rect', children: [{ id: 'b_label', type: 'text' }] },
    },
    cmp_row: { root: { id: 'r_root', type: 'text' } },
    scr_inner: { root: { id: 'i_root', type: 'rect' } },
    cmp_toast: { root: { id: 't_root', type: 'rect' } },
  };

  it('walks screens on top of every navigator, instances, repeater items and overlays', () => {
    const exists = vi.fn((p: string) => /n_list\[[01]\]\/r_root$/.test(p));
    const paths = layoutPaths({
      doc: (id) => docs[id],
      navigators: [
        { host: 'root', stack: ['root/scr_other@0', 'root/scr_main@1'] },
        { host: 'root/scr_main@1/n_host', stack: ['root/scr_main@1/n_host/scr_inner@0'] },
      ],
      overlays: [{ component: 'cmp_toast', path: 'overlay:o1' }],
      exists,
    });
    const m = 'root/scr_main@1';
    expect(paths).toEqual([
      `${m}/n_root`,
      `${m}/n_btn`,
      `${m}/n_btn/b_root`,
      `${m}/n_btn/b_label`,
      `${m}/n_list`,
      `${m}/n_list[0]/r_root`,
      `${m}/n_list[1]/r_root`,
      `${m}/n_host`,
      `${m}/n_host/scr_inner@0/i_root`,
      'overlay:o1/t_root',
    ]);
    expect(exists).toHaveBeenCalledWith(`${m}/n_list[2]/r_root`);
  });

  it('falls back to the initial screen of a navigator node the snapshot does not list', () => {
    const paths = layoutPaths({
      doc: (id) =>
        id === 'scr_shell'
          ? {
              root: {
                id: 's_root',
                type: 'group',
                children: [
                  { id: 'n_host', type: 'navigator', props: { initialScreen: 'scr_inner' } },
                ],
              },
            }
          : docs[id],
      navigators: [{ host: 'root', stack: ['root/scr_shell@0'] }],
      exists: (p) => p === 'root/scr_shell@0/n_host/scr_inner@0/i_root',
    });
    expect(paths).toEqual([
      'root/scr_shell@0/s_root',
      'root/scr_shell@0/n_host',
      'root/scr_shell@0/n_host/scr_inner@0/i_root',
    ]);
  });

  it('respects the limit and survives missing documents', () => {
    const paths = layoutPaths({
      doc: (id) => docs[id],
      navigators: [
        { host: 'root', stack: ['root/scr_main@0'] },
        { host: 'x', stack: ['root/gone@0'] },
      ],
      exists: () => false,
      limit: 2,
    });
    expect(paths).toHaveLength(2);
    expect(docIdOfInstancePath('root/scr_a@3')).toBe('scr_a');
    expect(docIdOfInstancePath('overlay:x')).toBeNull();
  });
});
