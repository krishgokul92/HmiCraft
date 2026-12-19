/**
 * Live edit's **Live values** tab (07 § 7.15, P1): the live displayed values of the node picked
 * on the Play canvas, while the Inspector keeps editing the design.
 */
import { usePlay } from '../state/play-store';
import { PlayInspector } from './PlayInspector';

export function LiveValuesPanel() {
  const picked = usePlay((s) => s.picked);
  const inspect = usePlay((s) => s.options.inspect);
  if (picked) return <PlayInspector />;
  return (
    <div className="inspector play-inspector">
      <p className="panel-empty">
        Live values of the node you pick on the Play canvas show here, with the layer each comes
        from. Picking a node also selects it in the design.
      </p>
      {!inspect && (
        <button
          type="button"
          className="secondary small-btn"
          onClick={() => usePlay.getState().setOption('inspect', true)}
        >
          Turn on Inspect
        </button>
      )}
    </div>
  );
}
