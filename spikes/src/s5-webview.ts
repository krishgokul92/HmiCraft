/**
 * Spike 5: WebGL2 performance inside each platform's webview (WebView2, WKWebView, WebKitGTK).
 *
 * A golden-demo-sized load at 1920×1080: ~1,500 static shapes, 200 animated shapes, 2 arc gauges
 * redrawn every frame, 20 changing readouts (glyph atlas, own render group) and one 960×540
 * shared-context 3D viewport with the spike-3 car. Reports:
 *  - frameCost: CPU+GPU per frame (GPU-synced; valid even in a background page),
 *  - cpuOnly: main-thread cost per frame without GPU sync,
 *  - raf: real frame rate over 10 s (valid only when the window is visible and focused).
 *
 * Run inside the Tauri webview (see spikes/reports/S5-webview.md) and in plain browsers.
 */
import {
  Application,
  BitmapFont,
  BitmapText,
  Container,
  Graphics,
  type WebGLRenderer as PixiWebGLRenderer,
} from 'pixi.js';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';

import { log, nextFrame, r3, runSpike, stats, syncGpu, timeFrames } from './common/bench';
import {
  createSharedThreeRenderer,
  renderSharedViewports,
  SharedViewport,
} from './common/viewport3d';

const W = 1920;
const H = 1080;

async function buildViewport(pixi: PixiWebGLRenderer, three: THREE.WebGLRenderer) {
  const scene = new THREE.Scene();
  three.resetState();
  const pmrem = new THREE.PMREMGenerator(three);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
  scene.background = new THREE.Color(0x202124);
  let model = 'car.glb';
  try {
    const ktx2 = new KTX2Loader().setTranscoderPath('/basis/').detectSupport(three);
    const gltf = await new GLTFLoader().setKTX2Loader(ktx2).loadAsync('/generated/car.glb');
    scene.add(gltf.scene);
  } catch {
    model = 'torus knot (run `pnpm --filter @hmicraft/spikes assets` for the car)';
    scene.add(
      new THREE.Mesh(
        new THREE.TorusKnotGeometry(1, 0.35, 512, 64),
        new THREE.MeshStandardMaterial({ color: 0xb01e23, metalness: 0.6, roughness: 0.3 }),
      ),
    );
  }
  scene.add(new THREE.DirectionalLight(0xffffff, 2.5));
  const camera = new THREE.PerspectiveCamera(35, 16 / 9, 0.1, 100);
  pixi.resetState();
  const vp = new SharedViewport(pixi, three, scene, camera, 960, 540);
  vp.sprite.position.set(W - 960 - 40, 160);
  return { vp, camera, model };
}

async function main(): Promise<Record<string, unknown>> {
  const app = new Application();
  await app.init({
    width: W,
    height: H,
    preference: 'webgl',
    antialias: true,
    backgroundColor: 0x0b0e13,
    autoStart: false,
  });
  app.canvas.style.width = '100%';
  document.body.prepend(app.canvas);
  const pixi = app.renderer as PixiWebGLRenderer;
  const gl = pixi.gl;
  const three = createSharedThreeRenderer(pixi);
  three.toneMapping = THREE.ACESFilmicToneMapping;

  // Static dashboard chrome.
  const statics = new Container();
  for (let i = 0; i < 1500; i++) {
    const g = new Graphics();
    const x = (i % 50) * 38 + 10;
    const y = Math.floor(i / 50) * 34 + 20;
    if (i % 3 === 0) g.circle(x + 15, y + 15, 12).fill({ color: 0x1b2230 });
    else
      g.roundRect(x, y, 32, 28, 6).fill({ color: 0x151b24 }).stroke({ color: 0x232c3a, width: 1 });
    statics.addChild(g);
  }
  // Animated shapes (transform/alpha only, like most state transitions).
  const animated = new Container();
  for (let i = 0; i < 200; i++) {
    const g = new Graphics().roundRect(-20, -12, 40, 24, 6).fill({ color: 0x3d8bff });
    g.position.set(60 + (i % 20) * 44, 700 + Math.floor(i / 20) * 34);
    animated.addChild(g);
  }
  // Gauges: arcs whose end angle is animated (geometry rebuilt every frame).
  const gauges = [new Graphics(), new Graphics()];
  gauges[0]!.position.set(300, 380);
  gauges[1]!.position.set(720, 380);
  const drawGauge = (g: Graphics, t: number) => {
    const start = (-225 * Math.PI) / 180;
    const end = start + ((270 * Math.PI) / 180) * (0.5 + 0.5 * Math.sin(t));
    g.clear()
      .arc(0, 0, 170, start, start + (270 * Math.PI) / 180)
      .stroke({ color: 0x222a35, width: 18, cap: 'round' })
      .arc(0, 0, 170, start, end)
      .stroke({ color: 0x3d8bff, width: 18, cap: 'round' });
  };
  // Readouts: glyph atlas, isolated in their own render group (spike 4).
  BitmapFont.install({
    name: 'Readout',
    style: { fontFamily: 'Arial, Helvetica, sans-serif', fontSize: 64, fill: 0xffffff },
    chars: [['0', '9'], ' .,:-%/kmh'],
  });
  const readouts = new Container({ isRenderGroup: true });
  const texts: BitmapText[] = [];
  for (let j = 0; j < 20; j++) {
    const t = new BitmapText({ text: '0000', style: { fontFamily: 'Readout', fontSize: 48 } });
    t.position.set(40 + (j % 10) * 180, 1000 - Math.floor(j / 10) * 70);
    texts.push(t);
    readouts.addChild(t);
  }

  log('Loading 3D viewport…');
  const { vp, camera, model } = await buildViewport(pixi, three);
  app.stage.addChild(statics, animated, ...gauges, vp.sprite, readouts);

  // Switches for the ablation runs below.
  const on = { animated: true, gauges: true, texts: true, viewport: true };
  const step = (i: number) => {
    const t = i / 60;
    for (let k = 0; on.animated && k < animated.children.length; k++) {
      const c = animated.children[k]!;
      c.rotation = t + k * 0.1;
      c.alpha = 0.5 + 0.5 * Math.sin(t * 2 + k);
    }
    if (on.gauges) {
      drawGauge(gauges[0]!, t);
      drawGauge(gauges[1]!, t * 1.3);
    }
    for (let j = 0; on.texts && j < texts.length; j++) {
      texts[j]!.text = String(Math.floor(1000 + 8999 * (0.5 + 0.5 * Math.sin(t + j))));
    }
    if (on.viewport) {
      camera.position.set(Math.cos(t * 0.3) * 9, 2.2, Math.sin(t * 0.3) * 9);
      camera.lookAt(0, 0.7, 0);
      renderSharedViewports(three, pixi, [vp]);
    }
    pixi.render({ container: app.stage });
  };
  const measure = async (frames = 120) =>
    stats(
      await timeFrames(frames, 20, (i) => {
        step(i);
        syncGpu(gl);
      }),
    ).p50;

  log('Frame cost (GPU-synced)…');
  const synced = await timeFrames(240, 30, (i) => {
    step(i);
    syncGpu(gl);
  });
  log('CPU-only cost…');
  const cpu = await timeFrames(240, 30, (i) => step(i));
  syncGpu(gl);

  // Ablations: what each part of the load costs (GPU-synced p50, ms).
  log('Ablations…');
  const ablation: Record<string, number> = { all: await measure() };
  for (const k of ['viewport', 'gauges', 'texts', 'animated'] as const) {
    on[k] = false;
    vp.sprite.visible = on.viewport;
    ablation[`without_${k}`] = await measure();
    on[k] = true;
    vp.sprite.visible = true;
  }
  Object.assign(on, { animated: false, gauges: false, texts: false, viewport: false });
  ablation.nothingChanging_noViewport = await measure();
  // The 3D viewport alone: through the shared-context path, and with no state resets at all.
  const vpOnly = async (reset: boolean) =>
    stats(
      await timeFrames(120, 20, (i) => {
        const t = i / 60;
        camera.position.set(Math.cos(t * 0.3) * 9, 2.2, Math.sin(t * 0.3) * 9);
        camera.lookAt(0, 0.7, 0);
        if (reset) renderSharedViewports(three, pixi, [vp]);
        else vp.render();
        syncGpu(gl);
      }),
    ).p50;
  ablation.viewportOnly_shared = await vpOnly(true);
  ablation.viewportOnly_noStateReset = await vpOnly(false);
  pixi.resetState();
  Object.assign(on, { animated: true, gauges: true, texts: true, viewport: true });
  // Isolate the static chrome in its own render group, so changes elsewhere don't re-batch it.
  statics.enableRenderGroup();
  for (const g of gauges) {
    const holder = new Container({ isRenderGroup: true });
    app.stage.addChildAt(holder, app.stage.getChildIndex(g));
    holder.addChild(g);
  }
  ablation.all_staticsAndGaugesInOwnRenderGroups = await measure();
  const cpuIsolated = await timeFrames(240, 30, (i) => step(i));
  syncGpu(gl);

  // Is rAF running at display rate? A background page throttles it, making the test meaningless.
  const calib: number[] = [];
  let p = await nextFrame();
  for (let c = 0; c < 30; c++) {
    const n = await nextFrame();
    calib.push(n - p);
    p = n;
  }
  const idleRafMs = stats(calib).p50;

  log('Real frame rate for 10 s (keep this window visible)…');
  const intervals: number[] = [];
  const visibleAtStart = document.visibilityState === 'visible';
  let prev = await nextFrame();
  const end = prev + 10_000;
  let i = 0;
  while (prev < end) {
    step(i++);
    const now = await nextFrame();
    intervals.push(now - prev);
    prev = now;
  }
  const raf = stats(intervals);
  const throttled = idleRafMs > 25;

  return {
    webview: '__TAURI_INTERNALS__' in window ? 'tauri' : 'browser',
    canvas: `${W}x${H}`,
    nodes: { statics: 1500, animated: 200, gauges: 2, readouts: 20, viewports3d: 1, model },
    frameCost: stats(synced),
    cpuOnly: stats(cpu),
    ablationFrameCostP50: ablation,
    cpuOnlyWithRenderGroups: stats(cpuIsolated),
    raf: {
      idleRafIntervalMs: idleRafMs,
      ...raf,
      fps: r3(1000 / raf.mean),
      over20msPct: r3((intervals.filter((x) => x > 20).length / intervals.length) * 100),
      visibleAtStart,
      throttled,
      note: throttled ? 'rAF was throttled (background window): ignore these numbers.' : 'ok',
    },
    pass60: !throttled && raf.p95 <= 17.5,
    note: 'Budget: golden demo at 60 fps, p95 frame ≤ 16.7 ms (09 § 9.6).',
  };
}

runSpike('s5-webview', main);
