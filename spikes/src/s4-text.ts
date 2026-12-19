/**
 * Spike 4: dynamic text cost (09 § 9.4 "Text"; goal: a 4-digit update costs ≤ 0.2 ms per frame).
 *
 * Compares Pixi `Text` (canvas rasterization + texture upload per change) with `BitmapText`
 * (glyph atlas built once; a change only rebuilds quads). Values never repeat, so caches don't
 * help (worst case).
 */
import {
  Application,
  Graphics,
  BitmapFont,
  BitmapFontManager,
  BitmapText,
  CanvasTextMetrics,
  Container,
  Text,
  TextStyle,
  type WebGLRenderer as PixiWebGLRenderer,
} from 'pixi.js';

import { log, r3, runSpike, stats, syncGpu, timeFrames } from './common/bench';

const W = 1280;
const H = 720;
const READOUTS = 20;
const FRAMES = 300;
const WARMUP = 30;
const FONT = 'Arial, Helvetica, sans-serif';

type Kind = 'canvasText' | 'bitmapText';

const value = (i: number, j: number) => String(1000 + ((i * 7919 + j * 104729) % 9000));

function makeReadouts(kind: Kind): Container {
  const c = new Container();
  for (let j = 0; j < READOUTS; j++) {
    const t =
      kind === 'canvasText'
        ? new Text({ text: value(0, j), style: { fontFamily: FONT, fontSize: 96, fill: 0xffffff } })
        : new BitmapText({ text: value(0, j), style: { fontFamily: 'Readout', fontSize: 96 } });
    t.position.set(20 + (j % 5) * 250, 20 + Math.floor(j / 5) * 170);
    c.addChild(t);
  }
  return c;
}

async function main(): Promise<Record<string, unknown>> {
  const app = new Application();
  await app.init({
    width: W,
    height: H,
    preference: 'webgl',
    backgroundColor: 0x0b0e13,
    autoStart: false,
  });
  document.body.prepend(app.canvas);
  const pixi = app.renderer as PixiWebGLRenderer;
  const gl = pixi.gl;

  const t0 = performance.now();
  BitmapFont.install({
    name: 'Readout',
    style: { fontFamily: FONT, fontSize: 96, fill: 0xffffff },
    chars: [['0', '9'], ' .,:-%/kmhKMH'],
    resolution: 1,
  });
  const atlasInstallMs = r3(performance.now() - t0);

  const results: Record<string, unknown> = { atlasInstallMs };
  for (const kind of ['canvasText', 'bitmapText'] as const) {
    log(`${kind}…`);
    const readouts = makeReadouts(kind);
    app.stage.addChild(readouts);
    const items = readouts.children as (Text | BitmapText)[];

    const baseline = await timeFrames(FRAMES, WARMUP, () => {
      pixi.render({ container: app.stage });
      syncGpu(gl);
    });
    const one = await timeFrames(FRAMES, WARMUP, (i) => {
      items[0]!.text = value(i + 1, 0);
      pixi.render({ container: app.stage });
      syncGpu(gl);
    });
    const all = await timeFrames(FRAMES, WARMUP, (i) => {
      for (let j = 0; j < items.length; j++) items[j]!.text = value(i + 1, j);
      pixi.render({ container: app.stage });
      syncGpu(gl);
    });
    // CPU-only: what the main thread pays per frame when the GPU keeps up (no sync).
    const allCpu = await timeFrames(FRAMES, WARMUP, (i) => {
      for (let j = 0; j < items.length; j++) items[j]!.text = value(i + 7, j);
      pixi.render({ container: app.stage });
    });
    syncGpu(gl);
    const baselineCpu = await timeFrames(FRAMES, WARMUP, () => {
      pixi.render({ container: app.stage });
    });
    syncGpu(gl);

    const b = stats(baseline).p50;
    results[kind] = {
      baseline: stats(baseline),
      oneChanging: stats(one),
      allChanging: stats(all),
      costPerUpdateOneMs: r3(stats(one).p50 - b),
      costPerUpdateAllMs: r3((stats(all).p50 - b) / READOUTS),
      cpuOnlyPerUpdateMs: r3((stats(allCpu).p50 - stats(baselineCpu).p50) / READOUTS),
    };
    log(
      `   per update: one ${r3(stats(one).p50 - b)} ms, 20 at once ${r3((stats(all).p50 - b) / READOUTS)} ms each`,
    );
    app.stage.removeChild(readouts);
    readouts.destroy({ children: true });
  }

  // One changing readout inside a large static scene: does a text change make Pixi rebuild the
  // whole stage's batches, and does isolating the readout in its own render group prevent it?
  log('large scene…');
  const statics = new Container();
  for (let i = 0; i < 1000; i++) {
    statics.addChild(
      new Graphics()
        .roundRect((i * 37) % (W - 60), (i * 53) % (H - 40), 60, 40, 8)
        .fill({ color: (i * 2654435761) & 0xffffff }),
    );
  }
  app.stage.addChild(statics);
  const largeScene: Record<string, unknown> = {};
  for (const isolated of [false, true]) {
    const holder = new Container({ isRenderGroup: isolated });
    const readout = new BitmapText({
      text: value(0, 0),
      style: { fontFamily: 'Readout', fontSize: 96 },
    });
    readout.position.set(600, 300);
    holder.addChild(readout);
    app.stage.addChild(holder);
    const base = await timeFrames(FRAMES, WARMUP, () => {
      pixi.render({ container: app.stage });
      syncGpu(gl);
    });
    const changing = await timeFrames(FRAMES, WARMUP, (i) => {
      readout.text = value(i + 1, 0);
      pixi.render({ container: app.stage });
      syncGpu(gl);
    });
    largeScene[isolated ? 'ownRenderGroup' : 'sameRenderGroup'] = {
      baseline: stats(base),
      changing: stats(changing),
      costPerUpdateMs: r3(stats(changing).p50 - stats(base).p50),
    };
    app.stage.removeChild(holder);
    holder.destroy({ children: true });
  }
  results.largeScene1000Statics = largeScene;
  app.stage.removeChild(statics);

  // Measuring text, which runtime-core's layout calls through RenderBackend.measureText.
  const style = new TextStyle({ fontFamily: FONT, fontSize: 24 });
  const bitmapStyle = new TextStyle({ fontFamily: 'Readout', fontSize: 24 });
  const N = 2000;
  let t = performance.now();
  for (let i = 0; i < N; i++) CanvasTextMetrics.measureText(`Track title ${i}`, style);
  const canvasMeasureUs = r3(((performance.now() - t) / N) * 1000);
  t = performance.now();
  for (let i = 0; i < N; i++) BitmapFontManager.measureText(`${i}`, bitmapStyle);
  const bitmapMeasureUs = r3(((performance.now() - t) / N) * 1000);

  const bt = results.bitmapText as { costPerUpdateOneMs: number; costPerUpdateAllMs: number };
  const iso = (largeScene.ownRenderGroup as { costPerUpdateMs: number }).costPerUpdateMs;
  const ct = results.canvasText as { costPerUpdateOneMs: number; costPerUpdateAllMs: number };
  return {
    ...results,
    measureText: { canvasPerCallUs: canvasMeasureUs, bitmapPerCallUs: bitmapMeasureUs },
    goalMsPerUpdate: 0.2,
    bitmapMeetsGoal: Math.max(bt.costPerUpdateOneMs, bt.costPerUpdateAllMs) <= 0.2,
    bitmapIsolatedMeetsGoal: iso <= 0.2,
    canvasMeetsGoal: Math.max(ct.costPerUpdateOneMs, ct.costPerUpdateAllMs) <= 0.2,
    note: 'Times are CPU+GPU (readPixels sync) unless named cpuOnly. 96 px glyphs, 20 readouts, values never repeat.',
  };
}

runSpike('s4-text', main);
