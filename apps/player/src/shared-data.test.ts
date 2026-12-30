/** 07 § 7.15 two projects in one vehicle: what they have in common. */
import type { BundleDocument } from '@hmicraft/schema';
import { describe, expect, it } from 'vitest';

import { fieldTypes, following, isShared, sharedFields } from './shared-data';

const bundle = (docs: Record<string, object>): BundleDocument =>
  ({
    project: {},
    documents: [
      { format: 'hmicraft.screen', id: 'scr_a' },
      ...Object.entries(docs).map(([name, fields]) => ({ format: 'hmicraft.data', name, fields })),
    ],
    assets: [],
  }) as unknown as BundleDocument;

const FIRST = bundle({
  car: {
    speed: { kind: 'signal', wave: 'sine', min: 0, max: 200 },
    gear: { kind: 'value', type: 'string', value: 'D' },
    tires: { kind: 'object', fields: { left: { kind: 'value', type: 'number', value: 2.3 } } },
    tracks: { kind: 'value', type: 'list', value: [] },
  },
});
const OTHER = bundle({
  car: {
    speed: { kind: 'sequence', type: 'integer', source: 'ast_a', column: 'v', designValue: 80 },
    gear: { kind: 'value', type: 'number', value: 1 },
    tires: {
      kind: 'object',
      fields: { left: { kind: 'value', type: 'number', value: 1, can: { message: 'T' } } },
    },
    tracks: { kind: 'value', type: 'list', value: [1] },
    volume: { kind: 'signal', min: 3, max: 9 },
  },
  climate: { fan: { kind: 'value', type: 'integer', value: 2 } },
});

describe('07.15 data that two projects share', () => {
  it('is what has the same path and type in both', () => {
    expect(fieldTypes(FIRST).get('data.car.tires.left')).toBe('number');
    const shared = sharedFields(FIRST, OTHER);
    expect(shared.values).toEqual(['data.car.speed', 'data.car.tires.left']);
    expect([...shared.all]).toEqual(['data.car.speed', 'data.car.tires.left', 'data.car.tracks']);
    expect(
      ['data.car.tracks', 'data.car.tracks.0.title', 'data.car.gear', 'data.car'].map((p) =>
        isShared(shared, p),
      ),
    ).toEqual([true, true, false, false]);
  });

  it('comes from the first one: the other has no waves and recordings for it', () => {
    const { documents } = following(OTHER, sharedFields(FIRST, OTHER).values) as unknown as {
      documents: { fields: Record<string, { fields?: object }> }[];
    };
    const [, car, climate] = documents;
    expect(car!.fields).toMatchObject({
      speed: { kind: 'value', type: 'integer', value: 80 },
      tires: { fields: { left: { kind: 'value', type: 'number', value: 1 } } },
      volume: { kind: 'signal' },
    });
    expect(car!.fields['tires']!.fields).not.toHaveProperty('left.can');
    expect(climate).toEqual((OTHER as unknown as { documents: object[] }).documents[2]);
  });
});
