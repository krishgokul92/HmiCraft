/**
 * Asset URLs inside the sandboxed Play iframe.
 *
 * The iframe (`sandbox="allow-scripts"`, opaque origin, 09 § 9.7) cannot read the editor's
 * `blob:` URLs, and asset-protocol URLs need CORS. So the editor may send asset **bytes** over the
 * channel (`init.assets`, `assetChanged.bytes`; a protocol extension) and the player makes object
 * URLs of its own. Assets without bytes keep their `url`.
 *
 * The table also remembers the latest URL of every asset, so loads requested later by the runtime
 * (e.g. after `control restart`, which re-reads the URLs of the `init` bundle) use the newest file.
 */
import type { AssetBytes } from '@hmicraft/protocol';
import type { BundleDocument } from '@hmicraft/schema';

export interface ObjectUrlApi {
  create(bytes: ArrayBuffer, mime: string | undefined): string;
  revoke(url: string): void;
}

/** `URL.createObjectURL` / `revokeObjectURL` of the current window. */
export const browserObjectUrls: ObjectUrlApi = {
  create: (bytes, mime) =>
    URL.createObjectURL(new Blob([bytes], mime !== undefined ? { type: mime } : {})),
  revoke: (url) => URL.revokeObjectURL(url),
};

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export class AssetUrls {
  /** Asset id → its current URL. */
  private readonly latest = new Map<string, string>();
  /** Object URLs this table created and has not revoked. */
  private readonly owned = new Set<string>();

  constructor(private readonly api: ObjectUrlApi) {}

  /**
   * A copy of the bundle whose assets delivered as bytes point at new object URLs. Revokes the
   * object URLs of a previous bundle.
   */
  prepareBundle(
    bundle: BundleDocument,
    bytes: Readonly<Record<string, AssetBytes>> | undefined,
  ): BundleDocument {
    this.dispose();
    const raw = bundle as unknown as Record<string, unknown>;
    const assets = Array.isArray(raw['assets']) ? (raw['assets'] as unknown[]) : [];
    const next = assets.map((a) => {
      if (!isRecord(a) || typeof a['id'] !== 'string') return a;
      const id = a['id'];
      const data = bytes?.[id];
      if (data !== undefined && data.bytes instanceof ArrayBuffer) {
        const url = this.adopt(this.api.create(data.bytes, data.mime));
        this.latest.set(id, url);
        return { ...a, url };
      }
      if (typeof a['url'] === 'string') this.latest.set(id, a['url']);
      return a;
    });
    return { ...raw, assets: next } as unknown as BundleDocument;
  }

  /**
   * Records a changed asset (`assetChanged`): an object URL of `bytes`, or `url`. Returns the URL
   * to load and the object URL it replaces (revoke it with `release` once the new one loaded).
   */
  update(
    assetId: string,
    url: string,
    bytes?: ArrayBuffer,
    mime?: string,
  ): { url: string; replaced: string | null } {
    const next = bytes instanceof ArrayBuffer ? this.adopt(this.api.create(bytes, mime)) : url;
    const prev = this.latest.get(assetId) ?? null;
    this.latest.set(assetId, next);
    return {
      url: next,
      replaced: prev !== null && prev !== next && this.owned.has(prev) ? prev : null,
    };
  }

  /** The newest URL of an asset, if known. */
  urlOf(assetId: string): string | undefined {
    return this.latest.get(assetId);
  }

  /** Revokes an object URL this table created (no-op for others or the current URL of an asset). */
  release(url: string): void {
    if (!this.owned.has(url)) return;
    for (const current of this.latest.values()) if (current === url) return;
    this.owned.delete(url);
    this.api.revoke(url);
  }

  /** Revokes every object URL and forgets all assets. */
  dispose(): void {
    for (const url of this.owned) this.api.revoke(url);
    this.owned.clear();
    this.latest.clear();
  }

  private adopt(url: string): string {
    this.owned.add(url);
    return url;
  }
}

/** Asset kind from an `assetChanged` payload: `meta.kind`, else the explicit `kind`. */
export function assetKindOf(
  meta: Readonly<Record<string, unknown>>,
  kind: string | undefined,
): 'image' | 'font' | 'model' | 'environment' | 'data' | null {
  const k = typeof meta['kind'] === 'string' ? meta['kind'] : kind;
  return k === 'image' || k === 'font' || k === 'model' || k === 'environment' || k === 'data'
    ? k
    : null;
}
