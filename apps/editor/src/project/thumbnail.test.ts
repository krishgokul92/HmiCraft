import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { drawThumbnail, RenderHost } from '../agent/render';
import { MemoryPlatform } from '../platform/memory';
import { usePlay } from '../state/play-store';
import type { ProjectSession } from './session';
import { isPlain, ThumbnailWriter } from './thumbnail';

const ROOT = '/p';
const FILE = '/p/.hmicraft/thumbnail.png';

/** A canvas with these two gray levels on it. */
const canvas = (a: number, b: number) =>
  ({
    width: 2,
    height: 1,
    getContext: () => ({
      getImageData: () => ({ data: new Uint8ClampedArray([a, a, a, 255, b, b, b, 255]) }),
    }),
    toBlob: (cb: (b: Blob) => void) =>
      cb({ arrayBuffer: () => Promise.resolve(new Uint8Array([7, 7]).buffer) } as unknown as Blob),
  }) as unknown as HTMLCanvasElement;

function setup(picture = canvas(0, 200)) {
  let now = 100;
  const platform = new MemoryPlatform({
    files: { '/p/project.hmc.json': '{}' },
    now: () => (now += 10),
  });
  const draw = vi.fn<typeof drawThumbnail>(() => Promise.resolve(picture));
  const writer = new ThumbnailWriter(
    { platform, root: ROOT } as unknown as ProjectSession,
    {} as RenderHost,
    () => 'scr_home',
    draw,
  );
  const has = () =>
    platform.fs.readBinary(FILE).then(
      () => true,
      () => false,
    );
  return { platform, draw, writer, has };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  usePlay.setState({ status: 'stopped' });
});

describe('07.2 project thumbnails', () => {
  it('draws one when a project has none, and again only after a change', async () => {
    const { platform, draw, writer, has } = setup();
    writer.opened();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(draw).toHaveBeenCalledTimes(1);
    expect(await has()).toBe(true);

    writer.opened();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(draw).toHaveBeenCalledTimes(1);

    await platform.fs.writeTextAtomic('/p/screens/a.screen.json', '{}');
    writer.opened();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(draw).toHaveBeenCalledTimes(2);
  });

  it('waits for the end of a Play run', async () => {
    const { draw, writer } = setup();
    usePlay.setState({ status: 'running' });
    writer.saved();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(draw).not.toHaveBeenCalled();
    usePlay.setState({ status: 'stopped' });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(draw).toHaveBeenCalledTimes(1);
  });

  it('draws what a save asked for before the project closes', async () => {
    const { draw, writer, has } = setup();
    await writer.finish();
    expect(draw).not.toHaveBeenCalled();
    writer.saved();
    await writer.finish();
    expect(await has()).toBe(true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(draw).toHaveBeenCalledTimes(1);
  });

  it('keeps no picture of an empty screen', async () => {
    const { platform, writer, has } = setup(canvas(12, 14));
    await platform.fs.writeBinaryAtomic(FILE, new Uint8Array([1]));
    writer.saved();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await has()).toBe(false);
    expect(isPlain(new Uint8ClampedArray([0, 0, 0, 255, 0, 90, 0, 255]))).toBe(false);
  });

  it('is quiet when it cannot draw', async () => {
    const { draw, writer, has } = setup();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    draw.mockRejectedValue(new Error('no WebGL'));
    writer.saved();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await has()).toBe(false);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
