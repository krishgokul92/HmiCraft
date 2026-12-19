/**
 * Spike 1: PixiJS + three.js on one WebGL2 context (09 § 9.4).
 *
 * Questions:
 *  1. Layering: is a 3D viewport drawn in normal 2D paint order (2D below and above it)?
 *  2. State leaks: does either library disturb the other's output?
 *  3. Cost: integration overhead per viewport (goal ≤ 1 ms), versus fallback A.
 */
import { Application, Container, Graphics, type WebGLRenderer as PixiWebGLRenderer } from 'pixi.js';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

import { log, r3, runSpike, stats, syncGpu, timeFrames } from './common/bench';
import {
  createSharedThreeRenderer,
  OffscreenViewport,
  renderSharedViewports,
  SharedViewport,
  type Viewport,
} from './common/viewport3d';

const W = 1280;
const H = 720;

type RGBA = [number, number, number, number];

function readPixel(gl: WebGL2RenderingContext, x: number, y: number): RGBA {
  const px = new Uint8Array(4);
  gl.readPixels(x, H - 1 - y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  return [px[0]!, px[1]!, px[2]!, px[3]!];
}

const close = (a: RGBA, b: RGBA, tol = 2) => a.every((v, i) => Math.abs(v - b[i]!) <= tol);

/** A flat-colored test scene: green background, blue box in the middle, yellow marker top-left. */
function makeFlatScene(): { scene: THREE.Scene; camera: THREE.PerspectiveCamera } {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x00ff00);
  const camera = new THREE.PerspectiveCamera(50, 320 / 240, 0.1, 100);
  camera.position.set(0, 0, 5);
  const box = new THREE.Mesh(
    new THREE.BoxGeometry(2, 2, 0.1),
    new THREE.MeshBasicMaterial({ color: 0x0000ff }),
  );
  scene.add(box);
  // Top-left marker: if the texture were upside down, it would appear bottom-left.
  const marker = new THREE.Mesh(
    new THREE.PlaneGeometry(0.6, 0.6),
    new THREE.MeshBasicMaterial({ color: 0xffff00 }),
  );
  marker.position.set(-2.2, 1.55, 0);
  scene.add(marker);
  return { scene, camera };
}

/** A lit PBR scene, a realistic per-viewport load. */
function makeLitScene(three: THREE.WebGLRenderer): {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
} {
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(three);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
  scene.background = new THREE.Color(0x202124);
  const camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 100);
  camera.position.set(0, 0, 6);
  const mesh = new THREE.Mesh(
    new THREE.TorusKnotGeometry(1, 0.35, 256, 32),
    new THREE.MeshStandardMaterial({ color: 0xb01e23, metalness: 0.6, roughness: 0.3 }),
  );
  mesh.name = 'knot';
  scene.add(mesh);
  scene.add(new THREE.DirectionalLight(0xffffff, 2));
  return { scene, camera };
}

/** Cost of each extra viewport (slope between 1 and 4 viewports), for each approach. */
function marginal(cost: Record<string, unknown>): Record<string, number> {
  type C = { threeOnly: { p50: number }; composite: { p50: number }; fallbackA: { p50: number } };
  const a = cost.viewports1 as C;
  const b = cost.viewports4 as C;
  return {
    threeOnlyPerViewportMs: r3((b.threeOnly.p50 - a.threeOnly.p50) / 3),
    compositePerViewportMs: r3((b.composite.p50 - a.composite.p50) / 3),
    fallbackAPerViewportMs: r3((b.fallbackA.p50 - a.fallbackA.p50) / 3),
  };
}

function spin(vp: Viewport, i: number): void {
  const knot = vp.scene.getObjectByName('knot');
  if (knot) knot.rotation.set(i * 0.01, i * 0.013, 0);
}

async function main(): Promise<Record<string, unknown>> {
  const app = new Application();
  await app.init({
    width: W,
    height: H,
    preference: 'webgl',
    antialias: false,
    backgroundColor: 0x101418,
    autoStart: false,
    resolution: 1,
    preserveDrawingBuffer: false,
  });
  document.body.prepend(app.canvas);
  const pixi = app.renderer as PixiWebGLRenderer;
  const gl = pixi.gl;
  const three = createSharedThreeRenderer(pixi);
  three.toneMapping = THREE.NoToneMapping;

  // ---- 1. Layering --------------------------------------------------------------------------
  log('1. Layering…');
  const below = new Graphics().rect(100, 100, 300, 200).fill(0xff0000);
  const flat = makeFlatScene();
  const vp = new SharedViewport(pixi, three, flat.scene, flat.camera, 320, 240);
  vp.sprite.position.set(200, 150); // with the Y flip, position is still the top-left corner
  const above = new Graphics().rect(420, 300, 100, 100).fill(0xffffff);
  app.stage.addChild(below, vp.sprite, above);

  renderSharedViewports(three, pixi, [vp]);
  pixi.render({ container: app.stage });
  const probes = {
    belowOutsideViewport: {
      at: [150, 120],
      expect: [255, 0, 0, 255],
      got: readPixel(gl, 150, 120),
    },
    viewportOverBelow: { at: [210, 160], expect: [0, 255, 0, 255], got: readPixel(gl, 210, 160) },
    viewportCenterBox: { at: [360, 270], expect: [0, 0, 255, 255], got: readPixel(gl, 360, 270) },
    viewportTopLeftMarker: {
      at: [247, 190],
      expect: [255, 255, 0, 255],
      got: readPixel(gl, 247, 190),
    },
    aboveOverViewport: {
      at: [480, 360],
      expect: [255, 255, 255, 255],
      got: readPixel(gl, 480, 360),
    },
    background: { at: [900, 600], expect: [16, 20, 24, 255], got: readPixel(gl, 900, 600) },
  } satisfies Record<string, { at: [number, number]; expect: RGBA; got: RGBA }>;
  const layering = Object.fromEntries(
    Object.entries(probes).map(([k, v]) => [k, { ...v, pass: close(v.got, v.expect) }]),
  );
  const layeringPass = Object.values(layering).every((v) => v.pass);
  log(`   ${layeringPass ? 'PASS' : 'FAIL'}`);

  // ---- 2. State leaks -----------------------------------------------------------------------
  log('2. State leaks…');
  const readAll = () => {
    const buf = new Uint8Array(W * H * 4);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    return buf;
  };
  const diffCount = (a: Uint8Array, b: Uint8Array) => {
    let n = 0;
    for (let i = 0; i < a.length; i += 4) {
      if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2] || a[i + 3] !== b[i + 3])
        n++;
    }
    return n;
  };
  // 2a. three.js → Pixi: 2D-only frames must be identical whether or not three.js just rendered.
  vp.sprite.visible = false;
  pixi.render({ container: app.stage });
  const pixiOnly = readAll();
  renderSharedViewports(three, pixi, [vp]);
  pixi.render({ container: app.stage });
  const pixiAfterThree = readAll();
  const threeToPixiDiff = diffCount(pixiOnly, pixiAfterThree);
  vp.sprite.visible = true;

  // 2b. Pixi → three.js: the render target must match the same scene rendered on its own context.
  const alone = new THREE.WebGLRenderer({ antialias: false });
  alone.toneMapping = THREE.NoToneMapping;
  const aloneRt = new THREE.WebGLRenderTarget(320, 240, { samples: 4 });
  alone.setRenderTarget(aloneRt);
  alone.render(flat.scene, flat.camera);
  const ref = new Uint8Array(320 * 240 * 4);
  alone.readRenderTargetPixels(aloneRt, 0, 0, 320, 240, ref);
  // Disturb GL state with a heavy 2D frame, then render the shared viewport and read it back.
  const noise = new Container();
  for (let i = 0; i < 300; i++) {
    noise.addChild(
      new Graphics()
        .roundRect((i * 37) % W, (i * 53) % H, 60, 40, 8)
        .fill({ color: (i * 2654435761) & 0xffffff, alpha: 0.5 }),
    );
  }
  noise.blendMode = 'add';
  app.stage.addChild(noise);
  pixi.render({ container: app.stage });
  renderSharedViewports(three, pixi, [vp]);
  const shared = new Uint8Array(320 * 240 * 4);
  three.readRenderTargetPixels(vp.rt, 0, 0, 320, 240, shared);
  pixi.resetState();
  const pixiToThreeDiff = diffCount(ref, shared);
  app.stage.removeChild(noise);
  noise.destroy({ children: true });
  alone.dispose();
  alone.forceContextLoss();
  const leaksPass = threeToPixiDiff === 0 && pixiToThreeDiff === 0;
  log(
    `   three→pixi differing px: ${threeToPixiDiff}; pixi→three differing px: ${pixiToThreeDiff}`,
  );

  // ---- 3. Cost --------------------------------------------------------------------------------
  log('3. Cost (this takes ~20 s)…');
  app.stage.removeChildren();
  vp.dispose();
  const ui = new Container();
  for (let i = 0; i < 500; i++) {
    ui.addChild(
      new Graphics()
        .roundRect((i * 37) % (W - 60), (i * 53) % (H - 40), 60, 40, 8)
        .fill({ color: (i * 2654435761) & 0xffffff }),
    );
  }
  app.stage.addChild(ui);
  const FRAMES = 150;
  const WARMUP = 20;
  const VW = 480;
  const VH = 270;
  const cost: Record<string, unknown> = {};

  // Every timed frame ends with one GPU sync; measure that alone so it is subtracted once.
  const syncOnly = await timeFrames(FRAMES, WARMUP, () => syncGpu(gl));
  cost.syncOnly = stats(syncOnly);
  const frame2d = await timeFrames(FRAMES, WARMUP, () => {
    pixi.render({ container: app.stage });
    syncGpu(gl);
  });
  cost.twoDOnly = stats(frame2d);

  for (const k of [1, 2, 4]) {
    // Shared context (the plan).
    const shared: SharedViewport[] = [];
    for (let j = 0; j < k; j++) {
      const s = makeLitScene(three);
      pixi.resetState();
      const v = new SharedViewport(pixi, three, s.scene, s.camera, VW, VH);
      v.sprite.position.set(20 + (j % 2) * (VW + 20), 20 + Math.floor(j / 2) * (VH + 20));
      shared.push(v);
    }
    const threeOnly = await timeFrames(FRAMES, WARMUP, (i) => {
      three.resetState();
      for (const v of shared) {
        spin(v, i);
        v.render();
      }
      syncGpu(gl);
    });
    pixi.resetState();
    app.stage.addChild(...shared.map((v) => v.sprite));
    const composite = await timeFrames(FRAMES, WARMUP, (i) => {
      for (const v of shared) spin(v, i);
      renderSharedViewports(three, pixi, shared);
      pixi.render({ container: app.stage });
      syncGpu(gl);
    });
    app.stage.removeChild(...shared.map((v) => v.sprite));
    for (const v of shared) v.dispose();

    // Fallback A: own canvas per viewport, uploaded to Pixi every frame.
    const offscreen: OffscreenViewport[] = [];
    for (let j = 0; j < k; j++) {
      const probe = new THREE.WebGLRenderer();
      const s = makeLitScene(probe);
      probe.dispose();
      probe.forceContextLoss();
      const v = new OffscreenViewport(s.scene, s.camera, VW, VH);
      // Rebuild the environment on this viewport's own context.
      const pm = new THREE.PMREMGenerator(v.three);
      s.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
      pm.dispose();
      v.sprite.position.set(20 + (j % 2) * (VW + 20), 20 + Math.floor(j / 2) * (VH + 20));
      offscreen.push(v);
    }
    app.stage.addChild(...offscreen.map((v) => v.sprite));
    const fallbackA = await timeFrames(FRAMES, WARMUP, (i) => {
      for (const v of offscreen) {
        spin(v, i);
        v.render();
      }
      pixi.render({ container: app.stage });
      syncGpu(gl);
    });
    app.stage.removeChild(...offscreen.map((v) => v.sprite));
    for (const v of offscreen) v.dispose();

    const s2d = stats(frame2d).p50;
    const s3d = stats(threeOnly).p50 - stats(syncOnly).p50;
    const sc = stats(composite).p50;
    const sa = stats(fallbackA).p50;
    cost[`viewports${k}`] = {
      threeOnly: stats(threeOnly),
      composite: stats(composite),
      fallbackA: stats(fallbackA),
      // composite − 2D frame − 3D work (3D frame minus its own sync), per viewport
      overheadPerViewportMs: r3((sc - s2d - s3d) / k),
      fallbackAOverheadPerViewportMs: r3((sa - s2d - s3d) / k),
    };
    log(
      `   k=${k}: composite p50 ${sc} ms; overhead/viewport ${r3((sc - s2d - s3d) / k)} ms; fallback A ${sa} ms`,
    );
  }

  return {
    canvas: `${W}x${H}`,
    viewportSize: `${VW}x${VH} (cost), MSAA 4x render targets`,
    layering,
    layeringPass,
    leaks: {
      threeToPixiDifferingPixels: threeToPixiDiff,
      pixiToThreeDifferingPixels: pixiToThreeDiff,
    },
    leaksPass,
    cost,
    marginal: marginal(cost),
    note: 'Times are CPU+GPU per frame (readPixels sync). overhead = (composite − 2D frame − (3D frame − sync)) / k. marginal = slope from 1 to 4 viewports.',
  };
}

runSpike('s1-shared-context', main);
