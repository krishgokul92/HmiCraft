/**
 * The P1 parts of the Data panel (07 § 7.10–7.11): sequence fields (CSV source, columns, timing,
 * a preview with duration and sparkline, and the design value at a chosen time), binding the
 * columns of an imported CSV to data paths, and a data source's external WebSocket feed (02 §
 * 2.13 `feed`, 08 § 8.5) with its connection state during Play.
 */
import { isFeedUrl } from '@hmicraft/model';
import type { CsvTable } from '@hmicraft/runtime-core';
import { sampleSequence } from '@hmicraft/runtime-core';
import { useEffect, useMemo, useState } from 'react';

import {
  formatDuration,
  guessTimeColumn,
  guessTimeUnit,
  previewSequence,
  sparklinePath,
} from '../project/csv';
import type { FeedInfo } from '../state/play-store';
import { NumInput } from '../ui/fields';

/** A CSV data asset as the Data panel lists it. */
export interface CsvAssetInfo {
  id: string;
  label: string;
  columns: string[];
  numeric: string[];
  ascending: string[];
}

/** A data source's feed settings (02 § 2.13). */
export interface FeedSettings {
  url: string;
  enabled?: boolean;
  sendWrites?: boolean;
}

/** What the P1 parts need from the editor. */
export interface DataP1Actions {
  csvAssets?(): CsvAssetInfo[];
  csvTable?(assetId: string): Promise<CsvTable | null>;
  importCsv?(): Promise<string | null>;
  addDataFields?(
    docId: string,
    fields: readonly { name: string; def: Record<string, unknown> }[],
  ): void;
  setDataFeed?(docId: string, feed: FeedSettings | null): void;
  /** The user allows the address of an enabled feed that came with the project (08 § 8.5). */
  allowDataFeed?(docId: string): void;
  /**
   * Creates a data source `data.<name>` with initial fields, in one undo step (07 § 7.12);
   * returns the model's message when it refuses.
   */
  createDataSource?(
    name: string,
    fields?: Readonly<Record<string, Readonly<Record<string, unknown>>>>,
  ): string | null | void;
}

/** The CSV bind panel's "Into" choice for a source that does not exist yet. */
const NEW_SOURCE = '\u0000new';

/** The parsed CSV of an asset, loaded on demand. */
function useCsvTable(actions: DataP1Actions, assetId: string | undefined): CsvTable | null {
  const [table, setTable] = useState<{ id: string; table: CsvTable | null } | null>(null);
  useEffect(() => {
    let live = true;
    if (assetId === undefined || actions.csvTable === undefined) return;
    void actions.csvTable(assetId).then((t) => {
      if (live) setTable({ id: assetId, table: t });
    });
    return () => {
      live = false;
    };
  }, [actions, assetId]);
  return table !== null && table.id === assetId ? table.table : null;
}

export function Sparkline({
  values,
  width = 220,
  height = 36,
  marker,
}: {
  values: readonly number[];
  width?: number;
  height?: number;
  /** Position of a time marker, 0–1. */
  marker?: number;
}) {
  const d = useMemo(() => sparklinePath(values, width, height), [values, width, height]);
  return (
    <svg
      className="sparkline"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label="Sparkline"
    >
      <path d={d} fill="none" stroke="var(--accent)" strokeWidth={1.5} />
      {marker !== undefined && (
        <line
          x1={marker * width}
          x2={marker * width}
          y1={0}
          y2={height}
          stroke="var(--warn)"
          strokeWidth={1}
        />
      )}
    </svg>
  );
}

/** Settings of a sequence field (02 § 2.13), with a preview of what Play plays (05 § 5.9). */
export function SequenceEditor({
  def,
  disabled,
  actions,
  update,
}: {
  def: Readonly<Record<string, unknown>>;
  disabled: boolean;
  actions: DataP1Actions;
  update(changes: Record<string, unknown>): void;
}) {
  const assets = actions.csvAssets?.() ?? [];
  const source = typeof def['source'] === 'string' ? def['source'] : undefined;
  const asset = assets.find((a) => a.id === source);
  const table = useCsvTable(actions, source);
  const preview = useMemo(
    () => (table === null ? null : previewSequence(table, def)),
    [table, def],
  );
  const [at, setAt] = useState(0);
  const timeColumn = typeof def['timeColumn'] === 'string' ? def['timeColumn'] : '';
  const columns = asset?.columns ?? [];
  const valueAt =
    preview?.track != null ? sampleSequence(preview.track, at * preview.durationMs) : null;

  return (
    <>
      <label className="trigger-field">
        <span>CSV</span>
        <select
          disabled={disabled}
          value={source ?? ''}
          onChange={(e) => {
            const next = assets.find((a) => a.id === e.target.value);
            update({
              source: e.target.value,
              ...(next !== undefined && !next.columns.includes(String(def['column']))
                ? { column: next.numeric[0] ?? next.columns[0] ?? 'value' }
                : {}),
            });
          }}
        >
          {asset === undefined && <option value={source ?? ''}>{source ?? '—'} (missing)</option>}
          {assets.map((a) => (
            <option key={a.id} value={a.id}>
              {a.label}
            </option>
          ))}
        </select>
      </label>
      <label className="trigger-field">
        <span>Column</span>
        <select
          disabled={disabled}
          value={String(def['column'] ?? '')}
          onChange={(e) => update({ column: e.target.value })}
        >
          {!columns.includes(String(def['column'])) && (
            <option value={String(def['column'] ?? '')}>
              {String(def['column'] ?? '')} (missing)
            </option>
          )}
          {columns.map((c) => (
            <option key={c} value={c}>
              {c}
              {asset !== undefined && !asset.numeric.includes(c) ? ' (not numeric)' : ''}
            </option>
          ))}
        </select>
      </label>
      <label className="trigger-field">
        <span>Time</span>
        <select
          disabled={disabled}
          value={timeColumn}
          onChange={(e) =>
            update(
              e.target.value === ''
                ? { timeColumn: undefined, timeUnit: undefined }
                : {
                    timeColumn: e.target.value,
                    timeUnit: guessTimeUnit(e.target.value) === 's' ? 's' : undefined,
                    sampleMs: undefined,
                  },
            )
          }
        >
          <option value="">Fixed rate (rows sampleMs apart)</option>
          {columns.map((c) => (
            <option key={c} value={c}>
              {c}
              {asset !== undefined && !asset.ascending.includes(c) ? ' (not ascending)' : ''}
            </option>
          ))}
        </select>
      </label>
      {timeColumn !== '' ? (
        <label className="trigger-field">
          <span>Unit</span>
          <select
            disabled={disabled}
            value={def['timeUnit'] === 's' ? 's' : 'ms'}
            onChange={(e) => update({ timeUnit: e.target.value === 's' ? 's' : undefined })}
          >
            <option value="ms">milliseconds</option>
            <option value="s">seconds</option>
          </select>
        </label>
      ) : (
        <label className="trigger-field">
          <span>Row ms</span>
          <NumInput
            label="Row ms"
            min={1}
            disabled={disabled}
            value={typeof def['sampleMs'] === 'number' ? def['sampleMs'] : 100}
            onCommit={(ms) => update({ sampleMs: ms === 100 ? undefined : ms })}
          />
        </label>
      )}
      <label className="trigger-field">
        <span>Interpolate</span>
        <select
          disabled={disabled}
          value={def['interpolate'] === 'step' ? 'step' : 'linear'}
          onChange={(e) => update({ interpolate: e.target.value === 'step' ? 'step' : undefined })}
        >
          <option value="linear">linear</option>
          <option value="step">step</option>
        </select>
      </label>
      <label className="trigger-field">
        <span>Loop</span>
        <input
          type="checkbox"
          disabled={disabled}
          checked={def['loop'] === true}
          onChange={(e) => update({ loop: e.target.checked ? true : undefined })}
        />
      </label>
      <div className="sequence-preview" aria-label="Sequence preview">
        {source === undefined || asset === undefined ? (
          <span className="muted">Choose a CSV asset.</span>
        ) : table === null ? (
          <span className="muted">Reading {asset.label}…</span>
        ) : preview?.track == null ? (
          <span className="problem-text">{preview?.error ?? 'Nothing to play'}</span>
        ) : (
          <>
            <span className="muted">
              {preview.samples} samples · {formatDuration(preview.durationMs)}
              {def['loop'] === true ? ' loop' : ''}
              {preview.skipped > 0 ? ` · ${preview.skipped} rows skipped` : ''}
            </span>
            <Sparkline values={preview.points} marker={at} />
            <label className="trigger-field">
              <span>At {formatDuration(at * preview.durationMs)}</span>
              <input
                type="range"
                aria-label="Preview time"
                min={0}
                max={1}
                step={0.001}
                value={at}
                onChange={(e) => setAt(Number(e.target.value))}
              />
            </label>
            <div className="state-actions">
              <span className="data-value">
                {valueAt === null ? '—' : String(Math.round(valueAt * 1000) / 1000)}
              </span>
              <button
                type="button"
                className="small-btn"
                disabled={disabled || valueAt === null}
                title="Show this value on the design canvas (designValue)"
                onClick={() => update({ designValue: valueAt ?? undefined })}
              >
                Use as design value
              </button>
              {def['designValue'] !== undefined && (
                <button
                  type="button"
                  className="link-btn"
                  disabled={disabled}
                  onClick={() => update({ designValue: undefined })}
                >
                  First sample
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </>
  );
}

/** A field name from a column name: `speed [km/h]` → `speed`, `Engine RPM` → `engineRpm`. */
export function fieldNameFor(column: string): string {
  const words = column
    .replace(/[[(].*$/, '')
    .split(/[^A-Za-z0-9]+/)
    .filter((w) => w !== '');
  const name = words
    .map((w, i) =>
      i === 0 ? w.charAt(0).toLowerCase() + w.slice(1) : w.charAt(0).toUpperCase() + w.slice(1),
    )
    .join('');
  if (name === '') return 'value';
  return /^[A-Za-z_]/.test(name) ? name : `c${name}`;
}

/**
 * After a CSV import (07 § 7.10 "CSV source/column for sequences"): its columns, duration and
 * sparklines; checked columns become sequence fields of the chosen data source.
 */
export function CsvBindPanel({
  assetId,
  sources,
  actions,
  onClose,
}: {
  assetId: string;
  sources: readonly { id: string; name: string; fields: readonly string[] }[];
  actions: DataP1Actions;
  onClose(): void;
}) {
  const asset = (actions.csvAssets?.() ?? []).find((a) => a.id === assetId);
  const table = useCsvTable(actions, assetId);
  const canCreate = actions.createDataSource !== undefined;
  const [docId, setDocId] = useState(sources[0]?.id ?? (canCreate ? NEW_SOURCE : ''));
  /** Name of the source to create when "Into" is a new source. */
  const [newName, setNewName] = useState(() => {
    const stem = asset ? fieldNameFor(asset.label.replace(/^.*\//, '').replace(/\..*$/, '')) : '';
    return stem === 'value' ? 'recording' : stem;
  });
  const [error, setError] = useState<string | null>(null);
  const timeDefault = asset ? guessTimeColumn(asset) : null;
  const [timeColumn, setTimeColumn] = useState<string>(timeDefault ?? '');
  const [loop, setLoop] = useState(true);
  const [picked, setPicked] = useState<Readonly<Record<string, string | null>>>({});
  if (asset === undefined) return null;
  const isNew = docId === NEW_SOURCE;
  const source = isNew
    ? { id: NEW_SOURCE, name: newName.trim(), fields: [] as readonly string[] }
    : sources.find((s) => s.id === docId);
  const badName =
    isNew &&
    (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(newName.trim()) ||
      sources.some((s) => s.name === newName.trim()));
  const valueColumns = asset.numeric.filter((c) => c !== timeColumn);
  const nameOf = (c: string): string | null =>
    Object.hasOwn(picked, c) ? (picked[c] ?? null) : null;
  const defFor = (column: string): Record<string, unknown> => ({
    kind: 'sequence',
    type: 'number',
    source: assetId,
    column,
    ...(timeColumn !== ''
      ? { timeColumn, ...(guessTimeUnit(timeColumn) === 's' ? { timeUnit: 's' } : {}) }
      : {}),
    ...(loop ? { loop: true } : {}),
  });
  const chosen = valueColumns.filter((c) => nameOf(c) !== null);
  const taken = new Set(source?.fields ?? []);
  const clash = chosen.find(
    (c, i) => taken.has(nameOf(c) ?? '') || chosen.findIndex((x) => nameOf(x) === nameOf(c)) !== i,
  );

  return (
    <div className="field-editor csv-bind" aria-label={`Bind ${asset.label}`}>
      <div className="behavior-head">
        <strong>{asset.label}</strong>
        <span className="spacer" />
        <button type="button" className="icon-btn" title="Close" onClick={onClose}>
          ✕
        </button>
      </div>
      <p className="muted">
        {table === null ? 'Reading…' : `${table.rows.length} rows, ${asset.columns.length} columns`}
      </p>
      <label className="trigger-field">
        <span>Time</span>
        <select value={timeColumn} onChange={(e) => setTimeColumn(e.target.value)}>
          <option value="">Fixed rate (100 ms per row)</option>
          {asset.ascending.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </label>
      <label className="trigger-field">
        <span>Loop</span>
        <input type="checkbox" checked={loop} onChange={(e) => setLoop(e.target.checked)} />
      </label>
      <label className="trigger-field">
        <span>Into</span>
        <select value={docId} onChange={(e) => setDocId(e.target.value)}>
          {canCreate && <option value={NEW_SOURCE}>New data source…</option>}
          {sources.map((s) => (
            <option key={s.id} value={s.id}>
              data.{s.name}
            </option>
          ))}
        </select>
      </label>
      {isNew && (
        <label className="trigger-field">
          <span>Name</span>
          <input
            aria-label="New data source name"
            value={newName}
            aria-invalid={badName}
            onChange={(e) => setNewName(e.target.value)}
          />
        </label>
      )}
      {badName && (
        <p className="problem-text">
          {sources.some((s) => s.name === newName.trim())
            ? `data.${newName.trim()} already exists.`
            : 'Name the new source with letters, digits and _, not starting with a digit.'}
        </p>
      )}
      {valueColumns.map((c) => {
        const name = nameOf(c);
        const preview = table === null ? null : previewSequence(table, defFor(c), 60);
        return (
          <div key={c} className="csv-column">
            <label>
              <input
                type="checkbox"
                aria-label={`Bind ${c}`}
                checked={name !== null}
                onChange={(e) =>
                  setPicked((p) => ({ ...p, [c]: e.target.checked ? fieldNameFor(c) : null }))
                }
              />{' '}
              {c}
            </label>
            {preview?.track != null && (
              <Sparkline values={preview.points} width={120} height={20} />
            )}
            {name !== null && (
              <input
                className="data-text"
                aria-label={`Field for ${c}`}
                value={name}
                onChange={(e) => setPicked((p) => ({ ...p, [c]: e.target.value }))}
              />
            )}
          </div>
        );
      })}
      {asset.numeric.length === 0 && <p className="problem-text">No column holds only numbers.</p>}
      {clash !== undefined && (
        <p className="problem-text">
          data.{source?.name}.{nameOf(clash)}{' '}
          {taken.has(nameOf(clash) ?? '') ? 'already exists' : 'is chosen twice'}.
        </p>
      )}
      <button
        type="button"
        className="small-btn"
        disabled={chosen.length === 0 || source === undefined || clash !== undefined || badName}
        onClick={() => {
          const fields = chosen.map((c) => ({
            name: nameOf(c) ?? fieldNameFor(c),
            def: defFor(c),
          }));
          if (isNew) {
            // The source and its sequences in one undo step (07 § 7.10).
            const err = actions.createDataSource?.(
              newName.trim(),
              Object.fromEntries(fields.map((f) => [f.name, f.def])),
            );
            if (typeof err === 'string') {
              setError(err);
              return;
            }
          } else actions.addDataFields?.(docId, fields);
          onClose();
        }}
      >
        Create {chosen.length === 1 ? 'sequence' : `${chosen.length} sequences`}
      </button>
      {error !== null && (
        <p className="problem-text" role="alert">
          {error}
        </p>
      )}
      {sources.length === 0 && !canCreate && <p className="muted">Add a data source first.</p>}
    </div>
  );
}

/**
 * A data source's feed settings (02 § 2.13 `feed`): URL, enabled, send writes. `waiting`: the feed
 * came with the project, and the user has not allowed its address yet.
 */
export function FeedEditor({
  docId,
  feed,
  waiting = false,
  disabled,
  actions,
}: {
  docId: string;
  feed: FeedSettings | undefined;
  waiting?: boolean;
  disabled: boolean;
  actions: DataP1Actions;
}) {
  // The parent re-mounts it (key) when the stored URL changes.
  const [url, setUrl] = useState(feed?.url ?? '');
  const valid = isFeedUrl(url.trim());
  const commit = (next: Partial<FeedSettings>) => {
    const u = (next.url ?? url).trim();
    if (!isFeedUrl(u)) return;
    actions.setDataFeed?.(docId, {
      url: u,
      enabled: next.enabled ?? feed?.enabled === true,
      sendWrites: next.sendWrites ?? feed?.sendWrites === true,
    });
  };
  return (
    <div className="feed-editor" aria-label="Data feed">
      <label className="trigger-field">
        <span>Feed URL</span>
        <input
          placeholder="ws://127.0.0.1:9100"
          disabled={disabled || !actions.setDataFeed}
          value={url}
          aria-invalid={url !== '' && !valid}
          onChange={(e) => setUrl(e.target.value)}
          onBlur={() => {
            // Only what was typed: an address that is stored here counts as allowed.
            if (url === (feed?.url ?? '')) return;
            if (url.trim() === '' && feed !== undefined) actions.setDataFeed?.(docId, null);
            else commit({ url });
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
            if (e.key === 'Escape') setUrl(feed?.url ?? '');
          }}
        />
      </label>
      {url !== '' && !valid && <p className="problem-text">Use a ws:// or wss:// URL.</p>}
      <div className="state-actions">
        <label title="Feeds are off unless enabled; Play then connects to the URL">
          <input
            type="checkbox"
            disabled={disabled || feed === undefined}
            checked={feed?.enabled === true}
            onChange={(e) => commit({ enabled: e.target.checked })}
          />{' '}
          Enabled
        </label>
        <label title="Send a write message for each setData under this source">
          <input
            type="checkbox"
            disabled={disabled || feed === undefined}
            checked={feed?.sendWrites === true}
            onChange={(e) => commit({ sendWrites: e.target.checked })}
          />{' '}
          Send writes
        </label>
      </div>
      {waiting && (
        <div className="feed-waiting" role="note">
          <span>
            This address came with the project. Nothing connects to it until you allow it.
          </span>
          <button
            type="button"
            className="secondary small-btn"
            disabled={!actions.allowDataFeed}
            onClick={() => actions.allowDataFeed?.(docId)}
          >
            Allow
          </button>
        </div>
      )}
    </div>
  );
}

const STATE_ICON: Record<FeedInfo['state'], string> = {
  open: '●',
  connecting: '◌',
  closed: '○',
};

/** A feed's connection state in Play (08 § 8.5), or its settings in design mode. */
export function FeedBadge({
  feed,
  live,
  waiting = false,
}: {
  feed: FeedSettings | undefined;
  live: FeedInfo | undefined;
  waiting?: boolean;
}) {
  if (live !== undefined) {
    const title = [
      `${live.url}: ${live.state}`,
      live.error !== undefined ? `(${live.error})` : '',
      `${live.received} received, ${live.rejected} rejected, ${live.sent} sent`,
    ]
      .filter((s) => s !== '')
      .join(' ');
    return (
      <span
        className={`feed-badge feed-${live.state}`}
        title={title}
        aria-label={`Feed ${live.state}`}
      >
        {STATE_ICON[live.state]} {live.state === 'open' ? `${live.received}` : live.state}
      </span>
    );
  }
  if (feed === undefined) return null;
  if (waiting)
    return (
      <span
        className="feed-badge feed-closed"
        title={`${feed.url}: this address came with the project, and nothing connects to it until you allow it`}
      >
        ⇄ not allowed
      </span>
    );
  return (
    <span
      className={`feed-badge${feed.enabled === true ? ' feed-on' : ''}`}
      title={`${feed.url} (${feed.enabled === true ? 'enabled' : 'off'})`}
    >
      ⇄ {feed.enabled === true ? 'feed' : 'feed off'}
    </span>
  );
}
