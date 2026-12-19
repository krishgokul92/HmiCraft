/**
 * The picture of a project on the start page (07 § 7.2): its start screen on the active device,
 * written to `.hmicraft/thumbnail.png` (git-ignored, per user) when the project was opened and has
 * none or an old one, and after every save. Drawn off screen while nothing else runs; a failure
 * only means the card shows a drawing of the device instead.
 */
import { drawThumbnail, type RenderHost } from '../agent/render';
import { joinPath } from '../platform/paths';
import { usePlay } from '../state/play-store';
import type { ProjectSession } from './session';

export const THUMBNAIL_PATH = '.hmicraft/thumbnail.png';
/** Longest side, px: a card is about 420 px wide, twice that on a dense display. */
const MAX_SIDE = 720;
/** After opening, the project's own first drawing comes first. */
const OPEN_DELAY_MS = 4_000;
const SAVE_DELAY_MS = 1_500;
const FINISH_MS = 4_000;

/** Waits until the page has nothing to do. */
const idle = (): Promise<void> =>
  new Promise((resolve) => {
    if (typeof requestIdleCallback === 'function')
      requestIdleCallback(() => resolve(), { timeout: 5_000 });
    else setTimeout(resolve, 200);
  });

/** Nothing on it yet, like the first screen of a new project: a drawing says more. */
export function isPlain(pixels: Uint8ClampedArray): boolean {
  const low = [255, 255, 255];
  const high = [0, 0, 0];
  for (let i = 0; i < pixels.length; i += 4)
    for (let c = 0; c < 3; c++) {
      const v = pixels[i + c]!;
      if (v < low[c]!) low[c] = v;
      if (v > high[c]!) high[c] = v;
    }
  return high.every((h, c) => h - low[c]! <= 8);
}

export class ThumbnailWriter {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  private running: Promise<void> | null = null;
  /** The last save has no picture yet. */
  private afterSave = false;

  constructor(
    private readonly session: ProjectSession,
    private readonly host: RenderHost,
    private readonly startDocId: () => string | null,
    private readonly draw: typeof drawThumbnail = drawThumbnail,
  ) {}

  /** The project is open: draws a thumbnail if there is none, or files changed since. */
  opened(): void {
    this.schedule(OPEN_DELAY_MS, async () => {
      if (await this.isStale()) await this.write();
    });
  }

  saved(): void {
    this.afterSave = true;
    this.schedule(SAVE_DELAY_MS, () => this.write());
  }

  /** Before the project closes: draws what a save asked for, but never keeps the user long. */
  async finish(): Promise<void> {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    const last = this.running ?? (this.afterSave ? this.run(() => this.write()) : null);
    if (last !== null) await Promise.race([last, new Promise((r) => setTimeout(r, FINISH_MS))]);
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer !== null) clearTimeout(this.timer);
  }

  private schedule(delay: number, job: () => Promise<void>): void {
    if (this.disposed) return;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      // One at a time, and never during a Play run: it needs the machine.
      if (this.running !== null || usePlay.getState().status !== 'stopped') {
        this.schedule(delay, job);
        return;
      }
      void this.run(() => idle().then(() => (this.disposed ? undefined : job())));
    }, delay);
  }

  private run(job: () => Promise<void>): Promise<void> {
    this.running = job()
      .catch((e: unknown) => console.warn('No project thumbnail', e))
      .finally(() => {
        this.running = null;
      });
    return this.running;
  }

  private async isStale(): Promise<boolean> {
    const { platform, root } = this.session;
    const files = await platform.fs.list(root, { recursive: true });
    const own = joinPath(root, THUMBNAIL_PATH);
    const drawn = files.find((f) => f.path === own)?.mtimeMs;
    const internal = joinPath(root, '.hmicraft');
    return (
      drawn === undefined ||
      files.some((f) => !f.isDir && !f.path.startsWith(`${internal}/`) && f.mtimeMs > drawn)
    );
  }

  private async write(): Promise<void> {
    this.afterSave = false;
    const docId = this.startDocId();
    if (docId === null || this.disposed) return;
    const canvas = await this.draw(this.host, { docId }, MAX_SIDE);
    const { platform, root } = this.session;
    const pixels = canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height).data;
    if (pixels !== undefined && isPlain(pixels)) {
      const own = joinPath(root, THUMBNAIL_PATH);
      const internal = await platform.fs
        .list(joinPath(root, '.hmicraft'), { recursive: false })
        .catch(() => []);
      if (internal.some((f) => f.path === own)) await platform.fs.trash(own);
      return;
    }
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
    if (blob === null || this.disposed) return;
    await platform.fs.writeBinaryAtomic(
      joinPath(root, THUMBNAIL_PATH),
      new Uint8Array(await blob.arrayBuffer()),
    );
  }
}
