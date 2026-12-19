# @hmicraft/editor

The HmiCraft editor (Tauri desktop app and its web build). See `Docs/spec/07-editor-ux.md`.

```sh
corepack pnpm --filter @hmicraft/editor run dev   # http://localhost:1420
corepack pnpm exec vitest run --project editor
```

## P1 editor features

Decisions taken where the spec is silent are marked _(choice)_.

### Live edit (07 § 7.15)

- **Live edit** is a switch in the Play toolbar and a command-palette command (_Play › Live edit_).
  It is a per-user setting kept in `localStorage`, off by default _(choice)_.
- With it on, **▶ Play** opens to the right of the documents (a split view) instead of as one of
  their tabs; switching it during a run moves the Play tab without restarting the run.
- The design stays editable while Play runs: the Inspector edits the design (it is read-only in an
  ordinary run), and 3D scene keys keep working. The live values of the node picked with
  **Inspect** move to a **Live values** tab beside the Inspector _(choice)_.
- **Selection sync** goes from Play to the design: picking a node with Inspect selects it in its
  document, which opens in the design area. The other way is not synced: one design node can be
  shown many times in a run (instances, repeaters), so there is no single node to outline
  _(choice)_.
- Every edit patches the running prototype through the existing hot reload (08 § 8.3). Structural
  edits follow its rules: adding, removing, moving or retyping nodes rebuilds the affected subtree
  (nodes that keep their id and type keep their runtime values); state group changes re-resolve
  states; animations continue at their local time; project changes (start screen, device
  profiles, locales, themes) and switching the device restart the run. Undo, redo and History
  reverts are ordinary changes and reload the same way.
- Code: `src/play/live-edit.ts`, `LiveEditToggle.tsx`, `LiveValuesPanel.tsx`; Workbench places the
  panels.

### Edit → History (07 § 7.17)

- _Edit › History…_ (command palette) opens the **History** panel beside the Inspector: the
  project's one undo stack, oldest first, each entry with the documents it touched. Undone
  (redoable) entries are dimmed and italic; the current position is marked.
- Clicking an entry undoes or redoes to the state right after it; the first row (_Opened project_,
  or _Oldest kept state_ once the limits dropped entries) is the state before every listed entry.
  Each step is an ordinary undo or redo (`ProjectStore.revertTo`), so dirty state, validation and
  Play follow. Arrow keys, Home and End move between rows. Nothing is persisted.
- Code: `src/panels/HistoryPanel.tsx`.

### Node-rename refactoring (01 § 1.6)

- Renaming a node anywhere (Layers, Inspector, quick fixes, _Edit › Rename node…_) rewrites the
  expressions of its document that read it by name (`nodes.<name>`, `nodes['<name>']`) in the same
  undo entry, on the expression AST (model `renameNode`). Action targets, overrides and tracks use
  ids and never change. A toast says how many expressions were updated.
- **Rename node…** (`F2`, also in the canvas and scene context menus) opens a dialog that
  validates the name, shows the auto-suffixed name when it is taken, and previews every affected
  expression (where, before and after) with an _Update N expressions_ checkbox _(choice: the spec
  asks for no preview)_.
- Code: `src/shell/RenameNodeDialog.tsx`; model: `packages/model/src/node-rename.ts`.

### Binding presets (10 § 10.4)

- The value-kind badge menu (07 § 7.6) offers presets after _Binding…_, by prop type:
  - **Map range…** (numeric props): `mapRange(input, inMin, inMax, outMin, outMax[, true])`;
  - **Format number…** (text props): `'before' + formatNumber(input, decimals[, false]) + 'after'`;
  - **Switch on state…** (any prop but lists/objects): one value per state of a state group of the
    document, `state.g == 'a' ? A : state.g == 'b' ? B : C` (the last state is the else branch).
- The input expression has autocomplete and starts from the prop's current binding. The result is
  checked like any binding before **Apply**; the current value is kept as the `fallback`.
- Code: `src/ui/BindingPresets.tsx`.

### Lint (07 § 7.9)

The P1 rules `lint.lowTextContrast` and `lint.smallTouchTarget` are model rules (see
`packages/model/README.md`); they show in Problems like the others.

### Several windows (07 § 7.2)

- **New window** (`Ctrl+Shift+N`, _File › New window_ in the command palette) opens another editor
  window at the start page; the desktop app only (`PlatformServices.windows`). Each window runs its
  own editor: project session, undo history, Play run, Console and data feeds.
- **One project per window**: a window claims a project folder before opening it
  (`claimProject`); a project already open in another window is not opened twice — that window is
  brought to the front and the start page says so _(choice)_. Closing the project or the window
  releases it.
- Shared by all windows: the recent-projects list and app settings (one `localStorage`), the file
  access scope (the union of the opened folders, 09 § 9.7), and **device preview**, which one
  window owns at a time (another window's _Start_ fails with "running in another window")
  _(choice: one LAN server, one token)_.
- Code: `src-tauri/src/windows.rs` (labels `editor-<n>`, project claims), per-window state in
  `play.rs` (Play CSP feeds by webview label) and `preview_cmd.rs` (server owner), released on
  `WindowEvent::Destroyed`; `capabilities/default.json` lists `editor-*`; `src/App.tsx`.

### Play Inspect in 3D (07 § 7.15)

- With **Inspect** on, a tap on a `viewport3d` picks the model under the pointer inside its scene
  (and the glTF part when the tap hits a named one), not the viewport: `picked.nodePath` is
  `…/n_viewport/n_car#DoorL` (the player shell asks `Player.pick3d`). The Play Inspector shows the
  model's live values with the part's `part.<name>.*` keys first; **Show in editor** opens the scene
  and selects the part (and its model), like a part pick in the scene tab; live edit's selection
  sync does the same. Hovering and highlights outline 3D nodes by their projected world bounds.
- Code: `apps/player/src/inspect3d.ts`, `src/play/node-path.ts` (`#part`), `PlayInspector.tsx`.

### OpenEXR environments (02 § 2.12)

- `.exr` imports as an environment map (Assets › Import, drag and drop): single-part scanline or
  tiled images with half or float `R`/`G`/`B` (or `Y`) channels, any OpenEXR compression three.js
  decodes, latitude-longitude (equirect). The importer reads only the header and the chunk table
  (`src/project/hdr.ts` `readExrHeader`, `exrTruncation`) and stores `stats` like for `.hdr`
  (tiled mip levels count as stored levels). Multi-part, deep, cube-map (`envmap` = cube), ripmap,
  subsampled and `UINT` files are refused with a message.
