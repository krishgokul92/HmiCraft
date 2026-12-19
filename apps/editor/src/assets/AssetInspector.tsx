/**
 * The asset inspector (07 § 7.11): the meta fields of the selected asset (02 § 2.12), editable
 * where the spec allows (image `maxSize`, `mipmaps`, `premultiplied`; font `family`, `weight`,
 * `style`; model `scale`; environment `mapping`) and read-only `stats`; for models the materials,
 * nodes and clips (a clip previews on the model in a scene that uses it) and *Create 3D scene
 * with this model*; for CSV data the columns. Also: sizes, who uses the asset, Re-link…, Reveal
 * and Delete…. Each committed edit is one undo step.
 */
import type { Doc } from '@hmicraft/model';
import { useState } from 'react';

import { CheckboxField, FieldRow, NumberField, SelectField, TextField } from '../ui/fields';
import type { AssetsActions } from './asset-controller';
import { useAssetFiles } from './asset-files';
import {
  assetFile,
  assetFileName,
  assetKind,
  formatBytes,
  gpuBytes,
  kindInfo,
  modelStats,
} from './asset-info';
import { Thumbnail } from './Thumbnail';
import { imageDimensions } from '../shell/model-commands';

const num = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;
const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : [];

export function AssetInspector({
  doc,
  fileSize,
  readOnly,
  actions,
}: {
  doc: Doc;
  fileSize: number | undefined;
  readOnly: boolean;
  actions: AssetsActions;
}) {
  const version = useAssetFiles((s) => s.versions[doc.id] ?? 0);
  const kind = assetKind(doc);
  const stats = (doc.data.stats ?? {}) as Record<string, unknown>;
  const users = actions.assetUsers(doc.id);
  /** Sets one meta field as one undo step; numbers scrubbed by drag coalesce until release. */
  const set = (field: string, value: unknown, final = true) => {
    actions.updateAssetMeta(
      doc.id,
      { [field]: value },
      `Change ${field} of ${assetFileName(doc)}`,
      `asset:${doc.id}:${field}`,
    );
    if (final) actions.breakCoalescing();
  };
  const gpu = gpuBytes(doc);
  return (
    <aside className="asset-inspector inspector" aria-label="Asset inspector">
      <section>
        <h3>{kindInfo(String(doc.data.kind))?.label.replace(/s$/, '') ?? 'Asset'}</h3>
        <div className="asset-preview">
          <Thumbnail doc={doc} url={actions.assetFileUrl(doc.id)} version={version} />
        </div>
        <div className="asset-title" title={assetFile(doc)}>
          {assetFileName(doc)}
        </div>
        <div className="muted small">{assetFile(doc)}</div>
        <dl className="asset-facts">
          <dt>File</dt>
          <dd>{fileSize === undefined ? '—' : formatBytes(fileSize)}</dd>
          <dt>GPU</dt>
          <dd title="Estimated texture memory, counted like the texture budget (07 § 7.9)">
            {gpu > 0 ? formatBytes(gpu) : '—'}
          </dd>
          <dt>Used by</dt>
          <dd>{users.length === 0 ? 'nothing' : users.join(', ')}</dd>
        </dl>
        <div className="asset-actions">
          <button
            type="button"
            className="secondary small-btn"
            disabled={readOnly}
            title="Replace the file and keep the asset's id, so every reference stays"
            onClick={() => void actions.relinkAsset(doc.id)}
          >
            Re-link…
          </button>
          <button
            type="button"
            className="secondary small-btn"
            onClick={() => actions.showAssetFile(doc.id)}
          >
            Reveal
          </button>
          <button
            type="button"
            className="secondary small-btn danger"
            disabled={readOnly}
            onClick={() => actions.deleteAsset(doc.id)}
          >
            Delete…
          </button>
        </div>
      </section>
      {kind === 'image' && <ImageMeta doc={doc} readOnly={readOnly} set={set} />}
      {kind === 'font' && <FontMeta doc={doc} readOnly={readOnly} set={set} />}
      {kind === 'model' && <ModelMeta doc={doc} readOnly={readOnly} set={set} actions={actions} />}
      {kind === 'environment' && (
        <section aria-label="Environment">
          <h3>Environment</h3>
          <SelectField
            label="mapping"
            title="How the map wraps the scene; auto = by the file (02 § 2.12)"
            value={typeof doc.data.mapping === 'string' ? doc.data.mapping : 'auto'}
            options={['auto', 'equirect', 'cube']}
            disabled={readOnly}
            onChange={(m) => set('mapping', m === 'auto' ? undefined : m)}
          />
          <Facts
            rows={[
              ['size', sizeText(stats)],
              ['faces', String(num(stats.faces) ?? 1)],
              ['mip levels', String(num(stats.levels) ?? 1)],
            ]}
          />
        </section>
      )}
      {kind === 'data' && <DataMeta doc={doc} />}
    </aside>
  );
}

type Setter = (field: string, value: unknown, final?: boolean) => void;

function sizeText(stats: Record<string, unknown>): string {
  const w = num(stats.width);
  const h = num(stats.height);
  return w === undefined || h === undefined ? 'unknown' : `${w} × ${h} px`;
}

function Facts({ rows }: { rows: readonly (readonly [string, string])[] }) {
  return (
    <dl className="asset-facts">
      {rows.map(([k, v]) => (
        <div key={k} className="fact">
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function ImageMeta({ doc, readOnly, set }: { doc: Doc; readOnly: boolean; set: Setter }) {
  const stats = (doc.data.stats ?? {}) as Record<string, unknown>;
  const maxSize = num(doc.data.maxSize);
  const decoded = imageDimensions(doc.data);
  return (
    <section aria-label="Image">
      <h3>Image</h3>
      <Facts
        rows={[
          ['size', sizeText(stats)],
          ['decoded', decoded ? `${decoded.width} × ${decoded.height} px` : 'unknown'],
        ]}
      />
      <MaxSizeField value={maxSize} disabled={readOnly} onChange={(v) => set('maxSize', v)} />
      <CheckboxField
        label="mipmaps"
        title="Generate mipmaps (smoother when scaled down; +33 % memory)"
        value={doc.data.mipmaps === true}
        disabled={readOnly}
        onChange={(b) => set('mipmaps', b)}
      />
      <CheckboxField
        label="premultiplied"
        title="Premultiply alpha when decoding (default on)"
        value={doc.data.premultiplied !== false}
        disabled={readOnly}
        onChange={(b) => set('premultiplied', b)}
      />
    </section>
  );
}

/** `maxSize`: px, or empty for none (null, the default). */
function MaxSizeField({
  value,
  disabled,
  onChange,
}: {
  value: number | undefined;
  disabled: boolean;
  onChange(v: number | undefined): void;
}) {
  const [text, setText] = useState(value === undefined ? '' : String(value));
  const [editing, setEditing] = useState(false);
  const shown = value === undefined ? '' : String(value);
  if (!editing && text !== shown) setText(shown);
  const commit = () => {
    setEditing(false);
    const t = text.trim();
    if (t === '') onChange(undefined);
    else {
      const n = Math.round(Number(t));
      if (Number.isFinite(n) && n >= 1) onChange(n);
      else setText(shown);
    }
  };
  return (
    <FieldRow label="maxSize" title="Longest side in px after decoding; empty = no limit">
      <input
        aria-label="maxSize"
        className="num"
        inputMode="numeric"
        placeholder="no limit"
        disabled={disabled}
        value={text}
        onFocus={() => setEditing(true)}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
    </FieldRow>
  );
}

function FontMeta({ doc, readOnly, set }: { doc: Doc; readOnly: boolean; set: Setter }) {
  const weight = doc.data.weight;
  const range = Array.isArray(weight) ? (weight as number[]) : null;
  const family = typeof doc.data.family === 'string' ? doc.data.family : '';
  return (
    <section aria-label="Font">
      <h3>Font</h3>
      <TextField
        label="family"
        value={family}
        disabled={readOnly}
        onChange={(f) => set('family', f.trim() === '' ? undefined : f.trim())}
      />
      <CheckboxField
        label="variable"
        title="A variable font: a weight range instead of one weight"
        value={range !== null}
        disabled={readOnly}
        onChange={(b) => set('weight', b ? [100, 900] : range ? (range[0] ?? 400) : undefined)}
      />
      {range ? (
        <div className="grid2">
          <NumberField
            label="min"
            value={range[0] ?? 100}
            min={1}
            max={1000}
            digits={0}
            disabled={readOnly}
            onChange={(n, final) => set('weight', [Math.round(n), range[1] ?? 900], final)}
          />
          <NumberField
            label="max"
            value={range[1] ?? 900}
            min={1}
            max={1000}
            digits={0}
            disabled={readOnly}
            onChange={(n, final) => set('weight', [range[0] ?? 100, Math.round(n)], final)}
          />
        </div>
      ) : (
        <NumberField
          label="weight"
          value={num(weight) ?? 400}
          min={1}
          max={1000}
          step={100}
          digits={0}
          disabled={readOnly}
          onChange={(n, final) => set('weight', Math.round(n), final)}
        />
      )}
      <SelectField
        label="style"
        value={doc.data.style === 'italic' ? 'italic' : 'normal'}
        options={['normal', 'italic']}
        disabled={readOnly}
        onChange={(st) => set('style', st === 'normal' ? undefined : st)}
      />
      <p
        className="font-preview"
        style={{
          fontFamily: `"${family}", system-ui, sans-serif`,
          fontWeight: range ? undefined : (num(weight) ?? 400),
          fontStyle: doc.data.style === 'italic' ? 'italic' : 'normal',
        }}
      >
        The quick brown fox jumps over the lazy dog 0123456789
      </p>
    </section>
  );
}

function ModelMeta({
  doc,
  readOnly,
  set,
  actions,
}: {
  doc: Doc;
  readOnly: boolean;
  set: Setter;
  actions: AssetsActions;
}) {
  const s = modelStats(doc);
  const [playing, setPlaying] = useState<string | null>(null);
  const [noScene, setNoScene] = useState(false);
  const fmt = (v: number[]) => v.map((x) => x.toFixed(2)).join(', ');
  return (
    <section aria-label="Model">
      <h3>Model</h3>
      <NumberField
        label="scale"
        title="Uniform scale applied to the model (glTF units are meters)"
        value={num(doc.data.scale) ?? 1}
        min={0.0001}
        step={0.01}
        digits={4}
        disabled={readOnly}
        onChange={(n, final) => set('scale', n, final)}
      />
      <Facts
        rows={[
          ['triangles', s.triangles === undefined ? '—' : s.triangles.toLocaleString('en-US')],
          ['textures', s.textureMB === undefined ? '—' : `${s.textureMB} MB`],
          ['largest texture', s.maxTextureSize === undefined ? '—' : `${s.maxTextureSize} px`],
          ['bounds', s.bounds ? `${fmt(s.bounds.min)} → ${fmt(s.bounds.max)}` : '—'],
        ]}
      />
      <button
        type="button"
        className="secondary small-btn"
        disabled={readOnly}
        title="A new scene with this model, a camera framing it and two lights, shown in a viewport in the open screen"
        onClick={() => actions.createSceneWithModel(doc.id)}
      >
        Create 3D scene with this model
      </button>
      <NameList title="Materials" names={s.materials} />
      <NameList title="Nodes" names={s.nodes} />
      <h4>Clips</h4>
      {s.clips.length === 0 ? (
        <p className="muted small">No animation clips.</p>
      ) : (
        <ul className="clip-list" role="list">
          {s.clips.map((c) => (
            <li key={c} className={`clip-row${playing === c ? ' playing' : ''}`}>
              <button
                type="button"
                className="clip-play"
                aria-label={playing === c ? `Stop ${c}` : `Preview ${c}`}
                title="Preview on the model in a 3D scene that uses it (not saved)"
                onClick={() => {
                  const next = playing === c ? null : c;
                  const ok = actions.previewClip(doc.id, next);
                  setNoScene(!ok);
                  setPlaying(ok ? next : null);
                }}
              >
                {playing === c ? '■' : '▶'}
              </button>
              <span className="clip-name">{c}</span>
            </li>
          ))}
        </ul>
      )}
      {noScene && (
        <p className="muted small" role="status">
          No 3D scene uses this model yet: create one to preview its clips.
        </p>
      )}
    </section>
  );
}

function NameList({ title, names }: { title: string; names: readonly string[] }) {
  return (
    <details className="name-list">
      <summary>
        {title} <span className="muted">{names.length}</span>
      </summary>
      {names.length === 0 ? (
        <p className="muted small">none</p>
      ) : (
        <ul>
          {names.map((n, i) => (
            <li key={`${n}:${i}`}>{n}</li>
          ))}
        </ul>
      )}
    </details>
  );
}

function DataMeta({ doc }: { doc: Doc }) {
  const stats = (doc.data.stats ?? {}) as Record<string, unknown>;
  const numeric = new Set(strings(stats.numeric));
  const ascending = new Set(strings(stats.ascending));
  const columns = strings(doc.data.columns);
  const bad = num(stats.badRows) ?? 0;
  return (
    <section aria-label="CSV data">
      <h3>CSV data</h3>
      <Facts
        rows={[
          ['rows', String(num(stats.rows) ?? '—')],
          ['columns', String(columns.length)],
          ['bad rows', String(bad)],
        ]}
      />
      <table className="csv-columns">
        <thead>
          <tr>
            <th>column</th>
            <th>numbers</th>
            <th>ascending</th>
          </tr>
        </thead>
        <tbody>
          {columns.map((c) => (
            <tr key={c}>
              <td>{c}</td>
              <td>{numeric.has(c) ? '✓' : ''}</td>
              <td>{ascending.has(c) ? '✓' : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted small">Bind columns to data fields in the Data panel (sequences).</p>
    </section>
  );
}
