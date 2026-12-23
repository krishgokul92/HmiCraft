/**
 * Inspector sections for 3D (07 § 7.6, § 7.14; 02 § 2.6.13, § 2.14): 3D Transform, Model,
 * Materials (one block per glTF material; un-overridden fields show the glTF value greyed and
 * editing one writes `material.<name>.<param>`), Parts (visibility toggles writing
 * `part.<node>.visible`, and per part the P1 transform overrides `part.<node>.position|rotation|
 * scale`, relative to the glTF node, with the identity greyed until set), Clips (preview play),
 * Camera, Light, Environment on the scene root, and Viewport for `viewport3d` nodes. Values can
 * be literals, tokens or bindings, like other props.
 *
 * P1 (02 § 2.14.2–2.14.3, 02 § 2.6.13): Shadows (a directional light's `castShadow` and shadow map
 * settings, a model's `castShadow`/`receiveShadow`, the scene's `shadowCatcher`), Behaviors
 * (`orbit` on cameras, `pickable` on models) and the viewport's Bloom. Unset values show their
 * default greyed.
 */
import { getBehaviorDef, getObjectDefaults, getPropDef } from '@hmicraft/schema';
import { Fragment, useState, type ReactNode } from 'react';

import { engineFor } from '../canvas/registry';
import type { NodeData } from '../project/nodes';
import { docView, useEditor } from '../state/editor-store';
import { usePinnedParams, useRecording } from '../state/recording';
import { DEFAULT_CAMERA } from '../scene3d/orbit';
import {
  MATERIAL_PARAMS,
  PART_TRANSFORMS,
  danglingOverrides,
  gltfMaterialValue,
  gltfTextureLabel,
  materialKey,
  modelContents,
  modelStatsOf,
  partKey,
  type ModelContents,
} from '../scene3d/model-info';
import { asVec3, type Vec3 } from '../scene3d/player3d';
import { assetOptions, cameraNodes } from '../scene3d/scene-nodes';
import { sceneViewFor, useSceneEngine } from '../scene3d/scene-registry';
import type { SceneEngineApi } from '../scene3d/scene-engine';
import { selectPart, selectedPart, useScene3d } from '../scene3d/scene-store';
import { hasTransform } from '../scene3d/transform3d';
import {
  CheckboxField,
  CodeText,
  ColorField,
  FieldRow,
  MIXED,
  NumberField,
  SelectField,
  TextField,
  isMixed,
  type Mixed,
} from '../ui/fields';
import { ValueKindBadge, kindOf, plainValue, type ValueKindSources } from '../ui/value-kind';
import { recordedProps, type RecordedProps } from './recorded-props';
import './inspector3d.css';

/** A declared scene param (02 § 2.14.1), as `ParamsActions.componentParams` returns it. */
export interface SceneParamDef {
  type: string;
  default?: unknown;
  values?: readonly string[];
}

/** What the 3D sections need; all of it is part of `InspectorActions`. */
export interface Inspector3DActions {
  setProps(
    docId: string,
    edits: readonly { nodeId: string; prop: string; value: unknown }[],
    label: string,
    coalesceKey?: string,
  ): void;
  breakCoalescing(): void;
  valueKindSources(): ValueKindSources;
  /** Sets a node field such as `scene` (undefined removes it). */
  setNodeField(docId: string, nodeId: string, field: string, value: unknown): void;
  setParam(
    docId: string,
    nodeId: string,
    field: 'params' | 'itemParams',
    name: string,
    value: unknown,
    final?: boolean,
  ): void;
  /** Declared params of a component or scene document. */
  componentParams(docId: string): Readonly<Record<string, SceneParamDef>>;
  openDoc(docId: string): void;
  /** Adds, changes or (with `undefined`) removes a behavior (02 § 2.14.3 `orbit`, `pickable`). */
  setBehavior(
    docId: string,
    nodeId: string,
    name: string,
    config: Record<string, unknown> | undefined,
  ): void;
}

const IS_3D = new Set(['scene', 'group3d', 'model', 'camera', 'light']);

/** True for the node types this file's sections handle in place of the 2D ones. */
export function is3dType(type: string): boolean {
  return IS_3D.has(type);
}

/** Editing context shared by the rows of a section. */
interface Ctx {
  docId: string;
  /** Node type whose prop definitions apply. */
  type: string;
  nodes: readonly NodeData[];
  readOnly: boolean;
  actions: Inspector3DActions;
  engine: SceneEngineApi | undefined;
  /** What the canvas shows for a prop; undefined when it is not open. */
  shown(nodeId: string, prop: string): unknown;
  /** The values that edits start from: the design's, the pinned state's or a key's. */
  recorded: RecordedProps;
}

const authored = (ctx: Ctx, prop: string): unknown => ctx.recorded.all(prop);

function describe(v: unknown): string {
  const o = v as Record<string, unknown>;
  switch (kindOf(v)) {
    case 'token':
      return `◆ ${String(o.$token)}`;
    case 'translated':
      return `t(${String(o.$t)})`;
    case 'binding':
      return String(o.$bind);
    default:
      return JSON.stringify(v);
  }
}

const coalesce = (ctx: Ctx, prop: string) =>
  `inspector3d:${ctx.docId}:${prop}:${ctx.nodes.map((n) => n.id).join(',')}`;

function setAll(ctx: Ctx, prop: string, value: unknown, final: boolean, label?: string): void {
  ctx.actions.setProps(
    ctx.docId,
    ctx.nodes.map((n) => ({ nodeId: n.id, prop, value })),
    label ?? `Change ${prop}`,
    coalesce(ctx, prop),
  );
  if (final) ctx.actions.breakCoalescing();
}

/** "Literal": every node keeps what it displays for the prop, as a plain value. */
function setPlain(ctx: Ctx, prop: string, type: string, fallback: unknown): void {
  ctx.actions.setProps(
    ctx.docId,
    ctx.nodes.map((n) => {
      const shown = ctx.shown(n.id, prop);
      const own = () =>
        plainValue(ctx.recorded.value(n, prop), type, ctx.actions.valueKindSources());
      return { nodeId: n.id, prop, value: shown !== undefined ? shown : (own() ?? fallback) };
    }),
    `Change ${prop}`,
  );
  ctx.actions.breakCoalescing();
}

/** The ↺ button of a prop; nothing where nothing is stored. */
function ResetButton({ ctx, prop }: { ctx: Ctx; prop: string }) {
  const does = ctx.recorded.reset(prop, {
    label: `Reset ${prop}`,
    title: prop.includes('.') ? 'Remove the override' : 'Reset to default',
  });
  if (does === null) return null;
  return (
    <button
      type="button"
      className="reset"
      title={does.title}
      aria-label={does.label}
      disabled={ctx.readOnly}
      onClick={() => resetAll(ctx, prop)}
    >
      ↺
    </button>
  );
}

function resetAll(ctx: Ctx, prop: string): void {
  ctx.actions.setProps(
    ctx.docId,
    ctx.nodes.map((n) => ({ nodeId: n.id, prop, value: undefined })),
    `Reset ${prop}`,
  );
  ctx.actions.breakCoalescing();
}

/** One vec3 per node, that an edit of one axis starts from. */
function vecOf(ctx: Ctx, n: NodeData, prop: string, fallback: Vec3): Vec3 {
  const own = ctx.recorded.value(n, prop);
  if (own === undefined || own === null) return fallback;
  return asVec3(own) ?? asVec3(ctx.shown(n.id, prop)) ?? fallback;
}

/** A vec3 prop: X, Y and Z fields; mixed components show `—`. */
function Vec3Control({
  ctx,
  prop,
  label,
  fallback,
  step,
  digits = 3,
}: {
  ctx: Ctx;
  prop: string;
  label: string;
  fallback: Vec3;
  step: number;
  digits?: number;
}) {
  const vecs = ctx.nodes.map((n) => vecOf(ctx, n, prop, fallback));
  const component = (i: 0 | 1 | 2): number | Mixed => {
    const vals = vecs.map((v) => v[i]);
    return vals.every((x) => x === vals[0]) ? vals[0]! : MIXED;
  };
  const set = (i: 0 | 1 | 2, value: number, final: boolean) => {
    ctx.actions.setProps(
      ctx.docId,
      ctx.nodes.map((n, k) => {
        const next: [number, number, number] = [...vecs[k]!];
        next[i] = value;
        return { nodeId: n.id, prop, value: next };
      }),
      `Change ${prop}`,
      coalesce(ctx, prop),
    );
    if (final) ctx.actions.breakCoalescing();
  };
  return (
    <div className="field vec3-field">
      <span className="field-label">{label}</span>
      <span className="vec3-parts">
        {(['X', 'Y', 'Z'] as const).map((axis, i) => (
          <NumberField
            key={axis}
            label={axis}
            title={`${label} ${axis}`}
            value={component(i as 0 | 1 | 2)}
            step={step}
            digits={digits}
            disabled={ctx.readOnly}
            onChange={(n, final) => set(i as 0 | 1 | 2, n, final)}
          />
        ))}
      </span>
    </div>
  );
}

interface RowOptions {
  ctx: Ctx;
  prop: string;
  label?: string;
  /** The value shown greyed while the prop is not authored (a glTF material value). */
  inherited?: unknown;
  /** Overrides the select options of a string prop (e.g. camera names). */
  choices?: readonly { value: string; label: string }[];
  step?: number;
  /** Override keys of asset props: the label of "no override" (the glTF's own value). */
  gltfLabel?: string | undefined;
  /** While the prop is not authored, its default shows greyed. */
  greyDefault?: boolean;
  /** Decimals shown by a number field (default 3; integers 0). */
  digits?: number;
}

/** A prop row: value-kind badge, control and reset, like the 2D Inspector's rows. */
function PropRow({
  ctx,
  prop,
  label,
  inherited,
  choices,
  step,
  gltfLabel,
  greyDefault,
  digits,
}: RowOptions) {
  const def = getPropDef(ctx.type, prop);
  if (!def) return null;
  const name = label ?? prop;
  const a = authored(ctx, prop);
  const kind = isMixed(a) ? 'literal' : kindOf(a);
  const isInherited = a === undefined && inherited !== undefined;
  const v: unknown = isMixed(a)
    ? a
    : a !== undefined
      ? a
      : inherited !== undefined
        ? inherited
        : def.default;
  const single = ctx.nodes.length === 1 ? ctx.nodes[0]! : null;
  const displayed = single ? ctx.shown(single.id, prop) : undefined;
  const isDefault = greyDefault === true && a === undefined;
  const common = {
    label: name,
    disabled: ctx.readOnly,
    title: isInherited
      ? `glTF value; editing it adds the override ${prop}`
      : isDefault
        ? `Default${def.notes ? `: ${def.notes}` : ''}`
        : (def.notes ?? undefined),
  };
  const set = (value: unknown, final: boolean) => setAll(ctx, prop, value, final);
  let control: ReactNode;
  if (kind !== 'literal') {
    control = (
      <FieldRow label={name} title={`${kind} value: click the badge to change it`}>
        <span className="non-literal">
          <CodeText text={describe(a)} />
          {kind !== 'token' && displayed !== undefined && (
            <span className="muted">
              {' '}
              = {typeof displayed === 'string' ? displayed : JSON.stringify(displayed)}
            </span>
          )}
        </span>
      </FieldRow>
    );
  } else if (choices) {
    control = (
      <FieldRow label={name} title={common.title}>
        <select
          aria-label={name}
          disabled={ctx.readOnly}
          value={isMixed(v) ? '' : String(v ?? '')}
          onChange={(e) => set(e.target.value, true)}
        >
          {isMixed(v) && <option value="">—</option>}
          {choices.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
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
            value={isMixed(v) || typeof v !== 'number' ? MIXED : v}
            min={def.min ?? undefined}
            max={def.max ?? undefined}
            step={step ?? ((def.max ?? 10) <= 1 ? 0.01 : 0.1)}
            digits={digits ?? (def.type === 'integer' ? 0 : 3)}
            onChange={(n, final) => set(def.type === 'integer' ? Math.round(n) : n, final)}
          />
        );
        break;
      case 'boolean':
        control = (
          <CheckboxField
            {...common}
            value={isMixed(v) ? MIXED : v === true}
            onChange={(b) => set(b, true)}
          />
        );
        break;
      case 'enum':
        control = (
          <SelectField
            {...common}
            value={isMixed(v) || typeof v !== 'string' ? MIXED : v}
            options={(def.values ?? []).map(String)}
            onChange={(x) => set(x, true)}
          />
        );
        break;
      case 'color':
        control = (
          <ColorField
            {...common}
            value={isMixed(v) || typeof v !== 'string' ? MIXED : v}
            onChange={(c, final) => set(c, final)}
          />
        );
        break;
      case 'assetRef': {
        const kindName = (def as { assetKind?: string }).assetKind ?? 'image';
        const docs = useEditor.getState().session?.store.listDocs('asset') ?? [];
        const options = assetOptions(docs, kindName);
        const keyed = prop.startsWith('material.');
        const value = isMixed(v)
          ? '__mixed'
          : v === undefined
            ? ''
            : v === null
              ? '__none'
              : String(v);
        control = (
          <FieldRow label={name} title={common.title}>
            <select
              aria-label={name}
              disabled={ctx.readOnly}
              value={value}
              onChange={(e) => {
                const x = e.target.value;
                if (x === '') resetAll(ctx, prop);
                else set(x === '__none' ? null : x, true);
              }}
            >
              {isMixed(v) && <option value="__mixed">—</option>}
              {keyed && <option value="">{gltfLabel ?? '(from glTF)'}</option>}
              <option value="__none">(none)</option>
              {typeof v === 'string' && !options.some((o) => o.id === v) && (
                <option value={v}>{v} (missing)</option>
              )}
              {options.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          </FieldRow>
        );
        break;
      }
      case 'string':
      case 'text':
        control = (
          <TextField
            {...common}
            value={isMixed(v) ? MIXED : v === null || v === undefined ? '' : String(v)}
            onChange={(s) => set(s, true)}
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
    <div
      className={`prop-row${isInherited ? ' gltf-inherited' : isDefault ? ' default-value' : ''}`}
      data-prop={prop}
    >
      <ValueKindBadge
        value={isMixed(a) ? undefined : a}
        propType={String(def.type)}
        displayed={displayed ?? (isMixed(v) ? undefined : v)}
        sources={ctx.actions.valueKindSources()}
        place={{ docId: ctx.docId, nodeId: ctx.nodes[0]!.id, prop }}
        disabled={ctx.readOnly || isMixed(a)}
        onSet={(next) => set(next, true)}
        onLiteral={() => setPlain(ctx, prop, String(def.type), inherited ?? def.default)}
      />
      {control}
      <ResetButton ctx={ctx} prop={prop} />
    </div>
  );
}

/**
 * A vec3 row with badge and reset; bound values show read-only. With `inheritedTitle`, an unset
 * value shows `fallback` greyed (an override key whose absence means "no change").
 */
function Vec3Row({
  ctx,
  prop,
  fallback,
  step,
  label,
  inheritedTitle,
}: {
  ctx: Ctx;
  prop: string;
  fallback: Vec3;
  step: number;
  label?: string;
  inheritedTitle?: string;
}) {
  const a = authored(ctx, prop);
  const kind = isMixed(a) ? 'literal' : kindOf(a);
  const single = ctx.nodes.length === 1 ? ctx.nodes[0]! : null;
  const displayed = single ? ctx.shown(single.id, prop) : undefined;
  const inherited = inheritedTitle !== undefined && a === undefined;
  const name = label ?? prop;
  return (
    <div
      className={`prop-row${inherited ? ' gltf-inherited' : ''}`}
      data-prop={prop}
      title={inherited ? inheritedTitle : undefined}
    >
      <ValueKindBadge
        value={isMixed(a) ? undefined : a}
        propType="vec3"
        displayed={displayed ?? (isMixed(a) || a === undefined ? fallback : a)}
        sources={ctx.actions.valueKindSources()}
        place={{ docId: ctx.docId, nodeId: ctx.nodes[0]!.id, prop }}
        disabled={ctx.readOnly || isMixed(a)}
        onSet={(next) => setAll(ctx, prop, next, true)}
        onLiteral={() => setPlain(ctx, prop, 'vec3', fallback)}
      />
      {kind === 'literal' ? (
        <Vec3Control ctx={ctx} prop={prop} label={name} fallback={fallback} step={step} />
      ) : (
        <FieldRow label={name}>
          <span className="non-literal">
            <CodeText text={describe(a)} />
          </span>
        </FieldRow>
      )}
      <ResetButton ctx={ctx} prop={prop} />
    </div>
  );
}

// ---- sections ---------------------------------------------------------------------------------

function TransformSection({ ctx }: { ctx: Ctx }) {
  return (
    <section>
      <h3>3D Transform</h3>
      <Vec3Row ctx={ctx} prop="position" fallback={[0, 0, 0]} step={0.01} />
      <Vec3Row ctx={ctx} prop="rotation" fallback={[0, 0, 0]} step={1} />
      <Vec3Row ctx={ctx} prop="scale" fallback={[1, 1, 1]} step={0.01} />
      <PropRow ctx={ctx} prop="visible" />
    </section>
  );
}

/** What a model node's glTF contains: from its scene engine, else from the asset's stats. */
function readModelContents(
  engine: SceneEngineApi | undefined,
  node: NodeData,
): ModelContents | null {
  const asset = node.props?.asset;
  const assetDoc =
    typeof asset === 'string' ? useEditor.getState().session?.store.getDoc(asset) : undefined;
  return modelContents(engine?.modelInfo(node.id) ?? null, modelStatsOf(assetDoc?.data));
}

function ModelSection({ ctx, contents }: { ctx: Ctx; contents: ModelContents | null }) {
  const node = ctx.nodes[0]!;
  const dangling = contents ? danglingOverrides(node.props, contents) : [];
  return (
    <section>
      <h3>Model</h3>
      <PropRow ctx={ctx} prop="asset" />
      <PropRow ctx={ctx} prop="castShadow" greyDefault />
      <PropRow ctx={ctx} prop="receiveShadow" greyDefault />
      {contents?.triangles !== null && contents?.triangles !== undefined && (
        <p className="muted small model-facts">
          {contents.triangles.toLocaleString('en-US')} triangles · {contents.materials.length}{' '}
          materials · {contents.nodes.length} nodes · {contents.clips.length} clips
        </p>
      )}
      {!contents && typeof node.props?.asset === 'string' && (
        <p className="muted small">Open the scene to read the model&apos;s contents.</p>
      )}
      {dangling.length > 0 && (
        <p className="warning small" role="note">
          Not in the model (ignored): {dangling.join(', ')}
        </p>
      )}
    </section>
  );
}

function MaterialsSection({ ctx, contents }: { ctx: Ctx; contents: ModelContents }) {
  if (contents.materials.length === 0) return null;
  return (
    <section className="materials">
      <h3>Materials</h3>
      {!contents.loaded && (
        <p className="muted small">
          glTF values appear once the model has loaded in its scene tab.
        </p>
      )}
      {contents.materials.map((m) => {
        const overrides = MATERIAL_PARAMS.filter(
          (p) => ctx.recorded.value(ctx.nodes[0]!, materialKey(m.name, p)) !== undefined,
        ).length;
        return (
          <details key={m.name} className="material-block" open={contents.materials.length <= 3}>
            <summary>
              {m.gltf && (
                <span
                  className="swatch"
                  style={{ background: `#${m.gltf.baseColor.replace('#', '').slice(0, 6)}` }}
                />
              )}
              <span className="material-name">{m.name}</span>
              {overrides > 0 && (
                <span className="override-count" title="Overridden params">
                  {overrides}
                </span>
              )}
            </summary>
            {MATERIAL_PARAMS.map((param) => (
              <PropRow
                key={param}
                ctx={ctx}
                prop={materialKey(m.name, param)}
                label={param}
                inherited={gltfMaterialValue(m.gltf, param)}
                gltfLabel={param === 'baseColorMap' ? gltfTextureLabel(m.gltf) : undefined}
              />
            ))}
          </details>
        );
      })}
    </section>
  );
}

/** Default of the part transform overrides: the glTF node's own transform, unchanged. */
const PART_IDENTITY: Record<(typeof PART_TRANSFORMS)[number], Vec3> = {
  position: [0, 0, 0],
  rotation: [0, 0, 0],
  scale: [1, 1, 1],
};

/**
 * P1 part transform overrides of one glTF node (02 § 2.14.2): position, rotation and scale
 * relative to the node's own transform in the glTF; unset ones show the identity greyed.
 */
function PartTransformRows({ ctx, name }: { ctx: Ctx; name: string }) {
  return (
    <>
      {PART_TRANSFORMS.map((t) => (
        <Vec3Row
          key={t}
          ctx={ctx}
          prop={partKey(name, t)}
          label={t}
          fallback={PART_IDENTITY[t]}
          step={t === 'rotation' ? 1 : 0.01}
          inheritedTitle={`Relative to the glTF node's own transform; editing it adds the override ${partKey(name, t)}`}
        />
      ))}
    </>
  );
}

/** True if any part transform override of a glTF node is set on the model node. */
function partMoved(ctx: Ctx, node: NodeData, name: string): boolean {
  return PART_TRANSFORMS.some((t) => ctx.recorded.value(node, partKey(name, t)) !== undefined);
}

function PartsSection({ ctx, contents }: { ctx: Ctx; contents: ModelContents }) {
  const node = ctx.nodes[0]!;
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const sel = useEditor((s) => docView(s, ctx.docId).selection);
  const part = useScene3d((s) => selectedPart(s.part[ctx.docId], sel));
  if (contents.nodes.length === 0) return null;
  const toggle = (name: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  const q = filter.trim().toLowerCase();
  const rows = q ? contents.nodes.filter((r) => r.name.toLowerCase().includes(q)) : contents.nodes;
  return (
    <section className="parts">
      <h3>Parts</h3>
      {contents.nodes.length > 12 && (
        <input
          className="parts-filter"
          aria-label="Filter parts"
          placeholder="Filter parts"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      )}
      <ul className="part-list" role="list">
        {rows.map((r) => {
          const key = partKey(r.name, 'visible');
          const own = ctx.recorded.value(node, key);
          const literal = own === undefined || typeof own === 'boolean';
          const visible = own !== false;
          const selected = part?.name === r.name;
          const moved = partMoved(ctx, node, r.name);
          const expanded = open.has(r.name);
          const rowItem = (
            <li
              key={r.name}
              className={`part-row${selected ? ' selected' : ''}${own !== undefined || moved ? ' overridden' : ''}`}
              style={{ paddingLeft: 4 + (q ? 0 : r.depth * 12) }}
            >
              <button
                type="button"
                className="part-expand"
                aria-expanded={expanded}
                aria-label={`${r.name} transform`}
                title="Position, rotation and scale overrides (relative to the glTF node)"
                onClick={() => toggle(r.name)}
              >
                {expanded ? '▾' : '▸'}
              </button>
              <input
                type="checkbox"
                aria-label={`${r.name} visible`}
                title={literal ? 'Visible (part.<node>.visible)' : `Bound: ${describe(own)}`}
                checked={visible}
                disabled={ctx.readOnly || !literal}
                onChange={(e) =>
                  setAll(
                    ctx,
                    key,
                    e.target.checked,
                    true,
                    e.target.checked ? 'Show part' : 'Hide part',
                  )
                }
              />
              <button
                type="button"
                className="part-name"
                title="Select this part"
                onClick={() => selectPart(ctx.docId, node.id, r.name)}
              >
                {r.name}
              </button>
              {moved && (
                <span className="part-moved" title="Moved by part transform overrides">
                  ⤧
                </span>
              )}
              {own !== undefined && (
                <button
                  type="button"
                  className="reset part-reset"
                  title="Remove the override"
                  aria-label={`Reset ${key}`}
                  disabled={ctx.readOnly}
                  onClick={() => resetAll(ctx, key)}
                >
                  ↺
                </button>
              )}
            </li>
          );
          return expanded ? (
            <Fragment key={r.name}>
              {rowItem}
              <li
                className="part-transform"
                style={{ paddingLeft: 4 + (q ? 0 : r.depth * 12) + 18 }}
              >
                <PartTransformRows ctx={ctx} name={r.name} />
              </li>
            </Fragment>
          ) : (
            rowItem
          );
        })}
      </ul>
    </section>
  );
}

function ClipsSection({ ctx, contents }: { ctx: Ctx; contents: ModelContents }) {
  const node = ctx.nodes[0]!;
  const playing = useScene3d((s) => s.previewing[`${ctx.docId}/${node.id}`] ?? null);
  if (contents.clips.length === 0) return null;
  const engine = ctx.engine;
  const toggle = (clip: string) => {
    const next = playing === clip ? null : clip;
    engine?.previewClip(node.id, next);
    useScene3d.getState().setPreviewing(ctx.docId, node.id, next);
  };
  return (
    <section className="clips">
      <h3>Clips</h3>
      <ul className="clip-list" role="list">
        {contents.clips.map((c) => (
          <li key={c.name} className={`clip-row${playing === c.name ? ' playing' : ''}`}>
            <button
              type="button"
              className="clip-play"
              aria-label={playing === c.name ? `Stop ${c.name}` : `Preview ${c.name}`}
              title={engine ? 'Preview on the canvas (not saved)' : 'Open the scene tab to preview'}
              disabled={!engine}
              onClick={() => toggle(c.name)}
            >
              {playing === c.name ? '■' : '▶'}
            </button>
            <span className="clip-name">{c.name}</span>
            {c.durationMs !== null && (
              <span className="muted">{(c.durationMs / 1000).toFixed(2)} s</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function SelectedPartSection({ ctx, name }: { ctx: Ctx; name: string }) {
  return (
    <section className="selected-part">
      <h3>Part · {name}</h3>
      <PropRow ctx={ctx} prop={partKey(name, 'visible')} label="visible" inherited={true} />
      <PartTransformRows ctx={ctx} name={name} />
      <p className="muted small">
        Part overrides act on this glTF node of the model, relative to its own transform (02 §
        2.14.2).
      </p>
    </section>
  );
}

function CameraSection({ ctx }: { ctx: Ctx }) {
  const single = ctx.nodes.length === 1 ? ctx.nodes[0]! : null;
  const projection = authored(ctx, 'projection');
  const ortho = projection === 'orthographic';
  const target = authored(ctx, 'target');
  const throughId = useScene3d((s) => s.viewThrough[ctx.docId] ?? null);
  return (
    <section>
      <h3>Camera</h3>
      <PropRow ctx={ctx} prop="projection" />
      {!ortho && <PropRow ctx={ctx} prop="fov" step={1} />}
      {(ortho || isMixed(projection)) && <PropRow ctx={ctx} prop="orthoHeight" />}
      <PropRow ctx={ctx} prop="near" />
      <PropRow ctx={ctx} prop="far" step={1} />
      {target === null || target === undefined ? (
        <FieldRow label="target" title="When set, the camera looks at it and rotation is ignored">
          <button
            type="button"
            className="link"
            disabled={ctx.readOnly}
            onClick={() =>
              setAll(ctx, 'target', [...DEFAULT_CAMERA.target], true, 'Set camera target')
            }
          >
            Look at a point
          </button>
          <span className="muted"> (uses rotation)</span>
        </FieldRow>
      ) : (
        <div className="target-row">
          <Vec3Row ctx={ctx} prop="target" fallback={[0, 0, 0]} step={0.01} />
          <button
            type="button"
            className="link"
            disabled={ctx.readOnly}
            title="Use rotation instead"
            onClick={() => setAll(ctx, 'target', null, true, 'Clear camera target')}
          >
            Clear
          </button>
        </div>
      )}
      {single && sceneViewFor(ctx.docId) && (
        <button
          type="button"
          className="secondary"
          aria-pressed={throughId === single.id}
          onClick={() =>
            useScene3d
              .getState()
              .setViewThrough(ctx.docId, throughId === single.id ? null : single.id)
          }
        >
          {throughId === single.id ? 'Back to editor camera' : 'View through this camera'}
        </button>
      )}
    </section>
  );
}

function LightSection({ ctx }: { ctx: Ctx }) {
  const kinds = new Set(
    ctx.nodes.map((n) => (ctx.recorded.value(n, 'kind') as string | undefined) ?? 'directional'),
  );
  const only = kinds.size === 1 ? [...kinds][0] : null;
  return (
    <section>
      <h3>Light</h3>
      <PropRow ctx={ctx} prop="kind" />
      <PropRow ctx={ctx} prop="color" />
      <PropRow ctx={ctx} prop="intensity" />
      {(only === 'point' || only === 'spot') && <PropRow ctx={ctx} prop="range" />}
      {only === 'spot' && <PropRow ctx={ctx} prop="spotAngle" step={1} />}
      {only === 'spot' && <PropRow ctx={ctx} prop="penumbra" />}
      {(only === 'directional' || authored(ctx, 'castShadow') === true) && (
        <ShadowLightRows ctx={ctx} directional={only === 'directional'} />
      )}
    </section>
  );
}

const SHADOW_MAP_SIZES = [256, 512, 1024, 2048, 4096] as const;

/**
 * Shadows of a directional light (02 § 2.14.2, 05 § 5.12, P1): `castShadow`, then the map size,
 * the biases and the covered area (fitted to the casters, or a fixed square).
 */
function ShadowLightRows({ ctx, directional }: { ctx: Ctx; directional: boolean }) {
  const cast = authored(ctx, 'castShadow');
  const size = authored(ctx, 'shadowMapSize');
  const extent = authored(ctx, 'shadowExtent');
  const fitted = extent === undefined || extent === null;
  return (
    <div className="shadow-rows">
      <h4>Shadows</h4>
      {!directional && (
        <p className="warning small" role="note">
          Only directional lights cast shadows (one per scene).
        </p>
      )}
      <PropRow ctx={ctx} prop="castShadow" greyDefault />
      {cast === true && directional && (
        <>
          <div className={`prop-row${size === undefined ? ' default-value' : ''}`}>
            <span className="kind-badge kind-literal">•</span>
            <FieldRow
              label="shadowMapSize"
              title="Side of the square shadow map, texels (05 § 5.12)"
            >
              <select
                aria-label="shadowMapSize"
                disabled={ctx.readOnly || isMixed(size)}
                value={typeof size === 'number' ? String(size) : '2048'}
                onChange={(e) => setAll(ctx, 'shadowMapSize', Number(e.target.value), true)}
              >
                {SHADOW_MAP_SIZES.map((n) => (
                  <option key={n} value={n}>
                    {n} × {n}
                  </option>
                ))}
              </select>
            </FieldRow>
            {size !== undefined && !isMixed(size) && (
              <button
                type="button"
                className="reset"
                title="Reset to default"
                aria-label="Reset shadowMapSize"
                disabled={ctx.readOnly}
                onClick={() => resetAll(ctx, 'shadowMapSize')}
              >
                ↺
              </button>
            )}
          </div>
          <PropRow ctx={ctx} prop="shadowBias" step={0.0001} digits={5} greyDefault />
          <PropRow ctx={ctx} prop="shadowNormalBias" step={0.005} digits={3} greyDefault />
          <div className={`prop-row${fitted ? ' default-value' : ''}`}>
            <span className="kind-badge kind-literal">•</span>
            <CheckboxField
              label="fit to casters"
              title="The shadow map covers the shadow casters at every draw; off: a fixed square around the light (shadowExtent)"
              value={isMixed(extent) ? MIXED : fitted}
              disabled={ctx.readOnly}
              onChange={(b) =>
                b ? resetAll(ctx, 'shadowExtent') : setAll(ctx, 'shadowExtent', 10, true)
              }
            />
          </div>
          {!fitted && <PropRow ctx={ctx} prop="shadowExtent" step={0.5} />}
        </>
      )}
    </div>
  );
}

/**
 * A 3D behavior (02 § 2.14.3, P1): `orbit` on a camera, `pickable` on a model. Add/remove, and its
 * fields from props.json; unset fields show their default greyed.
 */
function Behavior3DBlock({ ctx, name, label }: { ctx: Ctx; name: string; label: string }) {
  const node = ctx.nodes.length === 1 ? ctx.nodes[0]! : null;
  const def = getBehaviorDef(name);
  if (node === null || def === undefined) return null;
  const raw = (node.behaviors as Record<string, unknown> | undefined)?.[name];
  const config =
    raw !== null && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : null;
  const set = (next: Record<string, unknown> | undefined) =>
    ctx.actions.setBehavior(ctx.docId, node.id, name, next);
  if (config === null) {
    return (
      <button
        type="button"
        className="secondary small-btn behavior-add"
        disabled={ctx.readOnly}
        title={def.description}
        onClick={() => set({})}
      >
        + {label} (P1)
      </button>
    );
  }
  return (
    <div className="behavior" data-behavior={name}>
      <div className="behavior-head">
        <strong>{label}</strong>
        <span className="spacer" />
        <button
          type="button"
          className="icon-btn"
          title={`Remove ${label}`}
          aria-label={`Remove ${label}`}
          disabled={ctx.readOnly}
          onClick={() => set(undefined)}
        >
          ✕
        </button>
      </div>
      {Object.entries(def.fields).map(([key, field]) => {
        const own = Object.hasOwn(config, key);
        const value = own ? config[key] : field.default;
        const update = (v: unknown) => set({ ...config, [key]: v });
        const reset = () => {
          const next = { ...config };
          delete next[key];
          set(next);
        };
        const title = field.notes ?? undefined;
        const control =
          field.type === 'boolean' ? (
            <CheckboxField
              label={key}
              title={title}
              value={value === true}
              disabled={ctx.readOnly}
              onChange={(b) => update(b)}
            />
          ) : (
            <NumberField
              label={key}
              title={value === null ? `${title ?? ''} (none)`.trim() : title}
              value={typeof value === 'number' ? value : MIXED}
              min={field.min ?? undefined}
              max={field.max ?? undefined}
              step={1}
              digits={2}
              disabled={ctx.readOnly}
              onChange={(n, final) => {
                if (final) update(n);
              }}
            />
          );
        return (
          <div key={key} className={`prop-row${own ? '' : ' default-value'}`} data-field={key}>
            <span className="kind-badge kind-literal">•</span>
            {control}
            {own && (
              <button
                type="button"
                className="reset"
                title="Reset to default"
                aria-label={`Reset ${key}`}
                disabled={ctx.readOnly}
                onClick={reset}
              >
                ↺
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Behaviors of a 3D node (02 § 2.14.3): `orbit` on cameras, `pickable` on models. */
function Behaviors3DSection({ ctx }: { ctx: Ctx }) {
  if (ctx.nodes.length !== 1) return null;
  const type = ctx.nodes[0]!.type;
  if (type !== 'camera' && type !== 'model') return null;
  return (
    <section aria-label="Behaviors">
      <h3>Behaviors</h3>
      {type === 'camera' ? (
        <>
          <Behavior3DBlock ctx={ctx} name="orbit" label="Orbit" />
          <p className="muted small-note">
            Play only: drag to orbit, wheel or pinch to zoom. A state change or setProperty of the
            camera takes over from the orbit.
          </p>
        </>
      ) : (
        <>
          <Behavior3DBlock ctx={ctx} name="pickable" label="Pickable" />
          <p className="muted small-note">
            Taps raise press, release, click, longPress and cancel with event.node, part, point and
            distance. A press trigger here or on a 3D group above also makes it pickable.
          </p>
        </>
      )}
    </section>
  );
}

function EnvironmentSection({ ctx }: { ctx: Ctx }) {
  const bg = authored(ctx, 'background') ?? 'color';
  return (
    <section>
      <h3>Environment</h3>
      <PropRow ctx={ctx} prop="envMap" />
      <PropRow ctx={ctx} prop="envIntensity" />
      <PropRow ctx={ctx} prop="envRotation" step={1} />
      <PropRow ctx={ctx} prop="background" />
      {bg === 'color' && <PropRow ctx={ctx} prop="backgroundColor" />}
      {bg === 'environment' && <PropRow ctx={ctx} prop="backgroundBlur" />}
      <h4>Shadows</h4>
      <PropRow ctx={ctx} prop="shadowCatcher" step={0.05} greyDefault />
    </section>
  );
}

/** Sections for selected 3D nodes (all of one document). */
export function Inspector3D({
  docId,
  nodes,
  readOnly,
  actions,
}: {
  docId: string;
  nodes: readonly NodeData[];
  readOnly: boolean;
  actions: Inspector3DActions;
}) {
  const engine = useSceneEngine(docId);
  const sel = useEditor((s) => docView(s, docId).selection);
  const part = useScene3d((s) => selectedPart(s.part[docId], sel));
  const types = [...new Set(nodes.map((n) => n.type))];
  const only = types.length === 1 ? types[0]! : null;
  const shown = (id: string, prop: string) => engine?.displayed(id, prop);
  const data = useEditor.getState().session?.store.getDoc(docId)?.data;
  const recorded = recordedProps(data, useRecording(docId), nodes, shown);
  const ctx = (type: string): Ctx => ({
    docId,
    type,
    nodes,
    readOnly,
    actions,
    engine,
    shown,
    recorded,
  });
  const single = nodes.length === 1 ? nodes[0]! : null;
  const contents = single && single.type === 'model' ? readModelContents(engine, single) : null;
  return (
    <>
      {nodes.every((n) => hasTransform(n.type)) && <TransformSection ctx={ctx(types[0]!)} />}
      {single && single.type === 'model' && (
        <>
          {part && <SelectedPartSection ctx={ctx('model')} name={part.name} />}
          <ModelSection ctx={ctx('model')} contents={contents} />
          {contents && <MaterialsSection ctx={ctx('model')} contents={contents} />}
          {contents && <PartsSection ctx={ctx('model')} contents={contents} />}
          {contents && <ClipsSection ctx={ctx('model')} contents={contents} />}
        </>
      )}
      {only === 'camera' && <CameraSection ctx={ctx('camera')} />}
      {only === 'light' && <LightSection ctx={ctx('light')} />}
      {only === 'scene' && <EnvironmentSection ctx={ctx('scene')} />}
      {single && (single.type === 'camera' || single.type === 'model') && (
        <Behaviors3DSection ctx={ctx(single.type)} />
      )}
    </>
  );
}

// ---- viewport3d (02 § 2.6.13) -----------------------------------------------------------------

/** Viewport section of a `viewport3d` node: scene, camera and rendering settings, and params. */
export function ViewportSection({
  docId,
  node,
  readOnly,
  actions,
}: {
  docId: string;
  node: NodeData;
  readOnly: boolean;
  actions: Inspector3DActions;
}) {
  const session = useEditor((s) => s.session);
  const sceneId = typeof node.scene === 'string' ? node.scene : '';
  const scenes = (session?.store.listDocs('scene3d') ?? []).map((d) => ({
    id: d.id,
    name: typeof d.data.name === 'string' ? d.data.name : d.id,
  }));
  const sceneDoc = sceneId ? session?.store.getDoc(sceneId) : undefined;
  const sceneRoot = (sceneDoc?.data as { root?: NodeData } | undefined)?.root ?? null;
  const cams = cameraNodes(sceneRoot);
  const shown = (id: string, prop: string) => engineFor(docId)?.displayed(id, prop);
  const data = session?.store.getDoc(docId)?.data;
  const recorded = recordedProps(data, useRecording(docId), [node], shown);
  const current = recorded.value(node, 'camera');
  const choices = [
    { value: '', label: cams[0] ? `(first camera: ${cams[0].name})` : '(first camera)' },
    ...cams.map((c) => ({ value: c.name, label: c.name })),
  ];
  if (typeof current === 'string' && current !== '' && !cams.some((c) => c.name === current))
    choices.push({ value: current, label: `${current} (missing)` });
  const ctx: Ctx = {
    docId,
    type: 'viewport3d',
    nodes: [node],
    readOnly,
    actions,
    engine: undefined,
    shown,
    recorded,
  };
  const params = (node.params ?? {}) as Record<string, unknown>;
  const defs = sceneId ? actions.componentParams(sceneId) : {};
  // While a state is pinned, the scene's params are recorded in it, as an instance's are.
  const pinned = usePinnedParams(docId, node.id);
  return (
    <section className="viewport-section">
      <h3>Viewport</h3>
      <FieldRow label="scene">
        <select
          aria-label="Scene"
          disabled={readOnly}
          value={sceneId}
          onChange={(e) =>
            actions.setNodeField(docId, node.id, 'scene', e.target.value || undefined)
          }
        >
          {(sceneId === '' || !scenes.some((s) => s.id === sceneId)) && (
            <option value={sceneId}>{sceneId === '' ? '(choose)' : `${sceneId} (missing)`}</option>
          )}
          {scenes.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        {sceneDoc && (
          <button
            type="button"
            className="secondary small-btn"
            title="Open the scene"
            aria-label="Open the scene"
            onClick={() => actions.openDoc(sceneId)}
          >
            ↗
          </button>
        )}
      </FieldRow>
      <PropRow ctx={ctx} prop="camera" choices={choices} />
      <PropRow ctx={ctx} prop="toneMapping" />
      <PropRow ctx={ctx} prop="exposure" />
      <PropRow ctx={ctx} prop="renderScale" step={0.05} />
      <PropRow ctx={ctx} prop="antialias" />
      <PropRow ctx={ctx} prop="transparent" />
      <PropRow ctx={ctx} prop="renderMode" />
      <BloomRows ctx={ctx} />
      {Object.keys(defs).length > 0 && <h3>Scene params</h3>}
      {Object.entries(defs).map(([name, def]) => (
        <SceneParamRow
          key={name}
          name={name}
          def={def}
          value={pinned?.has(name) ? pinned.get(name) : params[name]}
          readOnly={readOnly}
          onSet={(v, final) => actions.setParam(docId, node.id, 'params', name, v, final)}
        />
      ))}
    </section>
  );
}

const BLOOM_FIELDS = [
  { key: 'strength', step: 0.05, min: 0, max: undefined, note: 'Glow intensity' },
  { key: 'radius', step: 0.05, min: 0, max: 1, note: '0 = a tight glow … 1 = a wide one' },
  {
    key: 'threshold',
    step: 0.05,
    min: 0,
    max: undefined,
    note: 'Light above this luminance glows (linear, after exposure, before tone mapping)',
  },
] as const;

/** A viewport's `bloom` (02 § 2.6.13, P1): on/off, and its fields with their defaults greyed. */
function BloomRows({ ctx }: { ctx: Ctx }) {
  const a = authored(ctx, 'bloom');
  if (isMixed(a) || (a !== undefined && a !== null && kindOf(a) !== 'literal')) {
    return <PropRow ctx={ctx} prop="bloom" />;
  }
  const obj =
    a !== undefined && a !== null && typeof a === 'object' && !Array.isArray(a)
      ? (a as Record<string, unknown>)
      : null;
  const defaults = getObjectDefaults('bloom') ?? {};
  return (
    <div className="bloom-rows">
      <div className={`prop-row${obj === null ? ' default-value' : ''}`} data-prop="bloom">
        <span className="kind-badge kind-literal">•</span>
        <CheckboxField
          label="bloom"
          title="Glow around bright light (P1), computed before tone mapping"
          value={obj !== null}
          disabled={ctx.readOnly}
          onChange={(on) =>
            on ? setAll(ctx, 'bloom', {}, true, 'Turn bloom on') : resetAll(ctx, 'bloom')
          }
        />
      </div>
      {obj !== null &&
        BLOOM_FIELDS.map((b) => {
          const own = typeof obj[b.key] === 'number';
          const value = own ? (obj[b.key] as number) : Number(defaults[b.key] ?? 0);
          return (
            <div
              key={b.key}
              className={`prop-row bloom-field${own ? '' : ' default-value'}`}
              data-prop={`bloom.${b.key}`}
            >
              <span className="kind-badge kind-literal">•</span>
              <NumberField
                label={b.key}
                title={own ? b.note : `${b.note} (default)`}
                value={value}
                min={b.min}
                max={b.max}
                step={b.step}
                digits={2}
                disabled={ctx.readOnly}
                onChange={(n, final) =>
                  setAll(ctx, 'bloom', { ...obj, [b.key]: n }, final, `Change bloom ${b.key}`)
                }
              />
              {own && (
                <button
                  type="button"
                  className="reset"
                  title="Reset to default"
                  aria-label={`Reset bloom ${b.key}`}
                  disabled={ctx.readOnly}
                  onClick={() => {
                    const next = { ...obj };
                    delete next[b.key];
                    setAll(ctx, 'bloom', next, true, `Reset bloom ${b.key}`);
                  }}
                >
                  ↺
                </button>
              )}
            </div>
          );
        })}
    </div>
  );
}

function SceneParamRow({
  name,
  def,
  value,
  readOnly,
  onSet,
}: {
  name: string;
  def: SceneParamDef;
  value: unknown;
  readOnly: boolean;
  /** `final`: false for the steps of a gesture. */
  onSet(v: unknown, final?: boolean): void;
}) {
  const v = value === undefined ? def.default : value;
  const common = {
    label: name,
    disabled: readOnly,
    title: value === undefined ? 'Scene default' : undefined,
  };
  let control: ReactNode;
  if (kindOf(value) !== 'literal')
    control = (
      <FieldRow label={name}>
        <span className="non-literal">
          <CodeText text={describe(value)} />
        </span>
      </FieldRow>
    );
  else if (def.type === 'number' || def.type === 'integer')
    control = (
      <NumberField
        {...common}
        value={typeof v === 'number' ? v : 0}
        onChange={(n, final) => onSet(def.type === 'integer' ? Math.round(n) : n, final)}
      />
    );
  else if (def.type === 'boolean')
    control = <CheckboxField {...common} value={v === true} onChange={(b) => onSet(b)} />;
  else if (def.type === 'color')
    control = (
      <ColorField
        {...common}
        value={typeof v === 'string' ? v : MIXED}
        onChange={(c, final) => onSet(c, final)}
      />
    );
  else if (def.type === 'enum')
    control = (
      <SelectField
        {...common}
        value={String(v ?? '')}
        options={def.values ?? []}
        onChange={(x) => onSet(x)}
      />
    );
  else
    control = (
      <TextField
        {...common}
        value={v === null || v === undefined ? '' : String(v)}
        onChange={(text) => onSet(text)}
      />
    );
  return (
    <div className={`prop-row${value === undefined ? ' inherited' : ''}`}>
      <span className="kind-badge kind-literal">•</span>
      {control}
      {value !== undefined && (
        <button
          type="button"
          className="reset"
          title="Back to the scene default"
          aria-label={`Reset ${name}`}
          disabled={readOnly}
          onClick={() => onSet(undefined)}
        >
          ↺
        </button>
      )}
    </div>
  );
}
