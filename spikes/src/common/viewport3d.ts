/**
 * Two ways to show a three.js scene inside a PixiJS stage (09 § 9.4).
 *
 * - `SharedViewport` (the plan): three.js shares Pixi's WebGL2 context and renders into a
 *   render target whose GL texture is handed to Pixi directly. No copies.
 * - `OffscreenViewport` (fallback A): three.js renders on its own canvas and context; Pixi
 *   re-uploads that canvas as a texture each time it changes.
 */
import {
  CanvasSource,
  Sprite,
  Texture,
  TextureSource,
  type WebGLRenderer as PixiWebGLRenderer,
} from 'pixi.js';
import * as THREE from 'three';

export interface Viewport {
  readonly sprite: Sprite;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  /** Renders the 3D scene. Shared viewports must be rendered inside `renderSharedViewports`. */
  render(): void;
  dispose(): void;
}

/** Creates a three.js renderer on Pixi's own WebGL2 context. */
export function createSharedThreeRenderer(pixi: PixiWebGLRenderer): THREE.WebGLRenderer {
  const three = new THREE.WebGLRenderer({
    canvas: pixi.gl.canvas as HTMLCanvasElement,
    context: pixi.gl,
    antialias: false,
  });
  three.autoClear = true;
  return three;
}

export class SharedViewport implements Viewport {
  readonly sprite: Sprite;
  readonly rt: THREE.WebGLRenderTarget;
  private readonly source: TextureSource;

  constructor(
    private readonly pixi: PixiWebGLRenderer,
    private readonly three: THREE.WebGLRenderer,
    readonly scene: THREE.Scene,
    readonly camera: THREE.PerspectiveCamera,
    width: number,
    height: number,
    samples = 4,
  ) {
    this.rt = new THREE.WebGLRenderTarget(width, height, { samples, depthBuffer: true });
    // Make three.js allocate the GL texture, then hand that exact texture to Pixi.
    three.resetState();
    three.initRenderTarget(this.rt);
    pixi.resetState();

    // Never let Pixi's texture GC delete the GL texture: it belongs to three.js.
    this.source = new TextureSource({
      width,
      height,
      resolution: 1,
      alphaMode: 'premultiplied-alpha',
      autoGarbageCollect: false,
    });
    const glTex = pixi.texture.getGlSource(this.source);
    const threeTex = (three.properties.get(this.rt.texture) as { __webglTexture?: WebGLTexture })
      .__webglTexture;
    if (!threeTex) throw new Error('three.js did not allocate the render-target texture');
    pixi.gl.deleteTexture(glTex.texture);
    glTex.texture = threeTex;

    this.sprite = new Sprite(new Texture({ source: this.source }));
    // GL render targets are bottom-up; Pixi textures are top-down. Flip vertically; with
    // anchor (0, 1) the sprite's position stays its top-left corner.
    this.sprite.anchor.set(0, 1);
    this.sprite.scale.y = -1;
  }

  render(): void {
    this.three.setRenderTarget(this.rt);
    this.three.render(this.scene, this.camera);
    this.three.setRenderTarget(null);
  }

  dispose(): void {
    // Detach the shared texture from Pixi first so Pixi does not delete three.js's texture.
    const glTex = this.pixi.texture.getGlSource(this.source);
    glTex.texture = this.pixi.gl.createTexture();
    this.sprite.destroy({ texture: true, textureSource: true });
    this.rt.dispose();
  }
}

/** Renders shared viewports, resetting GL state on both sides of the three.js pass. */
export function renderSharedViewports(
  three: THREE.WebGLRenderer,
  pixi: PixiWebGLRenderer,
  viewports: readonly Viewport[],
): void {
  if (viewports.length === 0) return;
  three.resetState();
  for (const vp of viewports) vp.render();
  pixi.resetState();
}

export class OffscreenViewport implements Viewport {
  readonly sprite: Sprite;
  readonly three: THREE.WebGLRenderer;
  private readonly source: CanvasSource;

  constructor(
    readonly scene: THREE.Scene,
    readonly camera: THREE.PerspectiveCamera,
    width: number,
    height: number,
  ) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    this.three = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      premultipliedAlpha: true,
    });
    this.three.setSize(width, height, false);
    this.source = new CanvasSource({ resource: canvas, alphaMode: 'premultiplied-alpha' });
    this.sprite = new Sprite(new Texture({ source: this.source }));
  }

  render(): void {
    this.three.render(this.scene, this.camera);
    // Upload in the same task, before the browser may discard the drawing buffer.
    this.source.update();
  }

  dispose(): void {
    this.sprite.destroy({ texture: true, textureSource: true });
    this.three.dispose();
    this.three.forceContextLoss();
  }
}
