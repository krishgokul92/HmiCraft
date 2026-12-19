/**
 * `@hmicraft/vector`: the pure vector helpers (no DOM drawing) the editor and the deploy tool
 * share: path geometry (02 § 2.6.7), SVG image sniffing, sizing and cleaning (02 § 2.12),
 * gradient geometry (02 § 2.6.2).
 */
export {
  fillRegions,
  flatten,
  pathCommands,
  pathGeometry,
  polylineLength,
  trimPolylines,
  viewBoxMap,
  type FillRegion,
  type PathGeometry,
  type Polyline,
} from './path-geometry';
export {
  SVG_DEFAULT_SIZE,
  SVG_MAX_BYTES,
  SVG_MAX_RASTER,
  looksLikeSvg,
  normalizeSvg,
  sanitizeSvg,
  svgIntrinsicSize,
  svgLength,
  svgRasterScale,
  svgRoot,
  svgViewBox,
} from './svg-image';
// How gradients map onto a box (02 § 2.6.2).
export {
  linearGradientLine,
  radialGradientEllipse,
  type GradientEllipse,
  type GradientLine,
} from './paint';
