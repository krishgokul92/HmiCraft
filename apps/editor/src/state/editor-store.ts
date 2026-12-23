/**
 * Editor UI state (Zustand): open documents, selection, tool, view and prompts. The project
 * model itself lives in `ProjectStore`; selection, zoom and layout are not undoable (07 § 7.17).
 */
import type { Problem } from '@hmicraft/model';
import { create } from 'zustand';

import type { ViewState } from '../canvas/viewport';
import type { RecoveryCandidate, ProjectSession } from '../project/session';

export type Tool = 'select' | 'rect' | 'ellipse' | 'arc' | 'text' | 'image' | 'frame' | 'path';

export const TOOL_KEYS: Record<string, Tool> = {
  v: 'select',
  r: 'rect',
  o: 'ellipse',
  a: 'arc',
  t: 'text',
  i: 'image',
  f: 'frame',
  p: 'path',
};

/** A node under the pointer, offered by the canvas context menu ("Select layer"). */
export interface LayerChoice {
  id: string;
  label: string;
  /** How deep it lies below the top level of the document (indents the menu). */
  depth: number;
  selected: boolean;
  select(): void;
}

export interface CanvasMenu {
  x: number;
  y: number;
  layers?: readonly LayerChoice[];
}

/** Tabs that open beside the documents in the center group. */
export type AuxKind = 'tokens' | 'strings' | 'stateMap';

export interface DocViewState {
  view: ViewState | null;
  /** Selected node ids, in selection order. */
  selection: readonly string[];
  /** Group the user has entered by double-click; clicks select its children. */
  scope: string | null;
}

export interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'error';
}

/** A document that changed here and on disk (07 § 7.2 "External changes"). */
export interface Conflict {
  path: string;
  /** Null: the file was deleted. */
  diskText: string | null;
  /** Why the file on disk cannot be read as a document. */
  problem: string | null;
}

export interface EditorState {
  session: ProjectSession | null;
  /** Bumped on every model change so React views re-read the store. */
  revision: number;
  openDocs: readonly string[];
  activeDocId: string | null;
  docViews: Readonly<Record<string, DocViewState>>;
  tool: Tool;
  snapping: boolean;
  grid: { size: number; snap: boolean; show: boolean };
  problems: readonly Problem[];
  toasts: readonly Toast[];
  recovery: readonly RecoveryCandidate[];
  conflicts: readonly Conflict[];
  /** Theme and locale the canvas previews; null = the project's defaults. Not saved. */
  previewTheme: string | null;
  previewLocale: string | null;
  /**
   * Requests to show the token editor, string table or State map (07 § 7.16, § 7.22); the
   * counter re-triggers on repeat.
   */
  auxRequest: { kind: AuxKind; seq: number } | null;
  /** Command palette (Ctrl+Shift+P) or quick open (Ctrl+P), when shown (07 § 7.18). */
  palette: 'commands' | 'open' | null;
  /** Counter that asks the workbench to restore the default panel layout. */
  layoutResetSeq: number;
  /** Pointer position over the canvas in design px, for the status bar; null when outside. */
  cursor: readonly [number, number] | null;
  /**
   * Canvas context menu position (client px), when open, with the nodes under the pointer to
   * choose from (top-most first, 07 § 7.3 "Select layer").
   */
  contextMenu: CanvasMenu | null;
  /** Pinned state per document (07 § 7.5): the canvas shows it and edits record into it. */
  pinned: Readonly<Record<string, { group: string; state: string }>>;
  /** Asks the workbench to bring a panel forward; the counter re-triggers on repeat. */
  panelRequest: { id: string; seq: number } | null;

  setSession(session: ProjectSession | null): void;
  bump(): void;
  openDoc(docId: string): void;
  closeDoc(docId: string): void;
  setActiveDoc(docId: string | null): void;
  setSelection(docId: string, ids: readonly string[]): void;
  setScope(docId: string, scope: string | null): void;
  setView(docId: string, view: ViewState): void;
  setTool(tool: Tool): void;
  setSnapping(on: boolean): void;
  setGrid(grid: Partial<EditorState['grid']>): void;
  setProblems(problems: readonly Problem[]): void;
  toast(text: string, kind?: Toast['kind']): void;
  dismissToast(id: number): void;
  setRecovery(c: readonly RecoveryCandidate[]): void;
  addConflict(c: Conflict): void;
  resolveConflict(path: string): void;
  setPreview(p: { theme?: string | null; locale?: string | null }): void;
  openAux(kind: AuxKind): void;
  setPalette(p: 'commands' | 'open' | null): void;
  requestLayoutReset(): void;
  setCursor(c: readonly [number, number] | null): void;
  setContextMenu(m: CanvasMenu | null): void;
  setPinned(docId: string, pin: { group: string; state: string } | null): void;
  showPanel(id: string): void;
}

const EMPTY_VIEW: DocViewState = { view: null, selection: [], scope: null };
let toastId = 0;

export const useEditor = create<EditorState>()((set, get) => ({
  session: null,
  revision: 0,
  openDocs: [],
  activeDocId: null,
  docViews: {},
  tool: 'select',
  snapping: true,
  grid: { size: 8, snap: false, show: false },
  problems: [],
  toasts: [],
  recovery: [],
  conflicts: [],
  previewTheme: null,
  previewLocale: null,
  auxRequest: null,
  palette: null,
  layoutResetSeq: 0,
  cursor: null,
  contextMenu: null,
  pinned: {},
  panelRequest: null,

  setSession: (session) =>
    set({
      session,
      openDocs: [],
      activeDocId: null,
      docViews: {},
      problems: [],
      recovery: [],
      conflicts: [],
      revision: 0,
      previewTheme: null,
      previewLocale: null,
      pinned: {},
      // What was asked for in the last project is not asked for in the next one: its token
      // editor would open here too.
      auxRequest: null,
      panelRequest: null,
      palette: null,
      contextMenu: null,
      cursor: null,
      tool: 'select',
    }),
  bump: () => set((s) => ({ revision: s.revision + 1 })),
  openDoc: (docId) =>
    set((s) => ({
      openDocs: s.openDocs.includes(docId) ? s.openDocs : [...s.openDocs, docId],
      activeDocId: docId,
      docViews: s.docViews[docId] ? s.docViews : { ...s.docViews, [docId]: EMPTY_VIEW },
    })),
  closeDoc: (docId) =>
    set((s) => {
      const openDocs = s.openDocs.filter((d) => d !== docId);
      return {
        openDocs,
        activeDocId: s.activeDocId === docId ? (openDocs.at(-1) ?? null) : s.activeDocId,
      };
    }),
  setActiveDoc: (activeDocId) => set({ activeDocId }),
  setSelection: (docId, ids) =>
    set((s) => {
      // The same selection again (a click's pointerup repeats its pointerdown's) changes
      // nothing: no new state, so the panels that show the selection do not render again.
      const current = s.docViews[docId]?.selection;
      if (current && current.length === ids.length && current.every((id, i) => id === ids[i]))
        return s;
      return {
        docViews: {
          ...s.docViews,
          [docId]: { ...(s.docViews[docId] ?? EMPTY_VIEW), selection: ids },
        },
      };
    }),
  setScope: (docId, scope) =>
    set((s) => ({
      docViews: { ...s.docViews, [docId]: { ...(s.docViews[docId] ?? EMPTY_VIEW), scope } },
    })),
  setView: (docId, view) =>
    set((s) => ({
      docViews: { ...s.docViews, [docId]: { ...(s.docViews[docId] ?? EMPTY_VIEW), view } },
    })),
  setTool: (tool) => set({ tool }),
  setSnapping: (snapping) => set({ snapping }),
  setGrid: (grid) => set((s) => ({ grid: { ...s.grid, ...grid } })),
  setProblems: (problems) => set({ problems }),
  toast: (text, kind = 'info') => {
    const id = ++toastId;
    set((s) => ({ toasts: [...s.toasts, { id, text, kind }].slice(-5) }));
    setTimeout(() => get().dismissToast(id), kind === 'error' ? 8000 : 3500);
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  setRecovery: (recovery) => set({ recovery }),
  addConflict: (c) =>
    set((s) => ({ conflicts: [...s.conflicts.filter((x) => x.path !== c.path), c] })),
  resolveConflict: (path) =>
    set((s) => ({ conflicts: s.conflicts.filter((x) => x.path !== path) })),
  openAux: (kind) => set((s) => ({ auxRequest: { kind, seq: (s.auxRequest?.seq ?? 0) + 1 } })),
  setPalette: (palette) => set({ palette }),
  requestLayoutReset: () => set((s) => ({ layoutResetSeq: s.layoutResetSeq + 1 })),
  setCursor: (cursor) => set({ cursor }),
  setContextMenu: (contextMenu) => set({ contextMenu }),
  showPanel: (id) => set((s) => ({ panelRequest: { id, seq: (s.panelRequest?.seq ?? 0) + 1 } })),
  setPinned: (docId, pin) =>
    set((s) => {
      const pinned = { ...s.pinned };
      if (pin) pinned[docId] = pin;
      else delete pinned[docId];
      return { pinned };
    }),
  setPreview: (p) =>
    set((s) => ({
      previewTheme: p.theme === undefined ? s.previewTheme : p.theme,
      previewLocale: p.locale === undefined ? s.previewLocale : p.locale,
    })),
}));

/** View state of a document, with defaults. */
export function docView(state: EditorState, docId: string | null): DocViewState {
  return (docId !== null && state.docViews[docId]) || EMPTY_VIEW;
}
