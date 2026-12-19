/**
 * @hmicraft/runtime-core: what players share (09 § 9.3): the `Player` interface and the drawing's
 * (`backend.ts`), a stand-in drawing for tests, and helpers of data, easing, paths and 3D math.
 * The player itself is the engine's (`@hmicraft/logic-native`).
 */
export type * from './backend';
export type * from './player';
export { DEFAULT_CAMERA_3D, RENDER_NODE_TYPES_3D, isRenderType3D } from './backend';
export {
  IDENTITY4,
  applyPoint,
  composeTransform,
  editorCameraWorld,
  invert4,
  lookAtWorld,
  multiply4,
  orthographic,
  perspective,
  rayBox,
  rayFromNdc,
  type Mat4,
} from './math3d';
export {
  NULL_ADVANCE_FACTOR,
  NULL_CLIP_DURATION_MS,
  NullRenderBackend,
  measureNullText,
  modelInfoFromMeta,
  type NullBackendCall,
  type NullBackendOptions,
  type NullNode,
} from './null-backend';
export { docIdOf, stringsDocId, TOKENS_DOC_ID } from './bundle-index';
export { PatchError, applyPatch } from './json-patch';
export {
  CSV_MAX_BYTES,
  DEFAULT_SAMPLE_MS,
  buildSequenceTrack,
  csvColumn,
  csvNumber,
  csvStats,
  parseCsv,
  sampleSequence,
  sequenceSpec,
  utf8Length,
  type CsvResult,
  type CsvStats,
  type CsvTable,
  type SequenceBuild,
  type SequenceSpec,
  type SequenceTrack,
} from './csv';
export {
  enabledFeedOf,
  type FeedConnection,
  type FeedEvents,
  type FeedState,
  type FeedStatus,
  type FeedTransport,
} from './feed';
export {
  DEFAULT_EASING,
  EASINGS,
  SPRING_DEFAULTS,
  cubicBezier,
  easingDurationMs,
  easingOf,
  springDurationMs,
  springParams,
  type EasingFn,
  type SpringParams,
} from './easing';
// SVG path data (02 § 2.6.7), shared with the renderer and the editor.
export {
  MAX_PATH_COMMANDS,
  MAX_PATH_DATA_LENGTH,
  arcToCubics,
  formatPathData,
  formatPathNumber,
  parsePathData,
  pathBounds,
  transformPath,
  type PathBounds,
  type PathCommand,
  type PathDataError,
  type PathMatrix,
  type PathParseResult,
} from '@hmicraft/schema';
export { pathNaturalSize, viewBoxOf } from './path-size';
export { MAX_FALLBACK_FAMILIES, fontFallbackFor } from './font-fallback';
