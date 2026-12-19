/**
 * @hmicraft/logic-native: the player logic of the native C++ engine (`native/logic`) as
 * WebAssembly, behind the `Player` interface of `@hmicraft/runtime-core`
 * (Docs/plans/native-engine.md, stage 7). Where its module is: `@hmicraft/logic-native/files`.
 */
export { loadNativeLogic, type NativeLogic } from './module';
