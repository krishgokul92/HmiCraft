import { describe, expect, it } from 'vitest';

import {
  CSV_MAX_BYTES,
  buildSequenceTrack,
  csvColumn,
  csvNumber,
  csvStats,
  parseCsv,
  sampleSequence,
  sequenceSpec,
  utf8Length,
  type CsvTable,
} from './csv';

function table(text: string): CsvTable {
  const r = parseCsv(text);
  if (!r.ok) throw new Error(r.error);
  return r.table;
}

describe('02.12 CSV parsing', () => {
  it('reads a header and rows (LF, CRLF and CR), skipping blank lines and a BOM', () => {
    const t = table('﻿t_ms,speed\r\n0,1\n\n100,2\r200,3\r\n');
    expect(t.columns).toEqual(['t_ms', 'speed']);
    expect(t.rows).toEqual([
      ['0', '1'],
      ['100', '2'],
      ['200', '3'],
    ]);
    expect(t.badRows).toBe(0);
    expect(t.delimiter).toBe(',');
  });

  it('handles quoted fields with delimiters, quotes and line breaks', () => {
    const t = table('name,note\n"a, b","say ""hi"""\n"x\ny",z\n');
    expect(t.rows).toEqual([
      ['a, b', 'say "hi"'],
      ['x\ny', 'z'],
    ]);
  });

  it('detects semicolon and tab delimiters from the header', () => {
    expect(table('a;b\n1;2\n').delimiter).toBe(';');
    expect(table('a\tb\n1\t2\n').rows).toEqual([['1', '2']]);
    // A comma inside quotes does not count.
    expect(table('"a,x";b\n1;2\n').columns).toEqual(['a,x', 'b']);
  });

  it('names empty and repeated columns', () => {
    expect(table(' t , ,v,v\n1,2,3,4\n').columns).toEqual(['t', 'column_1', 'v', 'v_3']);
  });

  it('keeps bad rows as numbered gaps with their line numbers', () => {
    const t = table('a,b\n1,2\n3\n4,5,6\n7,8\n');
    expect(t.rows).toEqual([['1', '2'], null, null, ['7', '8']]);
    expect(t.badRows).toBe(2);
    expect(t.badLines).toEqual([3, 4]);
  });

  it('rejects files without a header and files over 50 MB', () => {
    expect(parseCsv('\n\n  \n')).toEqual({ ok: false, error: 'The CSV file has no header line' });
    expect(CSV_MAX_BYTES).toBe(50 * 1024 * 1024);
    const big = 'a\n' + '1'.repeat(CSV_MAX_BYTES);
    expect(parseCsv(big).ok).toBe(false);
  });

  it('counts UTF-8 bytes', () => {
    expect(utf8Length('aé€😀')).toBe(1 + 2 + 3 + 4);
  });

  it('parses numbers strictly', () => {
    expect(csvNumber(' 12.5 ')).toBe(12.5);
    expect(csvNumber('-.5')).toBe(-0.5);
    expect(csvNumber('5.')).toBe(5);
    expect(csvNumber('1e3')).toBe(1000);
    expect(csvNumber('')).toBeNull();
    expect(csvNumber(undefined)).toBeNull();
    expect(Number.isNaN(csvNumber('1,5'))).toBe(true);
    expect(Number.isNaN(csvNumber('0x10'))).toBe(true);
    expect(Number.isNaN(csvNumber('NaN'))).toBe(true);
    expect(Number.isNaN(csvNumber('abc'))).toBe(true);
  });

  it('computes stats: rows, numeric and ascending columns, bad rows', () => {
    const t = table('t,v,gear,down\n0,1,P,5\n1,,D,4\n1,3,D,6\nbad\n');
    expect(csvStats(t)).toEqual({
      rows: 4,
      numeric: ['t', 'v', 'down'],
      ascending: ['t', 'v'],
      badRows: 1,
    });
    expect(csvColumn(t, 'v')).toEqual([1, null, 3, null]);
    expect(csvColumn(t, 'nope')).toBeNull();
  });
});

describe('05.9 sequences', () => {
  const csv = table('t_ms,speed,t_s\n0,0,10\n1000,100,11\n2000,50,12\n');

  it('defaults: no time column, 100 ms rows, linear, no loop', () => {
    expect(sequenceSpec({ source: 'ast_a', column: 'speed' })).toEqual({
      source: 'ast_a',
      column: 'speed',
      timeColumn: null,
      timeScale: 1,
      sampleMs: 100,
      loop: false,
      step: false,
    });
  });

  it('linear interpolation on a time column, holding the last value', () => {
    const { track } = buildSequenceTrack(
      csv,
      sequenceSpec({ source: 'a', column: 'speed', timeColumn: 't_ms' }),
    );
    expect(track).not.toBeNull();
    if (track === null) return;
    expect(track.durationMs).toBe(2000);
    expect(sampleSequence(track, 0)).toBe(0);
    expect(sampleSequence(track, 250)).toBe(25);
    expect(sampleSequence(track, 1500)).toBe(75);
    expect(sampleSequence(track, 5000)).toBe(50);
  });

  it('step interpolation and seconds, relative to the first time', () => {
    const { track } = buildSequenceTrack(
      csv,
      sequenceSpec({
        source: 'a',
        column: 'speed',
        timeColumn: 't_s',
        timeUnit: 's',
        interpolate: 'step',
      }),
    );
    if (track === null) throw new Error('no track');
    expect(sampleSequence(track, 999)).toBe(0);
    expect(sampleSequence(track, 1000)).toBe(100);
    expect(sampleSequence(track, 1999)).toBe(100);
    expect(sampleSequence(track, 2000)).toBe(50);
  });

  it('loops with a time column wrap right after the last row', () => {
    const { track } = buildSequenceTrack(
      csv,
      sequenceSpec({ source: 'a', column: 'speed', timeColumn: 't_ms', loop: true }),
    );
    if (track === null) throw new Error('no track');
    expect(track.periodMs).toBe(2000);
    expect(sampleSequence(track, 2000)).toBe(0);
    expect(sampleSequence(track, 2250)).toBe(25);
  });

  it('loops without a time column: each row lasts sampleMs, linear wraps to the first row', () => {
    const { track } = buildSequenceTrack(
      csv,
      sequenceSpec({ source: 'a', column: 'speed', sampleMs: 100, loop: true }),
    );
    if (track === null) throw new Error('no track');
    expect(track.periodMs).toBe(300);
    expect(sampleSequence(track, 150)).toBe(75);
    expect(sampleSequence(track, 250)).toBe(25); // last row → first row
    expect(sampleSequence(track, 300)).toBe(0);
    const step = buildSequenceTrack(
      csv,
      sequenceSpec({ source: 'a', column: 'speed', loop: true, interpolate: 'step' }),
    ).track;
    if (step === null) throw new Error('no track');
    expect(sampleSequence(step, 250)).toBe(50);
    expect(sampleSequence(step, 300)).toBe(0);
  });

  it('skips bad rows and backward times, keeping row numbers', () => {
    const t = table('t,v\n0,1\nx\n200,abc\n300,4\n100,9\n,7\n400,\n');
    const b = buildSequenceTrack(t, sequenceSpec({ source: 'a', column: 'v', timeColumn: 't' }));
    expect(b.skipped).toBe(5);
    expect(b.invalid).toBe(2);
    expect(b.backwards).toBe(1);
    expect(Array.from(b.track?.times ?? [])).toEqual([0, 300]);
    // Without a time column, row 3 stays at 300 ms although rows 1 and 2 are bad.
    const r = buildSequenceTrack(t, sequenceSpec({ source: 'a', column: 'v', sampleMs: 100 }));
    expect(Array.from(r.track?.times ?? [])).toEqual([0, 300, 400, 500]);
  });

  it('equal times make a jump', () => {
    const t = table('t,v\n0,0\n100,10\n100,20\n200,30\n');
    const { track } = buildSequenceTrack(
      t,
      sequenceSpec({ source: 'a', column: 'v', timeColumn: 't' }),
    );
    if (track === null) throw new Error('no track');
    expect(sampleSequence(track, 99)).toBeCloseTo(9.9, 12);
    expect(sampleSequence(track, 100)).toBe(20);
    expect(sampleSequence(track, 150)).toBe(25);
  });

  it('reports missing columns and columns without numbers', () => {
    expect(buildSequenceTrack(csv, sequenceSpec({ source: 'a', column: 'x' })).error).toBe(
      'the CSV has no column "x"',
    );
    expect(
      buildSequenceTrack(csv, sequenceSpec({ source: 'a', column: 'speed', timeColumn: 'y' }))
        .error,
    ).toBe('the CSV has no time column "y"');
    const words = table('a\nx\ny\n');
    expect(buildSequenceTrack(words, sequenceSpec({ source: 'a', column: 'a' })).error).toBe(
      'column "a" has no numbers',
    );
  });
});
