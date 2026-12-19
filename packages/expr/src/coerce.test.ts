import { getPropDef } from '@hmicraft/schema';
import { describe, expect, it } from 'vitest';
import { coerce, exprTypeOfProp, type CoerceResult, type PropTypeSpec, type Value } from './index';

function accepted(value: Value, prop: Parameters<typeof coerce>[1]): Value {
  const r: CoerceResult = coerce(value, prop);
  if (!r.ok) expect.fail(`coerce(${JSON.stringify(value)}) failed: ${r.error.message}`);
  return r.value;
}

function rejected(value: Value, prop: Parameters<typeof coerce>[1]): string {
  const r = coerce(value, prop);
  if (r.ok)
    expect.fail(
      `expected coerce(${JSON.stringify(value)}) to fail, got ${JSON.stringify(r.value)}`,
    );
  expect(r.error.code).toBe('expr.assign');
  return r.error.message;
}

describe('06.6 assigning results to props', () => {
  it('06.6 number accepts finite numbers only', () => {
    expect(accepted(12.5, 'number')).toBe(12.5);
    expect(Object.is(accepted(-0, 'number'), 0)).toBe(true);
    expect(rejected('12', 'number')).toBe('Cannot assign a string to a number prop');
    rejected(null, 'number');
    rejected(true, 'number');
    expect(rejected(Number.NaN, 'number')).toContain('not finite');
    rejected(Infinity, 'number');
  });

  it('06.6 integer rounds half away from zero', () => {
    expect([2.5, -2.5, 2.4999, -0.4].map((v) => accepted(v, 'integer'))).toEqual([3, -3, 2, 0]);
    rejected('3', 'integer');
  });

  it('06.6 boolean accepts anything, by truthiness', () => {
    expect([0, 1, '', 'x', null, [], {}, Number.NaN].map((v) => accepted(v, 'boolean'))).toEqual([
      false,
      true,
      false,
      true,
      false,
      true,
      true,
      false,
    ]);
  });

  it('06.6 string and text accept anything, through str()', () => {
    expect(accepted('a', 'string')).toBe('a');
    expect(accepted(1.5, 'text')).toBe('1.5');
    expect(accepted(null, 'string')).toBe('');
    expect(accepted([1, { a: true }], 'text')).toBe('[1,{"a":true}]');
  });

  it('06.6 color accepts #RGB, #RRGGBB and #RRGGBBAA, normalized to #RRGGBBAA', () => {
    expect(accepted('#f00', 'color')).toBe('#FF0000FF');
    expect(accepted('#ff3b30', 'color')).toBe('#FF3B30FF');
    expect(accepted('#FF3B3080', 'color')).toBe('#FF3B3080');
    for (const bad of ['red', '#ff', '#ff3b3', '#ff3b30f', 'FF3B30', '#gg0000']) {
      expect(rejected(bad, 'color')).toContain('is not #RGB');
    }
    rejected(0xff0000, 'color');
  });

  it('06.6 paint accepts a color or a gradient object', () => {
    expect(accepted('#000', 'paint')).toBe('#000000FF');
    const gradient = {
      type: 'linear',
      angle: 90,
      stops: [
        { at: 0, color: '#1e2a3a' },
        { at: 1, color: '#0B0F16FF' },
      ],
    };
    expect(accepted(gradient, 'paint')).toEqual({
      type: 'linear',
      angle: 90,
      stops: [
        { at: 0, color: '#1E2A3AFF' },
        { at: 1, color: '#0B0F16FF' },
      ],
    });
    const radial = { type: 'radial', center: [0.5, 0.5], radius: 0.5, stops: gradient.stops };
    expect(accepted(radial, 'paint')).toMatchObject({
      type: 'radial',
      center: [0.5, 0.5],
      radius: 0.5,
    });
    expect(rejected({ ...gradient, type: 'diamond' }, 'paint')).toContain(
      'linear, radial or conic',
    );
    expect(rejected({ ...gradient, stops: [gradient.stops[0] ?? null] }, 'paint')).toContain(
      'at least 2 stops',
    );
    expect(rejected({ ...gradient, extra: 1 }, 'paint')).toContain("unknown gradient key 'extra'");
    expect(rejected({ ...gradient, center: [0, 0] }, 'paint')).toContain(
      "unknown gradient key 'center'",
    );
    expect(
      rejected(
        {
          ...gradient,
          stops: [
            { at: 0, color: 'red' },
            { at: 2, color: '#000' },
          ],
        },
        'paint',
      ),
    ).toContain('invalid stop color');
    expect(rejected({ ...radial, radius: -1 }, 'paint')).toContain('radius');
    rejected('nope', 'paint');
    rejected(5, 'paint');
  });

  it('06.6 vec2 and vec3 accept lists of 2 and 3 numbers', () => {
    expect(accepted([1, 2], 'vec2')).toEqual([1, 2]);
    expect(accepted([1, 2, 3], 'vec3')).toEqual([1, 2, 3]);
    rejected([1, 2, 3], 'vec2');
    rejected([1, '2'], 'vec2');
    rejected([1, Number.NaN], 'vec2');
    rejected(1, 'vec3');
  });

  it('06.6 corners and insets accept a number or a list of 4 numbers', () => {
    expect(accepted(8, 'corners')).toBe(8);
    expect(accepted([1, 2, 3, 4], 'insets')).toEqual([1, 2, 3, 4]);
    rejected([1, 2, 3], 'corners');
    rejected('8', 'insets');
  });

  it('06.6 size accepts a number, "hug" or "fill"', () => {
    expect([10, 'hug', 'fill'].map((v) => accepted(v, 'size'))).toEqual([10, 'hug', 'fill']);
    rejected('auto', 'size');
  });

  it('06.6 enum accepts members of the enum', () => {
    const spec: PropTypeSpec = { type: 'enum', values: ['left', 'center', 'right'] };
    expect(accepted('center', spec)).toBe('center');
    expect(rejected('middle', spec)).toContain('not one of left, center, right');
    rejected(1, spec);
    expect(accepted('anything', 'enum')).toBe('anything');
  });

  it('06.6 assetRef and docRef accept ids of the right kind; null where nullable', () => {
    expect(accepted('ast_logo1', 'assetRef')).toBe('ast_logo1');
    rejected('logo', 'assetRef');
    rejected(null, 'assetRef');
    expect(accepted(null, { type: 'assetRef', nullable: true })).toBe(null);
    expect(accepted('scr_home', 'docRef')).toBe('scr_home');
    expect(accepted('cmp_button', { type: 'docRef', docKind: 'component' })).toBe('cmp_button');
    expect(rejected('scr_home', { type: 'docRef', docKind: 'component' })).toContain(
      'component id',
    );
    expect(accepted(null, { type: 'docRef', nullable: true, docKind: 'screen' })).toBe(null);
  });

  it('06.6 list and object accept lists and objects', () => {
    expect(accepted([1, 'a'], 'list')).toEqual([1, 'a']);
    expect(accepted({ a: 1 }, 'object')).toEqual({ a: 1 });
    rejected({}, 'list');
    rejected([], 'object');
    rejected(null, 'object');
  });

  it('06.6 null is accepted for any nullable prop', () => {
    expect(accepted(null, { type: 'number', nullable: true })).toBe(null);
    expect(accepted(null, { type: 'string', nullable: true })).toBe(null);
  });

  it('06.6 PropDef from @hmicraft/schema is accepted as is', () => {
    const fill = getPropDef('rect', 'fill');
    const opacity = getPropDef('rect', 'opacity');
    if (fill === undefined || opacity === undefined) throw new Error('props.json changed');
    expect(accepted('#abc', fill)).toBe('#AABBCCFF');
    expect(accepted(0.5, opacity)).toBe(0.5);
    rejected('x', opacity);
  });

  it('06.6 exprTypeOfProp gives the checker type of a prop', () => {
    expect(exprTypeOfProp('integer')).toEqual({ kind: 'number' });
    expect(exprTypeOfProp('color')).toEqual({ kind: 'color' });
    expect(exprTypeOfProp('vec3')).toEqual({ kind: 'list', of: { kind: 'number' } });
    expect(exprTypeOfProp('enum')).toEqual({ kind: 'string' });
    expect(exprTypeOfProp('size')).toEqual({ kind: 'any' });
    expect(exprTypeOfProp({ type: 'number', nullable: true })).toEqual({ kind: 'any' });
  });
});
