/**
 * The Inspector while the prototype runs (07 § 7.15): read-only, showing the live displayed
 * values of the node picked on the Play canvas (Inspect) with their layer (05 § 5.2).
 */
import { findNode, rootNode } from '../project/nodes';
import { selectNodes, selectPart } from '../scene3d/scene-store';
import { useEditor } from '../state/editor-store';
import { usePlay, type LiveValue } from '../state/play-store';

const LAYER_LABEL: Record<LiveValue['layer'], string> = {
  default: 'Default',
  authored: 'Authored',
  runtime: 'Runtime',
  state: 'State',
  animation: 'Animation',
};

const LAYER_HELP: Record<LiveValue['layer'], string> = {
  default: 'The property default (L0)',
  authored: 'The value or binding authored in the document (L1)',
  runtime: 'Set while running, by an action or a behavior (L2)',
  state: 'A state override (L3)',
  animation: 'An animation or transition is driving it (L4)',
};

/** A live value on one line. */
export function formatLive(v: unknown): string {
  if (typeof v === 'number') return String(Math.round(v * 1000) / 1000);
  if (typeof v === 'string') return v;
  if (v === null || v === undefined) return String(v);
  const text = JSON.stringify(v);
  return text.length > 60 ? `${text.slice(0, 57)}…` : text;
}

export function PlayInspector() {
  const picked = usePlay((s) => s.picked);
  const values = usePlay((s) => s.liveValues);
  const inspect = usePlay((s) => s.options.inspect);
  const session = useEditor((s) => s.session);

  if (!picked)
    return (
      <div className="inspector play-inspector">
        <p className="panel-empty">
          The Inspector is read-only while the prototype runs. Turn on Inspect and tap a node on the
          Play canvas to see its live values.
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

  const doc = picked.docId ? session?.store.getDoc(picked.docId) : undefined;
  const node = picked.nodeId ? findNode(rootNode(doc), picked.nodeId)?.node : undefined;
  const title = node
    ? `${node.name} · ${node.type}${picked.part ? ` › ${picked.part}` : ''}`
    : typeof doc?.data.name === 'string'
      ? doc.data.name
      : picked.path;
  // A picked glTF part (07 § 7.15): its own override keys (`part.<name>.*`) first.
  const partKey = picked.part ? `part.${picked.part}.` : null;
  const rank = (prop: string): number => (partKey !== null && prop.startsWith(partKey) ? 0 : 1);
  const rows = values
    ? Object.entries(values).sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    : [];

  return (
    <div className="inspector play-inspector">
      <div className="play-inspector-head">
        <strong>{title}</strong>
        <span className="muted play-inspector-path" title={picked.path}>
          {picked.path}
        </span>
        <span className="muted">Live values, read-only while playing.</span>
        {picked.docId && (
          <button
            type="button"
            className="secondary small-btn"
            title="Open the document and select this node (the Play tab keeps running)"
            onClick={() => {
              const ui = useEditor.getState();
              if (!picked.docId) return;
              ui.openDoc(picked.docId);
              // A glTF part selects the part in the scene tab (07 § 7.14); it selects its model.
              if (picked.nodeId && picked.part)
                selectPart(picked.docId, picked.nodeId, picked.part);
              else if (picked.nodeId) selectNodes(picked.docId, [picked.nodeId]);
            }}
          >
            Show in editor
          </button>
        )}
      </div>
      {values === null ? (
        <p className="panel-empty">Waiting for values…</p>
      ) : rows.length === 0 ? (
        <p className="panel-empty">This node no longer exists in the running prototype.</p>
      ) : (
        <table className="live-values">
          <tbody>
            {rows.map(([prop, v]) => (
              <tr key={prop}>
                <th scope="row">{prop}</th>
                <td className="live-value" title={JSON.stringify(v.value)}>
                  {formatLive(v.value)}
                </td>
                <td>
                  <span className={`layer-badge layer-${v.layer}`} title={LAYER_HELP[v.layer]}>
                    {LAYER_LABEL[v.layer]}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
