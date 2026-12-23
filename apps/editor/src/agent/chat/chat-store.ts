/**
 * State of the chat panel (11 § 11.7): the conversation as it is shown, what it cost, and the
 * user's choices (app settings, 07 § 7.19, kept per user outside the project). The API key is not
 * here, only its last characters.
 */
import { create } from 'zustand';

import type { ChatInfo } from './chat-files';
import type { PlanStep, Question } from './harness';
import type { AddedImage } from './images';
import { CHAT_MODELS, DEFAULT_MODEL } from './models';
import {
  DEFAULT_PERMISSIONS,
  readPermissions,
  type Permissions,
  type PermissionId,
} from './permissions';

export type Effort = 'low' | 'medium' | 'high';

/** Ask: Claude looks, plays and answers. Build: Claude changes the project (11 § 11.7.5). */
export type ChatMode = 'ask' | 'build';

export interface ChatSettings {
  model: string;
  effort: Effort;
  /** Claude pauses when one message has cost this much, in dollars. */
  limitUsd: number;
  mode: ChatMode;
  /** What Claude may do in Build mode. */
  permissions: Permissions;
}

export const MIN_LIMIT = 0.1;
export const MAX_LIMIT = 50;
const DEFAULT_SETTINGS: ChatSettings = {
  model: DEFAULT_MODEL,
  effort: 'medium',
  limitUsd: 2,
  mode: 'build',
  permissions: DEFAULT_PERMISSIONS,
};

/** The user's answer on an approval card. */
export type ApprovalAnswer = 'allow' | 'chat' | 'deny';

/** What a notice offers to do. */
export type NoticeAction = 'continue' | 'retry' | 'key';

export type ChatRow =
  | { kind: 'user'; text: string; images: readonly string[] }
  | { kind: 'text'; text: string }
  /** A short remark between two steps. */
  | { kind: 'note'; text: string }
  | {
      kind: 'tool';
      title: string;
      detail: string;
      status: 'writing' | 'running' | 'ok' | 'failed';
      /** Data URLs of the pictures it returned. */
      images: readonly string[];
    }
  | { kind: 'notice'; tone: 'info' | 'error'; text: string; action?: NoticeAction }
  /** A question of Claude's; `answer` is null until the user answers or stops. */
  | { kind: 'question'; question: Question; answer: string | null; open: boolean }
  /** A change that waits for the user's OK (11 § 11.7.5); `answer` is null until then. */
  | {
      kind: 'approve';
      title: string;
      items: readonly string[];
      ids: readonly PermissionId[];
      answer: ApprovalAnswer | null;
      open: boolean;
    }
  /** The end of a message: its cost, and its edits while they can be undone together. */
  | { kind: 'end'; usd: number; edits: RunEdits | null };

/** The undo entries a message added, to take them back in one go. */
export interface RunEdits {
  /** Entries applied before the message. */
  from: number;
  labels: readonly string[];
}

export type ChatRowWithId = ChatRow & { id: number };

export interface MonthSpend {
  /** `2026-12` */
  month: string;
  usd: number;
}

const SETTINGS_KEY = 'hmicraft.chatSettings';
const SPEND_KEY = 'hmicraft.chatSpend';

function read(key: string): Record<string, unknown> {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? 'null') as unknown;
    return typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Not saved; it lasts for this session.
  }
}

export function validLimit(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= MIN_LIMIT && v <= MAX_LIMIT;
}

export function loadChatSettings(): ChatSettings {
  const raw = read(SETTINGS_KEY);
  const { model, effort, limitUsd, mode, permissions } = raw;
  return {
    model: CHAT_MODELS.some((m) => m.id === model) ? (model as string) : DEFAULT_SETTINGS.model,
    effort: effort === 'low' || effort === 'high' ? effort : DEFAULT_SETTINGS.effort,
    limitUsd: validLimit(limitUsd) ? limitUsd : DEFAULT_SETTINGS.limitUsd,
    mode: mode === 'ask' ? 'ask' : 'build',
    permissions: readPermissions(permissions),
  };
}

export function monthOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function loadSpend(now = new Date()): MonthSpend {
  const { month, usd } = read(SPEND_KEY);
  const current = monthOf(now);
  return month === current && typeof usd === 'number' && usd >= 0
    ? { month: current, usd }
    : { month: current, usd: 0 };
}

interface ChatState {
  /** The end of the stored key; null: none; undefined: not asked yet. */
  key: string | null | undefined;
  busy: boolean;
  rows: readonly ChatRowWithId[];
  /** Cost of this chat, in dollars. */
  usd: number;
  spend: MonthSpend;
  settings: ChatSettings;
  /** The steps of the job Claude works on; empty when there is no plan. */
  plan: readonly PlanStep[];
  /** Claude waits for an answer; what the user sends is the answer. */
  asking: boolean;
  /** Saved chats of this project, newest first. */
  saved: readonly ChatInfo[];
  /** The message being written, and its pictures. */
  draft: string;
  pictures: readonly AddedImage[];
  /** Increments on every request to show the panel. */
  showSeq: number;
  show(): void;
  /** Shows the panel with a message to check and send. */
  compose(text: string): void;
  setDraft(draft: string): void;
  setPictures(pictures: readonly AddedImage[]): void;
  setKey(key: string | null): void;
  setBusy(busy: boolean): void;
  setPlan(plan: readonly PlanStep[]): void;
  setAsking(asking: boolean): void;
  setSaved(saved: readonly ChatInfo[]): void;
  /** Shows a saved chat. */
  restore(rows: readonly ChatRowWithId[], usd: number, plan: readonly PlanStep[]): void;
  setSettings(s: Partial<ChatSettings>): void;
  /** Adds a row and returns its id. */
  add(row: ChatRow): number;
  patch(id: number, patch: Partial<ChatRow>): void;
  remove(ids: readonly number[]): void;
  addCost(usd: number): void;
  /** Takes the buttons off old notices: only the newest offer counts. */
  clearActions(): void;
  clear(): void;
}

let nextRow = 0;

export const useChat = create<ChatState>()((set) => ({
  key: undefined,
  busy: false,
  rows: [],
  usd: 0,
  spend: loadSpend(),
  settings: loadChatSettings(),
  plan: [],
  asking: false,
  saved: [],
  draft: '',
  pictures: [],
  showSeq: 0,
  show: () => set((s) => ({ showSeq: s.showSeq + 1 })),
  compose: (draft) => set((s) => ({ draft, showSeq: s.showSeq + 1 })),
  setDraft: (draft) => set({ draft }),
  setPictures: (pictures) => set({ pictures }),
  setKey: (key) => set({ key }),
  setBusy: (busy) => set({ busy }),
  setPlan: (plan) => set({ plan }),
  setAsking: (asking) => set({ asking }),
  setSaved: (saved) => set({ saved }),
  restore: (rows, usd, plan) =>
    set({ rows: rows.map((r) => ({ ...r, id: ++nextRow })), usd, plan, asking: false }),
  setSettings: (patch) =>
    set((s) => {
      // Another window may have stored something else since; only the change goes over it.
      write(SETTINGS_KEY, { ...loadChatSettings(), ...patch });
      return { settings: { ...s.settings, ...patch } };
    }),
  add: (row) => {
    const id = ++nextRow;
    set((s) => ({ rows: [...s.rows, { ...row, id }] }));
    return id;
  },
  patch: (id, patch) =>
    set((s) => ({
      rows: s.rows.map((r) => (r.id === id ? ({ ...r, ...patch } as ChatRowWithId) : r)),
    })),
  remove: (ids) =>
    set((s) => (ids.length === 0 ? s : { rows: s.rows.filter((r) => !ids.includes(r.id)) })),
  addCost: (usd) =>
    set((s) => {
      // Other windows add to the same month.
      const now = loadSpend();
      const spend = { month: now.month, usd: now.usd + usd };
      write(SPEND_KEY, spend);
      return { usd: s.usd + usd, spend };
    }),
  clearActions: () =>
    set((s) =>
      s.rows.some((r) => r.kind === 'notice' && r.action !== undefined)
        ? {
            rows: s.rows.map((r) => {
              if (r.kind !== 'notice' || r.action === undefined) return r;
              const { action: _gone, ...rest } = r;
              return rest;
            }),
          }
        : s,
    ),
  clear: () => set({ rows: [], usd: 0, busy: false, plan: [], asking: false }),
}));

/**
 * A limit or a permission set in one window holds in all of them at once. Model, effort and mode
 * are each window's own; a new one starts with the last choice.
 */
window.addEventListener('storage', (e) => {
  if (e.key !== SETTINGS_KEY) return;
  const { limitUsd, permissions } = loadChatSettings();
  useChat.setState((s) => ({ settings: { ...s.settings, limitUsd, permissions } }));
});
