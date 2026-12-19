import { describe, expect, it } from 'vitest';
import { check, compile, evaluate, type CheckEnv, type ExprType, type Value } from './index';
import { makeEnv, run } from './test-utils';

const T = Date.UTC(2026, 11, 10, 14, 5, 9);

const ROOTS: Readonly<Record<string, Value>> = {
  index: 1,
  time: { now: T, ms: 1234 },
  nodes: { track: { value: 25, layoutWidth: 400 } },
  self: { layoutWidth: 40 },
};

const STRINGS = { 'media.trackCount': '{n} tracks', 'media.nothingPlaying': 'Nothing playing' };

interface Example {
  readonly purpose: string;
  readonly source: string;
  readonly value: Value;
  readonly deps: readonly string[];
  readonly locale?: string;
}

/** Every example of 06 § 6.9, with SAMPLE_DATA (speed 88.4, soc 42, 3 tracks, current null). */
const EXAMPLES: readonly Example[] = [
  {
    purpose: 'Speed text',
    source: 'fixed(data.vehicle.speed, 0)',
    value: '88',
    deps: ['data.vehicle.speed'],
  },
  {
    purpose: 'Gauge needle rotation',
    source: 'mapRange(data.vehicle.speed, 0, 240, -135, 135, true)',
    value: -135 + 270 * (88.4 / 240),
    deps: ['data.vehicle.speed'],
  },
  {
    purpose: 'Warning rule',
    source: "data.vehicle.speed > 120 && data.vehicle.gear != 'R'",
    value: false,
    deps: ['data.vehicle.speed'],
  },
  {
    purpose: 'Clock (en-US)',
    source: "formatTime(time.now, locale == 'en-US' ? 'h:mm A' : 'HH:mm')",
    value: '2:05 PM',
    deps: ['time.now', 'locale', 'locale'],
  },
  {
    purpose: 'Clock (de-DE)',
    source: "formatTime(time.now, locale == 'en-US' ? 'h:mm A' : 'HH:mm')",
    value: '14:05',
    deps: ['time.now', 'locale', 'locale'],
    locale: 'de-DE',
  },
  {
    purpose: 'Track count',
    source: "t('media.trackCount', { n: count(data.media.tracks) })",
    value: '3 tracks',
    deps: ['data.media.tracks', 'locale'],
  },
  {
    purpose: 'Selected row',
    source: 'index == data.media.currentIndex',
    value: true,
    deps: ['index', 'data.media.currentIndex'],
  },
  {
    purpose: 'Range text',
    source: "format('{0} km', formatNumber(data.vehicle.rangeKm))",
    value: '12,346 km',
    deps: ['data.vehicle.rangeKm', 'locale'],
  },
  {
    purpose: 'Range text (de-DE)',
    source: "format('{0} km', formatNumber(data.vehicle.rangeKm))",
    value: '12.346 km',
    deps: ['data.vehicle.rangeKm', 'locale'],
    locale: 'de-DE',
  },
  {
    purpose: 'Fallback',
    source: "data.media.current.title ?? t('media.nothingPlaying')",
    value: 'Nothing playing',
    deps: ['data.media.current.title', 'locale'],
  },
  {
    purpose: 'Slider thumb x',
    source: 'mapRange(nodes.track.value, 0, 100, 0, nodes.track.layoutWidth - self.layoutWidth)',
    value: 90,
    deps: ['nodes.track.value', 'nodes.track.layoutWidth', 'self.layoutWidth'],
  },
  {
    purpose: 'Battery color',
    source: "data.ev.soc < 20 ? '#FF3B30FF' : mix('#F5C400FF', '#34C759FF', data.ev.soc / 100)",
    value: '#B7C73CFF',
    deps: ['data.ev.soc', 'data.ev.soc'],
  },
];

describe('06.9 examples', () => {
  for (const ex of EXAMPLES) {
    it(`06.9 ${ex.purpose}: ${ex.source}`, () => {
      const locale = ex.locale ?? 'en-US';
      const env = makeEnv({ ...ROOTS, locale }, { locale, strings: STRINGS });
      expect(run(ex.source, env)).toEqual(ex.value);
      expect(env.deps).toEqual(ex.deps);
    });
  }

  it('06.9 battery color is red below 20 %', () => {
    const env = makeEnv({ data: { ev: { soc: 12 } } });
    expect(
      run("data.ev.soc < 20 ? '#FF3B30FF' : mix('#F5C400FF', '#34C759FF', data.ev.soc / 100)", env),
    ).toBe('#FF3B30FF');
  });

  it('06.9 every example passes the static checker', () => {
    const num: ExprType = { kind: 'number' };
    const str: ExprType = { kind: 'string' };
    const obj = (fields: Record<string, ExprType>): ExprType => ({ kind: 'object', fields });
    const env: CheckEnv = {
      roots: {
        data: obj({
          vehicle: obj({ speed: num, gear: str, rangeKm: num }),
          ev: obj({ soc: num }),
          media: obj({
            currentIndex: num,
            current: obj({ title: str }),
            tracks: { kind: 'list', of: obj({ title: str }) },
          }),
        }),
        index: num,
        locale: str,
        time: obj({ now: num, ms: num }),
        nodes: obj({ track: obj({ value: num, layoutWidth: num }) }),
        self: obj({ layoutWidth: num }),
      },
    };
    for (const ex of EXAMPLES) expect(check(ex.source, env), ex.source).toEqual([]);
    expect(check(EXAMPLES[11]?.source ?? '', { ...env, expected: { kind: 'color' } })).toEqual([]);
    expect(check(EXAMPLES[0]?.source ?? '', { ...env, expected: { kind: 'string' } })).toEqual([]);
    expect(check(EXAMPLES[1]?.source ?? '', { ...env, expected: num })).toEqual([]);
  });
});

describe('05.15 determinism', () => {
  const SOURCES = [
    ...EXAMPLES.map((e) => e.source),
    'sin(data.vehicle.speed) * cos(33.3) + atan2(1, 2) + pow(1.1, 7.7) + exp(0.3) + log(7)',
    'str(data) + str([0.1 + 0.2, 1 / 3, 0.0000003])',
    "lighten('#3366CC', 0.17) + darken('#3366CC80', 0.21) + mix('#123', '#FEDCBA', 0.333)",
    'fixed(data.vehicle.rangeKm, 3) + formatNumber(-98765.4321, 2) + pad(index, 5)',
    'lerp([1, 2, 3], [4, 5, 6], 0.3)',
  ];

  it('05.15 the same inputs give identical outputs, across evaluations and compilations', () => {
    const results = (): string[] =>
      SOURCES.map((source) => {
        const c = compile(source);
        if (!c.ok) throw new Error(c.error.message);
        const env = makeEnv(ROOTS, { strings: STRINGS });
        const r = evaluate(c.expr, env);
        return JSON.stringify(r) + JSON.stringify(env.deps);
      });
    const first = results();
    for (let i = 0; i < 5; i++) expect(results()).toEqual(first);
  });

  it('05.15 compiled expressions give identical outputs on every evaluation', () => {
    for (const source of SOURCES) {
      const c = compile(source);
      if (!c.ok) throw new Error(c.error.message);
      const env = makeEnv(ROOTS, { strings: STRINGS });
      const a = evaluate(c.expr, env);
      const b = evaluate(c.expr, env);
      expect(b, source).toEqual(a);
    }
  });

  it('05.15 colors and transcendental results are stable to 1e-9', () => {
    expect(run("mix('#F5C400FF', '#34C759FF', 0.42)")).toBe('#B7C73CFF');
    expect(run("lighten('#3366CCFF', 0.1)")).toBe('#5085EEFF');
    expect(run('sin(10)')).toBeCloseTo(0.17364817766693033, 9);
  });
});
