/**
 * The Data panel's value logic (07 § 7.10, 02 § 2.13): type conversion, list tables, pasted rows
 * and the signal sparkline's samples (05 § 5.9).
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  cellText,
  convertValue,
  inferColumnType,
  listTable,
  moveItem,
  newValueField,
  parseCell,
  parsePastedRows,
  tableList,
  tableToCsv,
  toColumnType,
} from './data-list';
import { previewDuration, sampleSignal } from './signal-preview';

const TRACKS = [
  { id: 't01', title: 'Coastal Lights', artist: 'The Night Ferries', durationMs: 150000 },
  { id: 't02', title: 'Midnight Harbor', artist: 'Lumen Atlas', durationMs: 187123 },
];

describe('02.13 value types', () => {
  it('starts new value fields with their type’s default', () => {
    expect(newValueField('number')).toEqual({ kind: 'value', type: 'number', value: 0 });
    expect(newValueField('color')).toEqual({ kind: 'value', type: 'color', value: '#FFFFFFFF' });
    expect(newValueField('list').value).toEqual([]);
    expect(newValueField('object').value).toEqual({});
    expect(newValueField('boolean').value).toBe(false);
  });

  it('07.10 converts a value when the type changes', () => {
    expect(convertValue(2.6, 'integer')).toBe(3);
    expect(convertValue('42', 'number')).toBe(42);
    expect(convertValue('kmh', 'number')).toBe(0);
    expect(convertValue(1, 'boolean')).toBe(true);
    expect(convertValue('true', 'boolean')).toBe(true);
    expect(convertValue(88, 'string')).toBe('88');
    expect(convertValue([1], 'string')).toBe('');
    expect(convertValue('#f00', 'color')).toBe('#FF0000FF');
    expect(convertValue('red', 'color')).toBe('#FFFFFFFF');
    expect(convertValue('x', 'list')).toEqual([]);
    expect(convertValue([1, 2], 'list')).toEqual([1, 2]);
    expect(convertValue({ a: 1 }, 'object')).toEqual({ a: 1 });
    expect(convertValue([], 'object')).toEqual({});
  });
});

describe('02.13 list values as tables', () => {
  it('shows a list of records as columns in first-seen order, and back', () => {
    const t = listTable([...TRACKS, { id: 't03', extra: true }]);
    expect(t.records).toBe(true);
    expect(t.columns).toEqual([
      { name: 'id', type: 'string' },
      { name: 'title', type: 'string' },
      { name: 'artist', type: 'string' },
      { name: 'durationMs', type: 'number' },
      { name: 'extra', type: 'boolean' },
    ]);
    // Missing cells stay missing; the key order follows the columns.
    expect(tableList(t)).toEqual([...TRACKS, { id: 't03', extra: true }]);
  });

  it('shows a list of plain values as one value column', () => {
    const t = listTable([1, 2, 3]);
    expect(t).toEqual({
      records: false,
      columns: [{ name: 'value', type: 'number' }],
      rows: [{ value: 1 }, { value: 2 }, { value: 3 }],
    });
    expect(tableList(t)).toEqual([1, 2, 3]);
    expect(listTable([]).records).toBe(true);
  });

  it('infers column types and converts cells between them', () => {
    expect(inferColumnType(['#112233FF', '#000000FF'])).toBe('color');
    expect(inferColumnType(['a', 1])).toBe('json');
    expect(inferColumnType([undefined, null])).toBe('string');
    expect(toColumnType('12', 'number')).toBe(12);
    expect(toColumnType({ a: 1 }, 'string')).toBe('{"a":1}');
    expect(toColumnType('[1,2]', 'json')).toEqual([1, 2]);
    expect(parseCell('1e3', 'number')).toEqual({ value: 1000 });
    expect(parseCell('2:30', 'number')).toEqual({ error: '"2:30" is not a number' });
    expect(parseCell('#abc', 'color')).toEqual({ value: '#AABBCCFF' });
    expect(parseCell('{', 'json')).toEqual({ error: '"{" is not JSON' });
    expect(cellText({ a: 1 }, 'json')).toBe('{"a":1}');
    expect(moveItem(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']);
  });

  it('07.10 turns pasted spreadsheet rows (tab-separated) into records', () => {
    const r = parsePastedRows(
      'id\ttitle\tdurationMs\tduration\tfavorite\n' +
        't01\tCoastal Lights\t150000\t2:30\ttrue\n' +
        't02\tLights, Camera\t187123\t3:07\tfalse\n',
    );
    expect(r).toEqual({
      ok: true,
      columns: [
        { name: 'id', type: 'string' },
        { name: 'title', type: 'string' },
        { name: 'durationMs', type: 'number' },
        { name: 'duration', type: 'string' },
        { name: 'favorite', type: 'boolean' },
      ],
      rows: [
        {
          id: 't01',
          title: 'Coastal Lights',
          durationMs: 150000,
          duration: '2:30',
          favorite: true,
        },
        {
          id: 't02',
          title: 'Lights, Camera',
          durationMs: 187123,
          duration: '3:07',
          favorite: false,
        },
      ],
      warnings: [],
    });
  });

  it('parses CSV, keeps the types of existing columns and reports extra cells', () => {
    const r = parsePastedRows('id,durationMs\n"7",\n8,9,10\n', [{ name: 'id', type: 'number' }]);
    expect(r.ok && r.rows).toEqual([
      { id: 7, durationMs: 0 },
      { id: 8, durationMs: 9 },
    ]);
    expect(r.ok && r.warnings).toEqual(['Row 2: 1 extra cell(s) ignored.']);
    expect(parsePastedRows('a,,b\n1,2,3')).toEqual({
      ok: false,
      error: 'Column 2 has no name in the header.',
    });
    expect(parsePastedRows('a,a\n1,2')).toEqual({
      ok: false,
      error: 'The header names "a" twice.',
    });
    expect(parsePastedRows('\n\n').ok).toBe(false);
  });

  it('copies a table as CSV', () => {
    expect(tableToCsv(listTable([{ a: 'x, y', b: [1] }, { a: 'z' }]))).toBe(
      'a,b\r\n"x, y",[1]\r\nz,\r\n',
    );
  });
});

describe('07.10 signal sparkline (05.9 formulas)', () => {
  it('samples the waves over two periods', () => {
    const sine = sampleSignal(
      { wave: 'sine', min: 0, max: 180, periodMs: 20000 },
      { count: 5, durationMs: 20000 },
    );
    expect(sine.points.map((v) => Math.round(v * 1000) / 1000)).toEqual([0, 90, 180, 90, 0]);
    expect(sampleSignal({ wave: 'square', min: 1, max: 2 }, { count: 3 }).points).toEqual([
      1, 1, 1,
    ]);
    expect(
      sampleSignal(
        { wave: 'saw', max: 10, periodMs: 1000, phase: 0.5 },
        { count: 2, durationMs: 0 },
      ).points,
    ).toEqual([5, 5]);
    expect(sampleSignal({ wave: 'constant', min: 4 }).high).toBe(4);
    expect(previewDuration({ wave: 'sine', periodMs: 20000 })).toBe(40000);
    expect(previewDuration({ wave: 'ramp', periodMs: 1000 })).toBe(1250);
  });

  it('runs a ramp once and holds, and rounds integer signals half away from zero', () => {
    const ramp = sampleSignal({ wave: 'ramp', min: 0, max: 1, periodMs: 1000 }, { count: 6 });
    expect(ramp.points.at(-1)).toBe(1);
    expect(ramp.points[4]).toBe(1);
    const int = sampleSignal(
      { wave: 'saw', min: -1, max: 0, periodMs: 1000, integer: true },
      { count: 3, durationMs: 500 },
    );
    expect(int.points).toEqual([-1, -1, -1]);
    expect(
      sampleSignal({ wave: 'saw', min: 0, max: 1, integer: true }, { count: 2, durationMs: 500 })
        .points,
    ).toEqual([0, 1]);
  });

  it('walks randomly like Play (fixture signal-random-walk)', () => {
    const walk = sampleSignal(
      { wave: 'randomWalk', min: 0, max: 100, stepPerSec: 60, seed: 1 },
      { count: 3, durationMs: 100, randomSeed: 0 },
    );
    expect(walk.points).toEqual([50, 49.31451340345666, 50.7755781407468]);
    const other = sampleSignal(
      { wave: 'randomWalk', min: 0, max: 100, stepPerSec: 60, seed: 1 },
      { count: 3, durationMs: 100, randomSeed: 5 },
    );
    expect(other.points).not.toEqual(walk.points);
  });
});

/** The repository root: the folder with `pnpm-workspace.yaml` above the working directory. */
function repoRoot(): string {
  for (let dir = process.cwd(); ; dir = dirname(dir)) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir;
    if (dirname(dir) === dir) throw new Error('Run the tests inside the repository');
  }
}

describe('10.2 the tutorial builds the demo’s data in the editor', () => {
  it('Appendix C pastes into exactly the sample’s 30 tracks', () => {
    const root = repoRoot();
    const tutorial = readFileSync(join(root, 'Docs', 'tutorial', 'drive-demo.md'), 'utf8');
    const appendix = tutorial.slice(tutorial.indexOf('## Appendix C'));
    const csv = /```csv\n([\s\S]*?)```/.exec(appendix)?.[1] ?? '';
    const media = JSON.parse(
      readFileSync(join(root, 'samples', 'drive-demo', 'data', 'media.data.json'), 'utf8'),
    ) as { fields: { tracks: { value: unknown[] } } };
    const pasted = parsePastedRows(csv);
    expect(pasted.ok && pasted.warnings).toEqual([]);
    expect(
      pasted.ok && tableList({ records: true, columns: pasted.columns, rows: pasted.rows }),
    ).toEqual(media.fields.tracks.value);
  });
});
