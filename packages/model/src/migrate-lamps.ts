/**
 * Scenes from format version 1 to 2 (04 § 4.5): directional lights and spotlights now shine from
 * their node along its −Z axis (02 § 2.14.2). Before, the drawing placed the lamp 1 m above the
 * node (along its +Y axis) and aimed it at the point 1 m in front of the node, so it shone 45°
 * below where the node pointed. This step turns and moves each such light once, so that it lights
 * the scene as before.
 *
 * Converted: the light's own `rotation` and `position`, state overrides and animation keys of
 * them, as long as they are plain numbers. A rotation given by a binding or token cannot be
 * converted; such a light keeps its values.
 */
import { cloneJson, isJsonObject } from './json';
import type { JsonObject, JsonValue } from './types';

type Vec3 = [number, number, number];
/** Row-major 3 × 3. */
type Mat3 = [number, number, number, number, number, number, number, number, number];

const DEG = Math.PI / 180;

/** The rotation matrix of Euler angles in degrees, applied in XYZ order (three.js `'XYZ'`). */
function matrixOf([x, y, z]: Vec3): Mat3 {
  const a = Math.cos(x * DEG);
  const b = Math.sin(x * DEG);
  const c = Math.cos(y * DEG);
  const d = Math.sin(y * DEG);
  const e = Math.cos(z * DEG);
  const f = Math.sin(z * DEG);
  const ae = a * e;
  const af = a * f;
  const be = b * e;
  const bf = b * f;
  return [c * e, -c * f, d, af + be * d, ae - bf * d, -b * c, bf - ae * d, be + af * d, a * c];
}

/** Euler angles in degrees (XYZ order) of a rotation matrix, as three.js finds them. */
function anglesOf(m: Mat3): Vec3 {
  const m13 = Math.min(1, Math.max(-1, m[2]));
  const y = Math.asin(m13);
  if (Math.abs(m13) < 0.9999999) {
    return [Math.atan2(-m[5], m[8]) / DEG, y / DEG, Math.atan2(-m[1], m[0]) / DEG];
  }
  return [Math.atan2(m[7], m[4]) / DEG, y / DEG, 0];
}

function multiply(p: Mat3, q: Mat3): Mat3 {
  const at = (m: Mat3, i: number): number => m[i] as number;
  const out = new Array<number>(9).fill(0) as Mat3;
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      out[r * 3 + c] =
        at(p, r * 3) * at(q, c) + at(p, r * 3 + 1) * at(q, 3 + c) + at(p, r * 3 + 2) * at(q, 6 + c);
    }
  }
  return out;
}

/**
 * Rounded as the editor stores it (04 § 4.4): angles to 0.0001°, positions to 1 cm. The light
 * moves by at most 5 mm, which no shadow shows.
 */
function round(v: number, decimals: number): number {
  const k = 10 ** decimals;
  const r = Math.round(v * k) / k;
  return Object.is(r, -0) ? 0 : r;
}

function vec3(v: JsonValue | undefined, fallback: Vec3): Vec3 | null {
  if (v === undefined) return fallback;
  if (!Array.isArray(v) || v.length !== 3 || !v.every((n) => typeof n === 'number')) return null;
  return v as Vec3;
}

/** How a light looked before: its rotation and the scale that bent its old aim. */
interface Lamp {
  rotation: Vec3;
  /** Old lamp offset along the node's Y axis (its Y scale). */
  up: number;
  /** Angle between the node's −Z axis and the old aim, degrees. */
  tilt: number;
}

/** The rotation that points the node's −Z axis where the old lamp shone. */
export function lampRotation(rotation: Vec3, tilt = 45): Vec3 {
  const turned = multiply(matrixOf(rotation), matrixOf([-tilt, 0, 0]));
  return anglesOf(turned).map((v) => round(v, 4)) as Vec3;
}

/** The position of the old lamp: 1 m (times the Y scale) above the node, in its parent's space. */
export function lampPosition(position: Vec3, rotation: Vec3, up = 1): Vec3 {
  const m = matrixOf(rotation);
  return [position[0] + m[1] * up, position[1] + m[4] * up, position[2] + m[7] * up].map((v) =>
    round(v, 2),
  ) as Vec3;
}

/** Lights whose look this step keeps, by node id. */
function lampsOf(root: JsonValue | undefined): Map<string, Lamp> {
  const lamps = new Map<string, Lamp>();
  const walk = (node: JsonValue | undefined): void => {
    if (!isJsonObject(node)) return;
    const props = isJsonObject(node['props']) ? node['props'] : {};
    const kind = props['kind'] ?? 'directional';
    if (node['type'] === 'light' && (kind === 'directional' || kind === 'spot')) {
      const rotation = vec3(props['rotation'], [0, 0, 0]);
      const position = vec3(props['position'], [0, 0, 0]);
      const scale = vec3(props['scale'], [1, 1, 1]);
      if (
        rotation !== null &&
        position !== null &&
        scale !== null &&
        typeof node['id'] === 'string'
      ) {
        // The old aim, (0, −sy, −sz) in the node's space, is this far below its −Z axis.
        const tilt = scale[2] > 0 ? Math.atan2(scale[1], scale[2]) / DEG : 45;
        lamps.set(node['id'], { rotation, up: scale[1], tilt });
        props['rotation'] = lampRotation(rotation, tilt);
        props['position'] = lampPosition(position, rotation, scale[1]);
        node['props'] = props;
      }
    }
    const children = node['children'];
    if (Array.isArray(children)) children.forEach(walk);
  };
  walk(root);
  return lamps;
}

/** Rotations and positions that one state or one animation gives to nodes. */
interface Change {
  target: JsonValue | undefined;
  prop: JsonValue | undefined;
  /** The overrides (`value`) or keys (`v`, at `t`). */
  values: JsonObject[];
  key: 'v' | 'value';
}

/** Converts the changes of one state or one animation. */
function convertChanges(lamps: ReadonlyMap<string, Lamp>, changes: readonly Change[]): void {
  for (const change of changes) {
    const lamp = typeof change.target === 'string' ? lamps.get(change.target) : undefined;
    if (lamp === undefined || change.prop !== 'position') continue;
    // The rotation that goes with a position: of the same state or key time, else the light's.
    const turns = changes.find((c) => c.target === change.target && c.prop === 'rotation');
    change.values.forEach((at, i) => {
      const p = vec3(at[change.key], [0, 0, 0]);
      if (p === null) return;
      const partner = turns?.values.find((t) => t['t'] === at['t']) ?? turns?.values[i];
      const rotation = partner === undefined ? null : vec3(partner[change.key], [0, 0, 0]);
      at[change.key] = lampPosition(p, rotation ?? lamp.rotation, lamp.up);
    });
  }
  // After the positions, which need the rotations as they were.
  for (const change of changes) {
    const lamp = typeof change.target === 'string' ? lamps.get(change.target) : undefined;
    if (lamp === undefined || change.prop !== 'rotation') continue;
    for (const at of change.values) {
      const r = vec3(at[change.key], [0, 0, 0]);
      if (r !== null) at[change.key] = lampRotation(r, lamp.tilt);
    }
  }
}

/** The migration step `scene3d` 1 → 2. */
export function aimLampsFromTheirNode(data: JsonObject): JsonObject {
  const doc = cloneJson(data);
  const lamps = lampsOf(doc['root']);
  if (lamps.size === 0) return doc;
  for (const group of Array.isArray(doc['stateGroups']) ? doc['stateGroups'] : []) {
    if (!isJsonObject(group)) continue;
    for (const state of Array.isArray(group['states']) ? group['states'] : []) {
      if (!isJsonObject(state) || !Array.isArray(state['overrides'])) continue;
      convertChanges(
        lamps,
        state['overrides'].filter(isJsonObject).map((o) => ({
          target: o['target'],
          prop: o['prop'],
          values: [o],
          key: 'value' as const,
        })),
      );
    }
  }
  for (const animation of Array.isArray(doc['animations']) ? doc['animations'] : []) {
    if (!isJsonObject(animation) || !Array.isArray(animation['tracks'])) continue;
    convertChanges(
      lamps,
      animation['tracks'].filter(isJsonObject).map((track) => ({
        target: track['target'],
        prop: track['prop'],
        values: Array.isArray(track['keys']) ? track['keys'].filter(isJsonObject) : [],
        key: 'v' as const,
      })),
    );
  }
  return doc;
}
