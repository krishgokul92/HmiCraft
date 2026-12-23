/**
 * Import DBC (07 § 7.10): picks which signals of a DBC file feed which fields of a data source.
 * Messages on the left (a checkbox for all their signals), the chosen message's signals on the
 * right with the field each feeds, named in place. Signals that fields already read start
 * checked; unchecking one unlinks its field. One undo step.
 */
import {
  canLinksOf,
  fieldForSignal,
  fieldNameOf,
  usualCanTimeout,
  walkDataFields,
  type CanImportOptions,
  type CanImportPick,
  type CanMessageDef,
  type CanSignalDef,
} from '@hmicraft/model';
import { useMemo, useState } from 'react';

import { useEditor } from '../state/editor-store';
import { idText } from './catalog';
import { useDbcImport, type DbcRequest } from './dbc-import';
import './can.css';

export interface DbcImportActions {
  /** Imports into a data source or a new one; the model's message when it refuses. */
  importCanSignals?(
    target: { docId: string } | { newSource: string },
    messages: readonly CanMessageDef[],
    opts: CanImportOptions,
  ): string | null | void;
}

/** A data source as the picker needs it. */
export interface DbcSource {
  id: string;
  name: string;
  catalog?: string;
  /** Field path → kind and type, and the signal it reads. */
  fields: ReadonlyMap<string, { kind: string; type?: string; message?: string; signal?: string }>;
  /** Messages of its catalog with a time limit, in ms. */
  limits: ReadonlyMap<string, number>;
}

const NEW = '\u0000new';
const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const pickKey = (message: string, signal: string) => `${message}\u0000${signal}`;

/** The data sources of the open project, for the picker. */
export function dbcSources(
  docs: readonly { id: string; data: Readonly<Record<string, unknown>> }[],
): DbcSource[] {
  return docs.map((d) => {
    const fields = new Map<
      string,
      { kind: string; type?: string; message?: string; signal?: string }
    >();
    const links = canLinksOf(d.data as Parameters<typeof canLinksOf>[0]);
    walkDataFields(d.data['fields'], (path, def) => {
      const link = links.get(path);
      fields.set(path, {
        kind: String(def['kind'] ?? 'value'),
        ...(typeof def['type'] === 'string' ? { type: def['type'] } : {}),
        ...(link ? { message: link.message, signal: link.signal } : {}),
      });
    });
    const can = d.data['can'] as { catalog?: unknown; messages?: CanMessageDef[] } | undefined;
    return {
      id: d.id,
      name: typeof d.data['name'] === 'string' ? d.data['name'] : d.id,
      ...(typeof can?.catalog === 'string' ? { catalog: can.catalog } : {}),
      fields,
      limits: new Map(
        (can?.messages ?? []).flatMap((m) =>
          m.timeoutMs === undefined ? [] : [[m.name, m.timeoutMs] as const],
        ),
      ),
    };
  });
}

/** The source to import into first: the request's, the one that came from this file, the namesake. */
function firstTarget(request: DbcRequest, sources: readonly DbcSource[]): string {
  if (request.docId !== undefined && sources.some((s) => s.id === request.docId))
    return request.docId;
  const fromFile = sources.find((s) => s.catalog === request.fileName);
  if (fromFile) return fromFile.id;
  const stem = fieldNameOf(request.fileName.replace(/\.[^.]*$/, ''));
  return sources.find((s) => s.name === stem)?.id ?? NEW;
}

/** Checked signals and their field names for a source: what its fields read now. */
function startPicks(source: DbcSource | undefined, messages: readonly CanMessageDef[]) {
  const picks = new Map<string, string>();
  if (source === undefined) return picks;
  for (const [path, f] of source.fields) {
    if (f.message === undefined || f.signal === undefined) continue;
    const m = messages.find((x) => x.name === f.message);
    if (m?.signals.some((s) => s.name === f.signal)) picks.set(pickKey(f.message, f.signal), path);
  }
  return picks;
}

export function DbcImportDialog({
  request,
  sources,
  actions,
  onClose,
}: {
  request: DbcRequest;
  sources: readonly DbcSource[];
  actions: DbcImportActions;
  onClose(): void;
}) {
  const { messages } = request;
  const [target, setTarget] = useState(() => firstTarget(request, sources));
  const stem = fieldNameOf(request.fileName.replace(/\.[^.]*$/, ''));
  const [newName, setNewName] = useState(() => {
    let name = stem;
    for (let n = 2; sources.some((s) => s.name === name); n++) name = `${stem}${n}`;
    return name;
  });
  const source = sources.find((s) => s.id === target);
  const [picks, setPicks] = useState(() => startPicks(source, messages));
  /** Field names typed for signals (also unchecked ones, so a name survives a toggle). */
  const [names, setNames] = useState<ReadonlyMap<string, string>>(
    () => new Map(startPicks(source, messages)),
  );
  const [current, setCurrent] = useState(() => {
    const first = messages.findIndex((m) =>
      m.signals.some((s) => picks.has(pickKey(m.name, s.name))),
    );
    return Math.max(0, first);
  });
  const [search, setSearch] = useState('');
  const [error, setError] = useState<string | null>(null);
  const readOnly = useEditor((s) => s.session?.store.readOnly ?? true);

  const chooseTarget = (id: string) => {
    setTarget(id);
    const next = startPicks(
      sources.find((s) => s.id === id),
      messages,
    );
    setPicks(next);
    setNames(new Map(next));
    setError(null);
  };

  const nameOf = (m: CanMessageDef, s: CanSignalDef) =>
    picks.get(pickKey(m.name, s.name)) ?? names.get(pickKey(m.name, s.name)) ?? fieldNameOf(s.name);

  const query = search.trim().toLowerCase();
  const matches = (m: CanMessageDef, s?: CanSignalDef) =>
    query === '' ||
    m.name.toLowerCase().includes(query) ||
    (s
      ? s.name.toLowerCase().includes(query)
      : m.signals.some((x) => x.name.toLowerCase().includes(query)));
  const shown = messages.map((m, i) => ({ m, i })).filter(({ m }) => matches(m));
  const msg = messages[current];

  const toggle = (m: CanMessageDef, s: CanSignalDef, on: boolean) => {
    const next = new Map(picks);
    const k = pickKey(m.name, s.name);
    if (on) next.set(k, nameOf(m, s));
    else {
      setNames((n) => new Map(n).set(k, nameOf(m, s)));
      next.delete(k);
    }
    setPicks(next);
  };
  const toggleMessage = (m: CanMessageDef, on: boolean) => {
    const next = new Map(picks);
    for (const s of m.signals) {
      const k = pickKey(m.name, s.name);
      if (on) next.set(k, nameOf(m, s));
      else next.delete(k);
    }
    setPicks(next);
  };
  const rename = (m: CanMessageDef, s: CanSignalDef, name: string) => {
    const k = pickKey(m.name, s.name);
    setNames((n) => new Map(n).set(k, name));
    if (picks.has(k)) setPicks((p) => new Map(p).set(k, name));
  };

  // What Import will do.
  const pickList: CanImportPick[] = [...picks].map(([k, field]) => {
    const [message, signal] = k.split('\u0000') as [string, string];
    return { message, signal, field: field.trim() };
  });
  const fieldInfo = (field: string) => (target === NEW ? undefined : source?.fields.get(field));
  const linked = pickList.filter((p) => fieldInfo(p.field) !== undefined).length;
  const created = pickList.length - linked;
  const unlink =
    source === undefined
      ? []
      : [...source.fields]
          .filter(([path, f]) => f.message !== undefined && !pickList.some((p) => p.field === path))
          .filter(([, f]) => messages.some((m) => m.name === f.message))
          .map(([path]) => path);
  const badName = pickList.find((p) => !p.field.split('.').every((seg) => IDENT.test(seg)));
  const twice = pickList.find((p, i) => pickList.findIndex((q) => q.field === p.field) !== i);
  const objectField = pickList.find((p) => fieldInfo(p.field)?.kind === 'object');
  const problem =
    target === NEW && !IDENT.test(newName.trim())
      ? `"${newName}" is not a valid data source name`
      : target === NEW && sources.some((s) => s.name === newName.trim())
        ? `A data source "${newName.trim()}" exists already`
        : badName
          ? `"${badName.field}" is not a valid field name`
          : twice
            ? `Two signals would feed "${twice.field}"`
            : objectField
              ? `"${objectField.field}" is an object field`
              : null;
  const messageCount = new Set(pickList.map((p) => p.message)).size;
  /** The time limit a message has after Import: the one it has now, else the usual one. */
  const limitOf = (m: CanMessageDef): number => {
    const signals = pickList.filter((p) => p.message === m.name).map((p) => p.signal);
    return (
      (target === NEW ? undefined : source?.limits.get(m.name)) ??
      ((m.cycleMs ?? 0) > 0 ? usualCanTimeout(m, new Set(signals)) : 0)
    );
  };

  const doImport = () => {
    if (problem !== null || (pickList.length === 0 && unlink.length === 0)) return;
    const err = actions.importCanSignals?.(
      target === NEW ? { newSource: newName.trim() } : { docId: target },
      messages,
      { catalog: request.fileName, picks: pickList, unlink },
    );
    if (typeof err === 'string') {
      setError(err);
      return;
    }
    useEditor
      .getState()
      .toast(
        `Imported ${pickList.length} CAN ${pickList.length === 1 ? 'signal' : 'signals'} from ${request.fileName}`,
      );
    onClose();
  };

  const signalCount = messages.reduce((n, m) => n + m.signals.length, 0);
  return (
    <div className="modal-backdrop">
      <div
        className="modal dbc-import"
        role="dialog"
        aria-modal="true"
        aria-labelledby="dbc-import-title"
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !(e.target instanceof HTMLInputElement)) onClose();
        }}
      >
        <header className="dbc-head">
          <h2 id="dbc-import-title">Import DBC</h2>
          <span className="muted">
            {request.fileName} · {messages.length} {messages.length === 1 ? 'message' : 'messages'},{' '}
            {signalCount} signals
          </span>
          <span className="spacer" />
          <button type="button" className="link-btn" aria-label="Close" onClick={onClose}>
            ✕
          </button>
        </header>
        <div className="dbc-target">
          <label>
            <span className="muted">Into data source</span>{' '}
            <select
              aria-label="Into data source"
              value={target}
              onChange={(e) => chooseTarget(e.target.value)}
            >
              {sources.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
              <option value={NEW}>New data source…</option>
            </select>
          </label>
          {target === NEW && (
            <input
              aria-label="New data source name"
              className="dbc-name"
              value={newName}
              spellCheck={false}
              onChange={(e) => setNewName(e.target.value)}
            />
          )}
          <span className="spacer" />
          <input
            type="search"
            aria-label="Search signals"
            placeholder="Search signals"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="dbc-pick">
          <ul className="dbc-messages" aria-label="Messages">
            {shown.map(({ m, i }) => {
              const n = m.signals.filter((s) => picks.has(pickKey(m.name, s.name))).length;
              const state = n === 0 ? 'none' : n === m.signals.length ? 'all' : 'some';
              return (
                <li
                  key={m.name}
                  className={i === current ? 'selected' : ''}
                  aria-selected={i === current}
                  onClick={() => setCurrent(i)}
                >
                  <input
                    type="checkbox"
                    aria-label={`All signals of ${m.name}`}
                    checked={state === 'all'}
                    ref={(el) => {
                      if (el) el.indeterminate = state === 'some';
                    }}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => toggleMessage(m, e.target.checked)}
                  />
                  <span className="dbc-mname">{m.name}</span>
                  <span className="can-id">{idText(m.id)}</span>
                </li>
              );
            })}
            {shown.length === 0 && <li className="muted">Nothing matches.</li>}
          </ul>
          <div className="dbc-signals">
            {msg && (
              <table aria-label={`Signals of ${msg.name}`}>
                <thead>
                  <tr>
                    <th aria-label="Import" />
                    <th>Signal</th>
                    <th>Bits</th>
                    <th>Unit</th>
                    <th>Field</th>
                    <th>Type</th>
                  </tr>
                </thead>
                <tbody>
                  {msg.signals
                    .filter((s) => matches(msg, s))
                    .map((s) => {
                      const on = picks.has(pickKey(msg.name, s.name));
                      const field = nameOf(msg, s);
                      const existing = fieldInfo(field.trim());
                      const type = existing
                        ? existing.kind === 'value'
                          ? (existing.type ?? 'value')
                          : existing.kind
                        : String(fieldForSignal(s)['type']);
                      return (
                        <tr key={s.name} className={on ? 'on' : ''}>
                          <td>
                            <input
                              type="checkbox"
                              aria-label={`Import ${s.name}`}
                              checked={on}
                              onChange={(e) => toggle(msg, s, e.target.checked)}
                            />
                          </td>
                          <td>{s.name}</td>
                          <td className="dbc-bits">
                            {s.start}|{s.length} {s.byteOrder === 'big' ? 'Motorola' : 'Intel'}
                            {s.signed ? ' signed' : ''}
                            {s.multiplexer
                              ? ' mux'
                              : s.multiplexValue !== undefined
                                ? ` m${s.multiplexValue}`
                                : ''}
                          </td>
                          <td className="muted">
                            {s.values
                              ? Object.values(s.values).slice(0, 4).join(' ')
                              : (s.unit ?? '')}
                          </td>
                          <td>
                            <input
                              aria-label={`Field for ${s.name}`}
                              className={`dbc-field${existing ? ' exists' : ''}${on ? '' : ' off'}`}
                              value={field}
                              spellCheck={false}
                              onChange={(e) => rename(msg, s, e.target.value)}
                            />
                            {on && existing && <span className="muted small"> linked</span>}
                          </td>
                          <td className="muted">{type}</td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            )}
            {msg && (
              <p className="muted small dbc-note">
                {msg.name} · {idText(msg.id)}
                {msg.extended ? ' (extended)' : ''} · {msg.length ?? 8} bytes
                {msg.fd ? ' · CAN FD' : ''}
                {msg.cycleMs !== undefined ? ` · every ${msg.cycleMs} ms` : ''}
                {msg.comment ? ` · ${msg.comment}` : ''}
                <br />
                Fields that exist keep their kind and value and take the signal. New fields get the
                type the signal gives.
                {limitOf(msg) > 0
                  ? ` When the message stops coming for ${limitOf(msg)} ms, its fields have no value until it is back; the CAN tab changes that time.`
                  : ''}
              </p>
            )}
            {request.warnings.length > 0 && (
              <details className="dbc-warnings">
                <summary>
                  {request.warnings.length} {request.warnings.length === 1 ? 'line' : 'lines'} of
                  the file could not be read
                </summary>
                <ul>
                  {request.warnings.slice(0, 50).map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        </div>
        <footer className="dbc-foot">
          <span
            className={problem || error ? 'problem-text' : 'muted'}
            role={problem || error ? 'alert' : undefined}
          >
            {error ??
              problem ??
              (pickList.length === 0
                ? unlink.length > 0
                  ? `${unlink.length} ${unlink.length === 1 ? 'field' : 'fields'} will be unlinked`
                  : 'Choose the signals to bring in'
                : `${pickList.length} ${pickList.length === 1 ? 'signal' : 'signals'} in ${messageCount} ${messageCount === 1 ? 'message' : 'messages'} · ${created} new ${created === 1 ? 'field' : 'fields'}, ${linked} linked${unlink.length > 0 ? `, ${unlink.length} unlinked` : ''}`)}
          </span>
          <span className="spacer" />
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            disabled={
              readOnly || problem !== null || (pickList.length === 0 && unlink.length === 0)
            }
            onClick={doImport}
          >
            Import
          </button>
        </footer>
      </div>
    </div>
  );
}

/** The picker while an import is open (Workbench). */
export function DbcImportHost({ actions }: { actions: DbcImportActions }) {
  const request = useDbcImport((s) => s.request);
  const session = useEditor((s) => s.session);
  const revision = useEditor((s) => s.revision);
  const sources = useMemo(
    () => (session ? dbcSources(session.store.listDocs('data')) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [session, revision, request],
  );
  if (request === null) return null;
  return (
    <DbcImportDialog
      key={`${request.fileName}:${request.docId ?? ''}`}
      request={request}
      sources={sources}
      actions={actions}
      onClose={() => useDbcImport.getState().close()}
    />
  );
}
