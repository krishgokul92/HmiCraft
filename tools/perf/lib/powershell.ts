/** Runs a Windows PowerShell script (passed encoded, so quotes survive) and returns its stdout. */
import { execFileSync } from 'node:child_process';

export function powershell(script: string, timeoutMs = 120_000): string {
  return execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-EncodedCommand',
      Buffer.from(`$ProgressPreference = 'SilentlyContinue'\n${script}`, 'utf16le').toString(
        'base64',
      ),
    ],
    {
      encoding: 'utf8',
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    },
  );
}

/** Runs a script whose output is piped to `ConvertTo-Json`, and parses it. */
export function powershellJson(script: string, timeoutMs = 120_000): unknown {
  const text = powershell(`${script.trim()} | ConvertTo-Json -Depth 4 -Compress`, timeoutMs).trim();
  return text === '' ? null : (JSON.parse(text) as unknown);
}
