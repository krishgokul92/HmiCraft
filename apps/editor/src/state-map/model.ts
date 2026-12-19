/**
 * The project's state map, built once per model change and shared by the State map tab and the
 * Inspector (07 § 7.22).
 */
import { useMemo } from 'react';

import {
  buildStateMap,
  stateMapProblems,
  type Problem,
  type ProjectSnapshot,
  type StateMap,
} from '@hmicraft/model';

import { useEditor } from '../state/editor-store';
import { useStateMap } from './map-store';
import { docScene, projectScene, type DocScene, type ProjectScene } from './scene';

export interface MapModel {
  map: StateMap;
  /** The map's own problems (also in the Problems list), and the model's state problems. */
  problems: readonly Problem[];
}

let last: { store: ProjectSnapshot; revision: number; model: MapModel } | null = null;

/** The state map of a project, cached for the latest model revision. */
export function mapModelOf(store: ProjectSnapshot, revision: number): MapModel {
  if (last !== null && last.store === store && last.revision === revision) return last.model;
  const map = buildStateMap(store);
  const model = { map, problems: stateMapProblems(map) };
  last = { store, revision, model };
  return model;
}

export function useMapModel(): MapModel | null {
  const session = useEditor((s) => s.session);
  const revision = useEditor((s) => s.revision);
  return useMemo(() => (session ? mapModelOf(session.store, revision) : null), [session, revision]);
}

export type MapScene =
  | { scope: 'project'; scene: ProjectScene }
  | { scope: 'doc'; docId: string | null; scene: DocScene | null };

/** The document the "This document" scope shows. */
export function useMapDoc(model: MapModel | null): string | null {
  const chosen = useStateMap((s) => s.docId);
  const active = useEditor((s) => s.activeDocId);
  const known = (id: string | null) =>
    id !== null && model !== null && model.map.docs.some((d) => d.id === id) ? id : null;
  return (
    known(chosen) ??
    known(active) ??
    model?.map.docs.find((d) => d.groups.length > 0 && d.kind === 'screen')?.id ??
    null
  );
}

/** What the map shows now. */
export function useMapScene(model: MapModel | null): MapScene | null {
  const scope = useStateMap((s) => s.scope);
  const showAll = useStateMap((s) => s.showAll);
  const docId = useMapDoc(model);
  return useMemo(() => {
    if (model === null) return null;
    if (scope === 'project') return { scope, scene: projectScene(model.map, showAll) };
    return {
      scope,
      docId,
      scene: docId === null ? null : docScene(model.map, docId, model.problems),
    };
  }, [model, scope, showAll, docId]);
}
