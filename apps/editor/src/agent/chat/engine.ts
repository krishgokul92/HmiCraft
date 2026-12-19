/**
 * The chat panel's agent loop (11 § 11.7.2): sends the conversation, shows the reply as it
 * arrives, runs the tools Claude calls and goes on until Claude is done, the user stops it or the
 * message reaches its spending limit. Loaded with the first message, because it brings the SDK.
 *
 * The conversation only ever grows at its end. The API caches it by its start, and ties Claude's
 * reasoning to everything before it, so a change further up would cost money and lose reasoning.
 */
import Anthropic from '@anthropic-ai/sdk';

import type { ClaudeApi } from '../../platform/types';
import { checkArgs } from '../json-args';
import type { ToolContent } from '../tool-types';
import { TOOLS, type ToolActivity, type ToolSet } from '../tools';
import { apiFetch } from './api-fetch';
import type { ChatRow, ChatSettings, NoticeAction } from './chat-store';
import {
  CHAT_TOOLS,
  DeadEnd,
  checkMessage,
  type PlanStep,
  type Question,
  type WorkReview,
} from './harness';
import { modelName, money, replyCost } from './models';
import { SUMMARY_INSTRUCTIONS, SYSTEM_PROMPT } from './prompt';

type MessageParam = Anthropic.Beta.BetaMessageParam;
type Block = Anthropic.Beta.BetaContentBlockParam;
type Reply = Anthropic.Beta.BetaMessage;
type ToolUse = Anthropic.Beta.BetaToolUseBlock;
type Params = Parameters<Anthropic['beta']['messages']['stream']>[0];

/** A picture the user added. */
export interface ChatImage {
  mime: 'image/png' | 'image/jpeg';
  base64: string;
}

/** Where the loop shows what happens. */
export interface ChatView {
  add(row: ChatRow): number;
  patch(id: number, patch: Partial<ChatRow>): void;
  remove(ids: readonly number[]): void;
  addCost(usd: number): void;
  setPlan(plan: readonly PlanStep[]): void;
  /** Shows a question and waits for the answer; null when the user stops. */
  ask(question: Question, signal: AbortSignal): Promise<string | null>;
}

export interface ChatEngineOptions {
  api: ClaudeApi;
  /** Reports each finished call to `onActivity`. */
  tools: (onActivity: (a: ToolActivity) => void) => ToolSet;
  settings: () => ChatSettings;
  view: ChatView;
  /** Looks over the work before a message ends (11 § 11.11). */
  review: WorkReview;
  /** An earlier conversation to go on with. */
  earlier?: { messages: readonly MessageParam[]; plan: readonly PlanStep[] };
  /** Waits before a repeated request. */
  wait?: (ms: number) => Promise<void>;
}

const MAX_TOKENS = 64_000;
/** Requests for one message: far more than any task needs, a stop for a loop that never ends. */
export const MAX_REQUESTS = 100;
/** A longer conversation is summarized by the API. */
const SUMMARIZE_AT = 150_000;
/** How often a reply that broke off or came back damaged is asked for again. */
const MAX_REPEATS = 2;
/** How often the check before the end may send Claude back to work in one message. */
const MAX_CHECKS = 2;
/** Streamed text reaches the panel at most this often. */
const SHOW_EVERY_MS = 50;
/** For replies that broke off: the API reports their length only at the end. */
const CHARS_PER_TOKEN = 3.5;

const BETAS = [
  'thinking-display-updates-2026-08-18',
  'thinking-binding-controls-2026-08-01',
  'server-side-fallback-2026-07-01',
  'compact-2026-01-12',
];

const CACHE = { type: 'ephemeral', ttl: '1h' } as const;

/** How the work on a message ended. */
export interface TurnResult {
  /** What it cost, in dollars. */
  usd: number;
  /** The message was taken out of the conversation: it can be changed and sent again. */
  removed: boolean;
}

type Outcome = 'done' | 'stopped' | 'paused';

class Declined extends Error {}

const dataUrl = (c: { mimeType: string; data: string }): string =>
  `data:${c.mimeType};base64,${c.data}`;

function resultBlock(c: ToolContent): Anthropic.Beta.BetaTextBlockParam | ImageBlock {
  return c.type === 'text'
    ? { type: 'text', text: c.text === '' ? '(nothing)' : c.text }
    : imageBlock(c.mimeType, c.data);
}

type ImageBlock = Anthropic.Beta.BetaImageBlockParam;

function imageBlock(mime: string, data: string): ImageBlock {
  return {
    type: 'image',
    source: {
      type: 'base64',
      media_type: mime === 'image/jpeg' ? 'image/jpeg' : 'image/png',
      data,
    },
  };
}

/** The API's own words about an error, without the JSON around them. */
function apiMessage(e: InstanceType<typeof Anthropic.APIError>): string {
  const body = e.error as { error?: { message?: unknown } } | undefined;
  const message = body?.error?.message;
  return typeof message === 'string' ? message : e.message;
}

/** An error in plain words, and what the user can do about it. */
export function explainError(e: unknown): { text: string; action: NoticeAction } {
  if (e instanceof Anthropic.APIConnectionError) {
    const cause = e.cause instanceof Error ? e.cause.message : '';
    return {
      text:
        cause === '' ? 'Anthropic could not be reached. Check your internet connection.' : cause,
      action: 'retry',
    };
  }
  if (e instanceof Anthropic.AuthenticationError)
    return { text: 'Anthropic does not accept the stored API key.', action: 'key' };
  if (e instanceof Anthropic.APIError) {
    const said = apiMessage(e);
    if (e.type === 'billing_error')
      return {
        text: `Your Anthropic account cannot pay for this. Add credit in the Claude Console, then try again. (${said})`,
        action: 'retry',
      };
    if (e instanceof Anthropic.RateLimitError)
      return {
        text: `Your Anthropic account has reached a limit. Wait a moment, or check the limits in the Claude Console. (${said})`,
        action: 'retry',
      };
    if (e instanceof Anthropic.NotFoundError || e instanceof Anthropic.PermissionDeniedError)
      return {
        text: `Your key may not use this model. Choose another one. (${said})`,
        action: 'retry',
      };
    if (e.status === undefined || e.status >= 500)
      return {
        text: `Anthropic is busy or has a problem. Try again in a moment. (${said})`,
        action: 'retry',
      };
    return { text: `Anthropic refused the request: ${said}`, action: 'retry' };
  }
  return { text: e instanceof Error ? e.message : String(e), action: 'retry' };
}

/** The API cannot take this conversation as it is. */
function refused(e: unknown): boolean {
  return e instanceof Anthropic.APIError && (e.status === 400 || e.status === 413);
}

/**
 * A reply that had begun and broke off: a lost connection, a problem at Anthropic or a tool call
 * that is no JSON. The same request may work again. Errors before that were already repeated by
 * the SDK, where it helps.
 */
function brokeOff(e: unknown, begun: boolean): boolean {
  if (e instanceof Anthropic.APIUserAbortError) return false;
  if (!(e instanceof Anthropic.APIError)) return begun;
  return begun && e.status === undefined;
}

export class ChatEngine {
  readonly messages: MessageParam[];
  private plan: readonly PlanStep[];
  private readonly client: Anthropic;
  private readonly tools: ToolSet;
  private readonly toolParams: Anthropic.Beta.BetaTool[];
  private readonly wait: (ms: number) => Promise<void>;
  private readonly deadEnd = new DeadEnd();
  private lastActivity: ToolActivity | null = null;
  private abort: AbortController | null = null;
  /** Where the user's last message begins, to take it out if Claude or the API refuses it. */
  private turnStart = 0;
  /** Set when the API refused the request's extras; then this chat goes on without them. */
  private plain = false;

  constructor(private readonly options: ChatEngineOptions) {
    this.messages = [...(options.earlier?.messages ?? [])];
    this.plan = options.earlier?.plan ?? [];
    this.client = new Anthropic({
      // The shell adds the real key (11 § 11.7.1); the SDK only wants one to be there.
      apiKey: 'added-by-the-shell',
      authToken: null,
      baseURL: 'https://api.anthropic.com',
      fetch: apiFetch(options.api),
      dangerouslyAllowBrowser: true,
    });
    this.tools = options.tools((a) => {
      this.lastActivity = a;
    });
    this.toolParams = [...this.tools.list(), ...CHAT_TOOLS]
      .map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.inputSchema as unknown as Anthropic.Beta.BetaTool.InputSchema,
        // Long edits arrive while they are written; `ToolSet` checks them before they run.
        eager_input_streaming: true,
      }))
      .sort((a, b) => (a.name < b.name ? -1 : 1));
    this.wait = options.wait ?? ((ms) => new Promise((done) => setTimeout(done, ms)));
  }

  /** Sends a message and works on it until Claude is done, pauses or is stopped. */
  async send(note: string, text: string, images: readonly ChatImage[]): Promise<TurnResult> {
    this.turnStart = this.messages.length;
    this.messages.push({
      role: 'user',
      content: [
        ...images.map((i) => imageBlock(i.mime, i.base64)),
        { type: 'text', text: `${note}\n\n${text}` },
      ],
    });
    return this.work();
  }

  /** Goes on after a pause or an error, with the conversation as it is. */
  async resume(): Promise<TurnResult> {
    const last = this.messages[this.messages.length - 1];
    if (last === undefined) return { usd: 0, removed: false };
    if (last.role === 'assistant') this.messages.push({ role: 'user', content: 'Go on.' });
    return this.work();
  }

  /** Ends the reply; a tool call that runs finishes first. */
  stop(): void {
    this.abort?.abort();
  }

  private async work(): Promise<TurnResult> {
    const { view, review } = this.options;
    const abort = new AbortController();
    this.abort = abort;
    let usd = 0;
    let removed = false;
    review.begin();
    try {
      const outcome = await this.loop(abort.signal, (more) => {
        usd += more;
        if (more > 0) view.addCost(more);
        return usd;
      });
      if (outcome === 'stopped') view.add({ kind: 'notice', tone: 'info', text: 'Stopped.' });
    } catch (e) {
      const { text, action } = explainError(e);
      // With the message still in it, every later request would be refused again.
      removed = e instanceof Declined || refused(e);
      if (removed) this.messages.length = this.turnStart;
      view.add({
        kind: 'notice',
        tone: 'error',
        text: removed ? `${text} Your message was taken out of the conversation.` : text,
        ...(removed ? {} : { action }),
      });
    } finally {
      this.abort = null;
      review.end();
    }
    return { usd, removed };
  }

  private async loop(signal: AbortSignal, charge: (usd: number) => number): Promise<Outcome> {
    const { view, settings, review } = this.options;
    let checks = 0;
    const told = new Set<string>();
    for (let n = 1; ; n++) {
      if (signal.aborted) return 'stopped';
      const reply = await this.request(signal, charge);
      if (reply === null) return 'stopped';
      const { message, toolRows } = reply;
      const cost = charge(0);

      // The declined text is not part of the conversation, nor is a call it was writing.
      if (message.stop_reason === 'refusal') {
        view.remove(toolRows);
        throw new Declined(
          'Claude declined to answer this. Edits it made before stay. Try other words.',
        );
      }
      if (message.content.length > 0)
        this.messages.push({ role: 'assistant', content: message.content as Block[] });

      const calls = message.content.filter((b): b is ToolUse => b.type === 'tool_use');
      if (calls.length > 0)
        await this.runTools(calls, toolRows, message.stop_reason === 'max_tokens', signal);
      else if (message.stop_reason === 'max_tokens') {
        view.add({
          kind: 'notice',
          tone: 'info',
          text: 'The answer reached its length limit.',
          action: 'continue',
        });
        return 'paused';
      } else if (message.stop_reason !== 'pause_turn') {
        const findings = review.findings(this.plan);
        if (findings.length === 0) return 'done';
        const short = findings.map((f) => f.short).join(', ');
        // What Claude was told and left as it is has a reason, which its answer gives.
        if (checks >= MAX_CHECKS || findings.every((f) => told.has(f.key))) {
          view.add({ kind: 'notice', tone: 'info', text: `Still open: ${short}.` });
          return 'done';
        }
        checks++;
        for (const f of findings) told.add(f.key);
        view.add({ kind: 'note', text: `Check before the end: ${short}.` });
        this.messages.push({ role: 'user', content: checkMessage(findings) });
      }

      if (signal.aborted) return 'stopped';
      const limit = settings().limitUsd;
      if (cost >= limit || n >= MAX_REQUESTS) {
        view.add({
          kind: 'notice',
          tone: 'info',
          text:
            cost >= limit
              ? `Paused: this message has cost ${money(cost)}, and your limit is ${money(limit)} per message.`
              : `Paused after ${MAX_REQUESTS} steps.`,
          action: 'continue',
        });
        return 'paused';
      }
    }
  }

  /** One reply; null when the user stopped it. `toolRows` are the rows of its tool calls. */
  private async request(
    signal: AbortSignal,
    charge: (usd: number) => number,
  ): Promise<{ message: Reply; toolRows: number[] } | null> {
    let withoutExtras = false;
    for (let repeats = 0; ;) {
      const reply = new ReplyRows(this.options.view);
      const { model } = this.options.settings();
      let usage: Partial<Anthropic.Beta.BetaUsage> | null = null;
      let chars = 0;
      try {
        const stream = this.client.beta.messages.stream(this.params(), { signal });
        for await (const event of stream) {
          if (event.type === 'message_start') usage = event.message.usage;
          chars += reply.show(event);
        }
        const message = await stream.finalMessage();
        reply.finish();
        charge(replyCost(model, message.usage));
        return { message, toolRows: reply.toolRows };
      } catch (e) {
        // A reply that broke off costs what was read and written so far.
        if (usage !== null)
          charge(
            replyCost(model, {
              ...usage,
              iterations: null,
              output_tokens: Math.ceil(chars / CHARS_PER_TOKEN),
            }),
          );
        if (signal.aborted) {
          // What Claude had written stays to read; a call it was writing never ran.
          reply.finish();
          this.options.view.remove(reply.toolRows);
          return null;
        }
        reply.drop();
        if (this.refusedExtras(e)) {
          this.plain = withoutExtras = true;
          continue;
        }
        if (!brokeOff(e, usage !== null) || repeats >= MAX_REPEATS) {
          // Refused without the extras too: they were not the reason.
          if (withoutExtras && refused(e)) this.plain = false;
          throw e;
        }
        repeats++;
        await this.wait(1000 * 2 ** repeats);
      }
    }
  }

  /**
   * The extras (notes between steps, a second model, summaries) are in beta: a model or an
   * account may not take one of them. A refused request is free, so it goes out once more without
   * them, unless the conversation already holds blocks that need them.
   */
  private refusedExtras(e: unknown): boolean {
    return (
      !this.plain &&
      e instanceof Anthropic.BadRequestError &&
      !this.messages.some(
        (m) =>
          Array.isArray(m.content) &&
          m.content.some((b) => b.type === 'compaction' || b.type === 'fallback'),
      )
    );
  }

  private params(): Params {
    const { model, effort } = this.options.settings();
    const base = {
      model,
      max_tokens: MAX_TOKENS,
      system: [{ type: 'text' as const, text: SYSTEM_PROMPT, cache_control: CACHE }],
      tools: this.toolParams,
      messages: this.messages,
      cache_control: CACHE,
      output_config: { effort },
    };
    if (this.plain) return { ...base, thinking: { type: 'adaptive' } };
    return {
      ...base,
      thinking: {
        type: 'adaptive',
        display: 'updates',
        block_binding: { prefix_mismatch_behavior: 'drop_block' },
      },
      fallbacks: 'default',
      context_management: {
        edits: [
          {
            type: 'compact_20260112',
            trigger: { type: 'input_tokens', value: SUMMARIZE_AT },
            instructions: SUMMARY_INSTRUCTIONS,
          },
        ],
      },
      betas: [...BETAS],
    };
  }

  /** Runs the calls in order and adds their results: the API wants one for every call. */
  private async runTools(
    calls: readonly ToolUse[],
    rows: readonly number[],
    cutOff: boolean,
    signal: AbortSignal,
  ): Promise<void> {
    const { view, review } = this.options;
    const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    const skip = (call: ToolUse, row: number | undefined, why: string, detail: string): void => {
      if (row !== undefined) view.patch(row, { status: 'failed', detail });
      results.push({ type: 'tool_result', tool_use_id: call.id, content: why, is_error: true });
    };
    for (const [i, call] of calls.entries()) {
      const row = rows[i];
      if (cutOff) {
        skip(
          call,
          row,
          'Not run: your reply reached its length limit, so this call may be incomplete. Split the work into smaller calls.',
          'too long; Claude tries again in parts',
        );
        continue;
      }
      if (signal.aborted) {
        skip(call, row, 'Not run: the user pressed Stop.', 'stopped');
        continue;
      }
      if (row !== undefined) view.patch(row, { status: 'running', detail: '' });
      if (CHAT_TOOLS.some((t) => t.name === call.name)) {
        const { text, isError } = await this.runChatTool(call, row, signal);
        results.push({
          type: 'tool_result',
          tool_use_id: call.id,
          content: text,
          ...(isError ? { is_error: true } : {}),
        });
        continue;
      }
      this.lastActivity = null;
      const result = await this.tools.call(call.name, call.input);
      const activity = this.lastActivity as ToolActivity | null;
      const failed = result.isError === true;
      const pictures = result.content.filter((c) => c.type === 'image').length;
      if (!failed) review.ran(call.name, pictures);
      const said = result.content.find((c) => c.type === 'text')?.text ?? '';
      const advice = this.deadEnd.after(call.name, failed, said);
      if (row !== undefined)
        view.patch(row, {
          status: result.isError === true ? 'failed' : 'ok',
          detail: activity?.detail ?? '',
          images: result.content.flatMap((c) => (c.type === 'image' ? [dataUrl(c)] : [])),
        });
      results.push({
        type: 'tool_result',
        tool_use_id: call.id,
        content: [
          ...result.content.map(resultBlock),
          ...(advice === '' ? [] : [{ type: 'text' as const, text: advice }]),
        ],
        ...(result.isError === true ? { is_error: true } : {}),
      });
    }
    this.messages.push({ role: 'user', content: results });
  }

  /** The plan and the questions live in the panel, not in the project. */
  private async runChatTool(
    call: ToolUse,
    row: number | undefined,
    signal: AbortSignal,
  ): Promise<{ text: string; isError: boolean }> {
    const { view } = this.options;
    const tool = CHAT_TOOLS.find((t) => t.name === call.name)!;
    const problem = checkArgs(tool.inputSchema, call.input);
    if (problem !== null) {
      if (row !== undefined) view.patch(row, { status: 'failed', detail: problem });
      return { text: `Bad arguments. ${problem}`, isError: true };
    }
    // The plan and the question are shown in their own way; the line of the call would repeat them.
    if (row !== undefined) view.remove([row]);
    if (call.name === 'plan') {
      this.plan = (call.input as { steps: PlanStep[] }).steps;
      view.setPlan(this.plan);
      return { text: 'Shown.', isError: false };
    }
    const answer = await view.ask(call.input as Question, signal);
    return answer === null
      ? { text: 'No answer: the user pressed Stop.', isError: true }
      : { text: `The user answered: ${answer}`, isError: false };
  }
}

const titleOf = (name: string): string =>
  [...TOOLS, ...CHAT_TOOLS].find((t) => t.name === name)?.title ?? name;

/** Shows one reply while it streams in. Text is collected, so long replies stay cheap to show. */
class ReplyRows {
  readonly toolRows: number[] = [];
  private readonly rows: number[] = [];
  private open: { kind: 'text' | 'note' | 'tool'; id: number | null; text: string } | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly view: ChatView) {}

  private add(row: ChatRow): number {
    const id = this.view.add(row);
    this.rows.push(id);
    return id;
  }

  /** Takes a stream event; returns the characters Claude wrote in it. */
  show(event: Anthropic.Beta.BetaRawMessageStreamEvent): number {
    if (event.type === 'content_block_start') {
      const block = event.content_block;
      if (block.type === 'text') this.open = { kind: 'text', id: null, text: block.text };
      else if (block.type === 'thinking') this.open = { kind: 'note', id: null, text: '' };
      else if (block.type === 'tool_use') {
        const id = this.add({
          kind: 'tool',
          title: titleOf(block.name),
          detail: '',
          status: 'writing',
          images: [],
        });
        this.toolRows.push(id);
        this.open = { kind: 'tool', id, text: '' };
      } else if (block.type === 'compaction')
        this.add({
          kind: 'notice',
          tone: 'info',
          text: 'The chat has become long, so its older part was summarized for Claude.',
        });
      else if (block.type === 'fallback')
        this.add({
          kind: 'notice',
          tone: 'info',
          text: `${modelName(block.from.model)} declined this; ${modelName(block.to.model)} goes on.`,
        });
    } else if (event.type === 'content_block_delta') {
      const d = event.delta;
      const text =
        d.type === 'text_delta'
          ? d.text
          : d.type === 'thinking_delta'
            ? d.thinking
            : d.type === 'input_json_delta'
              ? d.partial_json
              : '';
      if (text === '' || this.open === null) return 0;
      this.open.text += text;
      this.timer ??= setTimeout(() => this.flush(), SHOW_EVERY_MS);
      return text.length;
    } else if (event.type === 'content_block_stop') {
      this.flush();
      this.open = null;
    }
    return 0;
  }

  private flush(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    const { open } = this;
    if (open === null) return;
    if (open.kind === 'tool') {
      const kb = Math.round(open.text.length / 1000);
      if (kb >= 1 && open.id !== null) this.view.patch(open.id, { detail: `writing, ${kb} KB` });
      return;
    }
    // Thinking blocks are empty unless they hold a note for the user.
    if (open.text.trim() === '') return;
    if (open.id === null) open.id = this.add({ kind: open.kind, text: open.text });
    else this.view.patch(open.id, { text: open.text });
  }

  finish(): void {
    this.flush();
    this.open = null;
  }

  /** Removes everything this reply showed: it is asked for again. */
  drop(): void {
    this.finish();
    this.view.remove(this.rows);
  }
}
