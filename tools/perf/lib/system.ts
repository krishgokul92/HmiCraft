/**
 * The machine a run measured: CPU, cores, RAM, GPUs, display and OS, read from the OS, and how
 * busy the machine was (09 § 9.6 targets are for an otherwise idle reference laptop).
 */
import { execFileSync } from 'node:child_process';
import { cpus, freemem, release, totalmem, type as osType, version as osVersion } from 'node:os';

import { powershellJson } from './powershell.ts';

export interface GpuInfo {
  name: string;
  driver?: string;
  memoryMB?: number;
}

export interface DisplayInfo {
  width: number;
  height: number;
  refreshHz?: number;
}

export interface MachineInfo {
  os: string;
  platform: string;
  cpu: string;
  cores: number | null;
  threads: number;
  maxClockMHz: number | null;
  ramGB: number;
  gpus: GpuInfo[];
  displays: DisplayInfo[];
  /** Laptop, desktop… as the OS reports it (Windows chassis / PC system type), if known. */
  formFactor?: string;
  node: string;
}

export interface LoadSample {
  /** Average CPU use over the sample window, 0–100. */
  cpuPercent: number;
  windowMs: number;
  freeRamGB: number;
  /** The busiest processes during the window (Windows only), by CPU %. */
  topProcesses?: { name: string; cpuPercent: number }[];
}

const asArray = <T>(v: T | T[] | null | undefined): T[] =>
  v === null || v === undefined ? [] : Array.isArray(v) ? v : [v];

function windowsInfo(): Partial<MachineInfo> {
  const info = powershellJson(`
    $cpu = Get-CimInstance Win32_Processor | Select-Object -First 1 Name,NumberOfCores,NumberOfLogicalProcessors,MaxClockSpeed
    $os = Get-CimInstance Win32_OperatingSystem | Select-Object Caption,Version,BuildNumber,OSArchitecture
    $cs = Get-CimInstance Win32_ComputerSystem | Select-Object TotalPhysicalMemory,PCSystemType
    $gpus = @(Get-CimInstance Win32_VideoController | Select-Object Name,DriverVersion,AdapterRAM,CurrentHorizontalResolution,CurrentVerticalResolution,CurrentRefreshRate)
    $mem = @(Get-CimInstance Win32_PhysicalMemory | Select-Object Capacity)
    [pscustomobject]@{ cpu = $cpu; os = $os; cs = $cs; gpus = $gpus; mem = $mem }
  `) as {
    cpu?: {
      Name?: string;
      NumberOfCores?: number;
      NumberOfLogicalProcessors?: number;
      MaxClockSpeed?: number;
    };
    os?: { Caption?: string; Version?: string; BuildNumber?: string; OSArchitecture?: string };
    cs?: { TotalPhysicalMemory?: number; PCSystemType?: number };
    gpus?: {
      Name?: string;
      DriverVersion?: string;
      AdapterRAM?: number;
      CurrentHorizontalResolution?: number | null;
      CurrentVerticalResolution?: number | null;
      CurrentRefreshRate?: number | null;
    }[];
    mem?: { Capacity?: number }[];
  } | null;
  if (!info) return {};
  const gpus = asArray(info.gpus);
  const installed = asArray(info.mem).reduce((a, m) => a + (m.Capacity ?? 0), 0);
  const systemType: Record<number, string> = {
    1: 'desktop',
    2: 'mobile (laptop)',
    3: 'workstation',
    4: 'enterprise server',
    5: 'SOHO server',
    6: 'appliance PC',
    7: 'performance server',
    8: 'slate',
  };
  return {
    os: `${info.os?.Caption ?? 'Windows'} ${info.os?.Version ?? ''} (build ${info.os?.BuildNumber ?? '?'}, ${info.os?.OSArchitecture ?? ''})`.trim(),
    cpu: info.cpu?.Name?.trim() ?? '',
    cores: info.cpu?.NumberOfCores ?? null,
    threads: info.cpu?.NumberOfLogicalProcessors ?? cpus().length,
    maxClockMHz: info.cpu?.MaxClockSpeed ?? null,
    ramGB:
      Math.round(
        ((installed > 0 ? installed : (info.cs?.TotalPhysicalMemory ?? totalmem())) / 1024 ** 3) *
          10,
      ) / 10,
    gpus: gpus.map((g) => ({
      name: g.Name ?? '?',
      ...(g.DriverVersion ? { driver: g.DriverVersion } : {}),
      // AdapterRAM is a 32-bit field: values at 4 GB are "4 GB or more".
      ...(g.AdapterRAM ? { memoryMB: Math.round(g.AdapterRAM / 1024 ** 2) } : {}),
    })),
    displays: gpus
      .filter((g) => (g.CurrentHorizontalResolution ?? 0) > 0)
      .map((g) => ({
        width: g.CurrentHorizontalResolution ?? 0,
        height: g.CurrentVerticalResolution ?? 0,
        ...(g.CurrentRefreshRate ? { refreshHz: g.CurrentRefreshRate } : {}),
      })),
    ...(info.cs?.PCSystemType !== undefined && systemType[info.cs.PCSystemType]
      ? { formFactor: systemType[info.cs.PCSystemType] }
      : {}),
  };
}

function run(cmd: string, args: string[]): string {
  try {
    return execFileSync(cmd, args, {
      encoding: 'utf8',
      timeout: 30_000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return '';
  }
}

function linuxInfo(): Partial<MachineInfo> {
  const lscpu = run('lscpu', []);
  const field = (name: string): string =>
    new RegExp(`^${name}:\\s*(.+)$`, 'm').exec(lscpu)?.[1]?.trim() ?? '';
  const sockets = Number(field('Socket\\(s\\)')) || 1;
  const perSocket = Number(field('Core\\(s\\) per socket')) || 0;
  const gpus = run('lspci', [])
    .split('\n')
    .filter((l) => /VGA|3D controller|Display controller/.test(l))
    .map((l) => ({ name: l.replace(/^\S+\s+[^:]+:\s*/, '').trim() }));
  const osRelease = run('cat', ['/etc/os-release']);
  const pretty = /^PRETTY_NAME="?([^"\n]+)"?$/m.exec(osRelease)?.[1];
  return {
    os: `${pretty ?? 'Linux'} (kernel ${release()})`,
    cores: perSocket > 0 ? perSocket * sockets : null,
    maxClockMHz: Math.round(Number(field('CPU max MHz'))) || null,
    gpus,
  };
}

function macInfo(): Partial<MachineInfo> {
  const cores = Number(run('sysctl', ['-n', 'hw.physicalcpu']).trim()) || null;
  const gpus = run('system_profiler', ['SPDisplaysDataType'])
    .split('\n')
    .filter((l) => /Chipset Model:/.test(l))
    .map((l) => ({ name: l.replace(/^.*Chipset Model:\s*/, '').trim() }));
  const product = run('sw_vers', ['-productVersion']).trim();
  return { os: `macOS ${product}`, cores, gpus };
}

/** Reads the machine's hardware and OS. Fields the OS does not report are left generic. */
export function machineInfo(): MachineInfo {
  const list = cpus();
  const base: MachineInfo = {
    os: `${osType()} ${release()} ${osVersion()}`,
    platform: `${process.platform}-${process.arch}`,
    cpu: list[0]?.model.trim() ?? '?',
    cores: null,
    threads: list.length,
    maxClockMHz: null,
    ramGB: Math.round((totalmem() / 1024 ** 3) * 10) / 10,
    gpus: [],
    displays: [],
    node: process.version,
  };
  let extra: Partial<MachineInfo>;
  try {
    extra =
      process.platform === 'win32'
        ? windowsInfo()
        : process.platform === 'darwin'
          ? macInfo()
          : linuxInfo();
  } catch (e) {
    extra = {
      os: `${base.os} (details unavailable: ${e instanceof Error ? e.message : String(e)})`,
    };
  }
  return { ...base, ...Object.fromEntries(Object.entries(extra).filter(([, v]) => v !== '')) };
}

function cpuTimes(): { idle: number; total: number } {
  let idle = 0;
  let total = 0;
  for (const c of cpus()) {
    idle += c.times.idle;
    total += c.times.idle + c.times.user + c.times.nice + c.times.sys + c.times.irq;
  }
  return { idle, total };
}

function windowsTopProcesses(windowMs: number): { name: string; cpuPercent: number }[] {
  const seconds = Math.max(1, Math.round(windowMs / 1000));
  const rows = powershellJson(`
    $a = Get-Process | Select-Object Id,ProcessName,CPU
    Start-Sleep -Seconds ${seconds}
    $b = Get-Process | Select-Object Id,ProcessName,CPU
    $prev = @{}; foreach ($p in $a) { $prev[$p.Id] = $p.CPU }
    $sum = @{}
    foreach ($p in $b) {
      if ($null -eq $p.CPU -or -not $prev.ContainsKey($p.Id) -or $null -eq $prev[$p.Id]) { continue }
      $d = $p.CPU - $prev[$p.Id]
      if ($sum.ContainsKey($p.ProcessName)) { $sum[$p.ProcessName] += $d } else { $sum[$p.ProcessName] = $d }
    }
    $sum.GetEnumerator() | Sort-Object Value -Descending | Select-Object -First 6 | ForEach-Object { [pscustomobject]@{ name = $_.Key; cpu = $_.Value } }
  `) as { name: string; cpu: number }[] | { name: string; cpu: number } | null;
  const threads = cpus().length;
  return asArray(rows).map((r) => ({
    name: r.name,
    cpuPercent: Math.round(((r.cpu / seconds) * 100) / threads),
  }));
}

/**
 * CPU use of the whole machine over `windowMs` (and on Windows the busiest processes), to tell
 * whether numbers were measured on a quiet machine.
 */
export async function sampleLoad(windowMs = 3000): Promise<LoadSample> {
  const a = cpuTimes();
  let top: { name: string; cpuPercent: number }[] | undefined;
  if (process.platform === 'win32') {
    try {
      top = windowsTopProcesses(windowMs);
    } catch {
      top = undefined;
    }
  } else {
    await new Promise((r) => setTimeout(r, windowMs));
  }
  const b = cpuTimes();
  const total = b.total - a.total;
  const busy = total > 0 ? 1 - (b.idle - a.idle) / total : 0;
  return {
    cpuPercent: Math.round(busy * 1000) / 10,
    windowMs,
    freeRamGB: Math.round((freemem() / 1024 ** 3) * 10) / 10,
    ...(top ? { topProcesses: top } : {}),
  };
}
