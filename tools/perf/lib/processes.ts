/**
 * Memory of a process tree (the editor: a browser or the desktop app with its WebView2 helpers),
 * read from the OS. A browser's helper processes (renderers, GPU, utility) all carry its
 * `--user-data-dir` on their command line, so a run finds them by that marker and by parent pid.
 */
import { execFileSync } from 'node:child_process';

import { powershell } from './powershell.ts';

export interface ProcessMemory {
  pid: number;
  name: string;
  /** Working set (resident memory, shared pages included), bytes. */
  workingSet: number;
  /** Private working set (Task Manager's "Memory" column), bytes; 0 if unknown. */
  privateWorkingSet: number;
  /** Private bytes (commit charge), bytes; 0 if unknown. */
  privateBytes: number;
}

export interface TreeMemory {
  processes: ProcessMemory[];
  workingSet: number;
  privateWorkingSet: number;
  privateBytes: number;
}

interface Row {
  pid: number;
  ppid: number;
  name: string;
  cmd: string;
  ws: number;
  pws: number;
  priv: number;
}

function windowsRows(): Row[] {
  const out = powershell(
    `$pws = @{}; Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | ForEach-Object { $pws[[int]$_.IDProcess] = [int64]$_.WorkingSetPrivate }
     Get-CimInstance Win32_Process | ForEach-Object { [pscustomobject]@{ pid = [int]$_.ProcessId; ppid = [int]$_.ParentProcessId; name = $_.Name; cmd = ([string]$_.CommandLine) -replace '[\\x00-\\x1F]', ' '; ws = [int64]$_.WorkingSetSize; priv = [int64]$_.PrivatePageCount; pws = $(if ($pws.ContainsKey([int]$_.ProcessId)) { $pws[[int]$_.ProcessId] } else { 0 }) } } | ConvertTo-Json -Compress`,
  );
  const rows = JSON.parse(out) as Row[] | Row;
  return Array.isArray(rows) ? rows : [rows];
}

function posixRows(): Row[] {
  const out = execFileSync('ps', ['-eo', 'pid=,ppid=,rss=,comm=,args='], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return out
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((l) => {
      const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(l);
      const rss = Number(m?.[3] ?? 0) * 1024;
      return {
        pid: Number(m?.[1] ?? 0),
        ppid: Number(m?.[2] ?? 0),
        name: m?.[4] ?? '',
        cmd: m?.[5] ?? '',
        ws: rss,
        pws: 0,
        priv: 0,
      };
    });
}

/**
 * Memory of the processes whose command line contains one of `markers`, the processes in
 * `rootPids`, and all their descendants.
 */
export function treeMemory(opts: {
  markers?: readonly string[];
  rootPids?: readonly number[];
}): TreeMemory {
  const rows = process.platform === 'win32' ? windowsRows() : posixRows();
  const norm = (s: string): string => s.replace(/\\/g, '/').toLowerCase();
  const markers = (opts.markers ?? []).map(norm);
  const chosen = new Set<number>(opts.rootPids ?? []);
  for (const r of rows) if (markers.some((m) => norm(r.cmd).includes(m))) chosen.add(r.pid);
  // Descendants (a few passes are enough for browser process trees).
  for (let pass = 0; pass < 4; pass++)
    for (const r of rows) if (chosen.has(r.ppid) && r.ppid !== 0) chosen.add(r.pid);
  const processes = rows
    .filter((r) => chosen.has(r.pid))
    .map((r) => ({
      pid: r.pid,
      name: r.name,
      workingSet: r.ws,
      privateWorkingSet: r.pws,
      privateBytes: r.priv,
    }));
  const sum = (k: 'workingSet' | 'privateWorkingSet' | 'privateBytes'): number =>
    processes.reduce((a, p) => a + p[k], 0);
  return {
    processes,
    workingSet: sum('workingSet'),
    privateWorkingSet: sum('privateWorkingSet'),
    privateBytes: sum('privateBytes'),
  };
}

export const MB = 1024 * 1024;
