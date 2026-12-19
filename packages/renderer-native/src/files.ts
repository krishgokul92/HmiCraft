/**
 * Where the bundler serves the engine's files: its WebAssembly module and its built-in font
 * (05 § 5.14). A separate entry, so that a page that gets them as bytes (the inlined Play page)
 * does not carry them as files.
 */
import wasmUrl from './generated/artz_editor.wasm?url';
import interUrl from '@hmicraft/std-library/assets/fonts/InterVariable.woff2?url';

export const NATIVE_ENGINE_FILES: { readonly wasm: string; readonly font: string } = {
  wasm: wasmUrl,
  font: interUrl,
};
