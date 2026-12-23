# Tutorial: build the Drive Demo

This tutorial builds the golden demo, **Drive Demo** ([10 § 10.2](../spec/10-roadmap.md#102-golden-demo)), in the HmiCraft editor: a 1920 × 1080 center display with a tab bar on the left and four pages (Home, Media, Vehicle and Settings), simulated vehicle data, a 3D car, day and night themes, and English and German.

The finished project is the bundled sample: on the start page, choose **Samples** › **Open sample**. Keep it open in a second window (**File › New window**, `Ctrl+Shift+N`, desktop app) if you want to compare as you go.

It takes about one working day. The **Learn** panel (command palette › **Help: Learn panel (tutorial)**) has a shorter, ten-step version that builds a mini demo in about 30 minutes; do it first if HmiCraft is new to you.

> **Every step is done in the editor.** No step needs a JSON edit. Earlier versions of this tutorial marked steps the editor could not do yet; they are listed, all done, in [Gaps](#gaps) at the end.

## How to read the steps

- **Bold** text is a label you see in the editor: a button, menu item, panel, section or field. `Code` is something you type.
- There is no menu bar. Commands live in the **command palette** (`Ctrl+Shift+P`), written here as *palette › Group: Command*. `Ctrl+P` opens a screen or component by name.
- Every Inspector field has a **value-kind badge** on its left: **•** literal, **◆** token, **文** translated, **ƒ** binding. "Bind `x` to `expr`" means: click the badge beside `x`, choose **ƒ Binding…**, type `expr` and press **Enter**. "Set `x` to the token `t`" means: badge › **◆ Token…** › pick `t`. "Translate `x` as `key`" means: badge › **文 Translated…** › pick `key`, or click **New key…** to create it.
- Numeric fields accept arithmetic (`1696 - 80`). Drag a field's label to scrub it.
- Triggers: select the node (or tick **Document** in the Triggers panel for the screen's own triggers), click **+ Trigger**, pick the **Event**, then add actions from the **+ Add action…** dropdown, which is grouped (*State*, *Navigation*, *Data*, *Animation*, *3D*, *Overlay*, *Theme & locale*, *Flow*, *Debug*). "`activated` › Navigation › **Navigate**" means: event `activated`, then **+ Add action…** › **Navigate** from the *Navigation* group. Action arguments are forms: pickers, number fields and a **transition** row (kind, **ms**, easing button). Arguments that can also be a token, a translated string or a binding have the same value-kind badge as Inspector fields. A `target` list includes the nodes inside instances and viewports (`viewport › mainCam`, marked **⚠**); **⌖** picks the target on the canvas instead.
- Save often with `Ctrl+S`.

| Part | What you build | Time |
|---|---|---|
| [1](#part-1--project-assets-and-screens) | Project, assets, screens | 20 min |
| [2](#part-2--data) | Data sources and the drive-cycle recording | 30 min |
| [3](#part-3--the-shell) | Left tab bar, navigator node, brightness dim | 40 min |
| [4](#part-4--home) | Clock, gauge, gear indicator, range, day/night, states, intro animation | 90 min |
| [5](#part-5--media-and-now-playing) | Track list and Now Playing | 60 min |
| [6](#part-6--vehicle) | 3D car scene, camera presets, paint, doors | 75 min |
| [7](#part-7--settings) | Language, brightness, units, speed source, reset dialog | 45 min |
| [8](#part-8--global-behavior) | Escape, the speed-warning toast on every page, the gear selector | 30 min |
| [9](#part-9--german-themes-and-the-acceptance-checks) | German, themes, acceptance checks | 40 min |

## Part 1 — Project, assets and screens

### 1.1 Create the project

1. On the start page, click the **Center display** tile.
2. Type `Drive Demo` as the **Name**. **Change…** picks another folder for new projects.
3. Click **Create project**.

The project opens on its **Home** screen. The template provides:

- the device profile **Center display**, 1920 × 1080, `embedded` class (**⚙** in the toolbar opens **Project settings** › **Device profiles**, where you can add others, such as a phone, and edit their size and budgets);
- the `day` and `night` themes, with `night` as the default;
- the standard tokens and en-US strings;
- the 17 standard components, under **Components** › `std` in the Project panel;
- the Inter font.

### 1.2 Import the assets

The demo's 3D car, studio environment and drive-cycle recording are original files that ship with the sample. In the HmiCraft repository they are in `samples/drive-demo/assets/`. In the desktop app, open the sample (**Open sample**), right-click `car.glb` in its **Assets** panel and choose **Reveal in file manager**: the folder above holds `models/`, `environments/` and `data/`.

1. Open the **Assets** panel: its tab is in the bottom dock, behind **Timeline** (or *palette › Go: Show Assets panel*).
2. Click **Import…** and choose these files, or drag them from the file manager onto the panel:
   - `models/car.glb`
   - `environments/studio.hdr`
3. The toast **Imported 2 assets** appears. The panel shows both files as tiles, with their file size and estimated GPU memory:
   - `car.glb`: a glTF car. Click its tile: the asset inspector beside the grid lists its materials (among them `Paint`), its nodes (`DoorL`, `DoorR`, …) and its `DoorsOpen` clip;
   - `studio.hdr`: the studio environment map.

The files are also listed under **Assets** in the Project panel; clicking one there shows it in the Assets panel. If you re-export a file from another tool, the editor reloads it within a second, and **Re-link…** in the asset inspector replaces a file while keeping every reference to it.

The CSV recording is imported from the Data panel in [2.2](#22-the-drive-cycle-recording).

### 1.3 Create the screens

1. Click **+ Screen** in the Project panel. Name it `Shell`, then repeat for:
   - `media/Library`
   - `media/Now Playing`
   - `Vehicle`
   - `Settings`

   A name typed as `folder/Name` puts the screen in a subfolder: `Library` and `Now Playing` go to `screens/media/`, and the Project panel shows them as `media/Library` and `media/Now Playing`. Folders only organize the files; they make no difference to the prototype.
2. Right-click **Shell** in the Project panel and choose **Set as start screen**. Shell now shows ★. (**Project settings** › **General** › **Start screen** does the same.)

The Shell fills the display. The other screens are pages: they are shown in the Shell's navigator node, to the right of a 224 px tab bar, so they are 1696 × 1080. Give each page that design size:

3. Open **Home** from the Project panel. With nothing selected (or the root selected in Layers), the Inspector shows the **Screen** section. Set **design width** to `1696` (you can type `1920 - 224`) and leave **design height** at `1080`.
4. Do the same for **Library**, **Now Playing**, **Vehicle** and **Settings**. Leave **Shell** at the device size, 1920 × 1080.

A page is laid out against its design size: when the navigator node or another device profile gives it a different size, its content adapts through its constraints.

## Part 2 — Data

The demo reads three data sources:

| Source | Field | Kind | Type | Value or settings |
|---|---|---|---|---|
| `vehicle` | `speed` | signal | number | wave `sine`, min 0, max 180, period 20000 ms, design value 88 |
| | `gear` | value | string | `P`, written by the shell (Part 8) |
| | `rangeKm` | value | number | 412 |
| | `doorsOpen` | value | boolean | false |
| | `cycleSpeed`, `cycleRpm`, `cycleSelector` | sequence | number | from `drive-cycle.csv` (2.2) |
| `media` | `tracks` | value | list | 30 tracks: `id`, `title`, `artist`, `durationMs`, `duration` |
| | `currentIndex` | value | integer | 0 |
| | `progress` | signal | number | wave `ramp`, min 0, max 1, period 215000 ms, design value 0.35 |
| `settings` | `brightness` | value | number | 80 |
| | `units` | value | string | `kmh` |
| | `speedSource` | value | string | `sine` |

### 2.1 Sources and fields

1. Open the **Data** panel (a tab beside Layers). The project has no data sources yet. Click **+ Data source**, type `vehicle` and click **Create source**. The source is saved as `data/vehicle.data.json`, and bindings read it as `data.vehicle`.

   The Project panel's **+ Data** button and *palette › Project: New data source…* create sources too. A name must be an identifier (letters, digits and `_`); the form says so when it is not, or when the name is taken.
2. Create `media` and `settings` the same way, with **+ Source** in the Data panel toolbar.
3. Add the fields. For each row of the table below, click the source's row in the tree, click **+ Field**, type the **Name**, choose the **Kind** and, for a value, the **Type**, and click **Add field**. The new field is selected and its form opens under the tree; fill in the last column there.

   | Source | Name | Kind | Type | In the field's form |
   |---|---|---|---|---|
   | `vehicle` | `speed` | signal | — | **Wave** **sine**, **Min** `0`, **Max** `180`, **Period ms** `20000`, **Design** `88` |
   | | `gear` | value | string | **Value** `P` |
   | | `rangeKm` | value | number | **Value** `412` |
   | | `doorsOpen` | value | boolean | leave **Value** unticked (false) |
   | `media` | `tracks` | value | list | the 30 tracks, step 4 |
   | | `currentIndex` | value | integer | leave **Value** at `0` |
   | | `progress` | signal | — | **Wave** **ramp**, **Min** `0`, **Max** `1`, **Period ms** `215000`, **Design** `0.35` |
   | `settings` | `brightness` | value | number | **Value** `80` |
   | | `units` | value | string | **Value** `kmh` |
   | | `speedSource` | value | string | **Value** `sine` |

   A form field takes effect when you press **Enter** or leave it, and each change is one undo step. Leave **Writable** ticked on every value field: the shell and the Settings page write `gear`, `currentIndex`, `brightness`, `units` and `speedSource` with **Set data**. Leave **Design** unticked on value fields, so the design canvas shows their value. A signal's **Design** is the value the canvas shows instead of the mid-range; the sparkline under the form previews the wave as you change it.
4. **The 30 tracks.** Click the `tracks` row, then **Edit items…** next to **Value**. In the **Items of data.media.tracks** dialog:
   1. Click **Paste rows…** and paste the CSV of [Appendix C](#appendix-c--tracks) into the box, header line first.
   2. Click **Add rows**. The table shows 30 items in five columns: `id`, `title`, `artist` and `duration` hold text, `durationMs` numbers.
   3. Click **Apply**. The tree shows `[30 items]`.

   Rows copied from a spreadsheet (tab-separated) paste the same way. In the dialog, **+ Item** adds a row, ↑ and ↓ move one, ⧉ duplicates it and ✕ deletes it; **+ Column…** adds a key to every item. **Copy as CSV** copies the items, for example from the sample's `media.tracks` into your project.

### 2.2 The drive-cycle recording

`drive-cycle.csv` is a 2-minute drive recorded every 0.5 s. Its columns are `t_s` (time in seconds), `speed_kmh`, `rpm`, `gear` and `selector`, the gear lever: 0 = P, 1 = R, 2 = N, 3 = D.

1. In the Data panel toolbar, click **Import CSV…** and choose `data/drive-cycle.csv` from the sample's assets.
2. The bind panel opens under the tree:
   - **Time**: choose `t_s`.
   - **Loop**: ticked.
   - **Into**: `data.vehicle`. (**Into** also offers **New data source…**, which creates a source with the sequences in one step; the empty Data panel has **Import CSV…** too.)
3. Tick `speed_kmh`, `rpm` and `selector`, and name them `cycleSpeed`, `cycleRpm` and `cycleSelector`. Leave `gear` unticked.
4. Click **Create 3 sequences**.
5. Click the `cycleSelector` row and set **Interpolate** to **step**: the lever jumps from one position to the next. Check that **Unit** is **seconds** for all three fields.

### 2.3 The external feed (optional)

Click the `vehicle` source row and type `ws://127.0.0.1:9100` as the **Feed URL**. Leave **Enabled** off. `samples/tools/feed-sim.mjs` is a small feed server for trying it.

## Part 3 — The shell

Open **Shell** from the Project panel. Select the root in Layers and set its `fill` (Inspector › **Appearance**) to the token `color.surface`.

### 3.1 The left tab bar

1. Drag **TabBar** from **Components** › `std` onto the canvas. In Layers, double-click the new node and rename it `tabs`.
2. In **Size & position**:
   - set `x` and `y` to `0`;
   - set the `width` mode to **Fixed** and type `224`;
   - set the `height` mode to **Fixed** and type `1080`;
   - in the constraint widget, set **Vertical** to **topBottom**.
3. In **Params**:
   - set `orientation` to **vertical**. The tabs stack in a column, the divider moves to the right edge and the selection marker becomes a bar.
   - Translate `tab1` to `tab4` as new keys:

     | Param | Key | en-US text |
     |---|---|---|
     | `tab1` | `nav.home` | Home |
     | `tab2` | `nav.media` | Media |
     | `tab3` | `nav.vehicle` | Vehicle |
     | `tab4` | `nav.settings` | Settings |

     With **New key…**, the field's current text becomes the en-US string: type the label in the field first, then translate it.
   - Leave `selectedIndex` at `0`.

### 3.2 The navigator node

1. Drag **Home** from **Screens** onto the Shell canvas. This creates a navigator node whose initial screen is Home. Rename it `host`.
2. In **Size & position**:
   - set `x` to `224`, `y` to `0`;
   - set **Fixed** `width` `1696` and `height` `1080`;
   - set the constraints **Horizontal** to **leftRight** and **Vertical** to **topBottom**.
3. The Inspector's **Navigator** section shows **initialScreen**: **Home**. To start the host on another screen later, pick it there; **Open Home** opens the screen it shows.

### 3.3 Tabs switch pages

Select `tabs`, open the **Triggers** panel and click **+ Trigger**.

1. Set the **Event** to `changed`. This is the TabBar's own event; its `event.index` is the tab number, starting at 0.
2. Add four actions from **+ Add action…** › *Flow* › **If**, one per tab. For tab *i* (0 to 3):
   - In the **If**, type `event.index == i` as `when`.
   - In its `then` list, add *Navigation* › **Navigate** and set:
     - `to`: **Home**, **Library**, **Vehicle** or **Settings**;
     - `host`: `host`;
     - `mode`: **reset**;
     - `transition`: kind **fade**, then type `200` in **ms** and press **Enter**. Leave the easing at **Project default**.

`reset` makes each tab start its page afresh, so Media always opens on the Library.

### 3.4 The brightness dim

1. Press **R** and drag a rectangle over the whole screen. Rename it `dim` and keep it last in Layers, so it is on top.
2. Set `x` and `y` to `0`, the size to **Fixed** `1920` × `1080`, and the constraints to **leftRight** and **topBottom**.
3. Set `fill` to `#000000FF`.
4. Bind `opacity` to `1 - data.settings.brightness / 100`.
5. In the Inspector's **Interaction** section, set `hitTest` to **never**. The dim is then transparent to pointers: taps reach the pages below it, and **Inspect** in Play picks what is under it. (With the default `auto` it would let taps through too, because it has no behavior or pointer trigger, but Inspect would pick it first.)

At 80 % brightness the whole display is darkened by 20 %.

## Part 4 — Home

Open **Home**. Its root already has the token fill `color.surface`.

### 4.1 Clock

1. Press **T** and click at the top left. Rename the text `clock`.
2. Set `x` `80` and `y` `48`.
3. Bind `text` to `formatTime(time.now, 'HH:mm')`.
4. Set `fontSize` to the token `font.size.display`, `fontWeight` to `300` and `color` to the token `color.onSurface`.

### 4.2 Speed gauge

1. Drag **RadialGauge** from `std` onto the canvas and rename it `gauge`. Place it at `x` `668`, `y` `300`: centered in the 1696 px page.
2. In **Params**:

   | Param | Value |
   |---|---|
   | `value` | bind to `data.settings.units == 'mph' ? (data.settings.speedSource == 'cycle' ? data.vehicle.cycleSpeed : data.vehicle.speed) * 0.621371 : (data.settings.speedSource == 'cycle' ? data.vehicle.cycleSpeed : data.vehicle.speed)` |
   | `min`, `max` | `0`, `240` |
   | `warnAt` | `120` |
   | `label` | translate as the new key `home.speed` ("Speed") |
   | `unit` | bind to `data.settings.units == 'mph' ? t('units.mph') : t('units.kmh')` |
   | `decimals` | `0` |

   Before binding `unit`, create the keys `units.kmh` ("km/h") and `units.mph` ("mph"):
   1. Run palette › **Go: Open string table**.
   2. Type the key in **new.key** and the text in **Text (en-US)**.
   3. Click **New key**.

The `value` expression picks the speed source (the sine signal, or the drive cycle chosen in Settings) and converts it to mph when the units say so. The gauge has its own track arc, value arc and speed text.

### 4.3 Gear indicator P R N D

1. Translate a new text as `home.gear` ("Gear"). Name it `gearLabel` and place it at `1180`, `320`.
   - Set **Fixed** `width` `200`, `fontSize` to the token `font.size.m` and `color` to the token `color.onSurfaceMuted`.
2. Draw four texts. Double-click each to type `P`, `R`, `N` and `D`, and name them `gearP`, `gearR`, `gearN` and `gearD`.
   - Give each `fontSize` the token `font.size.xl`, `fontWeight` `600` and `color` the token `color.onSurfaceMuted`.
3. Select the four texts and run **Wrap in stack** (canvas right-click menu). Rename the stack `gear`.
   - In **Layout**, check `direction` **row** and set `gap` to the token `space.l`.
   - Place the stack at `1180`, `364`.

The letters are not translated: P, R, N and D are the same in every language.

### 4.4 Range

1. Run palette › **Go: Open string table** and add the key `home.range` with the text `Range {km} km`.
2. Draw a text named `range` at `1180`, `480`.
   - Set `fontSize` to the token `font.size.l` and `color` to the token `color.onSurface`.
   - Translate `text` as `home.range`. Its text has a `{km}` placeholder, so the picker asks for the args next: set `km` to **ƒ Binding**, type `formatNumber(data.vehicle.rangeKm)` and click **Apply**. To change the args later, click the **文** badge › **Translation args…**.

`formatNumber` uses the active locale's separators, and the translated text follows the locale. The sample writes the same thing as a binding, `t('home.range', { km: formatNumber(data.vehicle.rangeKm) })`; both show "Range 412 km".

### 4.5 Day/night button

1. Drag **Button** from `std`, name it `themeButton` and place it at `80`, `928`.
2. In **Params**:
   - translate `label` as `home.toggleTheme` ("Day / Night");
   - set `variant` to **secondary**.
3. Add a trigger: `activated` › *Flow* › **If**.
   - `when`: `theme == 'night'`.
   - `then`: *Theme & locale* › **Set theme** › `day`.
   - `else`: **Set theme** › `night`.

Colors that come from tokens fade to the new theme over 300 ms, the project's default theme transition. To change it, open **Project settings** (palette › **Project: Themes…**, or **⚙** in the toolbar) and set **Theme transition** on the **Themes** tab.

### 4.6 State groups: gear and speedMode

Open the **States** panel.

**The `gear` group** lights the current gear letter.

1. Click **+ Group**. Double-click its name and rename it `gear`.
2. Rename the chips: double-click `normal` and type `none`, then `active` and type `P`. Click **+** three times and rename the new chips `R`, `N` and `D`.
3. Click **Automatic rules…**. Click **+ Rule** four times and set them:

   | Condition | State |
   |---|---|
   | `data.vehicle.gear == 'P'` | **P** |
   | `data.vehicle.gear == 'R'` | **R** |
   | `data.vehicle.gear == 'N'` | **N** |
   | `data.vehicle.gear == 'D'` | **D** |

   Leave **else** at **none (initial)**.
4. In the group's **transition** row, type `200` in **ms** and press **Enter**. Click the easing button (**Default (easeInOutCubic)**), choose **Cubic** / **Out** (`easeOutCubic`) and click **Apply**.
5. Record the overrides:
   1. Click the chip **P**. The canvas shows **● Recording: gear = P**.
   2. Select `gearP` and set its `color` to the token `color.accent`.
   3. Repeat for **R** with `gearR`, **N** with `gearN`, and **D** with `gearD`.
   4. Click the pinned chip again to stop recording.

**The `speedMode` group** warns above 120 km/h.

1. Click **+ Group** and rename it `speedMode`. Rename its chips `normal` and `warning`.
2. Click **Automatic rules…** › **+ Rule**: `(data.settings.speedSource == 'cycle' ? data.vehicle.cycleSpeed : data.vehicle.speed) > 120` → **warning**.
3. In its **transition** row, type `250` in **ms** (the 250 ms color transition) and set the easing to `easeOutCubic` as for `gear`.
4. Pin **warning** and record two overrides:
   - `gearD`'s `color`: the token `color.danger`;
   - `range`'s `color`: the token `color.warning`.

   Unpin.

The States panel lists groups in priority order: lower groups win. Keep `speedMode` below `gear` (use **↑**/**↓**), so that in the warning state the D turns red even though `gear` lights it in the accent color.

The **transition** row also has a **delay**, and **Transitions from → to…** adds rules for specific changes (for example `* (any)` → `D` slower than the default); the first matching rule wins, so its rows have **↑**/**↓**. The demo needs neither. Automatic rules can be reordered the same way.

### 4.7 Intro animation

The intro fades and scales the page in when Home is created.

1. Select `gauge`. In the **Timeline**, click **+**. Click **✎**, rename `animation1` to `intro` and press **Enter**.
2. In the **Animation** settings, set **Duration** to `900` and **Fill** to **release**: at the end every prop returns to its authored value.
3. Gauge tracks:
   1. Press **⏮** (playhead at 0).
   2. Choose **+ Track** › `opacity`. On the right of the Timeline, set **Value** `0`. Click **Easing**, choose **Cubic** / **Out**, and click **Apply**.
   3. Click the ruler near 500 ms to move the playhead there, then click **◇** on the `opacity` track. This adds a key with the value shown at the playhead, 0. Set its **Value** to `1` and, if it landed off 500, its **Time** to `500`.
   4. Back at 0, add `scaleX` and `scaleY` tracks the same way: value `0.85` at 0 ms with **Back** / **Out** easing, and value 1 at 700 ms.
4. Clock tracks. Select `clock`:
   - `opacity`: 0 at 0 ms (**Cubic** / **Out**), 1 at 500 ms;
   - `y`: 18 at 0 ms (**Cubic** / **Out**), 48 at 500 ms.
5. Staggered fade-ins. For each node, add an `opacity` track with three keys:

   | Node | Keys |
   |---|---|
   | `gearLabel` | 0 at 0 ms, 0 at 200 ms (**Cubic** / **Out**), 1 at 600 ms |
   | `gear` | 0 at 0 ms, 0 at 260 ms (**Cubic** / **Out**), 1 at 660 ms |
   | `range` | 0 at 0 ms, 0 at 320 ms (**Cubic** / **Out**), 1 at 720 ms |
   | `themeButton` | 0 at 0 ms, 0 at 400 ms (**Cubic** / **Out**), 1 at 800 ms |

   The key at 0 holds the node invisible until its own fade starts.
6. Play the animation on the canvas with **▶**. Then press **⏮** and switch **Show on canvas** off (**◉**), so the canvas shows the page at rest.
7. Start it when the page is created:
   1. In **Triggers**, tick **Document** and click **+ Trigger**.
   2. Set **Event** to `created`.
   3. Add *Animation* › **Play animation** › `intro`.

Auto-key (**●**) is the other way to make keys: switch it on, move the playhead, and edit props on the canvas or in the Inspector.

## Part 5 — Media and Now Playing

### 5.1 Library

Open **Library**. Set the root `fill` to the token `color.surface`. Every page has this background; do the same on Now Playing, Vehicle and Settings.

1. **Title.** Draw a text named `title` at `80`, `48`.
   - Translate it as `media.title` ("Library").
   - Set `fontSize` to the token `font.size.xl`, `fontWeight` `600` and `color` to the token `color.onSurface`.

   The other pages use the same title style.
2. **Track count.** Add the key `media.trackCount` ("{n} tracks") in the string table. Then draw a text named `count` at `80`, `112`.
   - Set `fontSize` to the token `font.size.s` and `color` to `color.onSurfaceMuted`.
   - Bind `text` to `t('media.trackCount', { n: count(data.media.tracks) })`.
3. **Scrolling area.** Press **F** (Group frame) and drag a frame. Name it `scroller`.
   - Place it at `80`, `176`, **Fixed** `760` × `856`, with the constraint **Vertical** **topBottom**.
   - In **Behaviors**, click **+ Scrollable** and set **Axis** to **y**. **Inertia** on and **Overscroll** **bounce** are the defaults.
4. **The list.**
   1. With Library active, right-click **ListRow** in the Project panel and choose **Insert as list (repeater)**.
   2. In Layers, drag the new `listRowList` into `scroller` (drop it on the middle of the row) and rename it `list`.
   3. In **Size & position**, set **Fixed** `width` `720`.
   4. In **Repeater**, choose `data.media.tracks (30 items)` as **list data**. This binds `items` to the list: the **Items** section shows `data.media.tracks = [30 items]`. (Binding `items` with its badge does the same.)
   5. In **Repeater**, check that `template` is **ListRow** and type `item.id` as `itemKey`.
   6. In **Item params**, bind (after `item.`, autocomplete offers the track's fields):
      - `title` to `item.title`;
      - `subtitle` to `item.artist`;
      - `value` to `item.duration`;
      - `selected` to `index == data.media.currentIndex`.
5. **Tap a row.** A row's `activated` bubbles out of its item with `event.index`. Select `list` and add a trigger `activated` with two actions:
   1. *Data* › **Set data**:
      - `path`: `data.media.currentIndex`;
      - `value`: click **•** to switch it to **ƒ** and type `event.index`.
   2. *Navigation* › **Navigate**:
      - `to`: **Now Playing**;
      - `params`: the form lists the params Now Playing declares (5.2). Bind `index` to `event.index` with its badge. Declare the param first, or come back to this step after 5.2;
      - `transition`: kind **push**, **ms** `350`.

      Leave `host` empty: the current navigator is the navigator node. Leave `mode` at the default **push**.

### 5.2 Now Playing

Open **Now Playing**.

Now Playing declares an `index` param, which the Library's **Navigate** fills (`params`, 5.1) and the texts below read as `param.index`. With nothing selected, the Inspector's **Screen params** section lists the screen's params: type `index` as the new param name, choose the type **integer**, and click **Add param**. Its default stays `0`. Until it is declared, the Library's `params` show the error "Unknown param "index"" in Problems.

1. **Title.** `title`, translated as `nowPlaying.title` ("Now Playing").
2. **Cover.** Draw a rectangle named `art` at `80`, `176`, `400` × `400`.
   - Set `fill` to the token `color.accentSubtle` and `cornerRadius` to the token `radius.xl`.
3. **Track title.** A text named `trackTitle` at `560`, `220`.
   - Set **Fixed** `width` `1056`, `fontSize` to `font.size.xl`, `fontWeight` `600` and `color` to `color.onSurface`.
   - Bind `text` to `at(data.media.tracks, param.index).title`.
4. **Artist.** A text named `artist` at `560`, `290`, **Fixed** `width` `1056`.
   - Set `fontSize` to `font.size.m` and `color` to `color.onSurfaceMuted`.
   - Bind `text` to `at(data.media.tracks, param.index).artist`.
5. **Progress.** Drag **ProgressBar**, name it `progress`, and place it at `560`, `420` with **Fixed** `width` `960`.
   - Bind `value` to `data.media.progress`. Set `min` `0` and `max` `1`.
6. **Play/pause.**
   1. Drag **IconButton**, name it `play`, and place it at `560`, `480`. Set `variant` **primary** and tick `selected`.
   2. In States, add the group `playback` with the states `playing` (initial) and `paused`.
   3. Add a trigger to `play`: `activated` › *State* › **Cycle state** › group `playback`.
   4. Draw a text named `playState` at `660`, `496`, with `fontSize` `font.size.m` and `color` `color.onSurfaceMuted`.
   5. Add the keys `nowPlaying.playing` ("Playing") and `nowPlaying.paused` ("Paused").
   6. Bind `playState`'s `text` to `state.playback == 'playing' ? t('nowPlaying.playing') : t('nowPlaying.paused')`.
   7. Pin **paused** in States. Select `play` and, in **Params**, untick `selected` and set `variant` to **secondary**. While a state is pinned, param edits are recorded as overrides of that state (`play.param.selected = false` under **paused**), and the Params section shows the pinned state's values. Unpin.
7. **Back.** Drag **Button**, name it `back`, and place it at `80`, `928`.
   - Translate `label` as `common.back` ("Back") and set `variant` **ghost**.
   - Add the trigger `activated` › *Navigation* › **Back**. Without its own transition, `back` plays the push in reverse.

## Part 6 — Vehicle

### 6.1 The car scene

1. Click **+ 3D Scene** and name it `Car`. The scene opens with a camera, a sun (directional light) and an ambient light. In Layers, rename them `mainCam`, `sun` and `fill`.
2. Select the root `scene` node. In **Environment**:
   - set `envMap` to `studio.hdr`, `envIntensity` `1` and `background` **transparent**;
   - under **Shadows**, set `shadowCatcher` to `0.45`. The car's shadow falls on an invisible ground.
3. In the scene toolbar, choose **Add…** › **Model** › `car.glb`. Rename the model `car`.
   - In **Model**, tick `castShadow` and `receiveShadow`.
   - The car needs no **+ Pickable (P1)** behavior: the click trigger in step 7 implies it. Each tap reports the glTF part it hit.
4. Select `mainCam`.
   - In **3D Transform**, set `position` to `3.1`, `1.45`, `5`.
   - In **Camera**, set `fov` `35`. Click **Look at a point** and set the target to `0`, `0.6`, `0`.
   - In **Behaviors**, click **+ Orbit (P1)** and set `minDistance` `4`, `maxDistance` `9`, `minPolar` `35` and `maxPolar` `85`.
5. Select `sun`.
   - In **3D Transform**, set `rotation` to `-50`, `30`, `0`.
   - In **Light**, set `intensity` `2.5` and tick `castShadow`.
6. Select `fill` and set its `intensity` to `0.4`.
7. Tapping a door opens or closes the doors. Select `car` and add a trigger:
   - **Event** `click`, with the condition **if** `event.part == 'DoorL' || event.part == 'DoorR'`;
   - *Data* › **Set data**, `path` `data.vehicle.doorsOpen`, `op` **toggle**.

8. **Camera presets and paint** are two state groups of the scene. Open the **States** panel; it works in 3D scenes as in screens.
   1. Click **+ Group** and rename it `view`. Rename the chips `front` and `side`, click **+** and rename the new chip `rear`.
   2. In its **transition** row, type `600` in **ms** and press **Enter**. The easing stays at the default `easeInOutCubic`.
   3. Pin **front**, select `mainCam` and set its `position` to `3.1`, `1.45`, `5`. Pin **side** and set `5.6`, `1.15`, `0`; pin **rear** and set `-3.1`, `1.55`, `-5`. Unpin. Each state lists its override as `mainCam.position = […]`; click a value to correct it in place.
   4. Click **+ Group** and rename it `paint`, with the states `red`, `blue`, `silver`, `black` and `green`, and a `400` ms transition.
   5. Pin each paint state in turn, select `car` and set **Materials** › **Paint** › `baseColor`: `#B01E23FF`, `#1E3A5FFF`, `#C8CCD0FF`, `#1C1C1EFF` and `#3F6B3AFF`. Unpin.

### 6.2 The Vehicle page

Open **Vehicle**. Add the `title` text, translated as `vehicle.title` ("Vehicle").

1. **Card.** Press **F**, drag a frame named `viewportCard`, and place it at `80`, `176`, **Fixed** `960` × `540`.
   - Set `fill` to the token `color.surfaceRaised` and `cornerRadius` to the token `radius.l`. Frames clip by default.
2. **Viewport.**
   1. Drag **Car** from **3D Scenes** onto the card. In Layers, drop it into `viewportCard` and rename it `viewport`.
   2. Set `x`/`y` `0` and **Fixed** `960` × `540`.
   3. In **Viewport**, tick `transparent`: the card shows through behind the car.
3. **Camera presets.**
   1. Drag **SegmentedControl**, name it `cameraPresets`, and place it at `1120`, `176`.
   2. Translate `segment1` to `segment3` as `vehicle.front`, `vehicle.side` and `vehicle.rear` ("Front", "Side", "Rear").
   3. Add the trigger `changed` with three *Flow* › **If** actions. For each, `when` is `event.index == 0`, `1` or `2`, and its `then` holds *State* › **Set state**: `target` **viewport**, then `group` **view** (the groups of the target's scene) and `state` **front**, **side** or **rear**.
   4. After the three **If** actions, add *State* › **Reset property**: `target` **mainCam** under **⚠ inside viewport (Car)** (the path `viewport/mainCam`), `prop` `position`, and in `transition` type `600` in **ms** and choose the easing `easeInOutCubic` (**Cubic** / **InOut**). Tapping the current preset again brings an orbited camera back.
4. **Paint swatches.**
   1. Translate a label as `vehicle.paint` ("Paint"): `fontSize` `font.size.m`, `color` `color.onSurfaceMuted`, **Fixed** `width` `280`. Place it at `1120`, `300`.
   2. Draw five 64 × 64 ellipses (**O**), named `swatch1` to `swatch5`, with these fills:
      - `#B01E23FF`
      - `#1E3A5FFF`
      - `#C8CCD0FF`
      - `#1C1C1EFF`
      - `#3F6B3AFF`

      Give each the `stroke` token `color.outline` and `strokeWidth` `2`.
   3. Select all five and run **Wrap in stack**. Name the stack `swatches`, set its `gap` to the token `space.m`, and place it at `1120`, `344`.
   4. Add a `click` trigger to each swatch: *State* › **Set state**, `target` **viewport**, `group` **paint**, `state` **red**, **blue**, **silver**, **black** or **green**.
5. **Doors.**
   1. Add a label translated as `vehicle.openDoors` ("Open doors") at `1120`, `470`.
   2. Drag **Toggle**, name it `doors`, and place it at `1420`, `456`.
   3. Bind its `on` param to `data.vehicle.doorsOpen`.
   4. Add the trigger `changed` › *Data* › **Set data**, `path` `data.vehicle.doorsOpen`, `value` **ƒ** `event.on`.
   5. Add a Document trigger: **Event** `dataChanged`, `path` `data.vehicle.doorsOpen`.
      - *Flow* › **If**, with `when` `event.value`:
        - `then`: *3D* › **Play clip**, `target` **car** under **⚠ inside viewport (Car)** (only models are listed), `clip` **DoorsOpen** (the clips of `car.glb`);
        - `else`: the same, with `direction` **reverse**.
      - Then *State* › **Set state**: `target` **doors**, `group` **local** (a group of the Toggle component), `state` **inherit**. The toggle shows the data again after a tap on the car.

## Part 7 — Settings

Open **Settings** and add the `title`, translated as `settings.title` ("Settings").

Each setting is a row: a label (280 px wide, `font.size.m`, `color.onSurfaceMuted`) and a control. Make each row with **Wrap in stack**: select its label and control, run **Wrap in stack**, set `direction` **row**, `alignItems` **center** and `gap` the token `space.l`. Then select the four rows, wrap them in a **column** stack named `form` with `gap` `space.xl`, and place it at `80`, `176`.

| Row | Label key (en-US) | Control |
|---|---|---|
| `language` | `settings.language` (Language) | SegmentedControl `languageControl` |
| `brightness` | `settings.brightness` (Brightness) | Slider `brightnessControl` |
| `units` | `settings.units` (Units) | SegmentedControl `unitsControl` |
| `speedSource` | `settings.speedSource` (Speed) | SegmentedControl `speedSourceControl` |

1. **Language.** **Set locale** offers the project's locales, so add `de-DE` first: [9.1](#91-german) steps 1 and 2. You translate the strings in Part 9.
   - Params: `segment1` `English`, `segment2` `Deutsch`, `segment3` empty (an empty label hides the segment).
   - Bind `selectedIndex` to `locale == 'de-DE' ? 1 : 0`.
   - Trigger `changed` › *Flow* › **If**, `when` `event.index == 1`:
     - `then`: *Theme & locale* › **Set locale** › `de-DE`;
     - `else`: **Set locale** › `en-US`.
2. **Brightness** (two-way).
   - Bind `value` to `data.settings.brightness`. Set `min` `10`, `max` `100` and `step` `1`.
   - Trigger `valueChanged` › **Set data**, `path` `data.settings.brightness`, `value` **ƒ** `event.value`.
   - The slider shows the data, and dragging it writes the data. During a drag the dragged value wins.
3. **Units.**
   - Translate `segment1`/`segment2` with the existing keys `units.kmh` and `units.mph`. Leave `segment3` empty.
   - Bind `selectedIndex` to `data.settings.units == 'mph' ? 1 : 0`.
   - Trigger `changed` › **Set data**, `path` `data.settings.units`, `value` **ƒ** `event.index == 1 ? 'mph' : 'kmh'`.
4. **Speed source.**
   - Translate the segments as `settings.speedSine` ("Simulated") and `settings.speedCycle` ("Drive cycle").
   - Bind `selectedIndex` to `data.settings.speedSource == 'cycle' ? 1 : 0`.
   - Trigger `changed` › **Set data**, `path` `data.settings.speedSource`, `value` **ƒ** `event.index == 1 ? 'cycle' : 'sine'`.
5. **Reset demo.**
   1. Drag **Button**, name it `reset`, and place it at `80`, `928` with **Fixed** `width` `360`.
   2. Translate `label` as `settings.reset` ("Reset demo") and set `variant` **danger**.
   3. In the string table, add these keys:

      | Key | en-US |
      |---|---|
      | `settings.resetTitle` | Reset the demo? |
      | `settings.resetMessage` | Brightness and units go back to their defaults. |
      | `settings.resetConfirm` | Reset |
      | `common.cancel` | Cancel |

   4. Add a trigger `activated` › *Overlay* › **Open overlay**:
      - `component`: **Dialog**;
      - `id`: `resetDialog`;
      - `params`: the form lists the Dialog's params. Translate `title` as `settings.resetTitle`, `message` as `settings.resetMessage`, `confirmLabel` as `settings.resetConfirm` and `cancelLabel` as `common.cancel` (badge › **文 Translated…**), and set `tone` to **danger**.

      Leave `modal` at **(default)**, which is modal. The dialog blocks the page, and a tap on the backdrop dismisses it.
   5. Add a Document trigger to confirm the reset:
      - **Event**: `overlayClosed`.
      - **if**: `event.id == 'resetDialog' && event.result == 'confirm'`.
      - Two *Data* › **Set data** actions: `data.settings.brightness` = `80`, and `data.settings.units` = `kmh`.

## Part 8 — Global behavior

The pages are replaced whenever a tab is tapped (`reset`). Behavior that must work on every page therefore lives on the Shell, which is always there. Open **Shell**.

### 8.1 Escape goes back

Add a Document trigger:

- **Event**: `keyDown`, `key` `Escape`.
- Action: *Navigation* › **Back**, `host` `host`.

On Now Playing, Escape returns to the Library.

### 8.2 The speed-warning toast, on every page

1. In States, add the group `speedMode` with the states `normal` and `warning`, and the rule `(data.settings.speedSource == 'cycle' ? data.vehicle.cycleSpeed : data.vehicle.speed) > 120` → **warning**. This is the Home rule; here it has no overrides.
2. Add the key `home.speedWarning` ("Speed above 120 km/h") in the string table.
3. Pin **warning** and click **On enter…**. This creates a Document trigger `stateEntered` for `speedMode` = `warning` and shows it in Triggers. Unpin.
4. Add *Overlay* › **Open overlay** to that trigger:
   - `component`: **Toast**;
   - `id`: `speedToast`;
   - `params`: translate `message` as `home.speedWarning` and set `tone` to **warning**;
   - `modal`: **false**;
   - `position`: **top**;
   - `autoCloseMs`: `3000`.

The toast is non-modal: the tab bar keeps working while it shows. Its status dot pulses: that is the Toast component's own `pulse` animation.

### 8.3 The gear selector drives `data.vehicle.gear`

The gear indicator on Home shows `data.vehicle.gear`. A real vehicle would send it; here the Shell simulates the gear lever:

- with the drive cycle, it follows the recorded lever;
- otherwise it shows P while the car stands still and D while it moves.

1. In States, add the group `gear`. Rename its chips `P` and `R`, then add `N` and `D`. Keep **P** as the initial state.
2. Set the automatic rules:

   | Condition | State |
   |---|---|
   | `data.settings.speedSource == 'cycle' ? data.vehicle.cycleSelector == 0 : data.vehicle.speed < 1` | **P** |
   | `data.settings.speedSource == 'cycle' && data.vehicle.cycleSelector == 1` | **R** |
   | `data.settings.speedSource == 'cycle' && data.vehicle.cycleSelector == 2` | **N** |

   Set **else** to **D**.
3. Add a Document trigger:
   - **Event**: `stateEntered`, with `group` **gear** and `state` **any**.
   - Action: **Set data**, `path` `data.vehicle.gear`, `value` **ƒ** `event.state`.

If you enable the external feed (2.3), its `gear` messages override the simulation.

## Part 9 — German, themes and the acceptance checks

### 9.1 German

1. Run palette › **Project: Locales…** (or click **Locales…** in the string table). **Project settings** opens on the **Locales** tab.
2. Type `de-DE` as the new locale code and click **Add locale**. This adds `de-DE` to the project's locales and creates the empty `locales/de-DE.strings.json`; its **Missing translations** count shows every key. Keep **en-US** as the **Default**: it is the source language that new keys take their text in. Click **Done**.
3. Run palette › **Go: Open string table**.
4. Tick **Missing only** and fill the **de-DE** column. The German texts are in [Appendix A](#appendix-a--strings).
5. Switch the toolbar's **Locale** to `de-DE` to check that nothing is cut off. "Einstellungen" is the longest tab label.

The toolbar's **Theme** and **Locale** selects only preview the change; they are not saved.

### 9.2 Themes and the one-line token diff

1. Run palette › **Go: Open token editor**.
2. In the `color.accent` row, change the **night** cell, for example to `#FF9F0AFF`, and press **Enter**.
3. Save. `themes/tokens.json` changes on exactly one line:

   ```
         "values": { "day": "#0A66D9FF", "night": "#FF9F0AFF" },
   ```

   The selected tab, the gauge's value arc, the gear letter and the slider all follow, because every component takes its colors from tokens.
4. Undo (`Ctrl+Z`) to keep the original accent.

### 9.3 Check and play

1. **Problems** must show `0 errors · 0 warnings` in the status bar. Info entries for unused standard components (Checkbox, Dropdown, …) are fine. A missing German string shows as a warning.
2. Press **F5** (or **▶ Play**). Check each page:

| Page | Check |
|---|---|
| Home | The intro plays. The clock shows the time. The gauge sweeps 0 to 180 km/h every 20 s. Above 120 the D and the range turn red and orange (250 ms) and a toast appears at the top for 3 s. The gear shows P at a standstill and D when moving. **Day / Night** fades the theme. |
| Media | The list scrolls with inertia and bounces at the ends. A tap highlights the row and pushes Now Playing. There, the progress bar fills, play/pause switches the state, and **Back** or Escape slides back. |
| Vehicle | The car stands on its shadow in the studio light. Drag to orbit. **Front / Side / Rear** fly the camera (600 ms). The swatches repaint the car (400 ms). **Open doors**, or a tap on a door, opens and closes them. |
| Settings | **Deutsch** switches the language at once. The slider dims the whole display. **mph** changes the gauge. **Drive cycle** plays the recording: watch the gear go P → R → N → D. **Reset demo** asks first, then resets brightness and units. |
| Global | The speed toast appears on every page, not only Home. Escape goes back. |

In Play, use the Data panel's **Override** to force a value, for example a speed of 130. **Pause signals** freezes the simulation, and the **Console** lists every trigger, action and state change.

## Gaps

These are the steps the editor could not do when this tutorial was first written. Each is needed for the acceptance criterion "built entirely in the editor, without editing JSON by hand" (10 § 10.2). All eight are now *done*; they keep their numbers, which other documents cite. On 2026-12-11 each was checked against the editor's code and tests, and the labels this tutorial uses were checked against the editor's source ([P0 traceability](../acceptance/p0-traceability.md#gaps-reported-by-the-tutorial)). That check is not a walkthrough: nobody has built the demo from this tutorial end to end yet.

1. **Data sources:** *done.* The Data panel creates, renames and deletes sources (so do the Project panel's **+ Data** and the palette), adds fields of every kind and value type with `writable` and `designValue`, edits list items as a table (the 30 tracks, pasted from [Appendix C](#appendix-c--tracks)) and every signal parameter (2.1); the repeater's **list data** picks a list field (5.1).
2. **Locales and themes:** *done.* **Project settings** › **Themes** and **Locales** add and remove them, choose the defaults and set `settings.themeTransitionMs` (9.1, 4.5).
3. **Screens:** *done.* The Inspector's **Screen** section sets `designSize` and **Screen params** declares params (1.3, 5.2); `folder/Name` creates a screen in a subfolder (1.3).
4. **Navigator:** *done.* The Inspector's **Navigator** section changes `initialScreen` (3.2).
5. **Inspector:** *done.* The **Interaction** section sets `hitTest` and `enabled` (3.4).
6. **States:** *done.* Param edits are recorded while a state is pinned (5.2), 3D scenes have state groups (6.1), and each group has transition easing and delay and a from → to table (4.6).
7. **Triggers:** *done.* Targets reach into instances and viewports, **Set state** offers the target document's groups, **Play clip** lists the model's clips (6.2), `transition`, `params`, `position`, `backdrop` and `emit` args are forms (3.3, 5.1, 7, 8.2), and arguments take tokens, translated strings and bindings where the format allows.
8. **Translated values with args:** *done.* Picking a key with `{placeholders}` asks for its args, and **文** › **Translation args…** edits them (4.4).

## Appendix A — Strings

| Key | en-US | de-DE |
|---|---|---|
| `app.title` | Drive Demo | Drive Demo |
| `nav.home` | Home | Start |
| `nav.media` | Media | Medien |
| `nav.vehicle` | Vehicle | Fahrzeug |
| `nav.settings` | Settings | Einstellungen |
| `home.speed` | Speed | Geschwindigkeit |
| `home.gear` | Gear | Gang |
| `home.range` | Range {km} km | Reichweite {km} km |
| `home.toggleTheme` | Day / Night | Tag / Nacht |
| `home.speedWarning` | Speed above 120 km/h | Geschwindigkeit über 120 km/h |
| `units.kmh` | km/h | km/h |
| `units.mph` | mph | mph |
| `media.title` | Library | Bibliothek |
| `media.trackCount` | {n} tracks | {n} Titel |
| `nowPlaying.title` | Now Playing | Aktuelle Wiedergabe |
| `nowPlaying.playing` | Playing | Wiedergabe |
| `nowPlaying.paused` | Paused | Pausiert |
| `common.back` | Back | Zurück |
| `common.cancel` | Cancel | Abbrechen |
| `vehicle.title` | Vehicle | Fahrzeug |
| `vehicle.front` | Front | Vorne |
| `vehicle.side` | Side | Seite |
| `vehicle.rear` | Rear | Hinten |
| `vehicle.paint` | Paint | Lackierung |
| `vehicle.openDoors` | Open doors | Türen öffnen |
| `settings.title` | Settings | Einstellungen |
| `settings.language` | Language | Sprache |
| `settings.brightness` | Brightness | Helligkeit |
| `settings.units` | Units | Einheiten |
| `settings.speedSource` | Speed | Tempo |
| `settings.speedSine` | Simulated | Simuliert |
| `settings.speedCycle` | Drive cycle | Fahrzyklus |
| `settings.reset` | Reset demo | Demo zurücksetzen |
| `settings.resetTitle` | Reset the demo? | Demo zurücksetzen? |
| `settings.resetMessage` | Brightness and units go back to their defaults. | Helligkeit und Einheiten werden zurückgesetzt. |
| `settings.resetConfirm` | Reset | Zurücksetzen |

## Appendix B — What each part demonstrates

| 10 § 10.2 requirement | Where |
|---|---|
| Left tab bar (standard `TabBar`) and a `navigator` | 3.1–3.3 |
| Dim rect bound to `1 - data.settings.brightness / 100` | 3.4 |
| Clock with `formatTime` | 4.1 |
| Radial gauge bound to the speed (sine 0–180 km/h over 20 s), mph by expression | 2.1, 4.2 |
| Automatic `speedMode` with a 250 ms color transition | 4.6 |
| Gear indicator P/R/N/D driven by `data.vehicle.gear` | 4.3, 4.6, 8.3 |
| Range with `formatNumber` | 4.4 |
| Day/night (`setTheme`, 300 ms token transition) | 4.5 |
| Intro animation on `created` | 4.7 |
| Repeater of 30 tracks in a scrollable list (inertia, bounce) | 5.1 |
| Tap sets `currentIndex` and pushes Now Playing with a screen param | 5.1, 5.2 |
| Progress bar on a `ramp` signal, play/pause state group, back with the reverse transition | 5.2 |
| `viewport3d` with the car on an HDR environment | 6.1, 6.2 |
| Camera presets (600 ms `easeInOutCubic`), five paint swatches (400 ms), doors clip forward/reverse | 6.1, 6.2 |
| Language (`setLocale`), two-way brightness slider, km/h / mph, reset dialog with `setData` | 7 |
| Toast on entering `speedMode = warning` (`autoCloseMs: 3000`), on every page | 8.2 |
| Escape goes back | 8.1 |
| No errors, no missing de-DE strings; one-line token diff | 9 |

## Appendix C — Tracks

The 30 tracks of `data.media.tracks` (2.1, step 4), as CSV: copy the block, header line included, into **Paste rows…**.

```csv
id,title,artist,durationMs,duration
t01,Coastal Lights,The Night Ferries,150000,2:30
t02,Midnight Harbor,Lumen Atlas,187123,3:07
t03,Amber Engines,Quiet Parade,224246,3:44
t04,Silent Drive,Mira Vale,261369,4:21
t05,Northern Signals,Tin Orchard,298492,4:58
t06,Velvet Rivers,Northbound Choir,185615,3:05
t07,Paper Avenue,The Night Ferries,222738,3:42
t08,Copper Horizon,Lumen Atlas,259861,4:19
t09,Glass Echoes,Quiet Parade,296984,4:56
t10,Electric Fields,Mira Vale,184107,3:04
t11,Coastal Lights,Tin Orchard,221230,3:41
t12,Midnight Harbor,Northbound Choir,258353,4:18
t13,Amber Engines,The Night Ferries,295476,4:55
t14,Silent Drive,Lumen Atlas,182599,3:02
t15,Northern Signals,Quiet Parade,219722,3:39
t16,Velvet Rivers,Mira Vale,256845,4:16
t17,Paper Avenue,Tin Orchard,293968,4:53
t18,Copper Horizon,Northbound Choir,181091,3:01
t19,Glass Echoes,The Night Ferries,218214,3:38
t20,Electric Fields,Lumen Atlas,255337,4:15
t21,Coastal Lights,Quiet Parade,292460,4:52
t22,Midnight Harbor,Mira Vale,179583,2:59
t23,Amber Engines,Tin Orchard,216706,3:36
t24,Silent Drive,Northbound Choir,253829,4:13
t25,Northern Signals,The Night Ferries,290952,4:50
t26,Velvet Rivers,Lumen Atlas,178075,2:58
t27,Paper Avenue,Quiet Parade,215198,3:35
t28,Copper Horizon,Mira Vale,252321,4:12
t29,Glass Echoes,Tin Orchard,289444,4:49
t30,Electric Fields,Northbound Choir,176567,2:56
```
