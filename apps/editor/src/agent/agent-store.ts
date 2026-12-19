/**
 * State of the Claude link (11 § 11.6): whether it runs, who connected, what Claude did, and the
 * user's choices (app settings, 07 § 7.19, kept per user outside the project).
 */
import { create } from 'zustand';

import type { AgentServerInfo } from '../platform/types';
import type { AgentAccess, ToolActivity } from './tools';

export type AgentStatus = 'off' | 'starting' | 'on' | 'error';

export interface AgentSettings {
  port: number;
  access: AgentAccess;
  /** Connect whenever a project opens. Off until the user turns it on. */
  autoStart: boolean;
}

export const DEFAULT_AGENT_PORT = 7430;
export const MAX_ACTIVITY = 100;
const SETTINGS_KEY = 'hmicraft.agentSettings';

export function loadAgentSettings(): AgentSettings {
  const settings: AgentSettings = { port: DEFAULT_AGENT_PORT, access: 'edit', autoStart: false };
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null') as unknown;
    if (typeof raw === 'object' && raw !== null) {
      const r = raw as Record<string, unknown>;
      if (validPort(r['port'])) settings.port = r['port'];
      if (r['access'] === 'look') settings.access = 'look';
      settings.autoStart = r['autoStart'] === true;
    }
  } catch {
    // Missing or unreadable: the defaults.
  }
  return settings;
}

export function validPort(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 1024 && v <= 65535;
}

export interface ActivityRow extends ToolActivity {
  id: number;
}

interface AgentState {
  dialogOpen: boolean;
  status: AgentStatus;
  info: AgentServerInfo | null;
  error: string | null;
  /** Name of the program that connected last, e.g. "claude-code"; null until one does. */
  client: string | null;
  /** Newest first. */
  activity: readonly ActivityRow[];
  settings: AgentSettings;
  setDialogOpen(open: boolean): void;
  setSettings(s: Partial<AgentSettings>): void;
  starting(): void;
  started(info: AgentServerInfo): void;
  failed(error: string): void;
  stopped(): void;
  connected(client: string): void;
  addActivity(a: ToolActivity): void;
}

let nextRow = 0;

export const useAgent = create<AgentState>((set) => ({
  dialogOpen: false,
  status: 'off',
  info: null,
  error: null,
  client: null,
  activity: [],
  settings: loadAgentSettings(),
  setDialogOpen: (dialogOpen) => set({ dialogOpen }),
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
  started: (info) => set({ status: 'on', info, error: null, client: null, activity: [] }),
  failed: (error) => set({ status: 'error', error, info: null, client: null }),
  stopped: () => set({ status: 'off', info: null, client: null, error: null }),
  connected: (client) => set({ client }),
  addActivity: (a) =>
    set((st) => ({ activity: [{ ...a, id: ++nextRow }, ...st.activity].slice(0, MAX_ACTIVITY) })),
}));
