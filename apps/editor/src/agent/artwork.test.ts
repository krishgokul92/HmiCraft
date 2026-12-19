/** 11 § 11.12: pictures made by rule. */
import { describe, expect, it } from 'vitest';

import { noiseFrom, randomFrom } from './artwork/random';
import { firstTurn, routeFrom, roundedPath, townMap, type MapOptions } from './artwork/street-map';
import { fakeCanvas, setupTools } from './test-host';

const options: MapOptions = {
  width: 800,
  height: 500,
  seed: 4,
  tilt: 45,
  turn: 30,
  scale: 1,
  center: [400, 330],
};

describe('11.12 made pictures', () => {
  it('repeats itself for the same seed', () => {
    const take = (seed: number) => {
      const r = randomFrom(seed);
      return [r(), r(), r()];
    };
    expect(take(3)).toEqual(take(3));
    expect(take(3)).not.toEqual(take(4));
    for (const n of take(9)) expect(n >= 0 && n < 1).toBe(true);
    const noise = noiseFrom(5, 3);
    expect(noise(1.5, 2.5)).toBe(noiseFrom(5, 3)(1.5, 2.5));
    for (let i = 0; i < 200; i++)
      expect(Math.abs(noise(i * 0.37, i * 0.11))).toBeLessThanOrEqual(1);
    expect(townMap(options).streets).toEqual(townMap(options).streets);
  });

  it('puts the car where it belongs and looks ahead', () => {
    const map = townMap(options);
    expect(map.project(0, 0)).toEqual([400, 330]);
    const [x, y] = map.ground(...map.project(120, 260)!);
    expect(x).toBeCloseTo(120);
    expect(y).toBeCloseTo(260);
    // Far away is higher in the picture and smaller; what is high covers what is behind it.
    expect(map.project(0, 400)![1]).toBeLessThan(map.project(0, 100)![1]);
    expect(map.sizeAt(400)).toBeLessThan(map.sizeAt(100));
    expect(map.project(0, 100, 50)![1]).toBeLessThan(map.project(0, 100)![1]);
    expect(map.project(0, -5000)).toBeNull();
  });

  it('builds a town with few main roads and many side streets', () => {
    const { streets, blocks } = townMap(options);
    const count = (level: number) => streets.filter((s) => s.level === level).length;
    expect(count(0)).toBeGreaterThan(2);
    expect(count(1)).toBeGreaterThan(count(0));
    expect(count(2)).toBeGreaterThan(count(1));
    expect(blocks.length).toBeGreaterThan(200);
    expect(townMap({ ...options, scale: 3 }).blocks.length).toBeLessThan(blocks.length);
  });

  it('starts the route at the car and rounds its corners', () => {
    const map = townMap(options);
    expect(routeFrom(map, options)).toMatch(/^M400 330 L/);
    const own = routeFrom(map, options, [
      [400, 200],
      [600, 200],
      [600, 0],
    ]);
    expect(own).toBe('M400 330 L400 235 Q400 200 435 200 L565 200 Q600 200 600 165 L600 0');
    expect(firstTurn(own)).toBe('right');
    expect(firstTurn('M400 330 L400 235 Q400 200 365 200 L0 200')).toBe('left');
    expect(firstTurn('M400 330 L400 0')).toBeNull();
    expect(
      roundedPath(
        [
          [0, 0],
          [10, 0],
          [10, 10],
        ],
        50,
      ),
    ).toBe('M0 0 L5 0 Q10 0 10 5 L10 10');
  });

  it('imports a picture, or only shows it', async () => {
    fakeCanvas();
    const { host, call } = setupTools();
    const look = await call('make_picture', {
      kind: 'map',
      width: 800,
      height: 500,
      preview: true,
    });
    expect(look.ok, look.text).toBe(true);
    expect(look.text).toContain('Only a preview, 800×500');
    expect(look.text).toContain('viewBox [0, 0, 800, 500]): M400 330 ');
    expect(host.imported).toEqual([]);
    for (const kind of ['landscape', 'skyline', 'aurora', 'rays', 'dust', 'brushed', 'carbon']) {
      const made = await call('make_picture', { kind, width: 64, height: 32, as: `my ${kind}` });
      expect(made.text).toContain('Imported as ast_imported, 64×32');
    }
    expect(host.imported.map((i) => i.name)).toContain('my aurora.png');
    const bad = await call('make_picture', {
      kind: 'aurora',
      width: 64,
      height: 32,
      colors: ['red'],
    });
    expect(bad.text).toContain('"red" is no color');
    const path = await call('make_picture', { kind: 'aurora', width: 64, height: 32, as: '../x' });
    expect(path.ok).toBe(false);
  });

  it('needs the right to edit, also for a preview', async () => {
    const { call } = setupTools(undefined, 'look');
    const r = await call('make_picture', { kind: 'dust', width: 64, height: 32 });
    expect(r.text).toContain('The user lets you look only');
  });
});
