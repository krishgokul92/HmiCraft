/** Recorded data as numbers (12.12): what sequences play back (02 § 2.13). */
import { csvNumber, parseCsv } from '@hmicraft/runtime-core';

import type { TextTable } from './tables';
import { Writer } from './writer';

/** Why a cell has no number: the lowest bits of its NaN. */
const NOT_A_NUMBER = 0;
const EMPTY = 1;
const BAD_ROW = 2;

export type DataResult =
  { ok: true; section: Uint8Array; rows: number; badRows: number } | { ok: false; error: string };

export function writeData(csv: string, texts: TextTable): DataResult {
  const parsed = parseCsv(csv);
  if (!parsed.ok) return parsed;
  const { columns, rows, badRows } = parsed.table;
  const out = new Writer();
  out.u32(rows.length);
  out.u32(columns.length);
  for (const name of columns) {
    out.u32(texts.add(name));
    out.u32(0);
  }
  const gap = (why: number): void => {
    out.u32(why);
    out.u32(0x7ff80000);
  };
  columns.forEach((_, column) => {
    for (const row of rows) {
      if (row === null) {
        gap(BAD_ROW);
        continue;
      }
      const n = csvNumber(row[column]);
      if (n === null) gap(EMPTY);
      else if (Number.isNaN(n)) gap(NOT_A_NUMBER);
      else out.f64(n);
    }
  });
  return { ok: true, section: out.finish(), rows: rows.length, badRows };
}
