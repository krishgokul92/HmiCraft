/**
 * Runs the desktop app (Tauri + WebView2) under measurement, on Windows: its own WebView2 user
 * data folder (scratch), WebView2's DevTools port (`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`), and
 * a copy of the executable (so the build's own file stays free for other builds).
 *
 * Projects open from the start page's recent list, as after "Open folder…": the app reopens only
 * folders on that list, so the run writes its scratch folders into a list of its own.
 */
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';

import { Cdp } from '../../golden/lib/browser.ts';

import { powershell } from './powershell.ts';
import { sleep } from './targets-cdp.ts';

/** Canonical Windows path, as the app's `dunce::canonicalize` writes it. */
export function canonical(path: string): string {
  return realpathSync.native(path).replace(/^\\\\\?\\/, '');
}

/**
 * Puts folders on the app's list of recent projects. The run has a list of its own
 * (`HMICRAFT_HOME`, read by src-tauri/src/recents.rs), so the user's is never touched.
 */
export function writeRecentProjects(home: string, folders: readonly string[]): void {
  mkdirSync(home, { recursive: true });
  const now = Date.now();
  const projects = folders.map((f, i) => ({ path: canonical(f), openedAt: now - i }));
  writeFileSync(join(home, 'projects.json'), JSON.stringify({ version: 1, projects }, null, 2));
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const a = srv.address();
      const port = typeof a === 'object' && a !== null ? a.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

export interface DesktopApp {
  proc: ChildProcess;
  pid: number;
  cdp: Cdp;
  /** Epoch ms just before the process was started. */
  spawnedAt: number;
  userDataFolder: string;
  close(): Promise<void>;
}

/** Kills the app and its WebView2 processes. */
function killTree(pid: number): void {
  try {
    execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
  } catch {
    // already gone
  }
}

/** Maximizes the app's main window (the reference display is 1920×1080). */
export function maximizeWindow(pid: number): boolean {
  try {
    const out = powershell(
      `Add-Type -Namespace W -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern bool ShowWindow(System.IntPtr h, int c);'
       $h = (Get-Process -Id ${pid}).MainWindowHandle
       if ($h -ne 0) { [W.U]::ShowWindow($h, 3) | Out-Null; 'ok' } else { 'none' }`,
      60_000,
    );
    return out.includes('ok');
  } catch {
    return false;
  }
}

/** Copies the executable into `workDir` (once) and returns the copy's path. */
export function stageExecutable(exe: string, workDir: string): string {
  mkdirSync(workDir, { recursive: true });
  const copy = join(workDir, exe.split(/[\\/]/).pop() ?? 'hmicraft-editor.exe');
  if (!existsSync(copy)) copyFileSync(exe, copy);
  return copy;
}

/** Starts the app with WebView2's DevTools port open and connects to its browser endpoint. */
export async function launchDesktop(
  exe: string,
  userDataFolder: string,
  home: string,
): Promise<DesktopApp> {
  if (process.platform !== 'win32') throw new Error('The desktop measurements run on Windows only');
  mkdirSync(userDataFolder, { recursive: true });
  const port = await freePort();
  const spawnedAt = Date.now();
  const proc = spawn(exe, [], {
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
      WEBVIEW2_USER_DATA_FOLDER: userDataFolder,
      HMICRAFT_HOME: home,
    },
    stdio: 'ignore',
  });
  const pid = proc.pid;
  if (pid === undefined) throw new Error(`Could not start ${exe}`);
  let exited = false;
  proc.on('exit', () => {
    exited = true;
  });
  let wsUrl: string | null = null;
  for (let i = 0; i < 600 && wsUrl === null; i++) {
    if (exited) throw new Error('The desktop app exited at startup');
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (r.ok)
        wsUrl =
          ((await r.json()) as { webSocketDebuggerUrl?: string }).webSocketDebuggerUrl ?? null;
    } catch {
      // not yet
    }
    if (wsUrl === null) await sleep(50);
  }
  if (wsUrl === null) {
    killTree(pid);
    throw new Error('WebView2 did not open its DevTools port');
  }
  const cdp = await Cdp.connect(wsUrl);
  return {
    proc,
    pid,
    cdp,
    spawnedAt,
    userDataFolder,
    close: async () => {
      cdp.close();
      killTree(pid);
      for (let i = 0; i < 100 && !exited; i++) await sleep(50);
      await sleep(500);
    },
  };
}

/** Deletes a folder, retrying while Windows still holds files (WebView2 shutting down). */
export async function removeDir(dir: string): Promise<boolean> {
  for (let i = 0; i < 120; i++) {
    try {
      rmSync(dir, { recursive: true, force: true });
      if (!existsSync(dir)) return true;
    } catch {
      // retry
    }
    await sleep(250);
  }
  return false;
}
