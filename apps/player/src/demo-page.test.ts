/** 07 § 7.25 client demo: where the panel goes, the page config and the files inside the page. */
import { gzipSync } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import { demoPaths, numberText, type DemoList } from './demo-panel';
import { demoPlace, screenOf } from './demo-shell';
import { bytesOf, embeddedInit } from './embedded-files';
import { staticInit } from './static-host';
import { parseConfig, serializeConfig, type StaticConfig } from './web-config';

const LIST: DemoList = {
  title: 'Cluster',
  groups: [
    {
      name: 'Car',
      controls: [
        { kind: 'switch', name: 'Beam', path: 'data.car.beam' },
        { kind: 'number', name: 'Speed', path: 'data.car.speed', min: 0, max: 240, hold: true },
        { kind: 'choice', name: 'Theme', path: 'theme', options: [{ name: 'Day', value: 'day' }] },
        { kind: 'key', name: 'Next', key: 'ArrowRight' },
        { kind: 'start', name: 'Again' },
      ],
    },
  ],
};

const CONFIG: StaticConfig = {
  mode: 'static',
  bundleUrl: 'bundle.json',
  deviceProfile: { id: 'dev_a', name: 'A', width: 1920, height: 720, class: 'embedded' },
  startScreen: 'scr_main',
  theme: 'night',
  locale: 'en-US',
  seed: 0,
  badge: false,
  dataFeeds: false,
  demo: LIST,
};

describe('07.25 where the panel goes', () => {
  it('below a wide cluster, without empty bands around the prototype', () => {
    expect(demoPlace(1440, 900, 1920 / 720, true)).toEqual({
      beside: false,
      stage: { width: 1440, height: 540 },
    });
  });

  it('beside a center display or a phone, where that shows it larger', () => {
    expect(demoPlace(1440, 900, 1920 / 1080, true).beside).toBe(true);
    expect(demoPlace(1440, 900, 412 / 915, true).beside).toBe(true);
  });

  it('below it on a phone held upright, with room for the buttons', () => {
    const { beside, stage } = demoPlace(400, 800, 1920 / 1080, true);
    expect(beside).toBe(false);
    expect(stage.height).toBe(225);
    expect(demoPlace(400, 800, 0.45, true).stage.height).toBeLessThanOrEqual(800 - 250);
  });

  it('the whole window while the buttons are hidden', () => {
    expect(demoPlace(1440, 900, 2, false).stage).toEqual({ width: 1440, height: 900 });
  });
});

describe('07.25 the page', () => {
  it('the list travels in the page config; a damaged one is left out', () => {
    expect(parseConfig(serializeConfig(CONFIG))).toEqual(CONFIG);
    const damaged = parseConfig(JSON.stringify({ ...CONFIG, demo: { title: 'x', groups: [{}] } }));
    expect(damaged).not.toHaveProperty('demo');
  });

  it('knows the screen from the navigator’s entry, as the choice of screens names it', () => {
    expect(screenOf('root/scr_main@0')).toBe('scr_main');
    expect(screenOf('scr_main')).toBe('scr_main');
    expect(screenOf(undefined)).toBeUndefined();
  });

  it('asks for the data that the buttons show', () => {
    expect(demoPaths(LIST)).toEqual(['data.car.beam', 'data.car.speed']);
  });

  it('writes numbers with their unit, and a share in percent', () => {
    expect(numberText(21.5, { min: 16, max: 28, step: 0.5, unit: '°C' })).toBe('21.5 °C');
    expect(numberText(132.4, { min: 0, max: 240 })).toBe('132');
    expect(numberText(0.64, { min: 0, max: 1, step: 0.01 })).toBe('64 %');
  });

  it('files inside the page go to the player as bytes, not as addresses', () => {
    const buffer = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;
    const files = new Map([
      ['bundle.json', buffer('{"format":"hmicraft.bundle"}')],
      ['assets/ast_logo.png', buffer('png')],
      ['player/draw-1a.wasm', buffer('draw')],
      ['player/logic-2b.wasm', buffer('logic')],
      ['player/Inter-3c.woff2', buffer('font')],
    ]);
    const engine = {
      wasm: '/src/player/draw-1a.wasm',
      logic: './player/logic-2b.wasm',
      font: 'player/Inter-3c.woff2',
    };
    const inside = embeddedInit(files, engine);
    expect(inside.assets).toEqual({
      ast_logo: { bytes: files.get('assets/ast_logo.png'), mime: 'image/png' },
    });
    expect(inside.engine?.logic).toBe(files.get('player/logic-2b.wasm'));
    const init = staticInit(CONFIG, inside);
    expect(init.bundle).toEqual({ format: 'hmicraft.bundle' });
    expect(init).not.toHaveProperty('bundleUrl');
    files.delete('player/logic-2b.wasm');
    expect(() => embeddedInit(files, engine)).toThrow(/logic-2b\.wasm is missing/);
  });

  it('reads base64', () => {
    const packed = gzipSync('abc');
    expect([...bytesOf(` ${packed.toString('base64')}\n`)]).toEqual([...packed]);
  });
});
