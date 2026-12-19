import { describe, expect, it } from 'vitest';
import { compile, evaluate, evaluateInto, type EvalOutput } from './index';
import { errorText, makeEnv, run, runError } from './test-utils';

function deps(source: string, roots: Parameters<typeof makeEnv>[0] = {}): string[] {
  const env = makeEnv(roots);
  run(source, env);
  return env.deps;
}

describe('06.4 scope', () => {
  it('06.4 every root name is read through EvalEnv.root', () => {
    const roots = {
      param: { label: 'L' },
      item: { title: 'T' },
      index: 3,
      self: { opacity: 0.5 },
      parent: { layoutWidth: 200 },
      nodes: { gauge: { opacity: 1 } },
      state: { speedMode: 'eco' },
      theme: 'dark',
      locale: 'de-DE',
      screen: { width: 1920, height: 720 },
      device: { id: 'dev_a', class: 'cluster' },
      time: { now: 1_700_000_000_000, ms: 1500 },
      event: { index: 2 },
    };
    const source =
      '[param.label, item.title, index, self.opacity, parent.layoutWidth, nodes.gauge.opacity, state.speedMode, theme, locale, screen.width, device.class, time.ms, event.index]';
    expect(run(source, makeEnv(roots))).toEqual([
      'L',
      'T',
      3,
      0.5,
      200,
      1,
      'eco',
      'dark',
      'de-DE',
      1920,
      'cluster',
      1500,
      2,
    ]);
  });

  it('06.4 PI is built in and is not a dependency', () => {
    const env = makeEnv();
    expect(run('PI', env)).toBe(Math.PI);
    expect(run('PI * 2', env)).toBe(Math.PI * 2);
    expect(env.deps).toEqual([]);
  });

  it('06.4 a root that is not available here is expr.unknownName at the name', () => {
    const source = '1 + item.title';
    const e = runError(source);
    expect(e.code).toBe('expr.unknownName');
    expect(errorText(source, e)).toBe('item');
    expect(runError('foo').code).toBe('expr.unknownName');
    expect(runError('round').code).toBe('expr.unknownName');
  });

  it('06.4 unknown functions and wrong arity are compile errors at the call', () => {
    const c1 = compile('1 + foo(2)');
    expect(c1.ok).toBe(false);
    if (!c1.ok) expect(c1.error).toMatchObject({ code: 'expr.unknownFunction', start: 4, end: 7 });
    const c2 = compile('map(data.list)');
    if (!c2.ok) expect(c2.error.message).toContain('later version');
    const c3 = compile('x + clamp(1, 2)');
    expect(c3.ok).toBe(false);
    if (!c3.ok) {
      expect(c3.error).toMatchObject({ code: 'expr.arity', start: 4, end: 15 });
      expect(c3.error.message).toBe('clamp() takes 3 arguments, got 2');
    }
    const c4 = compile('min()');
    if (!c4.ok) expect(c4.error.message).toBe('min() takes at least 1 argument, got 0');
    const c5 = compile('round(1, 2, 3)');
    if (!c5.ok) expect(c5.error.message).toBe('round() takes 1 to 2 arguments, got 3');
  });
});

describe('06.7 compile and constants', () => {
  it('06.7 constant is true when nothing changeable is read', () => {
    const constant = (s: string): boolean => {
      const c = compile(s);
      if (!c.ok) throw new Error(c.error.message);
      return c.expr.constant;
    };
    expect(constant('1 + 2 * 3')).toBe(true);
    expect(constant("fixed(PI, 2) + ' rad'")).toBe(true);
    expect(constant("mix('#000000FF', '#FFFFFFFF', 0.5)")).toBe(true);
    expect(constant('random() * 10')).toBe(true);
    expect(constant('1 / 0')).toBe(true);
    expect(constant('data.x')).toBe(false);
    expect(constant('true ? 1 : index')).toBe(false);
    expect(constant("t('a.b')")).toBe(false);
    expect(constant('formatNumber(1)')).toBe(false);
    expect(constant("formatTime(0, 'HH')")).toBe(false);
  });

  it('06.7 a compiled expression is reusable and keeps its source', () => {
    const c = compile('data.ev.soc * 2');
    if (!c.ok) throw new Error(c.error.message);
    expect(c.expr.source).toBe('data.ev.soc * 2');
    expect(evaluate(c.expr, makeEnv())).toEqual({ ok: true, value: 84 });
    expect(evaluate(c.expr, makeEnv({ data: { ev: { soc: 10 } } }))).toEqual({
      ok: true,
      value: 20,
    });
  });

  it('06.7 evaluateInto writes into a reusable result', () => {
    const c = compile('data.ev.soc / x');
    if (!c.ok) throw new Error(c.error.message);
    const out: EvalOutput = { ok: false, value: null, error: null };
    expect(evaluateInto(c.expr, makeEnv({ x: 2 }), out)).toBe(true);
    expect(out).toEqual({ ok: true, value: 21, error: null });
    expect(evaluateInto(c.expr, makeEnv({ x: 0 }), out)).toBe(false);
    expect(out.ok).toBe(false);
    expect(out.value).toBe(null);
    expect(out.error?.code).toBe('expr.divideByZero');
  });

  it('06.7 a host callback may evaluate another expression (re-entrancy)', () => {
    const inner = compile('round(data.ev.soc, 0) + 1');
    const outer = compile("t('k', { n: round(data.ev.soc, 0) }) + round(2.5, 0)");
    if (!inner.ok || !outer.ok) throw new Error('compile failed');
    const env = makeEnv();
    const reentrant = {
      ...env,
      translate: (): string => {
        const r = evaluate(outer.expr, env);
        const s = evaluate(inner.expr, env);
        return `${r.ok ? String(r.value) : 'x'}/${s.ok ? String(s.value) : 'x'}`;
      },
    };
    expect(evaluate(outer.expr, reentrant)).toEqual({ ok: true, value: '⟦k⟧3/433' });
  });
});

describe('06.7 dependency tracking', () => {
  it('06.7 reports the root plus the longest static member chain', () => {
    expect(deps('data.vehicle.speed > 50 && data.vehicle.gear != "R"')).toEqual([
      'data.vehicle.speed',
      'data.vehicle.gear',
    ]);
    expect(deps('count(data.media.tracks)')).toEqual(['data.media.tracks']);
    expect(deps('data')).toEqual(['data']);
  });

  it('06.7 reports every scope root by name', () => {
    const roots = {
      param: { label: 'x' },
      item: { title: 't' },
      index: 1,
      state: { speedMode: 'eco' },
      theme: 'dark',
      time: { now: 0, ms: 0 },
      nodes: { gauge: { opacity: 1 } },
      self: { layoutWidth: 10 },
    };
    expect(
      deps(
        '[param.label, item.title, index, state.speedMode, theme, locale, time.now, time.ms, nodes.gauge.opacity, self.layoutWidth]',
        roots,
      ),
    ).toEqual([
      'param.label',
      'item.title',
      'index',
      'state.speedMode',
      'theme',
      'locale',
      'time.now',
      'time.ms',
      'nodes.gauge.opacity',
      'self.layoutWidth',
    ]);
  });

  it('06.7 numeric list indices appear as path segments', () => {
    expect(deps('data.media.tracks[1].title')).toEqual(['data.media.tracks.1.title']);
    expect(deps('data.media.tracks[index].title', { index: 2 })).toEqual([
      'index',
      'data.media.tracks.2.title',
    ]);
    expect(deps("data['media'].tracks[0]")).toEqual(['data.media.tracks.0']);
  });

  it('06.7 the full static chain is reported even through null', () => {
    expect(deps('data.media.current.title')).toEqual(['data.media.current.title']);
    expect(deps('data.missing[index].x', { index: 0 })).toEqual(['data.missing']);
  });

  it('06.7 keys that cannot be path segments end the path', () => {
    expect(deps("data['weird key']")).toEqual(['data']);
    expect(deps("data['a b'].x.y")).toEqual(['data']);
    expect(deps('data[k].x', { k: 'a.b' })).toEqual(['k', 'data']);
    expect(deps('data[k].x', { k: 'vehicle' })).toEqual(['k', 'data.vehicle.x']);
  });

  it('06.7 dependencies read before an error are still reported', () => {
    const env = makeEnv({ index: 1.5 });
    runError('data.list[index] + data.ev.soc', env);
    expect(env.deps).toEqual(['index', 'data.list']);
    const env2 = makeEnv();
    runError('data.ev.soc + data.vehicle.gear * 2', env2);
    expect(env2.deps).toEqual(['data.ev.soc', 'data.vehicle.gear']);
  });

  it('06.7 branches of ?:, ?? and && are tracked dynamically', () => {
    expect(deps('data.ev.soc < 20 ? data.vehicle.speed : data.vehicle.gear')).toEqual([
      'data.ev.soc',
      'data.vehicle.gear',
    ]);
    expect(deps('data.ev.soc ?? data.vehicle.speed')).toEqual(['data.ev.soc']);
    expect(deps('data.media.current ?? data.vehicle.speed')).toEqual([
      'data.media.current',
      'data.vehicle.speed',
    ]);
    expect(deps('false && data.x')).toEqual([]);
    expect(deps('coalesce(data.ev.soc, data.vehicle.speed)')).toEqual(['data.ev.soc']);
  });

  it('06.7 locale-dependent functions report locale', () => {
    expect(deps("t('k')")).toEqual(['locale']);
    expect(deps('formatNumber(1)')).toEqual(['locale']);
    expect(deps("formatTime(0, 'HH')")).toEqual(['locale']);
    expect(deps('fixed(1, 2) + formatDuration(0)')).toEqual([]);
  });

  it('06.7 random() is not a dependency and gets a call index per evaluation', () => {
    const env = makeEnv({}, { random: (i) => i / 10 });
    expect(run('[random(), random(), random()]', env)).toEqual([0, 0.1, 0.2]);
    expect(env.deps).toEqual([]);
    expect(env.randomCalls).toEqual([0, 1, 2]);
    run('random() + random()', env);
    expect(env.randomCalls).toEqual([0, 1, 2, 0, 1]);
  });
});
