/**
 * Where the bundler serves the logic's WebAssembly module. A separate entry, so that a page that
 * gets it as bytes does not carry it as a file.
 */
import wasmUrl from './generated/artz_logic.wasm?url';

export const NATIVE_LOGIC_FILES: { readonly wasm: string } = { wasm: wasmUrl };
