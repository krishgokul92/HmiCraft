/**
 * Sizes of built artifacts (09 § 9.6 "Install size ≤ 80 MB per platform"): installers when they
 * were built, otherwise the desktop executable and the editor's web bundle as stand-ins.
 * Nothing is built here.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { gzipSync } from 'node:zlib';

import { MB } from './processes.ts';
import type { Measurement } from './results.ts';
import { measurement } from './results.ts';

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

const mb = (bytes: number): number => Math.round((bytes / MB) * 10) / 10;

/** Desktop executables, newest build first: release before debug. */
export function findDesktopExe(
  srcTauri: string,
  targetDir?: string,
): { path: string; profile: string } | null {
  const exe = process.platform === 'win32' ? 'hmicraft-editor.exe' : 'hmicraft-editor';
  const roots = [targetDir, join(srcTauri, 'target')].filter((d): d is string => !!d);
  for (const root of roots)
    for (const profile of ['release', 'debug']) {
      const path = join(root, profile, exe);
      if (existsSync(path)) return { path, profile };
    }
  return null;
}

/** Installers under `target/release/bundle` (NSIS, MSI, DMG, AppImage, deb). */
function installers(srcTauri: string, targetDir?: string): string[] {
  const roots = [targetDir, join(srcTauri, 'target')].filter((d): d is string => !!d);
  const out: string[] = [];
  for (const root of roots) {
    const bundle = join(root, 'release', 'bundle');
    if (!existsSync(bundle)) continue;
    for (const f of walk(bundle))
      if (/\.(exe|msi|dmg|AppImage|deb)$/i.test(f) && !/[\\/]bin[\\/]/.test(f)) out.push(f);
  }
  return out;
}

export function sizeMeasurements(opts: {
  dist: string;
  srcTauri: string;
  targetDir?: string;
  desktopExe?: string | null;
}): Measurement[] {
  const out: Measurement[] = [];
  const found = installers(opts.srcTauri, opts.targetDir);
  const exe = opts.desktopExe
    ? {
        path: opts.desktopExe,
        profile: /[\\/]release[\\/]/.test(opts.desktopExe) ? 'release' : 'debug',
      }
    : findDesktopExe(opts.srcTauri, opts.targetDir);
  if (found.length > 0) {
    for (const f of found) {
      out.push(
        measurement({
          row: 'Install size',
          id: `install.${extname(f).slice(1).toLowerCase()}`,
          label: `Installer ${f.split(/[\\/]/).pop()}`,
          env: 'files',
          value: mb(statSync(f).size),
          unit: 'MB',
          target: { op: '<=', value: 80 },
          method: 'Size of the installer file the Tauri bundler wrote (target/release/bundle).',
          details: { path: f },
        }),
      );
    }
  } else {
    out.push(
      measurement({
        row: 'Install size',
        id: 'install.size',
        label: 'Installer size',
        env: 'files',
        value: exe && exe.profile === 'release' ? mb(statSync(exe.path).size) : null,
        unit: 'MB',
        target: { op: '<=', value: 80 },
        pass: null,
        method:
          "No installer was built (NSIS/WiX need a download the user approves; `tauri build`). Stand-in: the release executable, which embeds the editor's web bundle; the installer adds compression and the WebView2 bootstrapper.",
        ...(exe ? { details: { exe: exe.path, profile: exe.profile } } : {}),
        error:
          exe && exe.profile === 'release'
            ? 'stand-in: release executable, no installer'
            : 'no installer and no release build',
      }),
    );
  }
  if (exe) {
    out.push(
      measurement({
        row: 'Extra',
        id: `size.exe.${exe.profile}`,
        label: `Desktop executable (${exe.profile} build)`,
        env: 'files',
        value: mb(statSync(exe.path).size),
        unit: 'MB',
        method:
          exe.profile === 'release'
            ? 'File size of the release executable (embeds the editor bundle).'
            : 'File size of the debug executable: unoptimized, with debug info; not what ships.',
        details: { path: exe.path, modified: statSync(exe.path).mtime.toISOString() },
      }),
    );
  }
  if (existsSync(opts.dist)) {
    const files = walk(opts.dist);
    const shipped = files.filter((f) => !f.endsWith('.map'));
    const bytes = shipped.reduce((a, f) => a + statSync(f).size, 0);
    const code = shipped.filter((f) => /\.(js|css|html)$/.test(f));
    const gz = code.reduce((a, f) => a + gzipSync(readFileSync(f)).length, 0);
    const newest = Math.max(...files.map((f) => statSync(f).mtimeMs));
    out.push(
      measurement({
        row: 'Extra',
        id: 'size.webBundle',
        label: 'Editor web bundle (apps/editor/dist, without source maps)',
        env: 'files',
        value: mb(bytes),
        unit: 'MB',
        method: 'Sum of the built files without *.map; gzip size of the JS/CSS/HTML for reference.',
        details: {
          files: shipped.length,
          codeMB: mb(code.reduce((a, f) => a + statSync(f).size, 0)),
          codeGzipMB: mb(gz),
          sourceMapsMB: mb(
            files.filter((f) => f.endsWith('.map')).reduce((a, f) => a + statSync(f).size, 0),
          ),
          built: new Date(newest).toISOString(),
        },
      }),
    );
  }
  return out;
}
