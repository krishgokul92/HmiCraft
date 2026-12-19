/** Loads the engine and offers it to native/tools/web-proof.ts. */
import createEngine from './proof_web.mjs';

const engine = await createEngine();
const text = (p) => (p === 0 ? null : engine.UTF8ToString(p));
const fail = (p) => {
  if (p !== 0) throw new Error(text(p));
};
fail(engine._proof_start());

window.proof = {
  async open(url) {
    const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
    const at = engine._malloc(bytes.length);
    engine.HEAPU8.set(bytes, at);
    const problem = engine._proof_open(at, bytes.length);
    engine._free(at);
    fail(problem);
    const canvas = document.getElementById('screen');
    canvas.width = engine._proof_width();
    canvas.height = engine._proof_height();
    return [canvas.width, canvas.height];
  },
  /** The picture as base64. */
  picture() {
    const at = engine._proof_picture();
    const size = engine._proof_width() * engine._proof_height() * 4;
    const bytes = engine.HEAPU8.subarray(at, at + size);
    let out = '';
    for (let i = 0; i < size; i += 0x8000) {
      out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return btoa(out);
  },
  /** `again`: 0 nothing is drawn again, 1 the 3D scenes, 2 everything. */
  time: (again, frames) => engine._proof_time(again, frames),
  frame: (again) => engine._proof_frame(again),
  error: () => engine._proof_error(),
  /** Pictures per second while that is drawn again in every picture. */
  rate(again) {
    return new Promise((done) => {
      let n = 0;
      let start = 0;
      const next = (t) => {
        if (n === 0) start = t;
        engine._proof_frame(again);
        if (n++ < 120) requestAnimationFrame(next);
        else done((1000 * 120) / (t - start));
      };
      requestAnimationFrame(next);
    });
  },
};
