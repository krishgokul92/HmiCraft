import { deflateSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';

import { loadProject } from '@hmicraft/model';

import { packProject, type DeployHost, type PackResult } from '../src/pack';
import { loadPrepare, type Prepare } from '../src/prepare';
import { readTexts, TestReader } from '../src/test-utils';
import { nodeHost } from './host';

let prepare: Prepare;
beforeAll(async () => {
  prepare = await loadPrepare();
});

/** A PNG of one color. */
function png(width: number, height: number, rgba: readonly number[]): Uint8Array {
  const crc = (b: Uint8Array): number => {
    let c = ~0;
    for (const x of b) {
      c ^= x;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
    return ~c >>> 0;
  };
  const chunk = (tag: string, data: Uint8Array): Buffer => {
    const body = Buffer.concat([Buffer.from(tag), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 6, 0, 0, 0], 8);
  const row = [0, ...Array.from({ length: width }, () => rgba).flat()];
  const rows = Buffer.from(Array.from({ length: height }, () => row).flat());
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return new Uint8Array(
    Buffer.concat([
      signature,
      chunk('IHDR', head),
      chunk('IDAT', deflateSync(rows)),
      chunk('IEND', Buffer.alloc(0)),
    ]),
  );
}

const meta = (id: string, kind: string, more: object = {}): object => ({
  format: 'hmicraft.asset',
  formatVersion: 1,
  id,
  kind,
  ...more,
});

const PROJECT: Record<string, unknown> = {
  'project.hmc.json': {
    format: 'hmicraft.project',
    formatVersion: 1,
    id: 'prj_a',
    name: 'Test',
    startScreen: 'scr_b',
    locales: ['en-US'],
    defaultLocale: 'en-US',
    themes: ['day'],
    defaultTheme: 'day',
  },
  'screens/b.screen.json': {
    format: 'hmicraft.screen',
    formatVersion: 1,
    id: 'scr_b',
    name: 'B',
    root: {
      id: 'n_root',
      type: 'group',
      props: {},
      children: [{ id: 'n_t', type: 'text', props: { text: 'Grüße 中' } }],
    },
  },
  'locales/en-US.strings.json': {
    format: 'hmicraft.strings',
    formatVersion: 1,
    locale: 'en-US',
    strings: { ok: 'Fine', bad: '{n, plural, one {1}}' },
  },
  'assets/dot.png.meta.json': meta('ast_dot', 'image'),
  'assets/gone.png.meta.json': meta('ast_gone', 'image'),
  'assets/trip.csv.meta.json': meta('ast_trip', 'data'),
  'assets/broken.glb.meta.json': meta('ast_broken', 'model'),
};

const FILES: Record<string, Uint8Array> = {
  'assets/dot.png': png(4, 4, [255, 0, 0, 255]),
  'assets/trip.csv': new TextEncoder().encode('t,v\n0,1\n'),
  'assets/broken.glb': new TextEncoder().encode('glTF but not really'),
};

function pack(
  project: Record<string, unknown> = PROJECT,
  host: Partial<DeployHost> = {},
): Promise<PackResult> {
  const { store } = loadProject(
    Object.entries(project).map(([path, doc]) => ({ path, text: JSON.stringify(doc) })),
  );
  return packProject(store, {
    ...nodeHost('.', prepare),
    read: (path) => Promise.resolve(FILES[path] ?? null),
    ...host,
  });
}

describe('packProject', () => {
  it('packs a project, and what it cannot pack is in the report', async () => {
    const r = await pack();
    if (!r.ok) throw new Error('not packed');
    expect(r.report.problems.map((p) => [p.severity, p.code, p.file])).toEqual([
      ['warning', 'string.plural', undefined],
      ['error', 'asset.unreadable', 'assets/broken.glb'],
      ['warning', 'asset.missing', 'assets/gone.png'],
      ['warning', 'font.characters', undefined],
    ]);
    expect(r.report.problems.at(-1)?.message).toMatch(/: 中$/);
    expect(Object.fromEntries(r.report.sections.map((s) => [s.kind, s.count]))).toEqual({
      TEXT: 1,
      CODE: 1,
      DOCS: 1,
      MSGS: 1,
      ASET: 1,
      PICT: 1,
      DATA: 1,
      FONT: 1,
    });
    expect(r.report.assets.map((a) => [a.id, a.after > 0])).toEqual([
      ['ast_broken', false],
      ['ast_dot', true],
      ['ast_gone', false],
      ['ast_trip', true],
    ]);
  });

  it('gives the same bytes again, whatever order the files come in', async () => {
    const a = await pack();
    const b = await pack(Object.fromEntries(Object.entries(PROJECT).reverse()));
    if (!a.ok || !b.ok) throw new Error('not packed');
    expect(Buffer.compare(a.bytes, b.bytes)).toBe(0);
  });

  it('puts the project first and the built-in font last', async () => {
    const r = await pack();
    if (!r.ok) throw new Error('not packed');
    const section = (i: number): Uint8Array => {
      const entry = new TestReader(r.bytes);
      entry.at = 64 + i * 32 + 8;
      const at = Number(entry.u64());
      return r.bytes.subarray(at, at + Number(entry.u64()));
    };
    const names = readTexts(section(0));
    const docs = new TestReader(section(2));
    expect([docs.v(), docs.u8()]).toEqual([2, 0]);
    expect(names.slice(0, 4)).toEqual(['id', 'prj_a', 'name', 'Test']);
    expect(names).toContain('default-font');
    expect(names.at(-1)).toBe('Inter');
  });

  it('shares the built-in font with a project that brings the same family', async () => {
    const project = {
      ...PROJECT,
      'assets/inter.woff2.meta.json': meta('ast_inter', 'font', { family: 'Inter' }),
    };
    const font = await nodeHost('.', prepare).defaultFont();
    const r = await pack(project, {
      read: (path) => Promise.resolve(path.endsWith('.woff2') ? font : (FILES[path] ?? null)),
    });
    if (!r.ok) throw new Error('not packed');
    expect(r.report.sections.find((s) => s.kind === 'FONT')?.count).toBe(1);
  });

  it('draws vector pictures as large as they are needed', async () => {
    const project = {
      ...PROJECT,
      'assets/icon.svg.meta.json': meta('ast_icon', 'image'),
      'screens/b.screen.json': {
        ...(PROJECT['screens/b.screen.json'] as object),
        root: {
          id: 'n_root',
          type: 'group',
          children: [
            { id: 'n_i', type: 'image', props: { source: 'ast_icon', width: 70, height: 20 } },
          ],
        },
      },
    };
    const scales: number[] = [];
    const r = await pack(project, {
      read: (path) => Promise.resolve(path.endsWith('.svg') ? new Uint8Array(1) : null),
      rasterizeSvg: (_, scale) => {
        scales.push(scale(24, 24), scale(3000, 10));
        return Promise.resolve({
          pixels: { width: 1, height: 1, data: new Uint8Array(4) },
          naturalWidth: 24,
          naturalHeight: 24,
        });
      },
    });
    // 70 / 24 is below 4; 3000 px wide are not enlarged beyond 4096.
    expect(scales[0]).toBe(4);
    expect(scales[1]).toBeCloseTo(4096 / 3000);
    expect(r.ok && r.report.assets.find((a) => a.id === 'ast_icon')!.after).toBeGreaterThan(0);
  });

  it('refuses a folder without a project', async () => {
    expect(await pack({ 'screens/b.screen.json': PROJECT['screens/b.screen.json'] })).toMatchObject(
      {
        ok: false,
        problems: [{ code: 'pack.noProject' }],
      },
    );
  });
});

describe('the host in Node', () => {
  it('reads an OpenEXR sky like the same sky as a .hdr file', async () => {
    const { readFileSync } = await import('node:fs');
    const folder = new URL(
      '../../../conformance/golden/3d-environment-exr/assets/environments/',
      import.meta.url,
    );
    const { decodeExr } = await import('../shared/exr');
    const exr = decodeExr(new Uint8Array(readFileSync(new URL('sky.exr', folder))));
    const hdr = prepare.decodeHdr(new Uint8Array(readFileSync(new URL('sky.hdr', folder))));
    if (!hdr.ok) throw new Error(hdr.error);
    expect([exr.width, exr.height]).toEqual([hdr.panorama.width, hdr.panorama.height]);
    const pixel = (p: typeof exr, i: number): number[] =>
      Array.from(p.data.subarray(i * p.channels, i * p.channels + 3));
    let worst = 0;
    for (let i = 0; i < exr.width * exr.height; i++) {
      const a = pixel(exr, i);
      const b = pixel(hdr.panorama, i);
      a.forEach((v, c) => {
        worst = Math.max(worst, Math.abs(v - (b[c] as number)) / Math.max(...a));
      });
    }
    // A .hdr file keeps 8 bits of the brightest channel of a pixel.
    expect(worst).toBeLessThan(1 / 128);
  });
});
