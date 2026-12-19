/** The recent projects (07 § 7.2), for the start page and File › Open recent. */
import { create } from 'zustand';

import { projectInfo, type ProjectInfo } from '../project/project-info';
import type { PlatformServices, RecentProject } from '../platform/types';

export type RecentCard = RecentProject & { info: ProjectInfo };

interface RecentsState {
  /** Null until the list was read once. */
  projects: readonly RecentCard[] | null;
}

export const useRecents = create<RecentsState>()(() => ({ projects: null }));

/** Reads the list again. It is a convenience: a failure shows as no recent projects. */
export async function refreshRecents(platform: PlatformServices): Promise<void> {
  const list = await platform.recents.list().catch((e: unknown) => {
    console.warn('Could not read the recent projects', e);
    return [];
  });
  useRecents.setState({ projects: list.map((r) => ({ ...r, info: projectInfo(r) })) });
}
