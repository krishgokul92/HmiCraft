/**
 * Assets panel helpers (07 § 7.11): file kinds, labels and summaries, search and kind filter,
 * and the size readout (GPU memory counted like the texture budget, 07 § 7.9).
 */
import type { Doc } from '@hmicraft/model';
import { describe, expect, it } from 'vitest';

import { assetFileVersion, bumpAssetFile, resetAssetFiles, versionedUrl } from './asset-files';
import { freeAssetPath, guessFontFamily } from './asset-import';
import {
  assetFileName,
  assetKindOfFile,
  assetLabel,
  assetSummary,
  filterAssets,
  formatBytes,
  gpuBytes,
  modelStats,
  totals,
} from './asset-info';

const asset = (path: string, data: Record<string, unknown>): Doc =>
  ({
    id: String(data.id),
    kind: 'asset',
    path,
    data: { format: 'hmicraft.asset', formatVersion: 1, ...data },
  }) as unknown as Doc;

const logo = asset('assets/images/logo.png.meta.json', {
  id: 'ast_logo',
  kind: 'image',
  stats: { width: 512, height: 256 },
});
const big = asset('assets/images/backdrop.jpg.meta.json', {
  id: 'ast_big',
  kind: 'image',
  maxSize: 1024,
  mipmaps: true,
  stats: { width: 4096, height: 2048 },
});
const inter = asset('assets/fonts/Inter-Variable.ttf.meta.json', {
  id: 'ast_inter',
  kind: 'font',
  family: 'Inter',
  weight: [100, 900],
});
const car = asset('assets/models/car.glb.meta.json', {
  id: 'ast_car',
  kind: 'model',
  stats: {
    triangles: 182340,
    materials: ['Paint', 'Glass'],
    nodes: ['Body', 'DoorL'],
    clips: ['DoorsOpen'],
    textureMB: 38.5,
    maxTextureSize: 2048,
    bounds: { min: [-1, 0, -2], max: [1, 1.4, 2] },
  },
});
const studio = asset('assets/environments/studio.hdr.meta.json', {
  id: 'ast_studio',
  kind: 'environment',
  stats: { width: 512, height: 512, faces: 6, levels: 4 },
});
const trip = asset('assets/data/trip.csv.meta.json', {
  id: 'ast_trip',
  kind: 'data',
  columns: ['t', 'speed', 'gear'],
  stats: { rows: 120, numeric: ['t', 'speed'], ascending: ['t'] },
});
const ALL = [trip, car, studio, inter, big, logo];

describe('07.11 asset kinds and labels', () => {
  it('maps file types to asset kinds (02 § 2.12)', () => {
    expect(assetKindOfFile('a.PNG')).toBe('image');
    expect(assetKindOfFile('icon.svg')).toBe('image');
    expect(assetKindOfFile('Inter.woff2')).toBe('font');
    expect(assetKindOfFile('car.gltf')).toBe('model');
    expect(assetKindOfFile('sky.exr')).toBe('environment');
    expect(assetKindOfFile('trip.csv')).toBe('data');
    expect(assetKindOfFile('clip.mp4')).toBeNull();
    expect(assetKindOfFile('README')).toBeNull();
  });

  it('labels and summarizes each kind', () => {
    expect(assetFileName(car)).toBe('car.glb');
    expect(assetLabel(car)).toBe('models/car.glb');
    expect(assetSummary(logo)).toBe('512 × 256');
    expect(assetSummary(inter)).toBe('Inter 100–900');
    expect(assetSummary(car)).toBe('182,340 triangles');
    expect(assetSummary(studio)).toBe('512 × 512 cube');
    expect(assetSummary(trip)).toBe('3 columns · 120 rows');
    expect(modelStats(car)).toMatchObject({
      clips: ['DoorsOpen'],
      bounds: { min: [-1, 0, -2], max: [1, 1.4, 2] },
    });
    expect(guessFontFamily('Inter-Variable.ttf')).toBe('Inter');
  });

  it('finds a free file name', () => {
    const taken = new Set(['assets/images/logo.png', 'assets/images/logo-2.png']);
    expect(freeAssetPath('assets/images', 'logo.png', (r) => taken.has(r))).toBe(
      'assets/images/logo-3.png',
    );
    expect(freeAssetPath('assets/images', 'new.png', (r) => taken.has(r))).toBe(
      'assets/images/new.png',
    );
  });
});

describe('07.11 filter, search and size readout', () => {
  it('filters by kind and searches names and summaries, sorted by path', () => {
    expect(filterAssets(ALL, 'all', '').map((d) => d.id)).toEqual([
      'ast_trip',
      'ast_studio',
      'ast_inter',
      'ast_big',
      'ast_logo',
      'ast_car',
    ]);
    expect(filterAssets(ALL, 'image', '').map((d) => d.id)).toEqual(['ast_big', 'ast_logo']);
    expect(filterAssets(ALL, 'all', 'LOGO').map((d) => d.id)).toEqual(['ast_logo']);
    expect(filterAssets(ALL, 'all', 'triangles').map((d) => d.id)).toEqual(['ast_car']);
    expect(filterAssets(ALL, 'font', 'inter').map((d) => d.id)).toEqual(['ast_inter']);
    expect(filterAssets(ALL, 'model', 'logo')).toEqual([]);
  });

  it('estimates GPU memory like the texture budget (07 § 7.9)', () => {
    expect(gpuBytes(logo)).toBe(512 * 256 * 4);
    // maxSize 1024 halves 4096 × 2048; mipmaps add a third.
    expect(gpuBytes(big)).toBeCloseTo(1024 * 512 * 4 * (4 / 3));
    expect(gpuBytes(car)).toBe(38.5 * 1024 * 1024);
    // Six faces, ×4/3 for the stored mip levels.
    expect(gpuBytes(studio)).toBeCloseTo(512 * 512 * 4 * 6 * (4 / 3));
    expect(gpuBytes(inter)).toBe(0);
    expect(gpuBytes(trip)).toBe(0);
    expect(totals([logo, inter], { ast_logo: 1000, ast_inter: 300 })).toEqual({
      files: 1300,
      gpu: 512 * 256 * 4,
    });
  });

  it('formats sizes', () => {
    expect(formatBytes(12)).toBe('12 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(640 * 1024)).toBe('640 KB');
    expect(formatBytes(1.5 * 1024 * 1024)).toBe('1.50 MB');
    expect(formatBytes(38.5 * 1024 * 1024)).toBe('38.5 MB');
    expect(formatBytes(-1)).toBe('—');
  });
});

describe('07.11 asset file versions (hot reload)', () => {
  it('versions URLs that can take a query, never blob or memory URLs', () => {
    resetAssetFiles();
    const url = 'http://asset.localhost/D%3A%2Fp%2Fassets%2Fimages%2Flogo.png';
    expect(versionedUrl(url, 'ast_logo')).toBe(url);
    bumpAssetFile('ast_logo');
    bumpAssetFile('ast_logo');
    expect(assetFileVersion('ast_logo')).toBe(2);
    expect(versionedUrl(url, 'ast_logo')).toBe(`${url}?v=2`);
    expect(versionedUrl(`${url}?x=1`, 'ast_logo')).toBe(`${url}?x=1&v=2`);
    expect(versionedUrl('blob:http://localhost/1234', 'ast_logo')).toBe(
      'blob:http://localhost/1234',
    );
    expect(versionedUrl('memory:///p/a.png', 'ast_logo')).toBe('memory:///p/a.png');
    resetAssetFiles();
    expect(assetFileVersion('ast_logo')).toBe(0);
  });
});
