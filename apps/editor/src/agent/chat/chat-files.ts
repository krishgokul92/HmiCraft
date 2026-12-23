/**
 * Saved chats (11 § 11.11): `.hmicraft/chats/`, next to the other things that belong to this
 * computer and not to the project. Pictures and Claude's reasoning are left out: pictures would
 * make the files large, and reasoning is only valid in the conversation it was made in.
 */
import type Anthropic from '@anthropic-ai/sdk';

import { ProjectDisk } from '../../project/disk';
import type { PlatformFs } from '../../platform/types';
import { ToolQueue } from '../tools';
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
/** How long to wait for the list of chats while another program holds it. */
const LIST_PATIENCE_MS = 1000;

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

/** A text without a word: the API refuses a conversation that holds one. */
export const isBlank = (b: Block): boolean => b.type === 'text' && b.text.trim() === '';

function storedBlock(b: Block, whole: boolean): Block | null {
  switch (b.type) {
    case 'text':
      return isBlank(b) ? null : b;
    case 'thinking':
    case 'redacted_thinking':
    case 'fallback':
      return null;
    case 'compaction':
      return b.content === null ? null : b;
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
  // What a summary stands for is gone for Claude anyway. One without content did not work out.
  let from = 0;
  messages.forEach((m, i) => {
    if (
      Array.isArray(m.content) &&
      m.content.some((b) => b.type === 'compaction' && b.content !== null)
    )
      from = i;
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
  // A call without its result cannot be sent: the chat ended in the middle of it. The rest of
  // that reply stays, because it may hold the summary of all that was before.
  const last = out.at(-1);
  if (last?.role === 'assistant' && Array.isArray(last.content)) {
    const content = last.content.filter((b) => b.type !== 'tool_use');
    out.pop();
    if (content.length > 0) out.push({ role: 'assistant', content });
  }
  return out;
}

/**
 * The rows as they are stored: without pictures, without offers that hold no more, and with
 * nothing that still runs or waits, because nobody would end it.
 */
export function storedRows(rows: readonly ChatRowWithId[]): ChatRowWithId[] {
  return rows.map((r) => {
    if (r.kind === 'user') return { ...r, images: [] };
    if (r.kind === 'tool')
      return r.status === 'ok' || r.status === 'failed'
        ? { ...r, images: [] }
        : { ...r, images: [], status: 'failed', detail: 'not finished' };
    if (r.kind === 'question') return { ...r, open: false };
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

const fileOf = (name: string): string => `${CHATS}/${name}.json`;

export class ChatFiles {
  /** One after the other: an older state must not land last, and the list has one writer. */
  private readonly writes = new ToolQueue();
  private readonly disk: ProjectDisk;

  constructor(
    private readonly fs: PlatformFs,
    root: string,
  ) {
    this.disk = new ProjectDisk(fs, root);
  }

  private path(name: string): string {
    return this.disk.abs(fileOf(name));
  }

  /**
   * The saved chats, newest first. Throws when the list is there but cannot be read, such as
   * while a virus scanner holds it: a save would write a list without the chats of before.
   */
  async list(): Promise<ChatInfo[]> {
    const read = (): Promise<string | null> => this.disk.read(fileOf('index'));
    const text = await this.disk.patiently(read, { ms: LIST_PATIENCE_MS });
    try {
      const v = JSON.parse(text ?? '[]') as unknown;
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
    // 1.0.0 stored texts without a word too.
    return { ...(v as SavedChat), messages: storedMessages(v.messages) };
  }

  write(chat: Omit<SavedChat, 'format' | 'formatVersion'>): Promise<void> {
    const text = JSON.stringify({ format: 'hmicraft.chat', formatVersion: 1, ...chat });
    const { id, title, savedAt } = chat;
    return this.writes.run(async () => {
      await this.disk.expectProject();
      await this.fs.writeTextAtomic(this.path(id), text);
      const list = [{ id, title, savedAt }, ...(await this.list()).filter((c) => c.id !== id)];
      for (const old of list.slice(MAX_CHATS))
        await this.fs.trash(this.path(old.id)).catch(() => {});
      await this.writeIndex(list.slice(0, MAX_CHATS));
    });
  }

  remove(id: string): Promise<void> {
    return this.writes.run(async () => {
      const list = await this.list();
      await this.fs.trash(this.path(id)).catch(() => {});
      await this.writeIndex(list.filter((c) => c.id !== id));
    });
  }
}
