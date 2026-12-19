/** Live canvas engines by document id, so panels (e.g. the Inspector) can read computed layout. */
import type { CanvasController } from './controller';
import type { CanvasEngine } from './engine';

const engines = new Map<string, CanvasEngine>();
const listeners = new Set<() => void>();

export function registerEngine(docId: string, engine: CanvasEngine | null): void {
  if (engine) engines.set(docId, engine);
  else engines.delete(docId);
  for (const fn of listeners) fn();
}

export function engineFor(docId: string | null): CanvasEngine | undefined {
  return docId === null ? undefined : engines.get(docId);
}

export function onEnginesChanged(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const controllers = new Map<string, CanvasController>();

export function registerController(docId: string, controller: CanvasController | null): void {
  if (controller) controllers.set(docId, controller);
  else controllers.delete(docId);
}

/** The canvas controller of an open document (for commands issued from panels and menus). */
export function controllerFor(docId: string | null): CanvasController | undefined {
  return docId === null ? undefined : controllers.get(docId);
}

/** Drag-and-drop payload type for documents dragged from the Project panel. */
export const DOC_DRAG_TYPE = 'application/x-hmicraft-doc';
