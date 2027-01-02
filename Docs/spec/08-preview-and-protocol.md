# 8. Play, preview and protocol

## 8.1 Player hosts

The same `player-web` build ([09 § 9.2](09-architecture.md#92-repository-layout)) runs in three hosts:

| Host | Where | Bundle and assets from | Transport | Priority |
|---|---|---|---|---|
| **In-editor Play** | Sandboxed `<iframe>` inside the editor webview | Editor memory; asset file bytes sent over the channel (`init.assets`, `assetChanged.bytes`) | `MessageChannel` (structured clone) | P0 |
| **On-device preview** | Any WebGL2 browser on the LAN | Editor's preview server over HTTP | WebSocket | P1 |
| **Web export** | Any static web server | Exported files | None (or the external data feed) | P1 |

Running Play in an iframe isolates prototype crashes and GPU context loss from the editor UI. If the player stops responding (no `pong` within 2 s; within 8 s for the first ten seconds of a run, while pictures, models and environments are prepared), the editor shows "Prototype stopped responding" with a **Restart** button.

**The Play iframe.** The editor creates `<iframe sandbox="allow-scripts" src="play.html">` (no `allow-same-origin`, so the page has an opaque origin and cannot read the editor or the project). Before the protocol starts:

1. The player page posts `{ type: "hmicraft.play.waiting" }` to its parent.
2. The editor answers once with `{ type: "hmicraft.play.connect" }`, transferring one end of a new `MessageChannel`. Everything else goes over that port.

The page cannot fetch the editor's `blob:` or asset URLs, so the editor sends asset bytes over the channel; the player makes its own object URLs. A production build serves `play.html` with the whole player inlined as one module script, because the webview answers module requests from the opaque origin with a mismatched `Access-Control-Allow-Origin`.

Keys the editor keeps while the prototype has focus (`F5`, which stops Play, [07 § 7.15](07-editor-ux.md#715-play-mode)) are not given to the prototype: the page posts `{ type: "hmicraft.play.hostKey", key, shiftKey }` to its parent instead.

## 8.2 Player requirements

- **WebGL2** is required. If it is missing, the player shows a clear "This device does not support WebGL2" page.
- **Supported browsers:**
  - Chromium 110+ (Chrome, Edge, Android WebView and Chrome, embedded Chromium),
  - Firefox 115+,
  - Safari 17+,
  - WPE WebKit 2.40+ (embedded Linux).
- **Reference devices** for P1 validation:

| Class | Reference |
|---|---|
| Embedded | Raspberry Pi 5 (8 GB) running Chromium in kiosk mode, 1920×1080 display, using the golden demo's `dev_center` profile |
| Android | Mid-range 2022+ phone (e.g. Snapdragon 7-series) with Chrome |
| Desktop | Reference laptop ([09 § 9.6](09-architecture.md#96-non-functional-requirements)) with Chrome/Edge |

The player uses no browser features that need a secure context. This lets on-device preview work over plain HTTP on the LAN.

## 8.3 Protocol

The editor↔player protocol is the same over MessageChannel and WebSocket. On WebSocket, messages are JSON text frames.

```json
{ "v": 1, "type": "docPatch", "seq": 42, "re": null, "payload": { … } }
```

`seq` increases per sender. `re` references the `seq` of the message being answered, or is `null`. An unknown `type` is ignored with a warning, so newer and older builds can coexist. A different `v` closes the session with an error.

### Handshake

1. Player → `hello` `{ protocol: 1, player: "1.0.0", capabilities: { webgl2, maxTextureSize, renderer, dpr, screen: [w, h], touch } }`
2. Editor → `init` `{ bundle | bundleUrl, deviceProfile, startScreen, locale, theme, seed, options: { showTouches, layoutBounds, inspect, perfHud, perf, redrawFlashes }, assets?, engine? }`. `assets` maps asset ids to `{ bytes: ArrayBuffer, mime? }`; the player uses these bytes instead of the bundle's `url` for those assets. `engine: { wasm, font, logic }` (an extension) carries the bytes of the engine's drawing module, its built-in font and its logic module ([09 § 9.4](09-architecture.md#94-rendering-architecture)), which the sandboxed Play page cannot fetch; without it the page uses the files served next to it (device preview, web export). `options.perf` asks for `perf` messages without drawing the HUD. `options.redrawFlashes` outlines each `viewport3d` briefly whenever its 3D scene is redrawn ([07 § 7.15](07-editor-ux.md#715-play-mode)). `companions: [{ deviceProfile, startScreen }]` (an extension) names further displays of the same vehicle. Each runs the project on its device, in the same frame as the first one: what the prototype writes to its data on one display is on all of them, and so are its theme and language, the editor's edits and controls, and keys. With `bundle` and `assets` of its own such a display runs another project: data fields that both have with the same path and type follow the first display, what either writes to them reaches the other, themes and languages follow where that project has them, and `docPatch`, `docSet`, `docRemove`, `assetChanged`, `dataOverride` and the CAN messages are for the project of `init` only.
3. Player → `ready` `{ loadMs }`

### Editor → player

| Type | Payload | Effect |
|---|---|---|
| `docPatch` | `{ docId, baseRev, rev, ops }` | Apply RFC 6902 JSON Patch `ops` if `baseRev` matches the player's revision of that document; otherwise reply `resync` |
| `docSet` | `{ doc, rev, docId? }` | Add or replace a whole document. `docId` is the model document id (the player derives it from the document when absent). |
| `docRemove` | `{ docId }` | |
| `assetChanged` | `{ assetId, url, hash, meta, bytes?, mime?, kind? }` | Reload that asset. With `bytes`, `url` is ignored. |
| `control` | `{ cmd: "pause" \| "resume" \| "step" \| "restart" \| "timeScale", value? }` | |
| `navigate` | `{ screen }` | Reset the root navigator to `screen` (Play from here) |
| `dataOverride` | `{ path, value }` | `value: null` clears the override |
| `dataWrite` | `{ path, value }` | Writes a plain, writable field as the prototype's own `setData` does, so that the prototype can change it again (an extension: the panel of a client demo, [07 § 7.25](07-editor-ux.md#725-client-demo)) |
| `setOptions` | `{ showTouches?, layoutBounds?, inspect?, perfHud?, perf?, redrawFlashes?, theme?, locale? }` | |
| `highlight` | `{ nodePath \| null }` | Outline a node (from Console/Inspector) |
| `getSnapshot` | `{ includeValues?: nodePath[], includeData?: dataPath[], includeCan?: seq }` | Request a `snapshot`. The editor polls it about 4×/s during Play for the Data panel and the live Inspector. With `includeCan`, the snapshot carries the CAN bus after that log number (P1) |
| `canFrame` | `{ id, extended?, data }` | A CAN frame from the editor's CAN tab (P1, [05 § 5.9.1](05-runtime-semantics.md#591-can-signals-p1)); `data` is hex |
| `canReplay` | `{ frames: [{ t, id, extended?, data }], speed?, loop? } \| null` | Plays a recording (P1): `t` in ms from its start, `speed` (`1`), `loop` (`false`); `null` stops it |
| `canSimulate` | `{ message, source, on }` | Turns the simulated bus back on (or off) for one message of the data document named `source` (P1) |
| `simulate` | `{ on }` | Turns all simulation on or off: signal waves, CSV sequences and the simulated bus (an extension, [05 § 5.9](05-runtime-semantics.md#59-data-simulation)). `init` can carry `simulate: false` to start without it |
| `vehicle` | `{ displays: [{ matrix, width, height } \| null], light?, closer? } \| null` | The in-vehicle view (an extension, [07 § 7.15](07-editor-ux.md#715-play-mode)): where each display is seen on the page, the first one and then `companions`. `matrix`: nine numbers by rows, from the display's picture (0 to 1 across and down) to CSS px; `width` and `height`: the size its picture is drawn at. `null` instead of a display: it cannot be seen. `light` asks for `displayLight`; `closer`: the key for a closer look is held in the editor. `null`: the flat view |
| `getPicture` | `{ display, width, height }` | Request the `picture` of a display (an extension) |
| `getTexts` | `{}` | Request the `texts` of all displays (an extension) |
| `ping` | `{}` | |

### Player → editor

| Type | Payload |
|---|---|
| `hello`, `ready` | see Handshake |
| `resync` | `{ docId }`: the editor answers with `docSet` |
| `log` | `{ level: "info" \| "warn" \| "error", message, docId?, nodeId?, t }` |
| `trace` | `{ t, kind: "event" \| "trigger" \| "action" \| "state" \| "nav" \| "data", path?, detail }`. `path` is the global instance or node path ([05 § 5.17](05-runtime-semantics.md#517-instance-and-node-paths)). Node events (pointer, drag, scroll, `emit`) are always traced; document-level events only when a trigger handles them; `data` only for explicit writes and overrides, not for simulated signal ticks. At most 200/s; the excess is collapsed into one `{ kind: "dropped", count }` per second. |
| `perf` | `{ fps, frameP50, frameP95, drawCalls, triangles, textureMB, bindings, nodes? }` once per second, while `perfHud`, `perf` or `inspect` is on |
| `picked` | `{ nodePath \| null, paths? }` (Inspect mode tap): the top-most node that can be hit, and every node under the tap, top-most first. A tap on a model in a `viewport3d` picks the scene node, or the glTF part as `…/<modelId>#<part>`. |
| `snapshot` | `{ t, navigators: [{ host, stack }], states: { [instancePath]: { [group]: state } }, values: { [nodePath]: { [prop]: { value, layer } } }, data?: { [dataPath]: value }, overlays?: [{ id, component, path }], feeds?: [{ source, url, state, received }], can?: { seq, frames: [{ seq, t, dir, id, extended, data }], messages: [{ source, name, simulated, silent?, frames }] }, paused?, timeScale?, simulated?, theme?, locale? }`. `theme` and `locale` (what it shows now), `feeds` and `can` are extensions (P1 data feeds and CAN): `can.frames` are the logged frames after `includeCan` (at most 500), `dir` is `sim`, `in` or `out`. |
| `displayLight` | `{ colors: [[r, g, b]] }`: the mean color of each display, linear, up to 5 times a second while it changes and `vehicle.light` is on (an extension) |
| `picture` | `{ width, height, pixels }`: the answer to `getPicture`, 4 bytes per px, the first row at the top; 0 × 0 if there is no such display (an extension) |
| `texts` | `{ displays: [[{ path, text, size, family, quad }]] }`: the answer to `getTexts`, per display the texts that can be seen now. `size`: the font size as drawn, `quad`: the corners of its lines, both in design px (an extension) |
| `look` | `{ kind: "drag", dx, dy }`, `{ kind: "zoom", delta }`, `{ kind: "reset" }` or `{ kind: "close", display \| null }`: input beside the displays of the in-vehicle view (an extension) |
| `error` | `{ code, message }` (fatal: the player stopped) |
| `pong` | `{}` |

### Hot-reload rules (player side)

| Change | Player behavior |
|---|---|
| Prop, param default, trigger, action or binding | Update in place on all live instances of that document. Runtime-layer (L2) values are kept. |
| State group definition | Re-resolve overrides. Each instance keeps its current state if it still exists, otherwise switches to `initial` (no transition). |
| Animation definition | Running instances continue at the same local time with the new tracks. Tracks with the same target and prop keep their lead value; new ones lead from the displayed value. A shorter duration ends the animation at the next phase 7, with its event. A removed animation is released without an event. |
| Node added, removed, moved, or type changed | Rebuild the affected subtree. Nodes that keep their id and type keep their L2 values. |
| Data document | Re-initialize that branch. Overrides are kept. |
| Screen or overlay component on a navigator stack or the overlay stack | Updated in place, or rebuilt at the same path if its root changed. Stacks and open overlays are kept. A removed screen leaves its stack, and a removed overlay component closes its overlay ([05 § 5.8](05-runtime-semantics.md#58-navigation)). |
| Project document (start screen, device profiles, locales, themes) | Full restart |
| Asset | Reload. Nodes keep their state. The old file stays on screen until the new one has loaded; then every placed model, image and environment using it is attached again. Models refresh their override defaults, re-check override names and stop clips the new file lacks (`model.unknownClip`). Only the newest reload of an asset applies; a failed reload shows the asset as failed, like a failed first load. |
| Patch can't be applied | Ask for that document again (`resync`), logged as `info` |

On the editor side, every undoable edit produces JSON patches ([09 § 9.3](09-architecture.md#93-key-interfaces)). The same patches feed undo/redo and the protocol. While Play is running, patches are batched every 50 ms.

## 8.4 On-device preview (P1)

**Enabling.** Toolbar → **Preview on device** (also a command-palette command). The editor starts a local server and shows a QR code and URL, e.g. `http://192.168.1.23:7420/?t=Qm9…`, plus the list of connected devices (name from user agent, IP, fps).

| Aspect | Rule |
|---|---|
| Default | **Off.** Must be enabled per session. Turns off when the project closes. |
| Bind address | The chosen interface: a LAN IPv4 address (default: the first private one), *This computer only* (loopback), or *All interfaces*. Never `0.0.0.0` unless the user explicitly picks *All interfaces*. No UPnP, no internet exposure. |
| Port | 7420 by default (configurable); the next free port if taken |
| Access token | 128-bit random token per enable, in the URL as `?t=<token>`; the device page adds it to every URL it loads. Requests without it get `403`. Disabling and re-enabling rotates it. |
| Capability | **Read-only.** Devices receive the bundle, assets and patches. Devices can send only `hello`, `ready`, `log`, `trace`, `perf`, `picked`, `snapshot`, `resync`, `error` and `pong`; the server drops other types and binary frames. |
| Routes | `GET /` (player page), `GET /player/*` (static player files), `GET /bundle.json`, `GET /assets/<id>`, `WS /ws`. All require the token. `init.bundleUrl` names a bundle version (`/bundle.json?v=<n>`, the last 16 kept); `/bundle.json` is the newest. `/assets/<id>` streams the project file, and its bundle URL carries a version that `assetChanged` changes. |
| Limits | 8 devices (a ninth gets `503`); assets streamed with HTTP range support |
| Controls | Per-device **Disconnect**; **Stop sharing** closes all connections and stops the server |
| Session | Devices get the editor's active device profile, the project's start screen, the editor's preview theme and locale, and `options.perf` (for the fps column). Changing the device profile re-initializes them. |

**On the device**, the player:

- shows a small top-right menu (fullscreen, scale fit/fill/1:1, reconnect); 1:1 is one design px per CSS px, fill covers the screen,
- maps touches to pointer input,
- keeps running if the connection drops, showing a "Disconnected" badge, and reconnects with exponential backoff (max 5 s). Reconnecting starts a new protocol session (`hello` → `init`): the project loads again, and patches missed while disconnected are not replayed.

Screen Wake Lock needs HTTPS, so it is unavailable. The URL page tells the user to disable sleep on the device. Optional self-signed TLS is P2.

## 8.5 External data feed (P1)

A data document can name a WebSocket feed ([02 § 2.13](02-data-model.md#213-data-sources)). The **player** connects to it as a client, which lets a simulator, test rig or bridge script push live values. An address with a space or a backslash is refused: programs do not agree on which computer such an address names.

**Feed → player:**

```json
{ "type": "set", "path": "data.vehicle.speed", "value": 87.5 }
{ "type": "batch", "items": [ { "path": "data.vehicle.gear", "value": "D" }, { "path": "data.vehicle.rpm", "value": 2400 } ] }
```

**Player → feed** (only if `feed.sendWrites: true`): `{ "type": "write", "path": "data.climate.setpoint", "value": 21.5 }`, sent for each successful `setData` under that branch, with the value after the write. Feed writes are not traced, like signal ticks.

**CAN frames (P1)** travel both ways in one shape, so a bridge script can connect any CAN adapter ([05 § 5.9.1](05-runtime-semantics.md#591-can-signals-p1)):

```json
{ "type": "can", "frames": [ { "id": 291, "data": "a00f0300000000", "extended": false } ] }
```

The player decodes incoming frames with the catalog of the feed's document; with `sendWrites`, frames the project writes go out in the same shape. `data` is hex (2 digits a byte, up to 64 bytes).

Rules:

- **The user allows an address before anything connects to it.** A project can come from someone else, and its feed names a computer that this one then calls, and may send what the prototype writes. So an enabled feed that came with the project waits: Play, "Preview on device" and _Play in a Windows program_ start without it, and the player does not hear of it. A bar above the prototype (and the preview dialog, and the Data panel) names the computer and the address, in the letters the network uses and without a password in it, and has **Allow**. Allowing it starts the prototype again, with the feed. An address that the user types in the Data panel, or turns on there, is allowed; Claude cannot turn a feed on ([11 § 11.4](11-agent.md#114-edits)).
- The answer counts for one project folder and one address, and separately for **Send writes**. It is kept on this computer (as a hash, since an address may hold a password), never in the project: a project cannot bring its own.
- Incoming values are applied as **overrides** ([05 § 5.9](05-runtime-semantics.md#59-data-simulation)) in phase 4.
- Paths outside the document's branch, unknown paths and type mismatches are rejected with one `feed.rejected` warning per path. Messages that aren't valid `set`/`batch` JSON are ignored with a warning. `value: null` clears that path's feed override.
- The player auto-reconnects (backoff from 0.5 s, doubling, max 5 s). Connection changes are traced as `feed.open`/`feed.closed` and logged. The Data panel shows each feed's state (`connecting`, `open`, `closed`) with message counts, from `snapshot.feeds`.
- In-editor Play restarts when the set of feeds it connects changes, because the Play page's CSP is fixed when the page loads ([09 § 9.7](09-architecture.md#97-security-and-privacy)).
- In device preview, `127.0.0.1` means the device itself. The editor warns when a feed URL uses loopback while devices are connected.
- CAN frames come through `can` messages (above); `tools/can-bridge/` has an example bridge for python-can, which reaches most USB CAN adapters. Bridges to SOME/IP or VSS are **outside v1**: the feed's JSON shape is simple enough that a short script can adapt them.
- **HmiCraft Player for Windows** (the native engine) connects feeds the same way: in _Play › Play in a Windows program_ those the user allowed, as Play in the editor does, and in a _Deploy › Windows_ folder when its **Data feeds** option is on (off by default, as in web export; `feeds = on` in `player.cfg`). With the option off the package holds no feed's address; with it on, the dialog names the addresses.

## 8.6 Web export (P1)

**File → Export prototype…** (a command-palette command in the File group) writes:

```
export/
├─ index.html
├─ player/            (JS, CSS, WASM for layout)
├─ bundle.json
├─ assets/<assetId>.<ext>
├─ THIRD_PARTY_NOTICES.txt
└─ README.txt         (how to serve and open it)
```

- **Options:** start screen, device profile, theme, locale, data feeds on/off (off by default), and a "Prototype" badge (on by default).
- **Output is deterministic:** the same project and options give byte-identical files.
- **Serving:** must be served over HTTP(S). `file://` is not supported because browsers block `fetch` there; README.txt explains this. The client demo ([07 § 7.25](07-editor-ux.md#725-client-demo)) has the same files inside one page instead.
- No editor metadata (`editor` fields, guides) and no unused assets are exported. An asset is used if its id (for fonts, its family) appears in a bundled document or the project document. `player/decoders/` is included only when a model or `.ktx2` asset is used. With data feeds off, `feed` is removed from data documents; a feed that is not enabled always is. The notes of a CAN catalog are removed too: `catalog` (the DBC file's name) and every `comment`. The packages of a kit and of a Windows deploy follow the same rules.
- The options are stored in a config script in `index.html`.
- The target folder must be empty or hold an earlier export; the earlier export's leftover files go to the trash. A folder inside the project is refused.
- A web export is a **prototype**, not a production runtime. The production runtime is v2 ([10 § 10.6](10-roadmap.md#106-v2-outlook)).

## 8.7 Client demo

_File › Client demo…_ ([07 § 7.25](07-editor-ux.md#725-client-demo)) writes **one** HTML file: the page of § 8.6 in `static` mode with the list of buttons in its config (`demo`), and every other file inside the page.

- **Files:** each is a `<script type="text/plain" data-hmicraft-file="<path>">` with the bytes, packed with gzip, in base64. The page unpacks them (`DecompressionStream`) and hands them to the player with `init` as `bundle`, `assets` and `engine`, as in-editor Play does, so nothing is fetched. The player's script is inline.
- **Opening:** from a disk or from any address. The page needs WebGL2, constructed style sheets and `DecompressionStream`: Chrome and Edge 110+, Firefox 115+, Safari 17+.
- **No network:** the page's content policy (`default-src 'none'`) allows only its own scripts and blobs. The licenses of the software inside are in the page, under **Open-source licenses**.
- **The panel** talks to the player over the in-page channel: `dataWrite`, `dataOverride`, `setOptions`, `navigate`, `control restart`, key events, `getPicture` when a use case is marked, and `getSnapshot` about 8 times a second while it is shown.
- **The list** has the client's name, their logo as a data URL, and for the checklist the project's id and the time the demo was made, under which the browser keeps the marks (`localStorage`).
- **The result** is a page without a script that runs (policy `default-src 'none'`). The editor reads it back from the JSON in `<script type="application/json" id="hmicraft-demo-result">`: `format` `hmicraft.demo-result`, `version` 1, `demo` (`project`, `title`, `client`, `made`), `by`, `at`, `comment` and `cases` (`id`, `name`, `mark` `ok`, `notOk` or null, `comment`); the pictures are the `img[data-case]`. It comes from outside: every value is checked, and only PNG and JPEG data URLs are shown.
- Apart from the time it was made, the output is the same for the same project, list and version of the browser engine that packs it.
