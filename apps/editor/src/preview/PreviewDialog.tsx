/**
 * "Preview on device" (08 § 8.4, toolbar): interface and port, Start sharing, then the QR code
 * and link, the connected devices (name from the user agent, address, fps) with Disconnect, and
 * Stop sharing. Closing the dialog keeps sharing; the toolbar button shows the device count.
 */
import { NumInput } from '../ui/fields';
import { Icon } from '../ui/Icon';
import { useEffect, useMemo } from 'react';

import { FeedQuestion } from '../play/FeedQuestion';
import { useEditor } from '../state/editor-store';
import type { DevicePreview } from './device-preview';
import { loopbackFeeds } from './feed-warning';
import {
  ALL_INTERFACES,
  chooseAddress,
  usePreview,
  type DeviceRow,
  type DeviceStatus,
} from './preview-store';

/** What the device page and the README say about sleep (08 § 8.4). */
export const SLEEP_NOTE =
  'On the device, turn off sleep or auto-lock: browsers only keep the screen awake over HTTPS.';

const STATUS_TEXT: Record<DeviceStatus, string> = {
  connecting: 'Connecting',
  loading: 'Loading',
  running: 'Running',
  notResponding: 'Not responding',
  failed: 'Failed',
};

/** Toolbar button (07 § 7.1): opens the dialog; shows how many devices are connected. */
export function PreviewButton() {
  const status = usePreview((s) => s.status);
  const count = usePreview((s) => s.devices.length);
  const sharing = status === 'on';
  return (
    <button
      type="button"
      className={sharing ? 'sharing' : undefined}
      title={
        sharing ? `Sharing with ${count} device${count === 1 ? '' : 's'}` : 'Preview on device'
      }
      aria-label="Preview on device"
      onClick={() => usePreview.getState().setDialogOpen(true)}
    >
      <Icon name="phone" />
      {sharing ? ` ${count}` : ''}
    </button>
  );
}

function fpsText(d: DeviceRow): string {
  return d.fps === null ? '–' : d.fps.toFixed(0);
}

export function PreviewDialog({ preview }: { preview: DevicePreview }) {
  const open = usePreview((s) => s.dialogOpen);
  const status = usePreview((s) => s.status);
  const info = usePreview((s) => s.info);
  const error = usePreview((s) => s.error);
  const interfaces = usePreview((s) => s.interfaces);
  const devices = usePreview((s) => s.devices);
  const settings = usePreview((s) => s.settings);
  const requestedPort = usePreview((s) => s.requestedPort);
  const session = useEditor((s) => s.session);
  useEditor((s) => s.revision);

  useEffect(() => {
    if (open && status !== 'on') void preview.refreshInterfaces();
  }, [open, status, preview]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') usePreview.getState().setDialogOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const address = chooseAddress(settings.address, interfaces);
  const warnings = useMemo(
    () => (session && devices.length > 0 ? loopbackFeeds(session.store) : []),
    [session, devices.length],
  );
  if (!open) return null;
  const close = () => usePreview.getState().setDialogOpen(false);
  const qr = info ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(info.qrSvg)}` : '';
  const boundName =
    info?.address === ALL_INTERFACES
      ? 'All interfaces'
      : (interfaces.find((i) => i.address === info?.address)?.name ?? info?.address ?? '');

  return (
    <div className="modal-backdrop">
      <div
        className="modal preview-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="preview-title"
      >
        <h2 id="preview-title">Preview on device</h2>
        {!preview.available ? (
          <>
            <p>Device preview needs the HmiCraft desktop app.</p>
            <div className="modal-actions">
              <button type="button" className="secondary" onClick={close}>
                Close
              </button>
            </div>
          </>
        ) : status !== 'on' || !info ? (
          <>
            <p>
              Devices on your network that open the link can view this prototype and follow your
              edits live. They cannot change the project. Nothing is shared until you start.
            </p>
            <div className="preview-form">
              <label>
                Network{' '}
                <select
                  aria-label="Network interface"
                  value={address}
                  onChange={(e) => usePreview.getState().setSettings({ address: e.target.value })}
                >
                  {interfaces.map((i) => (
                    <option key={i.address} value={i.address}>
                      {i.loopback
                        ? `This computer only (${i.address})`
                        : `${i.name} (${i.address})`}
                    </option>
                  ))}
                  <option value={ALL_INTERFACES}>All interfaces (0.0.0.0)</option>
                </select>
              </label>
              <label>
                Port{' '}
                <NumInput
                  label="Port"
                  min={1024}
                  max={65535}
                  step={1}
                  value={settings.port}
                  onCommit={(port) => {
                    if (Number.isInteger(port)) usePreview.getState().setSettings({ port: port! });
                  }}
                />
              </label>
            </div>
            {address === ALL_INTERFACES && (
              <p className="warn-text">
                All interfaces also listens on networks other than your LAN (for example a VPN).
              </p>
            )}
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <div className="modal-actions">
              <button
                type="button"
                disabled={status === 'starting'}
                onClick={() => void preview.start({ address, port: settings.port })}
              >
                {status === 'starting' ? 'Starting…' : 'Start sharing'}
              </button>
              <button type="button" className="secondary" onClick={close}>
                Close
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="preview-share">
              <img className="preview-qr" src={qr} alt="QR code of the preview link" />
              <div>
                <p>Scan the code, or open this link on the device:</p>
                <p>
                  <code className="preview-url">{info.url}</code>
                </p>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => void navigator.clipboard?.writeText(info.url)}
                >
                  Copy link
                </button>
                <p className="muted">
                  {boundName} · port {info.port}
                  {requestedPort !== null && requestedPort !== info.port
                    ? ` (${requestedPort} was taken)`
                    : ''}
                </p>
                <p className="muted">{SLEEP_NOTE}</p>
              </div>
            </div>
            <h3>Devices ({devices.length}/8)</h3>
            {devices.length === 0 ? (
              <p className="muted">No devices yet.</p>
            ) : (
              <table className="preview-devices">
                <thead>
                  <tr>
                    <th>Device</th>
                    <th>Address</th>
                    <th>fps</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {devices.map((d) => (
                    <tr key={d.id}>
                      <td title={d.userAgent}>{d.name}</td>
                      <td>{d.address}</td>
                      <td>{fpsText(d)}</td>
                      <td title={d.error}>{STATUS_TEXT[d.status]}</td>
                      <td>
                        <button
                          type="button"
                          className="secondary"
                          aria-label={`Disconnect ${d.name}`}
                          onClick={() => preview.disconnect(d.id)}
                        >
                          Disconnect
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <FeedQuestion />
            {warnings.length > 0 && (
              <p className="warn-text" role="alert">
                {warnings.length === 1 ? 'A data feed uses' : 'Data feeds use'} a loopback address (
                {warnings.join(', ')}). On a device, 127.0.0.1 means the device itself; use this
                computer’s LAN address instead.
              </p>
            )}
            <div className="modal-actions">
              <button type="button" className="danger" onClick={() => void preview.stop()}>
                Stop sharing
              </button>
              <button type="button" className="secondary" onClick={close}>
                Close
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
