/**
 * The design-mode 3D methods of the Player contract (09 § 9.3, `runtime-core` player.ts) that the
 * scene editor uses (07 § 7.14). `as3d` checks at runtime that a player has every method, so the
 * editor degrades gracefully with a player (or a test fake) that lacks them.
 */
import type {
  AlphaMode,
  Bounds3D,
  EditorCamera3D,
  GltfMaterialInfo,
  ModelInfo,
  Player,
  Vec3,
  View3D,
} from '@hmicraft/runtime-core';
import type { DeviceProfile } from '@hmicraft/schema';

// `EditorCamera3D.orthoHeight` makes the editor camera orthographic (View through camera).
export type { AlphaMode, Bounds3D, EditorCamera3D, GltfMaterialInfo, ModelInfo, Vec3, View3D };

/** The 3D design-mode methods of a player. */
export type Player3D = Pick<
  Player,
  | 'setEditorCamera'
  | 'setEditorAids'
  | 'pick3d'
  | 'getBounds3d'
  | 'getView3d'
  | 'getModelInfo'
  | 'previewClip'
>;

const METHODS = [
  'setEditorCamera',
  'setEditorAids',
  'pick3d',
  'getBounds3d',
  'getView3d',
  'getModelInfo',
  'previewClip',
] as const satisfies readonly (keyof Player3D)[];

/** The player's 3D methods, or null if this build of the player does not have them all. */
export function as3d(player: Player | null | undefined): Player3D | null {
  if (!player) return null;
  const p = player as unknown as Record<string, unknown>;
  return METHODS.every((m) => typeof p[m] === 'function') ? player : null;
}

/**
 * The player's `setDeviceProfile` (re-layout at a new device size without reloading), or null if
 * the player lacks it (older builds, test fakes); callers then reload instead.
 */
export function deviceProfileSetter(
  player: Player | null | undefined,
): ((profile: DeviceProfile) => void) | null {
  const fn = (player as unknown as Record<string, unknown> | null | undefined)?.setDeviceProfile;
  return typeof fn === 'function'
    ? (profile) => (fn as (p: DeviceProfile) => void).call(player, profile)
    : null;
}

/** Rendering counters for the stats bar (07 § 7.14). */
export interface RenderStats3D {
  triangles: number;
  drawCalls: number;
  textureMB: number;
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/**
 * The counters of a `RenderBackend.render()` result, or null when it does not report triangles
 * (backends without 3D statistics).
 */
export function statsFromRender(stats: unknown): (RenderStats3D & { viewports3d: number }) | null {
  if (!stats || typeof stats !== 'object') return null;
  const s = stats as Partial<Record<string, unknown>>;
  if (typeof s.triangles !== 'number') return null;
  return {
    triangles: num(s.triangles),
    drawCalls: num(s.drawCalls),
    textureMB: num(s.textureMB),
    viewports3d: num(s.viewports3d),
  };
}

/**
 * The last frame's counters from a render backend that reports them (renderer-web's
 * `frameStats()`), or null.
 */
export function readRenderStats(backend: unknown): RenderStats3D | null {
  const fn = (backend as { frameStats?: unknown } | null)?.frameStats;
  if (typeof fn !== 'function') return null;
  const s = (fn as () => unknown).call(backend) as Partial<Record<string, unknown>> | null;
  if (!s || typeof s !== 'object') return null;
  return { triangles: num(s.triangles), drawCalls: num(s.drawCalls), textureMB: num(s.textureMB) };
}

/** A literal vec3, or null. */
export function asVec3(v: unknown): Vec3 | null {
  return Array.isArray(v) &&
    v.length === 3 &&
    v.every((n) => typeof n === 'number' && Number.isFinite(n))
    ? (v as unknown as Vec3)
    : null;
}
