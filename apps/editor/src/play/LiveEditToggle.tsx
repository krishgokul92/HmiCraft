/** The Live edit switch (07 § 7.15, P1) for the Play toolbar; see `live-edit.ts`. */
import { useLiveEdit } from './live-edit';

export function LiveEditToggle() {
  const on = useLiveEdit((s) => s.on);
  return (
    <label title="Live edit: show Play beside the design canvas and keep editing while it runs">
      <input
        type="checkbox"
        checked={on}
        onChange={(e) => useLiveEdit.getState().setOn(e.target.checked)}
      />{' '}
      Live edit
    </label>
  );
}
