/**
 * Component section of the Inspector (07 § 7.13): the component's params (name, type, default)
 * and events. Renaming a param updates `param.<name>` reads and every instance (model command).
 * Each default has the editor of its type (02 § 2.2), the same fields the Inspector and the Data
 * panel use: numbers, a switch, enum values, colors, the paint editor, X/Y(/Z) fields, corner and
 * side fields, size modes, asset and document pickers, the list table and the object entries.
 * Each committed edit is one undo step.
 */
import type { Doc } from '@hmicraft/model';
import { Fragment, useState, type ReactNode } from 'react';

import { ASSET_KINDS, assetFileName, assetKind, kindInfo } from '../assets/asset-info';
import { requestImagePick } from '../assets/ImagePicker';
import { useEditor } from '../state/editor-store';
import {
  ColorField,
  FieldRow,
  NumberField,
  SizeField,
  TextField,
  type FieldProps,
} from '../ui/fields';
import { PaintField } from '../ui/PaintEditor';
import { SidesField } from '../ui/SidesField';
import type { ValueKindSources } from '../ui/value-kind';
import { DataListEditor } from './DataListEditor';
import { ObjectValueEditor } from './DataFieldForms';
import { isRecord } from './data-list';
import {
  DOC_REF_KINDS,
  NEW_ENUM_VALUES,
  PARAM_TYPES,
  VEC_AXES,
  parseEnumValues,
  sameValue,
  vecParts,
} from './param-types';
import './behavior.css';
import './data-panel.css';
import './inspector3d.css';
import { ifConfirmed } from '../ui/confirm';

export interface ComponentActions {
  addParam(docId: string, name: string, type: string): void;
  updateParamDefault(docId: string, name: string, value: unknown): void;
  removeParam(docId: string, name: string): void;
  renameParam(docId: string, from: string, to: string): void;
  addEvent(docId: string, name: string): void;
  removeEvent(docId: string, name: string): void;
  /**
   * Changes fields of a param declaration (`values`, `default`, …) in one undo step;
   * `undefined` removes a field.
   */
  updateParam?(docId: string, name: string, changes: Readonly<Record<string, unknown>>): void;
  /** Replaces a custom event's typed args (`{ name: { type, values? } }`, 02 § 2.9). */
  setEventArgs?(docId: string, name: string, args: Readonly<Record<string, unknown>>): void;
  /** Tokens, for the color tokens a paint default's gradient stops can use. */
  valueKindSources(): ValueKindSources;
}

const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** A declared event arg (common.schema.json `EventArgDecl`). */
interface ArgDecl {
  type?: string;
  values?: string[];
}

interface ParamDecl {
  type?: string;
  default?: unknown;
  values?: string[];
}

export function ComponentSection({
  docId,
  params,
  events,
  readOnly,
  actions,
  title = 'Component params',
}: {
  docId: string;
  params: Readonly<Record<string, ParamDecl>>;
  /** null: the document has no events (screens, 02 § 2.1), so the Events part is hidden. */
  events: readonly { name: string; args?: Readonly<Record<string, ArgDecl>> }[] | null;
  readOnly: boolean;
  actions: ComponentActions;
  title?: string;
}) {
  const [newParam, setNewParam] = useState('');
  const [newType, setNewType] = useState('text');
  const [newEvent, setNewEvent] = useState('');

  return (
    <section>
      <h3>{title}</h3>
      {/* Name, type and ✕ on one line; the default's editor (often wide) on the next. */}
      {Object.entries(params).map(([name, decl]) => (
        <Fragment key={name}>
          <div className="param-row">
            <input
              className="token-name"
              defaultValue={name}
              key={name}
              aria-label="Param name"
              disabled={readOnly}
              onBlur={(e) => {
                const v = e.target.value.trim();
                if (v !== name && NAME_RE.test(v) && !(v in params))
                  actions.renameParam(docId, name, v);
                else e.target.value = name;
              }}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            />
            <span className="muted param-type">{decl.type}</span>
            <button
              type="button"
              className="secondary small-btn"
              disabled={readOnly}
              title="Remove param"
              onClick={() =>
                ifConfirmed(`Remove the param ${name}?`, () => actions.removeParam(docId, name))
              }
            >
              ✕
            </button>
          </div>
          <div className="param-default-block">
            <ParamDefaultField
              name={name}
              decl={decl}
              disabled={readOnly}
              actions={actions}
              onChange={(v) => actions.updateParamDefault(docId, name, v)}
            />
          </div>
        </Fragment>
      ))}
      {Object.entries(params)
        .filter(([, decl]) => decl.type === 'enum')
        .map(([name, decl]) => (
          <EnumValuesRow
            key={`${name}:${(decl.values ?? []).join(',')}`}
            label={`Values of ${name}`}
            values={decl.values ?? []}
            disabled={readOnly || !actions.updateParam}
            onChange={(values) => {
              // The default must stay one of the values.
              const keep = typeof decl.default === 'string' && values.includes(decl.default);
              actions.updateParam?.(docId, name, {
                values,
                ...(keep ? {} : { default: values[0] }),
              });
            }}
          />
        ))}
      <div className="param-add">
        <input
          placeholder="newParam"
          value={newParam}
          onChange={(e) => setNewParam(e.target.value)}
          aria-label="New param name"
          disabled={readOnly}
        />
        <select
          value={newType}
          onChange={(e) => setNewType(e.target.value)}
          aria-label="New param type"
          disabled={readOnly}
        >
          {PARAM_TYPES.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        <button
          type="button"
          disabled={readOnly || !NAME_RE.test(newParam) || newParam in params}
          onClick={() => {
            actions.addParam(docId, newParam, newType);
            setNewParam('');
          }}
        >
          Add param
        </button>
      </div>
      {events !== null && <h3>Events</h3>}
      {events?.map((e) => (
        <div key={e.name}>
          <div className="param-row">
            <span className="token-name">{e.name}</span>
            <button
              type="button"
              className="secondary small-btn"
              disabled={readOnly}
              title="Remove event"
              onClick={() => actions.removeEvent(docId, e.name)}
            >
              ✕
            </button>
          </div>
          <EventArgsEditor
            event={e.name}
            args={e.args ?? {}}
            disabled={readOnly || !actions.setEventArgs}
            onChange={(args) => actions.setEventArgs?.(docId, e.name, args)}
          />
        </div>
      ))}
      {events !== null && (
        <div className="param-add">
          <input
            placeholder="eventName"
            value={newEvent}
            onChange={(e) => setNewEvent(e.target.value)}
            aria-label="New event name"
            disabled={readOnly}
          />
          <button
            type="button"
            disabled={
              readOnly || !NAME_RE.test(newEvent) || events.some((e) => e.name === newEvent)
            }
            onClick={() => {
              actions.addEvent(docId, newEvent);
              setNewEvent('');
            }}
          >
            Add event
          </button>
        </div>
      )}
    </section>
  );
}

/**
 * A value while a gesture runs (scrubbing a number, dragging a color or a gradient): the field
 * shows the intermediate values, and only the committed one is written (one undo step).
 */
function useDraft(
  value: unknown,
  commit: (v: unknown) => void,
): [unknown, (v: unknown, final: boolean) => void] {
  const [draft, setDraft] = useState<{ v: unknown } | null>(null);
  const shown = draft === null ? value : draft.v;
  const change = (v: unknown, final: boolean) => {
    if (!final) {
      setDraft({ v });
      return;
    }
    setDraft(null);
    if (!sameValue(v, value)) commit(v);
  };
  return [shown, change];
}

/** A field label and control, like `FieldRow` but not a `<label>` (it holds two controls). */
function FieldBox({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="field">
      <span className="field-label">{label}</span>
      <span className="field-control">{children}</span>
    </div>
  );
}

/**
 * The default of a param, by declared type (02 § 2.2): numbers, a switch, enum values from a
 * list, a color, the paint editor (solid and gradients), X/Y(/Z) fields for vectors, corner and
 * side fields, a size with its mode, asset and document pickers, the list table (a dialog) and
 * object entries. Text and string params, and values the editors cannot show (e.g. a binding),
 * are text.
 */
function ParamDefaultField({
  name,
  decl,
  disabled,
  actions,
  onChange,
}: {
  name: string;
  decl: ParamDecl;
  disabled: boolean;
  actions: ComponentActions;
  onChange(v: unknown): void;
}) {
  const type = decl.type ?? 'string';
  const [value, change] = useDraft(decl.default, onChange);
  const label = 'default';
  switch (type) {
    case 'number':
    case 'integer':
      return (
        <NumberField
          label={label}
          value={typeof value === 'number' ? value : 0}
          digits={type === 'integer' ? 0 : 2}
          disabled={disabled}
          onChange={(n, final) => change(type === 'integer' ? Math.round(n) : n, final)}
        />
      );
    case 'boolean':
      return (
        <FieldRow label={label}>
          <input
            type="checkbox"
            aria-label={`${name} default`}
            checked={value === true}
            disabled={disabled}
            onChange={(e) => change(e.target.checked, true)}
          />
        </FieldRow>
      );
    case 'enum': {
      const values = decl.values ?? [];
      const v = typeof value === 'string' ? value : '';
      return (
        <FieldRow label={label}>
          <select
            aria-label={`${name} default`}
            value={v}
            disabled={disabled}
            onChange={(e) => change(e.target.value, true)}
          >
            {!values.includes(v) && (
              <option value={v}>{v === '' ? '(none)' : `${v} (invalid)`}</option>
            )}
            {values.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </FieldRow>
      );
    }
    case 'color':
      if (typeof value !== 'string' && value !== undefined) break;
      return (
        <ColorField
          label={label}
          value={typeof value === 'string' ? value : '#FFFFFFFF'}
          disabled={disabled}
          onChange={change}
        />
      );
    case 'paint':
      return (
        <div role="group" aria-label={`${name} default`}>
          <PaintField
            label={label}
            value={value ?? '#FFFFFFFF'}
            disabled={disabled}
            colorTokens={actions.valueKindSources().tokensFor('color')}
            onChange={change}
          />
        </div>
      );
    case 'vec2':
    case 'vec3':
      return (
        <VecField
          name={name}
          label={label}
          parts={vecParts(value, type === 'vec2' ? 2 : 3)}
          disabled={disabled}
          onChange={change}
        />
      );
    case 'corners':
    case 'insets':
      return (
        <div role="group" aria-label={`${name} default`}>
          <SidesField
            label={label}
            kind={type}
            value={value ?? 0}
            disabled={disabled}
            onChange={change}
          />
        </div>
      );
    case 'size':
      if (value !== undefined && typeof value !== 'number' && value !== 'hug' && value !== 'fill')
        break;
      return (
        <div role="group" aria-label={`${name} default`}>
          <SizeField
            label={label}
            value={(value ?? 100) as Parameters<typeof SizeField>[0]['value']}
            disabled={disabled}
            onChange={change}
          />
        </div>
      );
    case 'assetRef':
      return (
        <AssetRefField
          name={name}
          label={label}
          value={value}
          disabled={disabled}
          onChange={change}
        />
      );
    case 'docRef':
      return (
        <DocRefField
          name={name}
          label={label}
          value={value}
          disabled={disabled}
          onChange={change}
        />
      );
    case 'list':
      return (
        <ListDefaultField
          name={name}
          label={label}
          value={value}
          disabled={disabled}
          onChange={change}
        />
      );
    case 'object':
      if (value !== undefined && !isRecord(value)) break;
      return (
        <div>
          <ObjectValueEditor
            label={`${name} default`}
            value={isRecord(value) ? value : {}}
            disabled={disabled}
            onCommit={(v) => change(v, true)}
          />
        </div>
      );
    default:
      break;
  }
  // Text and string params; any other value as JSON (e.g. a binding typed by hand).
  const text = type === 'text' || type === 'string';
  return (
    <TextField
      label={label}
      value={
        typeof value === 'string'
          ? value
          : value === undefined || value === null
            ? ''
            : JSON.stringify(value)
      }
      disabled={disabled}
      title={text ? undefined : 'JSON'}
      onChange={(s) => {
        if (text) return change(s, true);
        try {
          change(JSON.parse(s) as unknown, true);
        } catch {
          change(s, true);
        }
      }}
    />
  );
}

/** X, Y (and Z) of a `vec2`/`vec3` default (02 § 2.2), like the Inspector's vector fields. */
function VecField({
  name,
  label,
  parts,
  disabled,
  onChange,
}: {
  name: string;
  label: string;
  parts: readonly number[];
  disabled: boolean;
  onChange(v: number[], final: boolean): void;
}) {
  return (
    <div className="field vec3-field" role="group" aria-label={`${name} default`}>
      <span className="field-label">{label}</span>
      <span className="vec3-parts">
        {parts.map((p, i) => (
          <NumberField
            key={VEC_AXES[i]}
            label={VEC_AXES[i]!}
            title={`${name} default ${VEC_AXES[i]!}`}
            value={p}
            digits={3}
            disabled={disabled}
            onChange={(n, final) =>
              onChange(
                parts.map((x, j) => (j === i ? n : x)),
                final,
              )
            }
          />
        ))}
      </span>
    </div>
  );
}

type RefFieldProps = { name: string; label: string; value: unknown; disabled: boolean } & Pick<
  FieldProps<unknown>,
  'onChange'
>;

/** Project documents of a kind, for the pickers (live: they follow edits). */
function useDocs(kind: Doc['kind']): readonly Doc[] {
  const session = useEditor((s) => s.session);
  useEditor((s) => s.revision);
  return session?.store.listDocs(kind) ?? [];
}

/**
 * An `assetRef` default (02 § 2.2): the project's assets by kind, as in the Assets panel, or
 * **Choose image…** with the image picker (thumbnails, Import…). "(none)" is null.
 */
function AssetRefField({ name, label, value, disabled, onChange }: RefFieldProps) {
  const assets = useDocs('asset');
  const id = typeof value === 'string' ? value : '';
  // In the Assets panel's kind order (images first).
  const groups = new Map<string, Doc[]>(ASSET_KINDS.map((k) => [k.kind, []]));
  for (const d of assets) {
    const k = assetKind(d) ?? 'other';
    groups.set(k, [...(groups.get(k) ?? []), d]);
  }
  return (
    <FieldBox label={label}>
      <select
        aria-label={`${name} default`}
        value={id}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value === '' ? null : e.target.value, true)}
      >
        <option value="">(none)</option>
        {id !== '' && !assets.some((d) => d.id === id) && (
          <option value={id}>{id} (missing)</option>
        )}
        {[...groups].map(([kind, docs]) =>
          docs.length === 0 ? null : (
            <optgroup key={kind} label={kindInfo(kind)?.label ?? kind}>
              {docs.map((d) => (
                <option key={d.id} value={d.id}>
                  {assetFileName(d)}
                </option>
              ))}
            </optgroup>
          ),
        )}
      </select>
      <button
        type="button"
        className="icon-btn"
        title="Choose an image…"
        aria-label={`Choose an image for ${name}`}
        disabled={disabled}
        onClick={() => {
          void requestImagePick().then((picked) => {
            if (picked !== null) onChange(picked, true);
          });
        }}
      >
        🖼
      </button>
    </FieldBox>
  );
}

/** A `docRef` default (02 § 2.2): a screen, component or 3D scene of the project, or null. */
function DocRefField({ name, label, value, disabled, onChange }: RefFieldProps) {
  const screens = useDocs('screen');
  const components = useDocs('component');
  const scenes = useDocs('scene3d');
  const byKind: Record<string, readonly Doc[]> = {
    screen: screens,
    component: components,
    scene3d: scenes,
  };
  const id = typeof value === 'string' ? value : '';
  const known = [...screens, ...components, ...scenes].some((d) => d.id === id);
  const docName = (d: Doc) => (typeof d.data.name === 'string' ? d.data.name : d.id);
  return (
    <FieldRow label={label}>
      <select
        aria-label={`${name} default`}
        value={id}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value === '' ? null : e.target.value, true)}
      >
        <option value="">(none)</option>
        {id !== '' && !known && <option value={id}>{id} (missing)</option>}
        {DOC_REF_KINDS.map(({ kind, label: group }) =>
          (byKind[kind] ?? []).length === 0 ? null : (
            <optgroup key={kind} label={group}>
              {(byKind[kind] ?? []).map((d) => (
                <option key={d.id} value={d.id}>
                  {docName(d)}
                </option>
              ))}
            </optgroup>
          ),
        )}
      </select>
    </FieldRow>
  );
}

/** A `list` default: its size, and the Data panel's table editor (07 § 7.10) in a dialog. */
function ListDefaultField({ name, label, value, disabled, onChange }: RefFieldProps) {
  const [open, setOpen] = useState(false);
  const list = Array.isArray(value) ? (value as readonly unknown[]) : [];
  return (
    <FieldBox label={label}>
      <span className="data-value">
        {list.length} {list.length === 1 ? 'item' : 'items'}
      </span>
      <button
        type="button"
        className="small-btn"
        aria-label={`Edit ${name} default items`}
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        Edit items…
      </button>
      {open && (
        <DataListEditor
          title={`${name} (default)`}
          value={list}
          disabled={disabled}
          onCancel={() => setOpen(false)}
          onApply={(next) => {
            setOpen(false);
            onChange(next, true);
          }}
        />
      )}
    </FieldBox>
  );
}

/** The values of an enum param or arg, as a comma-separated list (at least one). */
function EnumValuesRow({
  label,
  values,
  disabled,
  onChange,
}: {
  label: string;
  values: readonly string[];
  disabled: boolean;
  onChange(values: string[]): void;
}) {
  const shown = values.join(', ');
  const [text, setText] = useState(shown);
  return (
    <label className="param-values" title="Comma-separated; the first one is the usual default">
      <span className="muted">{label}</span>
      <input
        aria-label={label}
        value={text}
        disabled={disabled}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          const next = parseEnumValues(text);
          if (next.length === 0 || next.join(', ') === shown) setText(shown);
          else onChange(next);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') setText(shown);
        }}
      />
    </label>
  );
}

/**
 * The typed args of a custom event (02 § 2.9): `emit` passes them and listeners read them as
 * `event.<arg>`. Each edit replaces the args in one undo step.
 */
function EventArgsEditor({
  event,
  args,
  disabled,
  onChange,
}: {
  event: string;
  args: Readonly<Record<string, ArgDecl>>;
  disabled: boolean;
  onChange(args: Record<string, ArgDecl>): void;
}) {
  const [name, setName] = useState('');
  const [type, setType] = useState('number');
  const entries = Object.entries(args);
  const replace = (from: string, to: string, decl: ArgDecl) => {
    const next: Record<string, ArgDecl> = {};
    for (const [k, d] of entries) next[k === from ? to : k] = k === from ? decl : d;
    onChange(next);
  };
  return (
    <div className="event-args" role="group" aria-label={`Args of ${event}`}>
      {entries.map(([arg, decl]) => (
        <div key={arg}>
          <div className="event-arg">
            <span className="muted">event.</span>
            <input
              key={arg}
              defaultValue={arg}
              aria-label={`Name of ${event} arg ${arg}`}
              disabled={disabled}
              onBlur={(e) => {
                const v = e.target.value.trim();
                if (v !== arg && NAME_RE.test(v) && !(v in args)) replace(arg, v, decl);
                else e.target.value = arg;
              }}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            />
            <select
              aria-label={`Type of ${event} arg ${arg}`}
              value={decl.type ?? 'string'}
              disabled={disabled}
              onChange={(e) =>
                replace(
                  arg,
                  arg,
                  e.target.value === 'enum'
                    ? { type: 'enum', values: decl.values ?? [...NEW_ENUM_VALUES] }
                    : { type: e.target.value },
                )
              }
            >
              {PARAM_TYPES.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
            <button
              type="button"
              className="icon-btn"
              title="Remove arg"
              aria-label={`Remove ${event} arg ${arg}`}
              disabled={disabled}
              onClick={() => onChange(Object.fromEntries(entries.filter(([k]) => k !== arg)))}
            >
              ✕
            </button>
          </div>
          {decl.type === 'enum' && (
            <EnumValuesRow
              key={(decl.values ?? []).join(',')}
              label={`Values of ${event}.${arg}`}
              values={decl.values ?? []}
              disabled={disabled}
              onChange={(values) => replace(arg, arg, { type: 'enum', values })}
            />
          )}
        </div>
      ))}
      <div className="event-arg">
        <input
          placeholder="argName"
          aria-label={`New arg of ${event}`}
          value={name}
          disabled={disabled}
          onChange={(e) => setName(e.target.value)}
        />
        <select
          aria-label={`New arg type of ${event}`}
          value={type}
          disabled={disabled}
          onChange={(e) => setType(e.target.value)}
        >
          {PARAM_TYPES.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        <button
          type="button"
          className="small-btn"
          disabled={disabled || !NAME_RE.test(name) || name in args}
          onClick={() => {
            onChange({
              ...args,
              [name]: type === 'enum' ? { type, values: [...NEW_ENUM_VALUES] } : { type },
            });
            setName('');
          }}
        >
          + Arg
        </button>
      </div>
    </div>
  );
}
