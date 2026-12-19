/**
 * Spike 3: glTF + KTX2 + HDR environment PBR (02 § 2.14, 05 § 5.12).
 *
 * Loads the generated car (KHR_texture_basisu textures, 4 materials, an animation clip) and a
 * Radiance HDR environment, prefilters it with PMREM, then renders at two viewport sizes.
 * Run `pnpm --filter @hmicraft/spikes assets` first. On a Raspberry Pi 5, serve with
 * `vite --host` and open this page in Chromium on the Pi.
 */
import * as THREE from 'three';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

import { log, r3, runSpike, stats, syncGpu, timeFrames } from './common/bench';

const SIZES: [number, number][] = [
  [1920, 1080],
  [960, 540],
];

async function main(): Promise<Record<string, unknown>> {
  const manifest = await fetch('/generated/manifest.json').then((r) => {
    if (!r.ok)
      throw new Error('Assets missing: run `pnpm --filter @hmicraft/spikes assets` first.');
    return r.json() as Promise<Record<string, number>>;
  });

  const canvas = document.createElement('canvas');
  canvas.style.width = '960px';
  document.body.prepend(canvas);
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(1);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const gl = renderer.getContext() as WebGL2RenderingContext;

  // ---- loading ------------------------------------------------------------------------------
  const ktx2 = new KTX2Loader().setTranscoderPath('/basis/').detectSupport(renderer);
  const draco = new DRACOLoader().setDecoderPath('/draco/');
  const loader = new GLTFLoader()
    .setKTX2Loader(ktx2)
    .setDRACOLoader(draco)
    .setMeshoptDecoder(MeshoptDecoder);

  log('Loading environment…');
  let t = performance.now();
  const hdr = await new HDRLoader().loadAsync('/generated/env.hdr');
  const hdrLoadMs = r3(performance.now() - t);
  t = performance.now();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromEquirectangular(hdr).texture;
  syncGpu(gl);
  const pmremMs = r3(performance.now() - t);
  hdr.dispose();
  pmrem.dispose();

  log('Loading car.glb…');
  t = performance.now();
  const gltf = await loader.loadAsync('/generated/car.glb');
  const glbLoadMs = r3(performance.now() - t);

  const scene = new THREE.Scene();
  scene.environment = env;
  scene.background = env;
  scene.backgroundBlurriness = 0.4;
  scene.add(gltf.scene);
  const sun = new THREE.DirectionalLight(0xffffff, 2.5);
  sun.position.set(3, 6, 4);
  scene.add(sun);

  const textures: Record<string, string> = {};
  const materials: string[] = [];
  gltf.scene.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      const m = o.material as THREE.MeshStandardMaterial;
      if (!materials.includes(m.name)) materials.push(m.name);
      for (const [slot, tex] of [
        ['map', m.map],
        ['normalMap', m.normalMap],
      ] as const) {
        if (!tex) continue;
        const img = tex.image as { width?: number; height?: number } | undefined;
        textures[`${m.name}.${slot}`] =
          `${img?.width}x${img?.height} format ${tex.format} mips ${tex.mipmaps?.length ?? 0}`;
      }
    }
  });
  const mixer = new THREE.AnimationMixer(gltf.scene);
  const clip = gltf.animations.find((a) => a.name === 'DoorsOpen');
  if (clip) mixer.clipAction(clip).setLoop(THREE.LoopPingPong, Infinity).play();

  // First render compiles shaders: measure it separately.
  const camera = new THREE.PerspectiveCamera(35, 16 / 9, 0.1, 100);
  camera.position.set(6, 2.2, 7);
  camera.lookAt(0, 0.7, 0);
  renderer.setSize(SIZES[0]![0], SIZES[0]![1], false);
  t = performance.now();
  renderer.compile(scene, camera);
  renderer.render(scene, camera);
  syncGpu(gl);
  const firstFrameMs = r3(performance.now() - t);

  // ---- rendering ----------------------------------------------------------------------------
  const frames: Record<string, unknown> = {};
  for (const [w, h] of SIZES) {
    log(`Rendering ${w}x${h}…`);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    const samples = await timeFrames(240, 30, (i) => {
      const a = i * 0.01;
      camera.position.set(Math.cos(a) * 9, 2.2, Math.sin(a) * 9);
      camera.lookAt(0, 0.7, 0);
      mixer.update(1 / 60);
      renderer.render(scene, camera);
      syncGpu(gl);
    });
    frames[`${w}x${h}`] = { ...stats(samples), estFpsAtP95: r3(1000 / stats(samples).p95) };
  }

  // Same scene into a 960×540 MSAA render target (what a shared-context viewport does).
  const rt = new THREE.WebGLRenderTarget(960, 540, { samples: 4 });
  camera.aspect = 16 / 9;
  camera.updateProjectionMatrix();
  const rtSamples = await timeFrames(240, 30, (i) => {
    const a = i * 0.01;
    camera.position.set(Math.cos(a) * 9, 2.2, Math.sin(a) * 9);
    camera.lookAt(0, 0.7, 0);
    renderer.setRenderTarget(rt);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    syncGpu(gl);
  });
  frames['960x540 renderTarget MSAA4'] = {
    ...stats(rtSamples),
    estFpsAtP95: r3(1000 / stats(rtSamples).p95),
  };
  rt.dispose();

  const info = renderer.info;
  return {
    assets: manifest,
    transcoderTarget: describeKtx2Target(gl),
    loadMs: {
      hdr: hdrLoadMs,
      pmrem: pmremMs,
      glb: glbLoadMs,
      firstFrameIncludingShaderCompile: firstFrameMs,
    },
    materials,
    textures,
    clips: gltf.animations.map((a) => a.name),
    renderInfo: {
      triangles: info.render.triangles,
      calls: info.render.calls,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
    },
    frames,
    note: 'Frame times are CPU+GPU (readPixels sync), MSAA canvas, ACES tone mapping, PMREM env + 1 directional light.',
  };
}

/** Which GPU compressed format the KTX2 transcoder can target on this device. */
function describeKtx2Target(gl: WebGL2RenderingContext): string {
  const has = (e: string) => gl.getExtension(e) !== null;
  if (has('WEBGL_compressed_texture_astc')) return 'ASTC';
  if (has('EXT_texture_compression_bptc')) return 'BC7';
  if (has('WEBGL_compressed_texture_etc')) return 'ETC2';
  if (has('WEBGL_compressed_texture_s3tc')) return 'BC1/BC3 (S3TC)';
  return 'uncompressed RGBA fallback';
}

runSpike('s3-pbr', main);
