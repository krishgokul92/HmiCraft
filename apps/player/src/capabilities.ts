/** Device capabilities for `hello` (08 § 8.3) and the WebGL2 requirement (08 § 8.2). */
import type { Capabilities } from '@hmicraft/protocol';

/** Probes WebGL2 on a throw-away canvas and reads the viewport and input facts. */
export function detectCapabilities(win: Window): Capabilities {
  let webgl2 = false;
  let maxTextureSize = 0;
  let renderer = '';
  try {
    const canvas = win.document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (gl) {
      webgl2 = true;
      const max: unknown = gl.getParameter(gl.MAX_TEXTURE_SIZE);
      maxTextureSize = typeof max === 'number' ? max : 0;
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      const name: unknown = gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
      renderer = typeof name === 'string' ? name : '';
      // Free the probe context right away; the renderer creates its own.
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch {
    webgl2 = false;
  }
  return {
    webgl2,
    maxTextureSize,
    renderer,
    dpr: win.devicePixelRatio > 0 ? win.devicePixelRatio : 1,
    screen: [win.innerWidth, win.innerHeight],
    touch: (win.navigator.maxTouchPoints ?? 0) > 0,
  };
}
