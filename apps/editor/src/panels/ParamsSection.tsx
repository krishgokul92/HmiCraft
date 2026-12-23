/**
 * Instance and repeater sections of the Inspector (07 § 7.13 "Instances", 02 § 2.6.10–2.6.11):
 * the component picker and one field per declared param, each with a value-kind badge.
 */
import type { ReactNode } from 'react';

import type { NodeData } from '../project/nodes';
import { usePinnedParams } from '../state/recording';
import {
  CheckboxField,
  CodeText,
  ColorField,
  FieldRow,
  NumberField,
  SelectField,
  SizeField,
  TextField,
} from '../ui/fields';
import { ValueKindBadge, kindOf, plainValue, type ValueKindSources } from '../ui/value-kind';

export interface ParamDef {
  type: string;
  default?: unknown;
  values?: readonly string[];
}

export interface ParamsActions {
  components(): readonly { id: string; name: string }[];
  componentParams(componentId: string): Readonly<Record<string, ParamDef>>;
  /** Sets a node field such as `component`, `template` or `itemKey` (undefined removes it). */
  setNodeField(docId: string, nodeId: string, field: string, value: unknown): void;
  /**
   * Sets one entry of `params` or `itemParams` (undefined removes it: back to the default). The
   * steps of a gesture are not `final`: all of them are one undo step.
   */
  setParam(
    docId: string,
    nodeId: string,
    field: 'params' | 'itemParams',
    name: string,
    value: unknown,
    final?: boolean,
  ): void;
  imageAssets(): readonly { id: string; label: string }[];
  valueKindSources(): ValueKindSources;
  openDoc(docId: string): void;
  /** Repeaters (02 § 2.6.11): the data fields holding lists, for the List data picker. */
  listDataPaths?(): readonly { path: string; count: number }[];
  /** Sets a repeater's `items` prop (one undo step). */
  setRepeaterItems?(docId: string, nodeId: string, items: unknown): void;
  /** Sources whose bindings see the repeater's `item` and `index` (06 § 6.4). */
  itemValueKindSources?(docId: string, nodeId: string): ValueKindSources;
}

function describe(v: unknown): string {
  const o = v as Record<string, unknown>;
  switch (kindOf(v)) {
    case 'token':
      return String(o.$token);
    case 'translated':
      return `t(${String(o.$t)})`;
    case 'binding':
      return String(o.$bind);
    default:
      return JSON.stringify(v);
  }
}

/** One param field, by declared type. */
function ParamField({
  name,
  def,
  value,
  readOnly,
  actions,
  sources,
  at,
  onSet,
}: {
  name: string;
  def: ParamDef;
  value: unknown;
  readOnly: boolean;
  actions: ParamsActions;
  /** The node the param is given to. */
  at: { docId: string; nodeId: string };
  /** Binding scope; default the active document's (repeater item params add `item`). */
  sources?: ValueKindSources | undefined;
  /** `final`: false for the steps of a gesture. */
  onSet(v: unknown, final?: boolean): void;
}) {
  const v = value === undefined ? def.default : value;
  const scope = sources ?? actions.valueKindSources();
  const kind = kindOf(value);
  const inherited = value === undefined;
  let control: ReactNode;
  if (kind !== 'literal') {
    control = (
      <FieldRow label={name}>
        <span className="non-literal">
          <CodeText text={describe(value)} />
        </span>
      </FieldRow>
    );
  } else {
    const common = {
      label: name,
      disabled: readOnly,
      title: inherited ? 'Component default' : undefined,
    };
    switch (def.type) {
      case 'number':
      case 'integer':
        control = (
          <NumberField
            {...common}
            value={typeof v === 'number' ? v : 0}
            digits={def.type === 'integer' ? 0 : 2}
            onChange={(n, final) => onSet(def.type === 'integer' ? Math.round(n) : n, final)}
          />
        );
        break;
      case 'size':
        control = (
          <SizeField
            {...common}
            value={typeof v === 'number' || v === 'hug' || v === 'fill' ? v : 100}
            onChange={(n, final) => onSet(n, final)}
          />
        );
        break;
      case 'boolean':
        control = <CheckboxField {...common} value={v === true} onChange={(b) => onSet(b)} />;
        break;
      case 'enum':
        control = (
          <SelectField
            {...common}
            value={String(v ?? '')}
            options={def.values ?? []}
            onChange={(x) => onSet(x)}
          />
        );
        break;
      case 'color':
      case 'paint':
        control =
          typeof v === 'string' ? (
            <ColorField {...common} value={v} onChange={(c, final) => onSet(c, final)} />
          ) : (
            <FieldRow label={name}>
              <span className="non-literal">{JSON.stringify(v)}</span>
            </FieldRow>
          );
        break;
      case 'assetRef':
        control = (
          <FieldRow label={name}>
            <select
              aria-label={name}
              disabled={readOnly}
              value={String(v ?? '')}
              onChange={(e) => onSet(e.target.value || null)}
            >
              <option value="">(none)</option>
              {actions.imageAssets().map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </select>
          </FieldRow>
        );
        break;
      case 'text':
      case 'string':
        control = (
          <TextField
            {...common}
            value={v === null || v === undefined ? '' : String(v)}
            onChange={(s) => onSet(s)}
          />
        );
        break;
      default:
        control = (
          <FieldRow label={name}>
            <span className="non-literal">{JSON.stringify(v)}</span>
          </FieldRow>
        );
    }
  }
  return (
    <div className={`prop-row ${inherited ? 'inherited' : ''}`}>
      <ValueKindBadge
        value={value}
        propType={def.type}
        displayed={plainValue(value, def.type, scope) ?? plainValue(def.default, def.type, scope)}
        sources={scope}
        place={{ ...at, prop: name, param: true }}
        disabled={readOnly}
        // `smoothMs` only eases node props and state overrides of props (05 § 5.2), not params.
        smoothable={false}
        onSet={(next) => onSet(next)}
      />
      {control}
      {!inherited && (
        <button
          type="button"
          className="reset"
          title="Back to the component default"
          disabled={readOnly}
          onClick={() => onSet(undefined)}
        >
          ↺
        </button>
      )}
    </div>
  );
}

/** Instance section: component and params (02 § 2.6.10). */
export function InstanceSection({
  docId,
  node,
  readOnly,
  actions,
}: {
  docId: string;
  node: NodeData;
  readOnly: boolean;
  actions: ParamsActions;
}) {
  const componentId = typeof node.component === 'string' ? node.component : '';
  const params = (node.params ?? {}) as Record<string, unknown>;
  const defs = componentId ? actions.componentParams(componentId) : {};
  // While a state is pinned, show (and record) that state's param overrides (07 § 7.5).
  const pinned = usePinnedParams(docId, node.id);
  return (
    <section>
      <h3>Instance</h3>
      <FieldRow label="component">
        <select
          aria-label="Component"
          disabled={readOnly}
          value={componentId}
          onChange={(e) => actions.setNodeField(docId, node.id, 'component', e.target.value)}
        >
          {componentId === '' && <option value="">(choose)</option>}
          {actions.components().map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        {componentId && (
          <button
            type="button"
            className="secondary small-btn"
            title="Open the component"
            onClick={() => actions.openDoc(componentId)}
          >
            ↗
          </button>
        )}
      </FieldRow>
      {Object.keys(defs).length > 0 && <h3>Params</h3>}
      {Object.entries(defs).map(([name, def]) => (
        <ParamField
          key={name}
          name={name}
          def={def}
          value={pinned?.has(name) ? pinned.get(name) : params[name]}
          readOnly={readOnly}
          actions={actions}
          at={{ docId, nodeId: node.id }}
          onSet={(v, final) => actions.setParam(docId, node.id, 'params', name, v, final)}
        />
      ))}
    </section>
  );
}

/** Repeater section: template, item key and per-item params (02 § 2.6.11). */
export function RepeaterSection({
  docId,
  node,
  readOnly,
  actions,
}: {
  docId: string;
  node: NodeData;
  readOnly: boolean;
  actions: ParamsActions;
}) {
  const template = typeof node.template === 'string' ? node.template : '';
  const itemParams = (node.itemParams ?? {}) as Record<string, unknown>;
  const defs = template ? actions.componentParams(template) : {};
  const itemSources = actions.itemValueKindSources?.(docId, node.id);
  // `items` bound to a list field of a data source (02 § 2.6.11 "Usually {$bind: data…}").
  const lists = actions.listDataPaths?.() ?? [];
  const items = node.props?.['items'];
  const bound =
    kindOf(items) === 'binding' ? String((items as { $bind: unknown }).$bind).trim() : null;
  const listValue = bound !== null && lists.some((l) => l.path === bound) ? bound : '';
  return (
    <section>
      <h3>Repeater</h3>
      {actions.listDataPaths && actions.setRepeaterItems && (
        <FieldRow
          label="list data"
          title="A data field of type list (Data panel): binds items to it, one instance per item"
        >
          <select
            aria-label="List data"
            disabled={readOnly}
            value={listValue}
            onChange={(e) => {
              const path = e.target.value;
              if (path === '') return;
              // Re-binding keeps the binding's other fields (fallback); a literal list falls back.
              const next =
                kindOf(items) === 'binding'
                  ? { ...(items as Record<string, unknown>), $bind: path }
                  : { $bind: path, fallback: Array.isArray(items) ? items : [] };
              actions.setRepeaterItems?.(docId, node.id, next);
            }}
          >
            <option value="">
              {bound !== null && listValue === ''
                ? `ƒ ${bound}`
                : lists.length === 0
                  ? '(no list fields: add one in the Data panel)'
                  : '(choose a list)'}
            </option>
            {lists.map((l) => (
              <option key={l.path} value={l.path}>
                {l.path} ({l.count} {l.count === 1 ? 'item' : 'items'})
              </option>
            ))}
          </select>
        </FieldRow>
      )}
      <FieldRow label="template">
        <select
          aria-label="Template"
          disabled={readOnly}
          value={template}
          onChange={(e) => actions.setNodeField(docId, node.id, 'template', e.target.value)}
        >
          {template === '' && <option value="">(choose)</option>}
          {actions.components().map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </FieldRow>
      <TextField
        label="itemKey"
        title="Expression giving each item a stable identity, e.g. item.id"
        value={typeof node.itemKey === 'string' ? node.itemKey : ''}
        disabled={readOnly}
        onChange={(s) => actions.setNodeField(docId, node.id, 'itemKey', s === '' ? undefined : s)}
      />
      {Object.keys(defs).length > 0 && <h3>Item params</h3>}
      {Object.entries(defs).map(([name, def]) => (
        <ParamField
          key={name}
          name={name}
          def={def}
          value={itemParams[name]}
          readOnly={readOnly}
          actions={actions}
          sources={itemSources}
          at={{ docId, nodeId: node.id }}
          onSet={(v, final) => actions.setParam(docId, node.id, 'itemParams', name, v, final)}
        />
      ))}
    </section>
  );
}
