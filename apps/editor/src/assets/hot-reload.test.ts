/**
 * Asset hot reload through the editor (07 § 7.11): the editor controller hands the session's
 * asset-file events to the Assets panel's actions, so a file changed on disk gets new stats and
 * the canvas, thumbnails and Play reload it; the Image tool and the nine-slice preview see the
 * new size.
 */
import { afterEach, describe, expect, it } from 'vitest';

import { MemoryPlatform } from '../platform/memory';
import { SAMPLE_PROJECT_FILES, SAMPLE_PROJECT_ROOT } from '../platform/sample-project';
import { ProjectSession } from '../project/session';
import { EditorController } from '../shell/editor-controller';
import { modelApi } from '../shell/model-commands';
import { useEditor } from '../state/editor-store';
import { assetFileVersion } from './asset-files';

const ROOT = SAMPLE_PROJECT_ROOT;
const wait = (ms = 0) => new Promise((r) => setTimeout(r, ms));

function png(width: number, height: number): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const dv = new DataView(b.buffer);
  dv.setUint32(16, width);
  dv.setUint32(20, height);
  return b;
}

let controller: EditorController | null = null;

afterEach(() => {
  controller?.dispose();
  controller = null;
  useEditor.setState({ session: null });
});

describe('07.11 hot reload in the editor', () => {
  it('reloads an asset file changed on disk within a second', async () => {
    const platform = new MemoryPlatform({
      files: SAMPLE_PROJECT_FILES,
      pickFilesResult: ['/in/logo.png'],
    });
    await platform.fs.writeBinaryAtomic('/in/logo.png', png(64, 32));
    const { session } = await ProjectSession.open(platform, ROOT, modelApi, {
      autosaveIntervalMs: null,
    });
    useEditor.getState().setSession(session);
    controller = new EditorController(session, () => {});
    const [id] = await controller.importAssets();
    expect(controller.imagePreview(id!)).toMatchObject({ width: 64, height: 32 });
    const started = Date.now();
    await platform.fs.writeBinaryAtomic(`${ROOT}/assets/images/logo.png`, png(200, 100));
    // The watcher coalesces events for 200 ms.
    for (let i = 0; i < 20 && controller.imagePreview(id!)?.width !== 200; i++) await wait(50);
    expect(Date.now() - started).toBeLessThan(1000);
    expect(controller.imagePreview(id!)).toMatchObject({ width: 200, height: 100 });
    expect(assetFileVersion(id!)).toBe(1);
    expect(useEditor.getState().toasts.map((t) => t.text)).toContain(
      'Reloaded logo.png (changed on disk)',
    );
  });
});
