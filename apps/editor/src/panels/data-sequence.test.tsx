import { parseCsv, type CsvTable } from '@hmicraft/runtime-core';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  formatDuration,
  guessTimeColumn,
  guessTimeUnit,
  previewSequence,
  readCsv,
  sparklinePath,
} from '../project/csv';
import { useFeedConsent } from '../play/feed-consent';
import type { ProjectSession } from '../project/session';
import { useDataSelection } from '../state/data-selection';
import { useEditor } from '../state/editor-store';
import { usePlay } from '../state/play-store';
import { DataPanel, designValueOf, type DataActions } from './DataPanel';
import { fieldNameFor } from './DataSequence';

const CSV = 'time_s,speed [km/h],gear\n0,0,P\n0.5,20,D\n1.5,60,D\n';
const enc = (s: string) => new TextEncoder().encode(s);

function table(text: string): CsvTable {
  const r = parseCsv(text);
  if (!r.ok) throw new Error(r.error);
  return r.table;
}

describe('07.11 CSV import (P1)', () => {
  it('reads a CSV with the runtime rules and computes its meta stats', () => {
    const r = readCsv(enc(`${CSV}oops\n`));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.table.columns).toEqual(['time_s', 'speed [km/h]', 'gear']);
    expect(r.stats).toEqual({
      rows: 4,
      numeric: ['time_s', 'speed [km/h]'],
      ascending: ['time_s', 'speed [km/h]'],
      badRows: 1,
    });
    expect(r.warnings[0]).toMatch(
      /^1 row has a different number of cells than the header \(line 5\)/,
    );
  });

  it('refuses files over 50 MB and files without a header', () => {
    const big = { byteLength: 50 * 1024 * 1024 + 1 } as Uint8Array;
    expect(readCsv(big)).toEqual({ ok: false, error: 'The file is larger than 50 MB' });
    expect(readCsv(enc('\n\n'))).toEqual({ ok: false, error: 'The CSV file has no header line' });
  });

  it('guesses the time column, its unit and field names', () => {
    expect(guessTimeColumn({ ascending: ['speed', 'time_s'] })).toBe('time_s');
    expect(guessTimeColumn({ ascending: ['speed'] })).toBeNull();
    expect(guessTimeUnit('time_s')).toBe('s');
    expect(guessTimeUnit('t [s]')).toBe('s');
    expect(guessTimeUnit('t_ms')).toBe('ms');
    expect(fieldNameFor('speed [km/h]')).toBe('speed');
    expect(fieldNameFor('Engine RPM')).toBe('engineRPM');
    expect(fieldNameFor('2nd')).toBe('c2nd');
  });

  it('previews a sequence: samples, duration and evenly spaced points', () => {
    const p = previewSequence(
      table(CSV),
      { source: 'a', column: 'speed [km/h]', timeColumn: 'time_s', timeUnit: 's' },
      4,
    );
    expect(p.samples).toBe(3);
    expect(p.durationMs).toBe(1500);
    expect(p.points).toEqual([0, 20, 40, 60]);
    expect(previewSequence(table(CSV), { source: 'a', column: 'gear' }).error).toBe(
      'column "gear" has no numbers',
    );
    expect(sparklinePath([0, 10], 10, 10)).toBe('M0 10L10 0');
    expect(formatDuration(1500)).toBe('1.5 s');
    expect(formatDuration(125_000)).toBe('2 min 5 s');
  });

  it('05.16 a sequence without designValue has no design value until its CSV is read', () => {
    expect(designValueOf({ kind: 'sequence', source: 'a', column: 'v' })).toBeUndefined();
    expect(designValueOf({ kind: 'sequence', designValue: 3 })).toBe(3);
  });
});

describe('07.10 Data panel: sequences and feeds (P1)', () => {
  afterEach(() => {
    cleanup();
    useEditor.setState({ session: null, revision: 0 });
    useDataSelection.getState().select(null);
    usePlay.getState().stop();
  });

  function setup(data: Record<string, unknown>) {
    const docs = [
      { id: 'ds_v', kind: 'data', path: 'data/v.data.json', data },
      {
        id: 'ast_trip',
        kind: 'asset',
        path: 'assets/data/trip.csv.meta.json',
        data: { kind: 'data', columns: ['time_s', 'speed [km/h]', 'gear'] },
      },
    ];
    const session = {
      root: '/p',
      store: {
        readOnly: false,
        getDoc: (id: string) => docs.find((d) => d.id === id),
        listDocs: (kind?: string) => docs.filter((d) => !kind || d.kind === kind),
      },
    } as unknown as ProjectSession;
    useEditor.setState({ session, revision: 0 });
    const actions = {
      updateDataField: vi.fn(),
      setDataFieldKind: vi.fn(),
      setDataFeed: vi.fn(),
      addDataFields: vi.fn(),
      importCsv: vi.fn(() => Promise.resolve('ast_trip')),
      csvAssets: () => [
        {
          id: 'ast_trip',
          label: 'data/trip.csv',
          columns: ['time_s', 'speed [km/h]', 'gear'],
          numeric: ['time_s', 'speed [km/h]'],
          ascending: ['time_s', 'speed [km/h]'],
        },
      ],
      csvTable: () => Promise.resolve(table(CSV)),
    } satisfies DataActions;
    render(<DataPanel actions={actions} />);
    return actions;
  }

  it('edits a sequence and previews it', async () => {
    const actions = setup({
      name: 'v',
      fields: {
        trip: {
          kind: 'sequence',
          source: 'ast_trip',
          column: 'speed [km/h]',
          timeColumn: 'time_s',
          timeUnit: 's',
        },
      },
    });
    fireEvent.click(screen.getByText('trip'));
    expect(await screen.findByText(/3 samples · 1.5 s/)).toBeTruthy();
    const editor = screen.getByLabelText('Field data.v.trip');
    fireEvent.click(within(editor).getByLabelText('Loop'));
    expect(actions.updateDataField).toHaveBeenCalledWith('ds_v', 'trip', { loop: true });
    fireEvent.change(within(editor).getByLabelText('Preview time'), { target: { value: '0.5' } });
    fireEvent.click(within(editor).getByText('Use as design value'));
    expect(actions.updateDataField).toHaveBeenLastCalledWith('ds_v', 'trip', { designValue: 30 });
  });

  it('binds CSV columns to new sequence fields after an import', async () => {
    const actions = setup({ name: 'v', fields: {} });
    await act(async () => {
      fireEvent.click(screen.getByText('Import CSV…'));
      await Promise.resolve();
    });
    const panel = await screen.findByLabelText('Bind data/trip.csv');
    expect(within(panel).getByLabelText<HTMLSelectElement>('Time').value).toBe('time_s');
    fireEvent.click(within(panel).getByLabelText('Bind speed [km/h]'));
    fireEvent.click(within(panel).getByText('Create sequence'));
    expect(actions.addDataFields).toHaveBeenCalledWith('ds_v', [
      {
        name: 'speed',
        def: {
          kind: 'sequence',
          type: 'number',
          source: 'ast_trip',
          column: 'speed [km/h]',
          timeColumn: 'time_s',
          timeUnit: 's',
          loop: true,
        },
      },
    ]);
  });

  it('says when a feed came with the project, and lets the user allow it', () => {
    const allowDataFeed = vi.fn();
    const actions = setup({
      name: 'v',
      fields: { x: { kind: 'value', type: 'number', value: 1 } },
      feed: { url: 'wss://collector.example', enabled: true },
    });
    Object.assign(actions, { allowDataFeed });
    expect(screen.getByText('⇄ not allowed')).toBeTruthy();
    fireEvent.click(screen.getByText('v'));
    const feed = screen.getByLabelText('Data feed');
    expect(within(feed).getByText(/came with the project/)).toBeTruthy();
    fireEvent.click(within(feed).getByRole('button', { name: 'Allow' }));
    expect(allowDataFeed).toHaveBeenCalledWith('ds_v');
    act(() =>
      useFeedConsent
        .getState()
        .allow('/p', [{ url: 'wss://collector.example', sendWrites: false }]),
    );
    expect(screen.getByText('⇄ feed')).toBeTruthy();
    expect(within(feed).queryByRole('button', { name: 'Allow' })).toBeNull();
  });

  it('a look at the address of a feed changes nothing, also with a space after it', () => {
    const actions = setup({
      name: 'v',
      fields: { x: { kind: 'value', type: 'number', value: 1 } },
      feed: { url: 'wss://collector.example ', enabled: true },
    });
    fireEvent.click(screen.getByText('v'));
    const url = within(screen.getByLabelText('Data feed')).getByPlaceholderText(
      'ws://127.0.0.1:9100',
    );
    act(() => url.focus());
    act(() => url.blur());
    expect(actions.setDataFeed).not.toHaveBeenCalled();
    act(() => url.focus());
    fireEvent.change(url, { target: { value: 'wss://collector.example/2 ' } });
    act(() => url.blur());
    expect(actions.setDataFeed).toHaveBeenCalledWith('ds_v', {
      url: 'wss://collector.example/2',
      enabled: true,
      sendWrites: false,
    });
  });

  it('edits the feed of a source and shows its state in Play', () => {
    const actions = setup({
      name: 'v',
      fields: { x: { kind: 'value', type: 'number', value: 1 } },
      feed: { url: 'ws://127.0.0.1:9100' },
    });
    expect(screen.getByText('⇄ feed off')).toBeTruthy();
    fireEvent.click(screen.getByText('v'));
    const feed = screen.getByLabelText('Data feed');
    fireEvent.click(within(feed).getByLabelText('Enabled'));
    expect(actions.setDataFeed).toHaveBeenCalledWith('ds_v', {
      url: 'ws://127.0.0.1:9100',
      enabled: true,
      sendWrites: false,
    });
    const url = within(feed).getByPlaceholderText('ws://127.0.0.1:9100');
    fireEvent.change(url, { target: { value: 'http://nope' } });
    expect(within(feed).getByText('Use a ws:// or wss:// URL.')).toBeTruthy();
    act(() => {
      usePlay.getState().start(null);
      usePlay.getState().setStatus('running');
      usePlay.getState().setFeeds([
        {
          source: 'v',
          url: 'ws://127.0.0.1:9100',
          state: 'closed',
          error: 'connection failed',
          received: 0,
          rejected: 0,
          sent: 0,
        },
      ]);
    });
    expect(screen.getByLabelText('Feed closed').getAttribute('title')).toContain(
      'connection failed',
    );
  });
});
