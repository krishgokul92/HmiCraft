/**
 * Measurement hooks installed in every frame of the editor page at document start
 * (`Page.addScriptToEvaluateOnNewDocument`, which the page's CSP does not apply to). They only
 * observe: timestamps of input events, DOM conditions, animation frames, and in the Play page
 * the protocol messages the player receives and sends. All times are `performance.now()` of the
 * frame; `origin` (`performance.timeOrigin`) turns them into epoch ms to compare across frames.
 *
 * `window.__hmcPerf` API (called from `Runtime.evaluate`, which the CSP does not restrict):
 *
 * - `inputs`: `{ type, key, t, done, frame }` per keydown/pointerdown/wheel/click: `t` when the
 *   event reached the window (capture), `done` after its handlers ran (next task), `frame` the
 *   next animation frame.
 * - `watch(name, predicate, timeoutMs)`: from now on, checks `predicate()` on every DOM change
 *   and every frame; `waits[name]` gets `{ t, frame }` when it first holds (`frame`: the next
 *   animation frame), or `error`.
 * - `frames(ms)`: animation-frame timestamps for `ms` (Promise).
 * - `pixelProbe(canvas, rect, ms)`: per frame, after the page's own frame callbacks, a hash of
 *   the canvas pixels in `rect` (device px) — to see in which frame a canvas changes.
 * - Play page only (`play.html`): `msgs` (`{ type, t, done, frame }` for every `init`,
 *   `docPatch`, `docSet`, `docRemove` and `assetChanged` the player receives) and `readies`
 *   (`{ t, frame }` when the player posts `ready`), `hud(ms)` (the performance HUD's text, parsed,
 *   once per change).
 */
export const INSTRUMENT_SOURCE = String.raw`(() => {
  if (window.__hmcPerf) return;
  const now = () => performance.now();
  const raf = (fn) => requestAnimationFrame(fn);
  const isPlay = /play\.html$/.test(location.pathname);
  const P = { origin: performance.timeOrigin, isPlay, inputs: [], waits: {}, msgs: [], readies: [] };
  try {
    Object.defineProperty(window, '__hmcPerf', { value: P, configurable: true, enumerable: false });
  } catch (e) {
    window.__hmcPerf = P;
  }

  // A macrotask right after the current one (MessageChannel: no 4 ms timer clamping).
  const ownPorts = new WeakSet();
  const afterTask = (() => {
    const ch = new MessageChannel();
    ownPorts.add(ch.port1);
    ownPorts.add(ch.port2);
    const queue = [];
    ch.port1.onmessage = () => {
      const fn = queue.shift();
      if (fn) fn();
    };
    return (fn) => {
      queue.push(fn);
      ch.port2.postMessage(0);
    };
  })();

  // ------------------------------------------------------------------ input events
  if (!isPlay) {
    const onInput = (e) => {
      const rec = { type: e.type, key: e.key || '', t: now(), done: null, frame: null };
      if (P.inputs.length > 20000) P.inputs.splice(0, 5000);
      P.inputs.push(rec);
      afterTask(() => { rec.done = now(); });
      raf(() => { rec.frame = now(); });
    };
    for (const type of ['keydown', 'pointerdown', 'pointerup', 'wheel', 'click'])
      window.addEventListener(type, onInput, { capture: true, passive: true });
  }

  // ------------------------------------------------------------------ DOM conditions
  P.watch = (name, predicate, timeoutMs) => {
    const w = { done: false, t: null, frame: null, error: null };
    P.waits[name] = w;
    let mo = null;
    const finish = (error) => {
      if (w.done) return;
      w.done = true;
      if (mo) mo.disconnect();
      if (error) { w.error = error; return; }
      w.t = now();
      raf(() => { w.frame = now(); });
    };
    const check = () => {
      if (w.done) return;
      let ok = false;
      try { ok = !!predicate(); } catch (e) { ok = false; }
      if (ok) finish(null);
    };
    mo = new MutationObserver(check);
    mo.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    const poll = () => { if (!w.done) { check(); raf(poll); } };
    raf(poll);
    setTimeout(() => finish('timeout'), timeoutMs || 60000);
    return true;
  };
  // Cold start: the editor's start page, from navigation start (time 0 of this document).
  if (!isPlay && window === window.top)
    P.watch('startPage', () => !!document.querySelector('.start-page button'), 120000);
  P.result = (name) => new Promise((resolve) => {
    const step = () => {
      const w = P.waits[name];
      if (!w) return resolve({ error: 'no such watch' });
      if (w.error) return resolve({ error: w.error });
      if (w.frame !== null) return resolve({ t: w.t, frame: w.frame });
      setTimeout(step, 10);
    };
    step();
  });

  // ------------------------------------------------------------------ frames
  P.frames = (ms) => new Promise((resolve) => {
    const out = [];
    const start = now();
    const tick = (ts) => {
      out.push(ts);
      if (now() - start < ms) raf(tick);
      else resolve(out);
    };
    raf(tick);
  });

  // Hash of a canvas region per frame, taken after the page's own frame callbacks (registered
  // later in the frame, so it runs after them and sees the frame they just drew).
  P.pixelProbe = (canvas, rect, ms) => new Promise((resolve) => {
    const out = [];
    const probe = document.createElement('canvas');
    probe.width = rect.w;
    probe.height = rect.h;
    const ctx = probe.getContext('2d', { willReadFrequently: true });
    const start = now();
    const tick = () => {
      let h = 0;
      try {
        ctx.clearRect(0, 0, rect.w, rect.h);
        ctx.drawImage(canvas, rect.x, rect.y, rect.w, rect.h, 0, 0, rect.w, rect.h);
        const d = ctx.getImageData(0, 0, rect.w, rect.h).data;
        for (let i = 0; i < d.length; i += 4) h = (Math.imul(h, 31) + d[i] * 65536 + d[i + 1] * 256 + d[i + 2]) | 0;
      } catch (e) { h = -1; }
      out.push({ t: now(), h });
      if (now() - start < ms) raf(tick);
      else resolve(out);
    };
    raf(() => raf(tick));
  });

  // ------------------------------------------------------------------ Play page
  if (isPlay) {
    const typeOf = (data) => {
      if (data && typeof data === 'object' && typeof data.type === 'string') return data.type;
      if (typeof data === 'string') {
        const m = /"type"\s*:\s*"([A-Za-z]+)"/.exec(data.slice(0, 200));
        return m ? m[1] : '';
      }
      return '';
    };
    const TRACKED = new Set(['init', 'docPatch', 'docSet', 'docRemove', 'assetChanged']);
    const wrapped = new WeakMap();
    const add = MessagePort.prototype.addEventListener;
    const remove = MessagePort.prototype.removeEventListener;
    MessagePort.prototype.addEventListener = function (type, fn, opts) {
      if (type !== 'message' || typeof fn !== 'function' || ownPorts.has(this))
        return add.call(this, type, fn, opts);
      let w = wrapped.get(fn);
      if (!w) {
        w = function (e) {
          const t = now();
          const kind = typeOf(e && e.data);
          try {
            return fn.apply(this, arguments);
          } finally {
            if (TRACKED.has(kind)) {
              const rec = { type: kind, t, done: now(), frame: null };
              if (P.msgs.length > 5000) P.msgs.splice(0, 1000);
              P.msgs.push(rec);
              raf(() => { rec.frame = now(); });
            }
          }
        };
        wrapped.set(fn, w);
      }
      return add.call(this, type, w, opts);
    };
    MessagePort.prototype.removeEventListener = function (type, fn, opts) {
      return remove.call(this, type, (typeof fn === 'function' && wrapped.get(fn)) || fn, opts);
    };
    const post = MessagePort.prototype.postMessage;
    MessagePort.prototype.postMessage = function (data) {
      if (!ownPorts.has(this) && typeOf(data) === 'ready') {
        const rec = { t: now(), frame: null };
        P.readies.push(rec);
        // The player draws its first frame in the next animation frame.
        raf(() => { rec.frame = now(); });
      }
      return post.apply(this, arguments);
    };

    const parseHud = (text) => {
      const num = (re) => { const m = re.exec(text); return m ? Number(m[1]) : null; };
      const count = (re) => {
        const m = re.exec(text);
        if (!m) return null;
        const v = Number(m[1]);
        return m[2] === 'k' ? v * 1e3 : m[2] === 'M' ? v * 1e6 : v;
      };
      return {
        fps: num(/([\d.]+) fps/), p50: num(/p50 ([\d.]+) ms/), p95: num(/p95 ([\d.]+) ms/),
        draws: num(/draws (\d+)/), tris: count(/tris ([\d.]+)([kM]?)/), texMB: num(/tex ([\d.]+) MB/),
        bindings: num(/bindings (\d+)/), nodes: num(/nodes (\d+)/),
      };
    };
    const findHud = () => {
      for (const el of document.querySelectorAll('div, pre')) {
        if (el.children.length === 0 && / fps\s+p50 /.test(el.textContent || '')) return el;
      }
      return null;
    };
    P.hudNow = () => { const el = findHud(); return el ? parseHud(el.textContent || '') : null; };
    P.hud = (ms) => new Promise((resolve) => {
      const out = [];
      let last = '';
      const start = now();
      const step = () => {
        const el = findHud();
        const text = el ? el.textContent || '' : '';
        if (text && text !== last) { last = text; out.push({ t: now(), ...parseHud(text) }); }
        if (now() - start < ms) setTimeout(step, 100);
        else resolve(out);
      };
      step();
    });
  }
})();`;

/** A frame's record of an input event (see `INSTRUMENT_SOURCE`). */
export interface InputRecord {
  type: string;
  key: string;
  t: number;
  done: number | null;
  frame: number | null;
}

/** A protocol message the player received. */
export interface MessageRecord {
  type: string;
  t: number;
  done: number;
  frame: number | null;
}

export interface HudSample {
  t: number;
  fps: number | null;
  p50: number | null;
  p95: number | null;
  draws: number | null;
  tris: number | null;
  texMB: number | null;
  bindings: number | null;
  nodes: number | null;
}
