/**
 * The golden demo (10 § 10.2), the bundled sample: its documents are bundled as text and its
 * binary assets as files served with the editor. The plain-browser build preloads the documents
 * into the in-memory platform; "Open sample" copies what is missing into the sample folder
 * (`project/sample.ts`), which in the desktop app is in its app-data folder.
 */
const files = import.meta.glob(
  ['../../../../samples/drive-demo/**/*.json', '!../../../../samples/drive-demo/.hmicraft/**'],
  {
    query: '?raw',
    import: 'default',
    eager: true,
  },
) as Record<string, string>;

export const DRIVE_DEMO_ROOT = '/samples/DriveDemo';

/** Absolute in-memory path → file text. */
export const DRIVE_DEMO_FILES: Record<string, string> = Object.fromEntries(
  Object.entries(files).map(([path, text]) => [
    `${DRIVE_DEMO_ROOT}/${path.slice(path.indexOf('samples/drive-demo/') + 'samples/drive-demo/'.length)}`,
    text,
  ]),
);

/** The demo's binary assets (3D model, environment) as URLs served with the editor. */
const binaries = import.meta.glob(
  '../../../../samples/drive-demo/assets/**/*.{glb,hdr,png,jpg,jpeg,webp,csv}',
  {
    query: '?url',
    import: 'default',
    eager: true,
  },
) as Record<string, string>;

const binaryRel = (path: string): string =>
  path.slice(path.indexOf('samples/drive-demo/') + 'samples/drive-demo/'.length);

/** The demo's binary assets, relative to the project folder (fonts excluded, see below). */
export const DRIVE_DEMO_BINARY_PATHS: readonly string[] = Object.keys(binaries).map(binaryRel);

/**
 * Copies the demo's binary assets into the sample folder (fonts come from `installStdFont`),
 * except those `skip` names. Best effort: a file that fails to load leaves its asset missing,
 * which the editor reports like any missing asset.
 */
export async function installDriveDemoBinaries(
  write: (relPath: string, bytes: Uint8Array) => Promise<void>,
  skip: (relPath: string) => boolean = () => false,
): Promise<number> {
  let count = 0;
  for (const [path, url] of Object.entries(binaries)) {
    const rel = binaryRel(path);
    if (skip(rel)) continue;
    try {
      const res = await fetch(url);
      if (!res.ok) continue;
      await write(rel, new Uint8Array(await res.arrayBuffer()));
      count++;
    } catch {
      // Reported as a missing asset when the project opens.
    }
  }
  return count;
}
