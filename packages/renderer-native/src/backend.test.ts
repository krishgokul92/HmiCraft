/**
 * WebGL contexts of the drawing (09 § 9.4). A page has room for 16; a canvas that is only dropped
 * keeps its place until the garbage collector finds it, and for the next one the browser takes the
 * oldest context away, also from a canvas on screen. So a backend gives its own back at once.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const engine = vi.hoisted(() => ({
  create: vi.fn(),
  stop: vi.fn(),
  font: vi.fn(async () => {}),
  order: [] as string[],
}));

vi.mock('./engine', () => ({ Engine: { create: engine.create } }));
vi.mock('./assets', () => ({
  AssetLoader: class {
    defaultFont = engine.font;
    dispose(): void {}
  },
}));

import { NativeBackend } from './backend';

/** A canvas whose WebGL context counts how often it was given back. */
function canvasWithContext() {
  const loseContext = vi.fn(() => engine.order.push('context given back'));
  return {
    loseContext,
    canvas: {
      width: 0,
      height: 0,
      style: {},
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      remove: vi.fn(),
      getContext: (kind: string) =>
        kind === 'webgl2'
          ? {
              getExtension: (name: string) =>
                name === 'WEBGL_lose_context' ? { loseContext } : null,
            }
          : null,
    } as unknown as HTMLCanvasElement,
  };
}

const FILES = { wasm: 'engine.wasm', font: 'font.woff2' };
const SIZE = { width: 320, height: 180, resolution: 1, files: FILES };

beforeEach(() => {
  engine.order.length = 0;
  engine.stop.mockImplementation(() => engine.order.push('engine stopped'));
  engine.create.mockImplementation(async () => ({
    missingImages: () => {},
    pasteboard: () => {},
    stop: engine.stop,
  }));
  engine.font.mockImplementation(async () => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("a backend's WebGL context", () => {
  it('is given back when the backend goes, after the engine freed its things', async () => {
    const own = canvasWithContext();
    vi.stubGlobal('document', { createElement: () => own.canvas });
    const backend = await NativeBackend.create(SIZE);
    expect(own.loseContext).not.toHaveBeenCalled();
    backend.dispose();
    backend.dispose();
    expect(engine.order).toEqual(['engine stopped', 'context given back']);
  });

  it('stays on a canvas of the page, which may be drawn on again', async () => {
    const page = canvasWithContext();
    const backend = await NativeBackend.create({ ...SIZE, canvas: page.canvas });
    backend.dispose();
    expect(engine.stop).toHaveBeenCalledTimes(1);
    expect(page.loseContext).not.toHaveBeenCalled();
  });

  it('is given back when the engine cannot start or has no font', async () => {
    const own = canvasWithContext();
    vi.stubGlobal('document', { createElement: () => own.canvas });
    engine.create.mockRejectedValueOnce(new Error('no WebGL 2'));
    await expect(NativeBackend.create(SIZE)).rejects.toThrow('no WebGL 2');
    expect(own.loseContext).toHaveBeenCalledTimes(1);

    engine.font.mockRejectedValueOnce(new Error('no font'));
    await expect(NativeBackend.create(SIZE)).rejects.toThrow('no font');
    expect(engine.stop).toHaveBeenCalledTimes(1);
    expect(own.loseContext).toHaveBeenCalledTimes(2);
  });
});
