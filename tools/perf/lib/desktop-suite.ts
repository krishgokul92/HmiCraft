/**
 * Desktop-app measurements (Windows): the Tauri executable with WebView2 on the machine's GPU,
 * projects opened from disk (scratch copies), saves to disk, the app's own process tree.
 */
import { cpSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

import {
  playSuite,
  probeGpu,
  editingSuite,
  type EnvInfo,
  type SuiteOptions,
} from './browser-suite.ts';
import {
  canonical,
  launchDesktop,
  maximizeWindow,
  writeRecentProjects,
  removeDir,
  stageExecutable,
  type DesktopApp,
} from './desktop.ts';
import { Editor } from './editor.ts';
import type { HudSample } from './instrument.ts';
import { MB, treeMemory } from './processes.ts';
import { SCALING_SPECS, writeSyntheticProject } from './projects.ts';
import { closeProject, hotReload, openDoc, openRecent, playStart, saveTimes } from './scenarios.ts';
import { median, round } from './stats.ts';
import { sleep, Targets } from './targets-cdp.ts';

export interface DesktopOptions extends SuiteOptions {
  exe: string;
  /** Scratch folder for the executable copy, projects and the WebView2 profile (deleted). */
  workDir: string;
  /** App launches for the cold-start numbers. */
  launches: number;
  /** Synthetic projects for large-project scaling. */
  scaling: boolean;
}

interface Session {
  app: DesktopApp;
  targets: Targets;
  ed: Editor;
}

async function connect(app: DesktopApp): Promise<Session> {
  const targets = new Targets(app.cdp);
  await targets.attachAll();
  let page = targets.page((u) => !u.startsWith('about:') && !u.includes('play.html'));
  for (let i = 0; i < 400 && !page; i++) {
    await sleep(50);
    page = targets.page((u) => !u.startsWith('about:') && !u.includes('play.html'));
  }
  if (!page) throw new Error('No editor page in the desktop app');
  return { app, targets, ed: new Editor(app.cdp, targets, page.id) };
}

/** Process start → the start page's first contentful paint (epoch ms of both). */
async function coldStart(
  ed: Editor,
  spawnedAt: number,
): Promise<{ ms: number; startPageMs: number }> {
  await ed.waitStartPage(120_000);
  // The start page is in the DOM a moment before it is painted: wait for the paint entry.
  const r = await ed.waitFor<{ origin: number; fcp: number; now: number }>(
    'the first contentful paint',
    `(() => {
      const e = performance.getEntriesByName('first-contentful-paint')[0];
      return e ? { origin: performance.timeOrigin, fcp: e.startTime, now: performance.now() } : null;
    })()`,
    20_000,
  );
  return { ms: r.origin + r.fcp - spawnedAt, startPageMs: r.origin + r.now - spawnedAt };
}

export async function desktopSuite(opts: DesktopOptions): Promise<EnvInfo> {
  const env = 'desktop';
  const r = opts.results;
  const parts = opts.parts;
  console.log(`\n== desktop: ${opts.exe}`);
  const info: EnvInfo = {
    env,
    kind: 'desktop',
    gl: 'hardware',
    browser: 'WebView2',
    renderer: '?',
    refreshHz: null,
    notes: [],
  };
  mkdirSync(opts.workDir, { recursive: true });
  const exe = stageExecutable(opts.exe, join(opts.workDir, 'app'));
  const userData = join(opts.workDir, 'webview2');
  const projects = join(opts.workDir, 'projects');
  const demoCopy = join(projects, 'drive-demo');
  cpSync(opts.demo.dir, demoCopy, { recursive: true });
  const synthetic: { name: string; dir: string; nodes: number }[] = [];
  if (opts.scaling)
    for (const spec of SCALING_SPECS) {
      const dir = writeSyntheticProject(opts.demo.dir, join(projects, `scale-${spec.name}`), spec);
      synthetic.push({ name: spec.name, dir, nodes: spec.screens * spec.nodesPerScreen });
    }
  const folders = [demoCopy, ...synthetic.map((s) => s.dir)];
  const home = join(opts.workDir, 'home');
  let session: Session | null = null;
  try {
    // ------------------------------------------------------------- cold start
    // A warm-up launch with a throwaway WebView2 profile: the first start of a newly copied
    // executable includes the OS's scan of the new file (antivirus), which an installed app
    // does not pay at every start. The measured first launch still gets a fresh profile.
    {
      const warm = await launchDesktop(exe, join(opts.workDir, 'webview2-warmup'), home);
      try {
        await connect(warm).then((s) => s.ed.waitStartPage(120_000));
      } catch {
        // Only a warm-up.
      } finally {
        await warm.close();
      }
      await sleep(1500);
    }
    const launches: { ms: number; startPageMs: number }[] = [];
    for (let i = 0; i < Math.max(1, opts.launches); i++) {
      const app = await launchDesktop(exe, userData, home);
      try {
        const s = await connect(app);
        launches.push(await coldStart(s.ed, app.spawnedAt));
        if (i === Math.max(1, opts.launches) - 1) session = s;
      } finally {
        if (session?.app !== app) await app.close();
      }
      if (session === null) await sleep(1500);
    }
    if (session === null) throw new Error('The desktop app did not start');
    const { ed, targets, app } = session;
    r.add({
      row: 'Startup',
      id: 'startup.coldStart',
      label: 'Cold start to start page',
      env,
      value: round(launches[0]!.ms, 0),
      unit: 'ms',
      target: { op: '<=', value: 3000 },
      pass: launches[0]!.ms <= 3000,
      method:
        'Process start → first contentful paint of the start page (epoch times of both), first launch with a fresh WebView2 profile (after one warm-up start of the executable copy with another profile, so the antivirus scan of the new file is not counted); later launches in the details. Not a cold boot: the OS file cache may still hold the executable and WebView2 runtime.',
      details: {
        launches: launches.map((l) => round(l.ms, 0)),
        warmMedian:
          launches.length > 1 ? round(median(launches.slice(1).map((l) => l.ms)), 0) : null,
      },
    });
    const gpu = await probeGpu(targets, ed.sessionId);
    info.renderer = gpu.renderer;
    info.refreshHz = gpu.refreshHz;
    const maximized = maximizeWindow(app.pid);
    await sleep(1000);
    const viewport = await ed.ev<{ w: number; h: number; dpr: number }>(
      '({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio })',
    );
    info.notes.push(
      `window ${maximized ? 'maximized' : 'at its default size'}: ${viewport.w}×${viewport.h} CSS px at DPR ${viewport.dpr}`,
    );
    console.log(
      `  ${gpu.renderer}; ${gpu.refreshHz ?? '?'} Hz; ${info.notes[info.notes.length - 1]}`,
    );

    // The scratch projects in the recent list, then a reload.
    writeRecentProjects(home, folders);
    await app.cdp.send('Page.reload', {}, ed.sessionId);
    await sleep(500);
    await ed.waitFor(
      'the recent list',
      `document.querySelectorAll('.start-page .recent button').length > 0`,
      60_000,
    );

    // ------------------------------------------------------------- golden demo
    let opened = false;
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
        const ms = await openRecent(ed, canonical(folders[0]!));
        opened = true;
        await sleep(1500);
        return {
          row: 'Startup',
          id: 'startup.openDemo',
          label: 'Open the golden demo',
          env,
          value: round(ms, 0),
          unit: 'ms',
          target: { op: '<=', value: 2000 },
          method:
            "Click the project in the start page's recent list → first frame after the workbench shows the canvas: reads every file from disk (first open in this app session).",
        };
      },
    );
    if (!opened) throw new Error('The golden demo did not open');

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
              '▶ Play click → the first animation frame of the Play iframe (hmicraft-play: scheme) after the player reported ready. Median; Play stopped in between.',
            details: {
              runs: runs.map((x) => ({ ms: round(x.ms, 0), statusRunning: round(x.runningMs, 0) })),
            },
          };
        },
      );
    }

    let memoryDone = false;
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
          const tree = treeMemory({ rootPids: [app.pid], markers: [userData] });
          return {
            row: 'Memory',
            id: 'memory.demoPlaying',
            label: 'Editor memory, golden demo playing (the 3D page if there is one)',
            env,
            value: Math.round(tree.privateBytes / MB),
            unit: 'MB',
            target: { op: '<=', value: 1536 },
            method:
              'Sum of private bytes (commit) of the app process and its WebView2 processes (browser, GPU, renderers, utilities) while Play shows the page; working sets alongside.',
            details: {
              privateBytesMB: Math.round(tree.privateBytes / MB),
              privateWorkingSetMB: Math.round(tree.privateWorkingSet / MB),
              workingSetMB: Math.round(tree.workingSet / MB),
              processes: tree.processes.map(
                (p) => `${p.name} ${Math.round(p.privateBytes / MB)} MB`,
              ),
            },
          };
        },
      );
    };

    if (parts.has('play')) {
      await r.attempt(
        { row: 'Play', id: 'play', label: 'Play frame times', env, unit: 'ms', method: '' },
        async () => {
          await playSuite(ed, env, opts, false, memory);
          return [];
        },
      );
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
              "Play beside the design (Live edit): arrow-key nudge → the Play iframe's first animation frame after it received the docPatch. p95.",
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
            label: 'Save the golden demo (to disk)',
            env,
            value: s.p95,
            unit: 'ms',
            target: { op: '<=', value: 200 },
            method:
              "One-step edit (nudge of the shell's top-level nodes), then Ctrl+S → the frame after the toolbar shows no unsaved changes; atomic writes to the project folder on disk. p95.",
            details: { ...s },
          };
        },
      );
    }

    if (parts.has('editing')) await editingSuite(ed, env, opts);

    // ------------------------------------------------------------- scaling
    for (const s of synthetic) {
      await r.attempt(
        {
          row: 'Extra',
          id: `scaling.${s.name}`,
          label: `Large project ${s.name}`,
          env,
          unit: 'ms',
          method: '',
        },
        async () => {
          await closeProject(ed);
          const path = canonical(s.dir);
          const openMs = await openRecent(ed, path);
          await sleep(2000);
          // Garbage of the previous project would blur the comparison between sizes.
          await app.cdp
            .send('HeapProfiler.collectGarbage', {}, ed.sessionId)
            .catch(() => undefined);
          await sleep(1000);
          const tree = treeMemory({ rootPids: [app.pid], markers: [userData] });
          await openDoc(ed, `scr_gen${s.name}001`, 'Gen 001');
          const save = await saveTimes(ed, 2);
          const method = `Golden demo + generated screens (${s.nodes.toLocaleString('en-US')} extra nodes in mixed groups), opened from the recent list; memory after opening (after a garbage collection); save after a nudge on a generated screen.`;
          return [
            {
              row: 'Extra' as const,
              id: `scaling.${s.name}.open`,
              label: `Large project ${s.name}: open (${s.nodes.toLocaleString('en-US')} extra nodes)`,
              env,
              value: round(openMs, 0),
              unit: 'ms',
              method,
              details: { nodes: s.nodes },
            },
            {
              row: 'Extra' as const,
              id: `scaling.${s.name}.save`,
              label: `Large project ${s.name}: save one screen, p95`,
              env,
              value: save.p95,
              unit: 'ms',
              method,
              details: { ...save },
            },
            {
              row: 'Extra' as const,
              id: `scaling.${s.name}.memory`,
              label: `Large project ${s.name}: memory after opening`,
              env,
              value: Math.round(tree.privateBytes / MB),
              unit: 'MB',
              method,
              details: { workingSetMB: Math.round(tree.workingSet / MB) },
            },
          ];
        },
      );
    }
    info.notes.push(...targets.errors.slice(0, 20).map((e) => `${e.where}: ${e.text}`));
  } finally {
    if (session) await session.app.close();
    if (!(await removeDir(opts.workDir))) info.notes.push(`could not delete ${opts.workDir}`);
  }
  return info;
}
