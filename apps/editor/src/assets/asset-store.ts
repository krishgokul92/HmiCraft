/**
 * Assets panel UI state (07 § 7.11): the selected asset (shown in the asset inspector), the kind
 * filter and the search text. Not saved, not undoable.
 */
import { create } from 'zustand';

import type { AssetKind } from './asset-info';

interface AssetPanelState {
  selected: string | null;
  kind: AssetKind | 'all';
  search: string;
  select(id: string | null): void;
  setKind(kind: AssetKind | 'all'): void;
  setSearch(search: string): void;
  reset(): void;
}

export const useAssetPanel = create<AssetPanelState>()((set) => ({
  selected: null,
  kind: 'all',
  search: '',
  select: (selected) => set({ selected }),
  setKind: (kind) => set({ kind }),
  setSearch: (search) => set({ search }),
  reset: () => set({ selected: null, kind: 'all', search: '' }),
}));
