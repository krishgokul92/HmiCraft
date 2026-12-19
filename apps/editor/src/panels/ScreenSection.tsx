/**
 * Inspector sections for navigation documents and areas (07 § 7.6):
 * - **Screen** (screen root, or nothing selected): the screen's `designSize`, the size it is laid
 *   out at (04 § 4.3.2). Unset, it is the active device profile's size. When the screen is shown
 *   at another size (a navigator node, another profile), children adapt through their constraints.
 * - **Navigator** (a `navigator` node, 02 § 2.6.12): its `initialScreen`.
 * Screen params are declared in the Component section, shown for screens without events.
 */
import { kindOf } from '../ui/value-kind';
import { FieldRow, NumberField } from '../ui/fields';
import { useEditor } from '../state/editor-store';
import type { ProjectResourceActions } from '../shell/project-resources';
import type { NodeData } from '../project/nodes';

export type ScreenResources = Pick<ProjectResourceActions, 'setDesignSize' | 'device' | 'screens'>;

/** A literal `[width, height]` design size, or null. */
export function designSizeOf(v: unknown): [number, number] | null {
  return Array.isArray(v) &&
    v.length === 2 &&
    v.every((n) => typeof n === 'number' && Number.isFinite(n) && n > 0)
    ? [v[0] as number, v[1] as number]
    : null;
}

export function ScreenSection({
  docId,
  designSize,
  resources,
  readOnly,
}: {
  docId: string;
  /** The document's `designSize` field as authored. */
  designSize: unknown;
  resources: ScreenResources;
  readOnly: boolean;
}) {
  const device = resources.device();
  const own = designSizeOf(designSize);
  const [w, h] = own ?? [device.width, device.height];
  const set = (size: readonly [number, number] | undefined, live = false) => {
    const error = resources.setDesignSize(docId, size, { live });
    if (error !== null) useEditor.getState().toast(error, 'error');
  };
  const sameAsDevice = own !== null && own[0] === device.width && own[1] === device.height;
  return (
    <section aria-label="Screen">
      <h3>Screen</h3>
      <div className="grid2">
        <NumberField
          label="design width"
          value={w}
          min={1}
          digits={0}
          disabled={readOnly}
          title="The width the screen is laid out at (designSize)"
          onChange={(n, final) => set([Math.max(1, Math.round(n)), h], !final)}
        />
        <NumberField
          label="design height"
          value={h}
          min={1}
          digits={0}
          disabled={readOnly}
          title="The height the screen is laid out at (designSize)"
          onChange={(n, final) => set([w, Math.max(1, Math.round(n))], !final)}
        />
      </div>
      <p className="muted small">
        {own === null
          ? `Not set: the active device size, ${device.width} × ${device.height} (${device.name}).`
          : sameAsDevice
            ? `The active device size (${device.name}).`
            : `Shown at another size (a navigator, the ${device.name} profile at ${device.width} × ${device.height}), the content adapts through its constraints.`}
      </p>
      {!sameAsDevice && (
        <button
          type="button"
          className="secondary"
          disabled={readOnly}
          onClick={() => set([device.width, device.height])}
        >
          Use the device size ({device.width} × {device.height})
        </button>
      )}
    </section>
  );
}

export function NavigatorSection({
  docId,
  node,
  resources,
  readOnly,
  setInitialScreen,
}: {
  docId: string;
  node: NodeData;
  resources: ScreenResources;
  readOnly: boolean;
  setInitialScreen(screenId: string): void;
}) {
  const value = node.props?.initialScreen;
  // A navigator node cannot show the screen it is in (03 § 3.6: that would nest forever).
  const screens = resources.screens().filter((s) => s.id !== docId);
  const literal = kindOf(value) === 'literal';
  const current = typeof value === 'string' ? value : '';
  const known = screens.some((s) => s.id === current);
  return (
    <section aria-label="Navigator">
      <h3>Navigator</h3>
      <FieldRow
        label="initialScreen"
        title="The screen the navigator node shows first; navigate with this host changes it at runtime"
      >
        {literal ? (
          <select
            aria-label="initialScreen"
            value={current}
            disabled={readOnly}
            onChange={(e) => e.target.value && setInitialScreen(e.target.value)}
          >
            {(!known || current === '') && (
              <option value={current}>{current === '' ? '(none)' : `${current} (missing)`}</option>
            )}
            {screens.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        ) : (
          <span className="non-literal">{JSON.stringify(value)}</span>
        )}
      </FieldRow>
      {known && (
        <button
          type="button"
          className="link-btn"
          onClick={() => useEditor.getState().openDoc(current)}
        >
          Open {screens.find((s) => s.id === current)?.name}
        </button>
      )}
    </section>
  );
}
