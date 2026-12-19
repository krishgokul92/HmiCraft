import { describe, expect, it } from 'vitest';

import { dataRows, designValueOf, shortValue } from './DataPanel';

describe('07.10 Data panel', () => {
  it('uses designValue, then the signal midpoint, then the value (05.16)', () => {
    expect(designValueOf({ kind: 'signal', min: 0, max: 180, designValue: 88 })).toBe(88);
    expect(designValueOf({ kind: 'signal', min: 0, max: 180 })).toBe(90);
    expect(designValueOf({ kind: 'signal', type: 'integer', min: 0, max: 5 })).toBe(3);
    expect(designValueOf({ kind: 'value', value: 'D' })).toBe('D');
  });

  it('lists sources and fields as a sorted tree', () => {
    const rows = dataRows([
      {
        name: 'vehicle',
        fields: { speed: { kind: 'signal', min: 0, max: 10 }, gear: { value: 'D' } },
      },
      { name: 'media', fields: { now: { fields: { index: { value: 2 } } } } },
    ]);
    expect(rows.map((r) => `${'  '.repeat(r.depth)}${r.path}`)).toEqual([
      'data.media',
      '  data.media.now',
      '    data.media.now.index',
      'data.vehicle',
      '  data.vehicle.gear',
      '  data.vehicle.speed',
    ]);
    expect(rows.at(-1)!.designValue).toBe(5);
  });

  it('shows values compactly', () => {
    expect(shortValue([1, 2, 3])).toBe('[3 items]');
    expect(shortValue(1 / 3)).toBe('0.333');
    expect(shortValue('kmh')).toBe('"kmh"');
    expect(shortValue({ a: 1 })).toBe('{1 fields}');
    expect(shortValue(undefined)).toBe('—');
  });
});
