import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PROBLEM_CODES, createValidator, type Problem } from './index';
import { PACKAGE_ROOT, fixtureFiles, readJson } from './test-utils';

const validator = createValidator();

interface Expected {
  code: string;
  path: string;
  severity?: 'error' | 'warning';
}

function summary(problems: readonly Problem[]): string[] {
  return problems.map((p) => `${p.severity} ${p.code} ${p.path}`).sort();
}

describe('valid fixtures', () => {
  for (const file of fixtureFiles('valid')) {
    it(`04.6 ${file} has no problems`, () => {
      const problems = validator.validate(readJson(join(PACKAGE_ROOT, 'fixtures/valid', file)));
      expect(summary(problems)).toEqual([]);
    });
  }
});

describe('invalid fixtures', () => {
  const expected = readJson(join(PACKAGE_ROOT, 'fixtures/invalid/expected.json')) as Record<
    string,
    Expected[]
  >;
  const files = fixtureFiles('invalid');

  it('every invalid fixture has expectations', () => {
    expect(Object.keys(expected).sort()).toEqual(files);
  });

  for (const file of files) {
    it(`04.6 ${file} reports exactly the expected problems`, () => {
      const problems = validator.validate(readJson(join(PACKAGE_ROOT, 'fixtures/invalid', file)));
      const want = (expected[file] ?? [])
        .map((e) => `${e.severity ?? 'error'} ${e.code} ${e.path}`)
        .sort();
      expect(summary(problems)).toEqual(want);
    });
  }
});

describe('validator', () => {
  it('04.6 problems carry docId and the innermost nodeId', () => {
    const [problem] = validator.validate(
      readJson(join(PACKAGE_ROOT, 'fixtures/invalid/bad-enum.screen.json')),
    );
    expect(problem).toMatchObject({ docId: 'scr_bad', nodeId: 'n_r', severity: 'error' });
    expect(problem?.message).toContain('"leftRight"');
  });

  it('04.6 layer 1: invalid JSON text is reported, not thrown', () => {
    const { doc, problems } = validator.validateText('{ "format": ');
    expect(doc).toBeUndefined();
    expect(problems).toHaveLength(1);
    expect(problems[0]?.code).toBe(PROBLEM_CODES.invalidJson);
  });

  it('04.6 validateText validates parsed documents', () => {
    const text = readFileSync(join(PACKAGE_ROOT, 'fixtures/valid/home.screen.json'), 'utf8');
    expect(validator.validateText(text).problems).toEqual([]);
  });

  it('non-objects and documents without format are rejected', () => {
    expect(validator.validate([])[0]?.code).toBe(PROBLEM_CODES.missingFormat);
    expect(validator.validate({ id: 'scr_x' })[0]?.code).toBe(PROBLEM_CODES.missingFormat);
  });

  it('02.3 value kinds: $t is only valid on text and string props', () => {
    const doc = {
      format: 'hmicraft.screen',
      formatVersion: 1,
      id: 'scr_t',
      name: 'T',
      root: { id: 'n_root', type: 'group', name: 'root', props: { opacity: { $t: 'home.title' } } },
    };
    const problems = validator.validate(doc);
    expect(summary(problems)).toEqual(['error schema.invalidValue /root/props/opacity']);
    expect(problems[0]?.message).toBe('Invalid value: expected number');
  });

  it('02.3 a $bind with a typo in its keys is an invalid value', () => {
    const problems = validator.validateFragment('urn:hmicraft:schema:common:1#/$defs/Value', {
      $bind: 'data.x',
      fallbak: 1,
    });
    expect(summary(problems)).toEqual(['error schema.invalidValue ']);
  });

  it('validateFragment checks single definitions', () => {
    expect(
      validator.validateFragment('urn:hmicraft:schema:logic:1#/$defs/Trigger', {
        on: 'click',
        do: [{ action: 'navigate', to: 'scr_x' }],
      }),
    ).toEqual([]);
    expect(
      summary(
        validator.validateFragment('urn:hmicraft:schema:logic:1#/$defs/Trigger', { on: 'click' }),
      ),
    ).toEqual(['error schema.required /do']);
  });

  it('04.6 reference problems use the ref.* prefix, like the model (10.5 question 9)', () => {
    expect(PROBLEM_CODES.unknownState).toBe('ref.unknownState');
    const prefixes = new Set(Object.values(PROBLEM_CODES).map((c) => c.split('.')[0]));
    expect([...prefixes].sort()).toEqual(['format', 'parse', 'ref', 'schema', 'semantic']);
  });

  it('02.12 asset stats: model maxTextureSize and bounds, environment size; all optional', () => {
    const asset = (kind: string, extra: Record<string, unknown>) => ({
      format: 'hmicraft.asset',
      formatVersion: 1,
      id: 'ast_x',
      kind,
      ...extra,
    });
    // Metas written before these fields existed stay valid.
    expect(validator.validate(asset('model', { stats: { triangles: 3 } }))).toEqual([]);
    expect(validator.validate(asset('environment', { mapping: 'equirect' }))).toEqual([]);
    expect(
      validator.validate(
        asset('model', {
          stats: { maxTextureSize: 0, bounds: { min: [-1, 0, -1.5], max: [1, 1.2, 1.5] } },
        }),
      ),
    ).toEqual([]);
    expect(
      validator.validate(
        asset('environment', {
          mapping: 'cube',
          stats: { width: 512, height: 512, faces: 6, levels: 10 },
        }),
      ),
    ).toEqual([]);
    expect(summary(validator.validate(asset('environment', { stats: { width: 4 } })))).toEqual([
      'error schema.required /stats/height',
    ]);
    expect(
      summary(
        validator.validate(
          asset('model', { stats: { bounds: { min: [0, 0, 0], max: [1, 1, 1], center: 1 } } }),
        ),
      ),
    ).toEqual(['warning schema.unknownKey /stats/bounds/center']);
  });

  it('04.2 ids: prefix plus 1–32 base62 characters', () => {
    const ref = 'urn:hmicraft:schema:common:1#/$defs/ScreenId';
    expect(validator.validateFragment(ref, 'scr_home')).toEqual([]);
    expect(validator.validateFragment(ref, `scr_${'a'.repeat(32)}`)).toEqual([]);
    expect(validator.validateFragment(ref, `scr_${'a'.repeat(33)}`)).not.toEqual([]);
    expect(validator.validateFragment(ref, 'scr_a-b')).not.toEqual([]);
    expect(validator.validateFragment(ref, 'cmp_home')).not.toEqual([]);
  });
});

describe('no runtime code generation', () => {
  it('09.7 validates without evaluating code, so it works under a CSP without unsafe-eval', () => {
    const real = globalThis.Function;
    const blocked = new Proxy(real, {
      apply: () => {
        throw new EvalError('Function() is blocked');
      },
      construct: () => {
        throw new EvalError('new Function() is blocked');
      },
    });
    globalThis.Function = blocked;
    try {
      const fresh = createValidator();
      const files = fixtureFiles('valid');
      expect(files.length).toBeGreaterThan(0);
      for (const file of files) {
        expect(fresh.validate(readJson(join(PACKAGE_ROOT, 'fixtures/valid', file)))).toEqual([]);
      }
      expect(
        fresh.validateFragment('urn:hmicraft:schema:common:1#/$defs/Gradient', { nope: 1 }).length,
      ).toBeGreaterThan(0);
    } finally {
      globalThis.Function = real;
    }
  });
});
