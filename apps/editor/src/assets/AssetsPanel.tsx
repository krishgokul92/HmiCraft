/**
 * Assets panel (07 § 7.11): the project's assets as a grid of thumbnails, with a filter by kind,
 * search, and a size readout (file size and estimated GPU memory, counted like the texture
 * budget of 07 § 7.9). Import with **Import…** or by dropping files from the OS on the panel (or
 * on a canvas). The selected asset is shown in the asset inspector beside the grid. Assets can be
 * dragged onto a canvas (images, glTF models) or a scene tab (models).
 */
import type { Doc } from '@hmicraft/model';
import { useEffect, useState, type DragEvent } from 'react';

import { useEditor } from '../state/editor-store';
import { ASSET_DRAG_TYPE, type AssetsActions } from './asset-controller';
import { useAssetFiles } from './asset-files';
import {
  ASSET_KINDS,
  assetFileName,
  assetKind,
  assetLabel,
  assetSummary,
  filterAssets,
  formatBytes,
  gpuBytes,
  totals,
  type AssetKind,
} from './asset-info';
import { AssetInspector } from './AssetInspector';
import { Thumbnail } from './Thumbnail';
import { useAssetPanel } from './asset-store';
import './assets.css';

/** The kinds of files a drag carries: OS files, or nothing this panel takes. */
function draggingFiles(e: DragEvent): boolean {
  return [...e.dataTransfer.types].includes('Files');
}

export function AssetsPanel({ actions }: { actions: AssetsActions }) {
  const session = useEditor((s) => s.session);
  const revision = useEditor((s) => s.revision);
  const versions = useAssetFiles((s) => s.versions);
  const { selected, kind, search, select, setKind, setSearch } = useAssetPanel();
  const [sizes, setSizes] = useState<Record<string, number>>({});
  const [dropping, setDropping] = useState(false);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const store = session?.store;
  const all = store ? store.listDocs('asset') : [];
  const assetKey = all.map((d) => d.path).join('\n');

  // File sizes: listed again when assets come and go or a file changes.
  useEffect(() => {
    let alive = true;
    void actions.fileSizes().then((s) => {
      if (alive) setSizes(s);
    });
    return () => {
      alive = false;
    };
  }, [actions, assetKey, versions]);

  void revision; // re-render on every model change
  const shown = filterAssets(all, kind, search);
  if (!session || !store) return null;
  const readOnly = store.readOnly;
  const sum = totals(shown, sizes);
  const current = selected ? store.getDoc(selected) : undefined;

  return (
    <div
      className={`assets-panel${dropping ? ' dropping' : ''}`}
      aria-label="Assets"
      onClick={() => setMenu(null)}
      onDragOver={(e) => {
        if (readOnly || !draggingFiles(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        setDropping(true);
      }}
      onDragLeave={(e) => {
        // Leaving the panel itself, not moving between its children.
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false);
      }}
      onDrop={(e) => {
        setDropping(false);
        const files = [...(e.dataTransfer.files ?? [])];
        if (readOnly || files.length === 0) return;
        e.preventDefault();
        void actions.importFiles(files);
      }}
    >
      <div className="panel-toolbar assets-toolbar">
        <button
          type="button"
          disabled={readOnly}
          title="Import images, fonts, glTF models, environment maps and CSV recordings; or drop files here"
          onClick={() => void actions.importAssets()}
        >
          Import…
        </button>
        <select
          aria-label="Filter by kind"
          value={kind}
          onChange={(e) => setKind(e.target.value as AssetKind | 'all')}
        >
          <option value="all">All kinds</option>
          {ASSET_KINDS.map((k) => (
            <option key={k.kind} value={k.kind}>
              {k.label}
            </option>
          ))}
        </select>
        <input
          type="search"
          aria-label="Search assets"
          placeholder="Search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <span className="spacer" />
        <span className="assets-total muted" aria-label="Size readout">
          {shown.length} asset{shown.length === 1 ? '' : 's'} · {formatBytes(sum.files)} on disk ·{' '}
          {formatBytes(sum.gpu)} GPU
        </span>
      </div>
      <div className="assets-body">
        {all.length === 0 ? (
          <p className="panel-empty assets-empty">
            No assets yet. Click <strong>Import…</strong> or drop files here: images (PNG, JPEG,
            WebP, SVG), fonts, glTF models, environment maps (HDR, KTX2, EXR) and CSV recordings.
          </p>
        ) : shown.length === 0 ? (
          <p className="panel-empty assets-empty">No asset matches.</p>
        ) : (
          <ul className="asset-grid" role="listbox" aria-label="Asset list">
            {shown.map((d) => (
              <AssetTile
                key={d.id}
                doc={d}
                url={actions.assetFileUrl(d.id)}
                version={versions[d.id] ?? 0}
                size={sizes[d.id]}
                selected={d.id === selected}
                onSelect={() => select(d.id)}
                onMenu={(x, y) => {
                  select(d.id);
                  setMenu({ id: d.id, x, y });
                }}
                onDelete={() => !readOnly && actions.deleteAsset(d.id)}
              />
            ))}
          </ul>
        )}
        {current?.kind === 'asset' && (
          <AssetInspector
            key={current.id}
            doc={current}
            fileSize={sizes[current.id]}
            readOnly={readOnly}
            actions={actions}
          />
        )}
      </div>
      {dropping && <div className="assets-drop-hint">Drop files to import them</div>}
      {menu && (
        <ul
          className="context-menu"
          role="menu"
          aria-label="Asset"
          style={{ left: menu.x, top: menu.y }}
        >
          {(
            [
              ['Re-link…', () => void actions.relinkAsset(menu.id), !readOnly],
              [
                'Create 3D scene with this model',
                () => actions.createSceneWithModel(menu.id),
                !readOnly && store.getDoc(menu.id)?.data.kind === 'model',
              ],
              ['Reveal in file manager', () => actions.showAssetFile(menu.id), true],
              ['Delete…', () => actions.deleteAsset(menu.id), !readOnly],
            ] as const
          )
            .filter(([, , on]) => on)
            .map(([text, run]) => (
              <li
                key={text}
                role="menuitem"
                onClick={() => {
                  setMenu(null);
                  run();
                }}
              >
                {text}
              </li>
            ))}
        </ul>
      )}
    </div>
  );
}

function AssetTile({
  doc,
  url,
  version,
  size,
  selected,
  onSelect,
  onMenu,
  onDelete,
}: {
  doc: Doc;
  url: string | null;
  version: number;
  size: number | undefined;
  selected: boolean;
  onSelect(): void;
  onMenu(x: number, y: number): void;
  onDelete(): void;
}) {
  const kind = assetKind(doc);
  const gpu = gpuBytes(doc);
  const name = assetFileName(doc);
  return (
    <li
      role="option"
      aria-selected={selected}
      aria-label={name}
      tabIndex={0}
      className={`asset-tile${selected ? ' selected' : ''}`}
      title={`${assetLabel(doc)}\n${assetSummary(doc)}`}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'copy';
        e.dataTransfer.setData(ASSET_DRAG_TYPE, doc.id);
      }}
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Delete') onDelete();
        else if (e.key === 'Enter' || e.key === ' ') onSelect();
        else return;
        e.preventDefault();
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onMenu(e.clientX, e.clientY);
      }}
    >
      <div className={`asset-thumb kind-${kind ?? 'unknown'}`}>
        <Thumbnail doc={doc} url={url} version={version} />
      </div>
      <div className="asset-name">{name}</div>
      <div className="asset-meta muted">{assetSummary(doc)}</div>
      <div className="asset-size muted">
        {size === undefined ? '—' : formatBytes(size)}
        {gpu > 0 ? ` · ${formatBytes(gpu)} GPU` : ''}
      </div>
    </li>
  );
}
