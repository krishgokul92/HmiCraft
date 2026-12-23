/** A scripted Claude API for tests: each request gets the next reply of the script. */
import type { ClaudeApi, ClaudeApiEvent } from '../../platform/types';

export type FakeBlock =
  | { text: string }
  | { note: string }
  | { tool: string; input: unknown; /** Sent as it is, to break the JSON. */ raw?: string }
  /** A summary of the conversation; null: the API could not write one. */
  | { compaction: string | null }
  | { fallback: [string, string] };

export interface FakeReply {
  blocks?: FakeBlock[];
  stop?: string;
  usage?: Record<string, unknown>;
  /** An HTTP error instead of a reply. */
  error?: { status: number; type: string; message: string };
  /** The shell's error: no connection, or a lost one after the blocks. */
  lost?: string;
  /** Keeps the reply open after the blocks until the request is cancelled. */
  hang?: boolean;
  /** The model that answers. */
  model?: string;
}

export interface FakeRequest {
  version: string;
  beta: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- tests look anywhere in it
  body: any;
  text: string;
}

let nextId = 0;

/** The server-sent events of a reply, as the Messages API writes them. */
export function replyEvents(r: FakeReply): string[] {
  const out: string[] = [];
  const event = (type: string, data: object): void => {
    out.push(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  };
  const usage = { input_tokens: 1000, output_tokens: 1, ...r.usage };
  event('message_start', {
    message: {
      id: `msg_${++nextId}`,
      type: 'message',
      role: 'assistant',
      model: r.model ?? 'claude-opus-5-5',
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: { ...usage, output_tokens: 1 },
    },
  });
  (r.blocks ?? []).forEach((b, index) => {
    const start = (content_block: object): void =>
      event('content_block_start', { index, content_block });
    const delta = (d: object): void => event('content_block_delta', { index, delta: d });
    const halves = (s: string): string[] => {
      const half = Math.ceil(s.length / 2);
      return [s.slice(0, half), s.slice(half)].filter((x) => x !== '');
    };
    if ('text' in b) {
      start({ type: 'text', text: '' });
      for (const text of halves(b.text)) delta({ type: 'text_delta', text });
    } else if ('note' in b) {
      start({ type: 'thinking', thinking: '', signature: '' });
      for (const thinking of halves(b.note)) delta({ type: 'thinking_delta', thinking });
      delta({ type: 'signature_delta', signature: `sig_${index}` });
    } else if ('tool' in b) {
      start({ type: 'tool_use', id: `toolu_${++nextId}`, name: b.tool, input: {} });
      for (const partial_json of halves(b.raw ?? JSON.stringify(b.input)))
        delta({ type: 'input_json_delta', partial_json });
    } else if ('compaction' in b) {
      start({ type: 'compaction', content: null, encrypted_content: null });
      const encrypted_content = b.compaction === null ? null : 'enc';
      delta({ type: 'compaction_delta', content: b.compaction, encrypted_content });
    } else {
      const [from, to] = b.fallback;
      start({
        type: 'fallback',
        from: { model: from },
        to: { model: to },
        trigger: { type: 'refusal' },
      });
    }
    event('content_block_stop', { index });
  });
  if (r.lost !== undefined || r.hang === true) return out;
  const tools = (r.blocks ?? []).some((b) => 'tool' in b);
  event('message_delta', {
    delta: { stop_reason: r.stop ?? (tools ? 'tool_use' : 'end_turn'), stop_sequence: null },
    usage: { ...usage, output_tokens: r.usage?.['output_tokens'] ?? 100 },
  });
  event('message_stop', {});
  return out;
}

export class FakeClaudeApi implements ClaudeApi {
  readonly requests: FakeRequest[] = [];
  cancelled = 0;
  stored: string | null = 'wxyz';
  /** Called when a request arrives, before its reply. */
  onRequest: (n: number) => void = () => {};

  private readonly script: FakeReply[];

  constructor(script: FakeReply[] = []) {
    this.script = script;
  }

  key = (): Promise<string | null> => Promise.resolve(this.stored);

  setKey = (key: string): Promise<string> => {
    if (!key.startsWith('sk-ant-'))
      return Promise.reject(new Error('This is not a Claude API key'));
    this.stored = key.slice(-4);
    return Promise.resolve(this.stored);
  };

  clearKey = (): Promise<void> => {
    this.stored = null;
    return Promise.resolve();
  };

  send: ClaudeApi['send'] = (request, onEvent) => {
    this.requests.push({
      version: request.version,
      beta: request.beta,
      body: JSON.parse(request.body) as unknown,
      text: request.body,
    });
    const reply = this.script.shift() ?? { blocks: [{ text: 'End of the script.' }] };
    let live = true;
    const emit = (e: ClaudeApiEvent): void => {
      if (live) onEvent(e);
    };
    void (async () => {
      await Promise.resolve();
      this.onRequest(this.requests.length);
      if (reply.lost !== undefined && reply.blocks === undefined) {
        emit({ type: 'error', message: reply.lost });
        return;
      }
      if (reply.error !== undefined) {
        const { status, type, message } = reply.error;
        emit({
          type: 'head',
          status,
          headers: [
            ['content-type', 'application/json'],
            ['x-should-retry', 'false'],
          ],
        });
        emit({ type: 'data', text: JSON.stringify({ type: 'error', error: { type, message } }) });
        emit({ type: 'end' });
        return;
      }
      emit({ type: 'head', status: 200, headers: [['content-type', 'text/event-stream']] });
      for (const text of replyEvents(reply)) {
        await new Promise((done) => setTimeout(done, 0));
        emit({ type: 'data', text });
      }
      if (reply.hang === true) return;
      emit(reply.lost !== undefined ? { type: 'error', message: reply.lost } : { type: 'end' });
    })();
    return () => {
      live = false;
      this.cancelled++;
    };
  };
}
