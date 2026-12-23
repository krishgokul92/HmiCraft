/**
 * Data panel (07 § 7.10): every data source as a tree. Fields show their kind and type, and
 * the design value in design mode or the live value in Play. In design mode, sources are
 * created, renamed and deleted here (also from the Project panel, 07 § 7.12), and the selected
 * source or field opens its definition form: fields of every kind and type (02 § 2.13), list
 * items in a table, signal parameters with a live sparkline. Validation problems of the selected
 * source or field show inline. In Play, each field can be overridden (numbers get a slider,
 * booleans a switch, strings a text box); overrides are runtime-only. "Pause signals" freezes
 * simulated fields at their current values. CAN signals (P1, 07 § 7.10): Import DBC…, badges
 * on sources with a catalog and on fields that read a signal, and the signal a field reads.
 */
import type { Problem } from '@hmicraft/model';
import { useEffect, useRef, useState } from 'react';

import { startDbcImport, type DbcFileActions } from '../can/dbc-import';
import { useFeedConsent, waitingFeeds } from '../play/feed-consent';
import { useDataSelection } from '../state/data-selection';
import { useEditor } from '../state/editor-store';
import { usePlay } from '../state/play-store';
import {
  AddFieldForm,
  NewSourceForm,
  Row,
  SignalForm,
  ValueFieldForm,
  type UpdateField,
} from './DataFieldForms';
import {
  CsvBindPanel,
  FeedBadge,
  FeedEditor,
  SequenceEditor,
  type DataP1Actions,
  type FeedSettings,
} from './DataSequence';
import './data-panel.css';
import '../can/can.css';
import { ifConfirmed } from '../ui/confirm';

/** A field definition as stored in a data document (02 § 2.13). */
export interface FieldDef {
  kind?: 'value' | 'object' | 'signal' | 'sequence';
  type?: string;
  value?: unknown;
  designValue?: unknown;
  writable?: boolean;
  min?: number;
  max?: number;
  wave?: string;
  periodMs?: number;
  integer?: boolean;
  fields?: Readonly<Record<string, FieldDef>>;
  /** Sequences (P1, 02 § 2.13). */
  source?: string;
  column?: string;
  timeColumn?: string | null;
  /** The CAN signal it reads (P1, 02 § 2.13.1). */
  can?: { message: string; signal: string };
}

/** A data source's CAN catalog, as far as the panel shows it. */
export interface CanCatalogInfo {
  catalog?: string;
  messages: readonly { name: string; signals: readonly { name: string }[] }[];
}

export interface DataRow {
  /** Full path, e.g. `data.vehicle.speed`. */
  path: string;
  name: string;
  depth: number;
  def: FieldDef | null;
  /** The value bindings see in design mode (05 § 5.16). */
  designValue: unknown;
  /** Data document id and the field's dotted path inside it (absent on source rows). */
  docId?: string;
  fieldPath?: string;
  /** Source rows: the document id and its external feed settings (P1, 02 § 2.13). */
  sourceDocId?: string;
  feed?: FeedSettings;
  /** Source rows: its CAN catalog (P1). */
  can?: CanCatalogInfo;
}

/**
 * The design value of a field (05 § 5.16): `designValue`, else signal midpoint, else `value`.
 * A sequence without one uses its first sample, which needs the CSV: undefined here.
 */
export function designValueOf(def: FieldDef): unknown {
  if (def.designValue !== undefined) return def.designValue;
  if (def.kind === 'sequence') return undefined;
  if (def.kind === 'signal') {
    const min = typeof def.min === 'number' ? def.min : 0;
    const max = typeof def.max === 'number' ? def.max : 1;
    const mid = (min + max) / 2;
    return def.integer === true || def.type === 'integer' ? Math.round(mid) : mid;
  }
  return def.value;
}

/** Flattens data documents into tree rows: one source row, then its fields (nested objects too). */
export function dataRows(
  docs: readonly {
    id?: string;
    name: string;
    fields: Readonly<Record<string, FieldDef>>;
    feed?: FeedSettings;
    can?: CanCatalogInfo;
  }[],
): DataRow[] {
  const rows: DataRow[] = [];
  const walk = (
    docId: string | undefined,
    prefix: string,
    rel: string,
    fields: Readonly<Record<string, FieldDef>>,
    depth: number,
  ) => {
    for (const [name, def] of Object.entries(fields).sort(([a], [b]) => a.localeCompare(b))) {
      const path = `${prefix}.${name}`;
      const fieldPath = rel ? `${rel}.${name}` : name;
      rows.push({
        path,
        name,
        depth,
        def,
        designValue: designValueOf(def),
        ...(docId ? { docId } : {}),
        fieldPath,
      });
      if (def.fields) walk(docId, path, fieldPath, def.fields, depth + 1);
    }
  };
  for (const d of [...docs].sort((a, b) => a.name.localeCompare(b.name))) {
    rows.push({
      path: `data.${d.name}`,
      name: d.name,
      depth: 0,
      def: null,
      designValue: undefined,
      ...(d.id !== undefined ? { sourceDocId: d.id } : {}),
      ...(d.feed !== undefined ? { feed: d.feed } : {}),
      ...(d.can !== undefined ? { can: d.can } : {}),
    });
    walk(d.id, `data.${d.name}`, '', d.fields, 1);
  }
  return rows;
}

/** A compact display of a value. */
export function shortValue(v: unknown): string {
  if (v === undefined) return '—';
  if (Array.isArray(v)) return `[${v.length} items]`;
  if (typeof v === 'number') return String(Math.round(v * 1000) / 1000);
  if (typeof v === 'string') return JSON.stringify(v);
  if (v !== null && typeof v === 'object') return `{${Object.keys(v).length} fields}`;
  return String(v);
}

/** What an override starts at while the field has no value. */
function startValue(r: DataRow): unknown {
  if (r.designValue !== null && r.designValue !== undefined) return r.designValue;
  if (r.def?.type === 'boolean') return false;
  if (r.def?.type === 'string') return '';
  return 0;
}

/** JSON Pointer of a field inside its data document: `a.b` → `/fields/a/fields/b`. */
export function fieldPointer(fieldPath: string): string {
  return fieldPath
    .split('.')
    .map((s) => `/fields/${s.replace(/~/g, '~0').replace(/\//g, '~1')}`)
    .join('');
}

/** Problems of a data document under `pointer` (`''`: problems of the source itself). */
export function problemsAt(
  problems: readonly Problem[],
  docId: string,
  pointer: string,
): readonly Problem[] {
  return problems.filter(
    (p) =>
      p.docId === docId &&
      (pointer === ''
        ? !p.path.startsWith('/fields/')
        : p.path === pointer || p.path.startsWith(`${pointer}/`)),
  );
}

/** What the Data panel needs from the editor. Edits return the model's message when refused. */
export interface DataActions extends DataP1Actions, DbcFileActions {
  /** Links a field to a signal of its source's CAN catalog, or unlinks it (null). */
  setDataFieldCan?(
    docId: string,
    fieldPath: string,
    link: { message: string; signal: string } | null,
  ): string | null | void;
  /** Removes a source's CAN catalog and its links (07 § 7.10). */
  removeCanCatalog?(docId: string): string | null | void;
  /** Sets or clears (null) a Play-mode override (08 § 8.3 `dataOverride`). */
  setDataOverride?(path: string, value: unknown): void;
  /** Changes a field definition (`undefined` removes a key), e.g. `value`, `min`, `wave`. */
  updateDataField?(
    docId: string,
    fieldPath: string,
    changes: Readonly<Record<string, unknown>>,
  ): string | null | void;
  setDataFieldKind?(
    docId: string,
    fieldPath: string,
    kind: 'value' | 'signal' | 'sequence',
    defaults?: Readonly<Record<string, unknown>>,
  ): string | null | void;
  /** Adds a field (default: a number value) at a dotted path, e.g. `doors.rearLeft`. */
  addDataField?(
    docId: string,
    fieldPath: string,
    def?: Readonly<Record<string, unknown>>,
  ): string | null | void;
  removeDataField?(docId: string, fieldPath: string): string | null | void;
  renameDataField?(docId: string, fieldPath: string, name: string): string | null | void;
  /** Renames a data source (and its file); references are rewritten (02 § 2.13). */
  renameDataSource?(docId: string, name: string): string | null | void;
  /** Deletes a data source after confirming (07 § 7.12). */
  deleteDataSource?(docId: string): void;
  /** Ends the current undo step: the next edit starts a new one (07 § 7.17). */
  breakCoalescing?(): void;
  /** `project.settings.randomSeed`, for randomWalk previews (05 § 5.9). */
  dataRandomSeed?(): number;
}

const KIND_ICON: Record<string, string> = {
  value: '●',
  signal: '∿',
  sequence: '▤',
  object: '{}',
};

/** Inline problems (07 § 7.9) of the selected source or field. */
function ProblemList({ problems }: { problems: readonly Problem[] }) {
  if (problems.length === 0) return null;
  return (
    <ul className="data-problems" aria-label="Problems">
      {problems.map((p, i) => (
        <li key={`${p.code}:${p.path}:${i}`} className={`sev-${p.severity}`} title={p.code}>
          {p.severity === 'error' ? '⛔' : p.severity === 'warning' ? '⚠' : 'ℹ'} {p.message}
        </li>
      ))}
    </ul>
  );
}

/** Rename form of a source or field: checked here, then by the model (references rewritten). */
function RenameForm({
  label,
  initial,
  taken,
  disabled,
  onRename,
  onClose,
}: {
  label: string;
  initial: string;
  taken: readonly string[];
  disabled: boolean;
  onRename(name: string): string | null | void;
  onClose(): void;
}) {
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const submit = () => {
    const n = name.trim();
    if (n === initial) {
      onClose();
      return;
    }
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(n)) {
      setError(`"${n}" is not a valid name: use letters, digits and _, not starting with a digit.`);
      return;
    }
    if (taken.includes(n)) {
      setError(`${n} already exists.`);
      return;
    }
    const err = onRename(n);
    if (typeof err === 'string') setError(err);
    else onClose();
  };
  return (
    <div className="add-field" aria-label={label}>
      <Row label="New name" title="References in bindings, setData and dataChanged are updated">
        <input
          autoFocus
          aria-label="New name"
          disabled={disabled}
          value={name}
          aria-invalid={error !== null}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit();
            if (e.key === 'Escape') onClose();
          }}
        />
      </Row>
      {error !== null && (
        <p className="problem-text" role="alert">
          {error}
        </p>
      )}
      <div className="state-actions">
        <button type="button" className="small-btn" disabled={disabled} onClick={submit}>
          Rename
        </button>
        <button type="button" className="link-btn" onClick={onClose}>
          Cancel
        </button>
      </div>
    </div>
  );
}

type Form = null | 'newSource' | 'addField' | 'rename';

export function DataPanel({ actions }: { actions: DataActions }) {
  const session = useEditor((s) => s.session);
  useEditor((s) => s.revision);
  const problems = useEditor((s) => s.problems);
  const playing = usePlay((s) => s.status === 'running');
  const live = usePlay((s) => s.liveData);
  const simulation = usePlay((s) => s.simulation);
  const overrides = usePlay((s) => s.dataOverrides);
  const liveFeeds = usePlay((s) => s.feeds);
  useFeedConsent((s) => s.allowed);
  const selected = useDataSelection((s) => s.path);
  const select = useDataSelection((s) => s.select);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const tree = useRef<HTMLDivElement>(null);
  // A revealed row (Project panel, Problems, a new source) is scrolled to; its parents show.
  useEffect(() => {
    if (selected === null) return;
    const row = [...(tree.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? [])].find(
      (el) => el.getAttribute('aria-label') === selected,
    );
    row?.scrollIntoView?.({ block: 'nearest' });
  }, [selected]);
  /** A CSV just imported: its columns can become sequences (07 § 7.10). */
  const [binding, setBinding] = useState<string | null>(null);
  /** The open form: new source, add field (to the selection), rename (the selection). */
  const [form, setForm] = useState<Form>(null);
  /** The model's message for the last refused edit, shown under the form. */
  const [error, setError] = useState<string | null>(null);

  const docs = (session?.store.listDocs('data') ?? []).map((d) => {
    const feed = d.data.feed as FeedSettings | undefined;
    const can = d.data.can as CanCatalogInfo | undefined;
    return {
      id: d.id,
      path: d.path,
      name: typeof d.data.name === 'string' ? d.data.name : d.id,
      fields: (d.data.fields ?? {}) as Readonly<Record<string, FieldDef>>,
      ...(feed !== undefined && typeof feed.url === 'string' ? { feed } : {}),
      ...(can !== undefined && Array.isArray(can.messages) ? { can } : {}),
    };
  });
  /** Data documents whose feed the user has not allowed yet. */
  const waiting = new Set(
    session === null ? [] : waitingFeeds(session.store, session.root).map((f) => f.docId),
  );
  const toast = useEditor((s) => s.toast);
  const importDbc = (docId?: string) => void startDbcImport(actions, toast, docId);
  const readOnly = session?.store.readOnly ?? true;
  const canCreate = !playing && !readOnly && actions.createDataSource !== undefined;
  const importCsv = async () => {
    const id = await actions.importCsv?.();
    if (id) setBinding(id);
  };
  const createSource = (name: string): string | null => {
    const err = actions.createDataSource?.(name);
    if (typeof err === 'string') return err;
    select(`data.${name}`);
    setForm(null);
    return null;
  };
  const bindPanel = !playing && binding !== null && (
    <CsvBindPanel
      assetId={binding}
      sources={docs.map((d) => ({ id: d.id, name: d.name, fields: Object.keys(d.fields) }))}
      actions={actions}
      onClose={() => setBinding(null)}
    />
  );

  if (docs.length === 0) {
    return (
      <div className="data-panel data-empty">
        <p className="panel-empty">This project has no data sources.</p>
        {!playing && (
          <div className="data-empty-body">
            <p className="muted small">
              A data source holds the values that bindings read as <code>data.&lt;source&gt;</code>:
              fixed values and lists, simulated signals and CSV recordings.
            </p>
            {form === 'newSource' ? (
              <NewSourceForm
                taken={[]}
                disabled={!canCreate}
                onCreate={createSource}
                onClose={() => setForm(null)}
              />
            ) : (
              <div className="state-actions">
                {actions.createDataSource && (
                  <button
                    type="button"
                    className="small-btn"
                    disabled={!canCreate}
                    onClick={() => setForm('newSource')}
                  >
                    + Data source
                  </button>
                )}
                {actions.importCsv && (
                  <button
                    type="button"
                    className="secondary small-btn"
                    disabled={readOnly}
                    title="Import a CSV recording (e.g. a drive cycle) to play back as sequences"
                    onClick={() => void importCsv()}
                  >
                    Import CSV…
                  </button>
                )}
                {actions.pickDbcFile && (
                  <button
                    type="button"
                    className="secondary small-btn"
                    disabled={readOnly}
                    title="Import the CAN messages and signals of a DBC file"
                    onClick={() => importDbc()}
                  >
                    Import DBC…
                  </button>
                )}
              </div>
            )}
            {bindPanel}
          </div>
        )}
      </div>
    );
  }

  const rows = dataRows(docs);
  const selectedRow = rows.find((r) => r.path === selected) ?? null;
  /** Collapsed, unless the selection is inside (a revealed row's parents stay open). */
  const isCollapsed = (path: string) =>
    collapsed.has(path) && !(selected ?? '').startsWith(`${path}.`);
  const hiddenBy = (path: string) =>
    [...collapsed].some((c) => path !== c && path.startsWith(`${c}.`) && isCollapsed(c));
  const rowProblems = (r: DataRow): readonly Problem[] => {
    const docId = r.docId ?? r.sourceDocId;
    if (docId === undefined) return [];
    return problemsAt(problems, docId, r.fieldPath ? fieldPointer(r.fieldPath) : '');
  };

  const override = (path: string, value: unknown) => {
    usePlay.getState().setDataOverride(path, value);
    actions.setDataOverride?.(path, value);
  };
  /** The value of a field now: null when nothing gives it one. */
  const liveValue = (r: DataRow): unknown => (r.path in live ? live[r.path] : r.designValue);
  const pauseSignals = () => {
    for (const r of rows)
      if (r.def && r.def.kind !== 'value' && r.def.kind !== undefined && !r.def.fields)
        override(r.path, liveValue(r));
  };
  const choose = (path: string) => {
    if (path !== selected || form === 'newSource') {
      setForm(null);
      setError(null);
    }
    select(path);
  };

  return (
    <div className="data-panel">
      <div className="panel-toolbar">
        <span className="muted">{playing ? 'Live values' : 'Design values'}</span>
        <span className="spacer" />
        {!playing && actions.createDataSource && (
          <button
            type="button"
            className="secondary small-btn"
            disabled={!canCreate}
            title="New data source (data.<name>)"
            onClick={() => {
              setError(null);
              setForm(form === 'newSource' ? null : 'newSource');
            }}
          >
            + Source
          </button>
        )}
        {!playing && actions.importCsv && (
          <button
            type="button"
            className="secondary small-btn"
            disabled={readOnly}
            title="Import a CSV recording (e.g. a drive cycle) to play back as sequences"
            onClick={() => void importCsv()}
          >
            Import CSV…
          </button>
        )}
        {!playing && actions.pickDbcFile && (
          <button
            type="button"
            className="secondary small-btn"
            disabled={readOnly}
            title="Import the CAN messages and signals of a DBC file"
            onClick={() => importDbc()}
          >
            Import DBC…
          </button>
        )}
        {/* Play-mode controls (07 § 7.10): design mode has nothing to pause or clear. */}
        {playing && (
          <label
            className="data-simulation"
            title="The signals' waves and recordings and the simulated bus stand in for the car. Off, you see what the display shows in a car until its values come."
          >
            <input
              type="checkbox"
              checked={simulation}
              onChange={(e) => usePlay.getState().setSimulation(e.target.checked)}
            />{' '}
            Simulation
          </label>
        )}
        {playing && (
          <button
            type="button"
            className="secondary small-btn"
            onClick={pauseSignals}
            disabled={!simulation}
            title="Freeze simulated fields at their current values"
          >
            Pause signals
          </button>
        )}
        {(playing || Object.keys(overrides).length > 0) && (
          <button
            type="button"
            className="secondary small-btn"
            disabled={Object.keys(overrides).length === 0}
            onClick={() => {
              for (const p of Object.keys(overrides)) override(p, null);
            }}
          >
            Clear all
          </button>
        )}
      </div>
      <div className="data-tree" role="tree" aria-label="Data sources" ref={tree}>
        {rows
          .filter((r) => !hiddenBy(r.path))
          .map((r) => {
            const isGroup = r.def === null || !!r.def.fields;
            const value = playing ? liveValue(r) : r.designValue;
            const overridden = r.path in overrides;
            const issues = playing ? [] : rowProblems(r);
            const worst = issues.some((p) => p.severity === 'error')
              ? 'error'
              : issues.length > 0
                ? 'warning'
                : null;
            return (
              <div
                key={r.path}
                role="treeitem"
                aria-expanded={isGroup ? !isCollapsed(r.path) : undefined}
                aria-selected={selected === r.path}
                aria-label={r.path}
                className={`data-row${overridden ? ' overridden' : ''}${selected === r.path ? ' selected' : ''}`}
                style={{ paddingLeft: 6 + r.depth * 14 }}
                title={r.path}
                onClick={() => choose(r.path)}
              >
                {isGroup ? (
                  <button
                    type="button"
                    className="twisty"
                    aria-label={isCollapsed(r.path) ? 'Expand' : 'Collapse'}
                    onClick={() =>
                      setCollapsed((c) => {
                        const n = new Set(c);
                        if (isCollapsed(r.path)) n.delete(r.path);
                        else n.add(r.path);
                        return n;
                      })
                    }
                  >
                    {isCollapsed(r.path) ? '▸' : '▾'}
                  </button>
                ) : (
                  <span className="kind-icon" title={r.def?.kind ?? 'value'}>
                    {KIND_ICON[r.def?.kind ?? 'value'] ?? '●'}
                  </span>
                )}
                <span className="name">{r.name}</span>
                {r.def?.type && !isGroup && <span className="muted"> {r.def.type}</span>}
                {r.def?.kind === 'value' && r.def.writable === false && (
                  <span className="muted" title="Read-only: setData cannot change it">
                    {' '}
                    🔒
                  </span>
                )}
                {worst !== null && (
                  <span
                    className={`data-issue sev-${worst}`}
                    title={issues.map((p) => p.message).join('\n')}
                  >
                    {worst === 'error' ? '⛔' : '⚠'}
                  </span>
                )}
                <span className="spacer" />
                {r.def === null && r.can !== undefined && r.can.messages.length > 0 && (
                  <span
                    className="can-badge"
                    title={`CAN signals${r.can.catalog ? ` from ${r.can.catalog}` : ''}: ${r.can.messages.length} ${r.can.messages.length === 1 ? 'message' : 'messages'}`}
                  >
                    CAN · {r.can.messages.length}
                  </span>
                )}
                {r.def?.can !== undefined && (
                  <span
                    className="can-badge"
                    title={`Reads CAN signal ${r.def.can.message}.${r.def.can.signal}`}
                  >
                    CAN
                  </span>
                )}
                {r.def === null && (
                  <FeedBadge
                    feed={r.feed}
                    live={playing ? liveFeeds.find((f) => f.source === r.name) : undefined}
                    waiting={waiting.has(r.docId ?? r.sourceDocId ?? '')}
                  />
                )}
                {!isGroup &&
                  (playing && !overridden && value === null ? (
                    <span
                      className="data-value muted"
                      title="Nothing gives this field a value now: the design shows its fallback"
                    >
                      no value
                    </span>
                  ) : (
                    <span className="data-value">
                      {shortValue(overridden ? overrides[r.path] : value)}
                    </span>
                  ))}
                {!isGroup && playing && r.def && (
                  <OverrideControl
                    def={r.def}
                    value={overridden ? overrides[r.path] : (value ?? startValue(r))}
                    active={overridden}
                    onChange={(v) => override(r.path, v)}
                  />
                )}
              </div>
            );
          })}
      </div>
      {!playing && form === 'newSource' && (
        <div className="field-editor">
          <NewSourceForm
            taken={docs.map((d) => d.name)}
            disabled={!canCreate}
            onCreate={createSource}
            onClose={() => setForm(null)}
          />
        </div>
      )}
      {bindPanel}
      {!playing && binding === null && form !== 'newSource' && selectedRow && (
        <FieldEditor
          key={selectedRow.path}
          row={selectedRow}
          rows={rows}
          docs={docs}
          readOnly={readOnly}
          feedWaiting={waiting.has(selectedRow.docId ?? selectedRow.sourceDocId ?? '')}
          actions={actions}
          problems={rowProblems(selectedRow)}
          form={form}
          setForm={setForm}
          error={error}
          setError={setError}
        />
      )}
    </div>
  );
}

/** Names of the children of a data path (sources or fields) in the tree. */
function childNames(rows: readonly DataRow[], parent: string): string[] {
  return rows
    .filter(
      (r) => r.path.startsWith(`${parent}.`) && !r.path.slice(parent.length + 1).includes('.'),
    )
    .map((r) => r.name);
}

/** Definition form of the selected field or source (07 § 7.10), design mode only. */
function FieldEditor({
  row,
  rows,
  docs,
  readOnly,
  feedWaiting,
  actions,
  problems,
  form,
  setForm,
  error,
  setError,
}: {
  row: DataRow;
  rows: readonly DataRow[];
  docs: readonly { id: string; path: string; name: string }[];
  readOnly: boolean;
  /** The source's feed came with the project, and the user has not allowed it. */
  feedWaiting: boolean;
  actions: DataActions;
  problems: readonly Problem[];
  form: Form;
  setForm(form: Form): void;
  error: string | null;
  setError(error: string | null): void;
}) {
  const dis = readOnly;
  const select = useDataSelection((s) => s.select);
  const csvAssets = actions.csvAssets?.() ?? [];
  /** Runs an edit; a refusal is shown inline. Each committed edit is one undo step. */
  const run = (edit: () => string | null | void, final = true): string | null => {
    const err = edit();
    if (final) actions.breakCoalescing?.();
    const message = typeof err === 'string' ? err : null;
    setError(message);
    return message;
  };
  const errorLine = error !== null && (
    <p className="problem-text" role="alert">
      {error}
    </p>
  );

  if (row.def === null) {
    // A source row: rename, delete, add fields; its external feed (P1, 02 § 2.13).
    const docId = row.docId ?? row.sourceDocId;
    const doc = docs.find((d) => d.id === docId);
    return (
      <div className="field-editor" aria-label={`Source ${row.path}`}>
        <div className="behavior-head">
          <strong title={row.path}>{row.name}</strong>
          {doc && <span className="muted small"> {doc.path}</span>}
          <span className="spacer" />
          <button
            type="button"
            className="link-btn"
            disabled={dis || !docId || !actions.renameDataSource}
            onClick={() => setForm(form === 'rename' ? null : 'rename')}
          >
            Rename
          </button>
          <button
            type="button"
            className="icon-btn"
            title="Delete data source"
            aria-label="Delete data source"
            disabled={dis || !docId || !actions.deleteDataSource}
            onClick={() => docId && actions.deleteDataSource?.(docId)}
          >
            ✕
          </button>
        </div>
        {form === 'rename' && docId && (
          <RenameForm
            label={`Rename ${row.path}`}
            initial={row.name}
            taken={docs.filter((d) => d.id !== docId).map((d) => d.name)}
            disabled={dis}
            onClose={() => setForm(null)}
            onRename={(name) => {
              const err = run(() => actions.renameDataSource?.(docId, name));
              if (err === null) select(`data.${name}`);
              return err;
            }}
          />
        )}
        {form === 'addField' && docId ? (
          <AddFieldForm
            parent={row.path}
            taken={childNames(rows, row.path)}
            csvAssets={csvAssets}
            disabled={dis || !actions.addDataField}
            onClose={() => setForm(null)}
            onAdd={(name, def) => {
              const err = run(() => actions.addDataField?.(docId, name, def));
              if (err === null) select(`${row.path}.${name}`);
              return err;
            }}
          />
        ) : (
          form !== 'rename' && (
            <button
              type="button"
              className="small-btn"
              disabled={dis || !docId || !actions.addDataField}
              onClick={() => setForm('addField')}
            >
              + Field
            </button>
          )
        )}
        {errorLine}
        <ProblemList problems={problems} />
        {docId && actions.setDataFeed && (
          <FeedEditor
            key={`${docId}:${row.feed?.url ?? ''}`}
            docId={docId}
            feed={row.feed}
            waiting={feedWaiting}
            disabled={dis}
            actions={actions}
          />
        )}
        {docId && actions.pickDbcFile && (
          <section className="can-source" aria-label="CAN signals">
            <h4>CAN signals</h4>
            {row.can !== undefined && row.can.messages.length > 0 ? (
              <p className="muted small">
                {row.can.messages.length} {row.can.messages.length === 1 ? 'message' : 'messages'}
                {row.can.catalog ? ` from ${row.can.catalog}` : ''}. The CAN tab shows them.
              </p>
            ) : (
              <p className="muted small">None. Import a DBC file to bring a bus’s signals in.</p>
            )}
            <div className="state-actions">
              <button
                type="button"
                className="secondary small-btn"
                disabled={dis}
                onClick={() => void startDbcImport(actions, useEditor.getState().toast, docId)}
              >
                {row.can !== undefined && row.can.messages.length > 0
                  ? 'Import again…'
                  : 'Import DBC…'}
              </button>
              {row.can !== undefined && actions.removeCanCatalog && (
                <button
                  type="button"
                  className="secondary small-btn"
                  disabled={dis}
                  onClick={() =>
                    ifConfirmed(
                      `Remove the CAN signals of ${row.path}? Its fields stay and stop reading them.`,
                      () => run(() => actions.removeCanCatalog?.(docId)),
                    )
                  }
                >
                  Remove CAN signals
                </button>
              )}
            </div>
          </section>
        )}
      </div>
    );
  }
  const def = row.def;
  const docId = row.docId;
  const fp = row.fieldPath;
  if (!docId || !fp) return null;
  const update: UpdateField = (changes, final = true) =>
    run(() => actions.updateDataField?.(docId, fp, changes), final);
  const kind = def.kind ?? 'value';
  const numeric = def.type === 'number' || def.type === 'integer';
  const parentPath = row.path.slice(0, row.path.lastIndexOf('.'));
  return (
    <div className="field-editor" aria-label={`Field ${row.path}`}>
      <div className="behavior-head">
        <strong title={row.path}>{row.name}</strong>
        <span className="muted"> {kind === 'object' ? 'object' : (def.type ?? '')}</span>
        <span className="spacer" />
        <button
          type="button"
          className="link-btn"
          disabled={dis || !actions.renameDataField}
          onClick={() => setForm(form === 'rename' ? null : 'rename')}
        >
          Rename
        </button>
        <button
          type="button"
          className="icon-btn"
          title="Delete field"
          aria-label="Delete field"
          disabled={dis || !actions.removeDataField}
          onClick={() => {
            ifConfirmed(`Delete ${row.path}?`, () => {
              if (run(() => actions.removeDataField?.(docId, fp)) === null) select(parentPath);
            });
          }}
        >
          ✕
        </button>
      </div>
      {form === 'rename' && (
        <RenameForm
          label={`Rename ${row.path}`}
          initial={row.name}
          taken={childNames(rows, parentPath).filter((n) => n !== row.name)}
          disabled={dis}
          onClose={() => setForm(null)}
          onRename={(name) => {
            const err = run(() => actions.renameDataField?.(docId, fp, name));
            if (err === null) select(`${parentPath}.${name}`);
            return err;
          }}
        />
      )}
      {kind === 'object' &&
        (form === 'addField' ? (
          <AddFieldForm
            parent={row.path}
            taken={childNames(rows, row.path)}
            csvAssets={csvAssets}
            disabled={dis || !actions.addDataField}
            onClose={() => setForm(null)}
            onAdd={(name, d) => {
              const err = run(() => actions.addDataField?.(docId, `${fp}.${name}`, d));
              if (err === null) select(`${row.path}.${name}`);
              return err;
            }}
          />
        ) : (
          <button
            type="button"
            className="small-btn"
            disabled={dis || !actions.addDataField}
            onClick={() => setForm('addField')}
          >
            + Field
          </button>
        ))}
      {kind !== 'object' && (
        <Row label="Kind">
          <select
            aria-label="Kind"
            value={kind}
            disabled={dis}
            onChange={(e) => {
              const next = e.target.value as 'value' | 'signal' | 'sequence';
              if (next !== 'sequence') {
                run(() => actions.setDataFieldKind?.(docId, fp, next));
                return;
              }
              // A sequence plays a column of the first CSV asset (02 § 2.13).
              const csv = csvAssets[0];
              if (csv === undefined) return;
              run(() =>
                actions.setDataFieldKind?.(docId, fp, 'sequence', {
                  source: csv.id,
                  column: csv.numeric[0] ?? csv.columns[0] ?? 'value',
                }),
              );
            }}
          >
            <option value="value">value</option>
            <option
              value="signal"
              disabled={kind === 'value' && !numeric}
              title={kind === 'value' && !numeric ? 'Only number fields can be signals' : undefined}
            >
              signal
            </option>
            {(kind === 'sequence' || csvAssets.length > 0) && (
              <option value="sequence" disabled={kind === 'value' && !numeric}>
                sequence (CSV)
              </option>
            )}
          </select>
        </Row>
      )}
      {kind === 'sequence' && (
        <SequenceEditor
          def={def as Readonly<Record<string, unknown>>}
          disabled={dis}
          actions={actions}
          update={update}
        />
      )}
      {kind === 'value' && (
        <ValueFieldForm
          def={def as Readonly<Record<string, unknown>>}
          path={row.path}
          disabled={dis}
          update={update}
        />
      )}
      {kind === 'signal' && (
        <SignalForm
          def={def as Readonly<Record<string, unknown>>}
          disabled={dis}
          randomSeed={actions.dataRandomSeed?.() ?? 0}
          update={update}
        />
      )}
      {kind !== 'object' && actions.setDataFieldCan && (
        <CanSignalRow
          link={def.can}
          catalog={rows.find((r) => r.def === null && r.sourceDocId === docId)?.can}
          disabled={dis}
          onChange={(link) => run(() => actions.setDataFieldCan?.(docId, fp, link))}
        />
      )}
      {errorLine}
      <ProblemList problems={problems} />
    </div>
  );
}

/** The CAN signal a field reads (P1): one of its source's catalog, or none. */
function CanSignalRow({
  link,
  catalog,
  disabled,
  onChange,
}: {
  link: { message: string; signal: string } | undefined;
  catalog: CanCatalogInfo | undefined;
  disabled: boolean;
  onChange(link: { message: string; signal: string } | null): void;
}) {
  const options = (catalog?.messages ?? []).flatMap((m) =>
    m.signals.map((s) => ({ message: m.name, signal: s.name })),
  );
  if (options.length === 0 && link === undefined) return null;
  const value = link ? `${link.message}\u0000${link.signal}` : '';
  const known =
    link === undefined ||
    options.some((o) => o.message === link.message && o.signal === link.signal);
  return (
    <Row label="CAN signal">
      <select
        aria-label="CAN signal"
        value={value}
        disabled={disabled}
        onChange={(e) => {
          const [message, signal] = e.target.value.split('\u0000');
          onChange(message && signal ? { message, signal } : null);
        }}
      >
        <option value="">None</option>
        {!known && link && (
          <option value={value}>
            {link.message}.{link.signal} (not in the catalog)
          </option>
        )}
        {options.map((o) => (
          <option key={`${o.message}.${o.signal}`} value={`${o.message}\u0000${o.signal}`}>
            {o.message}.{o.signal}
          </option>
        ))}
      </select>
    </Row>
  );
}

/** Override toggle plus an editor fitting the field's type. */
function OverrideControl({
  def,
  value,
  active,
  onChange,
}: {
  def: FieldDef;
  value: unknown;
  active: boolean;
  onChange(v: unknown): void;
}) {
  const toggle = (
    <input
      type="checkbox"
      title="Override"
      aria-label="Override"
      checked={active}
      onChange={(e) => onChange(e.target.checked ? value : null)}
    />
  );
  if (!active) return toggle;
  // Signals and sequences are numbers even without a `type` (02 § 2.13).
  if (
    def.type === 'number' ||
    def.type === 'integer' ||
    def.kind === 'signal' ||
    def.kind === 'sequence'
  ) {
    const n = typeof value === 'number' ? value : 0;
    const min = def.min ?? Math.min(0, n);
    const max = def.max ?? Math.max(100, n * 2);
    return (
      <>
        {toggle}
        <input
          type="range"
          aria-label="Override value"
          min={min}
          max={max}
          step={def.type === 'integer' || def.integer === true ? 1 : (max - min) / 200}
          value={n}
          onChange={(e) => onChange(Number(e.target.value))}
        />
      </>
    );
  }
  if (def.type === 'boolean') {
    return (
      <>
        {toggle}
        <input
          type="checkbox"
          aria-label="Override value"
          checked={value === true}
          onChange={(e) => onChange(e.target.checked)}
        />
      </>
    );
  }
  if (def.type === 'string') {
    return (
      <>
        {toggle}
        <input
          className="data-text"
          aria-label="Override value"
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => onChange(e.target.value)}
        />
      </>
    );
  }
  return toggle;
}
