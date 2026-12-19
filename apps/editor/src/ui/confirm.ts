/**
 * Confirmation before a destructive action (07 § 7.18). Use these instead of testing
 * `window.confirm` directly: the browser answers at once, but in the desktop app the Tauri dialog
 * plugin replaces `window.confirm` with a native message box that answers asynchronously (a
 * promise, always truthy when tested as a boolean). A dialog that fails to show counts as
 * "Cancel", and never surfaces as an unhandled rejection.
 */

function isThenable(v: unknown): v is PromiseLike<unknown> {
  return (
    (typeof v === 'object' || typeof v === 'function') &&
    v !== null &&
    typeof (v as { then?: unknown }).then === 'function'
  );
}

function failed(e: unknown): false {
  console.error('The confirmation dialog failed', e);
  return false;
}

/** Asks; resolves with the answer. */
export async function confirmAction(message: string): Promise<boolean> {
  try {
    const answer: unknown = window.confirm(message);
    return (await answer) === true;
  } catch (e) {
    return failed(e);
  }
}

/**
 * Asks, and runs `action` if the answer is yes: at once when the dialog answers at once (the
 * browser's `window.confirm`), else when the desktop app's message box is answered.
 */
export function ifConfirmed(message: string, action: () => void): void {
  let answer: unknown;
  try {
    answer = window.confirm(message);
  } catch (e) {
    failed(e);
    return;
  }
  if (!isThenable(answer)) {
    if (answer === true) action();
    return;
  }
  answer.then(
    (ok) => {
      if (ok === true) action();
    },
    (e: unknown) => failed(e),
  );
}
