/** 08 § 8.6 web export: contents, determinism, stripping, and writing the folder. */
import { parseConfig } from '@hmicraft/player';
import { describe, expect, it } from 'vitest';

import { DRIVE_DEMO_FILES, DRIVE_DEMO_ROOT } from '../platform/drive-demo';
import type { MemoryPlatform } from '../platform/memory';
import { ExportError, writeWebExport } from './export-writer';
import { sha256Bytes, sha256Text } from './sha256';
import { DEMO_BINARIES, demoPlatform, demoStore, fakePlayerWeb } from './test-fixtures';
import {
  buildWebExport,
  defaultExportOptions,
  stripEditorMeta,
  usedAssets,
  type ExportFile,
  type ExportOptions,
} from './web-export';

const ROOT = DRIVE_DEMO_ROOT;

async function exportFiles(
  platform: MemoryPlatform,
  options: Partial<ExportOptions> = {},
  edit: Record<string, string> = {},
): Promise<ExportFile[]> {
  const store = demoStore(edit);
  return buildWebExport({
    store,
    projectRoot: ROOT,
    options: { ...defaultExportOptions(store), ...options },
    playerWeb: fakePlayerWeb(),
    readFile: (p) => platform.fs.readBinary(p),
  });
}

/** Every file under `dir` as path → bytes. */
async function snapshot(platform: MemoryPlatform, dir: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const e of await platform.fs.list(dir, { recursive: true })) {
    if (!e.isDir)
      out.set(e.path.slice(dir.length + 1), sha256Bytes(await platform.fs.readBinary(e.path)));
  }
  return out;
}

function text(files: ExportFile[], path: string): string {
  const f = files.find((x) => x.path === path);
  if (!f || f.kind !== 'text') throw new Error(`no text file ${path}`);
  return f.text;
}

describe('sha256', () => {
  it('matches the FIPS 180-4 test vectors', () => {
    expect(sha256Text('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Text('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(sha256Text('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    );
    expect(sha256Bytes(new Uint8Array(1000).fill(0x61))).toBe(
      '41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3',
    );
  });
});

describe('08.6 web export', () => {
  it('writes the page, player, bundle, used assets, notices and README', async () => {
    const files = await exportFiles(demoPlatform());
    expect(files.map((f) => f.path)).toEqual([
      'README.txt',
      'THIRD_PARTY_NOTICES.txt',
      'assets/ast_carGlb.glb',
      'assets/ast_driveCycle.csv',
      'assets/ast_stdInter.woff2',
      'assets/ast_studioHdr.hdr',
      'bundle.json',
      'index.html',
      'player/InterVariable-Ff1.woff2',
      'player/artz_editor-Ee1.wasm',
      'player/artz_logic-Ll1.wasm',
      'player/player-AbC123.js',
    ]);
    // The page carries the options; the player loads bundle.json itself.
    const html = text(files, 'index.html');
    expect(html).toContain('<title>Drive Demo</title>');
    const config = parseConfig(/application\/json">([^<]*)<\/script>/.exec(html)?.[1]);
    expect(config).toMatchObject({
      mode: 'static',
      bundleUrl: 'bundle.json',
      startScreen: null,
      theme: 'night',
      locale: 'en-US',
      badge: true,
      dataFeeds: false,
      deviceProfile: { id: 'dev_center', width: 1920, height: 1080 },
    });
    const bundle = JSON.parse(text(files, 'bundle.json')) as {
      format: string;
      assets: { id: string; url: string; hash: string }[];
      documents: unknown[];
    };
    expect(bundle.format).toBe('hmicraft.bundle');
    const car = bundle.assets.find((a) => a.id === 'ast_carGlb');
    expect(car?.url).toBe('assets/ast_carGlb.glb');
    expect(car?.hash).toBe(
      `sha256:${sha256Bytes(DEMO_BINARIES[`${ROOT}/assets/models/car.glb`]!)}`,
    );
    const readme = text(files, 'README.txt');
    expect(readme).toMatch(/file:\/\/ address\) does not work/);
    expect(readme).toContain('Device profile:   Center display (1920 x 1080)');
    expect(text(files, 'THIRD_PARTY_NOTICES.txt')).toContain('The engine (player/*.wasm)');
  });

  it('is deterministic: the same project and options give byte-identical files', async () => {
    const platform = demoPlatform();
    const a = await exportFiles(platform, { theme: 'day', locale: 'de-DE' });
    await writeWebExport(platform, '/out/a', a, ROOT);
    // A fresh load of the same project, exported again elsewhere.
    const b = await exportFiles(demoPlatform(), { theme: 'day', locale: 'de-DE' });
    await writeWebExport(platform, '/out/b', b, ROOT);
    const first = await snapshot(platform, '/out/a');
    const second = await snapshot(platform, '/out/b');
    expect(first.size).toBe(12);
    expect([...second.entries()]).toEqual([...first.entries()]);
    // Different options change the page, not the player.
    const c = await exportFiles(demoPlatform(), { theme: 'night' });
    expect(text(c, 'index.html')).not.toBe(text(a, 'index.html'));
    expect(text(c, 'bundle.json')).toBe(text(a, 'bundle.json'));
  });

  it('leaves out unused assets, editor metadata and (by default) data feeds', async () => {
    const shellPath = `${ROOT}/screens/home.screen.json`;
    const home = JSON.parse(DRIVE_DEMO_FILES[shellPath]!) as Record<string, unknown>;
    home['editor'] = { guides: { x: [100], y: [] } };
    (home['root'] as Record<string, unknown>)['editor'] = { locked: true, color: '#f00' };
    const vehiclePath = `${ROOT}/data/vehicle.data.json`;
    const vehicle = JSON.parse(DRIVE_DEMO_FILES[vehiclePath]!) as Record<string, unknown>;
    vehicle['feed'] = { url: 'ws://127.0.0.1:9100', enabled: true };
    const edit = {
      [shellPath]: JSON.stringify(home),
      [vehiclePath]: JSON.stringify(vehicle),
      [`${ROOT}/assets/images/unused.png.meta.json`]: JSON.stringify({
        format: 'hmicraft.asset',
        formatVersion: 1,
        id: 'ast_unused',
        kind: 'image',
        width: 4,
        height: 4,
      }),
    };
    const store = demoStore(edit);
    expect(store.getDoc('ast_unused')).toBeDefined();
    expect(
      usedAssets(store)
        .map((a) => a.id)
        .sort(),
    ).toEqual(['ast_carGlb', 'ast_driveCycle', 'ast_stdInter', 'ast_studioHdr']);
    const files = await exportFiles(demoPlatform(), {}, edit);
    expect(files.some((f) => f.path.includes('ast_unused'))).toBe(false);
    const bundleText = text(files, 'bundle.json');
    expect(bundleText).not.toContain('ast_unused');
    expect(bundleText).not.toContain('"guides"');
    expect(bundleText).not.toContain('"locked"');
    expect(bundleText).not.toContain('"feed"');
    const withFeeds = await exportFiles(demoPlatform(), { dataFeeds: true }, edit);
    expect(text(withFeeds, 'bundle.json')).toContain('"feed":{"url":"ws://127.0.0.1:9100"');
  });

  it('leaves the notes of a CAN catalog behind', async () => {
    const files = await exportFiles(
      demoPlatform(),
      { dataFeeds: true },
      {
        [`${ROOT}/data/zz.data.json`]: JSON.stringify({
          format: 'hmicraft.data',
          formatVersion: 1,
          id: 'ds_zz',
          name: 'zz',
          fields: {
            cell: {
              kind: 'value',
              type: 'number',
              value: 0,
              can: { message: 'BMS', signal: 'Max' },
            },
          },
          can: {
            catalog: 'OEM_Powertrain_v7.dbc',
            messages: [
              {
                name: 'BMS',
                id: 801,
                comment: 'internal: cell limits',
                signals: [{ name: 'Max', start: 0, length: 16, comment: 'not for suppliers' }],
              },
            ],
          },
        }),
      },
    );
    const bundle = text(files, 'bundle.json');
    expect(bundle).toContain('"name":"Max"');
    expect(bundle).not.toMatch(/OEM_Powertrain|cell limits|not for suppliers/);
  });

  it('strips only editor-only `editor` objects', () => {
    expect(
      stripEditorMeta({
        editor: { hidden: true },
        root: { id: 'n1', editor: { locked: true }, props: { editor: { title: 'kept' } } },
      }),
    ).toEqual({ root: { id: 'n1', props: { editor: { title: 'kept' } } } });
  });
});

describe('08.6 writing the export folder', () => {
  it('refuses a folder that is not empty, or inside the project', async () => {
    const platform = demoPlatform({ files: { '/out/notes.txt': 'mine' } });
    const files = await exportFiles(platform);
    await expect(writeWebExport(platform, '/out', files, ROOT)).rejects.toBeInstanceOf(ExportError);
    await expect(writeWebExport(platform, `${ROOT}/export`, files, ROOT)).rejects.toThrow(
      /outside the project/,
    );
    expect(await platform.fs.readText('/out/notes.txt')).toBe('mine');
  });

  it('replaces an earlier export: leftovers go to the trash', async () => {
    const platform = demoPlatform();
    const first = await exportFiles(platform);
    await writeWebExport(platform, '/out', first, ROOT);
    // The next export no longer uses the model, and has a new player build.
    const next = (
      await exportFiles(
        platform,
        {},
        {
          [`${ROOT}/scenes/car.scene3d.json`]: JSON.stringify({
            format: 'hmicraft.scene3d',
            formatVersion: 2,
            id: 's3d_car',
            name: 'Car',
            root: { id: 'n_scene', type: 'group3d', children: [] },
          }),
        },
      )
    ).map((f) =>
      f.path === 'player/player-AbC123.js' ? { ...f, path: 'player/player-New456.js' } : f,
    );
    const result = await writeWebExport(platform, '/out', next, ROOT);
    expect(result.files).toBe(next.length);
    const now = await snapshot(platform, '/out');
    expect([...now.keys()].sort()).toEqual(next.map((f) => f.path).sort());
    expect([...platform.trashed.keys()]).toEqual(
      expect.arrayContaining([
        '/out/assets/ast_carGlb.glb',
        '/out/assets/ast_studioHdr.hdr',
        '/out/player/player-AbC123.js',
      ]),
    );
    expect(result.removed).toBe(3);
  });
});
