/**
 * The player web page that device preview (08 § 8.4) serves and web export (08 § 8.6) copies:
 * `player-web/` next to the editor's own files, built by `build/player-web.ts` (in development
 * the dev server builds it on first request). Read once per editor session from the editor's
 * own origin, listed by its `manifest.json`.
 */
import { withToken } from '@hmicraft/player';

export interface PlayerWebFile {
  /** Path inside the page's folder: `index.html`, `player/…`, `THIRD_PARTY_NOTICES.txt`. */
  path: string;
  bytes: Uint8Array;
  mime: string;
}

/** Where the editor serves the page, relative to its own `index.html`. */
export const PLAYER_WEB_BASE = 'player-web/';

const MIME: Readonly<Record<string, string>> = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  json: 'application/json',
  wasm: 'application/wasm',
  txt: 'text/plain; charset=utf-8',
};

export function mimeOf(path: string): string {
  return MIME[path.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';
}

interface Manifest {
  format?: unknown;
  files?: unknown;
}

async function defaultFetch(url: string): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  return new Uint8Array(await response.arrayBuffer());
}

let cached: Promise<PlayerWebFile[]> | null = null;

/**
 * The page's files (manifest order: sorted by path). Rejects with a readable error when the
 * editor was built without them. `fetchFile` gets URLs relative to the editor page.
 */
export function loadPlayerWeb(
  fetchFile: (url: string) => Promise<Uint8Array> = (url) =>
    defaultFetch(new URL(url, document.baseURI).href),
): Promise<PlayerWebFile[]> {
  cached ??= (async () => {
    let manifest: Manifest;
    try {
      const bytes = await fetchFile(`${PLAYER_WEB_BASE}manifest.json`);
      manifest = JSON.parse(new TextDecoder().decode(bytes)) as Manifest;
    } catch (e) {
      throw new Error(
        `The player page is missing from this editor build (${e instanceof Error ? e.message : String(e)})`,
        { cause: e },
      );
    }
    const list = Array.isArray(manifest.files) ? manifest.files : [];
    const paths = list
      .map((f) => (typeof f === 'object' && f !== null ? (f as { path?: unknown }).path : null))
      .filter(
        (p): p is string => typeof p === 'string' && /^[\w./-]+$/.test(p) && !p.includes('..'),
      );
    if (!paths.includes('index.html')) throw new Error('The player page has no index.html');
    return Promise.all(
      paths.map(async (path) => ({
        path,
        bytes: await fetchFile(`${PLAYER_WEB_BASE}${path}`),
        mime: mimeOf(path),
      })),
    );
  })();
  const p = cached;
  p.catch(() => {
    if (cached === p) cached = null;
  });
  return p;
}

/** Forgets the cached files (tests). */
export function resetPlayerWebCache(): void {
  cached = null;
}

/**
 * The device page for one preview run: every `player/…` file the page loads carries the
 * access token, since every route of the preview server requires it (08 § 8.4).
 */
export function devicePage(html: string, token: string): string {
  return html.replace(
    /(\s(?:src|href)=")((?:\.\/)?player\/[^"?#]+)"/g,
    (_m, attr: string, url: string) => `${attr}${withToken(url, token)}"`,
  );
}
