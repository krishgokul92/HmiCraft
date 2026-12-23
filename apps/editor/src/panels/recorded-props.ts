/**
 * The props of the selected nodes in the Inspector. A field shows the value that an edit of it
 * starts from, and its reset button takes back what is stored there (`state/recording.ts`): the
 * design's value, the pinned state's override, or the key at the playhead.
 */
import type { NodeData } from '../project/nodes';
import { editStarts, type Recording } from '../state/recording';
import { MIXED, isMixed, type Mixed } from '../ui/fields';

/** What a reset button says. */
export interface ResetAction {
  label: string;
  title: string;
}

export interface RecordedProps {
  /** Edits go to the design, not to a state or a key. */
  readonly inDesign: boolean;
  /** One node's value; undefined = the default. */
  value(node: NodeData, prop: string): unknown;
  /** The value of all the nodes: MIXED where they differ. */
  all(prop: string): unknown | Mixed;
  /** What resetting the prop does; null: there is nothing to reset. `inDesign` words it there. */
  reset(prop: string, inDesign: ResetAction): ResetAction | null;
}

export function recordedProps(
  data: Readonly<Record<string, unknown>> | undefined,
  { rec, playing }: { rec: Recording; playing: boolean },
  nodes: readonly NodeData[],
  shown: (nodeId: string, prop: string) => unknown,
): RecordedProps {
  // While the preview plays, the fields show what is stored without the keys.
  const starts = editStarts(data, playing ? { ...rec, key: null } : rec, shown);
  const all = (prop: string): unknown | Mixed => {
    const vals = nodes.map((n) => starts.value(n, prop));
    const first = JSON.stringify(vals[0]);
    return vals.every((v) => JSON.stringify(v) === first) ? vals[0] : MIXED;
  };
  const stored = (prop: string) => nodes.some((n) => starts.stored(n, prop) !== undefined);
  return {
    inDesign: rec.key === null && rec.state === null,
    value: (node, prop) => starts.value(node, prop),
    all,
    reset(prop, inDesign) {
      if (rec.key !== null)
        return !playing && stored(prop)
          ? {
              label: `Remove ${prop} key at ${rec.key.t} ms`,
              title: `Remove the key at ${rec.key.t} ms`,
            }
          : null;
      if (rec.state !== null)
        return stored(prop)
          ? {
              label: `Remove ${prop} from state ${rec.state.pin.state}`,
              title: `Remove from state ${rec.state.pin.state} (use the base value)`,
            }
          : null;
      const v = all(prop);
      return v !== undefined && !isMixed(v) ? inDesign : null;
    },
  };
}
