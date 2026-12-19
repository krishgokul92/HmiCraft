/**
 * States panel (07 § 7.5): the active document's state groups in priority order (lower rows
 * win). Clicking a state chip pins it: the canvas shows that state and records edits into it.
 * Alt-clicking a state previews the transition to it on the canvas. Groups and states can be
 * added, renamed and removed; groups are reordered by dragging (or with ↑/↓). Each state lists
 * its overrides as `node.prop = value` rows (literal values can be edited in place); each group
 * has its default transition (duration, easing, delay), a from → to transitions table, and
 * automatic rules. Screens, components and 3D scenes have states (07 § 7.14).
 */
import type { ProjectStore } from '@hmicraft/model';
import { useEffect, useState } from 'react';

import { findNode, rootNode } from '../project/nodes';
import { useEditor } from '../state/editor-store';
import { useStatePreview } from '../state/state-preview';
import type { Easing } from '../ui/easing-presets';
import { ExprInput, type ExprServices } from '../ui/ExprInput';
import { TransitionEditor, parseTyped } from './trigger-fields';
import './behavior.css';
import { ifConfirmed } from '../ui/confirm';

export interface Override {
  target: string;
  prop?: string;
  param?: string;
  value: unknown;
}

interface StateDef {
  name: string;
  overrides?: Override[];
}

/** A state transition timing (03 § 3.4); missing fields default to 0 ms, easeInOutCubic, 0 ms. */
export interface StateTiming {
  durationMs?: number;
  easing?: Easing;
  delayMs?: number;
}

export interface TransitionRule extends StateTiming {
  from: string;
  to: string;
}

export interface StateGroupDef {
  id: string;
  name: string;
  initial: string;
  states: StateDef[];
  auto?: { when: string; state: string }[];
  autoElse?: string;
  transition?: StateTiming;
  transitions?: TransitionRule[];
}

/** Editing commands of the States panel. */
export interface StatesActions {
  /** Opens the State map on this document's states (07 § 7.22). */
  openStateMap?(docId: string): void;
  addStateGroup(docId: string): void;
  renameStateGroup(docId: string, groupId: string, name: string): void;
  removeStateGroup(docId: string, groupId: string): void;
  moveStateGroup(docId: string, groupId: string, index: number): void;
  setGroupDuration(docId: string, groupId: string, durationMs: number | undefined): void;
  /**
   * Changes fields of the group's default transition (`durationMs`, `easing`, `delayMs`) and
   * keeps the others; `undefined` removes a field. One undo step.
   */
  setGroupTransition(
    docId: string,
    groupId: string,
    changes: Readonly<Record<string, unknown>>,
  ): void;
  /**
   * Sets the from → to rule that was `at` (null: a new rule) to `rule`, keeping its place;
   * `undefined` removes it. One undo step.
   */
  setTransitionRule(
    docId: string,
    groupId: string,
    at: { from: string; to: string } | null,
    rule: Readonly<Record<string, unknown>> | undefined,
  ): void;
  /** Moves a from → to rule to `index` (the first matching rule wins). */
  moveTransitionRule(docId: string, groupId: string, from: string, to: string, index: number): void;
  addState(docId: string, groupId: string): void;
  renameState(docId: string, groupId: string, from: string, to: string): void;
  removeState(docId: string, groupId: string, name: string): void;
  setInitialState(docId: string, groupId: string, name: string): void;
  /** `typing`: a rule's expression is being typed, so the keystrokes make one undo step. */
  setAutoRules(
    docId: string,
    groupId: string,
    rules: readonly { when: string; state: string }[],
    typing?: boolean,
  ): void;
  setAutoElse(docId: string, groupId: string, state: string | undefined): void;
  removeStateOverride(docId: string, groupId: string, state: string, override: Override): void;
  /**
   * Replaces the value of an existing override, e.g. the P1 `smoothMs` of a binding override
   * (02 § 2.3). One undo step.
   */
  setStateOverrideValue?(
    docId: string,
    groupId: string,
    state: string,
    override: Override,
    value: unknown,
  ): void;
  /** Creates a doc-level stateEntered/stateExited trigger and shows it (07 § 7.5). */
  addStateTrigger(
    docId: string,
    group: string,
    state: string,
    on: 'stateEntered' | 'stateExited',
  ): void;
  exprServices(docId: string, event: string): ExprServices;
}

/** A short, readable form of a value for the override rows. */
export function formatValue(v: unknown): string {
  if (v === null || v === undefined) return String(v);
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (typeof v === 'object') {
    if ('$token' in v) return `◆ ${String((v as { $token: unknown }).$token)}`;
    if ('$t' in v) return `文 ${String((v as { $t: unknown }).$t)}`;
    if ('$bind' in v) return `ƒ ${String((v as { $bind: unknown }).$bind)}`;
  }
  return JSON.stringify(v);
}

function isBinding(v: unknown): v is Record<string, unknown> & { $bind: unknown } {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && '$bind' in v;
}

function isLiteral(v: unknown): boolean {
  return (
    typeof v !== 'object' ||
    v === null ||
    Array.isArray(v) ||
    !('$bind' in v || '$token' in v || '$t' in v)
  );
}

/**
 * P1 `smoothMs` of a binding override (02 § 2.3, 05 § 5.2: bindings in state overrides of props
 * are smoothed too). Committed on blur or Enter; empty or 0 removes it. The binding's other
 * fields are kept.
 */
function SmoothInput({
  label,
  binding,
  disabled,
  onChange,
}: {
  label: string;
  binding: Record<string, unknown>;
  disabled: boolean;
  onChange(value: Record<string, unknown>): void;
}) {
  const shown = typeof binding['smoothMs'] === 'number' ? String(binding['smoothMs']) : '';
  const [text, setText] = useState<string | null>(null);
  const commit = () => {
    const t = (text ?? shown).trim();
    setText(null);
    if (t === shown) return;
    const n = t === '' ? 0 : Number(t);
    if (!Number.isFinite(n) || n < 0) return;
    const next = { ...binding };
    if (n === 0) delete next['smoothMs'];
    else next['smoothMs'] = n;
    onChange(next);
  };
  return (
    <span className="override-smooth" title="Eases every change of this binding in Play (P1)">
      {' '}
      ~
      <input
        type="number"
        min={0}
        step={10}
        aria-label={label}
        placeholder="0"
        disabled={disabled}
        value={text ?? shown}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      />{' '}
      ms
    </span>
  );
}

/**
 * A literal override value, edited in place (07 § 7.5): click it, type a value (numbers,
 * `true`, JSON lists such as `[3.1, 1.45, 5]`, or text) and press Enter.
 */
function OverrideValue({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: unknown;
  disabled: boolean;
  onChange?: ((value: unknown) => void) | undefined;
}) {
  const [text, setText] = useState<string | null>(null);
  if (!onChange || disabled || !isLiteral(value)) return <code>{formatValue(value)}</code>;
  const shown = typeof value === 'string' ? value : JSON.stringify(value);
  if (text === null)
    return (
      <button
        type="button"
        className="link-btn override-value"
        title="Click to edit"
        aria-label={`Edit ${label}`}
        onClick={() => setText(shown)}
      >
        <code>{formatValue(value)}</code>
      </button>
    );
  const commit = () => {
    const t = text;
    setText(null);
    if (t === shown) return;
    // Text that does not parse as JSON stays text, so `#FF0000FF` and names need no quotes.
    const v = typeof value === 'string' ? t : parseTyped(t);
    onChange(v);
  };
  return (
    <input
      className="override-edit"
      autoFocus
      aria-label={label}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') setText(null);
      }}
    />
  );
}

export function stateGroupsOf(
  data: Readonly<Record<string, unknown>> | undefined,
): StateGroupDef[] {
  const groups = data?.stateGroups;
  return Array.isArray(groups) ? (groups as StateGroupDef[]) : [];
}

/** Inline rename field: Enter or blur commits, Esc cancels. */
function RenameInput({ value, onDone }: { value: string; onDone(v: string | null): void }) {
  return (
    <input
      className="rename"
      autoFocus
      defaultValue={value}
      onBlur={(e) => onDone(e.target.value.trim() === value ? null : e.target.value.trim())}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') onDone(null);
      }}
    />
  );
}

/** The changes that turn transition `from` into `to` (removed fields as `undefined`). */
function timingChanges(
  from: Readonly<Record<string, unknown>> | undefined,
  to: Readonly<Record<string, unknown>> | undefined,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(from ?? {}), ...Object.keys(to ?? {})])) out[k] = to?.[k];
  return out;
}

/**
 * While a transition preview runs (07 § 7.5): Esc, any click, a document edit, a new pin or
 * another document stops it. Closing the panel stops it too.
 */
function usePreviewStops(active: boolean, store: ProjectStore | null): void {
  useEffect(() => {
    if (!active) return;
    const stop = () => useStatePreview.getState().stop();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Only the preview stops: the selection and the pin stay.
      e.preventDefault();
      e.stopPropagation();
      stop();
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', stop, true);
    const offStore = store?.subscribe(stop);
    const offEditor = useEditor.subscribe((s, prev) => {
      if (s.pinned !== prev.pinned || s.activeDocId !== prev.activeDocId) stop();
    });
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', stop, true);
      offStore?.();
      offEditor();
    };
  }, [active, store]);
  useEffect(() => () => useStatePreview.getState().stop(), []);
}

/** Drag type of a state group being reordered (07 § 7.5). */
const GROUP_DRAG_TYPE = 'application/x-hmicraft-state-group';

export function StatesPanel({ actions }: { actions: StatesActions }) {
  const session = useEditor((s) => s.session);
  useEditor((s) => s.revision);
  const docId = useEditor((s) => s.activeDocId);
  const pin = useEditor((s) => (s.activeDocId ? s.pinned[s.activeDocId] : undefined));
  const preview = useStatePreview((s) => s.preview);
  const [renaming, setRenaming] = useState<string | null>(null);
  /** The group being dragged, and where it would go. */
  const [dragging, setDragging] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ id: string; after: boolean } | null>(null);
  const readOnly = session?.store.readOnly ?? true;
  usePreviewStops(preview !== null, session?.store ?? null);

  const doc = docId ? session?.store.getDoc(docId) : undefined;
  if (
    !docId ||
    !doc ||
    (doc.kind !== 'screen' && doc.kind !== 'component' && doc.kind !== 'scene3d')
  ) {
    return <p className="panel-empty">Open a screen, component or 3D scene to see its states.</p>;
  }
  const groups = stateGroupsOf(doc.data);
  const root = rootNode(doc);
  const nodeName = (id: string) => findNode(root, id)?.node.name ?? id;
  const setPin = (group: string, state: string) => {
    const same = pin?.group === group && pin.state === state;
    useEditor.getState().setPinned(docId, same ? null : { group, state });
  };
  /** Alt-click (07 § 7.5): animates the change from the pinned (or current) state to `to`. */
  const previewTo = (g: StateGroupDef, to: string) => {
    const from = pin?.group === g.name ? pin.state : null;
    // Unpinned, a manual group shows its initial state; an automatic one, what its rules pick.
    const shown = from ?? ((g.auto ?? []).length > 0 ? null : g.initial);
    if (to === shown) return;
    useStatePreview.getState().start(docId, g.name, from, to);
  };

  return (
    <div className="states-panel">
      <div className="panel-toolbar">
        <span className="muted">
          Lower groups win (drag to reorder). Click a state to pin and record; Alt-click to preview
          its transition.
        </span>
        <span className="spacer" />
        <button
          type="button"
          className="small-btn"
          title="Show this document's states as boxes and arrows"
          onClick={() => actions.openStateMap?.(docId)}
        >
          Map
        </button>
        <button
          type="button"
          className="small-btn"
          disabled={readOnly}
          onClick={() => actions.addStateGroup(docId)}
        >
          + Group
        </button>
      </div>
      {groups.length === 0 && <p className="panel-empty">This document has no state groups.</p>}
      {groups.map((g, gi) => {
        const pinnedHere = pin?.group === g.name ? pin.state : null;
        const isAuto = (g.auto ?? []).length > 0;
        const previewHere = preview?.docId === docId && preview.group === g.name ? preview : null;
        const dropHere = drop?.id === g.id ? (drop.after ? ' drop-after' : ' drop-before') : '';
        return (
          <section
            key={g.id}
            className={`state-group${dropHere}${dragging === g.id ? ' dragging' : ''}`}
            aria-label={`State group ${g.name}`}
            // Drag to reorder (07 § 7.5): dropping on the top or bottom half of a group puts the
            // dragged one before or after it, in one undo step.
            onDragOver={(e) => {
              if (dragging === null || readOnly) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              const r = e.currentTarget.getBoundingClientRect();
              const after = e.clientY > r.top + r.height / 2;
              if (drop?.id !== g.id || drop.after !== after) setDrop({ id: g.id, after });
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrop(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              const id = dragging;
              const where = drop;
              setDragging(null);
              setDrop(null);
              if (id === null || where === null || readOnly) return;
              actions.moveStateGroup(docId, id, where.after ? gi + 1 : gi);
            }}
          >
            <header>
              <span
                className="group-grip"
                draggable={!readOnly}
                aria-label={`Drag ${g.name} to reorder`}
                title="Drag to reorder (lower groups win)"
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData(GROUP_DRAG_TYPE, g.id);
                  setDragging(g.id);
                }}
                onDragEnd={() => {
                  setDragging(null);
                  setDrop(null);
                }}
              >
                ⠿
              </span>
              {renaming === g.id ? (
                <RenameInput
                  value={g.name}
                  onDone={(v) => {
                    setRenaming(null);
                    if (v) actions.renameStateGroup(docId, g.id, v);
                  }}
                />
              ) : (
                <strong
                  title="Double-click to rename"
                  onDoubleClick={() => !readOnly && setRenaming(g.id)}
                >
                  {g.name}
                </strong>
              )}
              {isAuto && <span className="muted"> auto</span>}
              <span className="spacer" />
              <button
                type="button"
                className="icon-btn"
                title="Higher priority (move up)"
                disabled={readOnly || gi === 0}
                onClick={() => actions.moveStateGroup(docId, g.id, gi - 1)}
              >
                ↑
              </button>
              <button
                type="button"
                className="icon-btn"
                title="Lower priority (move down)"
                disabled={readOnly || gi === groups.length - 1}
                // The index is an insertion point in the current list: after the next group.
                onClick={() => actions.moveStateGroup(docId, g.id, gi + 2)}
              >
                ↓
              </button>
              <button
                type="button"
                className="icon-btn"
                title="Delete group"
                disabled={readOnly}
                onClick={() => {
                  ifConfirmed(`Delete state group ${g.name}?`, () =>
                    actions.removeStateGroup(docId, g.id),
                  );
                }}
              >
                ✕
              </button>
            </header>
            <div className="group-transition">
              <span className="muted" title="Default transition for every change of this group">
                transition
              </span>
              <TransitionEditor
                label={`Transition of ${g.name}`}
                value={g.transition}
                fields={['durationMs', 'easing', 'delayMs']}
                defaultEasing="easeInOutCubic"
                defaultEasingLabel="Default (easeInOutCubic)"
                disabled={readOnly}
                onChange={(next) =>
                  actions.setGroupTransition(
                    docId,
                    g.id,
                    timingChanges(
                      g.transition as Readonly<Record<string, unknown>> | undefined,
                      next,
                    ),
                  )
                }
              />
            </div>
            <div className="state-chips" role="group" aria-label={`States of ${g.name}`}>
              {g.states.map((s) =>
                renaming === `${g.id}/${s.name}` ? (
                  <RenameInput
                    key={s.name}
                    value={s.name}
                    onDone={(v) => {
                      setRenaming(null);
                      if (v) actions.renameState(docId, g.id, s.name, v);
                    }}
                  />
                ) : (
                  <button
                    key={s.name}
                    type="button"
                    className={`state-chip${pinnedHere === s.name ? ' pinned' : ''}${
                      previewHere?.to === s.name ? ' previewing' : ''
                    }`}
                    aria-pressed={pinnedHere === s.name}
                    title={
                      pinnedHere === s.name
                        ? 'Pinned: click to unpin'
                        : 'Pin this state (Alt-click: preview the transition to it; double-click: rename)'
                    }
                    onClick={(e) => (e.altKey ? previewTo(g, s.name) : setPin(g.name, s.name))}
                    onKeyDown={(e) => {
                      // Alt+Enter previews from the keyboard.
                      if (e.altKey && e.key === 'Enter') {
                        e.preventDefault();
                        previewTo(g, s.name);
                      }
                    }}
                    onDoubleClick={() => !readOnly && setRenaming(`${g.id}/${s.name}`)}
                  >
                    {s.name}
                    {s.name === g.initial ? ' ★' : ''}
                  </button>
                ),
              )}
              <button
                type="button"
                className="icon-btn"
                title="Add state"
                disabled={readOnly}
                onClick={() => actions.addState(docId, g.id)}
              >
                +
              </button>
            </div>
            {previewHere !== null && (
              <div className="state-preview" role="status">
                ▶ Previewing {previewHere.from ?? (isAuto ? 'current' : g.initial)} →{' '}
                {previewHere.to}
                <span className="spacer" />
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => useStatePreview.getState().stop()}
                >
                  Stop
                </button>
              </div>
            )}
            {pinnedHere !== null && (
              <div className="state-actions">
                <button
                  type="button"
                  className="link-btn"
                  disabled={readOnly || pinnedHere === g.initial}
                  onClick={() => actions.setInitialState(docId, g.id, pinnedHere)}
                >
                  Set initial
                </button>
                <button
                  type="button"
                  className="link-btn"
                  disabled={readOnly}
                  onClick={() => actions.addStateTrigger(docId, g.name, pinnedHere, 'stateEntered')}
                >
                  On enter…
                </button>
                <button
                  type="button"
                  className="link-btn"
                  disabled={readOnly}
                  onClick={() => actions.addStateTrigger(docId, g.name, pinnedHere, 'stateExited')}
                >
                  On exit…
                </button>
                <button
                  type="button"
                  className="link-btn"
                  disabled={readOnly || g.states.length <= 1}
                  onClick={() => {
                    ifConfirmed(`Delete state ${pinnedHere}?`, () => {
                      useEditor.getState().setPinned(docId, null);
                      actions.removeState(docId, g.id, pinnedHere);
                    });
                  }}
                >
                  Delete
                </button>
              </div>
            )}
            {g.states.map((s) =>
              (s.overrides ?? []).length === 0 ? null : (
                <ul key={s.name} className="overrides" aria-label={`Overrides of ${s.name}`}>
                  {(s.overrides ?? []).map((o, i) => {
                    const what = `${nodeName(o.target)}.${o.prop ?? `param.${o.param ?? ''}`}`;
                    return (
                      <li key={i}>
                        <span className="muted">{s.name}:</span> {what} ={' '}
                        <OverrideValue
                          label={`${what} in ${s.name}`}
                          value={o.value}
                          disabled={readOnly}
                          onChange={
                            actions.setStateOverrideValue
                              ? (v) => actions.setStateOverrideValue?.(docId, g.id, s.name, o, v)
                              : undefined
                          }
                        />
                        {o.prop !== undefined &&
                          isBinding(o.value) &&
                          actions.setStateOverrideValue && (
                            <SmoothInput
                              label={`Smooth (ms) for ${nodeName(o.target)}.${o.prop} in ${s.name}`}
                              binding={o.value}
                              disabled={readOnly}
                              onChange={(value) =>
                                actions.setStateOverrideValue?.(docId, g.id, s.name, o, value)
                              }
                            />
                          )}
                        {!readOnly && (
                          <button
                            type="button"
                            className="link-btn"
                            title="Remove override"
                            onClick={() => actions.removeStateOverride(docId, g.id, s.name, o)}
                          >
                            ✕
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              ),
            )}
            <TransitionRules group={g} docId={docId} readOnly={readOnly} actions={actions} />
            <AutoRules group={g} docId={docId} readOnly={readOnly} actions={actions} />
          </section>
        );
      })}
    </div>
  );
}

/**
 * Specific transitions (03 § 3.4): `from` → `to` (state names or `*`) with their own duration,
 * easing and delay. The first matching rule wins, so rows can be reordered.
 */
function TransitionRules({
  group,
  docId,
  readOnly,
  actions,
}: {
  group: StateGroupDef;
  docId: string;
  readOnly: boolean;
  actions: StatesActions;
}) {
  const rules = group.transitions ?? [];
  const [open, setOpen] = useState(rules.length > 0);
  const names = group.states.map((s) => s.name);
  if (!open) {
    return (
      <button type="button" className="link-btn" disabled={readOnly} onClick={() => setOpen(true)}>
        Transitions from → to…
      </button>
    );
  }
  const taken = (from: string, to: string, except: number) =>
    rules.some((r, j) => j !== except && r.from === from && r.to === to);
  const addRule = () => {
    for (const from of ['*', ...names])
      for (const to of names)
        if (from !== to && !taken(from, to, -1)) {
          const base = group.transition ?? {};
          actions.setTransitionRule(docId, group.id, null, {
            from,
            to,
            durationMs: base.durationMs ?? 250,
            ...(base.easing !== undefined ? { easing: base.easing } : {}),
          });
          return;
        }
  };
  const pick = (
    r: TransitionRule,
    i: number,
    field: 'from' | 'to',
    label: string,
    options: readonly string[],
  ) => (
    <select
      aria-label={label}
      value={r[field]}
      disabled={readOnly}
      onChange={(e) => {
        const next = { ...r, [field]: e.target.value };
        if (taken(next.from, next.to, i)) return;
        actions.setTransitionRule(docId, group.id, { from: r.from, to: r.to }, next);
      }}
    >
      {!options.includes(r[field]) && <option value={r[field]}>{r[field]} (missing)</option>}
      {options.map((n) => (
        <option
          key={n}
          value={n}
          disabled={taken(field === 'from' ? n : r.from, field === 'to' ? n : r.to, i)}
        >
          {n === '*' ? '* (any)' : n}
        </option>
      ))}
    </select>
  );
  return (
    <div className="transition-rules" role="group" aria-label={`Transitions of ${group.name}`}>
      <span className="muted">From → to: the first matching rule replaces the default.</span>
      {rules.map((r, i) => {
        const name = `${r.from} → ${r.to}`;
        const { from, to, ...timing } = r;
        return (
          <div key={`${from}>${to}`} className="transition-rule">
            <div className="transition-rule-head">
              {pick(r, i, 'from', `From of rule ${i + 1}`, ['*', ...names])}
              <span>→</span>
              {pick(r, i, 'to', `To of rule ${i + 1}`, ['*', ...names])}
              <span className="spacer" />
              <button
                type="button"
                className="icon-btn"
                title="Move up (checked first)"
                aria-label={`Move ${name} up`}
                disabled={readOnly || i === 0}
                onClick={() => actions.moveTransitionRule(docId, group.id, from, to, i - 1)}
              >
                ↑
              </button>
              <button
                type="button"
                className="icon-btn"
                title="Move down"
                aria-label={`Move ${name} down`}
                disabled={readOnly || i === rules.length - 1}
                onClick={() => actions.moveTransitionRule(docId, group.id, from, to, i + 2)}
              >
                ↓
              </button>
              <button
                type="button"
                className="icon-btn"
                title="Remove rule"
                aria-label={`Remove ${name}`}
                disabled={readOnly}
                onClick={() => actions.setTransitionRule(docId, group.id, { from, to }, undefined)}
              >
                ✕
              </button>
            </div>
            <TransitionEditor
              label={`Transition ${name}`}
              value={timing}
              fields={['durationMs', 'easing', 'delayMs']}
              defaultEasing="easeInOutCubic"
              defaultEasingLabel="Default (easeInOutCubic)"
              disabled={readOnly}
              onChange={(next) =>
                actions.setTransitionRule(
                  docId,
                  group.id,
                  { from, to },
                  { from, to, ...(next ?? {}) },
                )
              }
            />
          </div>
        );
      })}
      <button type="button" className="link-btn" disabled={readOnly} onClick={addRule}>
        + Transition
      </button>
    </div>
  );
}

/** Automatic group rules (03 § 3.4): first truthy `when` wins, else `autoElse`. */
function AutoRules({
  group,
  docId,
  readOnly,
  actions,
}: {
  group: StateGroupDef;
  docId: string;
  readOnly: boolean;
  actions: StatesActions;
}) {
  const [open, setOpen] = useState((group.auto ?? []).length > 0);
  const rules = group.auto ?? [];
  const services = actions.exprServices(docId, '');
  if (!open) {
    return (
      <button type="button" className="link-btn" disabled={readOnly} onClick={() => setOpen(true)}>
        Automatic rules…
      </button>
    );
  }
  const set = (next: { when: string; state: string }[], typing = false) =>
    actions.setAutoRules(docId, group.id, next, typing);
  const swap = (i: number, j: number) => {
    const next = [...rules];
    [next[i], next[j]] = [next[j]!, next[i]!];
    set(next);
  };
  return (
    <div className="auto-rules" role="group" aria-label={`Automatic rules of ${group.name}`}>
      <span className="muted">Automatic: the first true rule picks the state.</span>
      {rules.map((r, i) => (
        <div key={i} className="auto-rule">
          <ExprInput
            value={r.when}
            services={services}
            disabled={readOnly}
            ariaLabel="Rule condition"
            onChange={(v) =>
              set(
                rules.map((x, j) => (j === i ? { ...x, when: v } : x)),
                true,
              )
            }
          />
          <span>→</span>
          <select
            value={r.state}
            disabled={readOnly}
            aria-label="Rule state"
            onChange={(e) =>
              set(rules.map((x, j) => (j === i ? { ...x, state: e.target.value } : x)))
            }
          >
            {group.states.map((s) => (
              <option key={s.name}>{s.name}</option>
            ))}
          </select>
          <button
            type="button"
            className="icon-btn"
            title="Move up (checked earlier)"
            aria-label={`Move rule ${i + 1} up`}
            disabled={readOnly || i === 0}
            onClick={() => swap(i, i - 1)}
          >
            ↑
          </button>
          <button
            type="button"
            className="icon-btn"
            title="Move down"
            aria-label={`Move rule ${i + 1} down`}
            disabled={readOnly || i === rules.length - 1}
            onClick={() => swap(i, i + 1)}
          >
            ↓
          </button>
          <button
            type="button"
            className="icon-btn"
            title="Remove rule"
            aria-label={`Remove rule ${i + 1}`}
            disabled={readOnly}
            onClick={() => set(rules.filter((_, j) => j !== i))}
          >
            ✕
          </button>
        </div>
      ))}
      <div className="auto-rule">
        <button
          type="button"
          className="link-btn"
          disabled={readOnly}
          onClick={() =>
            set([...rules, { when: 'true', state: group.states[0]?.name ?? group.initial }])
          }
        >
          + Rule
        </button>
        {rules.length > 0 && (
          <label>
            else{' '}
            <select
              value={group.autoElse ?? ''}
              disabled={readOnly}
              aria-label="Otherwise"
              onChange={(e) => actions.setAutoElse(docId, group.id, e.target.value || undefined)}
            >
              <option value="">{group.initial} (initial)</option>
              {group.states.map((s) => (
                <option key={s.name}>{s.name}</option>
              ))}
            </select>
          </label>
        )}
      </div>
    </div>
  );
}
