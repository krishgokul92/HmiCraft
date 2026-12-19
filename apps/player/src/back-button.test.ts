import { describe, expect, it } from 'vitest';

import { BACK_STATE_KEY, watchBackButton, type BackButtonWindow } from './back-button';

/** A window with a history stack and event listeners. */
function fakeWindow() {
  const listeners = new Map<string, ((e: Event) => void)[]>();
  const stack: unknown[] = [null];
  let index = 0;
  const win: BackButtonWindow & {
    fire(type: string): void;
    back(): void;
    readonly length: number;
  } = {
    history: {
      get state() {
        return stack[index];
      },
      pushState(data: unknown) {
        stack.splice(index + 1);
        stack.push(data);
        index++;
      },
    },
    addEventListener(type, listener) {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    },
    removeEventListener(type, listener) {
      listeners.set(
        type,
        (listeners.get(type) ?? []).filter((l) => l !== listener),
      );
    },
    fire(type) {
      for (const l of listeners.get(type) ?? []) l(new Event(type));
    },
    back() {
      if (index === 0) return;
      index--;
      this.fire('popstate');
    },
    get length() {
      return stack.length;
    },
  };
  return win;
}

describe('03.6 Android back button in device preview', () => {
  it('arms after a user gesture and reports every back press', () => {
    const win = fakeWindow();
    let presses = 0;
    const stop = watchBackButton(win, () => presses++);
    // Before a gesture nothing is pushed: back leaves the page as usual.
    expect(win.length).toBe(1);
    win.fire('pointerdown');
    expect(win.history.state).toEqual({ [BACK_STATE_KEY]: true });
    win.back();
    expect(presses).toBe(1);
    expect(win.history.state).toEqual({ [BACK_STATE_KEY]: true });
    win.back();
    expect(presses).toBe(2);
    win.fire('keydown');
    expect(win.length).toBe(2);
    stop();
    win.back();
    expect(presses).toBe(2);
  });
});
