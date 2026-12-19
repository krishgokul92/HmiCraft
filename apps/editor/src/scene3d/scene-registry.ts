/**
 * Live scene engines and scene views by document id, so panels (Inspector, Layers) can read
 * model info and the shell can run scene commands (frame, view through camera, gizmo modes).
 */
import { useEffect, useState } from 'react';

import type { GizmoMode } from './gizmo-math';
import type { SceneEngineApi } from './scene-engine';

const engines = new Map<string, SceneEngineApi>();
const listeners = new Set<() => void>();

function notify(): void {
  for (const fn of listeners) fn();
}

export function registerSceneEngine(docId: string, engine: SceneEngineApi | null): void {
  if (engine) engines.set(docId, engine);
  else engines.delete(docId);
  notify();
}

export function sceneEngineFor(docId: string | null): SceneEngineApi | undefined {
  return docId === null ? undefined : engines.get(docId);
}

/**
 * Asks panels showing model info to re-read it, e.g. once a model finished loading. Engines call
 * this; panels subscribe with `useSceneEngine`.
 */
export function notifySceneInfoChanged(): void {
  notify();
}

/** The scene engine of a document; re-renders when engines come and go or report new info. */
export function useSceneEngine(docId: string | null): SceneEngineApi | undefined {
  const [, setTick] = useState(0);
  useEffect(() => {
    const fn = () => setTick((t) => t + 1);
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  }, []);
  return sceneEngineFor(docId);
}

/**
 * Commands of an open scene tab (07 § 7.14, § 7.18), for menus and the command palette. The edit
 * and arrange commands have the names and signatures of the 2D `CanvasController`'s (07 § 7.3
 * context menu), so a command can run on whichever of the two the active tab has.
 */
export interface SceneViewCommands {
  frameSelection(): void;
  /** View through camera (Ctrl+Alt+C): the selected camera, else the first one; again to leave. */
  toggleViewThrough(): void;
  setGizmo(mode: GizmoMode): void;
  toggleSpace(): void;
  cut(): void;
  copy(): void;
  /**
   * Pastes 3D nodes from the node clipboard, keeping them where they were in the world (a scene
   * has no paste offset, so `inPlace` changes nothing); 2D nodes are refused with a toast.
   */
  paste(inPlace: boolean): void;
  duplicateSelection(): void;
  deleteSelection(): void;
  selectAll(): void;
  /** Ctrl+G: wraps the selected siblings in a new `group3d`. */
  group(): void;
  /** Ctrl+Shift+G: dissolves the selected `group3d` nodes (children keep their place). */
  ungroup(): void;
  /** The id of the selected camera when exactly one camera node is selected, else null. */
  selectedCamera(): string | null;
  /** Views through the selected camera (context menu). */
  viewThroughSelected(): void;
}

const views = new Map<string, SceneViewCommands>();

export function registerSceneView(docId: string, view: SceneViewCommands | null): void {
  if (view) views.set(docId, view);
  else views.delete(docId);
}

export function sceneViewFor(docId: string | null): SceneViewCommands | undefined {
  return docId === null ? undefined : views.get(docId);
}
