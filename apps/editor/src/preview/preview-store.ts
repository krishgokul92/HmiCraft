/**
 * State of "Preview on device" (08 § 8.4): whether the server runs, its link, the connected
 * devices, and the user's interface and port choice (an app setting, 07 § 7.19, kept per user
 * outside the project).
 */
import { create } from 'zustand';

import type { NetInterface, PreviewServerInfo } from '../platform/types';

export type PreviewStatus = 'off' | 'starting' | 'on' | 'error';

export type DeviceStatus = 'connecting' | 'loading' | 'running' | 'notResponding' | 'failed';

export interface DeviceRow {
  id: number;
  /** From the user agent, e.g. "Chrome on Android (Pixel 8)". */
  name: string;
  userAgent: string;
  address: string;
  status: DeviceStatus;
  /** Frames per second from the device's `perf` messages; null until the first. */
  fps: number | null;
  /** The device's viewport (CSS px), from `hello`. */
  screen?: readonly [number, number];
  error?: string | undefined;
}

export interface PreviewSettings {
  /** Interface address; null = the first LAN address; `0.0.0.0` = all interfaces. */
  address: string | null;
  port: number;
}

export const DEFAULT_PREVIEW_PORT = 7420;
export const ALL_INTERFACES = '0.0.0.0';
const SETTINGS_KEY = 'hmicraft.previewSettings';

function loadSettings(): PreviewSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null') as unknown;
    if (typeof raw === 'object' && raw !== null) {
      const r = raw as Record<string, unknown>;
      const port =
        typeof r['port'] === 'number' && r['port'] >= 1 && r['port'] <= 65535
          ? r['port']
          : DEFAULT_PREVIEW_PORT;
      return { address: typeof r['address'] === 'string' ? r['address'] : null, port };
    }
  } catch {
    // Missing or unreadable: the defaults.
  }
  return { address: null, port: DEFAULT_PREVIEW_PORT };
}

interface PreviewState {
  dialogOpen: boolean;
  status: PreviewStatus;
  info: PreviewServerInfo | null;
  /** The port that was asked for when the server started. */
  requestedPort: number | null;
  error: string | null;
  interfaces: readonly NetInterface[];
  devices: readonly DeviceRow[];
  settings: PreviewSettings;
  setDialogOpen(open: boolean): void;
  setInterfaces(list: readonly NetInterface[]): void;
  setSettings(s: Partial<PreviewSettings>): void;
  starting(): void;
  started(info: PreviewServerInfo, requestedPort: number): void;
  failed(error: string): void;
  stopped(): void;
  upsertDevice(row: DeviceRow): void;
  updateDevice(id: number, patch: Partial<DeviceRow>): void;
  removeDevice(id: number): void;
}

export const usePreview = create<PreviewState>((set) => ({
  dialogOpen: false,
  status: 'off',
  info: null,
  requestedPort: null,
  error: null,
  interfaces: [],
  devices: [],
  settings: loadSettings(),
  setDialogOpen: (dialogOpen) => set({ dialogOpen }),
  setInterfaces: (interfaces) => set({ interfaces }),
  setSettings: (s) =>
    set((st) => {
      const settings = { ...st.settings, ...s };
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
      } catch {
        // Not saved; the choice lasts for this session.
      }
      return { settings };
    }),
  starting: () => set({ status: 'starting', error: null }),
  started: (info, requestedPort) =>
    set({ status: 'on', info, requestedPort, error: null, devices: [] }),
  failed: (error) => set({ status: 'error', error, info: null, devices: [] }),
  stopped: () => set({ status: 'off', info: null, devices: [], requestedPort: null }),
  upsertDevice: (row) =>
    set((st) => ({
      devices: st.devices.some((d) => d.id === row.id)
        ? st.devices.map((d) => (d.id === row.id ? row : d))
        : [...st.devices, row],
    })),
  updateDevice: (id, patch) =>
    set((st) => ({ devices: st.devices.map((d) => (d.id === id ? { ...d, ...patch } : d)) })),
  removeDevice: (id) => set((st) => ({ devices: st.devices.filter((d) => d.id !== id) })),
}));

/** The address to bind for the saved choice: it, if still present, else the first LAN one. */
export function chooseAddress(saved: string | null, list: readonly NetInterface[]): string {
  if (saved === ALL_INTERFACES) return saved;
  if (saved !== null && list.some((i) => i.address === saved)) return saved;
  return (
    list.find((i) => i.private && !i.loopback)?.address ??
    list.find((i) => !i.loopback)?.address ??
    list[0]?.address ??
    '127.0.0.1'
  );
}
