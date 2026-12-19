/**
 * Triggers panel (07 § 7.7): the triggers of the selected node, or of the document when nothing
 * is selected (or with the Document toggle). Each trigger card has the event, its filters, an
 * optional condition, Bubble, and the action list; actions can be added from a grouped menu,
 * reordered, disabled, duplicated and removed. Every edit replaces the `triggers` array through
 * one undoable command.
 *
 * Action arguments are forms (no JSON): targets reach into instances and viewports
 * (`viewport/car`, 03 § 3.3), groups, states, animations and clips come from the target's
 * document or model, params and event args from their declarations, transitions use the easing
 * editor, and arguments the schema lets be tokens, translated strings or bindings have the
 * value-kind badge (07 § 7.6).
 */
import { Fragment, useState, type ReactElement } from 'react';

import type { Doc } from '@hmicraft/model';
import { getNodeProps, getPropDef } from '@hmicraft/schema';

import { findNode, rootNode } from '../project/nodes';
import { ExprInput, type ExprServices } from '../ui/ExprInput';
import type { ValueKindSources } from '../ui/value-kind';
import { docView, useEditor } from '../state/editor-store';
import { usePickTarget } from '../state/pick-target';
import {
  BackdropField,
  DeclaredValuesForm,
  DynField,
  FromField,
  PositionField,
  TargetField,
  TransitionEditor,
  argSources,
} from './trigger-fields';
import {
  acceptsTarget,
  animationsOf,
  docName,
  eventsOf,
  groupsOf,
  paramsOf,
  resolveTarget,
  targetDoc,
  targetOptions,
  type TargetOption,
} from './trigger-targets';
import {
  ACTION_DEFS,
  ACTION_GROUPS,
  actionDef,
  docEvents,
  filtersFor,
  newAction,
  nodeEvents,
  POINTER_EVENTS,
  raisesPointerEvents,
  summarizeAction,
  type ActionData,
  type ArgDef,
  type DynKind,
  type Trigger,
} from './triggers-schema';

export interface TriggerSources {
  screens: readonly { id: string; name: string }[];
  components: readonly { id: string; name: string }[];
  themes: readonly string[];
  locales: readonly string[];
  dataPaths: readonly string[];
}

export interface TriggersActions {
  triggerSources(): TriggerSources;
  /** Custom events declared by a component (for instance/repeater triggers). */
  componentEvents(componentId: string): string[];
  /** Events that can reach a trigger on the node (or document), from the model (03 § 3.1). */
  triggerEvents?(docId: string, nodeId: string | null): string[];
  /** Autocomplete and checking for expressions of a trigger with event `event` (06 § 6.8). */
  exprServices(docId: string, event: string): ExprServices;
  /** Replaces the triggers of a node (or the document when `nodeId` is null). */
  setTriggers(
    docId: string,
    nodeId: string | null,
    triggers: readonly Trigger[],
    label: string,
    coalesceKey?: string,
  ): void;
  /** Tokens and string keys for the value-kind badge of action arguments (07 § 7.6). */
  valueKindSources?(): ValueKindSources;
  /**
   * Clip names of the model a node path reaches, from its glTF stats (07 § 7.7); null when
   * unknown (not a model, or no stats).
   */
  clipsAt?(docId: string, path: string): readonly string[] | null;
}

/** Context the argument editors need. */
interface Ctx {
  sources: TriggerSources;
  doc: Doc;
  getDoc(id: string): Doc | undefined;
  /** Every node path an action can target, into instances and viewports. */
  targets: readonly TargetOption[];
  /** Custom events this document declares (for `emit`). */
  events: readonly string[];
  readOnly: boolean;
  key: string;
  /** Expression services of the current trigger (set per trigger card). */
  services: ExprServices | null;
  servicesFor(event: string): ExprServices;
  /** Value-kind sources of the current trigger (bindings see its `event`). */
  vk: ValueKindSources;
  baseVk: ValueKindSources | undefined;
  clipsAt(path: string): readonly string[] | null;
}

const replaceAt = <T,>(list: readonly T[], i: number, v: T): T[] =>
  list.map((x, j) => (j === i ? v : x));
const removeAt = <T,>(list: readonly T[], i: number): T[] => list.filter((_, j) => j !== i);
const move = <T,>(list: readonly T[], i: number, d: number): T[] => {
  const j = i + d;
  if (j < 0 || j >= list.length) return [...list];
  const out = [...list];
  [out[i], out[j]] = [out[j]!, out[i]!];
  return out;
};

export function TriggersPanel({ actions }: { actions: TriggersActions }) {
  const session = useEditor((s) => s.session);
  useEditor((s) => s.revision);
  const docId = useEditor((s) => s.activeDocId);
  const selection = useEditor((s) => docView(s, s.activeDocId).selection);
  const [docMode, setDocMode] = useState(false);

  const doc = docId ? session?.store.getDoc(docId) : undefined;
  // 07 § 7.14: triggers work in 3D scenes as in 2D documents (P1 picking: pointer events on
  // models and the 3D groups above them).
  if (
    !docId ||
    !doc ||
    !session ||
    (doc.kind !== 'screen' && doc.kind !== 'component' && doc.kind !== 'scene3d')
  ) {
    return <p className="panel-empty">Open a screen, component or scene to edit its triggers.</p>;
  }
  const root = rootNode(doc);
  const node =
    !docMode && selection.length === 1 ? (findNode(root, selection[0]!)?.node ?? null) : null;
  const nodeId = node && node.id !== root?.id ? node.id : null;
  const target = nodeId ? node : null;
  const triggers: readonly Trigger[] = target
    ? ((target.triggers as Trigger[] | undefined) ?? [])
    : ((doc.data.triggers as Trigger[] | undefined) ?? []);

  const custom = (() => {
    if (!target) return [];
    const src =
      target.type === 'instance'
        ? target.component
        : target.type === 'repeater'
          ? target.template
          : null;
    return typeof src === 'string' ? actions.componentEvents(src) : [];
  })();
  // Prefer the model's list (the events that can actually reach this trigger, as validation
  // checks them); fall back to the static list.
  const reachable = actions.triggerEvents?.(docId, nodeId) ?? null;
  const listed =
    reachable && reachable.length > 0
      ? reachable
      : target
        ? nodeEvents(target, custom)
        : docEvents(doc.kind);
  // Cameras and lights are never hit: no pointer events (05 § 5.7.1).
  const events =
    target !== null && !raisesPointerEvents(target)
      ? listed.filter((e) => !(POINTER_EVENTS as readonly string[]).includes(e))
      : listed;
  const store = session.store;
  const getDoc = (id: string) => store.getDoc(id);
  const baseVk = actions.valueKindSources?.();
  const ctx: Ctx = {
    sources: actions.triggerSources(),
    doc,
    getDoc,
    targets: targetOptions(getDoc, doc),
    events: eventsOf(doc).map((e) => e.name),
    readOnly: store.readOnly,
    key: `${docId}:${nodeId ?? 'doc'}`,
    services: null,
    servicesFor: (event) => actions.exprServices(docId, event),
    vk: argSources(baseVk, null),
    baseVk,
    clipsAt: (path) => actions.clipsAt?.(docId, path) ?? null,
  };
  const commit = (next: readonly Trigger[], label: string, coalesce?: string) =>
    actions.setTriggers(
      docId,
      nodeId,
      next,
      label,
      coalesce ? `${ctx.key}:${coalesce}` : undefined,
    );

  return (
    <div className="triggers-panel">
      <div className="panel-toolbar">
        <strong>{target ? target.name : 'Document'}</strong>
        <span className="spacer" />
        <label title="Show the document's triggers whatever is selected">
          <input type="checkbox" checked={docMode} onChange={(e) => setDocMode(e.target.checked)} />{' '}
          Document
        </label>
        <button
          type="button"
          className="small-btn"
          disabled={ctx.readOnly}
          onClick={() => commit([...triggers, { on: events[0] ?? 'click', do: [] }], 'Add trigger')}
        >
          + Trigger
        </button>
      </div>
      {triggers.length === 0 && (
        <p className="panel-empty">
          No triggers. {target ? 'Add one to react to this node.' : 'Add one for document events.'}
        </p>
      )}
      {triggers.map((t, i) => (
        <TriggerCard
          key={i}
          trigger={t}
          index={i}
          count={triggers.length}
          events={events}
          isNode={target !== null}
          ctx={ctx}
          onChange={(nt, label, key) =>
            commit(replaceAt(triggers, i, nt), label, key ? `${i}:${key}` : undefined)
          }
          onRemove={() => commit(removeAt(triggers, i), 'Remove trigger')}
          onMove={(d) => commit(move(triggers, i, d), 'Reorder triggers')}
        />
      ))}
    </div>
  );
}

function TriggerCard({
  trigger,
  index,
  count,
  events,
  isNode,
  ctx,
  onChange,
  onRemove,
  onMove,
}: {
  trigger: Trigger;
  index: number;
  count: number;
  events: readonly string[];
  isNode: boolean;
  ctx: Ctx;
  onChange(t: Trigger, label: string, coalesce?: string): void;
  onRemove(): void;
  onMove(d: number): void;
}) {
  const set = (
    patch: { [K in keyof Trigger]?: Trigger[K] | undefined },
    label: string,
    coalesce?: string,
  ) => {
    // Empty filters and conditions are removed rather than stored as "".
    const next: Record<string, unknown> = { ...trigger, ...patch };
    for (const [k, v] of Object.entries(patch)) if (v === undefined || v === '') delete next[k];
    onChange(next as unknown as Trigger, label, coalesce);
  };
  const options = events.includes(trigger.on) ? events : [trigger.on, ...events];
  // Expressions in this trigger see its event's payload as `event.*`.
  const services = ctx.servicesFor(trigger.on);
  const cardCtx: Ctx = { ...ctx, services, vk: argSources(ctx.baseVk, services) };
  const groups = groupsOf(ctx.doc);
  const animations = animationsOf(ctx.doc);
  return (
    <section className="trigger-card" aria-label={`Trigger ${index + 1}: ${trigger.on}`}>
      <header>
        <select
          aria-label="Event"
          value={trigger.on}
          disabled={ctx.readOnly}
          onChange={(e) => {
            // Filters belong to the old event; drop them.
            const next: Trigger = { on: e.target.value, do: trigger.do };
            if (trigger.when) next.when = trigger.when;
            if (trigger.bubble) next.bubble = trigger.bubble;
            onChange(next, 'Change trigger event');
          }}
        >
          {options.map((e) => (
            <option key={e}>{e}</option>
          ))}
        </select>
        <span className="spacer" />
        <button
          type="button"
          className="icon-btn"
          title="Move up"
          disabled={ctx.readOnly || index === 0}
          onClick={() => onMove(-1)}
        >
          ↑
        </button>
        <button
          type="button"
          className="icon-btn"
          title="Move down"
          disabled={ctx.readOnly || index === count - 1}
          onClick={() => onMove(1)}
        >
          ↓
        </button>
        <button
          type="button"
          className="icon-btn"
          title="Remove trigger"
          disabled={ctx.readOnly}
          onClick={onRemove}
        >
          ✕
        </button>
      </header>
      {filtersFor(trigger.on).map((f) => (
        <label key={f} className="trigger-field">
          <span>{f}</span>
          {f === 'group' ? (
            <select
              value={trigger.group ?? ''}
              disabled={ctx.readOnly}
              onChange={(e) => set({ group: e.target.value }, 'Change trigger filter')}
            >
              <option value="">any</option>
              {groups.map((g) => (
                <option key={g.name}>{g.name}</option>
              ))}
            </select>
          ) : f === 'animation' ? (
            <select
              value={trigger.animation ?? ''}
              disabled={ctx.readOnly}
              onChange={(e) => set({ animation: e.target.value }, 'Change trigger filter')}
            >
              <option value="">any</option>
              {typeof trigger.animation === 'string' &&
                trigger.animation !== '' &&
                !animations.includes(trigger.animation) && (
                  <option value={trigger.animation}>{trigger.animation} (missing)</option>
                )}
              {animations.map((a) => (
                <option key={a}>{a}</option>
              ))}
            </select>
          ) : f === 'state' ? (
            <select
              value={trigger.state ?? ''}
              disabled={ctx.readOnly}
              onChange={(e) => set({ state: e.target.value }, 'Change trigger filter')}
            >
              <option value="">any</option>
              {(groups.find((g) => g.name === trigger.group)?.states ?? []).map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          ) : (
            <input
              value={(trigger[f] as string | undefined) ?? ''}
              disabled={ctx.readOnly}
              list={f === 'path' ? 'hmc-data-paths' : undefined}
              placeholder={f === 'key' ? 'e.g. Escape' : f === 'path' ? 'data.…' : ''}
              onChange={(e) => set({ [f]: e.target.value }, 'Change trigger filter', f)}
            />
          )}
        </label>
      ))}
      <label className="trigger-field">
        <span>if</span>
        <ExprInput
          value={trigger.when ?? ''}
          services={cardCtx.services}
          disabled={ctx.readOnly}
          placeholder="condition (optional)"
          ariaLabel="Condition"
          onChange={(v) => set({ when: v }, 'Change trigger condition', 'when')}
        />
      </label>
      {isNode && (
        <label className="trigger-field">
          <span />
          <span>
            <input
              type="checkbox"
              checked={trigger.bubble === true}
              disabled={ctx.readOnly}
              onChange={(e) => set({ bubble: e.target.checked || undefined }, 'Change bubbling')}
            />{' '}
            Bubble to ancestors
          </span>
        </label>
      )}
      <ActionList
        list={trigger.do}
        ctx={cardCtx}
        path="do"
        onChange={(list, label, key) => onChange({ ...trigger, do: list }, label, key)}
      />
      <datalist id="hmc-data-paths">
        {ctx.sources.dataPaths.map((p) => (
          <option key={p} value={p} />
        ))}
      </datalist>
    </section>
  );
}

function ActionList({
  list,
  ctx,
  path,
  onChange,
}: {
  list: readonly ActionData[];
  ctx: Ctx;
  path: string;
  onChange(list: ActionData[], label: string, coalesce?: string): void;
}) {
  return (
    <div className="action-list">
      {list.map((a, i) => (
        <ActionCard
          key={i}
          action={a}
          first={i === 0}
          last={i === list.length - 1}
          ctx={ctx}
          path={`${path}/${i}`}
          onChange={(na, label, key) => onChange(replaceAt(list, i, na), label, key)}
          onRemove={() => onChange(removeAt(list, i), 'Remove action')}
          onDuplicate={() =>
            onChange(
              [...list.slice(0, i + 1), structuredClone(a), ...list.slice(i + 1)],
              'Duplicate action',
            )
          }
          onMove={(d) => onChange(move(list, i, d), 'Reorder actions')}
        />
      ))}
      <select
        className="add-action"
        aria-label="Add action"
        value=""
        disabled={ctx.readOnly}
        onChange={(e) => {
          if (e.target.value) onChange([...list, newAction(e.target.value)], 'Add action');
        }}
      >
        <option value="">+ Add action…</option>
        {ACTION_GROUPS.map((g) => (
          <optgroup key={g} label={g}>
            {ACTION_DEFS.filter((d) => d.group === g).map((d) => (
              <option key={d.name} value={d.name}>
                {d.label}
                {d.priority ? ` (${d.priority})` : ''}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </div>
  );
}

function ActionCard({
  action,
  first,
  last,
  ctx,
  path,
  onChange,
  onRemove,
  onDuplicate,
  onMove,
}: {
  action: ActionData;
  first: boolean;
  last: boolean;
  ctx: Ctx;
  path: string;
  onChange(a: ActionData, label: string, coalesce?: string): void;
  onRemove(): void;
  onDuplicate(): void;
  onMove(d: number): void;
}) {
  const [open, setOpen] = useState(true);
  const def = actionDef(action.action);
  const setArg = (name: string, value: unknown, coalesce?: boolean) => {
    const next: ActionData = { ...action };
    if (value === undefined || value === '') delete next[name];
    else next[name] = value;
    // A new target changes which groups, states, animations and clips exist: drop the old ones.
    if (name === 'target' && value !== action['target']) {
      for (const dep of ['group', 'state', 'animation', 'clip'])
        if (def?.args.some((a) => a.name === dep && !a.required)) delete next[dep];
        else if (def?.args.some((a) => a.name === dep) && dep in next) next[dep] = '';
    }
    if (name === 'group' && value !== action['group'] && 'state' in next) next['state'] = '';
    onChange(next, `Change ${action.action}`, coalesce ? `${path}/${name}` : undefined);
  };
  return (
    <div className={`action-card${action.disabled ? ' disabled' : ''}`}>
      <div className="action-head">
        <button
          type="button"
          className="twisty"
          aria-label={open ? 'Collapse' : 'Expand'}
          onClick={() => setOpen(!open)}
        >
          {open ? '▾' : '▸'}
        </button>
        <strong>{def?.label ?? action.action}</strong>
        <span className="muted action-summary">{summarizeAction(action)}</span>
        <span className="spacer" />
        <input
          type="checkbox"
          title={action.disabled ? 'Enable' : 'Disable (skipped at runtime)'}
          aria-label="Enabled"
          checked={!action.disabled}
          disabled={ctx.readOnly}
          onChange={(e) => setArg('disabled', e.target.checked ? undefined : true)}
        />
        <button
          type="button"
          className="icon-btn"
          title="Move up"
          disabled={ctx.readOnly || first}
          onClick={() => onMove(-1)}
        >
          ↑
        </button>
        <button
          type="button"
          className="icon-btn"
          title="Move down"
          disabled={ctx.readOnly || last}
          onClick={() => onMove(1)}
        >
          ↓
        </button>
        <button
          type="button"
          className="icon-btn"
          title="Duplicate"
          disabled={ctx.readOnly}
          onClick={onDuplicate}
        >
          ⧉
        </button>
        <button
          type="button"
          className="icon-btn"
          title="Remove"
          disabled={ctx.readOnly}
          onClick={onRemove}
        >
          ✕
        </button>
      </div>
      {open && (
        <div
          className="action-args"
          role="group"
          aria-label={`${def?.label ?? action.action} arguments`}
        >
          {!def && <p className="muted">Unknown action "{action.action}".</p>}
          {(def?.args ?? []).map((arg) => (
            <Fragment key={arg.name}>
              {arg.kind === 'actions' ? (
                <div className="nested-actions">
                  <span className="arg-label">{arg.name}</span>
                  <ActionList
                    list={(action[arg.name] as ActionData[] | undefined) ?? []}
                    ctx={ctx}
                    path={`${path}/${arg.name}`}
                    onChange={(list, label, key) =>
                      onChange({ ...action, [arg.name]: list }, label, key)
                    }
                  />
                </div>
              ) : (
                <div className="trigger-field">
                  <span className="arg-label">
                    {arg.name}
                    {arg.required ? ' *' : ''}
                  </span>
                  <ArgField
                    arg={arg}
                    action={action}
                    ctx={ctx}
                    fieldKey={`${ctx.key}:${path}/${arg.name}`}
                    onChange={(v, coalesce) => setArg(arg.name, v, coalesce)}
                  />
                </div>
              )}
            </Fragment>
          ))}
        </div>
      )}
    </div>
  );
}

/** Literal text → JSON value where it parses (numbers, booleans, null), else the string. */
export function parseLiteral(text: string): unknown {
  const t = text.trim();
  if (t === '') return '';
  if (t === 'true') return true;
  if (t === 'false') return false;
  if (t === 'null') return null;
  if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
  return text;
}

/** The badge prop type for an argument that also takes tokens or bindings (03 § 3.3). */
const DYN_PROP_TYPE: Record<DynKind, string> = {
  number: 'number',
  string: 'name',
  boolean: 'boolean',
  bind: 'bindOnly',
};

/** The prop type of `target.prop`, to offer matching tokens for `setProperty.value`. */
function propTypeOf(ctx: Ctx, action: ActionData): string {
  const t = typeof action['target'] === 'string' ? action['target'] : '';
  const prop = typeof action['prop'] === 'string' ? action['prop'] : '';
  const node = t ? resolveTarget(ctx.getDoc, ctx.doc, t) : undefined;
  return (node && prop ? getPropDef(node.type, prop)?.type : undefined) ?? 'any';
}

function ArgField({
  arg,
  action,
  ctx,
  fieldKey,
  onChange,
}: {
  arg: ArgDef;
  action: ActionData;
  ctx: Ctx;
  /** Identifies this field (for the target eyedropper). */
  fieldKey: string;
  onChange(v: unknown, coalesce?: boolean): void;
}) {
  const picking = usePickTarget((s) => s.request?.key === fieldKey);
  const value = action[arg.name];
  const dis = ctx.readOnly;
  const label = arg.name;
  // The document whose groups and animations the action addresses (its `target`'s, 03 § 3.3).
  const owner = () => targetDoc(ctx.getDoc, ctx.doc, action['target']);
  const select = (opts: readonly { value: string; label: string }[], current = value) => (
    <select
      aria-label={label}
      value={typeof current === 'string' ? current : ''}
      disabled={dis}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">{arg.required ? 'choose…' : `(${arg.hint ?? 'default'})`}</option>
      {typeof current === 'string' && current !== '' && !opts.some((o) => o.value === current) && (
        <option value={current}>{current} (missing)</option>
      )}
      {opts.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
  // A literal control, wrapped in a value-kind field when the argument may be dynamic.
  const dyn = (literal: ReactElement, fallback: unknown = '') =>
    arg.dyn ? (
      <DynField
        label={label}
        value={value}
        propType={DYN_PROP_TYPE[arg.dyn]}
        fallback={fallback}
        sources={ctx.vk}
        services={ctx.services}
        disabled={dis}
        literal={literal}
        onChange={onChange}
      />
    ) : (
      literal
    );
  switch (arg.kind) {
    case 'node': {
      const filter = arg.targets ?? 'any';
      // The eyedropper picks on the 2D canvas (screens and components).
      const onPick =
        ctx.doc.kind === 'scene3d'
          ? undefined
          : () => {
              const pick = usePickTarget.getState();
              if (picking) return pick.cancel();
              pick.arm({
                key: fieldKey,
                docId: ctx.doc.id,
                accepts: (path) => {
                  const node = resolveTarget(ctx.getDoc, ctx.doc, path);
                  return node !== undefined && acceptsTarget(filter, node);
                },
                onPick: (path) => onChange(path),
              });
            };
      return (
        <TargetField
          label={label}
          value={value}
          options={ctx.targets}
          filter={filter}
          required={arg.required === true}
          hint={arg.hint}
          disabled={dis}
          picking={picking}
          onPick={onPick}
          onChange={(v) => onChange(v)}
        />
      );
    }
    case 'screen':
      return dyn(select(ctx.sources.screens.map((s) => ({ value: s.id, label: s.name }))));
    case 'component':
      return select(ctx.sources.components.map((s) => ({ value: s.id, label: s.name })));
    case 'theme':
      return dyn(select(ctx.sources.themes.map((t) => ({ value: t, label: t }))));
    case 'locale':
      return dyn(select(ctx.sources.locales.map((l) => ({ value: l, label: l }))));
    case 'group': {
      const doc = owner();
      if (!doc) return <span className="muted small">Choose an instance or viewport target</span>;
      return select(
        groupsOf(doc).map((g) => ({
          value: g.name,
          label: g.auto && action.action === 'setState' ? `${g.name} (automatic)` : g.name,
        })),
      );
    }
    case 'state': {
      const g = groupsOf(owner()).find((x) => x.name === action['group']);
      return dyn(select((g?.states ?? []).map((s) => ({ value: s, label: s }))));
    }
    case 'animation': {
      const doc = owner();
      return select(animationsOf(doc).map((a) => ({ value: a, label: a })));
    }
    case 'clip': {
      const target = typeof action['target'] === 'string' ? action['target'] : '';
      const clips = target ? ctx.clipsAt(target) : null;
      if (clips === null)
        return (
          <input
            aria-label={label}
            value={typeof value === 'string' ? value : ''}
            disabled={dis}
            placeholder={target ? 'clip name (the model has no clip list)' : 'choose a model first'}
            onChange={(e) => onChange(e.target.value, true)}
          />
        );
      return select(clips.map((c) => ({ value: c, label: c })));
    }
    case 'event':
      return select(ctx.events.map((e) => ({ value: e, label: e })));
    case 'host':
      return select([
        { value: 'root', label: 'root navigator' },
        ...ctx.targets
          .filter((n) => n.type === 'navigator')
          .map((n) => ({ value: n.path, label: n.label })),
      ]);
    case 'enum':
      return select((arg.options ?? []).map((o) => ({ value: o, label: o })));
    case 'flag':
      // P1 `await` (03 § 3.3): stored only when on; the hint says what the list waits for.
      return (
        <span className="arg-flag">
          <input
            type="checkbox"
            aria-label={arg.name}
            checked={value === true}
            disabled={dis}
            onChange={(e) => onChange(e.target.checked ? true : undefined)}
          />
          {arg.hint && <span className="muted small">{arg.hint}</span>}
        </span>
      );
    case 'boolean':
      return dyn(
        <select
          aria-label={label}
          value={value === true ? 'true' : value === false ? 'false' : ''}
          disabled={dis}
          onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value === 'true')}
        >
          <option value="">(default)</option>
          <option value="true">true</option>
          <option value="false">false</option>
        </select>,
        false,
      );
    case 'number':
      return dyn(
        <input
          type="number"
          aria-label={label}
          value={typeof value === 'number' ? value : ''}
          disabled={dis}
          onChange={(e) =>
            onChange(e.target.value === '' ? undefined : Number(e.target.value), true)
          }
        />,
        0,
      );
    case 'dataPath':
      return dyn(
        <input
          aria-label={label}
          list="hmc-data-paths"
          value={typeof value === 'string' ? value : ''}
          disabled={dis}
          placeholder="data.…"
          onChange={(e) => onChange(e.target.value, true)}
        />,
      );
    case 'prop': {
      const t = typeof action['target'] === 'string' ? action['target'] : '';
      const node = t ? resolveTarget(ctx.getDoc, ctx.doc, t) : undefined;
      const listId = `hmc-props-${node?.type ?? 'none'}`;
      return (
        <>
          <input
            aria-label={label}
            list={listId}
            value={typeof value === 'string' ? value : ''}
            disabled={dis}
            placeholder={node ? `a prop of ${node.type}` : 'choose a target first'}
            onChange={(e) => onChange(e.target.value, true)}
          />
          <datalist id={listId}>
            {(node ? getNodeProps(node.type) : []).map((p) => (
              <option key={p.name} value={p.name}>
                {p.type}
              </option>
            ))}
          </datalist>
        </>
      );
    }
    case 'expr':
      return (
        <ExprInput
          value={typeof value === 'string' ? value : ''}
          services={ctx.services}
          disabled={dis}
          ariaLabel={arg.name}
          onChange={(v) => onChange(v, true)}
        />
      );
    case 'value': {
      const propType = arg.valueType ?? propTypeOf(ctx, action);
      const text =
        value === undefined ? '' : typeof value === 'string' ? value : JSON.stringify(value);
      return (
        <DynField
          label={label}
          value={value}
          propType={propType}
          fallback={value === undefined ? '' : value}
          sources={ctx.vk}
          services={ctx.services}
          disabled={dis}
          literal={
            <input
              aria-label={label}
              value={text}
              disabled={dis}
              onChange={(e) =>
                onChange(
                  propType === 'text' || propType === 'string'
                    ? e.target.value
                    : parseLiteral(e.target.value),
                  true,
                )
              }
            />
          }
          onChange={onChange}
        />
      );
    }
    case 'from':
      return <FromField value={value} disabled={dis} onChange={(v) => onChange(v)} />;
    case 'params': {
      // navigate: the target screen's params; openOverlay: the component's (02 § 2.9).
      const ownerId = action.action === 'navigate' ? action['to'] : action['component'];
      const ownerDoc =
        typeof ownerId === 'string' && ownerId !== '' ? ctx.getDoc(ownerId) : undefined;
      return (
        <DeclaredValuesForm
          label="params"
          value={value}
          decls={ownerDoc ? paramsOf(ownerDoc) : null}
          owner={ownerDoc ? docName(ownerDoc) : 'it'}
          sources={ctx.vk}
          services={ctx.services}
          disabled={dis}
          onChange={(v, c) => onChange(v, c)}
        />
      );
    }
    case 'eventArgs': {
      const name = typeof action['event'] === 'string' ? action['event'] : '';
      const decl = eventsOf(ctx.doc).find((e) => e.name === name);
      return (
        <DeclaredValuesForm
          label="args"
          value={value}
          decls={decl ? decl.args : null}
          owner={`event ${name}`}
          sources={ctx.vk}
          services={ctx.services}
          disabled={dis}
          onChange={(v, c) => onChange(v, c)}
        />
      );
    }
    case 'pageTransition': {
      const to = typeof action['to'] === 'string' ? ctx.getDoc(action['to']) : undefined;
      return (
        <TransitionEditor
          label={label}
          value={value}
          fields={['kind', 'durationMs', 'easing', 'animations']}
          defaultEasingLabel="Project default"
          animationOptions={{ out: animationsOf(ctx.doc), in: animationsOf(to) }}
          disabled={dis}
          onChange={(v) => onChange(v)}
        />
      );
    }
    case 'propTransition':
      return (
        <TransitionEditor
          label={label}
          value={value}
          fields={['durationMs', 'easing']}
          defaultEasing="linear"
          defaultEasingLabel="Default (linear)"
          disabled={dis}
          onChange={(v) => onChange(v)}
        />
      );
    case 'position':
      return <PositionField value={value} disabled={dis} onChange={(v) => onChange(v)} />;
    case 'backdrop':
      return (
        <BackdropField
          value={value}
          colorTokens={ctx.vk.tokensFor('color').map((t) => t.name)}
          disabled={dis}
          onChange={(v) => onChange(v)}
        />
      );
    default:
      return (
        <input
          aria-label={label}
          value={typeof value === 'string' ? value : ''}
          disabled={dis}
          placeholder={arg.hint ?? ''}
          onChange={(e) => onChange(e.target.value, true)}
        />
      );
  }
}
