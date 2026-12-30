/** 07 § 7.15 the in-vehicle view: the cabin's light, colors and sizes. */
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  ambientColor,
  cabinProps,
  fitParts,
  hexOf,
  layersOf,
  lightLayers,
  type CabinState,
} from './cabin-look';
import { CARS, VEHICLES } from './cars';

const { info: INFO } = CARS.sedan;
const SIZE = INFO.modeled.cluster;
const BLACK = [0, 0, 0] as const;
const STATE: CabinState = {
  cluster: { width: 292.03, height: 109.51, on: true },
  center: { width: 331.3, height: 207.1, on: true },
  steering: 'left',
  mood: 'day',
  ambient: 'screens',
  trim: 'light',
  places: null,
  glow: { cluster: [0.1, 0.05, 0.02], center: [0.02, 0.01, 0.01] },
};
const NIGHT: CabinState = { ...STATE, mood: 'night' };

describe('07.15 the light in the cabin', () => {
  const folder = (name: string): string =>
    join(dirname(fileURLToPath(import.meta.url)), 'cabins', name);

  it.each(VEHICLES)('every layer of the %s has its file', (car) => {
    const { light } = CARS[car].info;
    const files = readdirSync(folder(car));
    for (const group of Object.values(light)) {
      for (const mood of ['day', 'dusk', 'night']) expect(group[mood], mood).toBeDefined();
      for (const l of Object.values(group)) expect(files).toContain(l.file);
    }
    for (const f of [`${car}.glb`, 'around-day.hdr', 'around-dusk.hdr', 'around-night.hdr'])
      expect(files).toContain(f);
  });

  it('all vehicles share the streets, and two-wheelers the road below', () => {
    for (const mood of ['day', 'dusk', 'night'])
      for (const file of [`street-${mood}.jpg`, `ground-${mood}.jpg`])
        expect(existsSync(join(folder('streets'), file)), file).toBe(true);
  });

  it('by day there is daylight only, as it was calculated', () => {
    expect(lightLayers(INFO, STATE)).toEqual({ day: [1, 1, 1] });
    const [day, ...more] = layersOf(INFO, 'Body', lightLayers(INFO, STATE), 'day');
    expect(more).toEqual([]);
    expect(day?.color[0]).toBe(INFO.light['Body']?.['day']?.scale);
  });

  it('at night the screens shine with their color and size', () => {
    const layers = lightLayers(INFO, NIGHT);
    expect(Object.keys(layers)).toEqual(['night', 'ambient', 'glowIc', 'glowIvi']);
    const [r = 0, g = 0] = layers['glowIc'] ?? [];
    expect(r / g).toBeCloseTo(2, 9);
    const small = lightLayers(INFO, {
      ...NIGHT,
      cluster: { width: 146.015, height: 109.51, on: true },
    });
    expect(small['glowIc']?.[0]).toBeCloseTo(r / 2, 6);
    expect(lightLayers(INFO, { ...NIGHT, center: null })['glowIvi']).toBeUndefined();
  });

  it('at dusk there is the light of the evening, and less of the lines and screens', () => {
    const dusk: CabinState = { ...STATE, mood: 'dusk' };
    const layers = lightLayers(INFO, dusk);
    expect(Object.keys(layers)).toEqual(['dusk', 'ambient', 'glowIc', 'glowIvi']);
    const of = (state: CabinState, layer: string) =>
      layersOf(INFO, 'Body', lightLayers(INFO, state), state.mood).find((l) =>
        l.light.endsWith(layer),
      )?.color[0] ?? 0;
    expect(of(dusk, 'dusk')).toBeGreaterThan(INFO.light['Body']?.['dusk']?.scale ?? Infinity);
    expect(of(dusk, 'ambient')).toBeLessThan(of(NIGHT, 'ambient'));
    expect(of(dusk, 'ambient')).toBeGreaterThan(0);
  });

  it('the light lines take the color of the screens, a color of their own, or are off', () => {
    const c = ambientColor('screens', NIGHT.glow)!;
    expect(Math.max(...c)).toBe(1);
    // Purer than the mean of the screens.
    expect(c[2]).toBeLessThan(0.03 / 0.12);
    expect(ambientColor('screens', { cluster: BLACK, center: BLACK })).toEqual([1, 0.95, 0.88]);
    expect(ambientColor('#ff0000', NIGHT.glow)).toEqual([1, 0, 0]);
    expect(ambientColor('off', NIGHT.glow)).toBeNull();
    expect(lightLayers(INFO, { ...NIGHT, ambient: 'off' })['ambient']).toBeUndefined();
    const off = cabinProps(INFO, { ...NIGHT, ambient: 'off' });
    expect(off['material.Body.Ambient.emissiveIntensity']).toBe(0);
  });

  it('writes light as a display color', () => {
    expect(hexOf([1, 0, 0.2158605])).toBe('#FF0080FF');
    expect(hexOf([4, -1, 0])).toBe('#FF0000FF');
  });
});

describe('07.15 a two-wheeler', () => {
  const { info } = CARS.motorcycle;
  const bike: CabinState = {
    ...STATE,
    cluster: { width: 108, height: 64.8, on: true },
    center: null,
    trim: 'graphite',
  };

  it('stands on the road of the mood, and its mirrors show the street, darker', () => {
    for (const mood of ['day', 'dusk', 'night'] as const) {
      const p = cabinProps(info, { ...bike, mood });
      expect(p['material.Ground.baseColorMap']).toBe(`ground-${mood}`);
      expect(p['material.Mirrors.baseColorMap']).toBe(`street-${mood}`);
      const gray = (key: string): number => parseInt(String(p[key]).slice(1, 3), 16);
      expect(gray('material.Mirrors.baseColor')).toBeLessThan(gray('material.Street.baseColor'));
    }
    expect(cabinProps(INFO, STATE)).not.toHaveProperty(['material.Ground.baseColorMap']);
  });

  it('has a housing without a pocket, no light lines, and one screen that shines', () => {
    const p = cabinProps(info, { ...bike, mood: 'night' });
    expect((p['part.IcTR.position'] as number[])[0]).toBeCloseTo((0.108 - 0.15408) / 2, 9);
    expect(p).not.toHaveProperty(['part.IcR.position']);
    expect(p).not.toHaveProperty(['material.Body.Ambient.emissive']);
    const layers = lightLayers(info, { ...bike, mood: 'night' });
    const names = Object.keys(info.light['Body'] ?? {});
    expect(names).not.toContain('ambient');
    expect(layersOf(info, 'Body', layers, 'night').map((l) => l.light)).toEqual([
      'Body-night',
      'Body-glowIc',
    ]);
  });

  it('by day has the brightness of the street picture', () => {
    const day = info.dayEyes ?? 1;
    expect(day).toBeLessThan(1);
    expect(lightLayers(info, bike)).toEqual({ day: [day, day, day] });
  });
});

describe('07.15 the cabin fits its displays', () => {
  it('the size that was modeled moves nothing', () => {
    const p = fitParts('Ic', { width: 292.03, height: 109.51 }, SIZE);
    for (const n of p['part.IcGlass.scale'] as number[]) expect(n).toBeCloseTo(1, 12);
    for (const [key, v] of Object.entries(p))
      if (key.endsWith('.position')) for (const n of v as number[]) expect(n).toBeCloseTo(0, 12);
  });

  it('a smaller one moves its corners in, and the glass has exactly its size', () => {
    const p = fitParts('Ic', { width: 154.08, height: 85.92 }, SIZE);
    const dx = (0.15408 - 0.29203) / 2;
    const dz = (0.08592 - 0.10951) / 2;
    const near = (key: string, wanted: number[]): void =>
      (p[key] as number[]).forEach((n, i) => expect(n).toBeCloseTo(wanted[i]!, 12));
    near('part.IcTR.position', [dx, dz, 0]);
    near('part.IcBL.position', [-dx, -dz, 0]);
    expect((p['part.IcGlass.scale'] as number[])[0]! * 0.29203).toBeCloseTo(0.15408, 9);
    const center = fitParts('Ivi', { width: 200, height: 100 }, INFO.modeled.center ?? []);
    expect(center['part.IviR.position']).toBeUndefined();
  });

  it('shows the console with or without a center screen, and opens the glass of running displays', () => {
    const both = cabinProps(INFO, STATE);
    expect(both['part.WithCenter.visible']).toBe(true);
    expect(both['part.WithoutCenter.visible']).toBe(false);
    expect(both['material.IcGlass.window']).toBe(true);
    const one = cabinProps(INFO, {
      ...STATE,
      center: null,
      cluster: { ...STATE.cluster, on: false },
    });
    expect(one['part.WithoutCenter.visible']).toBe(true);
    expect(one['material.IcGlass.window']).toBe(false);
    expect(one['material.IviGlass.window']).toBeUndefined();
  });

  it('every lit material takes the light of its group, a trim only another color', () => {
    const props = cabinProps(INFO, STATE);
    for (const name of INFO.materials)
      expect(INFO.light[(props[`material.${name}.emissiveMap`] as string).slice(6)]).toBeDefined();
    expect(props['material.Body.Leather.emissive']).toBeUndefined();
    const dark = cabinProps(INFO, { ...STATE, trim: 'dark' });
    expect(dark['material.Body.Leather.emissive']).toMatch(/^#[0-9A-F]{8}$/);
  });

  it('colors for every group are found by the name of the material', () => {
    const { info } = CARS.coupe;
    const props = cabinProps(info, { ...STATE, trim: 'cognac' });
    const threads = info.materials.filter((m) => m.endsWith('.Thread'));
    expect(threads.length).toBeGreaterThan(1);
    for (const m of threads)
      expect(props[`material.${m}.emissive`]).toBe(info.trims['cognac']?.['*.Thread']);
    // A trim names only materials that the car has.
    for (const car of VEHICLES)
      for (const trim of Object.values(CARS[car].info.trims))
        for (const name of Object.keys(trim))
          expect(
            CARS[car].info.materials.some((m) => m === name || m.endsWith(name.replace(/^\*/, ''))),
            `${car} ${name}`,
          ).toBe(true);
  });

  it('a driver on the right gets the pictograms for the mirrored cabin', () => {
    const { left, right } = INFO.marks;
    expect(right).toHaveLength(left.length);
    const props = cabinProps(INFO, { ...STATE, steering: 'right' });
    for (const n of left) expect(props[`part.${n}.visible`]).toBe(false);
    for (const n of right) expect(props[`part.${n}.visible`]).toBe(true);
  });
});
