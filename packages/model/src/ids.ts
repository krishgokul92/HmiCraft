/** Ids (04 § 4.2), identifiers and name suffixing (02 § 2.5). */
import type { DocKind } from './types';

/** A random number generator returning values in [0, 1), like `Math.random`. */
export type Rng = () => number;

const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

/** Id prefixes of 04 § 4.2. */
export const ID_PREFIX = {
  project: 'prj',
  screen: 'scr',
  component: 'cmp',
  scene3d: 's3d',
  data: 'ds',
  asset: 'ast',
  deviceProfile: 'dev',
  node: 'n',
  stateGroup: 'sg',
} as const;

/** Id prefix of a document kind, or undefined for kinds without an `id` field (tokens, strings). */
export function docIdPrefix(kind: DocKind): string | undefined {
  switch (kind) {
    case 'project':
    case 'screen':
    case 'component':
    case 'scene3d':
    case 'data':
    case 'asset':
      return ID_PREFIX[kind];
    default:
      return undefined;
  }
}

/** Seeded RNG (mulberry32) for tests and reproducible id generation. */
export function createSeededRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A new id: `<prefix>_` plus 10 random base62 characters (04 § 4.2). Pass a seeded `rng` for
 * reproducible ids.
 */
export function generateId(prefix: string, rng: Rng = Math.random): string {
  let out = `${prefix}_`;
  for (let i = 0; i < 10; i++) {
    const r = Math.min(Math.floor(rng() * 62), 61);
    out += BASE62[r] ?? '0';
  }
  return out;
}

/**
 * A new id that `isTaken` rejects for no generated candidate. Collisions are astronomically
 * unlikely; this guards against a bad RNG.
 */
export function generateUniqueId(
  prefix: string,
  isTaken: (id: string) => boolean,
  rng?: Rng,
): string {
  for (let attempt = 0; attempt < 1000; attempt++) {
    const id = generateId(prefix, rng);
    if (!isTaken(id)) return id;
  }
  throw new Error(`Could not generate a unique "${prefix}" id`);
}

const ID_RE = /^([a-z0-9]+)_[A-Za-z0-9]{1,32}$/;

/** True if `id` has the form `<prefix>_<1–32 base62 characters>`, with `prefix` if given. */
export function isValidId(id: string, prefix?: string): boolean {
  const m = ID_RE.exec(id);
  return m !== null && (prefix === undefined || m[1] === prefix);
}

const IDENTIFIER_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** True if `name` is an identifier `[A-Za-z_][A-Za-z0-9_]*` (node names, params, groups…). */
export function isIdentifier(name: string): boolean {
  return IDENTIFIER_RE.test(name);
}

const SUFFIX_RE = /^(.*)_([0-9]+)$/;

/**
 * `base` if it is free, else `base_2`, `base_3`… (02 § 2.5: the editor auto-suffixes duplicate
 * names). An existing numeric suffix is replaced: `button_2` becomes `button_3`.
 */
export function uniqueName(base: string, isTaken: (name: string) => boolean): string {
  if (!isTaken(base)) return base;
  const m = SUFFIX_RE.exec(base);
  const stem = m?.[1] !== undefined && m[1] !== '' ? m[1] : base;
  let n = m?.[2] !== undefined && m[1] !== '' ? Number(m[2]) + 1 : 2;
  while (isTaken(`${stem}_${n}`)) n++;
  return `${stem}_${n}`;
}
