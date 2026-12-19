/**
 * Measurements on a running editor (browser build or desktop app), driven through its UI. Each
 * function returns plain numbers; the suites (`browser-suite.ts`, `desktop-suite.ts`) turn them
 * into `Measurement`s for 09 § 9.6.
 */
import type { DemoInfo, DemoScreen } from './demo.ts';
import { Editor } from './editor.ts';
import type { HudSample, InputRecord, MessageRecord } from './instrument.ts';
import {
  frameStats,
  latencyStats,
  median,
  max,
  round,
  type FrameStats,
  type LatencyStats,
} from './stats.ts';
import { sleep } from './targets-cdp.ts';

/** The record of the first input of `type` (and key) since index `from`. */
async function inputOf(
  ed: Editor,
  from: number,
  type: string,
  key?: string,
  timeoutMs = 10_000,
): Promise<InputRecord> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const recs = await ed.inputsSince(from);
    const r = recs.find((x) => x.type === type && (key === undefined || x.key === key));
    if (r && r.done !== null && r.frame !== null) return r;
    await sleep(20);
  }
  throw new Error(`No ${type}${key ? ` ${key}` : ''} event reached the page`);
}

// ------------------------------------------------------------------------------- startup

/** Open sample (browser build): click → workbench with the canvas drawn (next frame). */
export async function openSample(ed: Editor): Promise<number> {
  await ed.waitStartPage();
  await ed.clickOn('.home-side button', '^Samples$');
  await ed.waitFor('the sample', `!!document.querySelector('.home-card')`, 10_000);
  const n0 = await ed.inputCount();
  const w = await ed.watch(Editor.WORKBENCH_READY, 120_000);
  await ed.clickOn('.start-page button', '^Open sample$');
  const r = await ed.result(w, 150_000);
  if (r.error || r.frame === undefined) throw new Error(`workbench: ${r.error ?? 'no frame'}`);
  const click = await inputOf(ed, n0, 'click');
  return r.frame - click.t;
}

/** Open a recent project (desktop): click its entry → workbench with the canvas drawn. */
export async function openRecent(ed: Editor, path: string): Promise<number> {
  await ed.waitStartPage();
  const n0 = await ed.inputCount();
  const w = await ed.watch(Editor.WORKBENCH_READY, 300_000);
  const [x, y] = await ed.ev<[number, number]>(`(() => {
    const b = [...document.querySelectorAll('.start-page .recent button')].find((b) => b.title === ${JSON.stringify(path.replaceAll('\\', '/'))});
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2];
  })()`);
  await ed.input.click(x, y);
  const r = await ed.result(w, 330_000);
  if (r.error || r.frame === undefined) throw new Error(`workbench: ${r.error ?? 'no frame'}`);
  const click = await inputOf(ed, n0, 'click');
  return r.frame - click.t;
}

/**
 * Closes the project (File › Close project) and waits for the start page. Saves unsaved changes first:
 * Close would ask to discard them, and the desktop app asks in a native message box, which the
 * DevTools Protocol cannot answer.
 */
export async function closeProject(ed: Editor): Promise<void> {
  await ed.stopPlay().catch(() => undefined);
  const dirty = `(document.querySelector('.title-bar-title')?.textContent || '').trim().startsWith('●')`;
  if (await ed.ev<boolean>(dirty)) {
    await ed.input.press('s', { ctrl: true });
    await ed.waitFor('the save before closing', `!${dirty}`, 120_000);
  }
  await ed.clickOn('.menu-bar button', '^File$');
  await ed.waitFor('the File menu', `!!document.querySelector('.menu-bar [role=menu]')`, 10_000);
  await ed.clickOn('.menu-bar [role=menu] button', '^Close project$');
  await ed.waitStartPage(60_000);
  await sleep(500);
}

/**
 * Start Play (▶ Play): click → the first animation frame of the Play page after the player
 * reported `ready` (it draws the prototype in that frame). Epoch ms across the two documents.
 */
export async function playStart(ed: Editor): Promise<{ ms: number; runningMs: number }> {
  await ed.stopPlay();
  const n0 = await ed.inputCount();
  const w = await ed.watch(`() => !!document.querySelector('.play-status.running')`, 120_000);
  await ed.clickOn('.play-btn', 'Play$');
  const running = await ed.result(w, 150_000);
  if (running.error || running.frame === undefined) throw new Error(`Play: ${running.error}`);
  const click = await inputOf(ed, n0, 'click');
  const t0 = (await ed.origin()) + click.t;
  // The Play iframe is a new document per run: its first ready record, after the click.
  for (let i = 0; i < 200; i++) {
    const rec = await ed
      .inPlay<{ origin: number; frame: number | null } | null>(
        '__hmcPerf.readies[0] ? { origin: performance.timeOrigin, frame: __hmcPerf.readies[0].frame } : null',
        5000,
      )
      .catch(() => null);
    if (rec !== null && rec.frame !== null && rec.origin + rec.frame > t0)
      return { ms: rec.origin + rec.frame - t0, runningMs: running.frame - click.t };
    await sleep(50);
  }
  throw new Error('The Play page never reported ready');
}

// ---------------------------------------------------------------------------------- Play

export interface PlayPageResult {
  page: string;
  screen: string;
  error: string | null;
  frames: FrameStats;
  /** Player CPU time per frame (step + render), from the Perf HUD's one-second windows. */
  cpuP50: number | null;
  cpuP95: number | null;
  cpuP95Max: number | null;
  hud: HudSample | null;
  canvas: { pxWidth: number; pxHeight: number } | null;
}

/**
 * Sets the editor's viewport so the Play canvas is `width`×`height` device px (the Play view
 * fits the device screen into its panel; emulated device pixel ratios do not reach the
 * out-of-process Play iframe, so the viewport grows instead). Returns the canvas size reached.
 */
export async function fitPlayCanvas(
  ed: Editor,
  width: number,
  height: number,
): Promise<{ pxWidth: number; pxHeight: number; viewport: [number, number] }> {
  let vw = 1920;
  let vh = 1080;
  let last = { pxWidth: 0, pxHeight: 0 };
  for (let i = 0; i < 8; i++) {
    const g = (await ed.playGeometry()).canvas;
    if (!g) throw new Error('No Play canvas');
    last = { pxWidth: g.pxWidth, pxHeight: g.pxHeight };
    if (Math.abs(g.pxWidth - width) <= 2 || Math.abs(g.pxHeight - height) <= 2) break;
    const ratio = Math.max(width / g.pxWidth, height / g.pxHeight);
    vw = Math.round(vw * ratio + (ratio > 1 ? 1 : -1));
    vh = Math.round(vh * ratio + (ratio > 1 ? 1 : -1));
    await ed.cdp.send(
      'Emulation.setDeviceMetricsOverride',
      { width: vw, height: vh, deviceScaleFactor: 1, mobile: false },
      ed.sessionId,
    );
    await sleep(1200);
  }
  return { ...last, viewport: [vw, vh] };
}

/**
 * Opens a document in the editor by name (quick open, Ctrl+P) and checks the canvas shows it;
 * falls back to its entry in the Project panel.
 */
export async function openDoc(ed: Editor, id: string, name: string): Promise<void> {
  await ed.quickOpen(name);
  if ((await ed.activeCanvasDoc()) === id) return;
  await ed.input.press('Escape');
  const pos = await ed.ev<[number, number] | null>(`(() => {
    const el = [...document.querySelectorAll('*')].find((e) => e.children.length === 0 && e.textContent.trim() === ${JSON.stringify(name)} && e.closest('.dv-view, .project-panel, [class*=project]') && e.getBoundingClientRect().width > 0);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2];
  })()`);
  if (pos) {
    await ed.input.click(pos[0], pos[1]);
    await ed.input.click(pos[0], pos[1]);
    await sleep(500);
  }
  if ((await ed.activeCanvasDoc()) !== id) throw new Error(`Could not open ${name} (${id})`);
}

/**
 * Starts Play on a screen: the start screen with ▶ Play, any other with "Play from here" after
 * opening it. Waits until the Play page drew its first frame.
 */
export async function playScreen(ed: Editor, demo: DemoInfo, screen: DemoScreen): Promise<void> {
  await ed.stopPlay();
  if (screen.id === demo.startScreen) {
    await playStart(ed);
    return;
  }
  await openDoc(ed, screen.id, screen.name);
  const w = await ed.watch(`() => !!document.querySelector('.play-status.running')`, 120_000);
  await ed.clickOn('.play-btn', '^Play from here$');
  const r = await ed.result(w, 150_000);
  if (r.error) throw new Error(`Play from here (${screen.name}): ${r.error}`);
}

/**
 * Play frame times of every screen of the golden demo: the start screen (the shell with its
 * first page) with ▶ Play, every other screen with "Play from here". Animation-frame intervals of
 * the Play page and the Perf HUD's CPU times per frame.
 */
export async function playPages(
  ed: Editor,
  demo: DemoInfo,
  opts: {
    sampleMs: number;
    settleMs: number;
    /** Called after each page's sample (e.g. memory while the 3D page shows). */
    afterPage?: (key: string, hud: HudSample | null) => Promise<void>;
    /** Before each sample, once Play runs (e.g. size the Play canvas). */
    beforeSample?: () => Promise<void>;
  },
): Promise<PlayPageResult[]> {
  const out: PlayPageResult[] = [];
  for (const screen of demo.screens) {
    try {
      await playScreen(ed, demo, screen);
      await ed.setPlaySwitch('Perf', true);
      await opts.beforeSample?.();
      // Settle: assets (fonts, images, the 3D model and environment) load, intro animations end.
      await sleep(opts.settleMs);
      const [frames, hud] = await Promise.all([
        ed.playFrames(opts.sampleMs),
        ed.playHud(opts.sampleMs),
      ]);
      const g = (await ed.playGeometry()).canvas;
      const p50s = hud.map((h) => h.p50).filter((v): v is number => v !== null);
      const p95s = hud.map((h) => h.p95).filter((v): v is number => v !== null);
      const last = hud[hud.length - 1] ?? null;
      out.push({
        page: screen.key,
        screen: screen.id,
        frames: frameStats(frames),
        cpuP50: p50s.length ? round(median(p50s)) : null,
        cpuP95: p95s.length ? round(median(p95s)) : null,
        cpuP95Max: p95s.length ? round(max(p95s)) : null,
        hud: last,
        canvas: g ? { pxWidth: g.pxWidth, pxHeight: g.pxHeight } : null,
        error: null,
      });
      await opts.afterPage?.(screen.key, last);
    } catch (e) {
      out.push({
        page: screen.key,
        screen: screen.id,
        frames: frameStats([]),
        cpuP50: null,
        cpuP95: null,
        cpuP95Max: null,
        hud: null,
        canvas: null,
        error: e instanceof Error ? e.message.split('\n')[0]! : String(e),
      });
    }
  }
  return out;
}

// --------------------------------------------------------------------------- hot reload

/**
 * Hot reload while Play runs beside the design (Live edit): an arrow-key nudge of the selected
 * nodes on the design canvas → the frame of the Play page after it received the `docPatch`.
 */
export async function hotReload(
  ed: Editor,
  demo: DemoInfo,
  n: number,
): Promise<LatencyStats & { samples: number[]; received: number[]; drawn: number[] }> {
  // The start screen open in the design area, Play (▶) running beside it.
  await ed.stopPlay();
  const start = demo.screens.find((s) => s.id === demo.startScreen);
  if (start) await openDoc(ed, start.id, start.name);
  await playStart(ed);
  await ed.setPlaySwitch('Live edit', true);
  await sleep(1500);
  const a = await ed.canvasArea();
  // Focus the design canvas (a click on the pasteboard), then select all top-level nodes.
  await ed.input.click(a.x + 8, a.y + a.height - 8);
  await sleep(200);
  await ed.input.press('a', { ctrl: true });
  await sleep(300);
  if ((await ed.selectionPolygons()).length === 0) throw new Error('Nothing selected to nudge');
  const eo = await ed.origin();
  const po = await ed.playOrigin();
  const samples: number[] = [];
  /** Key → the Play page received the patch; and from there → its next frame. */
  const received: number[] = [];
  const drawn: number[] = [];
  for (let i = 0; i < n; i++) {
    const n0 = await ed.inputCount();
    const key = i % 2 === 0 ? 'ArrowRight' : 'ArrowLeft';
    await ed.input.press(key);
    await sleep(500);
    const down = await inputOf(ed, n0, 'keydown', key);
    const msgs = await ed.inPlay<MessageRecord[]>('__hmcPerf.msgs');
    const t0 = eo + down.t;
    const patch = msgs.find((m) => m.type === 'docPatch' && po + m.t >= t0 - 1 && m.frame !== null);
    if (patch && patch.frame !== null) {
      samples.push(round(po + patch.frame - t0, 1));
      received.push(round(po + patch.t - t0, 1));
      drawn.push(round(patch.frame - patch.t, 1));
    }
  }
  await ed.setPlaySwitch('Live edit', false).catch(() => undefined);
  if (samples.length === 0) throw new Error('No docPatch reached the Play page');
  return { ...latencyStats(samples), samples, received, drawn };
}

// --------------------------------------------------------------------------------- save

/** Save (Ctrl+S) after a one-node edit: key → the toolbar shows no unsaved changes. */
export async function saveTimes(
  ed: Editor,
  n: number,
): Promise<LatencyStats & { samples: number[] }> {
  const a = await ed.canvasArea();
  await ed.input.click(a.x + 8, a.y + a.height - 8);
  await ed.input.press('a', { ctrl: true });
  await sleep(200);
  const samples: number[] = [];
  for (let i = 0; i < n; i++) {
    await ed.input.press(i % 2 === 0 ? 'ArrowDown' : 'ArrowUp');
    await ed.waitFor(
      'unsaved changes',
      `(document.querySelector('.project-name')?.textContent || '').trim().startsWith('●')`,
      10_000,
    );
    const n0 = await ed.inputCount();
    const w = await ed.watch(
      `() => !(document.querySelector('.project-name')?.textContent || '').trim().startsWith('●')`,
      30_000,
    );
    await ed.input.press('s', { ctrl: true });
    const r = await ed.result(w, 40_000);
    if (r.error || r.frame === undefined) throw new Error(`save: ${r.error}`);
    const down = await inputOf(ed, n0, 'keydown', 's');
    samples.push(round(r.frame - down.t, 1));
    await sleep(300);
  }
  return { ...latencyStats(samples), samples };
}

// --------------------------------------------------------------------------------- undo

export interface UndoResult {
  edits: number;
  depth: number;
  undo: LatencyStats;
  undoFrame: LatencyStats;
}

/**
 * Undo depth and time: `edits` one-step nudges (key down/up each: one undo entry each), then
 * Ctrl+Z until Undo is disabled. Time = key → its handlers done; frame = key → next frame.
 */
export async function undoDepth(ed: Editor, edits: number): Promise<UndoResult> {
  const a = await ed.canvasArea();
  await ed.input.click(a.x + 8, a.y + a.height - 8);
  await ed.input.press('a', { ctrl: true });
  await sleep(200);
  for (let i = 0; i < edits; i++) await ed.input.press(i % 2 === 0 ? 'ArrowRight' : 'ArrowLeft');
  await sleep(500);
  const undoDisabled = `!!document.querySelector('.toolbar button[title^="Undo"]')?.disabled`;
  const n0 = await ed.inputCount();
  let depth = 0;
  for (let i = 0; i < edits + 50; i++) {
    if (await ed.ev<boolean>(undoDisabled)) break;
    await ed.input.press('z', { ctrl: true });
    depth++;
  }
  await sleep(300);
  const recs = (await ed.inputsSince(n0)).filter((r) => r.type === 'keydown' && r.key === 'z');
  const handler = recs.filter((r) => r.done !== null).map((r) => (r.done as number) - r.t);
  const frame = recs.filter((r) => r.frame !== null).map((r) => (r.frame as number) - r.t);
  return { edits, depth, undo: latencyStats(handler), undoFrame: latencyStats(frame) };
}

// ------------------------------------------------------------------- 2,000-node document

/** Sets a number field of the Inspector (aria-label) and commits it with Enter. */
export async function setField(ed: Editor, label: string, value: number): Promise<void> {
  const ok = await ed.ev<boolean>(`(() => {
    const i = [...document.querySelectorAll('input[aria-label=${JSON.stringify(label)}]')].find((e) => e.getBoundingClientRect().width > 0);
    if (!i) return false;
    i.focus();
    i.select();
    return true;
  })()`);
  if (!ok) throw new Error(`No Inspector field ${label}`);
  await ed.input.insertText(String(value));
  await ed.input.press('Enter');
  await sleep(60);
}

/** Sets a toolbar checkbox ("Snap", "Grid") by its label. */
async function setToolbarToggle(ed: Editor, label: string, on: boolean): Promise<void> {
  const pos = await ed.ev<[number, number] | null>(`(() => {
    const l = [...document.querySelectorAll('.toolbar label')].find((l) => l.textContent.trim() === ${JSON.stringify(label)});
    const i = l && l.querySelector('input[type=checkbox]');
    if (!i || i.checked === ${on}) return null;
    const r = i.getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2];
  })()`);
  if (pos) await ed.input.click(pos[0], pos[1]);
}

export interface GeneratedDoc {
  nodes: number | null;
  cells: [number, number];
  buildMs: number;
}

/** Grid cell size of the generated document, design px. */
const CELL = 60;

/**
 * Builds a 2,048-node screen through the UI: + Screen, then a rect, an ellipse, an arc and a text
 * in a 60 px cell (exact boxes through the Inspector), then select all and duplicate 9 times,
 * moving each copy by one more cell row or column: a 32 × 16 grid of cells over 1920 × 960.
 */
export async function buildGridDoc(ed: Editor, name: string): Promise<GeneratedDoc> {
  const t0 = Date.now();
  ed.answerPrompts(name);
  await ed.clickOn('button', '\\+ Screen');
  await ed.waitFor(
    'the new screen',
    `[...document.querySelectorAll('.dv-tab')].some((t) => t.textContent.trim() === ${JSON.stringify(name)})`,
    20_000,
  );
  await sleep(800);
  const a = await ed.canvasArea();
  const at = (fx: number, fy: number): [number, number] => [
    a.x + a.width * fx,
    a.y + a.height * fy,
  ];
  const shapes: { tool: string; from: [number, number]; to?: [number, number]; box: number[] }[] = [
    { tool: 'r', from: at(0.3, 0.3), to: at(0.36, 0.38), box: [5, 5, 22, 22] },
    { tool: 'o', from: at(0.5, 0.3), to: at(0.56, 0.38), box: [33, 5, 22, 22] },
    { tool: 'a', from: at(0.3, 0.6), to: at(0.36, 0.68), box: [5, 33, 22, 22] },
    { tool: 't', from: at(0.5, 0.6), box: [33, 33] },
  ];
  for (const s of shapes) {
    await ed.input.press(s.tool);
    if (s.to) await ed.input.drag(s.from, s.to);
    else {
      await ed.input.click(s.from[0], s.from[1]);
      await sleep(300);
      // Leave in-place text editing; the text node stays selected… or not: select it again.
      await ed.input.press('Escape');
      await sleep(200);
      await ed.input.click(s.from[0] + 4, s.from[1] + 6);
    }
    await sleep(300);
    const [x, y, w, h] = s.box;
    await setField(ed, 'x', x!);
    await setField(ed, 'y', y!);
    if (w !== undefined) await setField(ed, 'width', w);
    if (h !== undefined) await setField(ed, 'height', h);
    await ed.input.press('Escape');
    await sleep(150);
  }
  // 9 doublings: columns 1, 2, 4, 8, 16 and rows 1, 2, 4, 8 (cells). The copies (selected,
  // 10 px down-right of the originals) are dragged by the rest of the offset, Snap off.
  await setToolbarToggle(ed, 'Snap', false);
  await ed.input.click(a.x + 8, a.y + a.height - 8); // focus back on the canvas
  await ed.input.press('0', { ctrl: true });
  await sleep(500);
  const toScreen = await designToScreen(ed);
  const rounds: ['x' | 'y', number][] = [
    ['x', 1],
    ['y', 1],
    ['x', 2],
    ['y', 2],
    ['x', 4],
    ['y', 4],
    ['x', 8],
    ['y', 8],
    ['x', 16],
  ];
  for (const [axis, cells] of rounds) {
    await ed.input.press('a', { ctrl: true });
    await ed.input.press('d', { ctrl: true });
    await sleep(300);
    // A point on the copy of cell (0, 0)'s rect (15…37) that its original (5…27) does not cover.
    const from = toScreen(32, 32);
    const d = cells * CELL;
    const to = axis === 'x' ? toScreen(32 + d - 10, 32 - 10) : toScreen(32 - 10, 32 + d - 10);
    await ed.input.drag(from, to, 12);
    await sleep(400);
  }
  await setToolbarToggle(ed, 'Snap', true);
  await ed.input.click(a.x + 8, a.y + a.height - 8);
  await ed.input.press('Escape');
  await ed.input.press('0', { ctrl: true });
  await sleep(1000);
  return { nodes: await ed.layerNodeCount(), cells: [32, 16], buildMs: Date.now() - t0 };
}

/** Screen position of a design point of the active canvas (from a selected node's outline). */
async function designToScreen(ed: Editor): Promise<(x: number, y: number) => [number, number]> {
  // The rect of cell (0, 0) is at design (5, 5), 22 × 22: select it by clicking where the
  // (fitted) view puts it, found from the outline of everything (Ctrl+A).
  await ed.input.press('a', { ctrl: true });
  await sleep(500);
  const polys = await ed.selectionPolygons();
  await ed.input.press('Escape');
  const pts = polys.map((p) =>
    p.split(' ').map((xy) => xy.split(',').map(Number) as [number, number]),
  );
  const minX = Math.min(...pts.flat().map((p) => p[0]));
  const minY = Math.min(...pts.flat().map((p) => p[1]));
  // The outline with the smallest corner is the rect of cell (0, 0).
  const first = pts.find(
    (q) =>
      Math.abs(Math.min(...q.map((p) => p[0])) - minX) < 0.5 &&
      Math.abs(Math.min(...q.map((p) => p[1])) - minY) < 0.5,
  );
  if (!first) throw new Error('Cannot locate the grid on the canvas');
  const w = Math.max(...first.map((p) => p[0])) - minX;
  const scale = w / 22;
  // Outlines are in the canvas area's coordinates.
  const a = await ed.canvasArea();
  return (x, y) => [a.x + minX + (x - 5) * scale, a.y + minY + (y - 5) * scale];
}

/** Pan and zoom with the mouse wheel for `ms`: editor frame rate while the view keeps moving. */
export async function panZoom(ed: Editor, ms: number): Promise<FrameStats & { events: number }> {
  const a = await ed.canvasArea();
  const cx = a.x + a.width / 2;
  const cy = a.y + a.height / 2;
  let done = false;
  let events = 0;
  const wheel = (async () => {
    let i = 0;
    while (!done) {
      const phase = Math.floor(i / 30) % 4;
      if (phase === 0) await ed.input.wheel(cx, cy, 0, 40);
      else if (phase === 1) await ed.input.wheel(cx, cy, 0, -40, { ctrl: true });
      else if (phase === 2) await ed.input.wheel(cx, cy, 40, -40);
      else await ed.input.wheel(cx, cy, 0, 40, { ctrl: true });
      events++;
      i++;
      await sleep(8);
    }
  })();
  await sleep(300);
  const frames = await ed.frames(ms);
  done = true;
  await wheel;
  await ed.input.press('0', { ctrl: true });
  return { ...frameStats(frames), events };
}

/**
 * Selection feedback: click a node on the canvas → the frame after the selection outline
 * changed. Alternates between two nodes so every click changes the selection.
 */
export async function selectionFeedback(
  ed: Editor,
  n: number,
): Promise<LatencyStats & { samples: number[] }> {
  const toScreen = await designToScreen(ed);
  const points = [toScreen(16 + CELL * 10, 16 + CELL * 5), toScreen(44 + CELL * 20, 16 + CELL * 9)];
  const samples: number[] = [];
  for (let i = 0; i < n; i++) {
    const [x, y] = points[i % 2]!;
    const prev = (await ed.selectionPolygons()).join('|');
    const n0 = await ed.inputCount();
    const w = await ed.watch(
      `() => { const s = [...document.querySelectorAll('.overlay polygon.selection')].map((p) => p.getAttribute('points') || '').join('|'); return s !== '' && s !== ${JSON.stringify(prev)}; }`,
      10_000,
    );
    await ed.input.click(x, y);
    const r = await ed.result(w, 15_000);
    if (r.error || r.frame === undefined) throw new Error(`selection: ${r.error}`);
    const down = await inputOf(ed, n0, 'pointerdown');
    samples.push(round(r.frame - down.t, 1));
    await sleep(250);
  }
  return { ...latencyStats(samples), samples };
}

/**
 * Inspector edit → canvas: with one rect selected, type a new `x` in the Inspector and press
 * Enter; a per-frame pixel hash of the rect's old box on the canvas (taken after the editor drew
 * the frame) shows in which frame after the key the change is on the canvas (1 = next frame).
 */
export async function inspectorFrames(
  ed: Editor,
  n: number,
): Promise<{ frames: number[]; max: number }> {
  const toScreen = await designToScreen(ed);
  const [px, py] = toScreen(16 + CELL * 12, 16 + CELL * 6);
  await ed.input.click(px, py);
  await sleep(400);
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const x0 = await ed.ev<number>(
      `Number([...document.querySelectorAll('input[aria-label="x"]')].find((e) => e.getBoundingClientRect().width > 0)?.value)`,
    );
    if (!Number.isFinite(x0)) throw new Error('No x field for the selected node');
    // The node's box on the canvas, in canvas device px.
    const rect = await ed.ev<{ x: number; y: number; w: number; h: number }>(`(() => {
      const poly = document.querySelector('.overlay polygon.selection').getAttribute('points').split(' ').map((p) => p.split(',').map(Number));
      const c = [...document.querySelectorAll('.canvas-layer canvas')].find((e) => e.getBoundingClientRect().width > 0);
      const cr = c.getBoundingClientRect();
      const s = c.width / cr.width;
      const area = document.querySelector('.canvas-area').getBoundingClientRect();
      const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
      const x = (Math.min(...xs) + area.x - cr.x) * s, y = (Math.min(...ys) + area.y - cr.y) * s;
      const w = (Math.max(...xs) - Math.min(...xs)) * s, h = (Math.max(...ys) - Math.min(...ys)) * s;
      return { x: Math.round(x + w * 0.25), y: Math.round(y + h * 0.25), w: Math.max(2, Math.round(w * 0.5)), h: Math.max(2, Math.round(h * 0.5)) };
    })()`);
    const probe = ed.ev<{ t: number; h: number }[]>(
      `__hmcPerf.pixelProbe([...document.querySelectorAll('.canvas-layer canvas')].find((e) => e.getBoundingClientRect().width > 0), ${JSON.stringify(rect)}, 1500)`,
      20_000,
    );
    await sleep(300);
    const ok = await ed.ev<boolean>(`(() => {
      const i = [...document.querySelectorAll('input[aria-label="x"]')].find((e) => e.getBoundingClientRect().width > 0);
      if (!i) return false; i.focus(); i.select(); return true; })()`);
    if (!ok) throw new Error('No x field');
    await ed.input.insertText(String(x0 + (i % 2 === 0 ? 40 : -40)));
    const n0 = await ed.inputCount();
    await ed.input.press('Enter');
    const samples = await probe;
    const enter = await inputOf(ed, n0, 'keydown', 'Enter');
    const before = samples.filter((s) => s.t < enter.t);
    const after = samples.filter((s) => s.t > enter.t);
    const base = before[before.length - 1]?.h;
    const k = after.findIndex((s) => s.h !== base);
    out.push(k < 0 ? Infinity : k + 1);
    await sleep(300);
  }
  return { frames: out, max: Math.max(...out) };
}
