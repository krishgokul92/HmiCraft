/**
 * Asset file versions for hot reload (07 § 7.11): when an asset's file changes on disk or is
 * re-linked, its version goes up. URLs carry the version (`?v=n`), so the canvas, scene tabs and
 * thumbnails load the new bytes instead of a cached copy; listeners (canvas and scene engines,
 * the Play session) reload when a file changed without a change to its meta document, which
 * already reloads them through the store.
 */
import { create } from 'zustand';

interface AssetFilesState {
  /** Version per asset id; absent = 0 (never changed in this session). */
  versions: Readonly<Record<string, number>>;
}

/** Versions as React state, for thumbnails. */
export const useAssetFiles = create<AssetFilesState>()(() => ({ versions: {} }));

const listeners = new Set<(assetId: string) => void>();

export function assetFileVersion(assetId: string): number {
  return useAssetFiles.getState().versions[assetId] ?? 0;
}

/**
 * Bumps an asset file's version: URLs built from now on load the new file. Call it before the
 * meta change that goes with the new file, so the reloads that change causes use the new URL.
 */
export function bumpAssetFile(assetId: string): void {
  useAssetFiles.setState((s) => ({
    versions: { ...s.versions, [assetId]: (s.versions[assetId] ?? 0) + 1 },
  }));
}

/** Tells listeners to reload an asset whose file changed while its meta did not. */
export function notifyAssetFileChanged(assetId: string): void {
  for (const fn of [...listeners]) fn(assetId);
}

/** Calls `fn` when an asset's file changed without a meta change; returns the unsubscribe. */
export function onAssetFileChanged(fn: (assetId: string) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * The URL of an asset's file with its version, so a changed file is fetched again. `blob:`,
 * `data:` and `memory:` URLs are left alone: they cannot take a query, and the in-memory
 * platform already gives a changed file a new blob URL.
 */
export function versionedUrl(url: string, assetId: string): string {
  const v = assetFileVersion(assetId);
  if (v === 0 || /^(blob|data|memory):/i.test(url)) return url;
  return `${url}${url.includes('?') ? '&' : '?'}v=${v}`;
}

/** Forgets every version (a project closed). */
export function resetAssetFiles(): void {
  useAssetFiles.setState({ versions: {} });
}
