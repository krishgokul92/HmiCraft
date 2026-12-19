/** Shared measurement helpers for the M0 spikes. Throwaway code: clarity over abstraction. */

export interface Stats {
  n: number;
  mean: number;
  p50: number;
  p95: number;
  p99: number;
  min: number;
  max: number;
}

export function stats(samples: readonly number[]): Stats {
  const s = [...samples].sort((a, b) => a - b);
  const n = s.length;
  if (n === 0) return { n: 0, mean: NaN, p50: NaN, p95: NaN, p99: NaN, min: NaN, max: NaN };
  const q = (p: number) => s[Math.min(n - 1, Math.max(0, Math.ceil(p * n) - 1))]!;
  const mean = s.reduce((a, b) => a + b, 0) / n;
  return {
    n,
    mean: r3(mean),
    p50: r3(q(0.5)),
    p95: r3(q(0.95)),
    p99: r3(q(0.99)),
    min: r3(s[0]!),
    max: r3(s[n - 1]!),
  };
}

/** Rounds to 3 decimals (µs precision for ms values). */
export function r3(x: number): number {
  return Math.round(x * 1000) / 1000;
}

export interface EnvInfo {
  userAgent: string;
  gpuVendor: string;
  gpuRenderer: string;
  devicePixelRatio: number;
  screen: string;
  hardwareConcurrency: number;
  webgl2: boolean;
  maxTextureSize: number;
  maxSamples: number;
  extensions: string[];
  date: string;
}

/** Describes the browser and GPU. Uses `gl` if given, else a throwaway WebGL2 context. */
export function envInfo(gl?: WebGL2RenderingContext): EnvInfo {
  const ctx = gl ?? document.createElement('canvas').getContext('webgl2');
  const dbg = ctx?.getExtension('WEBGL_debug_renderer_info');
  return {
    userAgent: navigator.userAgent,
    gpuVendor: ctx ? String(ctx.getParameter(dbg ? dbg.UNMASKED_VENDOR_WEBGL : ctx.VENDOR)) : 'n/a',
    gpuRenderer: ctx
      ? String(ctx.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : ctx.RENDERER))
      : 'n/a',
    devicePixelRatio: window.devicePixelRatio,
    screen: `${screen.width}x${screen.height}`,
    hardwareConcurrency: navigator.hardwareConcurrency,
    webgl2: ctx !== null,
    maxTextureSize: ctx ? Number(ctx.getParameter(ctx.MAX_TEXTURE_SIZE)) : 0,
    maxSamples: ctx ? Number(ctx.getParameter(ctx.MAX_SAMPLES)) : 0,
    extensions: ctx?.getSupportedExtensions() ?? [],
    date: new Date().toISOString(),
  };
}

/**
 * Blocks until the GPU has finished all submitted work, by reading one pixel back.
 * Lets a CPU timer measure CPU + GPU cost of a frame. Distorts pipelining, so use it for
 * relative comparisons only.
 */
export function syncGpu(gl: WebGL2RenderingContext): void {
  const px = new Uint8Array(4);
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
}

export function nextFrame(): Promise<number> {
  return new Promise((resolve) => requestAnimationFrame(resolve));
}

const channel = new MessageChannel();
const pending: (() => void)[] = [];
channel.port1.onmessage = () => pending.shift()?.();

/**
 * Yields to the event loop without waiting for a display frame. Unlike `requestAnimationFrame`
 * and timers, MessageChannel messages are not throttled when the page is in the background.
 */
export function yieldTask(): Promise<void> {
  return new Promise((resolve) => {
    pending.push(resolve);
    channel.port2.postMessage(0);
  });
}

/**
 * Times `fn` `frames` times after `warmup` untimed runs, yielding to the event loop between
 * runs. Not tied to vsync: use it with `syncGpu` for CPU+GPU cost, not for frame rates.
 */
export async function timeFrames(
  frames: number,
  warmup: number,
  fn: (i: number) => void,
): Promise<number[]> {
  const out: number[] = [];
  for (let i = 0; i < warmup + frames; i++) {
    await yieldTask();
    const t0 = performance.now();
    fn(i);
    const dt = performance.now() - t0;
    if (i >= warmup) out.push(dt);
  }
  return out;
}

const logEl = (): HTMLElement => {
  let el = document.getElementById('log');
  if (!el) {
    el = document.createElement('pre');
    el.id = 'log';
    document.body.appendChild(el);
  }
  return el;
};

export function log(msg: string): void {
  logEl().textContent += `${msg}\n`;
  console.log(msg);
}

declare global {
  interface Window {
    __SPIKE_RESULT__?: unknown;
    __SPIKE_ERROR__?: string;
  }
}

/**
 * Publishes a spike result: on `window.__SPIKE_RESULT__` (for automation), on the page,
 * and to the dev server, which saves it under `spikes/results-local/`.
 */
export async function publish(spike: string, result: Record<string, unknown>): Promise<void> {
  const payload = { spike, env: envInfo(), ...result };
  window.__SPIKE_RESULT__ = payload;
  const pre = document.createElement('pre');
  pre.id = 'result';
  pre.textContent = JSON.stringify(payload, null, 2);
  document.body.appendChild(pre);
  try {
    await fetch('/__spike-results', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    // Not served by the spikes dev server (e.g. a static build); the page still shows the result.
  }
}

/** Runs a spike's main function, reporting failures on the page and to automation. */
export function runSpike(spike: string, main: () => Promise<Record<string, unknown>>): void {
  main()
    .then((result) => publish(spike, result))
    .catch((e: unknown) => {
      const msg = e instanceof Error ? `${e.message}\n${e.stack ?? ''}` : String(e);
      window.__SPIKE_ERROR__ = msg;
      log(`FAILED: ${msg}`);
    });
}
