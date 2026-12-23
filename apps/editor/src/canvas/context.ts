/** What the canvas controller of a document works with: the editor's stores and the view it is in. */
import { findNode, rootNode, type NodeData } from '../project/nodes';
import { docView, useEditor, type DocViewState } from '../state/editor-store';
import { editStartsNow } from '../state/recording';
import type { CanvasActions, CanvasContext, Transient } from './controller';
import type { CanvasEngine } from './engine';

/** What only the view can give. */
export interface CanvasViewParts {
  actions: CanvasActions;
  pickImage(): Promise<string | null>;
  onTransient(t: Transient): void;
  /** Opens the text box over a text layer, with this text in it. */
  editText(nodeId: string, text: string): void;
}

/** The group that the user is in. When it is gone, after an undo, they are in none. */
export function scopeOf(root: NodeData | null, { scope }: DocViewState): string | null {
  return scope !== null && findNode(root, scope) ? scope : null;
}

export function canvasContext(
  docId: string,
  engine: CanvasEngine,
  view: CanvasViewParts,
): CanvasContext {
  const st = () => useEditor.getState();
  const data = () => st().session?.store.getDoc(docId)?.data;
  const starts = () => editStartsNow(docId, (id, prop) => engine.displayed(id, prop));
  return {
    engine,
    doc: () => rootNode(st().session?.store.getDoc(docId)),
    designSize: () => (data()?.['designSize'] as [number, number] | undefined) ?? null,
    guides: () => {
      const editor = data()?.['editor'] as { guides?: { x?: number[]; y?: number[] } } | undefined;
      return { x: [...(editor?.guides?.x ?? [])], y: [...(editor?.guides?.y ?? [])] };
    },
    getView: () => docView(st(), docId).view ?? { scale: 1, x: 0, y: 0 },
    setView: (v) => st().setView(docId, v),
    selection: () => docView(st(), docId).selection,
    setSelection: (ids) => st().setSelection(docId, ids),
    scope: () => scopeOf(rootNode(st().session?.store.getDoc(docId)), docView(st(), docId)),
    setScope: (id) => st().setScope(docId, id),
    tool: () => st().tool,
    setTool: (t) => st().setTool(t),
    snapping: () => st().snapping,
    grid: () => (st().grid.snap ? st().grid.size : null),
    starts,
    actions: view.actions,
    onTransient: view.onTransient,
    pickImage: view.pickImage,
    imageSize: (id) => {
      const s = st().session?.store.getDoc(id)?.data.stats as
        { width?: unknown; height?: unknown } | undefined;
      return typeof s?.width === 'number' && typeof s.height === 'number'
        ? { width: s.width, height: s.height }
        : null;
    },
    openDoc: (id) => {
      if (st().session?.store.getDoc(id)) st().openDoc(id);
    },
    editText: (id) => {
      const node = findNode(rootNode(st().session?.store.getDoc(docId)), id)?.node;
      const text = node && starts().value(node, 'text');
      if (text === undefined || typeof text === 'string') view.editText(id, text ?? '');
      else st().toast('This text is a token, translation or binding: edit it in the Inspector.');
    },
  };
}
