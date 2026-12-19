import { isTauri } from '@tauri-apps/api/core';

import { MemoryPlatform } from './memory';
import { DRIVE_DEMO_FILES, DRIVE_DEMO_ROOT } from './drive-demo';
import { createTauriPlatform } from './tauri';
import type { PlatformServices } from './types';

export type { FileEntry, FileFilter, FsEvent, PlatformServices, Unsubscribe } from './types';
export { MemoryPlatform } from './memory';

/**
 * Picks the platform for this run: Tauri inside the desktop app, otherwise an in-memory
 * platform seeded with a small sample project (plain-browser development and tests).
 */
export function createPlatform(): { platform: PlatformServices; sampleRoot: string | null } {
  if (isTauri()) return { platform: createTauriPlatform(), sampleRoot: null };
  return {
    platform: new MemoryPlatform({ files: DRIVE_DEMO_FILES, pickFolderResult: DRIVE_DEMO_ROOT }),
    sampleRoot: DRIVE_DEMO_ROOT,
  };
}
