/**
 * The engine's logic in WebAssembly (`@hmicraft/logic-native`, 09 § 9.3), loaded once per window.
 * Players are made at once, so the views wait for `nativeLogicReady` before they make one (with
 * their backend).
 */
import { loadNativeLogic, type NativeLogic } from '@hmicraft/logic-native';
import { NATIVE_LOGIC_FILES } from '@hmicraft/logic-native/files';
import type { Player } from '@hmicraft/runtime-core';

let loaded: NativeLogic | null = null;
let loading: Promise<NativeLogic> | null = null;

/** Loads the logic's module (once); rejects if it cannot be loaded. */
export function nativeLogicReady(): Promise<NativeLogic> {
  loading ??= loadNativeLogic(NATIVE_LOGIC_FILES.wasm).then(
    (logic) => (loaded = logic),
    (e: unknown) => {
      loading = null;
      throw e;
    },
  );
  return loading;
}

/** A player of the engine's logic; the module must be loaded (`nativeLogicReady`). */
export function createEnginePlayer(): Player {
  if (loaded === null) throw new Error('The engine is not loaded yet');
  return loaded.createPlayer();
}
