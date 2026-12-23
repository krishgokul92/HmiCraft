/**
 * String table CSV import/export for translators (07 § 7.16, P1): RFC 4180 with a `key,<locales>`
 * header, round-trip safe; an import shows what it changes and is one undo step.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '../App';
import { MemoryPlatform } from '../platform/memory';
import { SAMPLE_PROJECT_FILES, SAMPLE_PROJECT_ROOT } from '../platform/sample-project';
import { useEditor } from '../state/editor-store';
import {
  csvField,
  detectDelimiter,
  parseCsv,
  planStringsImport,
  stringsToCsv,
} from './strings-csv';
import { openSample as clickOpenSample } from '../test-app';

afterEach(() => {
  cleanup();
  useEditor.getState().session?.dispose();
  useEditor.getState().setSession(null);
});

const TABLES: Record<string, Record<string, string>> = {
  'en-US': {
    'home.title': 'Home',
    'media.count': '{n, plural, one {# track} other {# tracks}}',
    'note.multi': 'Line 1\nLine "2", end',
    'pad.space': ' padded ',
  },
  'de-DE': { 'home.title': 'Startseite', 'media.count': '' },
};
const LOCALES = ['en-US', 'de-DE'];
const strings = (l: string) => TABLES[l] ?? null;

describe('07.16 strings CSV format', () => {
  it('quotes fields per RFC 4180', () => {
    expect(csvField('plain')).toBe('plain');
    expect(csvField('a,b')).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField('two\nlines')).toBe('"two\nlines"');
    expect(csvField(' lead')).toBe('" lead"');
  });

  it('exports a key + locales header, sorted keys, empty missing cells, BOM and CRLF', () => {
    const csv = stringsToCsv(LOCALES, strings);
    expect(csv.startsWith('\uFEFFkey,en-US,de-DE\r\n')).toBe(true);
    expect(csv.endsWith('\r\n')).toBe(true);
    const parsed = parseCsv(csv);
    expect(parsed).toEqual({
      ok: true,
      rows: [
        ['key', 'en-US', 'de-DE'],
        ['home.title', 'Home', 'Startseite'],
        ['media.count', '{n, plural, one {# track} other {# tracks}}', ''],
        ['note.multi', 'Line 1\nLine "2", end', ''],
        ['pad.space', ' padded ', ''],
      ],
    });
  });

  it('round-trips: importing the export changes nothing', () => {
    const r = planStringsImport(stringsToCsv(LOCALES, strings), LOCALES, strings);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.edits).toEqual([]);
    expect(r.plan.warnings).toEqual([]);
    expect(r.plan.unchanged).toBe(5);
  });

  it('parses LF and CRLF, quoted line breaks, and reports a quote that never closes', () => {
    expect(parseCsv('a,b\nc,"d\r\ne"\n')).toEqual({
      ok: true,
      rows: [
        ['a', 'b'],
        ['c', 'd\r\ne'],
      ],
    });
    expect(parseCsv('a,"b')).toEqual({
      ok: false,
      error: 'Line 1: a quoted field is never closed.',
    });
    expect(parseCsv('a,"b"x')).toMatchObject({ ok: false });
    expect(detectDelimiter('key;en-US;de-DE\r\nx;"a,b";c')).toBe(';');
    expect(detectDelimiter('key\ten-US')).toBe('\t');
    expect(detectDelimiter('"key;x",en-US')).toBe(',');
  });

  it('imports by the documented rules', () => {
    const csv = [
      'key;de-DE;fr-FR;en-US',
      'home.title;Start;Accueil;', // change de-DE; empty en-US changes nothing
      'media.count;{n} Titel;;', // fills a missing (empty) translation
      'new.key;Neu;;', // a key the project lacks: added to every locale
      'bad key;x;;',
      'home.title;Doppelt;;',
      ';orphan;;',
      'pad.space; padded ;;;extra',
      '',
    ].join('\r\n');
    const r = planStringsImport(csv, LOCALES, strings);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.unknownLocales).toEqual(['fr-FR']);
    expect(r.plan.newKeys).toEqual(['new.key']);
    expect(r.plan.changes).toEqual([
      { locale: 'de-DE', key: 'home.title', value: 'Start', from: 'Startseite' },
      { locale: 'de-DE', key: 'media.count', value: '{n} Titel', from: '' },
      { locale: 'de-DE', key: 'new.key', value: 'Neu', from: undefined },
      { locale: 'de-DE', key: 'pad.space', value: ' padded ', from: undefined },
    ]);
    expect(r.plan.edits).toContainEqual({ locale: 'en-US', key: 'new.key', value: '' });
    expect(r.plan.edits).toHaveLength(5);
    expect(r.plan.warnings).toEqual([
      'Ignored the column of fr-FR: not a locale of this project.',
      'Row 5: "bad key" is not a valid key; skipped.',
      'Row 6: home.title appears again; only its first row is used.',
      'Row 7: no key; skipped.',
      'Row 8: 1 extra cell(s) ignored.',
    ]);
  });

  it('refuses a file without a key header', () => {
    expect(planStringsImport('id,en-US\nx,y', LOCALES, strings)).toEqual({
      ok: false,
      error: 'The first row must be a header starting with "key", then locales.',
    });
    expect(planStringsImport('key,en-US,en-US\n', LOCALES, strings)).toEqual({
      ok: false,
      error: 'The locale en-US has two columns.',
    });
  });
});

const CSV_PATH = '/inbox/translations.csv';

async function openSample(files: Record<string, string> = {}) {
  const platform = new MemoryPlatform({
    files: { ...SAMPLE_PROJECT_FILES, ...files },
    pickFilesResult: [CSV_PATH],
    exportFolderResult: '/out',
  });
  render(<App platform={platform} sampleRoot={SAMPLE_PROJECT_ROOT} />);
  clickOpenSample();
  await screen.findByRole('toolbar', { name: 'Main toolbar' });
  // First the start screen: opening, it comes in front of the strings.
  await waitFor(() => expect(useEditor.getState().activeDocId).not.toBeNull());
  act(() => useEditor.getState().openAux('strings'));
  await screen.findByRole('button', { name: 'Import CSV…' });
  return { platform, store: useEditor.getState().session!.store };
}

/** A locale's strings ({} when it has no strings file yet). */
const stringsOf = (locale: string): Record<string, string> =>
  (useEditor.getState().session!.store.getDoc(`strings:${locale}`)?.data.strings ?? {}) as Record<
    string,
    string
  >;

describe('07.16 string table: CSV import and export (memory platform)', () => {
  it('exports every key and locale to the chosen folder', async () => {
    const { platform } = await openSample();
    fireEvent.click(screen.getByRole('button', { name: 'Export CSV…' }));
    const path = '/out/drive-demo-strings.csv';
    await screen.findByText(`Exported the string table to ${path}`);
    const text = await platform.fs.readText(path);
    const rows = parseCsv(text);
    expect(rows.ok && rows.rows[0]).toEqual(['key', 'en-US', 'de-DE']);
    const keys = Object.keys(stringsOf('en-US')).sort();
    expect(rows.ok && rows.rows.slice(1).map((r) => r[0])).toEqual(keys);
  });

  it('previews an import, then applies it as one undo step', async () => {
    const key = Object.keys(SAMPLE_STRINGS_EN())[0]!;
    const { store } = await openSample({
      [CSV_PATH]: `\uFEFFkey,de-DE,xx-XX\r\n${key},Übersetzt,?\r\nfresh.key,Frisch,\r\n`,
    });
    // The sample has no de-DE strings file yet: the import creates it.
    const deBefore = stringsOf('de-DE')[key];
    expect(deBefore).toBeUndefined();
    fireEvent.click(screen.getByRole('button', { name: 'Import CSV…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Import translations.csv' });
    expect(within(dialog).getByLabelText('Import summary').textContent).toMatch(
      /1 new key; 0 already up to date/,
    );
    expect(within(dialog).getByText(/Ignored the column of xx-XX/)).toBeTruthy();
    const table = within(dialog).getByRole('table', { name: 'Changes' });
    expect(within(table).getByText('Übersetzt')).toBeTruthy();
    expect(stringsOf('de-DE')[key]).toBe(deBefore);
    const before = store.history().applied;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Import' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(stringsOf('de-DE')[key]).toBe('Übersetzt');
    expect(stringsOf('de-DE')['fresh.key']).toBe('Frisch');
    expect(stringsOf('en-US')['fresh.key']).toBe('');
    expect(store.history().applied).toBe(before + 1);
    expect(store.history().entries[before]!.label).toBe('Import strings from translations.csv');
    act(() => store.undo());
    expect(stringsOf('de-DE')[key]).toBe(deBefore);
    expect(stringsOf('en-US')['fresh.key']).toBeUndefined();
  });

  it('explains a file it cannot read, and changes nothing', async () => {
    const { store } = await openSample({ [CSV_PATH]: 'name,en-US\nx,y\n' });
    const before = store.history().applied;
    fireEvent.click(screen.getByRole('button', { name: 'Import CSV…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Import translations.csv' });
    expect(within(dialog).getByText(/must be a header starting with "key"/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(store.history().applied).toBe(before);
  });
});

/** The sample project's en-US strings, from its files. */
function SAMPLE_STRINGS_EN(): Record<string, string> {
  const text = SAMPLE_PROJECT_FILES[`${SAMPLE_PROJECT_ROOT}/locales/en-US.strings.json`]!;
  return (JSON.parse(text) as { strings: Record<string, string> }).strings;
}
