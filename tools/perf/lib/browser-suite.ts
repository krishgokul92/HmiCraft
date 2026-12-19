/**
 * The browser-build measurements: the built editor served on 127.0.0.1, in a headless browser
 * (Edge or Chrome; InPrivate, sync off, scratch profile deleted afterwards), with software GL
 * (SwiftShader, like CI) or the machine's GPU.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { launchBrowser, type Cdp } from '../../golden/lib/browser.ts';

import type { DemoInfo } from './demo.ts';
import type { HudSample } from './instrument.ts';
import { Editor } from './editor.ts';
import { MB, treeMemory } from './processes.ts';
import type { Results } from './results.ts';
import {
  buildGridDoc,
  fitPlayCanvas,
  hotReload,
  inspectorFrames,
  openSample,
  panZoom,
  playPages,
  playStart,
  saveTimes,
  selectionFeedback,
  undoDepth,
  type PlayPageResult,
} from './scenarios.ts';
import { median, round } from './stats.ts';
import { sleep, Targets } from './targets-cdp.ts';

export interface SuiteOptions {
  results: Results;
  demo: DemoInfo;
  quick: boolean;
  /** Scenario groups to run: startup, play, memory, hotreload, save, undo, editing. */
  parts: ReadonlySet<string>;
  /** Folder for screenshots of what was measured (`<env>-play-<screen>.png`, …), or none. */
  artifactsDir?: string;
  /** Browser build: grow the viewport so the Play canvas is the device size (default true). */
  fitPlay?: boolean;
}

/** Saves a screenshot of the editor page (or a region of it) into `artifactsDir`. */
export async function screenshot(
  ed: Editor,
  opts: SuiteOptions,
  name: string,
  clip?: { x: number; y: number; width: number; height: number },
): Promise<void> {
  if (!opts.artifactsDir) return;
  try {
    const r = await ed.cdp.send<{ data: string }>(
      'Page.captureScreenshot',
      { format: 'png', ...(clip ? { clip: { ...clip, scale: 1 } } : {}) },
      ed.sessionId,
    );
    mkdirSync(opts.artifactsDir, { recursive: true });
    writeFileSync(join(opts.artifactsDir, `${name}.png`), Buffer.from(r.data, 'base64'));
  } catch {
    // Screenshots are a convenience.
  }
}

export interface EnvInfo {
  env: string;
  kind: 'browser' | 'desktop';
  gl: string;
  browser: string;
  renderer: string;
  refreshHz: number | null;
  notes: string[];
}

const W = 1920;
const H = 1080;

async function newPage(
  cdp: Cdp,
  targets: Targets,
): Promise<{ sessionId: string; targetId: string }> {
  const { targetId } = await cdp.send<{ targetId: string }>('Target.createTarget', {
    url: 'about:blank',
  });
  for (let i = 0; i < 200; i++) {
    const s = [...targets.sessions.values()].find((x) => x.targetId === targetId);
    if (s) {
      await cdp.send(
        'Emulation.setDeviceMetricsOverride',
        { width: W, height: H, deviceScaleFactor: 1, mobile: false },
        s.id,
      );
      return { sessionId: s.id, targetId };
    }
    await sleep(25);
  }
  throw new Error('The new page did not attach');
}

/** WebGL renderer string and display refresh rate (animation frames of an idle page). */
export async function probeGpu(
  targets: Targets,
  sessionId: string,
): Promise<{ renderer: string; refreshHz: number | null }> {
  return targets.evaluate<{ renderer: string; refreshHz: number | null }>(
    { sessionId },
    `(async () => {
      const gl = document.createElement('canvas').getContext('webgl2');
      const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
      const renderer = gl ? String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER)) : 'no WebGL2';
      const ts = [];
      await new Promise((res) => { const f = (t) => { ts.push(t); if (ts.length < 61) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); });
      const d = ts.slice(1).map((t, i) => t - ts[i]).sort((a, b) => a - b);
      return { renderer, refreshHz: d.length ? Math.round(1000 / d[Math.floor(d.length / 2)]) : null };
    })()`,
  );
}

/**
 * Play measurements shared by the browser and desktop suites: every screen of the golden demo.
 * `fit1080`: grow the viewport so the Play canvas is the device size (09 § 9.6 "at 1920×1080").
 */
export async function playSuite(
  ed: Editor,
  env: string,
  opts: SuiteOptions,
  fit1080: boolean,
  onPage: (key: string, hud: HudSample | null) => Promise<void>,
): Promise<void> {
  const r = opts.results;
  let canvasNote = '';
  let pages: PlayPageResult[];
  try {
    pages = await playPages(ed, opts.demo, {
      sampleMs: opts.quick ? 4000 : 10_000,
      settleMs: opts.quick ? 3000 : 6000,
      afterPage: async (key, hud) => {
        const g = await ed.playGeometry().catch(() => null);
        await screenshot(ed, opts, `${env}-play-${key}`, g?.frame);
        await onPage(key, hud);
      },
      beforeSample: async () => {
        if (!fit1080 || canvasNote !== '') return;
        await sleep(1000);
        const fit = await fitPlayCanvas(ed, opts.demo.width, opts.demo.height);
        canvasNote = `The editor viewport was ${fit.viewport[0]}×${fit.viewport[1]} CSS px so that the Play canvas is ${fit.pxWidth}×${fit.pxHeight} device px.`;
      },
    });
  } finally {
    if (fit1080)
      await ed.cdp.send(
        'Emulation.setDeviceMetricsOverride',
        { width: W, height: H, deviceScaleFactor: 1, mobile: false },
        ed.sessionId,
      );
  }
  const seconds = opts.quick ? 4 : 10;
  for (const p of pages) {
    const ok = p.frames.intervalP95 <= 17.0 && p.frames.fps >= 59;
    const base = {
      row: 'Play' as const,
      id: `play.${p.page}`,
      label: `Play: ${p.page}${p.screen === opts.demo.startScreen ? ' (start screen)' : ''}, p95 frame interval`,
      env,
      unit: 'ms',
      target: { op: '<=' as const, value: 16.7 },
      method:
        `Golden demo in the editor's Play tab: the start screen with ▶ Play, every other screen with "Play from here". ` +
        `Animation-frame intervals of the Play page over ${seconds} s after a settle time (pass: p95 ≤ 16.7 ms + 0.3 ms timestamp jitter and ≥ 59 fps), ` +
        `and the player's own CPU time per frame (step + render) from the Perf HUD. ${canvasNote || 'Play canvas as the window gives it.'}`,
    };
    if (p.error !== null) {
      r.add({ ...base, value: null, pass: null, error: p.error });
      continue;
    }
    r.add({
      ...base,
      value: p.frames.intervalP95,
      pass: ok,
      details: {
        screen: p.screen,
        fps: p.frames.fps,
        intervalP50: p.frames.intervalP50,
        intervalP95: p.frames.intervalP95,
        intervalP99: p.frames.intervalP99,
        intervalMax: p.frames.intervalMax,
        droppedShare: p.frames.droppedShare,
        cpuFrameP50: p.cpuP50,
        cpuFrameP95: p.cpuP95,
        cpuFrameP95Max: p.cpuP95Max,
        canvas: p.canvas,
        hud: p.hud,
      },
    });
  }
}

export async function browserSuite(
  gl: 'hardware' | 'swiftshader',
  editorUrl: string,
  opts: SuiteOptions,
): Promise<EnvInfo> {
  const env = gl === 'hardware' ? 'browser-gpu' : 'browser-swiftshader';
  const r = opts.results;
  const parts = opts.parts;
  console.log(`\n== ${env}: ${editorUrl}`);
  const browser = await launchBrowser(W, H, undefined, { gl });
  const info: EnvInfo = {
    env,
    kind: 'browser',
    gl,
    browser: browser.version,
    renderer: '?',
    refreshHz: null,
    notes: [],
  };
  try {
    const cdp = browser.cdp;
    const targets = new Targets(cdp);
    await targets.attachAll();
    const probe = await newPage(cdp, targets);
    const gpu = await probeGpu(targets, probe.sessionId);
    info.renderer = gpu.renderer;
    info.refreshHz = gpu.refreshHz;
    await cdp.send('Target.closeTarget', { targetId: probe.targetId }).catch(() => undefined);
    console.log(`  ${browser.version}; ${gpu.renderer}; ${gpu.refreshHz ?? '?'} Hz`);

    // ---------------------------------------------------------------- cold start
    if (parts.has('startup')) {
      await r.attempt(
        {
          row: 'Startup',
          id: 'startup.coldStart',
          label: 'Cold start to start page',
          env,
          unit: 'ms',
          method: '',
        },
        async () => {
          const runs: { startPage: number; fcp: number | null }[] = [];
          for (let i = 0; i < (opts.quick ? 2 : 3); i++) {
            const pg = await newPage(cdp, targets);
            await cdp.send('Network.enable', {}, pg.sessionId);
            await cdp.send('Network.setCacheDisabled', { cacheDisabled: true }, pg.sessionId);
            await cdp.send('Page.navigate', { url: editorUrl }, pg.sessionId);
            const ed = new Editor(cdp, targets, pg.sessionId);
            const res = await ed.waitFor<{ frame: number }>(
              'the start page',
              `(() => { const w = window.__hmcPerf && __hmcPerf.waits.startPage; return w && w.frame !== null ? { frame: w.frame } : null; })()`,
              120_000,
            );
            const fcp = await ed.ev<number | null>(
              `(performance.getEntriesByName('first-contentful-paint')[0] || {}).startTime ?? null`,
            );
            runs.push({ startPage: round(res.frame, 1), fcp: fcp === null ? null : round(fcp, 1) });
            await cdp.send('Target.closeTarget', { targetId: pg.targetId }).catch(() => undefined);
          }
          return {
            row: 'Startup',
            id: 'startup.coldStart',
            label: 'Cold start to start page',
            env,
            value: round(median(runs.map((x) => x.startPage)), 0),
            unit: 'ms',
            target: { op: '<=', value: 3000 },
            method:
              'Fresh browser profile, HTTP cache disabled: navigation start → the first animation frame after the start page is in the DOM (median of the runs; the first run is the coldest).',
            details: { runs, first: runs[0]?.startPage },
          };
        },
      );
    }

    // ---------------------------------------------------------------- main session
    const main = await newPage(cdp, targets);
    const ed = new Editor(cdp, targets, main.sessionId);
    await cdp.send('Page.navigate', { url: editorUrl }, main.sessionId);
    await ed.waitStartPage(120_000);

    const opened = { ok: false };
    await r.attempt(
      {
        row: 'Startup',
        id: 'startup.openDemo',
        label: 'Open the golden demo',
        env,
        unit: 'ms',
        method: '',
      },
      async () => {
        const runs: number[] = [];
        const n = parts.has('startup') && !opts.quick ? 3 : 1;
        for (let i = 0; i < n; i++) {
          if (i > 0) {
            const { closeProject } = await import('./scenarios.ts');
            await closeProject(ed);
          }
          runs.push(round(await openSample(ed), 0));
        }
        opened.ok = true;
        await sleep(1500);
        return {
          row: 'Startup',
          id: 'startup.openDemo',
          label: 'Open the golden demo',
          env,
          value: round(median(runs), 0),
          unit: 'ms',
          target: { op: '<=', value: 2000 },
          method:
            'Browser build: "Open sample" (installs the bundled demo files into the in-memory file system, then opens it) → first frame after the workbench shows the canvas. Median; the first run is the coldest.',
          details: { runs },
        };
      },
    );
    if (!opened.ok)
      throw new Error('The golden demo did not open; the remaining measurements need it');

    if (parts.has('startup')) {
      await r.attempt(
        {
          row: 'Startup',
          id: 'startup.playStart',
          label: 'Start Play',
          env,
          unit: 'ms',
          method: '',
        },
        async () => {
          const runs: { ms: number; runningMs: number }[] = [];
          for (let i = 0; i < (opts.quick ? 2 : 3); i++) runs.push(await playStart(ed));
          return {
            row: 'Startup',
            id: 'startup.playStart',
            label: 'Start Play',
            env,
            value: round(median(runs.map((x) => x.ms)), 0),
            unit: 'ms',
            target: { op: '<=', value: 1500 },
            method:
              '▶ Play click → the first animation frame of the Play iframe after the player reported ready (it draws the prototype then). Median of the runs (Play stopped in between).',
            details: {
              runs: runs.map((x) => ({ ms: round(x.ms, 0), statusRunning: round(x.runningMs, 0) })),
            },
          };
        },
      );
    }

    if (parts.has('play') || parts.has('memory') || parts.has('hotreload')) {
      if ((await ed.playStatus()) !== 'running') await playStart(ed);
    }

    let memoryDone = false;
    /** Memory while the 3D page plays (or, without one, whatever plays when called last). */
    const memory = async (key?: string, hud?: HudSample | null): Promise<void> => {
      if (!parts.has('memory') || memoryDone) return;
      if (key !== undefined && !/vehicle/.test(key) && !((hud?.tris ?? 0) > 50_000)) return;
      memoryDone = true;
      await r.attempt(
        {
          row: 'Memory',
          id: 'memory.demoPlaying',
          label: 'Editor memory, golden demo playing',
          env,
          unit: 'MB',
          method: '',
        },
        async () => {
          const tree = treeMemory({
            markers: [browser.userDataDir],
            ...(browser.pid !== undefined ? { rootPids: [browser.pid] } : {}),
          });
          const heap = await ed.heapUsed();
          const playCtx = await ed.playContext();
          const playHeap = playCtx ? await ed.heapUsed(playCtx.sessionId) : null;
          return {
            row: 'Memory',
            id: 'memory.demoPlaying',
            label: 'Editor memory, golden demo playing (the 3D page if there is one)',
            env,
            value: Math.round(tree.privateBytes / MB),
            unit: 'MB',
            target: { op: '<=', value: 1536 },
            method:
              "Sum of private bytes (commit) of every process of the browser (main, GPU, renderers, utilities) while Play shows the Vehicle page; working sets reported alongside. Headless browser processes stand in for the desktop app's WebView2.",
            details: {
              privateBytesMB: Math.round(tree.privateBytes / MB),
              privateWorkingSetMB: Math.round(tree.privateWorkingSet / MB),
              workingSetMB: Math.round(tree.workingSet / MB),
              processes: tree.processes.length,
              editorJsHeapMB: heap === null ? null : round(heap / MB, 1),
              playJsHeapMB: playHeap === null ? null : round(playHeap / MB, 1),
            },
          };
        },
      );
    };

    if (parts.has('play')) {
      await r
        .attempt(
          { row: 'Play', id: 'play', label: 'Play frame times', env, unit: 'ms', method: '' },
          async () => {
            await playSuite(ed, env, opts, opts.fitPlay !== false, memory);
            return [];
          },
        )
        .catch(() => undefined);
    }
    if (parts.has('memory') && !memoryDone) {
      if ((await ed.playStatus()) !== 'running') await playStart(ed);
      await sleep(3000);
      await memory();
    }

    if (parts.has('hotreload')) {
      await r.attempt(
        {
          row: 'Device preview (P1)',
          id: 'preview.hotReload',
          label: 'Edit → Play (hot reload)',
          env,
          unit: 'ms',
          method: '',
        },
        async () => {
          const s = await hotReload(ed, opts.demo, opts.quick ? 6 : 12);
          return {
            row: 'Device preview (P1)',
            id: 'preview.hotReload',
            label: 'Edit → Play hot reload (local stand-in for edit → device)',
            env,
            value: s.p95,
            unit: 'ms',
            target: { op: '<=', value: 300 },
            method:
              "Play beside the design (Live edit): arrow-key nudge of the selected nodes → the Play iframe's first animation frame after it received the docPatch (same patch path as device preview, without the LAN). p95.",
            details: { ...s },
          };
        },
      );
    }

    await ed.stopPlay().catch(() => undefined);

    if (parts.has('save')) {
      await r.attempt(
        {
          row: 'Save',
          id: 'save.demo',
          label: 'Save the golden demo',
          env,
          unit: 'ms',
          method: '',
        },
        async () => {
          const s = await saveTimes(ed, opts.quick ? 3 : 5);
          return {
            row: 'Save',
            id: 'save.demo',
            label: 'Save the golden demo (browser build: in-memory files)',
            env,
            value: s.p95,
            unit: 'ms',
            target: { op: '<=', value: 200 },
            method:
              "One-step edit (nudge of the shell's top-level nodes), then Ctrl+S → the frame after the toolbar shows no unsaved changes. The browser build saves to its in-memory file system, so this is the editor's share only; the desktop number includes the disk. p95.",
            details: { ...s },
          };
        },
      );
    }

    if (parts.has('undo')) {
      await r.attempt(
        {
          row: 'Extra',
          id: 'extra.undo',
          label: 'Undo depth and time',
          env,
          unit: 'steps',
          method: '',
        },
        async () => {
          const u = await undoDepth(ed, opts.quick ? 1010 : 1010);
          const method =
            "1,010 one-step edits (arrow-key nudges of the shell's top-level nodes, each its own undo entry), then Ctrl+Z until Undo is disabled (01 § 1.6 / 07 § 7.17: 1,000 steps).";
          return [
            {
              row: 'Extra' as const,
              id: 'extra.undoDepth',
              label: 'Undo depth (01 § 1.6: 1,000 steps)',
              env,
              value: u.depth,
              unit: 'steps',
              target: { op: '>=' as const, value: 1000 },
              method,
              details: { edits: u.edits },
            },
            {
              row: 'Extra' as const,
              id: 'extra.undoTime',
              label: 'Undo one step (key → next frame), p95',
              env,
              value: u.undoFrame.p95,
              unit: 'ms',
              method: `${method} Each Ctrl+Z: key event at the page → the next animation frame.`,
              details: { toNextFrame: u.undoFrame, toNextTask: u.undo },
            },
          ];
        },
      );
    }

    if (parts.has('editing')) {
      await editingSuite(ed, env, opts);
    }
    info.notes.push(...targets.errors.slice(0, 20).map((e) => `${e.where}: ${e.text}`));
  } finally {
    await browser.close();
  }
  return info;
}

/** The 2,000-node document measurements (09 § 9.6 Editing). */
export async function editingSuite(ed: Editor, env: string, opts: SuiteOptions): Promise<void> {
  const r = opts.results;
  let doc: { nodes: number | null; buildMs: number } | null = null;
  await r.attempt(
    {
      row: 'Editing',
      id: 'editing.document',
      label: '2,000-node document',
      env,
      unit: 'nodes',
      method: '',
    },
    async () => {
      doc = await buildGridDoc(ed, 'Perf 2000');
      await screenshot(ed, opts, `${env}-editing-document`);
      return {
        row: 'Editing',
        id: 'editing.document',
        label: 'Generated document for the Editing rows',
        env,
        value: doc.nodes,
        unit: 'nodes',
        method:
          'Built through the UI: + Screen, a rect, ellipse, arc and text in a 60 px cell (Inspector), then Select all + Duplicate 9× with each copy moved one more row/column: 2,048 nodes in a 32 × 16 grid over 1920 × 960 (the Layers count includes the root).',
        details: { buildMs: doc.buildMs },
      };
    },
  );
  if (doc === null) return;
  const nodes = (doc as { nodes: number | null }).nodes;
  await r.attempt(
    {
      row: 'Editing',
      id: 'editing.panZoom',
      label: 'Pan/zoom, 2,000 nodes',
      env,
      unit: 'fps',
      method: '',
    },
    async () => {
      const f = await panZoom(ed, opts.quick ? 3000 : 8000);
      return {
        row: 'Editing',
        id: 'editing.panZoom',
        label: `Pan/zoom with ${nodes ?? '?'} nodes`,
        env,
        value: f.fps,
        unit: 'fps',
        target: { op: '>=', value: 60 },
        pass: f.fps >= 59 && f.intervalP95 <= 17.0,
        method:
          "Mouse-wheel pan and Ctrl+wheel zoom over the canvas, an event every ~8 ms, while the editor page's animation frames are recorded (pass: ≥ 59 fps and p95 interval ≤ 17 ms; the display rate caps fps).",
        details: { ...f },
      };
    },
  );
  await r.attempt(
    {
      row: 'Editing',
      id: 'editing.selection',
      label: 'Selection feedback',
      env,
      unit: 'ms',
      method: '',
    },
    async () => {
      const s = await selectionFeedback(ed, opts.quick ? 6 : 12);
      return {
        row: 'Editing',
        id: 'editing.selection',
        label: `Selection feedback (${nodes ?? '?'}-node document), p95`,
        env,
        value: s.p95,
        unit: 'ms',
        target: { op: '<=', value: 50 },
        method:
          'Click on a node (alternating between two) → the first animation frame after the selection outline changed. pointerdown at the page → frame. p95.',
        details: { ...s },
      };
    },
  );
  await r.attempt(
    {
      row: 'Editing',
      id: 'editing.inspectorFrame',
      label: 'Inspector edit → canvas',
      env,
      unit: 'frames',
      method: '',
    },
    async () => {
      const f = await inspectorFrames(ed, opts.quick ? 3 : 6);
      return {
        row: 'Editing',
        id: 'editing.inspectorFrame',
        label: 'Inspector edit visible on the canvas (frames after the key, worst case)',
        env,
        value: Number.isFinite(f.max) ? f.max : null,
        unit: 'frames',
        target: { op: '<=', value: 1 },
        method:
          "Type a new x for the selected rect and press Enter; a pixel hash of the rect's old box on the canvas, read in every animation frame after the editor drew it, shows the first frame with the change (1 = the next frame).",
        details: { frames: f.frames.map((v) => (Number.isFinite(v) ? v : null)) },
      };
    },
  );
}
