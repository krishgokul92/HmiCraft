# @hmicraft/player

The player-web shells ([09 § 9.2](../../Docs/spec/09-architecture.md#92-repository-layout)). All
three hosts of [08 § 8.1](../../Docs/spec/08-preview-and-protocol.md#81-player-hosts) run the same
`PlayerSession` (`src/session.ts`) and DOM shell (`src/dom-shell.ts`); only the transport differs.

| Page                                       | Entry             | Transport                                                                   | Built by                                              |
| ------------------------------------------ | ----------------- | --------------------------------------------------------------------------- | ----------------------------------------------------- |
| In-editor Play (`play.html`)               | `src/main.ts`     | `MessageChannel` from the parent                                            | the editor's `playerPage` plugin (one inlined module) |
| Device preview (`index.html`, device mode) | `src/web-main.ts` | WebSocket `/ws`, JSON text frames, reconnecting                             | `apps/editor/build/player-web.ts` → `player-web/`     |
| Web export (`index.html`, static mode)     | `src/web-main.ts` | an in-page stand-in editor (`src/static-host.ts`) over an in-memory channel | the same `player-web/`, copied by the export          |

`pnpm --filter @hmicraft/player dev` serves `harness.html` (the golden demo through the real
protocol) and the three pages.

## The player web page (`index.html`)

- `src/web-config.ts`: the page reads `<script id="hmicraft-config" type="application/json">`.
  `{"mode":"device"}` (the built default) connects to the preview server; the export writes
  `{"mode":"static", bundleUrl, deviceProfile, startScreen, theme, locale, seed, badge, dataFeeds}`.
- `src/device-connection.ts`: the WebSocket, reopened with exponential backoff (0.5, 1, 2, 4, then
  every 5 s). Each new socket is a new protocol session; the shell keeps running in between
  (`StartPlayerOptions.keepAlive`, `PlayerShell.reconnect`, `PlayerSession.reconnect`).
- `src/web-ui.ts`: the top-right menu (fullscreen, scale fit/fill/1:1, reconnect), the
  "Disconnected" badge, the sleep hint and the "Prototype" badge.
- `src/scale.ts`: fit (letterbox), fill (cover) and 1:1. The canvas only covers the visible part
  of the device screen; the backend's view offset shifts the design.
- Touches reach the prototype as pointer events (Pointer Events with `touch-action: none`;
  multi-touch keeps each `pointerId`); page gestures (pinch zoom, pull to refresh) are blocked.
- P1 input (`dom-shell.ts`, every page): pointer events carry `pointerType` (mouse and pen
  hover), and a down its `button` and modifier keys (secondary/middle-button or Shift/Ctrl/Meta
  drags pan an orbit camera with `enablePan`; back/forward mouse buttons stay with the browser);
  the mouse leaving the stage with no button down sends `pointerLeave`. Key events carry the
  modifier keys (`Shift+Tab`), and Tab, the arrows and Space do not move the page's focus or
  scroll it (they move the prototype's focus, 05 § 5.7.5).
- `src/back-button.ts` (device preview only): the **Android back button** reaches the prototype as
  the key `GoBack` (hardware back, 03 § 3.6). After the first touch or key press the page pushes
  one history entry; each back press pops it, and the page pushes it again and sends
  `keyDown`/`keyUp` `GoBack`. Before that first gesture, back leaves the page as usual. Rotary
  controllers are keys too: a host maps clockwise to `ArrowDown`, counter-clockwise to `ArrowUp`,
  push to `Enter` and back to `Escape`.

## Interpretations

Where 08 § 8.4 and § 8.6 leave a choice, the implementation assumes:

**Device preview**

- **Token.** Every request carries the token as `?t=…`, including the page's own files: the
  editor adds it to the `player/…` URLs of `index.html` when it publishes the page, and the page
  adds it to the bundle, asset, decoder and `/ws` URLs. No cookies. The page sets
  `<meta name="referrer" content="no-referrer">` and the server `Referrer-Policy: no-referrer`.
- **Reconnecting** starts a new protocol session: the device says `hello`, the editor sends a
  fresh `init`, and the current project loads again (the prototype restarts at its start
  screen). Patches missed while disconnected are not replayed. Until the new `init` arrives the
  old prototype keeps running. A device whose prototype stopped with a fatal error starts over.
- **Scale 1:1** is one design px per CSS px, centered, cropped when larger than the window.
  **Fill** covers the window and crops evenly. The choice is remembered per browser.
- **Interfaces.** IPv4 only. Private LAN addresses are listed first (the default is the first),
  then other addresses, then loopback as "This computer only" (for testing on the same machine).
  "All interfaces" binds `0.0.0.0` and is never the default. The server refuses any address that
  is not one of this machine's.
- **Port.** The chosen port (default 7420) or the next free one, up to 20 ports.
- **Limits.** A ninth device's WebSocket upgrade gets HTTP 503. Device messages larger than 8 MiB
  close the connection. Binary frames are ignored.
- **Read-only** is enforced by the server: text frames whose `type` is not one of `hello`,
  `ready`, `log`, `trace`, `perf`, `picked`, `snapshot`, `resync`, `error`, `pong` are dropped
  before they reach the editor (which, in addition, only understands player message types).
- **Bundles.** Each device's `init` names a versioned bundle, `bundle.json?v=<n>`, so devices
  that connect while the project changes each load the bundle their patches start from. The
  server keeps the last 16 versions; `GET /bundle.json` is the newest.
- **Assets** are streamed from the project's files on disk (never copied), with range support.
  Their URLs carry a version (`assets/<id>?v=<n>&t=…`) that changes when the asset changes, so
  `assetChanged` makes devices load the new file. Everything is sent with `Cache-Control: no-store`.
- **What devices get.** The editor's active device profile (changing it restarts the devices),
  the project's start screen, the editor's preview theme and locale (switching them follows
  live, like Play), and `options.perf` so the device list can show fps. Play's controls (pause,
  step, inspect, highlight) are not sent to devices.
- **Sleep.** The device page shows the "turn off sleep" hint for 12 s after it connects and keeps
  it in the menu; the editor's dialog says the same.
- **Settings.** The interface and port are an app setting (07 § 7.19), kept in the webview's
  local storage (`hmicraft.previewSettings`), outside the project.
- **Lifecycle.** Sharing is off when a project opens (a server left running by a reloaded
  webview is stopped then), and stops when the project closes.

**Web export**

- The user picks the folder in a native dialog (`dialogs.pickExportFolder`), which grants write
  access to that folder only. It must be empty or hold an earlier web export (a `bundle.json` of
  ours); an earlier export's files that the new one lacks go to the trash. A folder inside the
  project (or containing it) is refused.
- The options live in `index.html`'s config; its `<title>` is the project name.
- **Used assets**: an asset is exported if its id appears in any string of the bundled documents
  or the project document, or (fonts) its family name does. Mentions anywhere count, so nothing
  used by an expression is lost.
- **Editor metadata**: `editor` objects (guides; locked, hidden, color) are removed from screen,
  component and scene documents and their nodes.
- **Data feeds off** removes `feed` from the data documents, so the prototype never connects.
- The glTF decoders (`player/decoders/`) are exported only when a used asset is a model or a
  `.ktx2` file; otherwise their notice is left out too.
- `bundle.json` is compact JSON; asset hashes are SHA-256 of the files. Player file names carry
  content hashes only, so exports of the same project and options are byte-identical.
- Opened from `file://`, the page shows a message (an inline script; module scripts do not load
  there) and README.txt explains how to serve the folder.
- The export page has the same menu (fullscreen, scale) without "Reconnect"; the "Prototype"
  badge sits in the bottom-left corner.
- `THIRD_PARTY_NOTICES.txt` is generated when the editor is built, from the license files of the
  npm packages bundled into the player script, plus the Apache-2.0 notice of the decoders.

**Inspect in 3D** (07 § 7.15, P1)

- When the node an Inspect tap is about (the top-most picked node that is not `hitTest: never` or
  transparent) is a `viewport3d`, the shell asks `Player.pick3d` at the tap: the nearest model's
  `<model>#<part>` path (when the hit glTF node has a name), then `<model>`, come first in
  `picked.paths`, and the first is `picked.nodePath`. Taps beside every model pick the viewport.
- Outlines (`highlight`, Inspect hover) of 3D paths are the screen rectangle of the node's world
  bounds (`getBounds3d`) projected with the view it is drawn in (`getView3d`), clipped to the
  viewport; a box partly behind the camera outlines the whole viewport (`src/inspect3d.ts`).
