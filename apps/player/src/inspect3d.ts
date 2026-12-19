/**
 * Play Inspect in 3D (07 § 7.15, 08 § 8.3 `picked`): a tap on a `viewport3d` picks the model (and
 * glTF part) under the pointer, and 3D paths get an outline: the screen rectangle of their world
 * bounds as the view draws them.
 *
 * 3D paths are node paths into a viewport's scene (05 § 5.17), e.g.
 * `root/scr_vehicle@0/n_viewport/n_car`, with `#<part>` for a glTF node of a model
 * (`…/n_car#DoorL`), as `Player.pick3d` returns them.
 */
import type { Player, Quad } from '@hmicraft/runtime-core';

/**
 * The 3D paths under a tap, nearest first (`<model>#<part>`, then `<model>`), when the inspected
 * 2D node is a `viewport3d`; else none.
 */
export function inspect3d(player: Player, target: string | null, x: number, y: number): string[] {
  if (target === null || player.getView3d(target) === null) return [];
  return [...player.pick3d(x, y)];
}

/**
 * The viewport a 3D path is drawn in: the longest prefix of the path (without `#part`) that is a
 * `viewport3d` node path.
 */
function viewportOf(player: Player, path: string): string | null {
  const segs = (path.split('#')[0] ?? '').split('/');
  for (let n = segs.length - 1; n > 1; n--) {
    const prefix = segs.slice(0, n).join('/');
    if (player.getView3d(prefix) !== null) return prefix;
  }
  return null;
}

/**
 * The outline of a node path in root design px: its world box for 2D nodes; for 3D nodes (and
 * glTF parts) the screen rectangle of their world bounds, clipped to the viewport. Null when the
 * node is not shown.
 */
export function inspectQuad(player: Player, path: string): Quad | null {
  const box = path.includes('#') ? null : player.getWorldBox(path);
  if (box !== null) return box;
  const bounds = player.getBounds3d(path);
  if (bounds === null) return null;
  const vp = viewportOf(player, path);
  const view = vp === null ? null : player.getView3d(vp);
  if (view === null) return null;
  const { view: v, projection: p, viewport: r } = view;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let behind = false;
  for (let i = 0; i < 8; i++) {
    const w0 = [
      i & 1 ? bounds.max[0] : bounds.min[0],
      i & 2 ? bounds.max[1] : bounds.min[1],
      i & 4 ? bounds.max[2] : bounds.min[2],
    ] as const;
    // Column-major: eye = view × world, clip = projection × eye.
    const e = [0, 1, 2, 3].map(
      (row) =>
        (v[row] ?? 0) * w0[0] +
        (v[4 + row] ?? 0) * w0[1] +
        (v[8 + row] ?? 0) * w0[2] +
        (v[12 + row] ?? 0),
    );
    const c = [0, 1, 3].map(
      (row) =>
        (p[row] ?? 0) * (e[0] ?? 0) +
        (p[4 + row] ?? 0) * (e[1] ?? 0) +
        (p[8 + row] ?? 0) * (e[2] ?? 0) +
        (p[12 + row] ?? 0) * (e[3] ?? 0),
    );
    const w = c[2] ?? 0;
    if (!(w > 1e-9)) {
      behind = true;
      continue;
    }
    const sx = r.x + (((c[0] ?? 0) / w + 1) / 2) * r.width;
    const sy = r.y + ((1 - (c[1] ?? 0) / w) / 2) * r.height;
    x0 = Math.min(x0, sx);
    y0 = Math.min(y0, sy);
    x1 = Math.max(x1, sx);
    y1 = Math.max(y1, sy);
  }
  // A corner behind the camera: the outline is the whole view.
  if (behind) {
    x0 = r.x;
    y0 = r.y;
    x1 = r.x + r.width;
    y1 = r.y + r.height;
  }
  x0 = Math.max(x0, r.x);
  y0 = Math.max(y0, r.y);
  x1 = Math.min(x1, r.x + r.width);
  y1 = Math.min(y1, r.y + r.height);
  if (!(x1 > x0) || !(y1 > y0)) return null;
  return [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ];
}
