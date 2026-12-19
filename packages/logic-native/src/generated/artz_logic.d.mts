/** The loader Emscripten writes for `native/web/logic.cpp` (native/tools/logic-wasm.mjs). */
declare function createModule(options?: Record<string, unknown>): Promise<unknown>;
export default createModule;
