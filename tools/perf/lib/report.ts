/**
 * The Markdown perf report (`Docs/acceptance/perf-report.md`): every 09 § 9.6 target with what was
 * measured, pass/fail and how; the machine (read from the OS) next to the spec's reference laptop;
 * and what could not be measured automatically.
 */
import type { EnvInfo } from './browser-suite.ts';
import type { LoadSample, MachineInfo } from './system.ts';
import { ROWS, type Measurement, type Row } from './results.ts';

export interface PerfRun {
  tool: string;
  startedAt: string;
  finishedAt: string;
  dryRun: boolean;
  quick: boolean;
  commit: string | null;
  dirty: boolean | null;
  editor: { url: string; dist: string | null; built: string | null };
  machine: MachineInfo;
  load: { before: LoadSample | null; after: LoadSample | null };
  envs: EnvInfo[];
  demo: { documents: number; nodes: number; screens: string[] } | null;
  measurements: Measurement[];
  notMeasured: { row: Row; item: string; why: string }[];
  /** Environments whose numbers come from an earlier run (`--merge`), with its start time. */
  merged?: { envs: string[]; startedAt: string };
}

/** 09 § 9.6, as the spec words each row. */
const REQUIREMENTS: Record<Row, string> = {
  Startup: 'Cold start to start page ≤ 3 s; open the golden demo ≤ 2 s; start Play ≤ 1.5 s',
  Editing:
    'Pan/zoom ≥ 60 fps with 2,000 nodes in a document; selection feedback ≤ 50 ms; Inspector edit visible on canvas the next frame',
  Save: '≤ 200 ms for the golden demo',
  Play: 'Golden demo at 60 fps, p95 frame ≤ 16.7 ms, at 1920×1080',
  Expressions: '5,000 binding evaluations ≤ 2 ms',
  'Device preview (P1)':
    'Edit → device ≤ 300 ms on LAN; golden demo on Raspberry Pi 5 ≥ 30 fps at 1920×1080 (goal: 60)',
  Memory: 'Editor ≤ 1.5 GB with the golden demo open and playing',
  Reliability:
    'Lose no more than 30 s of work on a crash; a corrupt document never prevents opening the project',
  'Install size': '≤ 80 MB per platform',
  Platforms: 'Windows 10/11 x64, macOS 13+ (arm64, x64), Ubuntu 22.04+ x64',
  Extra: 'Related numbers (not 09 § 9.6 targets)',
};

const esc = (s: string): string => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

function fmt(v: number | null, unit: string): string {
  if (v === null) return '—';
  const n = Math.abs(v) >= 100 ? Math.round(v).toLocaleString('en-US') : String(v);
  return `${n} ${unit}`;
}

function verdict(m: Measurement): string {
  if (m.value === null) return m.error ? `not measured: ${esc(m.error)}` : 'not measured';
  if (m.pass === null) return m.error ? `— (${esc(m.error)})` : '—';
  return m.pass ? '**pass**' : '**FAIL**';
}

function target(m: Measurement): string {
  return m.target
    ? `${m.target.op === '<=' ? '≤' : '≥'} ${m.target.value.toLocaleString('en-US')} ${m.unit}`
    : '—';
}

/** Short notes from a measurement's details for the table. */
function note(m: Measurement): string {
  const d = m.details ?? {};
  const parts: string[] = [];
  const num = (k: string): number | null => (typeof d[k] === 'number' ? (d[k] as number) : null);
  if (m.id.startsWith('play.')) {
    const canvas = d['canvas'] as { pxWidth: number; pxHeight: number } | null | undefined;
    const hud = d['hud'] as { draws?: number; tris?: number; nodes?: number } | null | undefined;
    parts.push(
      `${num('fps')} fps; interval p50 ${num('intervalP50')} / p99 ${num('intervalP99')} / max ${num('intervalMax')} ms; ` +
        `player CPU p50 ${num('cpuFrameP50')} / p95 ${num('cpuFrameP95')} ms` +
        (canvas ? `; canvas ${canvas.pxWidth}×${canvas.pxHeight}` : '') +
        (hud
          ? `; ${hud.nodes ?? '?'} nodes, ${hud.draws ?? '?'} draws, ${hud.tris ?? '?'} tris`
          : ''),
    );
  } else if (d['p50'] !== undefined && d['n'] !== undefined) {
    parts.push(`p50 ${num('p50')} ms, max ${num('max')} ms, n = ${num('n')}`);
  } else if (m.id === 'startup.coldStart') {
    const runs = d['runs'] as { startPage: number; fcp: number | null }[] | undefined;
    const launches = d['launches'] as number[] | undefined;
    if (runs) parts.push(`runs: ${runs.map((r) => `${Math.round(r.startPage)} ms`).join(', ')}`);
    if (launches) parts.push(`launches: ${launches.map((l) => `${l} ms`).join(', ')}`);
  } else if (m.id === 'startup.playStart') {
    const runs = d['runs'] as { ms: number }[] | undefined;
    if (runs) parts.push(`runs: ${runs.map((r) => `${r.ms} ms`).join(', ')}`);
  } else if (m.id === 'startup.openDemo') {
    const runs = d['runs'] as number[] | undefined;
    if (runs) parts.push(`runs: ${runs.map((r) => `${r} ms`).join(', ')}`);
  } else if (m.id === 'memory.demoPlaying') {
    parts.push(
      `private working set ${num('privateWorkingSetMB')} MB, working set ${num('workingSetMB')} MB` +
        (num('editorJsHeapMB') !== null
          ? `; JS heap editor ${num('editorJsHeapMB')} MB, Play ${num('playJsHeapMB')} MB`
          : ''),
    );
  } else if (m.id === 'editing.panZoom') {
    parts.push(
      `interval p50 ${num('intervalP50')} / p95 ${num('intervalP95')} / p99 ${num('intervalP99')} ms, ${num('events')} wheel events`,
    );
  } else if (m.id === 'editing.inspectorFrame') {
    parts.push(`per edit: ${JSON.stringify(d['frames'])}`);
  }
  return parts.join('; ');
}

/**
 * One line per distinct method text: the measurement ids (grouped by `key`) and the environments
 * that used it, e.g. "*Method (startup.openDemo; browser-gpu, browser-swiftshader):* …".
 */
function methodLines(ms: readonly Measurement[], key: (m: Measurement) => string): string[] {
  const groups = new Map<string, { ids: Set<string>; envs: Set<string> }>();
  for (const m of ms) {
    if (!m.method) continue;
    const g = groups.get(m.method) ?? { ids: new Set<string>(), envs: new Set<string>() };
    g.ids.add(key(m));
    g.envs.add(m.env);
    groups.set(m.method, g);
  }
  return [...groups.entries()].map(
    ([method, g]) => `- *Method (${[...g.ids].join(', ')}; ${[...g.envs].join(', ')}):* ${method}`,
  );
}

function machineTable(run: PerfRun): string[] {
  const m = run.machine;
  const gpus =
    m.gpus.map((g) => `${g.name}${g.driver ? ` (driver ${g.driver})` : ''}`).join('; ') || '?';
  const displays =
    m.displays
      .map((d) => `${d.width}×${d.height}${d.refreshHz ? ` @ ${d.refreshHz} Hz` : ''}`)
      .join('; ') || '?';
  return [
    '| | This machine (read from the OS) | Reference laptop (09 § 9.6) |',
    '|---|---|---|',
    `| CPU | ${esc(m.cpu)}: ${m.cores ?? '?'} cores / ${m.threads} threads${m.maxClockMHz ? `, ${(m.maxClockMHz / 1000).toFixed(2)} GHz base` : ''} | 4-core/8-thread CPU, 2021 or newer |`,
    `| RAM | ${m.ramGB} GB | 16 GB |`,
    `| GPU | ${esc(gpus)} | Integrated: Intel Iris Xe, AMD Radeon 680M or Apple M1 |`,
    `| Display | ${displays} | 1920×1080 |`,
    `| OS | ${esc(m.os)} (${m.platform}) | Windows 10/11 x64, macOS 13+, Ubuntu 22.04+ |`,
    ...(m.formFactor ? [`| Form factor | ${m.formFactor} | laptop |`] : []),
    `| Node.js | ${m.node} | |`,
  ];
}

function loadLine(label: string, l: LoadSample | null): string {
  if (!l) return `- ${label}: not sampled`;
  const top = l.topProcesses?.length
    ? `; busiest: ${l.topProcesses.map((p) => `${p.name} ${p.cpuPercent} %`).join(', ')}`
    : '';
  return `- ${label}: CPU ${l.cpuPercent} % over ${l.windowMs / 1000} s, ${l.freeRamGB} GB RAM free${top}`;
}

export function renderReport(run: PerfRun): string {
  const out: string[] = [];
  out.push('# Performance report (09 § 9.6)');
  out.push('');
  out.push('<!-- Generated by tools/perf (`pnpm perf`); edit the tool, not this file. -->');
  out.push('');
  if (run.dryRun) {
    out.push(
      '> **DRY RUN — not the measurement of record.** These numbers validate the tooling. They were taken on a machine busy with other work (see "Machine load"), with builds that may lag the latest sources, so they are not representative. The v1 checklist (10 § 10.3 "Performance") needs a full run on a quiet reference laptop: `pnpm perf --build`.',
    );
    out.push('');
  } else if ((run.load.before?.cpuPercent ?? 0) > 20 || (run.load.after?.cpuPercent ?? 0) > 20) {
    out.push(
      '> **Warning:** the machine was busy during the run (see "Machine load"); the numbers may be worse than on a quiet machine.',
    );
    out.push('');
  }
  if (run.merged && run.merged.envs.length > 0)
    out.push(
      `Numbers of ${run.merged.envs.map((e) => `\`${e}\``).join(', ')} come from an earlier run (${run.merged.startedAt}); the rest from this one.`,
      '',
    );
  out.push(
    `Run ${run.startedAt} → ${run.finishedAt}${run.quick ? ' (quick: shorter samples)' : ''}; commit ${run.commit ?? '?'}${run.dirty ? ' with uncommitted changes' : ''}. ` +
      `Editor: ${run.editor.url}${run.editor.built ? ` (web build of ${run.editor.built})` : ''}.`,
  );
  out.push('');

  // ------------------------------------------------------------------ summary
  // Software GL is far slower than any GPU: its numbers are for comparison with CI, not verdicts.
  const withTarget = run.measurements.filter(
    (m) => m.row !== 'Extra' && m.target !== undefined && m.env !== 'browser-swiftshader',
  );
  const software = run.measurements.filter(
    (m) => m.env === 'browser-swiftshader' && m.target !== undefined && m.pass === false,
  );
  const passed = withTarget.filter((m) => m.pass === true).length;
  const failedM = withTarget.filter((m) => m.pass === false);
  const unknown = withTarget.filter((m) => m.pass === null).length;
  out.push('## Summary');
  out.push('');
  out.push(
    `On the GPU paths (\`browser-gpu\`, \`desktop\`) and in Node, ${passed} measurements pass, ${failedM.length} fail and ${unknown} have no verdict against the 09 § 9.6 targets; ${run.notMeasured.length} items need a manual measurement.` +
      (software.length > 0
        ? ` With software GL (\`browser-swiftshader\`, the CI condition, no verdict) ${software.length} measurements miss a target.`
        : ''),
  );
  if (failedM.length > 0) {
    out.push('');
    out.push('Failing:');
    out.push('');
    for (const m of failedM)
      out.push(`- ${m.label} [${m.env}]: ${fmt(m.value, m.unit)} (target ${target(m)})`);
  }
  out.push('');

  // ------------------------------------------------------------------ machine
  out.push('## Machine');
  out.push('');
  out.push(...machineTable(run));
  out.push('');
  out.push('Machine load (09 § 9.6 assumes an otherwise idle machine):');
  out.push('');
  out.push(loadLine('Before the run', run.load.before));
  out.push(loadLine('After the run', run.load.after));
  out.push('');
  out.push('### Environments');
  out.push('');
  out.push('| Env | Runtime | WebGL renderer (GPU path) | Display rate | Notes |');
  out.push('|---|---|---|---|---|');
  for (const e of run.envs)
    out.push(
      `| \`${e.env}\` | ${esc(e.browser)} | ${esc(e.renderer)} | ${e.refreshHz ?? '?'} Hz | ${esc(e.notes.slice(0, 3).join('; ') || '—')} |`,
    );
  out.push('');
  out.push(
    "`browser-swiftshader` renders WebGL on the CPU (SwiftShader, as CI and the golden images do) and is much slower than a GPU; `browser-gpu` and `desktop` use the machine's GPU. Frame rates follow the display rate: on a 144 Hz display the editor and Play try to draw 144 frames per second, so the 60 fps targets are judged on the p95 frame interval (≤ 16.7 ms) rather than on the average rate.",
  );
  out.push('');

  // ------------------------------------------------------------------ rows
  out.push('## Results against 09 § 9.6');
  out.push('');
  for (const row of ROWS) {
    if (row === 'Extra') continue;
    const ms = run.measurements.filter((m) => m.row === row);
    const missing = run.notMeasured.filter((n) => n.row === row);
    out.push(`### ${row}`);
    out.push('');
    out.push(`Requirement: ${REQUIREMENTS[row]}.`);
    out.push('');
    if (ms.length > 0) {
      out.push('| Measured | Env | Value | Target | Result | Notes |');
      out.push('|---|---|---:|---|---|---|');
      for (const m of ms)
        out.push(
          `| ${esc(m.label)} | \`${m.env}\` | ${fmt(m.value, m.unit)} | ${target(m)} | ${verdict(m)} | ${esc(note(m))} |`,
        );
      out.push('');
      out.push(...methodLines(ms, (m) => m.id.replace(/^play\..*/, 'play.*')));
      out.push('');
    }
    for (const n of missing) out.push(`- **Not measured automatically:** ${n.item}. ${n.why}`);
    if (missing.length > 0) out.push('');
  }

  // ------------------------------------------------------------------ extra
  const extra = run.measurements.filter((m) => m.row === 'Extra');
  if (extra.length > 0) {
    out.push('## Related measurements');
    out.push('');
    out.push('| Measured | Env | Value | Target | Result | Notes |');
    out.push('|---|---|---:|---|---|---|');
    for (const m of extra)
      out.push(
        `| ${esc(m.label)} | \`${m.env}\` | ${fmt(m.value, m.unit)} | ${target(m)} | ${verdict(m)} | ${esc(note(m))} |`,
      );
    out.push('');
    out.push(...methodLines(extra, (m) => m.id.replace(/\.(open|save|memory)$/, '.*')));
    out.push('');
  }

  if (run.demo) {
    out.push(
      `Golden demo measured: ${run.demo.documents} documents, ${run.demo.nodes} nodes in their files; screens ${run.demo.screens.join(', ')}.`,
    );
    out.push('');
  }
  out.push('## Reproduce');
  out.push('');
  out.push('```sh');
  out.push(
    'corepack pnpm perf --build          # build the editor, measure everything, write this report',
  );
  out.push(
    'corepack pnpm perf --gpu hardware   # only the GPU path in the browser (plus desktop and micro)',
  );
  out.push('corepack pnpm perf --help           # all options');
  out.push('```');
  out.push('');
  out.push('Raw numbers: `tools/perf/dist/perf.json` (not committed). See `tools/perf/README.md`.');
  out.push('');
  return out.join('\n');
}
