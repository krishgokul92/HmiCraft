/**
 * The Inspector's editing parts for the State map (07 § 7.22, stage 2): names, the start state,
 * change time, rules, and what makes an arrow happen. Every change is one undo step.
 */
import { useEffect, useRef, useState } from 'react';

import {
  ARROW_POINTER_EVENTS,
  removeMapActions,
  type ArrowCause,
  type ArrowSpec,
  type MapGroup,
  type StateMap,
} from '@hmicraft/model';

import { rootNode, walk } from '../project/nodes';
import { useEditor } from '../state/editor-store';
import { ExprInput } from '../ui/ExprInput';
import { timeWords } from './describe';
import {
  addRule,
  addStateTo,
  changeArrow,
  commitRename,
  editor,
  moveRule,
  setRule,
  type ArrowItem,
} from './map-actions';
import { useStateMap } from './map-store';

/** A text field that changes on Enter or when left, not on every key. */
function CommitField({
  label,
  value,
  onCommit,
  type = 'text',
  suffix,
}: {
  label: string;
  value: string;
  onCommit(v: string): void;
  type?: 'text' | 'number';
  suffix?: string;
}) {
  const [text, setText] = useState(value);
  const [shown, setShown] = useState(value);
  if (shown !== value) {
    setShown(value);
    setText(value);
  }
  const commit = () => {
    if (text !== value) onCommit(text);
  };
  return (
    <label className="sm-row2">
      <span className="sm-lab">{label}</span>
      <input
        type={type}
        aria-label={label}
        className={type === 'number' ? 'num' : undefined}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          else if (e.key === 'Escape') setText(value);
        }}
      />
      {suffix && <span className="sm-muted">{suffix}</span>}
    </label>
  );
}

export function StateEdit({ g, state }: { g: MapGroup; state: string }) {
  const a = editor();
  if (!a) return null;
  return (
    <section>
      <h3>Edit</h3>
      <CommitField label="Name" value={state} onCommit={(v) => commitRename(g, state, v)} />
      <div className="sm-btns">
        {g.initial !== state && (
          <button type="button" onClick={() => a.setInitialState(g.docId, g.id, state)}>
            Make it the start state
          </button>
        )}
        <button
          type="button"
          disabled={g.states.length <= 1}
          title={g.states.length <= 1 ? 'A group keeps at least one state' : undefined}
          onClick={() => {
            a.removeState(g.docId, g.id, state);
            useStateMap.getState().select({ kind: 'group', group: g.key });
          }}
        >
          Delete state
        </button>
      </div>
    </section>
  );
}

export function GroupEdit({ g }: { g: MapGroup }) {
  const a = editor();
  if (!a) return null;
  return (
    <section>
      <h3>Edit</h3>
      <CommitField label="Name" value={g.name} onCommit={(v) => commitRename(g, undefined, v)} />
      <CommitField
        label="Changes in"
        type="number"
        suffix="ms"
        value={String(g.durationMs)}
        onCommit={(v) => {
          const n = Number(v);
          if (Number.isFinite(n)) a.setGroupDuration(g.docId, g.id, n > 0 ? n : undefined);
        }}
      />
      <div className="sm-btns">
        <button type="button" onClick={() => addStateTo(g)}>
          + State
        </button>
        {g.auto && (
          <button type="button" onClick={() => addRule(g)}>
            + Rule
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            a.removeStateGroup(g.docId, g.id);
            useStateMap.getState().select(null);
          }}
        >
          Delete group
        </button>
      </div>
    </section>
  );
}

function StateSelect({
  g,
  value,
  onChange,
  label,
}: {
  g: MapGroup;
  value: string;
  onChange(v: string): void;
  label: string;
}) {
  return (
    <label className="sm-row2">
      <span className="sm-lab">{label}</span>
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
        {g.states.map((s) => (
          <option key={s.name} value={s.name}>
            {s.name}
          </option>
        ))}
      </select>
    </label>
  );
}

export function RuleEdit({ g, index }: { g: MapGroup; index: number }) {
  const a = editor();
  const focus = useStateMap((s) => s.focusRule);
  const box = useRef<HTMLElement>(null);
  // A new rule: its condition gets the keyboard, selected, so typing replaces "false".
  const ready = index >= 0 && g.rules[index] !== undefined;
  useEffect(() => {
    if (!focus || !ready) return;
    useStateMap.getState().setFocusRule(false);
    const input = box.current?.querySelector<HTMLInputElement>(
      'input[aria-label="Rule condition"]',
    );
    input?.focus();
    input?.select();
  }, [focus, ready]);
  if (!a) return null;
  if (index < 0)
    return (
      <section>
        <h3>Edit</h3>
        <StateSelect
          g={g}
          label="Then"
          value={g.otherwise ?? g.initial}
          onChange={(v) => setRule(g, -1, { state: v })}
        />
      </section>
    );
  const rule = g.rules[index];
  if (!rule) return null;
  return (
    <section ref={box}>
      <h3>Edit</h3>
      <div className="sm-row2">
        <span className="sm-lab">When</span>
      </div>
      <ExprInput
        value={rule.when}
        services={a.exprServices(g.docId, '')}
        ariaLabel="Rule condition"
        onChange={(v) => setRule(g, index, { when: v }, true)}
      />
      <StateSelect
        g={g}
        label="Then"
        value={rule.state}
        onChange={(v) => setRule(g, index, { state: v })}
      />
      <div className="sm-btns">
        <button type="button" disabled={index === 0} onClick={() => moveRule(g, index, index - 1)}>
          Move up
        </button>
        <button
          type="button"
          disabled={index === g.rules.length - 1}
          onClick={() => moveRule(g, index, index + 1)}
        >
          Move down
        </button>
        <button
          type="button"
          onClick={() => {
            a.setAutoRules(
              g.docId,
              g.id,
              g.rules.filter((_, i) => i !== index).map((r) => ({ when: r.when, state: r.state })),
              false,
            );
            useStateMap.getState().select({ kind: 'group', group: g.key });
          }}
        >
          Delete rule
        </button>
      </div>
    </section>
  );
}

// ---- arrows ----------------------------------------------------------------------------------------

const CAUSES: readonly { kind: ArrowCause['kind']; label: string }[] = [
  { kind: 'pointer', label: 'Click or press' },
  { kind: 'data', label: 'Data' },
  { kind: 'time', label: 'Time' },
  { kind: 'event', label: 'Event' },
];

const POINTER_WORDS: Record<string, string> = {
  click: 'click',
  press: 'press',
  release: 'release',
  longPress: 'long press',
};

interface Choices {
  /** Layers that take pointer events. */
  layers: { id: string; name: string }[];
  /** Instances whose component sends events. */
  senders: { id: string; name: string; events: string[] }[];
  dataPaths: readonly string[];
}

function useChoices(docId: string): Choices {
  const session = useEditor((s) => s.session);
  useEditor((s) => s.revision);
  const a = editor();
  const root = rootNode(session?.store.getDoc(docId));
  const layers: Choices['layers'] = [];
  const senders: Choices['senders'] = [];
  if (root && a) {
    for (const { node } of walk(root)) {
      if (node.type !== 'camera' && node.type !== 'light')
        layers.push({ id: node.id, name: node.name });
      const component = (node as { component?: unknown }).component;
      if (node.type === 'instance' && typeof component === 'string') {
        const events = a.componentEvents(component);
        if (events.length > 0) senders.push({ id: node.id, name: node.name, events });
      }
    }
  }
  return { layers, senders, dataPaths: a?.triggerSources().dataPaths ?? [] };
}

/** The first cause of a kind the document offers, or null. */
function defaultCause(kind: ArrowCause['kind'], c: Choices): ArrowCause | null {
  switch (kind) {
    case 'time':
      return { kind, ms: 1000 };
    case 'pointer': {
      const layer = c.layers.find((l, i) => i > 0) ?? c.layers[0];
      return layer ? { kind, nodeId: layer.id, event: 'click' } : null;
    }
    case 'data':
      return c.dataPaths[0] !== undefined ? { kind, path: c.dataPaths[0] } : null;
    case 'event': {
      const s = c.senders[0];
      return s ? { kind, nodeId: s.id, event: s.events[0]! } : null;
    }
  }
}

/** What the arrow is written as, in words. */
function arrowWords(spec: ArrowSpec, c: Choices): string[] {
  const name = (id: string) => c.layers.find((l) => l.id === id)?.name ?? id;
  const set = `set ${spec.group} to ${spec.to}`;
  const only = spec.from === null ? '' : `if ${spec.group} is ${spec.from}: `;
  const k = spec.cause;
  switch (k.kind) {
    case 'time':
      return [
        `On entering ${spec.from ?? '?'}:`,
        `  wait ${timeWords(k.ms)}`,
        `  if still ${spec.from ?? '?'}: ${set}`,
      ];
    case 'pointer':
      return [`On ${POINTER_WORDS[k.event] ?? k.event} of ${name(k.nodeId)}:`, `  ${only}${set}`];
    case 'data':
      return [`When ${k.path} changes:`, `  ${only}${set}`];
    case 'event':
      return [`When ${name(k.nodeId)} sends ${k.event}:`, `  ${only}${set}`];
  }
}

export function ArrowEdit({ item, g, map }: { item: ArrowItem; g: MapGroup; map: StateMap }) {
  const a = editor();
  const c = useChoices(g.docId);
  const [seconds, setSeconds] = useState<string | null>(null);
  const spec = item.spec;
  if (!a || !spec) return null;
  const change = (patch: Partial<ArrowSpec>) => changeArrow(item, { ...spec, ...patch });
  const cause = spec.cause;
  const docName = map.docs.find((d) => d.id === g.docId)?.name ?? g.docId;
  return (
    <>
      <section>
        <h3>What makes it happen</h3>
        <div className="sm-seg-ins" role="radiogroup" aria-label="Cause">
          {CAUSES.map((k) => {
            const next = defaultCause(k.kind, c);
            const off = next === null || (k.kind === 'time' && spec.from === null);
            return (
              <button
                key={k.kind}
                type="button"
                role="radio"
                aria-checked={cause.kind === k.kind}
                className={cause.kind === k.kind ? 'on' : ''}
                disabled={off}
                title={
                  k.kind === 'time' && spec.from === null
                    ? 'A time arrow starts at a state: choose one under From'
                    : undefined
                }
                onClick={() => next && cause.kind !== k.kind && change({ cause: next })}
              >
                {k.label}
              </button>
            );
          })}
        </div>
        {cause.kind === 'time' && (
          <label className="sm-row2">
            <span className="sm-lab">After</span>
            <input
              className="num"
              type="number"
              min="0"
              step="0.1"
              aria-label="Seconds"
              value={seconds ?? String(cause.ms / 1000)}
              onChange={(e) => setSeconds(e.target.value)}
              onBlur={() => {
                const s = Number(seconds);
                if (seconds !== null && Number.isFinite(s) && s >= 0)
                  change({ cause: { kind: 'time', ms: Math.round(s * 1000) } });
                setSeconds(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
                if (e.key === 'Escape') setSeconds(null);
              }}
            />
            <span className="sm-muted">s in {spec.from}</span>
          </label>
        )}
        {cause.kind === 'pointer' && (
          <>
            <label className="sm-row2">
              <span className="sm-lab">Layer</span>
              <select
                aria-label="Layer"
                value={cause.nodeId}
                onChange={(e) => change({ cause: { ...cause, nodeId: e.target.value } })}
              >
                {c.layers.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="sm-row2">
              <span className="sm-lab">Gesture</span>
              <select
                aria-label="Gesture"
                value={cause.event}
                onChange={(e) => change({ cause: { ...cause, event: e.target.value } })}
              >
                {ARROW_POINTER_EVENTS.map((ev) => (
                  <option key={ev} value={ev}>
                    {POINTER_WORDS[ev] ?? ev}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        {cause.kind === 'data' && (
          <label className="sm-row2">
            <span className="sm-lab">Value</span>
            <select
              aria-label="Value"
              value={cause.path}
              onChange={(e) => change({ cause: { kind: 'data', path: e.target.value } })}
            >
              {!c.dataPaths.includes(cause.path) && (
                <option value={cause.path}>{cause.path}</option>
              )}
              {c.dataPaths.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
            <span className="sm-muted">changes</span>
          </label>
        )}
        {cause.kind === 'event' && (
          <>
            <label className="sm-row2">
              <span className="sm-lab">From</span>
              <select
                aria-label="Instance"
                value={cause.nodeId}
                onChange={(e) => {
                  const s = c.senders.find((x) => x.id === e.target.value);
                  if (s) change({ cause: { kind: 'event', nodeId: s.id, event: s.events[0]! } });
                }}
              >
                {c.senders.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="sm-row2">
              <span className="sm-lab">Event</span>
              <select
                aria-label="Event"
                value={cause.event}
                onChange={(e) => change({ cause: { ...cause, event: e.target.value } })}
              >
                {(c.senders.find((s) => s.id === cause.nodeId)?.events ?? [cause.event]).map(
                  (ev) => (
                    <option key={ev} value={ev}>
                      {ev}
                    </option>
                  ),
                )}
              </select>
            </label>
          </>
        )}
      </section>
      <section>
        <h3>Between</h3>
        <label className="sm-row2">
          <span className="sm-lab">From</span>
          <select
            aria-label="From"
            value={spec.from ?? ''}
            onChange={(e) => {
              const from = e.target.value === '' ? null : e.target.value;
              if (from === null && cause.kind === 'time') return;
              change({ from });
            }}
          >
            <option value="" disabled={cause.kind === 'time'}>
              any state
            </option>
            {g.states.map((s) => (
              <option key={s.name} value={s.name}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <StateSelect g={g} label="To" value={spec.to} onChange={(to) => change({ to })} />
      </section>
      <section>
        <h3>Written to {docName}</h3>
        <pre className="sm-code plain">{arrowWords(spec, c).join('\n')}</pre>
        <div className="sm-muted">
          A normal trigger: the Triggers panel shows it too. Undo takes back each change.
        </div>
        <div className="sm-btns">
          <button
            type="button"
            onClick={() => {
              if (
                a.runMapEdit(() => removeMapActions([{ docId: item.link.site, at: item.link.at }]))
              )
                useStateMap.getState().select(null);
            }}
          >
            Delete arrow
          </button>
        </div>
      </section>
    </>
  );
}
