/** The loader Emscripten writes for `native/web/editor.cpp` (native/tools/editor-wasm.mjs). */
declare function createModule(options?: Record<string, unknown>): Promise<unknown>;
export default createModule;
