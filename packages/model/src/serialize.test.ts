import { describe, expect, it } from 'vitest';
import { createSeededRng, type Rng } from './ids';
import { serializeDocument } from './serialize';
import { loadProject } from './store';
import { fixtureProjectFiles, generateScreen, projectPathFor, specExamples } from './test-utils';
import type { DocKind, JsonObject, JsonValue } from './types';

const ser = (kind: DocKind, data: JsonObject): string => serializeDocument(kind, data);
const roundTrip = (kind: DocKind, data: JsonObject): void => {
  const once = ser(kind, data);
  expect(ser(kind, JSON.parse(once) as JsonObject)).toBe(once);
};

function screen(root: JsonObject, extra: JsonObject = {}): JsonObject {
  return { format: 'hmicraft.screen', formatVersion: 1, id: 'scr_a', name: 'A', root, ...extra };
}

function group(children: JsonValue[], props?: JsonObject): JsonObject {
  const g: JsonObject = { id: 'n_root', type: 'group', name: 'root', children };
  if (props !== undefined) g['props'] = props;
  return g;
}

describe('04.4 serialization rules', () => {
  it('04.4 rule 1 writes LF line endings, 2-space indent, a trailing newline and no BOM', () => {
    const text = ser(
      'screen',
      screen(group([{ id: 'n_a', type: 'rect', name: 'a', props: { x: 1 } }])),
    );
    expect(text).not.toContain('\r');
    expect(text.charCodeAt(0)).not.toBe(0xfeff);
    expect(text.endsWith('}\n')).toBe(true);
    for (const line of text.split('\n')) {
      const indent = /^ */.exec(line)?.[0].length ?? 0;
      expect(indent % 2).toBe(0);
    }
    expect(text.split('\n')[1]).toBe('  "format": "hmicraft.screen",');
  });

  it('04.4 rule 2 orders top-level keys format, formatVersion, id, name, then schema order', () => {
    const data = {
      triggers: [{ on: 'created', do: [] }],
      root: group([]),
      designSize: [100, 50],
      name: 'A',
      id: 'scr_a',
      formatVersion: 1,
      format: 'hmicraft.screen',
    };
    const keys = Object.keys(JSON.parse(ser('screen', data)) as JsonObject);
    expect(keys).toEqual([
      'format',
      'formatVersion',
      'id',
      'name',
      'designSize',
      'root',
      'triggers',
    ]);
  });

  it('04.4 rule 2 orders node keys id, type, name, type fields, props, behaviors, triggers, children, editor', () => {
    const node = {
      editor: { locked: true },
      triggers: [{ on: 'click', do: [] }],
      behaviors: { pressable: {} },
      props: { x: 5 },
      params: { label: 'Hi' },
      component: 'cmp_b',
      name: 'inst',
      type: 'instance',
      id: 'n_i',
    };
    const out = JSON.parse(ser('screen', screen(group([node])))) as {
      root: { children: JsonObject[] };
    };
    expect(Object.keys(out.root.children[0] ?? {})).toEqual([
      'id',
      'type',
      'name',
      'component',
      'params',
      'props',
      'behaviors',
      'triggers',
      'editor',
    ]);
    const viewport = { params: { p: 1 }, scene: 's3d_a', name: 'v', type: 'viewport3d', id: 'n_v' };
    const out2 = JSON.parse(ser('screen', screen(group([viewport])))) as {
      root: { children: JsonObject[] };
    };
    expect(Object.keys(out2.root.children[0] ?? {})).toEqual([
      'id',
      'type',
      'name',
      'scene',
      'params',
    ]);
  });

  it('04.4 rule 2 orders props canonically, keyed overrides sorted, unknown props last and sorted', () => {
    const model = {
      id: 'n_m',
      type: 'model',
      name: 'car',
      props: {
        zUnknown: 1,
        'part.Door.visible': false,
        'material.Paint.baseColor': '#FF0000FF',
        aUnknown: 2,
        asset: 'ast_car',
        position: [1, 2, 3],
      },
    };
    const doc = {
      format: 'hmicraft.scene3d',
      formatVersion: 2,
      id: 's3d_a',
      name: 'S',
      root: { id: 'n_s', type: 'scene', name: 'scene', children: [model] },
    };
    const out = JSON.parse(ser('scene3d', doc)) as { root: { children: { props: JsonObject }[] } };
    expect(Object.keys(out.root.children[0]?.props ?? {})).toEqual([
      'position',
      'asset',
      'material.Paint.baseColor',
      'part.Door.visible',
      'aUnknown',
      'zUnknown',
    ]);
    const text = {
      id: 'n_t',
      type: 'text',
      name: 't',
      props: { color: '#112233FF', text: 'x', fontSize: 20, y: 3, x: 2 },
    };
    const out2 = JSON.parse(ser('screen', screen(group([text])))) as {
      root: { children: { props: JsonObject }[] };
    };
    expect(Object.keys(out2.root.children[0]?.props ?? {})).toEqual([
      'x',
      'y',
      'text',
      'fontSize',
      'color',
    ]);
  });

  it('04.4 rule 3 omits props equal to their default', () => {
    const nodes = [
      {
        id: 'n_r',
        type: 'rect',
        name: 'r',
        props: { x: 0, width: 100, fill: '#D9D9D9FF', opacity: 1, height: 50 },
      },
      { id: 'n_g', type: 'group', name: 'g', props: { width: 'hug', layout: 'absolute', gap: 0 } },
      {
        id: 'n_p',
        type: 'navigator',
        name: 'p',
        props: { initialScreen: 'scr_b', clip: true, width: 'fill' },
      },
      { id: 'n_l', type: 'light', name: 'l', props: {} },
    ];
    const out = JSON.parse(ser('screen', screen(group(nodes.slice(0, 3))))) as {
      root: { children: JsonObject[] };
    };
    expect(out.root.children[0]?.['props']).toEqual({ height: 50 });
    expect(out.root.children[1]?.['props']).toBeUndefined();
    expect(out.root.children[2]?.['props']).toEqual({ initialScreen: 'scr_b' });
  });

  it('04.4 rule 3 omits empty props, behaviors, triggers, children and params', () => {
    const inst = {
      id: 'n_i',
      type: 'instance',
      name: 'i',
      component: 'cmp_b',
      params: {},
      props: {},
      behaviors: {},
      triggers: [],
    };
    const text = ser(
      'screen',
      screen(group([inst, { id: 'n_g', type: 'group', name: 'g', children: [] }]), {
        params: {},
        triggers: [],
      }),
    );
    const out = JSON.parse(text) as { root: { children: JsonObject[] } } & JsonObject;
    expect(out.root.children[0]).toEqual({
      id: 'n_i',
      type: 'instance',
      name: 'i',
      component: 'cmp_b',
    });
    expect(out.root.children[1]).toEqual({ id: 'n_g', type: 'group', name: 'g' });
    expect(out['params']).toBeUndefined();
    expect(out['triggers']).toBeUndefined();
  });

  it('04.4 rule 3 keeps a configured behavior even when its config is empty', () => {
    const r = { id: 'n_r', type: 'rect', name: 'r', behaviors: { pressable: {} } };
    const out = JSON.parse(ser('screen', screen(group([r])))) as {
      root: { children: JsonObject[] };
    };
    expect(out.root.children[0]?.['behaviors']).toEqual({ pressable: {} });
  });

  it('04.4 rule 4 rounds pixels to 2 decimals and keeps every other number', () => {
    const r = {
      id: 'n_r',
      type: 'group',
      name: 'r',
      props: {
        x: 12.3456,
        y: -0.004,
        width: 99.999,
        padding: [1.234, 2.345, 3.456, 4.567],
        opacity: 0.123456,
        rotation: 33.33333,
      },
    };
    const grad = {
      type: 'radial',
      center: [0.33333, 0.66666],
      radius: 0.123456,
      stops: [
        { at: 0.123456, color: '#000000FF' },
        { at: 1, color: '#FFFFFFFF' },
      ],
    };
    const extra = {
      stateGroups: [
        {
          id: 'sg_a',
          name: 'a',
          initial: 's',
          states: [
            {
              name: 's',
              overrides: [
                { target: 'n_r', prop: 'x', value: 1.23456 },
                { target: 'n_r', prop: 'opacity', value: 0.123456 },
              ],
            },
          ],
        },
      ],
      animations: [
        {
          name: 'a',
          durationMs: 100.123456,
          tracks: [{ target: 'n_r', prop: 'y', keys: [{ t: 0.123456, v: 5.55555 }] }],
        },
      ],
    };
    const doc = screen(
      group([r, { id: 'n_b', type: 'rect', name: 'b', props: { fill: grad } }]),
      extra,
    );
    const out = JSON.parse(ser('screen', doc)) as JsonObject & {
      root: { children: { props: JsonObject }[] };
    };
    expect(out.root.children[0]?.props).toEqual({
      x: 12.35,
      width: 100,
      padding: [1.23, 2.35, 3.46, 4.57],
      opacity: 0.123456,
      rotation: 33.33333,
    });
    expect(out.root.children[1]?.props['fill']).toEqual({
      type: 'radial',
      center: [0.33333, 0.66666],
      radius: 0.123456,
      stops: [
        { at: 0.123456, color: '#000000FF' },
        { at: 1, color: '#FFFFFFFF' },
      ],
    });
    const sg = (out['stateGroups'] as { states: { overrides: { value: number }[] }[] }[])[0];
    expect(sg?.states[0]?.overrides.map((o) => o.value)).toEqual([1.23, 0.123456]);
    const anim = (
      out['animations'] as { durationMs: number; tracks: { keys: { t: number; v: number }[] }[] }[]
    )[0];
    expect(anim?.durationMs).toBe(100.123456);
    expect(anim?.tracks[0]?.keys[0]).toEqual({ t: 0.123456, v: 5.56 });
  });

  it('04.4 rule 4 keeps the small factors of CAN signals and sensors, and long integers', () => {
    const values = [1e-7, 1 / 256, 1 / 8192, 2 ** -20, 3.14159265358979, 1734848400123, -210];
    const doc = (value: number): JsonObject => ({
      format: 'hmicraft.data',
      formatVersion: 1,
      id: 'ds_a',
      name: 'a',
      fields: { a: { kind: 'value', type: 'number', value } },
      can: { messages: [{ name: 'M', id: 1, signals: [{ name: 'S', factor: value }] }] },
    });
    for (const value of values) {
      const out = JSON.parse(ser('data', doc(value))) as JsonObject & {
        fields: { a: { value: number } };
        can: { messages: { signals: { factor: number }[] }[] };
      };
      expect(out.fields.a.value).toBe(value);
      expect(out.can.messages[0]?.signals[0]?.factor).toBe(value);
    }
    // What adding up leaves behind is not part of the value.
    expect(ser('data', doc(0.1 + 0.2))).toContain('"value": 0.3 ');
  });

  it('04.4 rule 4 keeps positions of 3D nodes: they are meters', () => {
    const lamp = {
      id: 'n_l',
      type: 'light',
      name: 'lamp',
      props: { position: [0.0125, 1.234567, -2] },
    };
    const doc = {
      format: 'hmicraft.scene3d',
      formatVersion: 2,
      id: 's3d_a',
      name: 'S',
      root: { id: 'n_s', type: 'scene', name: 'scene', children: [lamp] },
      animations: [
        {
          name: 'a',
          durationMs: 100,
          tracks: [{ target: 'n_l', prop: 'position', keys: [{ t: 0, v: [0.0125, 0.005, 0] }] }],
        },
      ],
    };
    const text = ser('scene3d', doc);
    expect(text).toContain('[0.0125, 1.234567, -2]');
    expect(text).toContain('[0.0125, 0.005, 0]');
  });

  it('04.4 rule 4 writes integers without a decimal point and no exponent between 1e-4 and 1e12', () => {
    const fields = {
      a: { kind: 'value', type: 'number', value: 5.0 },
      b: { kind: 'value', type: 'number', value: 0.0001 },
      c: { kind: 'value', type: 'number', value: 999999999999.5 },
      d: { kind: 'value', type: 'number', value: -0 },
    };
    const text = ser('data', {
      format: 'hmicraft.data',
      formatVersion: 1,
      id: 'ds_a',
      name: 'a',
      fields,
    });
    expect(text).toContain('"value": 5 ');
    expect(text).toContain('"value": 0.0001 ');
    expect(text).toContain('"value": 999999999999.5 ');
    expect(text).toContain('"d": { "kind": "value", "type": "number", "value": 0 }');
    expect(text).not.toMatch(/e[+-]?\d/);
  });

  it('04.4 rule 5 inlines short values and expands nested ones', () => {
    const cam = {
      id: 'n_c',
      type: 'camera',
      name: 'cam',
      props: { position: [4.2, 1.4, 5], target: [0, 0.6, 0], fov: 35 },
    };
    const doc = {
      format: 'hmicraft.scene3d',
      formatVersion: 2,
      id: 's3d_a',
      name: 'S',
      root: { id: 'n_s', type: 'scene', name: 'scene', children: [cam] },
    };
    const text = ser('scene3d', doc);
    expect(text).toContain(
      '"props": { "position": [4.2, 1.4, 5], "fov": 35, "target": [0, 0.6, 0] }',
    );
    // A numeric array of 5 items is not an exception: the object holding it expands.
    const p = { id: 'n_p', type: 'path', name: 'p', props: { viewBox: [0, 0, 10, 10], d: 'M0 0' } };
    const text2 = ser('screen', screen(group([p]), { editor: { guides: { x: [1, 2, 3, 4, 5] } } }));
    expect(text2).toContain('"props": { "d": "M0 0", "viewBox": [0, 0, 10, 10] }');
    expect(text2).toContain('"guides": {\n      "x": [1, 2, 3, 4, 5]\n    }');
    // Longer than 100 characters: expanded.
    const long = {
      id: 'n_t',
      type: 'text',
      name: 't',
      props: { text: 'x'.repeat(90), fontSize: 12 },
    };
    const text3 = ser('screen', screen(group([long])));
    expect(text3).toContain(
      `"props": {\n          "text": "${'x'.repeat(90)}",\n          "fontSize": 12\n        }`,
    );
  });

  it('04.4 rule 6 keeps unknown keys, after the known keys, sorted', () => {
    const doc = {
      zeta: 1,
      format: 'hmicraft.screen',
      alpha: { b: 1, a: 2 },
      formatVersion: 1,
      id: 'scr_a',
      name: 'A',
      root: { zz: true, id: 'n_root', type: 'group', name: 'root', aa: 'x', children: [] },
      triggers: [{ do: [], unknownField: 3, on: 'created' }],
    };
    const text = ser('screen', doc);
    const out = JSON.parse(text) as JsonObject & { root: JsonObject; triggers: JsonObject[] };
    expect(Object.keys(out)).toEqual([
      'format',
      'formatVersion',
      'id',
      'name',
      'root',
      'triggers',
      'alpha',
      'zeta',
    ]);
    expect(out['alpha']).toEqual({ b: 1, a: 2 });
    expect(Object.keys(out.root)).toEqual(['id', 'type', 'name', 'aa', 'zz']);
    expect(Object.keys(out.triggers[0] ?? {})).toEqual(['on', 'do', 'unknownField']);
  });

  it('04.4 maps (tokens, params, data fields) keep their order', () => {
    const tokens = {
      format: 'hmicraft.tokens',
      formatVersion: 1,
      tokens: { 'z.last': { type: 'number', value: 1 }, 'a.first': { type: 'number', value: 2 } },
    };
    const out = JSON.parse(ser('tokens', tokens)) as { tokens: JsonObject };
    expect(Object.keys(out.tokens)).toEqual(['z.last', 'a.first']);
  });

  it('02.2 colors are saved as 8-digit uppercase', () => {
    const r = {
      id: 'n_r',
      type: 'rect',
      name: 'r',
      props: { fill: '#d9d9d9', stroke: '#abcdef80', text: '#abcdef' },
    };
    const out = JSON.parse(ser('screen', screen(group([r])))) as {
      root: { children: { props: JsonObject }[] };
    };
    // #d9d9d9 becomes the default #D9D9D9FF and is omitted; an unknown prop is not a color.
    expect(out.root.children[0]?.props).toEqual({ stroke: '#ABCDEF80', text: '#abcdef' });
    const tokens = {
      format: 'hmicraft.tokens',
      formatVersion: 1,
      tokens: { c: { type: 'color', value: '#aabbcc' }, s: { type: 'string', value: '#aabbcc' } },
    };
    const t = JSON.parse(ser('tokens', tokens)) as { tokens: Record<string, { value: string }> };
    expect(t.tokens['c']?.value).toBe('#AABBCCFF');
    expect(t.tokens['s']?.value).toBe('#aabbcc');
  });

  it('04.4 a value that rounds to its default is omitted, so serialization is idempotent', () => {
    const r = { id: 'n_r', type: 'rect', name: 'r', props: { x: 0.001, opacity: 1 - 2 ** -53 } };
    const doc = screen(group([r]));
    const out = JSON.parse(ser('screen', doc)) as { root: { children: JsonObject[] } };
    expect(out.root.children[0]?.['props']).toBeUndefined();
    roundTrip('screen', doc);
  });
});

describe('04.4 save → reopen → save is byte-identical', () => {
  const examples = specExamples();

  it('finds the full-document examples of 02 and 04', () => {
    expect(new Set(examples.map((e) => e.kind))).toEqual(
      new Set(['component', 'tokens', 'strings', 'data', 'scene3d', 'project', 'screen', 'asset']),
    );
  });

  for (const ex of examples) {
    it(`${ex.file}:${ex.line} ${ex.kind} example`, () => {
      const path = projectPathFor(ex.kind, ex.kind === 'strings' ? 'de-DE' : 'example');
      const first = loadProject([{ path, text: ex.text }]);
      const doc = first.store.docByPath(path);
      expect(doc).toBeDefined();
      const saved = first.store.serialize(doc?.id ?? '');
      const reopened = loadProject([{ path, text: saved }]);
      expect(reopened.store.serialize(doc?.id ?? '')).toBe(saved);
      expect(reopened.store.dirtyDocs()).toEqual([]);
    });
  }

  it('for the schema fixtures', () => {
    const files = fixtureProjectFiles();
    expect(files.length).toBe(12);
    const first = loadProject(files);
    expect(first.problems).toEqual([]);
    const saved = first.store
      .listDocs()
      .map((d) => ({ path: d.path, text: first.store.serialize(d.id) }));
    const reopened = loadProject(saved);
    for (const f of saved) {
      const doc = reopened.store.docByPath(f.path);
      expect(reopened.store.serialize(doc?.id ?? '')).toBe(f.text);
    }
  });

  it('for a generated 50-node screen', () => {
    const data = generateScreen(50, createSeededRng(50));
    let count = 0;
    const countNodes = (n: JsonObject): void => {
      count++;
      for (const c of (n['children'] as JsonObject[] | undefined) ?? []) countNodes(c);
    };
    countNodes(data['root'] as JsonObject);
    expect(count).toBe(50);
    const first = loadProject([{ path: 'screens/gen.screen.json', text: JSON.stringify(data) }]);
    const saved = first.store.serialize('scr_gen');
    const reopened = loadProject([{ path: 'screens/gen.screen.json', text: saved }]);
    expect(reopened.store.serialize('scr_gen')).toBe(saved);
  });
});

// ---- property test -----------------------------------------------------------------------------

function pick<T>(rng: Rng, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)] as T;
}

const NUMBERS = [
  0,
  -0,
  1,
  -1,
  0.5,
  1e-5,
  1e-7,
  0.00015,
  123.456789,
  -98.7654321,
  1e12,
  1e13 + 0.5,
  1e20,
  1e21,
  0.1 + 0.2,
  1.005,
  2.675,
  0.99995,
];

function randomNumber(rng: Rng): number {
  return rng() < 0.5 ? pick(rng, NUMBERS) : (rng() - 0.5) * 10 ** Math.floor(rng() * 8);
}

function randomJson(rng: Rng, depth: number): JsonValue {
  const r = rng();
  if (depth > 3 || r < 0.4) {
    return pick(rng, [
      null,
      true,
      false,
      'text',
      '#abcdef',
      randomNumber(rng),
      'äöü → ✓',
      '"quoted"\n',
    ]);
  }
  if (r < 0.7)
    return Array.from({ length: Math.floor(rng() * 6) }, () => randomJson(rng, depth + 1));
  const o: JsonObject = {};
  for (let i = Math.floor(rng() * 5); i > 0; i--)
    o[pick(rng, ['b', 'a', 'z', '10', '2', 'x_y', '$weird'])] = randomJson(rng, depth + 1);
  return o;
}

const PROP_NAMES = [
  'x',
  'y',
  'width',
  'height',
  'opacity',
  'rotation',
  'fill',
  'padding',
  'gap',
  'text',
  'color',
  'unknownProp',
  'cornerRadius',
];

function randomScreen(rng: Rng): JsonObject {
  const data = generateScreen(5 + Math.floor(rng() * 30), rng, 'scr_rand');
  const visit = (n: JsonObject): void => {
    const props = n['props'] as JsonObject | undefined;
    if (props !== undefined) {
      for (let i = Math.floor(rng() * 4); i > 0; i--) {
        props[pick(rng, PROP_NAMES)] = rng() < 0.7 ? randomNumber(rng) : randomJson(rng, 1);
      }
    }
    if (rng() < 0.2) n['zzExtra'] = randomJson(rng, 1);
    if (rng() < 0.2)
      n['triggers'] = [
        {
          on: 'click',
          do: [
            {
              action: 'setProperty',
              target: 'n_root',
              prop: 'x',
              value: randomNumber(rng),
              extra: randomJson(rng, 2),
            },
          ],
        },
      ];
    for (const c of (n['children'] as JsonObject[] | undefined) ?? []) visit(c);
  };
  visit(data['root'] as JsonObject);
  if (rng() < 0.5) data['unknownTop'] = randomJson(rng, 0);
  data['animations'] = [
    {
      name: 'a',
      durationMs: randomNumber(rng),
      tracks: [
        {
          target: 'n_root',
          prop: pick(rng, ['x', 'opacity']),
          keys: [{ t: 0, v: randomNumber(rng) }],
        },
      ],
    },
  ];
  data['editor'] = { guides: { x: [randomNumber(rng), randomNumber(rng)] } };
  return data;
}

function randomData(rng: Rng): JsonObject {
  const fields: JsonObject = {};
  for (let i = 0; i < 5; i++)
    fields[`f${i}`] = { kind: 'value', type: 'object', value: randomJson(rng, 0) };
  return {
    format: 'hmicraft.data',
    formatVersion: 1,
    id: 'ds_r',
    name: 'r',
    fields,
    extra: randomJson(rng, 0),
  };
}

describe('04.4 property: serialize(parse(serialize(x))) === serialize(x)', () => {
  // Heavy: a longer timeout keeps full parallel runs on a loaded machine from timing out.
  it('holds for 300 random documents', { timeout: 30_000 }, () => {
    const rng = createSeededRng(4242);
    for (let i = 0; i < 300; i++) {
      if (i % 2 === 0) roundTrip('screen', randomScreen(rng));
      else roundTrip('data', randomData(rng));
    }
  });
});
