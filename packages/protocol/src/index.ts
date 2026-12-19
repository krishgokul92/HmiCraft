/**
 * @hmicraft/protocol: the editor↔player protocol (08 § 8.3). Message types, envelope and
 * version check, codecs (structured clone for MessageChannel, JSON text for WebSocket),
 * transports, the two endpoints, editor-side patch batching and the player-side trace limit.
 *
 * Headless (09 § 9.2): no DOM, no rendering, no UI. Used by `apps/editor` and `apps/player`.
 */
export type * from './messages';
export {
  DEFAULT_PLAY_OPTIONS,
  EDITOR_MESSAGE_TYPES,
  ERROR_CODES,
  PLAYER_MESSAGE_TYPES,
} from './messages';
export {
  PROTOCOL_VERSION,
  checkEnvelope,
  envelope,
  type Envelope,
  type EnvelopeCheck,
} from './envelope';
export { base64ToBytes, bytesToBase64, jsonCodec, structuredCloneCodec, type Codec } from './codec';
export {
  createMemoryPair,
  messagePortPort,
  webSocketPort,
  type MemoryPairOptions,
  type MessagePortLike,
  type PortLike,
  type WebSocketLike,
} from './port';
export { consoleLogger, systemTimers, type Logger, type Timers } from './timers';
export {
  Endpoint,
  RequestError,
  type EndpointOptions,
  type MessageHandler,
  type ProtocolError,
  type SendOptions,
} from './endpoint';
export { PatchBatcher, type DocScopedPatch, type PendingChange } from './batcher';
export { TRACE_LIMIT_PER_SECOND, TraceLimiter } from './trace-limiter';
export { DocRevisions, type PatchDecision } from './revisions';
export { EditorEndpoint, type EditorEndpointOptions, type PlayerStatus } from './editor-endpoint';
export { PlayerEndpoint, type PlayerEndpointOptions } from './player-endpoint';
