/**
 * Saved chats (11 § 11.11): `.hmicraft/chats/`, next to the other things that belong to this
 * computer and not to the project. Pictures and Claude's reasoning are left out: pictures would
 * make the files large, and reasoning is only valid in the conversation it was made in.
 */
import type Anthropic from '@anthropic-ai/sdk';

import type { PlatformFs } from '../../platform/types';
import { joinPath } from '../../platform/paths';
import type { ChatRowWithId } from './chat-store';
import type { PlanStep } from './harness';

type MessageParam = Anthropic.Beta.BetaMessageParam;
type Block = Anthropic.Beta.BetaContentBlockParam;

export const CHATS = '.hmicraft/chats';
export const MAX_CHATS = 30;
/** Older tool results are cut to this: the first request of a chat reads all of it again. */
const OLD_RESULT = 600;
/** The last messages that keep their tool results whole. */
const KEEP_WHOLE = 8;

export interface ChatInfo {
  id: string;
  title: string;
  /** ISO 8601 */
  savedAt: string;
}

export interface SavedChat extends ChatInfo {
  format: 'hmicraft.chat';
  formatVersion: 1;
  usd: number;
  plan: readonly PlanStep[];
  rows: readonly ChatRowWithId[];
  messages: readonly MessageParam[];
}

const PICTURE = '[picture, not kept]';

function storedBlock(b: Block, whole: boolean): Block | null {
  switch (b.type) {
    case 'thinking':
    case 'redacted_thinking':
    case 'fallback':
      return null;
    case 'image':
      return { type: 'text', text: PICTURE };
    case 'tool_result': {
      const { cache_control: _none, ...rest } = b;
      const content =
        typeof b.content === 'string' ? [{ type: 'text' as const, text: b.content }] : b.content;
      return {
        ...rest,
        content: (content ?? []).map((c) =>
          c.type !== 'text'
            ? { type: 'text' as const, text: PICTURE }
            : whole || c.text.length <= OLD_RESULT
              ? c
              : {
                  type: 'text' as const,
                  text: `${c.text.slice(0, OLD_RESULT)}\n[cut; ask again if you need it]`,
                },
        ),
      };
    }
    default:
      return b;
  }
}

/** The conversation as it is stored, and as a later chat can go on with it. */
export function storedMessages(messages: readonly MessageParam[]): MessageParam[] {
  // What a summary stands for is gone for Claude anyway.
  let from = 0;
  messages.forEach((m, i) => {
    if (Array.isArray(m.content) && m.content.some((b) => b.type === 'compaction')) from = i;
  });
  const out: MessageParam[] = [];
  messages.slice(from).forEach((m, i, list) => {
    const content = (
      typeof m.content === 'string'
        ? [{ type: 'text' as const, text: m.content }]
        : Array.isArray(m.content)
          ? m.content
          : []
    ).flatMap((b) => storedBlock(b, i >= list.length - KEEP_WHOLE) ?? []);
    if (content.length > 0) out.push({ role: m.role, content } as MessageParam);
  });
  // A call without its result cannot be sent: the chat ended in the middle of it.
  const last = out[out.length - 1];
  if (
    last?.role === 'assistant' &&
    Array.isArray(last.content) &&
    last.content.some((b) => b.type === 'tool_use')
  )
    out.pop();
  return out;
}

/** The rows as they are stored: without pictures, and without offers that hold no more. */
export function storedRows(rows: readonly ChatRowWithId[]): ChatRowWithId[] {
  return rows.map((r) => {
    if (r.kind === 'user' || r.kind === 'tool') return { ...r, images: [] };
    if (r.kind === 'end') return { ...r, edits: null };
    if (r.kind === 'approve') return { ...r, open: false, answer: r.answer ?? 'deny' };
    if (r.kind === 'notice') {
      const { action: _gone, ...rest } = r;
      return rest;
    }
    return r;
  });
}

const isInfo = (v: unknown): v is ChatInfo => {
  const o = v as Partial<ChatInfo> | null;
  return (
    typeof o === 'object' &&
    o !== null &&
    typeof o.id === 'string' &&
    /^[A-Za-z0-9-]+$/.test(o.id) &&
    typeof o.title === 'string' &&
    typeof o.savedAt === 'string'
  );
};

export class ChatFiles {
  constructor(
    private readonly fs: PlatformFs,
    private readonly root: string,
  ) {}

  private path(name: string): string {
    return joinPath(this.root, `${CHATS}/${name}.json`);
  }

  /** The saved chats, newest first. */
  async list(): Promise<ChatInfo[]> {
    try {
      const v = JSON.parse(await this.fs.readText(this.path('index'))) as unknown;
      return (Array.isArray(v) ? v : []).filter(isInfo);
    } catch {
      return [];
    }
  }

  private writeIndex(list: readonly ChatInfo[]): Promise<void> {
    return this.fs.writeTextAtomic(this.path('index'), `${JSON.stringify(list, null, 1)}\n`);
  }

  async read(id: string): Promise<SavedChat> {
    const v = JSON.parse(await this.fs.readText(this.path(id))) as Partial<SavedChat> | null;
    if (
      v?.format !== 'hmicraft.chat' ||
      v.formatVersion !== 1 ||
      !Array.isArray(v.rows) ||
      !Array.isArray(v.messages)
    )
      throw new Error('This chat cannot be read');
    return v as SavedChat;
  }

  async write(chat: Omit<SavedChat, 'format' | 'formatVersion'>): Promise<void> {
    await this.fs.writeTextAtomic(
      this.path(chat.id),
      JSON.stringify({ format: 'hmicraft.chat', formatVersion: 1, ...chat }),
    );
    const { id, title, savedAt } = chat;
    const list = [{ id, title, savedAt }, ...(await this.list()).filter((c) => c.id !== id)];
    for (const old of list.slice(MAX_CHATS)) await this.fs.trash(this.path(old.id)).catch(() => {});
    await this.writeIndex(list.slice(0, MAX_CHATS));
  }

  async remove(id: string): Promise<void> {
    await this.fs.trash(this.path(id)).catch(() => {});
    await this.writeIndex((await this.list()).filter((c) => c.id !== id));
  }
}
