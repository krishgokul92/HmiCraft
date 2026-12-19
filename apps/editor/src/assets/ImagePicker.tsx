/**
 * The asset picker of the Image tool (07 § 7.3: "Image (I, opens the asset picker)"): the
 * project's image assets as thumbnails, plus **Import…** for a new file. Picking resolves the
 * tool's request with the asset id; Cancel or Escape with null.
 */
import { create } from 'zustand';

import { useEditor } from '../state/editor-store';
import { assetHost } from './asset-controller';
import { useAssetFiles } from './asset-files';
import { assetFileName, assetSummary, filterAssets } from './asset-info';
import { Thumbnail } from './Thumbnail';
import './assets.css';

interface PickerState {
  resolve: ((assetId: string | null) => void) | null;
}

const usePicker = create<PickerState>()(() => ({ resolve: null }));

/** Opens the picker; resolves to the chosen image asset's id, or null when cancelled. */
export function requestImagePick(): Promise<string | null> {
  usePicker.getState().resolve?.(null);
  return new Promise((resolve) => usePicker.setState({ resolve }));
}

function finish(assetId: string | null): void {
  const resolve = usePicker.getState().resolve;
  usePicker.setState({ resolve: null });
  resolve?.(assetId);
}

export function ImagePicker() {
  const open = usePicker((s) => s.resolve !== null);
  const session = useEditor((s) => s.session);
  useEditor((s) => s.revision);
  const versions = useAssetFiles((s) => s.versions);
  if (!open || !session) return null;
  const images = filterAssets(session.store.listDocs('asset'), 'image', '');
  const host = assetHost();
  return (
    <div className="modal-backdrop" onClick={() => finish(null)}>
      <div
        className="modal image-picker"
        role="dialog"
        aria-modal="true"
        aria-labelledby="image-picker-title"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            finish(null);
          }
        }}
      >
        <h2 id="image-picker-title">Choose an image</h2>
        <ul className="asset-grid picker-grid" role="listbox" aria-label="Image assets">
          {images.map((d) => (
            <li
              key={d.id}
              role="option"
              aria-selected={false}
              aria-label={assetFileName(d)}
              tabIndex={0}
              className="asset-tile"
              title={assetSummary(d)}
              onClick={() => finish(d.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') finish(d.id);
              }}
            >
              <div className="asset-thumb kind-image">
                <Thumbnail
                  doc={d}
                  url={host?.assetFileUrl(d.id) ?? null}
                  version={versions[d.id] ?? 0}
                />
              </div>
              <div className="asset-name">{assetFileName(d)}</div>
              <div className="asset-meta muted">{assetSummary(d)}</div>
            </li>
          ))}
        </ul>
        <div className="modal-actions">
          <button
            type="button"
            className="secondary"
            disabled={!host || session.store.readOnly}
            onClick={() => {
              void host?.importAssets().then((ids) => {
                const image = ids.find((id) => session.store.getDoc(id)?.data.kind === 'image');
                if (image !== undefined) finish(image);
              });
            }}
          >
            Import…
          </button>
          <span className="spacer" />
          <button type="button" autoFocus onClick={() => finish(null)}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
