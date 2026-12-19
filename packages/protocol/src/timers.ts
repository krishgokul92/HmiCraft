/**
 * Time and logging for the endpoints, injectable for tests. The defaults look the host's
 * globals up at call time (so fake timers installed later still apply) without depending on
 * DOM or Node typings: this package is headless (09 § 9.2).
 */

export interface Timers {
  /** Wall-clock milliseconds; only differences matter. */
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface Logger {
  warn(message: string): void;
  error(message: string): void;
}

interface HostGlobals {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  console?: { warn(...args: unknown[]): void; error(...args: unknown[]): void };
}

const host = (): HostGlobals => globalThis as unknown as HostGlobals;

/** The host's `setTimeout`/`clearTimeout` and `Date.now`. */
export const systemTimers: Timers = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => host().setTimeout(fn, ms),
  clearTimeout: (handle) => host().clearTimeout(handle),
};

/** Logs to the host's console, if there is one. */
export const consoleLogger: Logger = {
  warn: (message) => host().console?.warn(`[protocol] ${message}`),
  error: (message) => host().console?.error(`[protocol] ${message}`),
};
