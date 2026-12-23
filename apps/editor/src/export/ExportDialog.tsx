/**
 * **File → Export prototype…** (08 § 8.6): start screen, device profile, theme, locale, data
 * feeds (off by default) and the "Prototype" badge (on by default); then a folder to export into.
 */
import { useEffect, useState } from 'react';

import { FeedAddresses } from '../play/FeedQuestion';
import { useExportUi, type WebExporter } from './exporter';
import type { ExportOptions } from './web-export';

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function ExportDialog({ exporter }: { exporter: WebExporter }) {
  const open = useExportUi((s) => s.open);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && useExportUi.getState().status.state !== 'exporting')
        useExportUi.getState().setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  // Mounted per opening, so the options start from the project's defaults each time.
  return open ? <ExportForm exporter={exporter} /> : null;
}

function ExportForm({ exporter }: { exporter: WebExporter }) {
  const status = useExportUi((s) => s.status);
  const [options, setOptions] = useState<ExportOptions>(() => exporter.defaults());
  const set = (patch: Partial<ExportOptions>) => setOptions({ ...options, ...patch });
  const busy = status.state === 'exporting';
  const close = () => useExportUi.getState().setOpen(false);
  const start = exporter.startScreen();
  const startName = exporter.screens().find((s) => s.id === start)?.name;

  return (
    <div className="modal-backdrop">
      <div
        className="modal export-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-title"
      >
        <h2 id="export-title">Export prototype</h2>
        <p className="muted">
          A folder with the player, the prototype and its assets, for any static web server. It is a
          prototype, not a production runtime.
        </p>
        <div className="export-form">
          <label>
            Start screen
            <select
              aria-label="Start screen"
              value={options.startScreen ?? ''}
              onChange={(e) => set({ startScreen: e.target.value === '' ? null : e.target.value })}
            >
              <option value="">Project start screen{startName ? ` (${startName})` : ''}</option>
              {exporter.screens().map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Device profile
            <select
              aria-label="Device profile"
              value={options.deviceProfile}
              onChange={(e) => set({ deviceProfile: e.target.value })}
            >
              {exporter.devices().map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Theme
            <select
              aria-label="Theme"
              value={options.theme}
              onChange={(e) => set({ theme: e.target.value })}
            >
              {exporter.themes().map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </label>
          <label>
            Locale
            <select
              aria-label="Locale"
              value={options.locale}
              onChange={(e) => set({ locale: e.target.value })}
            >
              {exporter.locales().map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label className="toggle">
            <input
              type="checkbox"
              checked={options.dataFeeds}
              onChange={(e) => set({ dataFeeds: e.target.checked })}
            />{' '}
            Data feeds (connect to the project’s external feeds)
          </label>
          {options.dataFeeds && <FeedAddresses />}
          <label className="toggle">
            <input
              type="checkbox"
              checked={options.badge}
              onChange={(e) => set({ badge: e.target.checked })}
            />{' '}
            “Prototype” badge
          </label>
        </div>
        {status.state === 'exporting' && <p role="status">Exporting…</p>}
        {status.state === 'error' && (
          <p className="error" role="alert">
            {status.message}
          </p>
        )}
        {status.state === 'done' && (
          <p role="status">
            Exported {status.result.files} files ({formatSize(status.result.bytes)}) to{' '}
            <code>{status.result.dir}</code>
            {status.result.removed > 0
              ? `; ${status.result.removed} files of the earlier export went to the trash`
              : ''}
            . Serve the folder over HTTP to open it (see README.txt).{' '}
            <button
              type="button"
              className="link"
              onClick={() => exporter.reveal(status.result.dir)}
            >
              Show folder
            </button>
          </p>
        )}
        {!exporter.available && <p className="muted">Exporting needs the HmiCraft desktop app.</p>}
        <div className="modal-actions">
          <button
            type="button"
            disabled={busy || !exporter.available}
            onClick={() => void exporter.run(options)}
          >
            {busy ? 'Exporting…' : 'Export to folder…'}
          </button>
          <button type="button" className="secondary" disabled={busy} onClick={close}>
            {status.state === 'done' ? 'Done' : 'Cancel'}
          </button>
        </div>
      </div>
    </div>
  );
}
