import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NODE_TYPES_3D, createValidator, type Problem } from './index';
import { SPEC_DIR } from './test-utils';

/**
 * Validates the JSON examples in the spec. Examples are illustrative (04 § 4.4), but a
 * full-document example that fails validation means the spec or the schema is wrong.
 */
const validator = createValidator();

interface Example {
  file: string;
  line: number;
  value: unknown;
}

/**
 * Parses an example. With `fillPlaceholders`, `[ … ]` placeholders become empty arrays so
 * abbreviated documents (e.g. the 02 § 2.9 component) still parse.
 */
function tryParse(text: string, fillPlaceholders: boolean): unknown {
  try {
    return JSON.parse(fillPlaceholders ? text.replace(/\[\s*…\s*\]/g, '[]') : text) as unknown;
  } catch {
    return undefined;
  }
}

/** Every ```json block that parses: whole blocks, `"key": value` lines, or one object per line. */
function examples(file: string): Example[] {
  const md = readFileSync(join(SPEC_DIR, file), 'utf8');
  const out: Example[] = [];
  for (const m of md.matchAll(/```json\r?\n([\s\S]*?)```/g)) {
    const block = m[1] ?? '';
    const line = md.slice(0, m.index).split('\n').length + 1;
    const lines = block.split(/\r?\n/).filter((l) => l.trim() !== '');
    if (
      lines.length > 1 &&
      lines.every((l) => l.trim().startsWith('"') || l.trim().startsWith('{'))
    ) {
      lines.forEach((l, i) => {
        const text = l.trim().startsWith('"') ? `{${l}}` : l;
        const value = tryParse(text, false);
        if (value !== undefined) out.push({ file, line: line + i, value });
      });
      continue;
    }
    const value = tryParse(block.trim().startsWith('"') ? `{${block}}` : block, true);
    if (value !== undefined) out.push({ file, line, value });
  }
  return out;
}

const KEYED_FRAGMENTS: Record<string, string> = {
  behaviors: 'urn:hmicraft:schema:node:1#/$defs/Behaviors2d',
  triggers: 'urn:hmicraft:schema:logic:1#/$defs/Triggers',
  stateGroups: 'urn:hmicraft:schema:logic:1#/$defs/StateGroups',
  animations: 'urn:hmicraft:schema:logic:1#/$defs/Animations',
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Validates one example by its shape. Returns undefined when the shape is not recognized. */
function check(value: unknown): { kind: string; problems: Problem[] } | undefined {
  if (!isObject(value)) return undefined;
  if (typeof value['format'] === 'string') {
    return { kind: String(value['format']), problems: validator.validate(value) };
  }
  const keys = Object.keys(value);
  const key = keys.length === 1 ? keys[0] : undefined;
  const fragmentRef = key !== undefined ? KEYED_FRAGMENTS[key] : undefined;
  if (key !== undefined && fragmentRef !== undefined) {
    return { kind: key, problems: validator.validateFragment(fragmentRef, value[key]) };
  }
  if (typeof value['on'] === 'string' && Array.isArray(value['do'])) {
    return {
      kind: 'trigger',
      problems: validator.validateFragment('urn:hmicraft:schema:logic:1#/$defs/Trigger', value),
    };
  }
  const id = value['id'];
  if (typeof id === 'string' && id.startsWith('dev_')) {
    return {
      kind: 'deviceProfile',
      problems: validator.validateFragment(
        'urn:hmicraft:schema:project:1#/$defs/DeviceProfile',
        value,
      ),
    };
  }
  if (typeof id === 'string' && id.startsWith('n_') && typeof value['type'] === 'string') {
    const is3d = (NODE_TYPES_3D as readonly string[]).includes(value['type']);
    const ref = `urn:hmicraft:schema:node:1#/$defs/${is3d ? 'Node3d' : 'Node2d'}`;
    return { kind: 'node', problems: validator.validateFragment(ref, value) };
  }
  if (
    ['linear', 'radial', 'conic'].includes(String(value['type'])) &&
    Array.isArray(value['stops'])
  ) {
    return {
      kind: 'paint',
      problems: validator.validateFragment('urn:hmicraft:schema:common:1#/$defs/Paint', value),
    };
  }
  if (typeof value['kind'] === 'string' && ('durationMs' in value || 'easing' in value)) {
    return {
      kind: 'pageTransition',
      problems: validator.validateFragment(
        'urn:hmicraft:schema:common:1#/$defs/PageTransition',
        value,
      ),
    };
  }
  return undefined;
}

/**
 * Problems in spec examples that are the example's fault, not the schema's. Keep this list in
 * sync with the spec: when an example is fixed, its entry makes the test fail and must go.
 */
const KNOWN_DISCREPANCIES: Record<string, string[]> = {};

describe('spec examples', () => {
  const all = ['02-data-model.md', '03-behavior-model.md', '04-project-format.md'].flatMap(
    examples,
  );
  const checked = all
    .map((ex) => ({ ex, result: check(ex.value) }))
    .filter(
      (c): c is { ex: Example; result: { kind: string; problems: Problem[] } } =>
        c.result !== undefined,
    );

  it('finds the full-document examples of 02 and 04', () => {
    const formats = checked
      .filter((c) => c.result.kind.startsWith('hmicraft.'))
      .map((c) => c.result.kind);
    expect(new Set(formats)).toEqual(
      new Set([
        'hmicraft.component',
        'hmicraft.tokens',
        'hmicraft.strings',
        'hmicraft.data',
        'hmicraft.scene3d',
        'hmicraft.project',
        'hmicraft.screen',
        'hmicraft.asset',
      ]),
    );
  });

  for (const { ex, result } of checked) {
    const key = `${ex.file}:${ex.line}`;
    it(`${key} ${result.kind} example is valid`, () => {
      expect(result.problems.map((p) => `${p.code} ${p.path}`)).toEqual(
        KNOWN_DISCREPANCIES[key] ?? [],
      );
    });
  }
});
