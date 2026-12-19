/** UI of "Preview on device" (08 § 8.4) and "Export prototype…" (08 § 8.6). */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { ExportDialog } from '../export/ExportDialog';
import { WebExporter, useExportUi } from '../export/exporter';
import { demoPlatform, demoStore, fakePlayerWeb } from '../export/test-fixtures';
import { DRIVE_DEMO_ROOT } from '../platform/drive-demo';
import type { MemoryPlatform } from '../platform/memory';
import { MemoryPreviewServer } from '../platform/memory-preview';
import * as M from '../shell/model-commands';
import { DevicePreview } from './device-preview';
import { PreviewButton, PreviewDialog } from './PreviewDialog';
import { usePreview } from './preview-store';

const settle = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await act(() => new Promise((r) => setTimeout(r, 0)));
};

afterEach(() => {
  cleanup();
  usePreview.getState().stopped();
  usePreview.getState().setDialogOpen(false);
  useExportUi.getState().setOpen(false);
});

function preview(platform: MemoryPlatform) {
  const store = demoStore();
  return new DevicePreview({
    platform,
    store: () => store,
    root: DRIVE_DEMO_ROOT,
    device: () => ({
      id: 'dev_center',
      name: 'Center display',
      width: 1920,
      height: 1080,
      dpr: 1,
      class: 'embedded',
    }),
    bundle: (assetUrl) => M.bundle(store, assetUrl),
    playerWeb: () => Promise.resolve(fakePlayerWeb()),
  });
}

describe('07.1 / 08.4 Preview on device dialog', () => {
  it('starts sharing, lists devices with Disconnect, and stops sharing', async () => {
    const server = new MemoryPreviewServer();
    const p = preview(demoPlatform({ previewServer: server }));
    render(
      <>
        <PreviewButton />
        <PreviewDialog preview={p} />
      </>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Preview on device' }));
    const dialog = await screen.findByRole('dialog', { name: 'Preview on device' });
    await settle();
    // The first LAN address is the default; "All interfaces" only on request.
    const select = within(dialog).getByRole('combobox', { name: 'Network interface' });
    expect((select as HTMLSelectElement).value).toBe('192.168.1.23');
    expect(within(dialog).getByRole('option', { name: 'All interfaces (0.0.0.0)' })).toBeTruthy();
    expect(
      (within(dialog).getByRole('spinbutton', { name: 'Port' }) as HTMLInputElement).value,
    ).toBe('7420');
    expect(server.running).toBe(false);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Start sharing' }));
    await settle();
    expect(server.starts).toEqual([{ address: '192.168.1.23', port: 7420 }]);
    const qr = within(dialog).getByRole('img', { name: 'QR code of the preview link' });
    expect(qr.getAttribute('src')).toMatch(/^data:image\/svg\+xml/);
    expect(within(dialog).getByText(/^http:\/\/192\.168\.1\.23:7420\/\?t=/)).toBeTruthy();
    expect(within(dialog).getByText(/turn off sleep/)).toBeTruthy();
    expect(within(dialog).getByText('No devices yet.')).toBeTruthy();

    act(() => {
      server.connect();
    });
    await settle();
    expect(within(dialog).getByText('Chrome on Android (Pixel 8)')).toBeTruthy();
    expect(within(dialog).getByText('192.168.1.40')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Preview on device' }).textContent).toContain('1');
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Disconnect Chrome on Android (Pixel 8)' }),
    );
    await settle();
    expect(within(dialog).getByText('No devices yet.')).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Stop sharing' }));
    await settle();
    expect(server.running).toBe(false);
    expect(within(dialog).getByRole('button', { name: 'Start sharing' })).toBeTruthy();
  });

  it('says so where device preview cannot run', async () => {
    render(<PreviewDialog preview={preview(demoPlatform())} />);
    act(() => usePreview.getState().setDialogOpen(true));
    expect(await screen.findByText(/needs the HmiCraft desktop app/)).toBeTruthy();
  });
});

describe('08.6 Export prototype dialog', () => {
  it('exports with the chosen options into the picked folder', async () => {
    const platform = demoPlatform({ exportFolderResult: '/out/demo' });
    const exporter = new WebExporter({
      platform,
      store: () => demoStore(),
      root: DRIVE_DEMO_ROOT,
      playerWeb: () => Promise.resolve(fakePlayerWeb()),
    });
    render(<ExportDialog exporter={exporter} />);
    act(() => useExportUi.getState().setOpen(true));
    const dialog = await screen.findByRole('dialog', { name: 'Export prototype' });
    // Defaults: project start screen, active device, default theme and locale, feeds off, badge on.
    expect(
      (within(dialog).getByRole('combobox', { name: 'Theme' }) as HTMLSelectElement).value,
    ).toBe('night');
    expect(
      (within(dialog).getByRole('checkbox', { name: /Data feeds/ }) as HTMLInputElement).checked,
    ).toBe(false);
    expect(
      (within(dialog).getByRole('checkbox', { name: /Prototype/ }) as HTMLInputElement).checked,
    ).toBe(true);
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Locale' }), {
      target: { value: 'de-DE' },
    });
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Start screen' }), {
      target: { value: 'scr_settings' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Export to folder…' }));
    await settle();
    expect(within(dialog).getByRole('status').textContent).toMatch(/Exported 12 files/);
    // A web export asks for an empty folder or an earlier export (the default options).
    expect(platform.exportPicks).toEqual([{}]);
    const html = await platform.fs.readText('/out/demo/index.html');
    expect(html).toContain('"startScreen":"scr_settings"');
    expect(html).toContain('"locale":"de-DE"');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Show folder' }));
    expect(platform.revealed).toEqual(['/out/demo']);
  });

  it('reports a folder that cannot take the export', async () => {
    const platform = demoPlatform({ exportFolderResult: '/busy', files: { '/busy/x.txt': 'x' } });
    const exporter = new WebExporter({
      platform,
      store: () => demoStore(),
      root: DRIVE_DEMO_ROOT,
      playerWeb: () => Promise.resolve(fakePlayerWeb()),
    });
    render(<ExportDialog exporter={exporter} />);
    act(() => useExportUi.getState().setOpen(true));
    fireEvent.click(await screen.findByRole('button', { name: 'Export to folder…' }));
    await settle();
    expect(screen.getByRole('alert').textContent).toMatch(/not empty/);
  });

  it('reports a folder the desktop shell refuses before granting it', async () => {
    const platform = demoPlatform();
    // The Rust command rejects with its message (preview_cmd.rs `pick_export_folder`).
    platform.dialogs.pickExportFolder = () =>
      Promise.reject('That folder is not empty. Choose an empty folder, or one that holds…');
    const exporter = new WebExporter({
      platform,
      store: () => demoStore(),
      root: DRIVE_DEMO_ROOT,
      playerWeb: () => Promise.resolve(fakePlayerWeb()),
    });
    render(<ExportDialog exporter={exporter} />);
    act(() => useExportUi.getState().setOpen(true));
    fireEvent.click(await screen.findByRole('button', { name: 'Export to folder…' }));
    await settle();
    expect(screen.getByRole('alert').textContent).toMatch(/not empty/);
  });
});
