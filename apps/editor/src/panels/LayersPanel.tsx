/**
 * Layers panel (07 § 7.4): the active document's node tree. Rows show a type icon, the name,
 * and lock and design-time-hide toggles. Click selects (Shift/Ctrl add), double-click renames,
 * drag reorders or reparents. Rows are listed top-most first, like design tools.
 *
 * In scenes (07 § 7.14), a `model` node expands to its glTF-internal nodes: read-only rows that
 * select a part of the model, for part overrides.
 */
import { memo, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';

import { ancestry, isContainer, rootNode, walk, type NodeData } from '../project/nodes';
import {
  PART_TRANSFORMS,
  modelContents,
  modelStatsOf,
  partKey,
  type GltfNodeRow,
} from '../scene3d/model-info';
import type { SceneEngineApi } from '../scene3d/scene-engine';
import { useSceneEngine } from '../scene3d/scene-registry';
import { selectPart, selectedPart, useScene3d } from '../scene3d/scene-store';
import { docView, useEditor } from '../state/editor-store';
import './layers3d.css';

export interface LayersActions {
  renameNode(docId: string, nodeId: string, name: string): void;
  setEditorFlags(
    docId: string,
    nodeIds: readonly string[],
    flags: { locked?: boolean; hidden?: boolean },
  ): void;
  /** Moves nodes into `parentId` at child index `index` (paint order). */
  moveNodes(docId: string, nodeIds: readonly string[], parentId: string, index: number): void;
}

/** Badges for a row (07 § 7.4): state overrides, bindings and triggers. */
export function nodeBadges(
  node: NodeData,
  stateTargets: ReadonlySet<string>,
): { key: string; glyph: string; title: string }[] {
  const out: { key: string; glyph: string; title: string }[] = [];
  if (stateTargets.has(node.id)) out.push({ key: 's', glyph: 'S', title: 'Changed by states' });
  const values = [
    ...Object.values(node.props ?? {}),
    ...Object.values((node.params as Record<string, unknown> | undefined) ?? {}),
  ];
  if (values.some((v) => v !== null && typeof v === 'object' && '$bind' in v))
    out.push({ key: 'b', glyph: 'ƒ', title: 'Has bindings' });
  if (Array.isArray(node.triggers) && node.triggers.length > 0)
    out.push({ key: 't', glyph: '⚡', title: `${node.triggers.length} trigger(s)` });
  return out;
}

/** Node ids that a document's states override. */
export function stateTargetsOf(data: Readonly<Record<string, unknown>> | undefined): Set<string> {
  const out = new Set<string>();
  const groups = data?.stateGroups;
  if (!Array.isArray(groups)) return out;
  for (const g of groups as { states?: { overrides?: { target?: unknown }[] }[] }[])
    for (const st of g.states ?? [])
      for (const o of st.overrides ?? []) if (typeof o.target === 'string') out.add(o.target);
  return out;
}

/** The document an instance, repeater or navigator node shows, for its greyed source label. */
function sourceDocId(node: NodeData): string | null {
  if (node.type === 'instance' && typeof node.component === 'string') return node.component;
  if (node.type === 'repeater' && typeof node.template === 'string') return node.template;
  if (node.type === 'navigator' && typeof node.props?.initialScreen === 'string')
    return node.props.initialScreen;
  if (node.type === 'viewport3d' && typeof node.scene === 'string') return node.scene;
  return null;
}

/** What a drag of layers carries; its data is the id of the row. */
const LAYER_DRAG_TYPE = 'application/x-hmicraft-layer';

const ICON: Record<string, string> = {
  group: '▣',
  rect: '▭',
  ellipse: '◯',
  arc: '◔',
  text: 'T',
  image: '🖼',
  path: '✎',
  instance: '◈',
  repeater: '☰',
  navigator: '⧉',
  viewport3d: '⬚',
  scene: '⬡',
  group3d: '▣',
  model: '⬢',
  camera: '🎥',
  light: '💡',
};

/** The glTF nodes of a model node: from its scene engine, else the asset's import stats. */
export function gltfChildren(
  node: NodeData,
  engine: SceneEngineApi | undefined,
  assetData: (id: string) => unknown,
): GltfNodeRow[] {
  if (node.type !== 'model') return [];
  const asset = node.props?.asset;
  const stats = typeof asset === 'string' ? modelStatsOf(assetData(asset)) : null;
  return modelContents(engine?.modelInfo(node.id) ?? null, stats)?.nodes ?? [];
}

interface Row {
  node: NodeData;
  parent: NodeData | null;
  index: number;
  depth: number;
}

/** A glTF-internal node shown under its model (read-only). */
interface PartRow {
  model: NodeData;
  name: string;
  depth: number;
}

/**
 * Rows in display order: children reversed (top-most first), collapsed subtrees skipped. Model
 * nodes listed in `openModels` are followed by their glTF nodes, in glTF tree order.
 */
function rows(
  root: NodeData,
  collapsed: ReadonlySet<string>,
  openModels: ReadonlySet<string> = new Set(),
  parts: (model: NodeData) => readonly GltfNodeRow[] = () => [],
): (Row | PartRow)[] {
  const out: (Row | PartRow)[] = [];
  const visit = (node: NodeData, parent: NodeData | null, index: number, depth: number) => {
    out.push({ node, parent, index, depth });
    if (node.type === 'model' && openModels.has(node.id))
      for (const p of parts(node))
        out.push({ model: node, name: p.name, depth: depth + 1 + p.depth });
    if (collapsed.has(node.id)) return;
    const kids = node.children ?? [];
    for (let i = kids.length - 1; i >= 0; i--) visit(kids[i]!, node, i, depth + 1);
  };
  visit(root, null, 0, 0);
  return out;
}

const stateTargetCache = new WeakMap<object, ReadonlySet<string>>();
const NO_TARGETS: ReadonlySet<string> = new Set();

/**
 * `stateTargetsOf`, kept per document version (documents are immutable): rows compare it by
 * identity, so it must only change with the document.
 */
function stateTargetsCached(
  data: Readonly<Record<string, unknown>> | undefined,
): ReadonlySet<string> {
  if (data === undefined) return NO_TARGETS;
  let out = stateTargetCache.get(data);
  if (out === undefined) {
    out = stateTargetsOf(data);
    stateTargetCache.set(data, out);
  }
  return out;
}

type DropWhere = 'before' | 'after' | 'into';

/** Where a drag over a row would drop: above, below or into it (by the pointer's height). */
function dropWhere(e: DragEvent, row: Row): DropWhere {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  const f = (e.clientY - r.top) / r.height;
  const container = isContainer(row.node.type);
  return row.parent === null
    ? 'into'
    : container && f > 0.25 && f < 0.75
      ? 'into'
      : f < 0.5
        ? 'before'
        : 'after';
}

/**
 * What node rows do. One object while the document and the actions stay the same: it reads the
 * selection when it acts, so a selection change does not re-render every row.
 */
interface RowHandlers {
  select(id: string, add: boolean): void;
  dragStart(e: DragEvent, id: string, selected: boolean): void;
  dragOver(e: DragEvent, row: Row): void;
  dragLeave(): void;
  drop(e: DragEvent, row: Row): void;
  startRename(id: string): void;
  endRename(id: string, name: string, previous: string): void;
  cancelRename(): void;
  toggle(node: NodeData): void;
  setFlags(id: string, flags: { locked?: boolean; hidden?: boolean }): void;
}

interface LayerRowProps {
  node: NodeData;
  parent: NodeData | null;
  index: number;
  depth: number;
  selected: boolean;
  /** A glTF part of this model is selected. */
  partParent: boolean;
  drop: DropWhere | null;
  renaming: boolean;
  expanded: boolean;
  /** Children (and glTF nodes of a model). */
  kids: number;
  readOnly: boolean;
  sourceName: string | null;
  assetLabel: string | null;
  stateTargets: ReadonlySet<string>;
  handlers: RowHandlers;
}

/**
 * A node row. Memoized (09 § 9.6, selection feedback ≤ 50 ms with 2,000 nodes): a selection
 * change re-renders the rows whose selection changed, not every row of the document; nodes are
 * immutable, so an edit re-renders the rows of the nodes it changed.
 */
const LayerRow = memo(function LayerRow(p: LayerRowProps) {
  const { node, handlers: h, readOnly } = p;
  const row: Row = { node, parent: p.parent, index: p.index, depth: p.depth };
  const cls = [
    'layer-row',
    p.selected ? (p.partParent ? 'selected part-parent' : 'selected') : '',
    node.editor?.hidden ? 'hidden' : '',
    p.drop !== null ? `drop-${p.drop}` : '',
  ].join(' ');
  return (
    <div
      role="treeitem"
      aria-selected={p.selected}
      data-node-id={node.id}
      className={cls}
      style={{ paddingLeft: 6 + p.depth * 14 }}
      draggable={!readOnly && p.parent !== null}
      onDragStart={(e) => h.dragStart(e, node.id, p.selected)}
      onDragOver={(e) => h.dragOver(e, row)}
      onDragLeave={h.dragLeave}
      onDrop={(e) => h.drop(e, row)}
      onClick={(e) => h.select(node.id, e.shiftKey || e.ctrlKey || e.metaKey)}
      onDoubleClick={() => !readOnly && h.startRename(node.id)}
    >
      <button
        type="button"
        className="twisty"
        aria-label={p.expanded ? 'Collapse' : 'Expand'}
        style={{ visibility: p.kids > 0 ? 'visible' : 'hidden' }}
        onClick={(e) => {
          e.stopPropagation();
          h.toggle(node);
        }}
      >
        {p.expanded ? '▾' : '▸'}
      </button>
      <span className="type-icon" title={node.type}>
        {ICON[node.type] ?? '•'}
      </span>
      {p.renaming ? (
        <input
          className="rename"
          autoFocus
          defaultValue={node.name}
          onClick={(e) => e.stopPropagation()}
          onBlur={(e) => h.endRename(node.id, e.target.value, node.name)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
            if (e.key === 'Escape') h.cancelRename();
          }}
        />
      ) : (
        <span className="name">{node.name}</span>
      )}
      {p.sourceName !== null && (
        <span className="source-name" title="Source document">
          {p.sourceName}
        </span>
      )}
      {p.assetLabel !== null && (
        <span className="source-name" title="glTF asset">
          {p.assetLabel}
        </span>
      )}
      {nodeBadges(node, p.stateTargets).map((b) => (
        <span key={b.key} className={`layer-badge b-${b.key}`} title={b.title}>
          {b.glyph}
        </span>
      ))}
      {p.parent !== null && (
        <span className="row-toggles">
          <button
            type="button"
            className={node.editor?.locked ? 'on' : ''}
            title={node.editor?.locked ? 'Unlock' : 'Lock'}
            disabled={readOnly}
            onClick={(e) => {
              e.stopPropagation();
              h.setFlags(node.id, { locked: !node.editor?.locked });
            }}
          >
            {node.editor?.locked ? '🔒' : '🔓'}
          </button>
          <button
            type="button"
            className={node.editor?.hidden ? 'on' : ''}
            title={node.editor?.hidden ? 'Show in editor' : 'Hide in editor'}
            disabled={readOnly}
            onClick={(e) => {
              e.stopPropagation();
              h.setFlags(node.id, { hidden: !node.editor?.hidden });
            }}
          >
            {node.editor?.hidden ? '◌' : '●'}
          </button>
        </span>
      )}
    </div>
  );
});

export function LayersPanel({ actions }: { actions: LayersActions }) {
  const session = useEditor((s) => s.session);
  useEditor((s) => s.revision);
  const docId = useEditor((s) => s.activeDocId);
  const selection = useEditor((s) => docView(s, s.activeDocId).selection);
  const setSelection = useEditor((s) => s.setSelection);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [renaming, setRenaming] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ id: string; where: DropWhere } | null>(null);
  /** Model nodes whose glTF nodes are shown (collapsed by default: models can have many). */
  const [openModels, setOpenModels] = useState<ReadonlySet<string>>(new Set());
  const engine = useSceneEngine(docId);
  const part = useScene3d((s) => (docId ? selectedPart(s.part[docId], selection) : null));
  const listRef = useRef<HTMLDivElement>(null);
  const collapsedNow = useRef(collapsed);
  useEffect(() => {
    collapsedNow.current = collapsed;
  }, [collapsed]);
  /** A row to show once the groups above it are open. */
  const reveal = useRef<string | null>(null);

  const doc = docId ? session?.store.getDoc(docId) : undefined;
  const root = rootNode(doc);

  // A node selected elsewhere (the canvas, the Problems panel) shows its row (07 § 7.4): the
  // closed groups above it open, and the list scrolls to it. Only when the selection changes,
  // so a group closed by hand stays closed.
  const first = selection[0] ?? null;
  const showRow = (id: string): boolean => {
    const row = listRef.current?.querySelector(`[data-node-id="${CSS.escape(id)}"]`);
    if (!row) return false;
    row.scrollIntoView?.({ block: 'nearest' });
    return true;
  };
  useEffect(() => {
    reveal.current = null;
    if (first === null || !root) return;
    const closed = (ancestry(root, first) ?? [])
      .slice(0, -1)
      .filter((id) => collapsedNow.current.has(id));
    if (closed.length === 0) {
      showRow(first);
      return;
    }
    reveal.current = first;
    setCollapsed((c) => new Set([...c].filter((id) => !closed.includes(id))));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the selection changes
  }, [first, docId]);
  useEffect(() => {
    if (reveal.current !== null && showRow(reveal.current)) reveal.current = null;
  });
  const readOnly = session?.store.readOnly ?? true;
  const stateTargets = stateTargetsCached(doc?.data);
  const handlers = useMemo<RowHandlers | null>(() => {
    if (docId === null) return null;
    const currentSelection = () => docView(useEditor.getState(), docId).selection;
    const toggled = (set: ReadonlySet<string>, id: string): ReadonlySet<string> => {
      const next = new Set(set);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    };
    return {
      select: (id, add) => {
        useScene3d.getState().setPart(docId, null);
        if (!add) {
          setSelection(docId, [id]);
          return;
        }
        const sel = currentSelection();
        setSelection(docId, sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id]);
      },
      dragStart: (e, id, selected) => {
        if (!selected) setSelection(docId, [id]);
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', id);
        e.dataTransfer.setData(LAYER_DRAG_TYPE, id);
      },
      dragOver: (e, row) => {
        // A component, a picture or a file is for the canvas.
        if (readOnly || !e.dataTransfer.types.includes(LAYER_DRAG_TYPE)) return;
        e.preventDefault();
        const where = dropWhere(e, row);
        setDrop((d) =>
          d?.id === row.node.id && d.where === where ? d : { id: row.node.id, where },
        );
      },
      dragLeave: () => setDrop(null),
      drop: (e, row) => {
        const id = e.dataTransfer.getData(LAYER_DRAG_TYPE);
        if (id === '') return;
        e.preventDefault();
        setDrop(null);
        if (readOnly) return;
        const where = dropWhere(e, row);
        const dragged = currentSelection();
        if (!dragged.includes(id) || dragged.includes(row.node.id)) return;
        // Rows are listed top-most first: "before" (above) means a higher paint index.
        if (where === 'into')
          actions.moveNodes(docId, dragged, row.node.id, row.node.children?.length ?? 0);
        else if (row.parent)
          actions.moveNodes(
            docId,
            dragged,
            row.parent.id,
            where === 'before' ? row.index + 1 : row.index,
          );
      },
      startRename: (id) => setRenaming(id),
      endRename: (id, name, previous) => {
        setRenaming(null);
        if (name !== previous) actions.renameNode(docId, id, name);
      },
      cancelRename: () => setRenaming(null),
      toggle: (node) => {
        if (node.type === 'model') setOpenModels((m) => toggled(m, node.id));
        else setCollapsed((c) => toggled(c, node.id));
      },
      setFlags: (id, flags) => actions.setEditorFlags(docId, [id], flags),
    };
  }, [docId, readOnly, actions, setSelection]);

  if (!docId || !root || !handlers) return <p className="panel-empty">No document open.</p>;
  const partsOf = (model: NodeData) =>
    gltfChildren(model, engine, (id) => session?.store.getDoc(id)?.data);
  const sourceName = (node: NodeData): string | null => {
    const id = sourceDocId(node);
    if (id === null) return null;
    const name = session?.store.getDoc(id)?.data.name;
    return typeof name === 'string' ? name : id;
  };

  const assetLabel = (node: NodeData): string | null => {
    const id = node.type === 'model' ? node.props?.asset : undefined;
    if (typeof id !== 'string') return null;
    const path = session?.store.getDoc(id)?.path;
    return path ? (path.split('/').pop() ?? path).replace(/\.meta\.json$/, '') : id;
  };

  const selectedIds = new Set(selection);
  const count = [...walk(root)].length;

  return (
    <div className="layers" role="tree" aria-label="Layers" ref={listRef}>
      {rows(root, collapsed, openModels, partsOf).map((row) => {
        if ('model' in row) {
          const { model, name } = row;
          const selected = part?.nodeId === model.id && part.name === name;
          const hidden = model.props?.[partKey(name, 'visible')] === false;
          const moved = PART_TRANSFORMS.some((t) => model.props?.[partKey(name, t)] !== undefined);
          return (
            <div
              key={`${model.id}#${name}`}
              role="treeitem"
              aria-selected={selected}
              aria-readonly="true"
              className={`layer-row gltf-row${selected ? ' selected' : ''}${hidden ? ' hidden' : ''}`}
              style={{ paddingLeft: 6 + row.depth * 14 + 14 }}
              title="glTF node (read-only). Select it to add part overrides in the Inspector."
              onClick={() => selectPart(docId, model.id, name)}
            >
              <span className="type-icon">◇</span>
              <span className="name">{name}</span>
              {hidden && (
                <span className="layer-badge" title="Hidden by a part override">
                  ◌
                </span>
              )}
              {moved && (
                <span className="layer-badge" title="Moved by part transform overrides">
                  ⤧
                </span>
              )}
            </div>
          );
        }
        const { node } = row;
        const modelParts = node.type === 'model' ? partsOf(node).length : 0;
        return (
          <LayerRow
            key={node.id}
            node={node}
            parent={row.parent}
            index={row.index}
            depth={row.depth}
            selected={selectedIds.has(node.id)}
            partParent={part?.nodeId === node.id}
            drop={drop?.id === node.id ? drop.where : null}
            renaming={renaming === node.id}
            expanded={node.type === 'model' ? openModels.has(node.id) : !collapsed.has(node.id)}
            kids={(node.children?.length ?? 0) + modelParts}
            readOnly={readOnly}
            sourceName={sourceName(node)}
            assetLabel={assetLabel(node)}
            stateTargets={stateTargets}
            handlers={handlers}
          />
        );
      })}
      <p className="panel-footer">{count} nodes</p>
    </div>
  );
}
