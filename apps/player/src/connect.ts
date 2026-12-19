/**
 * How the Play iframe receives its MessagePort from the editor.
 *
 * 1. The editor creates `<iframe sandbox="allow-scripts" src="…/play.html">` and listens for
 *    `message` events whose `source` is that iframe's `contentWindow`.
 * 2. The player page posts `{ type: 'hmicraft.play.waiting' }` to its parent (target `*`: the
 *    sandboxed page has an opaque origin, and the message carries nothing secret).
 * 3. The editor answers once with `{ type: 'hmicraft.play.connect' }`, transferring one end of a
 *    new `MessageChannel`: `iframe.contentWindow.postMessage(msg, '*', [channel.port2])`.
 * 4. Everything else (08 § 8.3) goes over the port; `window.postMessage` is not used again.
 */

/** Player → parent: the page is ready for its port. */
export const WAITING_MESSAGE = 'hmicraft.play.waiting';
/** Parent → player: carries the MessagePort in `event.ports[0]`. */
export const CONNECT_MESSAGE = 'hmicraft.play.connect';
/**
 * Player → parent: a key that belongs to the editor even while the prototype has focus
 * (07 § 7.15: `F5` stops Play). `{ type, key, shiftKey }`; the prototype does not see it.
 */
export const HOST_KEY_MESSAGE = 'hmicraft.play.hostKey';

/** Keys the editor keeps while the Play iframe has focus. */
export const HOST_KEYS: ReadonlySet<string> = new Set(['F5']);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

/**
 * Waits for the parent's connect message and calls `onPort` with the port (once). Announces
 * itself to the parent. Returns a function that stops waiting.
 */
export function connectFromParent(win: Window, onPort: (port: MessagePort) => void): () => void {
  const onMessage = (e: MessageEvent): void => {
    if (e.source !== win.parent) return;
    const data: unknown = e.data;
    if (!isRecord(data) || data['type'] !== CONNECT_MESSAGE) return;
    const port = e.ports[0];
    if (port === undefined) return;
    win.removeEventListener('message', onMessage);
    onPort(port);
  };
  win.addEventListener('message', onMessage);
  if (win.parent !== win) win.parent.postMessage({ type: WAITING_MESSAGE }, '*');
  return () => win.removeEventListener('message', onMessage);
}
