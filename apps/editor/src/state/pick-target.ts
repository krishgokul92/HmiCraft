/**
 * The target eyedropper (07 § 7.7): an action's target field arms it, and the next click on the
 * document's canvas picks the node under the pointer instead of selecting it. Picked player
 * paths (05 § 5.17) become action node paths: inside instances they keep the inner node
 * (`n_play/n_label`); repeater items cannot be addressed, so a click in one picks the repeater.
 * Esc cancels. Not saved.
 */
import { create } from 'zustand';

export interface PickRequest {
  /** The field that armed it (it shows as active). */
  key: string;
  docId: string;
  /** True if an action can target the node at this relative node path. */
  accepts(path: string): boolean;
  onPick(path: string): void;
}

interface PickTargetState {
  request: PickRequest | null;
  arm(request: PickRequest): void;
  cancel(): void;
}

let removeKey: (() => void) | null = null;

export const usePickTarget = create<PickTargetState>()((set) => ({
  request: null,
  arm: (request) => {
    removeKey?.();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') usePickTarget.getState().cancel();
    };
    window.addEventListener('keydown', onKey, true);
    removeKey = () => window.removeEventListener('keydown', onKey, true);
    set({ request });
  },
  cancel: () => {
    removeKey?.();
    removeKey = null;
    set({ request: null });
  },
}));

/**
 * The relative node path of a player path (`root/scr_a@0/n_inst/n_inner`) inside the instance of
 * document `docId`, or null when the path is not inside it. A repeater item segment
 * (`n_list[3]`) ends the path at the repeater.
 */
export function relativeNodePath(playerPath: string, docId: string): string | null {
  const segs = playerPath.split('/');
  const at = segs.findIndex((s) => s.startsWith(`${docId}@`));
  if (at < 0) return null;
  const out: string[] = [];
  for (const seg of segs.slice(at + 1)) {
    const bracket = seg.indexOf('[');
    out.push(bracket >= 0 ? seg.slice(0, bracket) : seg);
    if (bracket >= 0) break;
  }
  return out.length > 0 ? out.join('/') : null;
}

/**
 * The target a click picks: for each picked path, top-most first, the deepest prefix the request
 * accepts (a click inside a viewport picks the viewport when only placing nodes are accepted).
 */
export function pickedTarget(
  playerPaths: readonly string[],
  docId: string,
  accepts: (path: string) => boolean,
): string | null {
  for (const p of playerPaths) {
    const rel = relativeNodePath(p, docId);
    if (rel === null) continue;
    const segs = rel.split('/');
    for (let n = segs.length; n > 0; n--) {
      const candidate = segs.slice(0, n).join('/');
      if (accepts(candidate)) return candidate;
    }
  }
  return null;
}
