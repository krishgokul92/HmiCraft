/**
 * "Reveal" requests from the Problems panel (07 § 7.9: clicking a problem selects the offending
 * node or field) for panels that are not node trees: the string table (a key), the token editor
 * (a token) and the Data panel (a source or field row, `data.<source>.<field>`). Each panel
 * shows the item when a request for its kind arrives; the counter re-triggers repeats. Not saved.
 */
import { useEffect, useState } from 'react';
import { create } from 'zustand';

export type RevealKind = 'strings' | 'tokens' | 'data';

export interface RevealRequest {
  kind: RevealKind;
  /** String key, token name, or Data panel row path. */
  key: string;
  seq: number;
}

export const useReveal = create<{
  request: RevealRequest | null;
  /** The last request a panel has shown; later ones are pending. */
  consumed: number;
  reveal(kind: RevealKind, key: string): void;
  consume(seq: number): void;
}>()((set) => ({
  request: null,
  consumed: 0,
  reveal: (kind, key) => set((s) => ({ request: { kind, key, seq: (s.request?.seq ?? 0) + 1 } })),
  consume: (seq) => set((s) => ({ consumed: Math.max(s.consumed, seq) })),
}));

/**
 * Calls `apply` (during render, so it may set the panel's state) with the key of a pending
 * request of `kind`, then marks it consumed: a panel opened by the request still sees it, and
 * a panel opened later does not see an old one.
 */
export function useRevealRequest(kind: RevealKind, apply: (key: string) => void): void {
  const request = useReveal((s) =>
    s.request !== null && s.request.kind === kind && s.request.seq > s.consumed ? s.request : null,
  );
  const [applied, setApplied] = useState(0);
  if (request !== null && request.seq !== applied) {
    setApplied(request.seq);
    apply(request.key);
  }
  useEffect(() => {
    if (request !== null) useReveal.getState().consume(request.seq);
  }, [request]);
}

/** Unescapes one JSON Pointer segment (RFC 6901). */
export function pointerSegment(s: string): string {
  return s.replace(/~1/g, '/').replace(/~0/g, '~');
}

/** The segments of a JSON Pointer (`/a/b~1c` → `['a', 'b/c']`); `''` → `[]`. */
export function pointerSegments(pointer: string): string[] {
  return pointer === '' ? [] : pointer.replace(/^\//, '').split('/').map(pointerSegment);
}

/**
 * The Data panel row of a problem in a data source document: `data.<source>` for the document,
 * `data.<source>.<a>.<b>` for a problem under `/fields/a/fields/b/…`.
 */
export function dataRowOf(sourceName: string, pointer: string): string {
  const segs = pointerSegments(pointer);
  const names: string[] = [];
  for (let i = 0; i + 1 < segs.length && segs[i] === 'fields'; i += 2) names.push(segs[i + 1]!);
  return ['data', sourceName, ...names].join('.');
}

/** The Project settings tab (shell/ProjectSettingsDialog) for a problem in `project.hmc.json`. */
export function settingsTabOf(
  pointer: string,
): 'general' | 'themes' | 'locales' | 'navigation' | 'devices' {
  const [first = '', second = ''] = pointerSegments(pointer);
  if (first === 'themes' || first === 'defaultTheme') return 'themes';
  if (first === 'locales' || first === 'defaultLocale') return 'locales';
  if (first === 'deviceProfiles' || first === 'activeDeviceProfile') return 'devices';
  if (first === 'settings') {
    if (second === 'themeTransitionMs') return 'themes';
    if (second === 'fontFallback') return 'locales';
    if (second === 'defaultPageTransition') return 'navigation';
  }
  return 'general';
}
