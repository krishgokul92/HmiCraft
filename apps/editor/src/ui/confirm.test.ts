/**
 * Confirmations in the browser (`window.confirm` answers at once) and in the desktop app, where
 * the Tauri dialog plugin replaces it with a message box that answers with a promise, or rejects
 * when the webview may not show it (the "Uncaught (in promise)" of the perf run, closing a project
 * with unsaved changes).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { confirmAction, ifConfirmed } from './confirm';

afterEach(() => {
  vi.restoreAllMocks();
});

const flush = async (): Promise<void> => {
  for (let i = 0; i < 3; i++) await Promise.resolve();
};

describe('07.18 confirmations', () => {
  it('the browser answers at once', async () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const action = vi.fn();
    ifConfirmed('Delete?', action);
    expect(action).toHaveBeenCalledTimes(1);
    expect(ask).toHaveBeenCalledWith('Delete?');
    expect(await confirmAction('Delete?')).toBe(true);
    ask.mockReturnValue(false);
    ifConfirmed('Delete?', action);
    expect(action).toHaveBeenCalledTimes(1);
    expect(await confirmAction('Delete?')).toBe(false);
  });

  it("the desktop app's message box answers later: the action waits for the answer", async () => {
    let answer: (ok: boolean) => void = () => {};
    vi.spyOn(window, 'confirm').mockImplementation(
      () => new Promise<boolean>((r) => (answer = r)) as unknown as boolean,
    );
    const action = vi.fn();
    ifConfirmed('Close?', action);
    // A promise is truthy: the action must not run before the answer.
    expect(action).not.toHaveBeenCalled();
    answer(false);
    await flush();
    expect(action).not.toHaveBeenCalled();

    ifConfirmed('Close?', action);
    answer(true);
    await flush();
    expect(action).toHaveBeenCalledTimes(1);

    const asked = confirmAction('Close?');
    answer(true);
    expect(await asked).toBe(true);
  });

  it('a message box the app may not show counts as Cancel, without an unhandled rejection', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(window, 'confirm').mockImplementation(
      () => Promise.reject('dialog.message not allowed') as unknown as boolean,
    );
    const action = vi.fn();
    ifConfirmed('Close?', action);
    expect(await confirmAction('Close?')).toBe(false);
    await flush();
    expect(action).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledTimes(2);
  });
});
