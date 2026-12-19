import { describe, expect, it } from 'vitest';
import {
  FIXED_ROOT_TYPES,
  complete,
  eventPayloadType,
  signatureHelp,
  type CompletionEnv,
  type CompletionItem,
  type CompletionResult,
  type ExprType,
} from './index';

const num: ExprType = { kind: 'number' };
const str: ExprType = { kind: 'string' };
const bool: ExprType = { kind: 'boolean' };
const open: ExprType = { kind: 'object', fields: null };
const obj = (fields: Record<string, ExprType>): ExprType => ({ kind: 'object', fields });
const list = (of: ExprType): ExprType => ({ kind: 'list', of });
const oneOf = (...values: string[]): ExprType => ({ kind: 'string', values });

const STRINGS = {
  'media.trackCount': '{n} tracks',
  'media.nothingPlaying': 'Nothing playing',
  'media.progress': '{elapsed} of {total}',
  'home.title': 'Home',
  'units.kmh': 'km/h',
};

/** A trigger site on a node: everything of 06 § 6.4 except item/index. */
const ENV: CompletionEnv = {
  roots: {
    ...FIXED_ROOT_TYPES,
    data: obj({
      vehicle: obj({ speed: num, gear: str, rangeKm: num }),
      ev: obj({ soc: num }),
      media: obj({
        currentIndex: num,
        current: obj({ title: str }),
        tracks: list(obj({ title: str, artist: str, favorite: bool })),
      }),
      'weird key': num,
    }),
    param: obj({ label: str, variant: oneOf('primary', 'secondary') }),
    state: obj({ speedMode: oneOf('normal', 'warning'), tab: oneOf('home', 'media') }),
    nodes: obj({ track: obj({ value: num, layoutWidth: num }), gauge: open }),
    self: open,
    theme: oneOf('day', 'night'),
    locale: oneOf('en-US', 'de-DE'),
    event: eventPayloadType('swipe'),
  },
  strings: STRINGS,
};

/** Completes at the `|` in `marked` (which is removed). */
function at(marked: string, env: CompletionEnv = ENV): CompletionResult & { source: string } {
  const offset = marked.indexOf('|');
  if (offset < 0) throw new Error('no cursor');
  const source = marked.slice(0, offset) + marked.slice(offset + 1);
  return { ...complete(source, offset, env), source };
}

function labels(marked: string, env: CompletionEnv = ENV): string[] {
  return at(marked, env).items.map((i) => i.label);
}

function find(marked: string, label: string, env: CompletionEnv = ENV): CompletionItem {
  const item = at(marked, env).items.find((i) => i.label === label);
  if (item === undefined) throw new Error(`no item '${label}' at ${marked}`);
  return item;
}

/** Applies the first item (or the one labelled `label`) and returns the new source. */
function accept(marked: string, label?: string, env: CompletionEnv = ENV): string {
  const r = at(marked, env);
  const item = label === undefined ? r.items[0] : r.items.find((i) => i.label === label);
  if (item === undefined) throw new Error(`nothing to accept at ${marked}`);
  return r.source.slice(0, r.from) + (item.insertText ?? item.label) + r.source.slice(r.to);
}

describe('06.8 autocomplete: scope roots, functions and keywords', () => {
  it('06.8 offers roots, PI, functions and keywords at the start of an operand', () => {
    const r = at('|');
    expect(r).toMatchObject({ from: 0, to: 0 });
    const names = r.items.map((i) => i.label);
    expect(names.slice(0, 13)).toEqual([
      'data',
      'device',
      'event',
      'locale',
      'nodes',
      'param',
      'PI',
      'screen',
      'self',
      'state',
      'theme',
      'time',
      'abs',
    ]);
    expect(names).toContain('formatNumber');
    expect(names.slice(-3)).toEqual(['true', 'false', 'null']);
    expect(r.items.map((i) => i.sortText)).toEqual(
      r.items.map((_, i) => String(i).padStart(4, '0')),
    );
  });

  it('06.8 roots carry their kind, type and documentation', () => {
    expect(find('|', 'data')).toMatchObject({ kind: 'root', detail: 'object' });
    expect(find('|', 'theme')).toMatchObject({ kind: 'root', detail: "'day' | 'night'" });
    expect(find('|', 'PI')).toMatchObject({ kind: 'constant', detail: 'number' });
    expect(find('|', 'time').documentation).toContain('time');
    expect(find('|', 'null')).toMatchObject({ kind: 'keyword', detail: 'null' });
  });

  it('06.4 only the roots available at the site are offered', () => {
    const repeater: CompletionEnv = {
      roots: { data: ENV.roots['data'] ?? open, item: open, index: num },
    };
    const names = labels('|', repeater);
    expect(names.slice(0, 4)).toEqual(['data', 'index', 'item', 'PI']);
    expect(names).not.toContain('event');
    expect(find('|', 'item', repeater).kind).toBe('item');
    expect(find('|', 'index', repeater)).toMatchObject({ kind: 'item', detail: 'number' });
  });

  it('06.8 ranks prefix matches first, then case-insensitive, word-start, substring, fuzzy', () => {
    expect(labels('ma|').slice(0, 2)).toEqual(['mapRange', 'max']);
    expect(labels('ma|')).toContain('formatTime');
    expect(labels('Map|')[0]).toBe('mapRange');
    expect(labels('Number|')[0]).toBe('formatNumber');
    expect(labels('fN|')).toContain('formatNumber');
    expect(labels('zzz|')).toEqual([]);
    const r = at('da|');
    expect(r).toMatchObject({ from: 0, to: 2 });
    expect(r.items[0]?.label).toBe('data');
  });

  it('06.8 functions show their signature and insert an opening parenthesis', () => {
    const round = find('rou|', 'round');
    expect(round).toMatchObject({
      kind: 'function',
      detail: 'round(x: number, digits?: integer): number',
      insertText: 'round(',
    });
    expect(round.documentation).toContain('half away from zero');
    expect(accept('rou|')).toBe('round(');
    expect(find('ran|', 'random').insertText).toBe('random()');
    // A call that is already written keeps its parenthesis.
    expect(find('rou|(1)', 'round').insertText).toBeUndefined();
    expect(accept('fixed(data.ev.soc, 0) + rou|nd (1)')).toBe('fixed(data.ev.soc, 0) + round (1)');
  });

  it('06.8 completes after operators, inside calls, lists and parentheses', () => {
    expect(labels('data.vehicle.speed > 120 && da|')[0]).toBe('data');
    expect(labels('formatNumber(|')[0]).toBe('data');
    expect(labels('[1, |')[0]).toBe('data');
    expect(labels('!(|')[0]).toBe('data');
    expect(labels('x ? 1 : |')[0]).toBe('data');
    expect(labels('t("k", { n: |')[0]).toBe('data');
  });

  it('06.8 offers nothing where an operator is expected, or inside a number', () => {
    expect(labels('data.vehicle.speed |')).toEqual([]);
    expect(labels('data.vehicle.speed tr|')).toEqual([]);
    expect(labels('round(1) |')).toEqual([]);
    expect(labels("'abc' |")).toEqual([]);
    expect(labels('12|')).toEqual([]);
    expect(labels('1.|')).toEqual([]);
  });
});

describe('06.8 autocomplete: data paths, params, node names, state groups, event fields', () => {
  it('06.8 completes data paths while typing', () => {
    const r = at('data.veh|');
    expect(r).toMatchObject({ from: 5, to: 8 });
    expect(r.items[0]).toMatchObject({ label: 'vehicle', kind: 'field', detail: 'object' });
    expect(accept('data.veh|')).toBe('data.vehicle');
    expect(labels('data.vehicle.|')).toEqual(['gear', 'rangeKm', 'speed']);
    expect(find('data.vehicle.|', 'speed').detail).toBe('number');
    expect(find('data.media.|', 'tracks').detail).toBe('list<object>');
  });

  it('06.8 replaces the whole word under the cursor', () => {
    const r = at('data.vehicle.sp|eed > 1');
    expect(r).toMatchObject({ from: 13, to: 18 });
    expect(r.items[0]?.label).toBe('speed');
    expect(accept('data.vehicle.ge|ar > 1')).toBe('data.vehicle.gear > 1');
  });

  it('06.8 completes inside unfinished calls and expressions', () => {
    expect(labels('formatNumber(data.|')).toEqual(['ev', 'media', 'vehicle']);
    expect(labels('round(data.ev.|')).toEqual(['soc']);
    expect(labels('(data.ev.|')).toEqual(['soc']);
    expect(labels('-data.ev.|')).toEqual(['soc']);
    expect(labels('data.ev.soc < 20 ? data.vehicle.|')).toEqual(['gear', 'rangeKm', 'speed']);
    expect(labels('mapRange(nodes.track.value, 0, 100, 0, nodes.track.|')).toEqual([
      'layoutWidth',
      'value',
    ]);
  });

  it('06.8 completes through indices and function results (list element types)', () => {
    expect(labels('data.media.tracks[index].|')).toEqual(['artist', 'favorite', 'title']);
    expect(labels('data.media.tracks[0].ti|')).toEqual(['title', 'artist']);
    expect(labels('first(data.media.tracks).|')).toEqual(['artist', 'favorite', 'title']);
    expect(labels('at(data.media.tracks, -1).|')).toEqual(['artist', 'favorite', 'title']);
    expect(labels("data['media'].|")).toEqual(['current', 'currentIndex', 'tracks']);
    expect(labels('{ a: 1, b: 2 }.|')).toEqual(['a', 'b']);
  });

  it('06.8 offers nothing after a dot on non-objects, open objects or unparsable bases', () => {
    expect(labels('data.vehicle.speed.|')).toEqual([]);
    expect(labels('data.media.tracks.|')).toEqual([]);
    expect(labels('self.|')).toEqual([]);
    expect(labels('nope.|')).toEqual([]);
    expect(labels('(1 + .|')).toEqual([]);
    expect(labels('.|')).toEqual([]);
  });

  it('06.8 field names that are not identifiers are offered only as string keys', () => {
    expect(labels('data.|')).not.toContain('weird key');
    expect(labels("data['|")).toEqual(['ev', 'media', 'vehicle', 'weird key']);
    expect(accept("data['we|")).toBe("data['weird key'");
    expect(labels('data[|').slice(0, 4)).toEqual(["'ev'", "'media'", "'vehicle'", "'weird key'"]);
  });

  it('06.8 params, state groups, node names and event fields have their own kinds', () => {
    expect(at('param.|').items.map((i) => [i.label, i.kind, i.detail])).toEqual([
      ['label', 'param', 'string'],
      ['variant', 'param', "'primary' | 'secondary'"],
    ]);
    expect(at('state.|').items.map((i) => [i.label, i.kind, i.detail])).toEqual([
      ['speedMode', 'state', "'normal' | 'warning'"],
      ['tab', 'state', "'home' | 'media'"],
    ]);
    expect(at('nodes.|').items.map((i) => [i.label, i.kind])).toEqual([
      ['gauge', 'node'],
      ['track', 'node'],
    ]);
    const event = at('event.|').items;
    expect(event.map((i) => [i.label, i.kind, i.detail])).toEqual([
      ['direction', 'event', "'left' | 'right' | 'up' | 'down'"],
      ['velocity', 'event', 'number'],
    ]);
    expect(event[1]?.documentation).toContain('px/ms');
    expect(find('time.|', 'now').documentation).toContain('once per second');
    expect(find('device.|', 'class').detail).toBe("'embedded' | 'desktop' | 'android' | 'web'");
  });
});

describe('06.8 autocomplete: string values', () => {
  it("06.8 state.<group> == ' offers the group's states", () => {
    const r = at("state.speedMode == '|");
    expect(r).toMatchObject({ from: 20, to: 20 });
    expect(r.items.map((i) => [i.label, i.kind])).toEqual([
      ['normal', 'state'],
      ['warning', 'state'],
    ]);
    // An unterminated string gets its closing quote.
    expect(accept("state.speedMode == '|")).toBe("state.speedMode == 'normal'");
    expect(accept("state.speedMode != 'wa|")).toBe("state.speedMode != 'warning'");
    // Inside a terminated string, only the content is replaced.
    expect(accept("state.speedMode == 'w|arn' ? 1 : 0", 'warning')).toBe(
      "state.speedMode == 'warning' ? 1 : 0",
    );
    expect(accept('state.tab == "|"', 'media')).toBe('state.tab == "media"');
  });

  it('06.8 after == and != the known values come first, quoted', () => {
    const r = at('state.speedMode != |');
    expect(r.items.slice(0, 3).map((i) => i.label)).toEqual(["'normal'", "'warning'", 'data']);
    expect(accept('state.speedMode == wa|')).toBe("state.speedMode == 'warning'");
  });

  it('06.8 values of theme, locale, device.class, event fields and typeOf()', () => {
    expect(labels("theme == '|")).toEqual(['day', 'night']);
    expect(labels("locale == 'de|")).toEqual(['de-DE']);
    expect(labels("device.class == '|")).toEqual(['embedded', 'desktop', 'android', 'web']);
    expect(labels("event.direction == '|")).toEqual(['left', 'right', 'up', 'down']);
    expect(labels("typeOf(data.vehicle.speed) == 'l|")).toEqual(['list', 'boolean', 'null']);
    expect(labels("data.vehicle.gear == '|")).toEqual([]);
  });

  it("06.8 t('…') offers the string keys, ranked by prefix then by word start", () => {
    const r = at("t('|");
    expect(r.items.map((i) => i.label)).toEqual([
      'home.title',
      'media.nothingPlaying',
      'media.progress',
      'media.trackCount',
      'units.kmh',
    ]);
    expect(r.items[0]).toMatchObject({ kind: 'string', detail: 'Home' });
    expect(labels("t('media.|')")).toEqual([
      'media.nothingPlaying',
      'media.progress',
      'media.trackCount',
    ]);
    expect(labels("t('track|")).toEqual(['media.trackCount']);
    expect(accept("t('track|")).toBe("t('media.trackCount'");
    expect(accept("t('med|')", 'media.trackCount')).toBe("t('media.trackCount')");
    expect(accept('format(t("ho|"), 1)')).toBe('format(t("home.title"), 1)');
    expect(labels("data.x ? t('units.|') : ''")).toEqual(['units.kmh']);
    expect(labels("t('a', '|")).toEqual([]);
    expect(labels("t('|", { roots: {} })).toEqual([]);
  });

  it('06.8 t( without a quote offers the keys quoted', () => {
    expect(labels('t(|').slice(0, 2)).toEqual(["'home.title'", "'media.nothingPlaying'"]);
    expect(accept('t(home|')).toBe("t('home.title'");
  });

  it("06.8 t('key', { … }) offers the text's placeholders", () => {
    const r = at("t('media.trackCount', { |");
    expect(r.items.map((i) => [i.label, i.insertText])).toEqual([['n', 'n: ']]);
    expect(r.items[0]?.documentation).toBe('{n} tracks');
    expect(labels("t('media.progress', { elapsed: 1, |")).toEqual(['total']);
    expect(labels("t('media.progress', { el| })")).toEqual(['elapsed']);
    expect(labels("t('media.progress', { |, total: 2 })")).toEqual(['elapsed']);
    expect(labels("t('home.title', { |")).toEqual([]);
    expect(labels('{ |')).toEqual([]);
    expect(labels('round(1, { |')).toEqual([]);
  });

  it('06.8 format patterns for formatTime and formatDuration', () => {
    const time = at("formatTime(time.now, '|");
    expect(time.items[0]).toMatchObject({ label: 'HH:mm', detail: 'e.g. 14:05' });
    expect(find("formatTime(time.now, '|", 'h:mm A').detail).toBe('e.g. 2:05 PM');
    expect(find("formatTime(time.now, '|", 'ddd D MMM').detail).toBe('e.g. Thu 10 Dec');
    expect(find("formatDuration(data.x, '|", 'h:mm:ss').detail).toBe('e.g. 1:02:05');
    expect(labels("formatTime('|")).toEqual([]);
  });

  it('06.8 get( and has( offer the keys of their first argument', () => {
    expect(labels("get(data.vehicle, '|")).toEqual(['gear', 'rangeKm', 'speed']);
    expect(labels("has(data.media.tracks[0], 'f|')")).toEqual(['favorite']);
    expect(labels("get(round(1, 2), '|")).toEqual([]);
  });

  it('06.8 enum values are offered in result position', () => {
    const env: CompletionEnv = { ...ENV, expected: oneOf('primary', 'secondary', 'ghost') };
    expect(labels('|', env).slice(0, 4)).toEqual(["'primary'", "'secondary'", "'ghost'", 'data']);
    expect(labels("state.tab == 'home' ? '|", env)).toEqual(['primary', 'secondary', 'ghost']);
    expect(labels("data.x ? 'primary' : 'gh|", env)).toEqual(['ghost']);
    expect(labels("param.variant ?? '|", env)).toEqual(['primary', 'secondary', 'ghost']);
    expect(labels("upper('|", env)).toEqual([]);
    expect(labels("'|")).toEqual([]);
  });

  it('06.8 inserted values are escaped for the quote in use', () => {
    const env: CompletionEnv = { roots: {}, strings: { "it's": 'x', 'say "hi"': 'y' } };
    expect(accept("t('it|", "it's", env)).toBe("t('it\\'s'");
    expect(accept('t("it|', "it's", env)).toBe('t("it\'s"');
    expect(accept('t("say|', 'say "hi"', env)).toBe('t("say \\"hi\\""');
    expect(accept('t(say|', `'say "hi"'`, env)).toBe('t(\'say "hi"\'');
  });

  it('06.8 the offset is clamped to the source', () => {
    expect(complete('da', 99, ENV)).toMatchObject({ from: 0, to: 2 });
    expect(complete('da', -5, ENV).from).toBe(0);
  });
});

describe('06.8 signature help', () => {
  function sig(marked: string): ReturnType<typeof signatureHelp> {
    const offset = marked.indexOf('|');
    return signatureHelp(marked.slice(0, offset) + marked.slice(offset + 1), offset);
  }

  it('06.8 shows the signature and the active parameter', () => {
    const s = sig('round(|');
    expect(s).toEqual({
      name: 'round',
      signature: 'round(x: number, digits?: integer): number',
      parameters: [
        { label: 'x: number', start: 6, end: 15 },
        { label: 'digits?: integer', start: 17, end: 33 },
      ],
      activeParam: 0,
      documentation: expect.stringContaining('half away from zero') as unknown as string,
    });
    for (const p of s?.parameters ?? []) expect(s?.signature.slice(p.start, p.end)).toBe(p.label);
    expect(sig('round(data.ev.soc, |')?.activeParam).toBe(1);
    expect(sig('clamp(1, |2, 3)')?.activeParam).toBe(1);
  });

  it('06.8 looks through nested lists, objects, strings and grouping parentheses', () => {
    expect(sig('mapRange(data.x, 0, [1, 2], |')?.activeParam).toBe(3);
    expect(sig("t('a, b', { n: |")).toMatchObject({ name: 't', activeParam: 1 });
    expect(sig('round((1 + |')).toMatchObject({ name: 'round', activeParam: 0 });
    expect(sig("formatTime(time.now, 'HH:|mm')")).toMatchObject({
      name: 'formatTime',
      activeParam: 1,
    });
    expect(sig('formatNumber(round(|')?.name).toBe('round');
    expect(sig('formatNumber(round(1), |')).toMatchObject({ name: 'formatNumber', activeParam: 1 });
  });

  it('06.8 variadic arguments map to the rest parameter', () => {
    expect(sig('max(1, 2, 3, |')).toMatchObject({ name: 'max', activeParam: 1 });
    expect(sig("format('{0} {1}', a, |")?.activeParam).toBe(1);
    expect(sig('round(1, 2, |')?.activeParam).toBe(2);
  });

  it('06.8 is null outside a call or in an unknown function', () => {
    expect(sig('|')).toBeNull();
    expect(sig('round(1)|')).toBeNull();
    expect(sig('rou|nd(1)')).toBeNull();
    expect(sig('(1 + |')).toBeNull();
    expect(sig('foo(|')).toBeNull();
    expect(sig('round(foo(|')).toBeNull();
    expect(sig('[1, |')).toBeNull();
  });
});

describe('06.8 editor services never fail on half-typed source', () => {
  const SOURCES = [
    'fixed(data.vehicle.speed, 0)',
    'mapRange(data.vehicle.speed, 0, 240, -135, 135, true)',
    "data.vehicle.speed > 120 && data.vehicle.gear != 'R'",
    "formatTime(time.now, locale == 'en-US' ? 'h:mm A' : 'HH:mm')",
    "t('media.trackCount', { n: count(data.media.tracks) })",
    'index == data.media.currentIndex',
    "format('{0} km', formatNumber(data.vehicle.rangeKm))",
    "data.media.current.title ?? t('media.nothingPlaying')",
    'mapRange(nodes.track.value, 0, 100, 0, nodes.track.layoutWidth - self.layoutWidth)',
    "data.ev.soc < 20 ? '#FF3B30FF' : mix('#F5C400FF', '#34C759FF', data.ev.soc / 100)",
    String.raw`state.speedMode == "warn\"ing" ? [1, {a: 'x\u00e9'}][0] : get(data, 'weird key')`,
    ')]}( [{ .. ,, ?? ?. === => `x` 5. 1e3 "unterminated \\',
  ];

  function holds(source: string, offset: number): void {
    const r = complete(source, offset, ENV);
    expect(r.from <= offset && offset <= r.to && r.to <= source.length, source).toBe(true);
    for (const i of r.items) expect(i.label.length > 0).toBe(true);
    const s = signatureHelp(source, offset);
    if (s !== null) expect(s.signature.startsWith(`${s.name}(`)).toBe(true);
  }

  it('06.8 complete and signatureHelp hold their contract while typing and editing', () => {
    for (const full of SOURCES) {
      // Typing: the cursor at the end of every prefix.
      for (let n = 0; n <= full.length; n++) holds(full.slice(0, n), n);
      // Editing: the cursor anywhere in the finished expression.
      for (let offset = 0; offset <= full.length; offset++) holds(full, offset);
    }
  });
});
