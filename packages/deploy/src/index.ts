/**
 * @hmicraft/deploy: turns projects into packages for the native engine (12,
 * Docs/plans/native-engine.md § 4.2). `node/` and `browser/` hold what needs one or the other.
 */
export {
  packProject,
  type DeployHost,
  type PackedAsset,
  type PackOptions,
  type PackProblem,
  type PackReport,
  type PackResult,
} from './pack';
export { loadPrepare, type Panorama, type Pixels, type Prepare } from './prepare';
export { DocumentPacker, type DocumentBundle } from './pack-documents';
export {
  prepareAsset,
  type AssetHost,
  type AssetMeta,
  type AssetOptions,
  type PreparedAsset,
  type PreparedSection,
} from './assets';
export { unpackFont, type Decompress } from './fonts';
export { PACKAGE_VERSION } from './package';
export { dataContract } from './contract';
export { frameNames, kitFrames, type KitFrame } from './frames';
export { oneLine } from './plain';
export {
  kitFiles,
  kitFolderName,
  kitPrefix,
  packageName,
  type KitInput,
  type KitTarget,
} from './kit';
export {
  EXPR_CODE_VERSION,
  EXPR_FUNCTIONS,
  ExprCodeBuilder,
  compileToCode,
  type ExprCodeOptions,
} from './expr-code';
