/**
 * The CAN tab (07 § 7.23): a card per message of the project's CAN catalogs, with its signals
 * and the fields they feed. During Play the values come from the bus log in Play's snapshots,
 * decoded with the catalog as the player does; the simulated bus is switched per message or for
 * all, a signal's value can be typed to send its message, and recordings replay. The bus log
 * shows the newest frames. Nothing here changes the project.
 */
import {
  canBytes,
  canDecode,
  canEncode,
  canHex,
  canValueText,
  parseCanLog,
  type CanDecoded,
  type CanSignalDef,
} from '@hmicraft/model';
import { useMemo, useState } from 'react';

import { useEditor } from '../state/editor-store';
import { usePlay } from '../state/play-store';
import {
  idText,
  messageKey,
  projectCatalog,
  type CatalogMessage,
  type ProjectCatalog,
} from './catalog';
import { useCanLive, type LiveFrame, type LiveMessage } from './can-live';
import { startDbcImport, type DbcFileActions } from './dbc-import';
import './can.css';

export interface CanPanelActions extends DbcFileActions {
  /** Picks a recording (`.log`, `.asc`) and reads it. */
  pickCanLog?(): Promise<{ name: string; text: string } | null>;
}

/** Rows of the bus log shown. */
const LOG_ROWS = 100;
const SPEEDS = [1, 2, 5];

/**
 * Each message's signals, decoded from its frames oldest first, so every signal (multiplexed ones
 * too) shows its newest value; `latest` keeps ids whose frames left the log.
 */
export function liveSignals(
  catalog: ProjectCatalog,
  latest: Readonly<Record<string, LiveFrame>>,
  frames: readonly LiveFrame[],
): Map<CatalogMessage, { signals: Map<string, CanDecoded>; last: LiveFrame | undefined }> {
  const out = new Map<
    CatalogMessage,
    { signals: Map<string, CanDecoded>; last: LiveFrame | undefined }
  >();
  const seen = new Set<number>();
  const all = [...Object.values(latest), ...frames]
    .filter((f) => !seen.has(f.seq) && (seen.add(f.seq), true))
    .sort((a, b) => a.seq - b.seq);
  for (const f of all) {
    const m = catalog.byKey.get(messageKey(f.id, f.extended));
    const bytes = m ? canBytes(f.data) : null;
    if (!m || bytes === null) continue;
    let entry = out.get(m);
    if (!entry) {
      entry = { signals: new Map(), last: undefined };
      out.set(m, entry);
    }
    for (const d of canDecode(m.def, bytes)) entry.signals.set(d.signal.name, d);
    entry.last = f;
  }
  return out;
}

const spacedHex = (hex: string) => (hex.toUpperCase().match(/../g) ?? []).join(' ');

/** A typed value for a signal: a name of its `values`, or a number. */
function parseSignalValue(sig: CanSignalDef, text: string): number | string | null {
  const t = text.trim();
  const names = Object.values(sig.values ?? {});
  const named = names.find((n) => n.toLowerCase() === t.toLowerCase());
  if (named !== undefined) return named;
  const n = Number(t.replace(/\s*[^\d.eE+-].*$/, ''));
  if (t === '' || !Number.isFinite(n)) return null;
  const byRaw = sig.values?.[String(n)];
  return byRaw ?? n;
}

function Switch({
  on,
  label,
  disabled,
  title,
  onChange,
}: {
  on: boolean;
  label: string;
  disabled?: boolean;
  title?: string;
  onChange(on: boolean): void;
}) {
  return (
    <label className={`can-switch${on ? ' on' : ''}${disabled ? ' disabled' : ''}`} title={title}>
      <input
        type="checkbox"
        role="switch"
        aria-label={label}
        checked={on}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <i aria-hidden="true" />
    </label>
  );
}

function MessageCard({
  m,
  live,
  decoded,
  last,
  playing,
}: {
  m: CatalogMessage;
  live: LiveMessage | undefined;
  decoded: Map<string, CanDecoded> | undefined;
  last: LiveFrame | undefined;
  playing: boolean;
}) {
  const actions = useCanLive((s) => s.actions);
  const liveData = usePlay((s) => s.liveData);
  const [editing, setEditing] = useState<string | null>(null);
  const [text, setText] = useState('');
  const onWrite = m.def.cycleMs === 0;
  const used = m.fields.size > 0;
  const send = (sig: CanSignalDef) => {
    const value = parseSignalValue(sig, text);
    setEditing(null);
    if (value === null || !actions) return;
    const values: Record<string, number | string | boolean> = {};
    for (const s of m.def.signals) {
      const d = decoded?.get(s.name);
      const field = m.fields.get(s.name);
      const fromField = field !== undefined ? liveData[field] : undefined;
      if (d) values[s.name] = d.label ?? d.value;
      else if (
        typeof fromField === 'number' ||
        typeof fromField === 'string' ||
        typeof fromField === 'boolean'
      )
        values[s.name] = fromField;
    }
    values[sig.name] = value;
    actions.frame({
      id: m.def.id,
      ...(m.def.extended ? { extended: true } : {}),
      data: canHex(canEncode(m.def, values)),
    });
  };
  const from =
    last === undefined
      ? null
      : last.dir === 'sim'
        ? 'simulated'
        : last.dir === 'out'
          ? 'sent by the HMI'
          : 'from elsewhere';
  return (
    <section className="can-card" aria-label={`Message ${m.def.name}`}>
      <header>
        <b>{m.def.name}</b>
        <span className="can-id">{idText(m.def.id)}</span>
        <span className="spacer" />
        {onWrite ? (
          <span className="can-tag out" title="Sent when the HMI writes one of its values">
            on write
          </span>
        ) : (
          playing && (
            <Switch
              on={live?.simulated ?? false}
              label={`Simulate ${m.def.name}`}
              disabled={!used || !actions}
              title={
                used
                  ? 'Send it from its fields’ own values'
                  : 'No field reads this message: nothing to simulate'
              }
              onChange={(on) => actions?.simulate(m.source, m.def.name, on)}
            />
          )
        )}
      </header>
      {m.def.signals.map((s) => {
        const d = decoded?.get(s.name);
        const field = m.fields.get(s.name);
        const key = s.name;
        return (
          <div className="can-sig" key={s.name}>
            <span className="can-sname">{s.name}</span>
            {editing === key ? (
              <input
                className="can-edit"
                aria-label={`Send ${s.name}`}
                autoFocus
                value={text}
                spellCheck={false}
                onChange={(e) => setText(e.target.value)}
                onBlur={() => setEditing(null)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') send(s);
                  if (e.key === 'Escape') setEditing(null);
                }}
              />
            ) : playing ? (
              <button
                type="button"
                className="can-value"
                title="Click to send this message with another value"
                disabled={!actions}
                onClick={() => {
                  setText(d ? (d.label ?? String(Number(d.value.toPrecision(12)))) : '');
                  setEditing(key);
                }}
              >
                {d ? canValueText(d) : '—'}
              </button>
            ) : (
              <span className="can-value muted">{s.unit ?? ''}</span>
            )}
            <span
              className={`can-field${field ? '' : ' unused'}`}
              title={field ?? 'No field reads it'}
            >
              → {field ?? 'not used'}
            </span>
          </div>
        );
      })}
      <footer>
        {last ? <span className="can-bytes">{spacedHex(last.data)}</span> : null}
        {last ? ' · ' : ''}
        {onWrite ? 'on write' : `${m.def.cycleMs ?? 100} ms`}
        {from ? ` · ${from}` : ''}
        {live && live.frames > 0
          ? ` · ${live.frames} ${live.frames === 1 ? 'frame' : 'frames'}`
          : ''}
      </footer>
    </section>
  );
}

function BusLog({ catalog }: { catalog: ProjectCatalog }) {
  const frames = useCanLive((s) => s.frames);
  const rows = frames.slice(-LOG_ROWS).reverse();
  return (
    <div className="can-log" aria-label="Bus log">
      <div className="can-log-head">
        <span>Bus log</span>
        <span className="spacer" />
        <span>{frames.length} frames</span>
      </div>
      <div className="can-log-rows" role="list">
        {rows.map((f) => {
          const m = catalog.byKey.get(messageKey(f.id, f.extended));
          return (
            <div className="can-log-row" role="listitem" key={f.seq}>
              <span className="t">{(f.t / 1000).toFixed(3)}</span>
              <span className={`can-dir ${f.dir}`}>{f.dir}</span>
              <span className="n">{m ? m.def.name : idText(f.id)}</span>
              <span className="can-bytes">{spacedHex(f.data)}</span>
            </div>
          );
        })}
        {rows.length === 0 && <p className="muted small can-log-empty">No frames yet.</p>}
      </div>
    </div>
  );
}

export function CanPanel({ actions }: { actions: CanPanelActions }) {
  const session = useEditor((s) => s.session);
  const revision = useEditor((s) => s.revision);
  const toast = useEditor((s) => s.toast);
  const playing = usePlay((s) => s.status === 'running');
  const running = useCanLive((s) => s.running);
  const latest = useCanLive((s) => s.latest);
  const frames = useCanLive((s) => s.frames);
  const liveMessages = useCanLive((s) => s.messages);
  const hold = useCanLive((s) => s.hold);
  const replay = useCanLive((s) => s.replay);
  const playActions = useCanLive((s) => s.actions);
  const catalog = useMemo(
    () => (session ? projectCatalog(session.store) : { messages: [], byKey: new Map() }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [session, revision],
  );
  const decoded = useMemo(() => liveSignals(catalog, latest, frames), [catalog, latest, frames]);

  if (catalog.messages.length === 0) {
    return (
      <div className="can-panel can-empty">
        <p className="panel-empty">This project has no CAN signals.</p>
        <p className="muted small">
          Import a DBC file to bring a bus’s messages and signals in, and choose the data values
          they feed.
        </p>
        {actions.pickDbcFile && (
          <button
            type="button"
            className="small-btn"
            disabled={session?.store.readOnly ?? true}
            onClick={() => void startDbcImport(actions, toast)}
          >
            Import DBC…
          </button>
        )}
      </div>
    );
  }

  const liveOf = (m: CatalogMessage) =>
    liveMessages.find((x) => x.source === m.source && x.name === m.def.name);
  const simulatable = catalog.messages.filter((m) => m.fields.size > 0 && m.def.cycleMs !== 0);
  const anySimulated = liveMessages.some((x) => x.simulated);
  const showLive = playing && running;
  const startReplay = async () => {
    const file = await actions.pickCanLog?.();
    if (!file || !playActions) return;
    const log = parseCanLog(file.text, file.name);
    if (log.frames.length === 0) {
      toast(`${file.name} has no CAN frames this editor can read`, 'error');
      return;
    }
    useCanLive.getState().setReplay({
      name: file.name,
      frames: log.frames,
      skipped: log.skipped,
      speed: 1,
      loop: false,
    });
    playActions.replay(log.frames, 1, false);
  };
  const changeReplay = (speed: number, loop: boolean) => {
    if (!replay || !playActions) return;
    useCanLive.getState().setReplay({ ...replay, speed, loop });
    playActions.replay(replay.frames, speed, loop);
  };

  return (
    <div className="can-panel">
      {playing ? (
        <div className="panel-toolbar can-toolbar">
          <Switch
            on={anySimulated}
            label="Simulated bus"
            disabled={!playActions || simulatable.length === 0}
            title="The simulated bus for every message"
            onChange={(on) => {
              for (const m of simulatable) playActions?.simulate(m.source, m.def.name, on);
            }}
          />
          <span>Simulated bus</span>
          {actions.pickCanLog && (
            <button
              type="button"
              className="secondary small-btn"
              disabled={!playActions}
              title="Play a recorded bus: candump .log or Vector .asc"
              onClick={() => void startReplay()}
            >
              Replay log…
            </button>
          )}
          <button
            type="button"
            className="secondary small-btn"
            aria-pressed={hold}
            title={hold ? 'Follow the bus again' : 'Keep this picture while the prototype goes on'}
            onClick={() => useCanLive.getState().setHold(!hold)}
          >
            {hold ? 'Go on' : 'Hold'}
          </button>
          <span className="spacer" />
          <span className="muted">
            {catalog.messages.length} {catalog.messages.length === 1 ? 'message' : 'messages'}
          </span>
        </div>
      ) : (
        <div className="panel-toolbar can-toolbar">
          <span className="muted">Press Play to see the bus.</span>
          <span className="spacer" />
          <span className="muted">
            {catalog.messages.length} {catalog.messages.length === 1 ? 'message' : 'messages'}
          </span>
        </div>
      )}
      {playing && replay && (
        <div className="can-replay" aria-label="Replay">
          <span className="can-replay-name" title={replay.name}>
            ▶ {replay.name}
          </span>
          <span className="muted">
            {replay.frames.length} frames{replay.skipped > 0 ? `, ${replay.skipped} skipped` : ''}
          </span>
          <select
            aria-label="Replay speed"
            value={replay.speed}
            onChange={(e) => changeReplay(Number(e.target.value), replay.loop)}
          >
            {SPEEDS.map((s) => (
              <option key={s} value={s}>
                {s}×
              </option>
            ))}
          </select>
          <label className="can-loop">
            <input
              type="checkbox"
              checked={replay.loop}
              onChange={(e) => changeReplay(replay.speed, e.target.checked)}
            />{' '}
            Loop
          </label>
          <button
            type="button"
            className="link-btn"
            onClick={() => {
              playActions?.replay(null, 1, false);
              useCanLive.getState().setReplay(null);
            }}
          >
            Stop
          </button>
        </div>
      )}
      <div className="can-cards">
        {catalog.messages.map((m) => (
          <MessageCard
            key={`${m.docId}:${m.def.name}`}
            m={m}
            live={showLive ? liveOf(m) : undefined}
            decoded={showLive ? decoded.get(m)?.signals : undefined}
            last={showLive ? decoded.get(m)?.last : undefined}
            playing={showLive}
          />
        ))}
      </div>
      {showLive && <BusLog catalog={catalog} />}
    </div>
  );
}
