/**
 * Host side of the Play iframe (for the editor and the dev harness): creates the sandboxed
 * iframe and hands it one end of a `MessageChannel` (see `connect.ts`). Wrap the returned port
 * with `messagePortPort` and give it to an `EditorEndpoint`.
 */
import { CONNECT_MESSAGE, WAITING_MESSAGE } from './connect';

export interface PlayFrame {
  readonly iframe: HTMLIFrameElement;
  /**
   * The editor's end of the channel, once the page asked for it. Rejects if the page does not
   * ask within `timeoutMs` (e.g. its scripts were blocked).
   */
  readonly port: Promise<MessagePort>;
  /** Removes the iframe (the player stops with it). */
  dispose(): void;
}

export interface PlayFrameOptions {
  /** Default 10000 ms. */
  timeoutMs?: number;
  /** Accessible name of the iframe. Default "Prototype". */
  title?: string;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

/**
 * Appends `<iframe sandbox="allow-scripts" src={src}>` to `container` (no same-origin access,
 * 09 § 9.7) and connects it. `src` is the player page, e.g. `/play.html`.
 */
export function createPlayFrame(
  container: HTMLElement,
  src: string,
  options: PlayFrameOptions = {},
): PlayFrame {
  const doc = container.ownerDocument;
  const win = doc.defaultView ?? window;
  const iframe = doc.createElement('iframe');
  iframe.setAttribute('sandbox', 'allow-scripts');
  iframe.title = options.title ?? 'Prototype';
  Object.assign(iframe.style, {
    display: 'block',
    width: '100%',
    height: '100%',
    border: '0',
    background: '#000000',
  });
  let cleanup = (): void => {};
  const port = new Promise<MessagePort>((resolve, reject) => {
    const onMessage = (e: MessageEvent): void => {
      const target = iframe.contentWindow;
      if (target === null || e.source !== target) return;
      const data: unknown = e.data;
      if (!isRecord(data) || data['type'] !== WAITING_MESSAGE) return;
      cleanup();
      const channel = new MessageChannel();
      target.postMessage({ type: CONNECT_MESSAGE }, '*', [channel.port2]);
      resolve(channel.port1);
    };
    const timer = win.setTimeout(() => {
      cleanup();
      reject(new Error(`The player page did not start within ${options.timeoutMs ?? 10000} ms`));
    }, options.timeoutMs ?? 10000);
    cleanup = () => {
      win.clearTimeout(timer);
      win.removeEventListener('message', onMessage);
    };
    win.addEventListener('message', onMessage);
  });
  // Avoid unhandled rejections when the caller only uses `dispose`.
  port.catch(() => {});
  iframe.src = src;
  container.append(iframe);
  return {
    iframe,
    port,
    dispose: () => {
      cleanup();
      iframe.remove();
    },
  };
}
