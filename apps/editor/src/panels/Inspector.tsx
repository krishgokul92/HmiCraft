/**
 * Inspector (07 § 7.6), literal values only in M1. Fields are generated from props.json, so every
 * prop shows with its type, range and enum values, and defaults come from one place.
 * Non-literal values (`$token`, `$t`, `$bind`) are shown read-only with their value-kind badge.
 */
import { getInterpolation, getNodeTypeDef, getPropDef } from '@hmicraft/schema';
import type { ReactNode } from 'react';

import { ValueKindBadge, kindOf, plainValue } from '../ui/value-kind';

import { engineFor } from '../canvas/registry';
import { findNode, rootNode, type NodeData } from '../project/nodes';
import { BehaviorsSection, type BehaviorConfig, type BehaviorName } from './BehaviorsSection';
import { ComponentSection, type ComponentActions } from './ComponentSection';
import { NavigatorSection, ScreenSection, type ScreenResources } from './ScreenSection';
import { GridLineField, GridTracksField, layoutPropShown, trackList } from './GridSection';
import { InstanceSection, RepeaterSection, type ParamsActions } from './ParamsSection';
import { recordedProps } from './recorded-props';
import { PathDataField, ShadowField, ViewBoxField } from './VectorFields';
import { Inspector3D, ViewportSection, is3dType } from './Inspector3D';
import { docView, useEditor } from '../state/editor-store';
import { usePlay } from '../state/play-store';
import { useRecording } from '../state/recording';
import { PlayInspector } from '../play/PlayInspector';
import { useLiveEdit } from '../play/live-edit';
import { useStateMap } from '../state-map/map-store';
import { StateMapDetails } from '../state-map/StateMapDetails';
import { PaintField } from '../ui/PaintEditor';
import { NineSliceField, SidesField } from '../ui/SidesField';
import {
  CheckboxField,
  CodeText,
  ColorField,
  ConstraintField,
  FieldRow,
  MIXED,
  NumberField,
  SelectField,
  SizeField,
  TextField,
  isMixed,
  type ConstraintH,
  type ConstraintV,
  type Mixed,
} from '../ui/fields';
import { ifConfirmed } from '../ui/confirm';

export interface InspectorActions extends ParamsActions, ComponentActions {
  /** Screen `designSize` and navigator node `initialScreen` (project-resources.ts); hidden without. */
  readonly resources?: ScreenResources;
  /** Component documents: turns a prop into a param bound with `param.<name>` (07 § 7.13). */
  exposeAsParam(docId: string, nodeId: string, prop: string, paramName: string): void;
  setProps(
    docId: string,
    edits: readonly { nodeId: string; prop: string; value: unknown }[],
    label: string,
    coalesceKey?: string,
  ): void;
  renameNode(docId: string, nodeId: string, name: string): void;
  breakCoalescing(): void;
  /** Adds, changes or (with `undefined`) removes a behavior (02 § 2.8). */
  setBehavior(
    docId: string,
    nodeId: string,
    name: BehaviorName,
    config: BehaviorConfig | undefined,
  ): void;
  /** P1: a new animation that moves the nodes along their guide once; opens it in the Timeline. */
  animateAlongGuide?(docId: string, nodeIds: readonly string[]): void;
  /** An image asset's URL and natural size, for the nine-slice preview (02 § 2.6.8). */
  imagePreview?(assetId: string): { url: string; width: number; height: number } | null;
}

interface Section {
  title: string;
  props: readonly string[];
  /** Node types the section is for; all types when absent. */
  types?: readonly string[];
}

/** Nodes that can be the motion guide of the selected ones: not they or what is inside them. */
function guideChoices(
  root: NodeData | null,
  types: readonly string[],
  selection: readonly string[],
): { id: string; name: string; type: string }[] {
  const out: { id: string; name: string; type: string }[] = [];
  const visit = (n: NodeData): void => {
    if (selection.includes(n.id)) return;
    if (types.includes(n.type)) out.push({ id: n.id, name: n.name, type: n.type });
    n.children?.forEach(visit);
  };
  if (root) visit(root);
  return out;
}

const SECTIONS: readonly Section[] = [
  {
    title: 'Layout',
    props: ['layout', 'direction', 'gap', 'padding', 'alignItems', 'justifyContent', 'wrap'],
    types: ['group', 'repeater'],
  },
  { title: 'Transform', props: ['rotation', 'scaleX', 'scaleY', 'pivotX', 'pivotY'] },
  {
    title: 'Appearance',
    props: [
      'opacity',
      'visible',
      'blendMode',
      'isolate',
      'clip',
      'fill',
      'stroke',
      'strokeWidth',
      'strokeAlign',
      'cornerRadius',
      'shadow',
    ],
  },
  // P1 (02 § 2.6.1): light around the node, and blur.
  { title: 'Light', props: ['glow', 'glowColor', 'glowStrength', 'blur'] },
  // P1 (02 § 2.6.7): fill, stroke and strokeWidth are in Appearance.
  {
    title: 'Path',
    props: ['d', 'viewBox', 'lineCap', 'lineJoin', 'trimStart', 'trimEnd'],
    types: ['path'],
  },
  // P1 (02 § 2.6.11): only the items near the visible part of the scrollable are built.
  { title: 'List', props: ['virtualize'], types: ['repeater'] },
  {
    title: 'Text',
    props: [
      'text',
      'fontFamily',
      'fontSize',
      'fontWeight',
      'fontStyle',
      'color',
      'alignH',
      'alignV',
      'lineHeight',
      'letterSpacing',
      'wrap',
      'overflow',
      'maxLines',
      'minFontSize',
      'tabularNumbers',
    ],
    types: ['text'],
  },
  {
    title: 'Image',
    props: ['source', 'fit', 'tint', 'nineSlice', 'smoothing'],
    types: ['image'],
  },
  { title: 'Arc', props: ['startAngle', 'endAngle', 'thickness', 'color', 'cap'], types: ['arc'] },
  // 02 § 2.6.1: input switches (ANDed with ancestors) and pointer transparency.
  { title: 'Interaction', props: ['enabled', 'hitTest'] },
];

function describe(v: unknown): string {
  const k = kindOf(v);
  const o = v as Record<string, unknown>;
  if (k === 'token') return String(o.$token);
  if (k === 'translated') return `t(${String(o.$t)})`;
  // P1 `smoothMs` (02 § 2.3) is shown with the expression.
  if (k === 'binding')
    return typeof o.smoothMs === 'number'
      ? `${String(o.$bind)} ~${o.smoothMs} ms`
      : String(o.$bind);
  return JSON.stringify(v);
}

export function Inspector({ actions }: { actions: InspectorActions }) {
  const session = useEditor((s) => s.session);
  useEditor((s) => s.revision);
  const docId = useEditor((s) => s.activeDocId);
  const selection = useEditor((s) => docView(s, s.activeDocId).selection);
  const playing = usePlay((s) => s.status !== 'stopped');
  // P1 live edit: the design stays editable while Play runs beside it.
  const liveEdit = useLiveEdit((s) => s.on);
  const mapFront = useStateMap((s) => s.front);
  // Where edits go (07 § 7.5, 7.8): the design, the pinned state, or a key at the playhead.
  const recording = useRecording(docId);
  const doc = docId ? session?.store.getDoc(docId) : undefined;
  const root = rootNode(doc);
  const nodes = selection
    .map((id) => findNode(root, id)?.node)
    .filter((n): n is NodeData => n !== undefined);

  // 07 § 7.22: what is selected on the State map, while the map is in front (also in Play).
  if (mapFront) return <StateMapDetails />;
  // 07 § 7.15: read-only with live values while the prototype runs.
  if (playing && !liveEdit) return <PlayInspector />;
  if (!session || !docId || !doc) return <p className="panel-empty">No document open.</p>;
  // Screens declare params like components (03 § 3.6: `navigate.params` fills them), no events.
  const componentSection =
    doc.kind === 'component' || doc.kind === 'screen' ? (
      <>
        {doc.kind === 'screen' && actions.resources && (
          <ScreenSection
            docId={docId}
            designSize={doc.data.designSize}
            resources={actions.resources}
            readOnly={session.store.readOnly}
          />
        )}
        <ComponentSection
          docId={docId}
          params={(doc.data.params ?? {}) as Record<string, { type?: string; default?: unknown }>}
          events={
            doc.kind === 'screen'
              ? null
              : Array.isArray(doc.data.events)
                ? (doc.data.events as { name: string }[])
                : []
          }
          title={doc.kind === 'screen' ? 'Screen params' : 'Component params'}
          readOnly={session.store.readOnly}
          actions={actions}
        />
      </>
    ) : null;
  if (nodes.length === 0)
    return componentSection ? (
      <div className="inspector">{componentSection}</div>
    ) : (
      <p className="panel-empty">Select a node to edit its properties.</p>
    );

  const readOnly = session.store.readOnly;
  const types = [...new Set(nodes.map((n) => n.type))];
  // 3D nodes (07 § 7.14) have their own sections.
  if (types.every(is3dType)) {
    const one = nodes.length === 1 ? nodes[0]! : null;
    return (
      <div className="inspector">
        <section>
          <h3>{one ? one.type : `${nodes.length} nodes`}</h3>
          {one && (
            <TextField
              label="name"
              value={one.name}
              disabled={readOnly}
              onChange={(name) => actions.renameNode(docId, one.id, name)}
            />
          )}
        </section>
        <Inspector3D docId={docId} nodes={nodes} readOnly={readOnly} actions={actions} />
      </div>
    );
  }
  /** A prop is shown when every selected node's type has it. */
  const has = (prop: string) => types.every((t) => getPropDef(t, prop) !== undefined);
  const engine = engineFor(docId);
  // Fields show the value that an edit of them starts from, so a gradient edited stop by stop
  // keeps every stop.
  const recorded = recordedProps(doc.data, recording, nodes, (id, prop) =>
    engine?.displayed(id, prop),
  );
  const authored = recorded.all;
  const effective = (prop: string): unknown | Mixed => {
    const a = authored(prop);
    if (isMixed(a)) return a;
    if (a !== undefined) return a;
    const defs = types.map((t) => JSON.stringify(getPropDef(t, prop)?.default ?? null));
    return defs.every((d) => d === defs[0]) ? getPropDef(types[0]!, prop)?.default : MIXED;
  };
  const key = (prop: string) => `inspector:${docId}:${prop}:${selection.join(',')}`;
  const set = (prop: string, value: unknown, final: boolean) => {
    actions.setProps(
      docId,
      nodes.map((n) => ({ nodeId: n.id, prop, value })),
      `Change ${prop}`,
      key(prop),
    );
    if (final) actions.breakCoalescing();
  };
  /**
   * What an edit to "none" stores: in the design nothing, in a state or a key that there is none.
   * Nothing there would mean the design's value.
   */
  const none = (prop: string): unknown =>
    recorded.inDesign ? undefined : (getPropDef(types[0]!, prop)?.default ?? null);
  /** Gives every node a value of its own. */
  const setEach = (prop: string, value: (n: NodeData) => unknown) => {
    actions.setProps(
      docId,
      nodes.map((n) => ({ nodeId: n.id, prop, value: value(n) })),
      `Change ${prop}`,
    );
    actions.breakCoalescing();
  };
  /** What a node displays for a prop, as a plain value. */
  const plain = (n: NodeData, prop: string): unknown => {
    const shown = engine?.displayed(n.id, prop);
    if (shown !== undefined) return shown;
    const def = getPropDef(n.type, prop);
    const own = recorded.value(n, prop);
    return plainValue(own, String(def?.type), actions.valueKindSources()) ?? def?.default;
  };
  const reset = (prop: string) => {
    actions.setProps(
      docId,
      nodes.map((n) => ({ nodeId: n.id, prop, value: undefined })),
      `Reset ${prop}`,
    );
    actions.breakCoalescing();
  };

  const field = (prop: string): ReactNode => {
    const def = getPropDef(types[0]!, prop);
    if (!def) return null;
    const a = authored(prop);
    const resetAct = recorded.reset(prop, {
      label: `Reset ${prop} to default`,
      title: 'Reset to default',
    });
    const kind = isMixed(a) ? 'literal' : kindOf(a);
    const v = effective(prop);
    const label = prop;
    const common = { label, disabled: readOnly, title: def.notes ?? undefined };
    let control: ReactNode;
    if (kind !== 'literal') {
      const shownValue = nodes.length === 1 ? engine?.displayed(nodes[0]!.id, prop) : undefined;
      control = (
        <FieldRow label={label} title={`${kind} value: click the badge to change it`}>
          <span className="non-literal">
            {typeof shownValue === 'string' && shownValue.startsWith('#') && (
              <span className="swatch" style={{ background: `#${shownValue.slice(1, 7)}` }} />
            )}
            <CodeText text={describe(a)} />
            {kind !== 'token' && shownValue !== undefined && (
              <span className="muted">
                {' '}
                ={' '}
                {typeof shownValue === 'string'
                  ? shownValue
                  : Array.isArray(shownValue)
                    ? // A repeater's items (02 § 2.6.11): the count, not the whole list.
                      `[${shownValue.length} ${shownValue.length === 1 ? 'item' : 'items'}]`
                    : typeof shownValue === 'number'
                      ? // Without the noise of binary fractions: 0.2, not 0.19999999999999996.
                        String(+shownValue.toPrecision(6))
                      : JSON.stringify(shownValue)}
              </span>
            )}
          </span>
        </FieldRow>
      );
    } else if (prop === 'shadow') {
      control = (
        <ShadowField
          value={v}
          disabled={readOnly}
          onChange={(next, final) => set(prop, next ?? none(prop), final)}
        />
      );
    } else if (prop === 'd' && types.every((t) => t === 'path')) {
      control = (
        <PathDataField
          value={isMixed(v) ? v : typeof v === 'string' ? v : ''}
          disabled={readOnly}
          onChange={(d) => set(prop, d, true)}
        />
      );
    } else if (prop === 'viewBox' && types.every((t) => t === 'path')) {
      control = (
        <ViewBoxField
          value={v}
          disabled={readOnly}
          onChange={(vb) => set(prop, vb ?? none(prop), true)}
        />
      );
    } else if (prop === 'nineSlice' && types.every((t) => t === 'image')) {
      // 02 § 2.6.8: off (null) or source-pixel insets, with a draggable preview of the slices.
      const source = authored('source');
      const image =
        typeof source === 'string' && actions.imagePreview ? actions.imagePreview(source) : null;
      control = (
        <NineSliceField
          value={v}
          image={image}
          disabled={readOnly}
          onChange={(next, final) => set(prop, next ?? none(prop), final)}
        />
      );
    } else if (prop === 'guide' && def.nodeTypes !== undefined) {
      const choices = guideChoices(root, def.nodeTypes, selection);
      const current = typeof v === 'string' ? v : '';
      control = (
        <FieldRow label={label} title={def.notes}>
          <select
            aria-label={label}
            disabled={readOnly}
            value={isMixed(v) ? '(mixed)' : current}
            onChange={(e) => set(prop, e.target.value || none(prop), true)}
          >
            {isMixed(v) && <option value="(mixed)">Mixed</option>}
            <option value="">(none)</option>
            {current !== '' && !choices.some((c) => c.id === current) && (
              <option value={current}>{current} (missing)</option>
            )}
            {choices.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.type})
              </option>
            ))}
          </select>
        </FieldRow>
      );
    } else if (prop === 'source' && def.type === 'assetRef') {
      const assets = actions.imageAssets();
      control = (
        <FieldRow label={label}>
          <select
            aria-label={label}
            disabled={readOnly}
            value={isMixed(v) ? '' : String(v ?? '')}
            onChange={(e) => set(prop, e.target.value || none(prop), true)}
          >
            <option value="">(none)</option>
            {assets.map((x) => (
              <option key={x.id} value={x.id}>
                {x.label}
              </option>
            ))}
          </select>
        </FieldRow>
      );
    } else {
      switch (def.type) {
        case 'number':
        case 'integer':
          control = (
            <NumberField
              {...common}
              value={isMixed(v) ? MIXED : typeof v === 'number' ? v : 0}
              min={def.min ?? undefined}
              max={def.max ?? undefined}
              step={
                def.type === 'integer' && prop === 'fontWeight'
                  ? 100
                  : (def.max ?? 10) <= 1 || prop === 'guideProgress'
                    ? 0.01
                    : 1
              }
              digits={def.type === 'integer' ? 0 : prop === 'guideProgress' ? 4 : 2}
              onChange={(n, final) => set(prop, def.type === 'integer' ? Math.round(n) : n, final)}
            />
          );
          break;
        case 'boolean':
          control = (
            <CheckboxField
              {...common}
              value={isMixed(v) ? MIXED : v === true}
              onChange={(b) => set(prop, b, true)}
            />
          );
          break;
        case 'enum':
          control = (
            <SelectField
              {...common}
              value={isMixed(v) ? MIXED : String(v)}
              options={(def.values ?? []).map(String)}
              onChange={(x) => set(prop, x, true)}
            />
          );
          break;
        case 'color':
        case 'paint':
          if (def.type === 'paint' && v !== null && v !== undefined) {
            // 02 § 2.6.2: solid ↔ linear/radial/conic gradients, stop colors may be tokens.
            const box = nodes.length === 1 ? engine?.layoutBox(nodes[0]!.id) : null;
            control = (
              <PaintField
                {...common}
                value={v}
                colorTokens={actions.valueKindSources().tokensFor('color')}
                box={box}
                onChange={(p, final) => set(prop, p, final)}
              />
            );
          } else if (typeof v === 'string' || isMixed(v) || v === null) {
            control =
              v === null ? (
                <FieldRow label={label}>
                  <button
                    type="button"
                    className="link"
                    disabled={readOnly}
                    onClick={() => set(prop, '#000000FF', true)}
                  >
                    Add
                  </button>
                </FieldRow>
              ) : (
                <ColorField
                  {...common}
                  value={isMixed(v) ? MIXED : String(v)}
                  onChange={(c, final) => set(prop, c, final)}
                />
              );
          } else {
            control = (
              <FieldRow label={label} title="Not a color: reset it or set a color">
                <span className="non-literal">{JSON.stringify(v)}</span>
              </FieldRow>
            );
          }
          break;
        case 'text':
        case 'string':
          control = (
            <TextField
              {...common}
              multiline={def.type === 'text'}
              value={isMixed(v) ? MIXED : v === null || v === undefined ? '' : String(v)}
              onChange={(s) => set(prop, s === '' && def.nullable ? null : s, true)}
            />
          );
          break;
        case 'size': {
          const size = prop === 'height' ? 'height' : 'width';
          const measured = (n: NodeData) => engine?.layoutBox(n.id)?.[size];
          const own = nodes.length === 1 ? measured(nodes[0]!) : undefined;
          control = (
            <SizeField
              label={label}
              disabled={readOnly}
              value={
                isMixed(v)
                  ? v
                  : typeof v === 'number' || v === 'hug' || v === 'fill'
                    ? v
                    : (own ?? 0)
              }
              measured={own}
              onChange={(n, final) => set(prop, n, final)}
              onFixed={() => setEach(prop, (n) => Math.round(measured(n) ?? 100))}
            />
          );
          break;
        }
        case 'corners':
        case 'insets':
          // One value, or one per corner ([tl, tr, br, bl]) or side ([t, r, b, l]).
          control = (
            <SidesField
              {...common}
              kind={def.type}
              value={v}
              onChange={(n, final) => set(prop, n, final)}
            />
          );
          break;
        default:
          control = (
            <FieldRow label={label}>
              <span className="non-literal">{JSON.stringify(v)}</span>
            </FieldRow>
          );
      }
    }
    return (
      <div
        className="prop-row"
        key={prop}
        onContextMenu={(e) => {
          e.preventDefault();
          if (readOnly) return;
          if (recorded.inDesign) ifConfirmed(`Reset ${prop} to its default?`, () => reset(prop));
          else if (resetAct) ifConfirmed(`${resetAct.label}?`, () => reset(prop));
        }}
      >
        <ValueKindBadge
          value={isMixed(a) ? undefined : a}
          propType={String(def.type)}
          displayed={nodes.length === 1 ? engine?.displayed(nodes[0]!.id, prop) : undefined}
          sources={actions.valueKindSources()}
          place={{ docId, nodeId: nodes[0]!.id, prop }}
          disabled={readOnly || isMixed(a)}
          smoothable={types.every((t) => getInterpolation(t, prop) !== 'switch')}
          onSet={(next) => set(prop, next, true)}
          onLiteral={() => setEach(prop, (n) => plain(n, prop))}
        />
        {control}
        {resetAct && (
          <button
            type="button"
            className="reset"
            title={resetAct.title}
            aria-label={resetAct.label}
            disabled={readOnly}
            onClick={() => reset(prop)}
          >
            ↺
          </button>
        )}
        {doc.kind === 'component' && nodes.length === 1 && kind === 'literal' && (
          <button
            type="button"
            className="reset"
            title="Expose as param"
            disabled={readOnly}
            onClick={() => {
              const name = window.prompt(`Expose ${prop} as a component param named:`, prop);
              if (name) actions.exposeAsParam(docId, nodes[0]!.id, prop, name);
            }}
          >
            ⤴
          </button>
        )}
      </div>
    );
  };

  const single = nodes.length === 1 ? nodes[0]! : null;
  const isRoot = single !== null && single.id === root?.id;
  /** Every selected node is a child of a stack (05 § 5.4.2): show the child layout props. */
  const inStack = nodes.every((n) => {
    const parent = findNode(root, n.id)?.parent;
    if (!parent) return false;
    const layout = parent.props?.layout ?? (parent.type === 'repeater' ? 'stack' : 'absolute');
    return layout === 'stack';
  });
  /** P1: every selected node is a child of a grid (05 § 5.4.3): show its cell placement. */
  const inGrid = nodes.every((n) => findNode(root, n.id)?.parent?.props?.layout === 'grid');
  const layoutMode = effective('layout');
  const gridLine = (prop: 'gridColumn' | 'gridRow'): number | null | Mixed => {
    const v = effective(prop);
    return isMixed(v) ? v : typeof v === 'number' ? v : null;
  };
  const gridTracksOf = (prop: 'gridColumns' | 'gridRows'): string[] | Mixed | null => {
    const v = effective(prop);
    return isMixed(v) ? v : trackList(v);
  };

  return (
    <div className="inspector">
      {isRoot && componentSection}
      <section>
        <h3>{single ? `${single.type}` : `${nodes.length} nodes`}</h3>
        {single && (
          <TextField
            label="name"
            value={single.name}
            disabled={readOnly}
            onChange={(name) => actions.renameNode(docId, single.id, name)}
          />
        )}
      </section>
      {!isRoot && (
        <section>
          <h3>Size &amp; position</h3>
          {has('guide') && effective('guide') !== null ? (
            // 05 § 5.4.6: the guide gives the place; x and y do nothing until it is gone.
            <p className="muted">The motion guide gives its place.</p>
          ) : (
            <div className="grid2">
              {field('x')}
              {field('y')}
            </div>
          )}
          {field('width')}
          {field('height')}
          <ConstraintField
            h={effective('constraintH') as ConstraintH | Mixed}
            v={effective('constraintV') as ConstraintV | Mixed}
            disabled={readOnly}
            onChange={(c) => {
              for (const [k, val] of Object.entries(c)) set(k, val, true);
            }}
          />
          <details>
            <summary>Min / max</summary>
            {['minWidth', 'maxWidth', 'minHeight', 'maxHeight'].filter(has).map(field)}
          </details>
        </section>
      )}
      {single && single.type === 'viewport3d' && (
        <ViewportSection docId={docId} node={single} readOnly={readOnly} actions={actions} />
      )}
      {single && single.type === 'instance' && (
        <InstanceSection docId={docId} node={single} readOnly={readOnly} actions={actions} />
      )}
      {single && single.type === 'navigator' && actions.resources && (
        <NavigatorSection
          docId={docId}
          node={single}
          resources={actions.resources}
          readOnly={readOnly}
          setInitialScreen={(id) => {
            actions.setProps(
              docId,
              [{ nodeId: single.id, prop: 'initialScreen', value: id }],
              'Change initialScreen',
            );
            actions.breakCoalescing();
          }}
        />
      )}
      {single && single.type === 'repeater' && (
        <>
          <section>
            <h3>Items</h3>
            {field('items')}
          </section>
          <RepeaterSection docId={docId} node={single} readOnly={readOnly} actions={actions} />
        </>
      )}
      {inStack && (
        <section>
          <h3>Layout child</h3>
          {['grow', 'shrink', 'alignSelf', 'ignoreLayout'].filter(has).map(field)}
        </section>
      )}
      {inGrid && (
        <section aria-label="Grid cell">
          <h3>Grid cell</h3>
          <GridLineField
            label="column"
            value={gridLine('gridColumn')}
            disabled={readOnly}
            onChange={(v) => set('gridColumn', v ?? none('gridColumn'), true)}
          />
          <GridLineField
            label="row"
            value={gridLine('gridRow')}
            disabled={readOnly}
            onChange={(v) => set('gridRow', v ?? none('gridRow'), true)}
          />
          {['gridColumnSpan', 'gridRowSpan', 'alignSelf', 'ignoreLayout'].filter(has).map(field)}
        </section>
      )}
      {!isRoot && has('guide') && (
        // P1 motion guides (02 § 2.6.1): the node follows the outline of another one.
        <section aria-label="Motion guide">
          <h3>Motion guide</h3>
          {field('guide')}
          {effective('guide') !== null && (
            <>
              {['guideProgress', 'guideRotate', 'guideOffset'].map(field)}
              {actions.animateAlongGuide && (
                <button
                  type="button"
                  className="link"
                  disabled={readOnly}
                  title="Adds an animation that moves the node along the whole guide"
                  onClick={() =>
                    actions.animateAlongGuide?.(
                      docId,
                      nodes.map((n) => n.id),
                    )
                  }
                >
                  Animate along the guide
                </button>
              )}
            </>
          )}
        </section>
      )}
      {SECTIONS.map((s) => {
        if (s.types && !types.every((t) => s.types!.includes(t))) return null;
        const props = s.props.filter(
          (p) =>
            has(p) &&
            getNodeTypeDef(types[0]!) !== undefined &&
            (s.title !== 'Layout' || layoutPropShown(p, layoutMode)),
        );
        if (props.length === 0) return null;
        const grid = s.title === 'Layout' && layoutMode === 'grid';
        const columns = grid ? gridTracksOf('gridColumns') : null;
        const rows = grid ? gridTracksOf('gridRows') : null;
        return (
          <section key={s.title}>
            <h3>{s.title}</h3>
            {props.map(field)}
            {/* P1 grid tracks (02 § 2.6.3): a track editor for literal lists, else the field. */}
            {grid &&
              (columns === null ? (
                field('gridColumns')
              ) : (
                <GridTracksField
                  label="Columns"
                  value={columns}
                  disabled={readOnly}
                  onChange={(t) =>
                    set('gridColumns', t.length === 0 ? none('gridColumns') : t, true)
                  }
                />
              ))}
            {grid &&
              (rows === null ? (
                field('gridRows')
              ) : (
                <GridTracksField
                  label="Rows"
                  value={rows}
                  disabled={readOnly}
                  onChange={(t) => set('gridRows', t.length === 0 ? none('gridRows') : t, true)}
                />
              ))}
          </section>
        );
      })}
      {single && single.type !== 'repeater' && (
        <BehaviorsSection
          node={single}
          readOnly={readOnly}
          propField={field}
          onChange={(name, config) => actions.setBehavior(docId, single.id, name, config)}
        />
      )}
    </div>
  );
}
