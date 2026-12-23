/**
 * A `fetch` for the Claude SDK that goes through the shell (11 § 11.7.1). The shell knows one
 * address and adds the API key, so this hands over only the body and the two version headers.
 */
import type { ClaudeApi } from '../../platform/types';

/**
 * Half an emoji, left where a text was cut, stands in JSON as the escape of a lone surrogate. The
 * API refuses the whole request for it, and every later one that holds the same conversation.
 */
const HALF_EMOJI = /(?<!\\)((?:\\\\)*)\\ud[89a-f][0-9a-f]{2}/g;

export function apiFetch(api: ClaudeApi): typeof fetch {
  return (input, init) =>
    new Promise<Response>((resolve, reject) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method !== 'POST' || url.pathname !== '/v1/messages' || typeof init?.body !== 'string') {
        reject(new TypeError(`Not available in HmiCraft: ${method} ${url.pathname}`));
        return;
      }
      const { signal } = init;
      const body = init.body.replace(HALF_EMOJI, '$1\\ufffd');
      if (signal?.aborted === true) {
        reject(new DOMException('Aborted', 'AbortError'));
        return;
      }
      const headers = new Headers(init.headers);
      const encoder = new TextEncoder();
      let out: ReadableStreamDefaultController<Uint8Array> | null = null;
      let over = false;

      const finish = (error?: Error): void => {
        if (over) return;
        over = true;
        signal?.removeEventListener('abort', onAbort);
        if (out === null) {
          reject(error ?? new TypeError('The connection closed without an answer'));
        } else if (error === undefined) out.close();
        else out.error(error);
      };
      const cancel = api.send(
        {
          version: headers.get('anthropic-version') ?? '',
          beta: (headers.get('anthropic-beta') ?? '').replace(/\s/g, ''),
          body,
        },
        (e) => {
          if (over) return;
          if (e.type === 'head') {
            const stream = new ReadableStream<Uint8Array>({
              start: (c) => {
                out = c;
              },
              cancel: () => {
                over = true;
                cancel();
              },
            });
            resolve(new Response(stream, { status: e.status, headers: e.headers }));
          } else if (e.type === 'data') out?.enqueue(encoder.encode(e.text));
          else finish(e.type === 'error' ? new TypeError(e.message) : undefined);
        },
      );
      const onAbort = (): void => {
        if (over) return;
        cancel();
        finish(new DOMException('Aborted', 'AbortError'));
      };
      signal?.addEventListener('abort', onAbort);
    });
}
