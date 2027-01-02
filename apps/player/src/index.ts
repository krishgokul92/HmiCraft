/**
 * @hmicraft/player: the player-web shells (09 § 9.2). `./main` is the in-editor Play page entry;
 * this module exports the pieces for other hosts (dev harness, device page, tests).
 */
export {
  startPlayer,
  showMessagePage,
  type PlayerShell,
  type StartPlayerOptions,
} from './dom-shell';
export {
  PlayerSession,
  DEFAULT_STEP_MS,
  type BackendExtras,
  type BackendFrameCounters,
  type OverlayState,
  type RedrawFlash,
  type SessionHost,
  type SessionState,
  type SessionView,
  type ShellBackend,
} from './session';
export {
  CONNECT_MESSAGE,
  HOST_KEY_MESSAGE,
  HOST_KEYS,
  WAITING_MESSAGE,
  connectFromParent,
} from './connect';
export { createPlayFrame, type PlayFrame, type PlayFrameOptions } from './frame';
export { ignoreDrops } from './drop-guard';
export { AssetUrls, browserObjectUrls, type ObjectUrlApi } from './assets';
export {
  WebSocketFeedTransport,
  browserFeeds,
  type FeedSocket,
  type FeedTimers,
  type WebSocketFeedOptions,
} from './feeds';
export { detectCapabilities } from './capabilities';
export { clampDt, designToView, fitDevice, insideFit, viewToDesign, type Fit } from './fit';
export { PLAYER_VERSION } from './version';
export { SCALE_MODES, fitScaled, visiblePart, type Rect, type ScaleMode } from './scale';
export {
  CONFIG_ELEMENT_ID,
  PLAYER_DIR,
  parseConfig,
  serializeConfig,
  socketUrl,
  tokenFrom,
  withConfig,
  withToken,
  type DeviceConfig,
  type StaticConfig,
  type WebConfig,
  escapeHtml,
} from './web-config';
export { staticInit, startStaticHost, type StaticHost } from './static-host';
export {
  BASE_RETRY_MS,
  DeviceConnection,
  MAX_RETRY_MS,
  backoffDelay,
  type BrowserSocket,
  type ConnectionState,
} from './device-connection';
export { caseTimes, isInstantCase, type DemoCase, type DemoStep } from './demo-cases';
export {
  DemoPanel,
  demoPaths,
  numberText,
  type DemoControl,
  type DemoGroup,
  type DemoHost,
  type DemoList,
  type DemoState,
} from './demo-panel';
export {
  MARK_TEXT,
  markCounts,
  readResult,
  resultDate,
  resultFileName,
  resultPage,
  type DemoMark,
  type DemoPictures,
  type DemoResult,
  type DemoResultCase,
} from './demo-result';
export { demoBar } from './demo-shell';
export { FILE_ATTRIBUTE, NOTICES_FILE } from './embedded-files';
