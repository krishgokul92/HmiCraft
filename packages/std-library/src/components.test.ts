/** The standard component files (07 § 7.13): canonical form, ids, design rules. */
import { serializeDocument } from '@hmicraft/model';
import { describe, expect, it } from 'vitest';

import { STD_COMPONENTS, stdComponentFiles } from './components';
import { isJsonObject, type JsonObject } from './json';
import {
  expressionsOf,
  overridesOf,
  readStdFile,
  stdFileNames,
  walkNodes,
  walkValues,
} from './test-utils';
import { stdTokens } from './tokens';

/** The P0 list of 07 § 7.13, in order. */
const P0 = [
  'Button',
  'IconButton',
  'Toggle',
  'Checkbox',
  'RadioGroup',
  'SegmentedControl',
  'Slider',
  'ProgressBar',
  'RadialGauge',
  'ListRow',
  'TabBar',
  'ScrollView',
  'Dialog',
  'Toast',
];
/** The P1 list of 07 § 7.13, after the P0 ones. */
const P1 = ['Stepper', 'Dropdown', 'Tooltip'];
const ALL = [...P0, ...P1];

const PRIMITIVES = new Set(['group', 'rect', 'ellipse', 'arc', 'text', 'image']);
/** Props whose value must come from a token: colors, radii and font sizes. */
const TOKEN_PROPS = new Set(['fill', 'stroke', 'color', 'tint', 'cornerRadius', 'fontSize']);
const COLOR_LITERAL = /^#[0-9A-Fa-f]{6}([0-9A-Fa-f]{2})?$/;

const docs = stdComponentFiles().map((f) => ({ file: f.path, doc: f.data }));

function tokenRef(v: unknown): string | undefined {
  return isJsonObject(v) && typeof v['$token'] === 'string' ? v['$token'] : undefined;
}

describe('standard components (07 § 7.13)', () => {
  it('ships exactly the 14 P0 and 3 P1 components, in order', () => {
    expect(STD_COMPONENTS.map((c) => c.name)).toEqual(ALL);
    expect(STD_COMPONENTS.map((c) => c.id)).toEqual(ALL.map((n) => `cmp_std${n}`));
    const kebab = (n: string): string => n.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase();
    expect(STD_COMPONENTS.map((c) => c.file)).toEqual(ALL.map((n) => `${kebab(n)}.component.json`));
    expect(stdFileNames()).toEqual(STD_COMPONENTS.map((c) => c.file).sort());
  });

  it.each(stdFileNames())('%s is in serializer format (04 § 4.4)', (name) => {
    const text = readStdFile(name);
    expect(text).toBe(serializeDocument('component', JSON.parse(text) as JsonObject));
  });

  it('returns fresh copies', () => {
    const a = stdComponentFiles();
    (a[0]!.data as { name: string }).name = 'Changed';
    expect(stdComponentFiles()[0]!.data['name']).toBe('Button');
  });

  describe.each(docs)('$file', ({ doc }) => {
    it('is built only from primitives, with readable node ids', () => {
      walkNodes(doc, ({ node, type }) => {
        expect(PRIMITIVES.has(type), `${String(node['id'])}: ${type}`).toBe(true);
        expect(node['id']).toBe(`n_${String(node['name'])}`);
      });
    });

    it('takes every color, radius and font size from a token', () => {
      const check = (prop: string, value: unknown, where: string): void => {
        if (!TOKEN_PROPS.has(prop) || value === null) return;
        expect(tokenRef(value), `${where}.${prop} = ${JSON.stringify(value)}`).toBeDefined();
      };
      walkNodes(doc, ({ node, props }) => {
        for (const [k, v] of Object.entries(props)) check(k, v, String(node['id']));
      });
      for (const o of overridesOf(doc)) check(String(o['prop']), o['value'], String(o['target']));
      walkValues(doc, (v, path) => {
        if (typeof v === 'string' && COLOR_LITERAL.test(v))
          expect.fail(`color literal at ${path.join('/')}`);
      });
    });

    it('uses only standard tokens', () => {
      const names = new Set(Object.keys(stdTokens()));
      walkValues(doc, (v) => {
        const t = tokenRef(v);
        if (t !== undefined) expect(names.has(t), t).toBe(true);
      });
    });

    it('declares every param it reads and reads every param it declares', () => {
      const declared = Object.keys(isJsonObject(doc['params']) ? doc['params'] : {});
      const read = new Set<string>();
      for (const e of expressionsOf(doc))
        for (const m of e.matchAll(/param\.(\w+)/g)) read.add(m[1]!);
      expect([...read].sort()).toEqual([...declared].sort());
    });

    it('declares text params as `text`, so $t works', () => {
      const params = isJsonObject(doc['params']) ? doc['params'] : {};
      for (const [name, p] of Object.entries(params)) {
        if (isJsonObject(p) && p['type'] !== 'enum' && typeof p['default'] === 'string')
          expect(p['type'], name).toBe('text');
      }
    });

    it('has touch targets at least 64 px tall', () => {
      const root = doc['root'] as JsonObject;
      let interactive = false;
      walkNodes(doc, ({ node, props }) => {
        const b = node['behaviors'];
        if (!isJsonObject(b)) return;
        interactive = true;
        const h = props['height'];
        if (typeof h === 'number') expect(h, String(node['id'])).toBeGreaterThanOrEqual(64);
      });
      const h = isJsonObject(root['props']) ? root['props']['height'] : undefined;
      if (interactive && typeof h === 'number') expect(h).toBeGreaterThanOrEqual(64);
    });
  });
});
