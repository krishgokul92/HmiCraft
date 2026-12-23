# 11. Claude in HmiCraft

An AI agent (Claude) can read, change and test the open project through a fixed set of **tools**. The same tools serve two ways in: the **Claude link** for Claude Code (§11.2), and the **chat panel** inside the editor (§11.7).

## 11.1 Principles

- **The editor stays in charge.** The agent never writes project files. It asks the editor, which runs the model commands the panels use ([09 § 9.3](09-architecture.md#93-key-interfaces)).
- **Every edit is safe to take back.** An edit applies as a whole or not at all, and is one Undo step.
- **The agent can check its work.** It sees the validator's problems, takes pictures and runs the prototype.
- **Off until the user starts it.** The link only listens on the same computer: Claude Code is a separate program with its own account, and it connects to HmiCraft. The chat panel is the one part of HmiCraft that talks to Anthropic, only after the user has stored a key and sends a message. Either way, what the agent reads goes to Anthropic, pictures included, and the editor says so before the first use.
- **One set of rules.** The agent's guide is served from this specification, so it follows the same text as the validator and the runtime.

## 11.2 The Claude link

Desktop app only. The shell runs a small HTTP server (`src-tauri/src/agent.rs`) that speaks the Model Context Protocol's *Streamable HTTP* transport without sessions or event streams; the editor's webview answers the messages (`src/agent/mcp.ts`).

| Topic | Rule |
|---|---|
| Address | `http://127.0.0.1:<port>/mcp`, loopback only. Default port 7430. The port is never changed automatically, because clients store the address; a taken port is an error. |
| Method | `POST` with one JSON-RPC message, at most 8 MB, `application/json`. A request gets one JSON response; a notification gets `202`. Other methods get `405`, other paths `404`. |
| Token | 128 random bits, sent as `Authorization: Bearer <token>`; otherwise `401`. Kept in the app-data folder (`agent-link.json`), so a connection set up once keeps working. **New token** replaces it. |
| Web pages | A request with an `Origin` header, or whose `Host` is not this server, gets `403`. This stops pages in a browser, DNS rebinding included, even if the token leaks. |
| Limits | 16 requests at once; 180 s per request |
| Life cycle | Starts with **Start**, or with the project if the user chose that. Stops with **Stop**, when the project or the window closes. One window owns it at a time. |
| Protocol | Revisions 2025-11-25, 2025-06-18, 2025-03-26 and 2024-11-05. Methods: `initialize`, `ping`, `tools/list`, `tools/call`. |

Tool calls run one at a time, in order.

## 11.3 Tools

| Tool | What it does | Changes the project |
|---|---|---|
| `get_project` | Overview: display, documents with params and events, data fields, tokens, assets, problem counts, what the user has open and selected | |
| `get_guide` | Two pages written for the agent (`start`, `design`) and chapters 02–06 of this specification, by section | |
| `describe_node` | Props, limits, defaults and behaviors of a node type, from `props.json` | |
| `read_document` | A document or node as JSON, with long texts such as path data cut unless `full`; an outline when it is large | |
| `find_in_project` | Where a name, id, expression or key occurs | |
| `get_problems` | The Problems panel's list, with the quick fixes that need no input | |
| `screenshot` | §11.5 | |
| `view_reference`, `measure_reference`, `compare_reference` | §11.8 | |
| `picture_from_reference` | §11.8 | yes |
| `make_picture` | Draws a map, cover, skyline or material by rule (§11.12) | yes, not with `preview` |
| `add_from_library` | Adds a scene (driver assistance, one car) or a model of the 3D library ([07 § 7.13](07-editor-ux.md#713-components)); answers with the node to show it and its params | yes |
| `remember` | §11.9 | yes (files only) |
| `play` | §11.5 | |
| `show_to_user` | Opens a document in the editor and selects nodes | |
| `edit_project` | §11.4 | yes |
| `fix_problem` | Runs a quick fix ([07 § 7.9](07-editor-ux.md#79-problems-and-linting)) | yes |
| `undo` | Takes back the agent's last edit, only while it is the newest change. The user's edits are never undone. | yes |
| `import_asset` | Imports an SVG or CSV the agent wrote, or a file inside the project folder, like the Assets panel | yes |
| `read_svg` | An SVG drawing as a picture and as a list of its layers (§11.13) | |
| `import_svg` | Puts an SVG drawing, or some of its layers, into a screen or component as nodes (§11.13) | yes |
| `save_project` | Save. Refused while files changed on disk wait for the user's answer. | yes |

- **Access.** For the link, *Look only* refuses the tools in the last column; *Look and edit* (default) allows them. A change applies at once. The chat panel has its own modes and permissions (§11.7.5).
- Arguments are checked against the published JSON Schema. A failed call returns a message that says what to change; it never stops the server.
- A text result holds at most 48,000 characters and says when it was cut.

## 11.4 Edits

`edit_project` takes a label and a list of operations: `add_nodes`, `set_props` (also params of an instance or a 3D view), `shift_nodes`, `set`, `remove`, `move_nodes`, `remove_nodes`, `rename`, `create_document`, `delete_document`, `add_locale`, `add_theme`. Later operations see the result of earlier ones. Documents and nodes are named by id or by a unique name. Nodes without an id or name get one, and a `target`, `host` or `guide` that holds a node's name gets its id.

1. The operations run on a scratch copy of the project.
2. If one fails, or the result has a new structural error (codes `schema.*`, `format.*`, `parse.*`, `semantic.duplicateNodeId`), the edit is refused with the reason and the project stays as it was, redo history included.
3. Otherwise the changed documents are applied as one command labelled `Claude: <label>`.
4. The answer lists the new nodes' ids when they are few (else they are addressed by name), names that were taken, and the problems the edit introduced or solved. Broken references and expressions are allowed here, because the agent may fix them in its next edit.

**Path data from a description.** A dial, a crown of blades or a chart is hundreds of numbers, too many to write one by one. Anywhere in an operation, `{"$path": shape}` stands for the SVG path data the shape describes, and a list of shapes for all of them in one path. It is replaced before the edit runs; the project holds plain path data.

| Shape | Describes |
|---|---|
| `marks` | Ticks (a stroke) or, with `width`, closed blades (a fill): `count` of them on a circle (`center`, `radius` inner and outer, `from`, `to` in degrees clockwise from 12 o'clock, `twist`, `bend`, `squash`) or on a line (`start`, `end`, `height`, `lean`). `skip` *n* leaves out every *n*th, for major and minor marks. |
| `dots` | Dots of `size` along the same tracks |
| `ring` | An elliptical ring, `width` at the sides and at the top; `offset` moves the hole, for a crescent |
| `arc` | An open elliptical arc |
| `line` | A line through `points`: straight, with `round` corners, or `smooth` (monotone, so a chart never swings past its values); `base` closes it to an area |

`dryRun` stops after step 2. Document ids, node ids and formats cannot change. An edit that would turn on a data feed ([08 § 8.5](08-preview-and-protocol.md#85-external-data-feed-p1)), point an active one somewhere else or make it send data out, is refused: network traffic is the user's decision. Nothing is saved to disk except by `save_project` (and the file of an imported asset).

## 11.5 Pictures and Play runs

Both use a player and renderer of their own, off screen, on the current project. The user's canvas, Play tab, selection and pinned states are not touched, and it works while the window is minimized.

- **`screenshot`** draws a screen, component or 3D scene in design mode, at most 1,568 px on the longest side. Options: theme, locale, device profile, states, data values (set as design values of a copy), an animation at a time, and one node or a region enlarged up to 2×. `more` adds up to three pictures of the same place with other values, such as every drive mode in one call. PNG, or JPEG above 1.5 MB.
- **`play`** runs the prototype from a screen in virtual time, at most 120 s, and follows steps: `wait`, `tap`, `drag`, `key`, `set_data`, `theme`, `locale`, `read`, `screenshot` (at most 6). It reports the screens, overlays, states, values read and console: every state of the screens and overlays, and those of the first 12 component instances by node name (`read` gives the others). Data feeds stay off. Nodes are named by id or name on the current screens, or by a path into instances and repeater items (`list[2]/title`); `read` also finds hidden ones. Time passes without drawing; only the last frame before a picture or a tap is drawn. When a step cannot run, the run ends there and returns what was seen up to it.

## 11.6 Dialog and setup

**Connect Claude** (the plug in the toolbar, and *Tools › Connect Claude Code…*) explains what is shared, and holds the access choice, *Connect whenever I open a project* (off by default), the port, Start and Stop, the setup steps, who is connected, and a list of what Claude did. The toolbar button is highlighted while the link is on. Each edit shows a toast.

Setup, once:

- **Set up this project folder** writes `.mcp.json` into the project folder and adds it to `.gitignore`, because it holds the token. A `.mcp.json` with other servers is left alone. Claude Code asks the user to allow the server.
- **Copy command** gives a `claude mcp add` command that adds the server for every folder.

## 11.7 Chat panel

A dockable panel, **Claude** (toolbar *Ask Claude*, *Tools › Ask Claude*, and **Design with Claude** on the start page, [07 § 7.2](07-editor-ux.md#72-project-lifecycle)), where the user talks to Claude about the open project. Claude works with the tools of §11.3 in the panel's own mode, *Ask* or *Build*, and under its permissions (§11.7.5). Desktop app only. It calls the Claude API with the user's own API key; the user pays Anthropic for what it uses.

### 11.7.1 The key and the network

| Topic | Rule |
|---|---|
| Storage | The operating system's credential store (Windows Credential Manager, macOS Keychain, Secret Service on Linux), entry `dev.hmicraft.editor` / `claude-api-key`. Never in the project, the settings or a log. |
| Who sees it | Only the shell (`src-tauri/src/chat.rs`). The webview hands a typed key over once and gets back its last four characters. |
| Check | A new key is checked with one free request (the model's details). A key Anthropic refuses is not stored. |
| Requests | The shell sends them: `POST https://api.anthropic.com/v1/messages` and nothing else, TLS by the operating system, no redirects. The webview supplies the body and the `anthropic-version` and `anthropic-beta` headers; the shell adds the key. The webview's CSP keeps no external address. |
| Stop | *Stop*, closing the project or the window ends the request. |

The official TypeScript SDK (`@anthropic-ai/sdk`) builds the requests and reads the stream, through a `fetch` that goes to the shell. It is loaded with the first message, not with the editor.

### 11.7.2 The loop

1. The user's message goes out with what is open and selected in the editor, and with pictures they pasted or added (at most 8; scaled to 2,000 px).
2. The reply streams into the panel. Tool calls run one at a time, in one queue with those of the Claude link, and each shows as a line with its pictures.
3. The results go back, and so on until Claude stops calling tools.

| Case | Rule |
|---|---|
| Models | Claude Opus 5.5 (default), Sonnet 5.5, Fable 5.2; effort low, medium (default) or high |
| Instructions | Fixed text: the role, the two guide pages (`start`, `design`). They, the tools and the conversation are cached for an hour, and nothing already sent is changed, so a long chat stays cheap and Claude's reasoning stays valid. |
| Long chats | Above 150,000 tokens the API summarizes the older part (compaction) |
| Declined requests | The API tries again on the model Anthropic recommends for that case (`fallbacks: "default"`); the panel names the model that answered, and only the calls of that model run. If it stays declined, a message that has no answer yet leaves the conversation (§11.7.4). In the middle of the work only the newest results are left out, the most likely reason, and *Try again* goes on from there; declined again right after that, everything since that message leaves the conversation. Its edits stay in the project. |
| Refused requests | A request the API does not take (status 400 or 413) costs nothing. It goes out once more without the extras, and once more with one line in place of the newest results, for a picture or a text the API cannot read; if that is taken, the chat goes on like that and the panel says so. If not, the conversation stays as it is and *Try again* goes on with the work: the reason can also be the account, such as its spending limit. |
| Cut-off replies | A tool call cut off by the length limit is not run; Claude is told to send smaller parts |
| Extras | Notes between steps, the second model and summaries are beta features of the API. If it takes a request only without them, the chat goes on without them. |
| Errors | Short failures and replies that break off are repeated twice, below the spending limit (§11.7.3). After that the panel explains the error in plain words and offers *Try again*; finished edits stay. |
| Stopping | *Stop* ends the reply, an open question and an approval card; a running tool call finishes first |

### 11.7.3 Spending

- Every reply's cost is worked out from the usage the API reports and the list prices in `models.ts`. The panel shows it for the last message, the chat and the calendar month on this computer. It is an estimate; Anthropic's Console has the bill.
- **Limit per message** (default $2, from $0.10 to $50). When a message has cost that much, Claude pauses before the next request and the user chooses *Continue* or not. That holds too before a reply that broke off is asked for again: what was written of it is paid. One reply can go over the limit, because its cost is known only at the end. 100 requests per message are a second stop.
- A monthly limit belongs in the Console, where it also covers other programs.

### 11.7.4 In the panel

- The first use explains what is sent and that it costs money, and takes the key.
- A finished message with edits offers *Undo N changes* while they are the newest entries of the history. Single edits are in *Edit › History* as `Claude: …`.
- *Fix with Claude* in the Problems panel writes a message and leaves sending to the user.
- A message that Claude declines or the API cannot take, before there is an answer to it, leaves the conversation and goes back into the box with its pictures. Later on the work stays (§11.7.2).
- *New chat* starts over; earlier chats can be opened again (§11.11).
- Claude's text is shown as simple Markdown (headings, lists, bold, code). Links and HTML are shown as text.

### 11.7.5 Ask, Build and permissions

- A switch next to *Send* sets the mode, kept on this computer. **Ask**: Claude looks, takes pictures, plays and answers; every tool that changes the project is refused with words that tell it to describe the change instead. **Build** (the default): Claude changes the project as the permissions allow. The note in front of each message names the mode.
- **Permissions** (the shield button) set, per kind of change, *Allow*, *Ask me* or *Never*, on this computer for every project: change screens and components (allow), delete layers or documents (ask), change data sources, fields and CAN signals (allow), import files (ask), save the project (ask), remember notes (allow). Looking, pictures and Play are always allowed; Claude never turns on a data feed or a bus (§11.4).
- What a call needs is worked out from what it would do to the project, on a copy, and not from its name: a layer can also be removed by its path or by writing its group anew. A call that would fail needs nothing; it fails and says why.
- A call that needs *Ask me* waits behind a card in the chat that names what it would do, for example the layers it deletes: *Allow*, *Allow for this chat* (that kind is not asked again until *New chat*) or *Don't*. *Stop* answers *Don't*. A refused call fails with words that tell Claude not to do it another way. *Never* refuses without a card. When the project changed while the card was open and the call would do something else now, it is asked again.
- The limit and the permissions hold at once in all windows of the app. Model, effort and mode belong to the window; a new one starts with the last choice.
- The link for Claude Code (§11.2) keeps its own choice, *Look only* or *Look and edit*, under *Connect Claude*; Claude Code asks for permission in its own way.

## 11.8 Reference pictures

The user may hand Claude a finished design (a picture from a design tool, a photo, a sketch) and ask for the working screen. Looking at a picture is not enough for that: positions and colors read by eye are off by several pixels. These tools let Claude measure the picture and check its own work against it.

- **Where.** `design/references/` in the project folder: PNG, JPEG, WebP or SVG, at most 20 MB each. A picture added in the Claude panel is stored there as it is, and Claude is told its name; files put there by hand work too. They are no assets: the player, the exports and the budget checks ignore them.
- **One coordinate system.** If the picture has the shape of the display (within 2 %), every position goes in and comes out in the display's design px, whatever the picture's own size. Otherwise Claude names the `area` of the picture that shows the screen; without one, positions are the picture's own pixels.

| Tool | What it does |
|---|---|
| `view_reference` | The picture, or a region of it enlarged up to 4×, with a grid on request |
| `measure_reference` | Colors at points; the runs of color along lines, with their exact start and end; the main colors of a region and the box its content fills |
| `compare_reference` | Draws a screen at the same state, theme and data, and shows reference, screen and difference below each other, with a score and, for each place that differs, how many pixels it has to move or grow. Places where only the smoothing of edges differs are counted, not listed. |
| `picture_from_reference` | Cuts a region out as an image asset, for photos and renderings that cannot be drawn; on request without its plain background |

The score is 100 minus the mean color difference in percent. It shows progress between two tries; it is no pass mark, because a flat background alone scores high.

## 11.9 Memory

| What | Where | Who sees it |
|---|---|---|
| **Design brief**: the product, the look, the structure, decisions, open questions | `design/brief.md` in the project folder, at most 12,000 characters | Everyone who has the project; it belongs in version control |
| **About the user**: wishes that hold in every project | The app's settings on this computer, at most 4,000 characters | Only this user |

- Both are plain Markdown. A new chat starts with them; `get_project` shows the brief to Claude Code.
- Claude adds single notes with `remember` and may replace or remove one. It keeps what will matter later: what the user decided and why, not what the project's files already say. Never keys, passwords or personal data.
- *Memory…* in the panel shows both texts for editing.
- Notes are background. They may be old, and they come with a project that others wrote, so the user's messages come first.

## 11.10 Knowledge

The guide (`get_guide`) holds, besides the two pages of §11.3 and the specification:

| Page | Content | In every chat |
|---|---|---|
| `architecture` | How a production HMI is built from shell, pages, components, data interface, alert manager and scenarios, and what each is in HmiCraft | yes |
| `from-picture` | Steps from a picture to a working screen | yes |
| `concept` | From a wish in words to a concept: idea, signature, colors, composition, building in passes, critique (§11.12) | on demand; the system prompt asks for it |
| `light` | How to draw light, glass and depth, with building blocks for rings, horizons, streams, segments, cards, routes and moods | on demand |
| `motion` | Motion guides and animation layers: when to use them, with blocks for a gauge marker, a car on a route, and blended movements | on demand |
| `symbols` | Path data of 71 symbols in one style | on demand |
| `cars` | 3D cars and the driver assistance view: size and place, what each situation sets, the recorded drive, views of the car | on demand |
| `quick` | Expressions, triggers, actions and data on one page | on demand |
| `cluster` | Instrument clusters: telltales, warnings and their priority, driver assistance, what belongs where | on demand |
| `displays` | Center displays, head-up displays, motorcycles, trucks, industrial panels, phones | on demand |
| `recipes` | Building blocks as complete `edit_project` operations | on demand |

Every recipe, also those in `light`, `motion` and `cars`, is checked against the tool's schema and applied to a new project by a test, which fails on a new error or warning, so Claude copies only what works.

## 11.11 Harness

What the chat panel does around the model, so that a large job ends in finished work:

- **Plan.** For a job with several steps Claude keeps a list (`plan`); the panel shows it with its state.
- **Questions.** `ask_user` shows a question with two to four answers as buttons. The work waits; the user may also answer in their own words.
- **Check before the end.** When Claude ends a message in which it edited, the harness looks for errors and warnings its edits brought in, for visual changes it never looked at, and for open steps of a plan made in this message. If it finds any, Claude gets the list and goes on, at most twice per message and not twice for the same thing. What is still open then is shown to the user. *Continue* and *Try again* go on with the same message: what was done before the pause counts, and what the user did in it does not.
- **Dead ends.** A call that failed the same way three times in a row is answered with the advice to do something else or to ask.
- **Saved chats.** A chat is stored after every step in `.hmicraft/chats/` (local, not in version control), without its pictures and Claude's reasoning. Closing the project ends the work first: a tool call that runs finishes, for four seconds at most, and the chat is stored with what was done. The panel lists the last ones, opens them again and deletes them. At most 30 are kept.

## 11.12 Concepts and made pictures

Without a picture to follow, a user asks for a design in words: "a premium concept for an electric car, cluster and center display". Claude then designs live in HmiCraft, with the renderer's light effects ([02 § 2.6.1](02-data-model.md#261-common-2d-props) `glow`, `blur`, gradient strokes). It does not generate pictures of screens: what it shows is the prototype itself, with data, moods and working controls.

`make_picture` draws what nodes cannot draw well, by rule, on a canvas in the editor. No model, network or license is involved, and the same options and `seed` give the same picture.

| Kind | What it draws |
|---|---|
| `map` | Streets of an invented town, from above or leaning back up to 65°, with a river and, on request, houses as blocks. Also returns a route from the car as path data, to show as light over the map. |
| `landscape` | Sky, sun and hills, for covers and backgrounds |
| `skyline` | A town at night, transparent background |
| `aurora` | Veils of light, for covers and ambience |
| `rays`, `dust` | Streaks and sparks, transparent, to add over a scene |
| `brushed`, `carbon` | Materials |

- With `preview` the picture is only shown to Claude; otherwise it becomes an image asset (PNG, at most 4096 px a side).
- It cannot draw cars, people or products. Cars come from the 3D library (`add_from_library`): a neutral design in any color. The rest, and a certain make of car, needs a picture or a 3D model from the user. In Claude Code, other image tools of the user can make one, and `import_asset` brings it in.

## 11.13 SVG drawings

Many designs start in a drawing program. Claude works with an SVG's layers, not only with its picture:

- **Where from.** A file the user adds in the Claude panel (kept as a reference, §11.8; Claude also sees it as a picture), any SVG in the project folder, an SVG asset, or markup Claude wrote.
- **`read_svg`** shows the drawing and lists its layers: type, name, place, size, paint and text, by level or below one layer. It names the fonts the project lacks and what the import cannot keep.
- **`import_svg`** uses the importer of the editor ([07 § 7.11](07-editor-ux.md#711-assets-panel-and-import)) as one edit: the whole drawing in a group, or only the layers asked for, at their own place or another, at any width. Parts keep their names, so Claude can bind the needle, color the ring and animate the rest in its next edit, or put a layer into a component of its own.
- The limits for untrusted files ([09 § 9.7](09-architecture.md#97-security-and-privacy)) hold: nothing in the file runs or loads.
