/**
 * The Android back button in device preview (03 § 3.6 "Hardware back", P1). A web page cannot
 * read the back button as a key, but the button (and the back gesture) goes back in the page's
 * history: after the first user gesture the page pushes one history entry, and every `popstate`
 * that returns to the entry below it is a press of the back button. The page then pushes the
 * entry again, so the next press is caught too, and the player receives the key `GoBack`
 * (the DOM key name of the Android back key), which runs hardware back in the runtime unless a
 * `keyDown` trigger takes it.
 *
 * The entry is pushed only after a user gesture: Chrome skips history entries that a page added
 * without one when the user goes back.
 */

/** The parts of `window` the watcher uses. */
export interface BackButtonWindow {
  readonly history: {
    readonly state: unknown;
    pushState(data: unknown, unused: string): void;
  };
  addEventListener(type: string, listener: (e: Event) => void, options?: unknown): void;
  removeEventListener(type: string, listener: (e: Event) => void, options?: unknown): void;
}

/** Marks the history entry the watcher pushes. */
export const BACK_STATE_KEY = 'hmicraftBackTrap';

function isTrap(state: unknown): boolean {
  return (
    typeof state === 'object' &&
    state !== null &&
    (state as Record<string, unknown>)[BACK_STATE_KEY] === true
  );
}

/**
 * Calls `onBack` for every press of the browser's back button (Android back) once the user has
 * touched or typed on the page. Returns a function that stops watching (the pushed entry stays).
 */
export function watchBackButton(win: BackButtonWindow, onBack: () => void): () => void {
  let armed = false;
  const arm = (): void => {
    if (armed) return;
    armed = true;
    if (!isTrap(win.history.state)) win.history.pushState({ [BACK_STATE_KEY]: true }, '');
  };
  const onGesture = (): void => arm();
  const onPopState = (): void => {
    if (!armed || isTrap(win.history.state)) return;
    win.history.pushState({ [BACK_STATE_KEY]: true }, '');
    onBack();
  };
  win.addEventListener('pointerdown', onGesture, true);
  win.addEventListener('keydown', onGesture, true);
  win.addEventListener('popstate', onPopState);
  return () => {
    win.removeEventListener('pointerdown', onGesture, true);
    win.removeEventListener('keydown', onGesture, true);
    win.removeEventListener('popstate', onPopState);
  };
}
