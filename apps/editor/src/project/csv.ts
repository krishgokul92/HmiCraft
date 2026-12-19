/**
 * CSV data assets in the editor (P1 sequences, 02 § 2.12–2.13, 07 § 7.10–7.11): reading an
 * imported file with the runtime's own rules (`@hmicraft/runtime-core` `parseCsv`, so the preview
 * shows what Play plays), its meta stats, import warnings, and the preview of a sequence
 * (duration, samples, a sparkline).
 */
import {
  CSV_MAX_BYTES,
  buildSequenceTrack,
  csvStats,
  parseCsv,
  sampleSequence,
  sequenceSpec,
  type CsvStats,
  type CsvTable,
  type SequenceTrack,
} from '@hmicraft/runtime-core';

export type CsvRead =
  { ok: true; table: CsvTable; stats: CsvStats; warnings: string[] } | { ok: false; error: string };

/**
 * Reads CSV bytes (09 § 9.7: at most 50 MB; UTF-8, a BOM ignored). Warnings list what Play will
 * skip: rows with the wrong number of cells, and the absence of numeric columns.
 */
export function readCsv(bytes: Uint8Array): CsvRead {
  if (bytes.byteLength > CSV_MAX_BYTES) {
    return { ok: false, error: `The file is larger than ${CSV_MAX_BYTES / 1024 / 1024} MB` };
  }
  const text = new TextDecoder('utf-8').decode(bytes);
  const parsed = parseCsv(text);
  if (!parsed.ok) return parsed;
  const table = parsed.table;
  const stats = csvStats(table);
  const warnings: string[] = [];
  if (table.badRows > 0) {
    const lines = table.badLines.slice(0, 5).join(', ');
    const more = table.badRows > 5 ? ', …' : '';
    warnings.push(
      `${table.badRows} row${table.badRows === 1 ? ' has' : 's have'} a different number of cells than the header (line${table.badLines.length === 1 ? '' : 's'} ${lines}${more}); sequences skip ${table.badRows === 1 ? 'it' : 'them'}`,
    );
  }
  if (stats.numeric.length === 0) warnings.push('No column holds only numbers');
  return { ok: true, table, stats, warnings };
}

/** The meta fields of an imported CSV (02 § 2.12 `columns`, `stats`). */
export function csvMeta(
  table: CsvTable,
  stats: CsvStats,
): {
  kind: 'data';
  columns: string[];
  stats: CsvStats;
} {
  return { kind: 'data', columns: [...table.columns], stats };
}

/**
 * A good default time column: a column that never decreases, preferring names such as `t`,
 * `time`, `t_ms`, `time_s`, `timestamp`; null if there is none.
 */
export function guessTimeColumn(stats: { ascending: readonly string[] }): string | null {
  const named = stats.ascending.find((c) => /^(t|time|timestamp|ts)([_ \-[(].*)?$/i.test(c));
  return named ?? null;
}

/** The unit of a time column guessed from its name (`time_s`, `t [s]` → s), else ms. */
export function guessTimeUnit(column: string): 'ms' | 's' {
  return /(^|[_ \-[(])s(ec(onds?)?)?\)?\]?$/i.test(column) ? 's' : 'ms';
}

/** What the Data panel shows about a sequence field (07 § 7.10). */
export interface SequencePreview {
  track: SequenceTrack | null;
  error?: string;
  /** Samples that will play. */
  samples: number;
  /** Rows skipped for bad cells or backward times. */
  skipped: number;
  /** Time of the last sample (or the loop period), ms. */
  durationMs: number;
  /** Evenly spaced values over the duration, for the sparkline. */
  points: number[];
}

/** The preview of a sequence definition (02 § 2.13 field) on a table. */
export function previewSequence(
  table: CsvTable,
  field: Readonly<Record<string, unknown>>,
  points = 120,
): SequencePreview {
  const built = buildSequenceTrack(table, sequenceSpec(field));
  const track = built.track;
  if (track === null) {
    return {
      track: null,
      ...(built.error !== undefined ? { error: built.error } : {}),
      samples: 0,
      skipped: built.skipped,
      durationMs: 0,
      points: [],
    };
  }
  const durationMs = track.periodMs > 0 ? track.periodMs : track.durationMs;
  const out: number[] = [];
  const n = Math.max(2, points);
  for (let i = 0; i < n; i++) {
    const t = durationMs <= 0 ? 0 : (durationMs * i) / (n - 1);
    // The end of a loop period is its start again: show the moment just before.
    out.push(sampleSequence(track, track.periodMs > 0 && i === n - 1 ? t - 1e-6 : t));
  }
  return {
    track,
    samples: track.times.length,
    skipped: built.invalid + built.backwards,
    durationMs,
    points: out,
  };
}

/** An SVG path (`M…L…`) of values scaled into a `width`×`height` box (min at the bottom). */
export function sparklinePath(values: readonly number[], width: number, height: number): string {
  if (values.length === 0) return '';
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const span = max - min || 1;
  const step = values.length > 1 ? width / (values.length - 1) : 0;
  return values
    .map((v, i) => {
      const x = Math.round(i * step * 10) / 10;
      const y = Math.round((height - ((v - min) / span) * height) * 10) / 10;
      return `${i === 0 ? 'M' : 'L'}${x} ${y}`;
    })
    .join('');
}

/** `12.5 s`, `850 ms`, `2 min 5 s`. */
export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const s = ms / 1000;
  if (s < 120) return `${Math.round(s * 10) / 10} s`;
  const m = Math.floor(s / 60);
  return `${m} min ${Math.round(s - m * 60)} s`;
}
