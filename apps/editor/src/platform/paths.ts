/** Path helpers for the forward-slash absolute paths used by `PlatformServices`. */

/** Converts backslashes to slashes, collapses repeats and drops a trailing slash. */
export function normalizePath(p: string): string {
  let out = p.replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  if (out.length > 1 && out.endsWith('/') && !/^[A-Za-z]:\/$/.test(out)) out = out.slice(0, -1);
  return out;
}

export function joinPath(base: string, ...parts: string[]): string {
  return normalizePath([base, ...parts].join('/'));
}

export function dirname(p: string): string {
  const n = normalizePath(p);
  const i = n.lastIndexOf('/');
  if (i <= 0) return '/';
  const d = n.slice(0, i);
  return /^[A-Za-z]:$/.test(d) ? `${d}/` : d;
}

export function basename(p: string): string {
  const n = normalizePath(p);
  return n.slice(n.lastIndexOf('/') + 1);
}

/** `path` relative to `root`, or null if `path` is not inside `root`. */
export function relativePath(root: string, path: string): string | null {
  const r = normalizePath(root);
  const p = normalizePath(path);
  if (p === r) return '';
  const prefix = r.endsWith('/') ? r : `${r}/`;
  return p.startsWith(prefix) ? p.slice(prefix.length) : null;
}
