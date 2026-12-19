/** Player bundle (04 § 4.8): assembled in memory, never stored in the project. */
import type { BundleDocument } from '@hmicraft/schema';
import { serializeDocument } from './serialize';
import { sha256Hex } from './sha256';
import type { Doc, ProjectSnapshot } from './types';

/** Host-specific parts of a bundle. */
export interface BundleOptions {
  /** URL of an asset file: blob/custom-protocol in the editor, HTTP in preview, relative in export. */
  assetUrl(assetDoc: Doc): string;
  /**
   * `sha256:<hex>` of the asset file's bytes, when the host knows them. Default: a stand-in
   * derived from the asset's URL and meta text, which changes whenever either does.
   */
  assetHash?(assetDoc: Doc): string;
}

const BUNDLED_KINDS = new Set(['screen', 'component', 'scene3d', 'tokens', 'strings', 'data']);

/**
 * Builds the player bundle: the project document, every screen, component, scene, tokens,
 * strings and data document (sorted by path), and every asset with its URL, meta and hash.
 * Throws if the project has no project document.
 */
export function buildBundle(snapshot: ProjectSnapshot, options: BundleOptions): BundleDocument {
  const project = snapshot.listDocs('project')[0];
  if (project === undefined) throw new Error('The project has no project.hmc.json');
  const documents = snapshot
    .listDocs()
    .filter((d) => BUNDLED_KINDS.has(d.kind))
    .map((d) => d.data);
  const assets = snapshot.listDocs('asset').map((d) => {
    const url = options.assetUrl(d);
    const hash =
      options.assetHash?.(d) ??
      `sha256:${sha256Hex(`${url}\n${serializeDocument('asset', d.data)}`)}`;
    return { id: d.id, kind: d.data['kind'], url, meta: d.data, hash };
  });
  return {
    format: 'hmicraft.bundle',
    formatVersion: 1,
    project: project.data,
    documents,
    assets,
  } as unknown as BundleDocument;
}
