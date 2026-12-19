/**
 * The Data panel's selected row (07 § 7.10): a data path such as `data.vehicle` (a source) or
 * `data.vehicle.speed` (a field). Shared so other surfaces can reveal a source or field: the
 * Project panel's Data section, a newly created source, and the Problems panel (07 § 7.9), whose
 * `data` reveal requests select the row even while the Data panel is not mounted. Not saved,
 * not undoable.
 */
import { create } from 'zustand';

import { useReveal } from './reveal-request';

interface DataSelection {
  /** Selected data path, or null. */
  path: string | null;
  select(path: string | null): void;
}

export const useDataSelection = create<DataSelection>()((set) => ({
  path: null,
  select: (path) => set({ path }),
}));

useReveal.subscribe((s, prev) => {
  const r = s.request;
  if (r !== null && r.kind === 'data' && r !== prev.request)
    useDataSelection.getState().select(r.key);
});
