/**
 * @hmicraft/renderer-native: the `RenderBackend` on the native C++ engine (09 § 9.4,
 * Docs/plans/native-engine.md stage 4). The editor chooses it with the setting "Drawing: new".
 * Where its files are: `@hmicraft/renderer-native/files`.
 */
export {
  NativeBackend,
  createNativeBackend,
  type NativeBackendOptions,
  type NativeFrameStats,
  type PasteboardOptions,
  type ViewTransform,
} from './backend';
export { pathProps } from './path';
export { createUnbrotli, type LightLayer } from './engine';
