# Artz, HmiCraft's native engine: plan

The engine is called **Artz** (since 2026-12-19; its code names start with `artz`). It serves HmiCraft alone: it is not a general engine and reads only HmiCraft's packages.

Status: **accepted on 14 December 2026. All stages, 0 to 7, are done** (results in section 7): Artz is HmiCraft's only engine and shipped in HmiCraft 1.0.0 on 19 December 2026. Numbers marked _measured_ come from this repository and this laptop. Numbers marked _estimate_ are estimates.

## 1. In short

- We build our own engine in C++. **The same engine draws in the editor and in the car.** What you design is drawn by the code that ships.
- For the editor, the C++ code is compiled to WebAssembly, a fast form that runs inside the editor window. For Windows, Linux, Android and QNX it is compiled to a normal program.
- Today's engine is the **reference while we build**: the new one must behave the same and look the same. When you have accepted the new one, the editor switches over, and from then on there is only one engine.
- "The same" is not an opinion. We already have 509 behavior tests and 58 reference pictures. Each build stage ends when its share of them passes.
- The engine is built in two independent halves, **drawing** and **logic**. Today's engine already separates them with one clear interface. Drawing comes first, because that is where two engines look different.
- First target is Windows, because we can see and test everything there. Other systems follow as thin layers on the same code; since 2026-12-19 they are reached through integration kits in source (QNX, Android, any other platform with a coding agent; Docs/plans/deployment-and-can.md).

## 2. How we protect what exists

You asked for care. These rules hold for the whole job:

1. **Save first.** Before any C++ was written, all work went into a local commit (branch `v1`, not pushed). The C++ work has its own branch, `native-engine`.
2. **Today's engine is not touched until the new one has earned its place.** The C++ code lives in its own folder, `native/`. The editor gets a switch, _previous drawing_ or _new drawing_. The previous one stays the standard until you say otherwise.
3. **All current checks stay green.** Today's 3,084 tests and 57 pictures run after every stage. If one breaks, the stage is not done.
4. **No silent gaps.** A list, made by a script, shows every node type, property, action, function and test with its native state: _done_, _not yet_ or _not planned_. You can open it at any time.
5. **No drifting apart.** While both engines exist, a changed feature gets its test first, then both must pass it. After the switch there is only one engine to look after.
6. **If the two engines disagree,** the written specification decides. If it says nothing, today's engine is right, and the case becomes a new test.
7. **Our own design.** The originality rules of the project (spec 01) hold here too: our own file format, names and structure, nothing taken from another HMI tool.

## 3. What the engine must do

_Measured_ from the code and the test suite:

| Area | Today |
|---|---|
| Node types | 16 (11 for 2D, 5 for 3D) |
| Properties | 136 definitions; up to 53 on one node type |
| Interaction | Press, drag, scroll, focus, orbit, pick, swipe, long press |
| Actions | 24, from `setState` and `navigate` to `playClip` and `wait` |
| Logic | State groups with automatic rules, triggers, timers, navigation, overlays, components, lists, themes, languages |
| Motion | Keyframes, springs, animation layers, fades, motion guides, page transitions |
| Data | Values, simulated signals, CSV recordings, live WebSocket feed |
| 2D drawing | Gradients (3 kinds), glow, blur, shadows, blending, clipping, paths, nine-slice, text with fallback fonts |
| 3D drawing | Realistic materials with clear coat, environment light, 4 light types, shadows, bloom, 4 tone mappings, model animations |
| Size of today's engine | About 29,000 lines of code without comments, plus two drawing libraries we do not want on a car computer |

One finding helps a lot: the logic hardly uses anything special from JavaScript. Number formats, plural forms, dates and languages are our own code, so they can be copied exactly.

## 4. How it is built

```text
                ┌──────────────────────────────────────────┐
                │ ONE ENGINE, written once in C++          │
                ├──────────────────┬───────────────────────┤
                │ LOGIC            │ DRAWING               │
                │ states, data,    │ 2D, text, 3D          │
                │ layout, motion   │ OpenGL ES 3.0         │
                └──────────────────┴───────────────────────┘
                        │                        │
   compiled to WebAssembly           compiled to a program
                        │                        │
                        ▼                        ▼
┌─────────────────────────────┐   ┌─────────────────────────────┐
│ HmiCraft editor             │   │ Windows, Linux, Android, QNX│
│ canvas and Play             │   │ in the customer's program   │
└──────────────┬──────────────┘   └──────────────▲──────────────┘
               │        one package file         │
               └──► Deploy tool ── project.hcpkg ┘
```

### 4.1 Same picture in the editor and in the car

The editor draws with WebGL 2 today. WebGL 2 is made from OpenGL ES 3.0, the interface car computers use. So the same C++ code and the same shaders can run in both places.

| What you named | Why it will match |
|---|---|
| **Colors** | The same shaders, the same color rules, the same tone mapping |
| **Color ramps and fine patterns** | Gradients and the fine pattern that hides color steps are our own shader code, not the browser's |
| **Edges (antialiasing)** | 2D edges are calculated in our shaders, not left to the graphics chip |
| **Text** | The same letter drawing and the same line breaks, because the editor no longer asks the browser to measure text |
| **Animation** | The same C++ curves and springs, with our own sine and power functions |

Some differences remain, with any tool. We name them instead of hiding them:

| Can still differ | What we do |
|---|---|
| Last-digit rounding in each graphics chip | Usually invisible. A test measures it between the editor and Windows |
| Edges of **3D** models, smoothed by the chip | The same number of samples everywhere; the pattern belongs to the chip |
| Compressed pictures look slightly softer | **Show as on target** in the editor shows the compressed version |
| A weak chip lacks a feature | The same setting shows the simpler method that the chip would use |
| The display itself: brightness, contrast, color range | Only a look at the real display can judge this |
| Speed | Only a measurement on a real board can judge this |

The panels, menus, selection frames and handles of the editor stay as they are. They are not part of your HMI.

### 4.2 The deploy tool does the hard preparation

Work that can be done on your computer is not done in the car. That makes the engine smaller, faster to start and safer:

| Prepared on your computer | So the engine does not need |
|---|---|
| Expressions checked and compiled to small instructions | A parser and type checker |
| SVG pictures turned into pixels at the needed size | An SVG renderer |
| Pictures compressed for graphics chips (ETC2; ASTC on request) | Slow decoding at start |
| 3D models converted into ready-to-draw data | A glTF reader, Draco and other decoders |
| Environment light calculated ahead | 0.2 s of work per environment (_measured_ today) |
| Fonts unpacked; texts and plural forms prepared | Extra font decoders |

The package is one file with a version number and a checksum for each part. The same project always gives exactly the same file. The editor uses the same preparation steps, so both start from the same data.

### 4.3 Logic

- Same order of work per frame, same rules, same error codes as today (spec 05).
- The expression compiler stays in TypeScript. C++ only runs the compiled result.
- Its own sine, cosine and power functions, so the editor, Windows, Linux, Android and QNX calculate the same last digit.
- No memory is requested while a screen runs normally, so there are no pauses. A test checks this.

### 4.4 Drawing

- OpenGL ES 3.0 only. Almost every car computer with a graphics chip has it.
- 2D: one shader family for rectangles, arcs, paths, gradients and edges; text from a glyph store that is filled on demand.
- 3D: our own renderer with the same light formulas as today (see decision 4).

### 4.5 The interface for the customer's program

```c
artz_engine* e = artz_create(&options);
artz_load(e, "project.hcpkg");
artz_set_number(e, "data.vehicle.speed", 87.5); /* from CAN, a simulator, anything */
artz_on_write(e, on_write, user);            /* the driver changed something    */
artz_touch(e, ARTZ_DOWN, x, y);
artz_frame(e, dt_ms);                        /* logic and drawing of one frame  */
```

Plain C, because every system, language and older car project can use it. The later CAN work connects exactly here: since 2026-12-18 `artz_can_frame(e, id, extended, bytes, length)` passes raw frames, which the project's signal catalog decodes, `artz_on_can_send` gets the frames the project sends, and `artz_can_simulate(e, 0)` turns the editor's simulated bus off for a car with a real one (Docs/plans/deployment-and-can.md). Since 2026-12-19 the integration kits' check uses `artz_options.clock_ms` (a fixed clock, local time as UTC), `artz_loading` and `artz_picture` (a picture of the frame, RGBA from the top).

## 5. Decisions

I recommend the first column. Tell me where you disagree.

| # | Recommended | Alternative | Why |
|---|---|---|---|
| 1 | **One engine for editor and car** | The editor keeps its browser engine and the car gets another one | With two engines, what you design is not what you get. This costs about 4 more units |
| 2 | **All logic in C++** | Keep today's logic and run it in a small JavaScript engine | The alternative is quicker to build, but slower on car chips, pauses for memory clean-up, and is hard to accept in cars |
| 3 | **Deploy tool prepares everything** | The engine reads project files directly | Smaller, faster and safer on the target |
| 4 | **Our own 3D renderer** with today's formulas | Use Filament, a large open-source renderer | Filament is excellent, but your existing projects would change their look, and QNX is not on its platform list. Ours keeps the look and runs wherever OpenGL ES 3.0 runs. Today's formulas come from three.js (MIT license), which allows this with a credit line |
| 5 | **C++17** for our code; the layout library may use C++20 | C++20 everywhere | More compilers can build it |
| 6 | **QNX 8 and newer** | Also QNX 7.1 | Our layout library needs C++20. QNX 8 has it. QNX 7.1 has an older compiler and would need extra work |
| 7 | **Windows first** | Linux first | You can see every result at once on your laptop |

## 6. Building blocks

Few, small, and all with licenses that allow closed products. Their versions and checksums are in `native/third_party/deps.json`.

| Part | Use | License |
|---|---|---|
| Yoga 3.2.1 | Stack layout. The same library and version as today, so the same results | MIT |
| FreeType | Draws letters | FreeType license (asks for a credit) |
| HarfBuzz | Places letters, for all scripts | Old MIT |
| brotli 1.1.0 (decoder only) | Unpacks WOFF2 fonts in the editor; on the target the deploy tool has done that | MIT |
| stb_image | Reads the reference pictures for the tests | MIT or public domain |
| doctest | Small tests in C++ | MIT |
| Emscripten | Compiles the C++ code for the editor. A tool on your computer, not part of the product | MIT |

FreeType and HarfBuzz already have QNX ports. Everything else in the engine is our own code. The deploy tool may need two more small libraries on your computer, for compressing pictures and unpacking fonts; I would ask before that. Already on your laptop: Visual Studio 2022 and CMake.

**Libraries we looked at again on 14 December 2026**, on their own pages:

| Library | License | What it would do | Decision |
|---|---|---|---|
| Skia | BSD | All 2D drawing | No: needs C++20 and its own build system, is very large, and draws edges, text and blur in its own way, so your projects would change their look |
| ThorVG | MIT | Shapes, gradients, blur, in about 170 KB, also for OpenGL ES 3.0 and WebGL 2 | No: our own 2D drawing already matches today's pictures. The best choice if we ever want to play Lottie animations |
| Rive renderer, Impeller, NanoVG, Blend2D, LVGL | MIT, BSD, zlib | 2D drawing | No: NanoVG is no longer maintained, Blend2D draws on the processor only, LVGL is a set of finished controls, Impeller does not support the web |
| Filament | Apache 2.0 | A complete 3D renderer | No, as decided in section 5: it has clear coat, shadows, bloom and tone curves, and runs in browsers. But its page lists OpenGL ES 3.0 only for Android and iOS, not for Linux or QNX, and existing projects would change their look. Our own 3D drawing already matched the car in stage 0 |
| bgfx, sokol, Magnum, Diligent, OGRE | BSD, zlib, MIT, Apache 2.0 | A layer above OpenGL, or a game engine | No: our layer is one small file. They help with systems we do not need |
| SheenBidi | Apache 2.0 | The order of text that runs from right to left | Yes, when you want Arabic or Hebrew: small, plain C, no other library needed |

None of these pages mentions QNX.

## 7. Stages

Sizes are _estimates_. **1 unit is about the size of the last job** (animation layers, guides and SVG together). In all about 26 units, so this is the biggest job in HmiCraft so far. After each stage you get a short report with pictures and decide whether we go on.

### Stage 0: Prove the hard parts (2 units)

Small experiments on what could go wrong, before we invest.

| Experiment | Done when |
|---|---|
| **Same code in two homes** | One C++ test scene runs in the editor window and in a Windows program. We measure how many pixels differ and by how much. This number becomes our limit |
| Text | 500 sample texts have the same width as today, within 0.1 px |
| 2D look | 6 reference scenes (arc, gradient, glow, rounded corners, path, text) look the same to your eye as today |
| 3D look | The scene with the material spheres looks the same to your eye as today |
| Expressions | 5,000 expressions, also random ones, give the same results as today |
| Speed in the editor | The scenes run at 60 pictures per second inside the editor window |

**You get:** a sheet with three pictures side by side (today, new in the editor, new on Windows), and an honest go or stop.

#### Result of stage 0 (14 December 2026)

**Every question is answered with yes: go.** The code is in `native/` ([README](../../native/README.md)) and `packages/deploy/`. Nothing of it is part of the product yet.

| Question | Answer, measured |
|---|---|
| Is the picture the same in the editor and on Windows? | Yes. Eight scenes, drawn in the real HmiCraft window and in a Windows program: **no visible difference**. The largest one is 1 of 255 color steps for shapes and text, 2 for glow, 3 for the car |
| And on another graphics chip? | Intel against NVIDIA: at most 3 of 255 steps for shapes, glow and text. In 3D, 0.02 % of the pixels differ by more than 16 steps, on the edges of the models |
| Are texts as wide as today? | 500 texts, 688 lines: **all break at the same places**, 680 are within 0.1 px. Five of the other eight come from the browser, which draws 17.3 px as 17.29 px. The largest difference is 0.7 px |
| Are widths the same in both builds? | Yes, to the last bit |
| Does it look like today? | 3D: 0 % visibly different, also the car with clear coat, glass and chrome. Arcs and curves have smoother edges than today, and pie slices end at the exact angle |
| Do expressions give the same results? | Yes. **28,651 cases** with every operator and every function: the same value or the same error, on Windows and in WebAssembly. One planned exception: our own sine, cosine and power functions may differ from the browser's in the last of about 16 digits (20 of the cases) |
| Is it fast enough in the editor? | 144 pictures per second in every scene, the most this display shows. One picture takes 0.2 to 4.7 ms when everything in it changes |
| Size | 1.5 MB for the WebAssembly file |

**Limits we set from this:** for shapes, glow, text and pictures, the editor and a target may differ by at most 4 of 255 steps. In 3D, at most 0.2 % of the pixels may differ by more than 16 steps (a pure software renderer reaches 0.12 %).

**What we learned:**

- The engine needs a font of its own for projects that bring none. Today Windows supplies one. The same holds for characters that the project's fonts lack, such as Chinese: on a target, the font must be in the package. The deploy tool will say so (stage 1).
- Text that runs from right to left (Arabic, Hebrew) is ordered by the browser today. We have to build that ourselves (stage 2b).
- Equal-width digits sit 1 px higher than in today's engine, on the same line as all other text. Today they are 1 px off.
- Letters and free shapes are calculated on the processor and kept. A free shape that turns or grows in every picture is calculated each time; stage 2a needs a faster way for those.
- The environment light comes out of today's preparation step as a plain cube map, so the engine needs no preparation code of its own.
- Expressions run about twice as fast as today, without asking for memory. Only `mix()` is slower, 0.8 instead of 0.6 millionths of a second; a small table can fix that (stage 5a).
- The comparison found a mistake in today's engine: a paint that comes from data with the type `constructor` stops the evaluation with a program error instead of a normal one. To be fixed in stage 5a, with a test for both engines.
- Emscripten takes 1.8 GB on disk, not about 1 GB as estimated.

### Stage 1: Package and deploy tool (1 unit)

**Done when** all 509 test projects and your 7 projects can be packed, the same project gives the same file every time, and 10,000 damaged packages are refused without a crash.

#### Result of stage 1 (14 December 2026)

**Done.** The format is described in [spec chapter 12](../spec/12-native-package.md); the deploy tool is `packages/deploy`, the reader is in `native/core`.

| Goal | Result |
|---|---|
| All test projects and your projects can be packed | 567 test projects (509 behavior tests, 57 picture tests, the drive demo) and the 6 projects in `D:/HmiProjects`. The C++ engine reads exactly what the project says: 1,712 documents, 344 texts with 13 sets of values each, all recorded data |
| The same project gives the same file | Every project packed twice: the same bytes. Packed in a browser window and in Node: also the same bytes |
| 10,000 damaged packages are refused without a crash | 10,000 with all kinds of content, 20,000 aimed at the tables, 3,000 more under a tool that stops at the first wrong use of memory: no crash. Not one changed byte of the tables goes unnoticed |
| 3D models | 58 model files compared with what today's engine makes of them: the same shapes, materials, names and movements |
| Pictures | Exact pictures keep every pixel and take about half of their PNG file. Compressed ones are read by the Intel and NVIDIA drivers exactly as we expect |
| Environment light | Prepared by our own code, without a graphics chip: the car and the spheres look the same with it as today (0 % visibly different) |

**What we learned:**

- No extra library was needed: unpacking fonts and compressing pictures is our own code.
- A package opens in well under a thousandth of a second, because nothing is parsed. Fonts, pictures and models are checked when they are first used.
- Vector pictures (SVG) are drawn by the browser while packing. Packing them works in the editor, not on a server without a browser.
- `.ktx2` files as environment light cannot be packed yet; the report says so. `.hdr` and `.exr` can.
- A list of everything that is done and everything that is open is now made by a script: [native-parity.md](native-parity.md).
- Found in today's engine and repaired on 14 December 2026: parts and materials of a 3D model that have no name of their own were called `node_3` and `material_3` in the editor, but `node3` and `material3` when playing, so changes to them had no effect.

### Stage 2: 2D drawing (5 units)

It does not need the new logic: we record what today's engine tells its drawing part and play the recording in C++.

| Step | Content |
|---|---|
| 2a | Shapes, strokes, corners, gradients, clipping, paths |
| 2b | Text: all styles, wrapping, shrinking, fallback fonts |
| 2c | Pictures, nine-slice, prepared SVG |
| 2d | Glow, blur, shadows, blending |

**Done when** all 42 2D pictures are accepted.

#### Result of stage 2 (14 December 2026)

**Done.** The pictures were accepted on 14 December 2026.

| Goal | Result |
|---|---|
| All 42 2D pictures | 31 of them differ from today in less than 0.1 % of the pixels. The other 11 show text: up to 1.7 %, all at the edges of letters, which are a little sharper |
| Your projects | All 6 look the same, also the glow and the blades of Caldera. Only the 3D windows miss their see-through background (stage 3) |
| Same picture in the editor and in the car | 111 screens drawn by the Windows program and in a browser window: the same colors, also on two different graphics chips. A few single pixels differ in turned pictures without smoothing |
| What the engine keeps between frames is right | 150 random screens with 12 rounds of changes: 450 comparisons with a drawing from scratch, none wrong. Also clean under the tool that stops at the first wrong use of memory |
| Today's engine and the new one on random screens | 120 screens with every kind of node and setting. This found 3 mistakes in the new engine, which are repaired, and 6 in today's |

**How it draws now:**

- A frame is collected first and then drawn in one go. Car chips work in tiles; they lose much time when a program switches between pictures in the middle.
- Edges and shadows are calculated exactly in the shader, with no extra textures. Shapes can be as large as the screen: only their edges take memory.
- A group that is drawn as one picture (`isolate`, glow, blur) is drawn again only when something in it changes.
- Pictures come from the package. Where the graphics system does not know compressed pictures (most desktop browsers), the engine unpacks them itself.

**Where the new engine differs on purpose.** In these cases today's drawing has a mistake, and the specification decides (section 2, rule 6):

1. Text with a color that fades out is drawn solid today.
2. Blend modes have no effect on nodes that also have a glow, a blur or a shadow.
3. An open shape that crosses itself is filled on one side only.
4. A pie slice (an arc as thick as its radius) starts and ends some degrees off.
5. A round gradient on text does not follow the shape of the box, as it does on shapes.
6. Numbers of equal width are a little blurred and one pixel lower than other text.
7. The outline of an ellipse disappears when it is thicker than the ellipse. With boxes it fills the shape, and now it does so here too.
8. A node with `isolate` cuts off its own shadow.
9. A conic gradient on an outline with `strokeAlign: center` starts again outside the box.

**Open:** text that runs from right to left. The browser orders it on its own today; our specification plans it for version 2. SheenBidi (section 6) would do it.

### Stage 3: 3D drawing (5 units)

| Step | Content |
|---|---|
| 3a | Models, materials, lights, environment |
| 3b | Shadows, tone mapping, model animations, part and color changes |
| 3c | Bloom, and 3D between 2D layers |

**Done when** all 15 3D pictures are accepted.

#### Result of stage 3 (15 December 2026)

| Goal | Result |
|---|---|
| All 15 3D pictures | 12 differ from today in 0.000 % of the pixels, the other three in 0.001 to 0.037 %, at the edges of letters |
| Your projects | All 6 are complete now, with the see-through 3D windows, bloom and shadows. The differences (up to 0.45 %) are the edges of letters and shapes |
| Same picture in the editor and in the car | 15 pictures, 9 project screens and 30 random scenes in the Windows program and in a browser window: at most 0.004 % different. Two different graphics chips: at most 0.012 % |
| Today's engine and the new one on random scenes | 240 views with random models, lamps, surroundings, shadows, changed materials and parts, movements, cameras and bloom. 210 differ by less than 0.05 %, the rest has known reasons (below). This found 3 mistakes in the new engine, which are repaired |
| What the engine keeps between frames is right | 1,056 comparisons with a drawing from scratch while the scenes change, none wrong |
| Use of memory | 36 scenes and many changes under the tool that stops at the first wrong use: nothing found |
| Speed in a browser window on the small graphics chip of this laptop, with 3D that moves | 8 of 9 project screens reach 64 to 144 pictures per second, Caldera in 1920 × 1200 reaches 49. On the larger chip a frame takes 0.2 to 3.3 ms |

**Repaired in the 2D drawing of stage 2.** Comparing the projects again showed two mistakes that none of the 42 pictures had: long flat ellipses had a thin gap along their middle, which made them too dark when blurred, and thick outlines on them were too square at the ends. Both are right now, the 42 pictures are unchanged, and a new picture test (`ellipse-flat`) watches over it.

**The 2D drawing is faster.** The first measurement at full size showed 10 to 20 ms per frame on the small chip. Edges and round clips were calculated for every pixel, although they matter only in a few. Now large shapes are drawn in parts: a plain inside and narrow strips for the edge; rings leave out their empty middle. That takes 1.3 to 12.5 ms, with the same pictures.

**Still open for speed:** frames where every path, text and glow changes at once take 40 to 90 ms. That does not happen in normal use, but stage 6 measures real runs with the logic. Not drawing what is hidden behind something solid would save more.

**How it draws now:**

- A scene is drawn only when something in it changes. The result is a picture of its own, which the 2D drawing puts between its layers.
- A shader only contains what a material needs: without pictures, skin or shadow there is nothing to calculate for them.
- Lamps, surroundings, tone curves and bloom use the formulas of three.js, so the look stays. All light is calculated with 16 bits; a graphics chip that cannot do that uses 8 bits.
- Up to 32 lamps per scene.

**Where the new engine differs on purpose:**

1. With an orthographic camera today's engine shows the surroundings as a small box in the middle. Now there are none then, because all rays would meet the same point.
2. `baseColorMap` does nothing today for materials without lighting (such as roads and floors). Now it works.
3. When one material is used by parts with different data (with and without tangents), any change to it turns the bumps of some parts around. Now each part keeps its own.
4. The shadow of a model with many copies (`EXT_mesh_gpu_instancing`) is cut off, because only one copy is counted. Now it is whole.
5. A bumpy clear coat with the file's own tangents, over smooth paint, is bent upside down. Now it follows the glTF standard.

Not carried over, as the deploy tool reports: lines and points, moving shape keys, sheen.

**Decided on 15 December 2026: lamps shine where they point.** Today's engine placed each directional lamp and spotlight 1 m above its node by mistake, so it shone 45° beside where the node pointed. Both engines now shine from the node along its −Z axis, and scenes have format version 2: opening an older project turns and moves each such lamp once, so that it lights the scene as before (stage 4).

### Stage 4: The editor draws with the new engine (2 units)

- The canvas, Play and the pictures Claude sees use the new drawing. The logic is still today's, so nothing changes in behavior.
- A setting switches between _previous_ and _new_.
- A check goes through your projects and lists every text that now breaks differently.

**Done when** your seven projects look right to you in the editor, and all of today's tests pass with the new drawing. **From here on, the look you design is the look that ships.**

#### Result of stage 4 (15 December 2026)

| Goal | Result |
|---|---|
| The canvas, the 3D scene views, Play and the pictures Claude sees draw with the new engine | Yes, after *Settings › Drawing › New*. *Previous* stays the default until you switch for good |
| Same pictures as accepted in stages 2 and 3 | All 58 test pictures, drawn live through the editor's own code, are the same pixel for pixel as those drawn from the recordings in the same browser. They are kept as `expected-native.png` next to each test |
| What the editor's live tree keeps is right | 58 recordings built node by node, then shaken 40 times each (subtrees moved and put back, nodes removed and made again, props taken away and sent again, the root swapped, a lost graphics context): 1,951 comparisons, none wrong. Under the tool that stops at the first wrong use of memory: 841 comparisons, nothing found |
| Your projects in the editor | Looked at for you on 15 December 2026, on copies: all six projects and the Drive Demo open in the desktop app with the new drawing, the canvas, the 3D scene editor and Play look right. Every screen, 3D scene and component (187 documents) drawn by both drawings on this laptop's graphics chip: at most 1.7 % of the pixels differ, all at the edges of letters and shapes; the 3D scenes differ by at most 2 of 255 steps. With today's engine, the converted lamps light your projects as before (0.000 %) |
| Texts that break differently | None. Every screen and component of your six projects and the Drive Demo, laid out as on the canvas at each of their screen sizes: 579 texts (806 measurements), measured by both engines. The widths differ by at most 0.2 px |
| Today's tests with the new drawing | The desktop app's smoke test (start, About, open sample, Play, save, preview, Claude's link with a screenshot, the Claude panel, recent projects) and the editor session test (Play on Home and on the 3D Vehicle page, a lost graphics context, no network requests outside the app) pass with both drawings. All 3,195 unit tests, the 55 C++ tests and the 58 pictures of today's drawing pass |

**Lamps.** Today's engine and the new one both shine from the node now; your projects are converted when they are opened (the originals go to `.hmicraft/backup/`). The 15 3D test pictures of today's engine are unchanged by the conversion (0.000 %), and so are those of the new engine.

**How it fits together.** A new package, `renderer-native`, offers the editor the same interface as today's drawing. Each canvas gets its own instance of the engine in WebAssembly (2 MB). The changes of a frame travel as one message. Pictures, models, light and fonts are prepared by the deploy tool's own steps, so the editor and a package start from the same data. The sandboxed Play page gets the engine and its font as bytes from the editor. WOFF2 fonts are unpacked by Google's brotli decoder (MIT), built into the module.

**3D picking** (clicks on models in the scene editor and taps in Play) and the boxes around selected 3D nodes are calculated by the engine from the posed models, also with skins.

**Slower to start:** the light of a 3D environment is prepared as for a package, which takes 1.7 s for the Drive Demo's studio. A window does it once and shares it between its views, but Play prepares it again when it starts. Keeping prepared assets in the project's `.hmicraft` folder would remove both; it is open.

**Not yet with the new drawing:** device preview and web export (they keep today's drawing until stage 7), models compressed with Draco and textures in KTX2 (none of your projects uses them; such a model shows an error), and vector pictures that become much larger by zooming in are drawn again a moment later.

### Stage 5: Logic (6 units)

| Step | Content | Tests that must pass | Sum |
|---|---|---|---|
| 5a | Expressions, number and text formats, languages | 22 | 22 |
| 5b | Nodes, properties, components, lists, layout | 87 | 109 |
| 5c | States, triggers, actions, timers, themes | 71 | 180 |
| 5d | Data, signals, recordings, live feed | 44 | 224 |
| 5e | Touch, drag, scroll, focus | 57 | 281 |
| 5f | Animations, layers, guides | 67 | 348 |
| 5g | Pages, overlays, transitions | 62 | 410 |
| 5h | 3D scene logic, model clips, picking | 57 | **467** |

**You get:** a counter that goes from 0 to 467.

#### How stage 5 is built

- **One library, `native/logic`**, follows today's logic (`packages/runtime-core`, about 28,000 lines) part by part, with the same rules and the same order of work per frame. Its `Player` answers the same questions as today's: values of props and the layer they come from, layout boxes, states, data, navigators, overlays, the trace and the Console.
- **The drawing gets the same calls as today's backend** (create, change, order, remove nodes), but directly in C++, without messages.
- **Props come from `props.json`.** A script turns it into a C++ table, so the defaults, types and roles stay in one place.
- **Layout uses Yoga 3.2.1**, the same library and version as today, so boxes come out the same.
- **The tests:** `native/tools/conformance.ts` packs each behaviour test, lets the engine play its script (`artz_conformance`) and compares the result with `expected.json` by the same rules as today's runner. It prints the counter per step.
- **Order:** 5a to 5h as above. A step is done when its tests pass and those of the earlier steps still do.

#### Stage 5 result (2026-12-15)

Sorting the 509 tests exactly gives **473 for stage 5** (the table above estimated 467) and 36 for stage 7: 20 change documents while they run, 16 use the editor's own functions (its camera, pinned states, scrubbing, device sizes, reloading assets).

| Step | Tests | Pass |
| --- | --- | --- |
| 5a Expressions, formats, languages | 22 | **22** |
| 5b Nodes, props, components, lists, layout (Yoga stacks, grids, virtual lists) | 92 | **92** |
| 5c States, triggers, actions, timers, themes | 77 | **77** |
| 5d Data, signals, recordings, live feed | 44 | **44** |
| 5e Touch, drag, scroll, focus | 50 | **50** |
| 5f Animations, layers, guides | 67 | **67** |
| 5g Pages, overlays, transitions | 62 | **62** |
| 5h 3D scene logic, model clips, picking, orbit camera | 59 | **59** |
| **Counter** | **473** | **473** |

All 473 pass with the engine's logic (`native/logic`), played by `artz_conformance` and compared by today's rules (`node native/tools/conformance.ts`). The 3D math gives JavaScript's last digit (`native/tests/math3d_test.cpp`).

### Stage 6: Everything together on Windows (2 units)

- **Play native** starts a project in a real Windows program.
- **Deploy › Windows** writes the program and the package.

**Done when** your seven projects (Alpenglow, Caldera, HybridCluster, HybridIC, LumenFlow, VoyaCenterDisplay, Drive Demo) run in the Windows program, match the editor within the limit from stage 0, meet the goals in section 9, and run 8 hours without growing in memory.

#### How stage 6 is built

| Step | Content | Done when |
|---|---|---|
| 6a | **One engine** (`native/engine`): opens a package, runs the logic, gives its fonts, pictures and models to the drawing and draws. The C interface of section 4.5 (`artz_engine.h`) | The golden fixtures, played by the engine's logic, give the same pictures as the editor's new drawing (`expected-native.png`) |
| 6b | **The Windows program**: a window of any size and pixel density, mouse, touch, wheel and keys, a picture with each picture of the screen, an error page for a broken package. It uses only the C interface, as a customer's program would | It plays the golden fixtures and your projects; damaged packages give an error, never a crash |
| 6c | **In the editor:** _Play native_ and _Deploy › Windows_ (a folder with the program, the package and the licenses of the libraries) | Both work in the built app |
| 6d | **Your seven projects**: every screen, 3D scene and component in the program against the editor | Within the limits of stage 0 |
| 6e | **Speed and memory**: section 9 measured, then 8 hours of random touches and data | The goals of section 9; no growth of memory |

Outside values come in through the same door as the editor's _Live values_ (a data override), so `artz_set_number(e, "data.vehicle.speed", 87.5)` behaves like moving that value there. `artz_on_write` tells the program what the HMI writes to its data, as a data feed with _send writes_ learns it.

#### Stage 6 so far (2026-12-15)

| Step | State | Measured |
| --- | --- | --- |
| 6a One engine, C interface | **done** | The 58 golden fixtures, played by the engine's logic and drawn by its drawing on this laptop, are within the limits of stage 0 against the editor's new drawing; 57 have exactly the pixels of today's logic drawn on the same chip, the last differs by 1 step. Still 473 of 473 behavior tests |
| 6b Windows program | **done** | _HmiCraft Player_ plays all seven projects. 600 pictures of each under the memory checker: no fault. 1,950 damaged packages, half refused at opening, half played with random touches: none crashed |
| 6c Play native, Deploy › Windows | **done** | The desktop smoke test, now 10 steps, passes: Play native starts the program and it keeps running; the deployed folder (program, package, `player.cfg`, licenses) plays on its own |
| 6d Your seven projects | **183 of 187** | Every screen, component and 3D scene, program against editor: 183 within the limits. The other 4 differ in 1 to 6 single pixels (5 steps of gradient smoothing; one edge pixel by 37) |
| 6e Speed and memory | in part | See below. The 8-hour run is not done yet |

Found and repaired on the way, in the logic of stage 5 (the behavior tests could not see them): `time.now` never moved (the logic had no clock), automatic states that read `time.ms` did not change, text was measured without equal-width digits and without the fallback fonts of the locale. In the drawing (also the editor's): FreeType's outliner read memory before its buffer for a stroked path with a part of no length (Alpenglow crashed). In the engine: at a fractional density the screen sat 1 px off.

**Speed (section 9).** Logic alone, on the stand-in drawing of the behavior tests, 600 frames of each start screen in Play mode (`native/tools/logic-speed.mts`):

| Project | Nodes | Today, typical | Today, slow frames (95 %) | Engine, typical | Engine, slow frames (95 %) | Faster |
| --- | --- | --- | --- | --- | --- | --- |
| Alpenglow | 504 | 1.32 ms | 1.77 ms | 1.43 ms | 1.84 ms | 0.9× |
| Caldera | 644 | 1.75 ms | 2.30 ms | 1.73 ms | 2.20 ms | 1.0× |
| HybridCluster | 278 | 0.34 ms | 0.50 ms | 0.18 ms | 0.20 ms | 1.9× |
| HybridIC | 988 | 0.71 ms | 0.99 ms | 0.40 ms | 0.52 ms | 1.8× |
| LumenFlow | 500 | 0.55 ms | 0.74 ms | 0.93 ms | 1.45 ms | 0.6× |
| VoyaCenterDisplay | 116 | under 0.01 ms | under 0.01 ms | under 0.01 ms | under 0.01 ms | 2.5× |
| Drive Demo | 55 | 0.19 ms | 0.37 ms | 0.08 ms | 0.12 ms | 2.3× |

The goal "twice as fast" is reached, or nearly, for the four smaller projects; Alpenglow and Caldera are as fast as today, LumenFlow is slower. Profiles (`artz_conformance --speed … --profile`) show where: a faithful port of today's logic asks for memory many times per binding (texts, lists, objects). Four changes doubled its speed today; the rest needs a broader change of how the logic keeps names and values.

In the program at 1920 × 1080 (`HmiCraftPlayer --fullscreen --stats`, 20 s each):

| Project | Pictures per second | Logic, ms | Drawing, ms | First picture |
| --- | --- | --- | --- | --- |
| Alpenglow | 144 (lowest second 127) | 3.3 | 2.6 | 0.8 s |
| Caldera | 91 (lowest 55); 16 of 29 s had a frame over 16.7 ms | 2.7 | 7.6 | 1.2 s |
| HybridCluster | 144 | 0.8 | 2.7 | 0.3 s |
| HybridIC | 144 | 1.2 | 2.4 | 0.4 s |
| LumenFlow | 144; one frame of 16.8 ms | 2.6 | 4.0 | 0.6 s |
| VoyaCenterDisplay | 144 | 0.05 | 0.4 | 0.3 s |
| Drive Demo | 144 | 0.7 | 0.2 | 0.4 s |

Open: Caldera's drawing, the logic of the three large projects, and 8 hours of random touches and data for memory.

### Stage 7: One engine in the editor (3 units)

- Play in the editor uses the new logic too. Changes you make show while it runs (23 tests), and the editor's own functions work with it (19 tests).
- **All 509 tests** pass with the new engine.
- Today's engine leaves the product after you agree. It stays in git.

#### How stage 7 is built

| Step | Content | Done when |
| --- | --- | --- |
| 7a | **The logic as WebAssembly** with today's player interface (`packages/logic-native`). The editor's bundle becomes a package of documents only; pictures, fonts and models still come to the drawing as today | Today's behavior-test runner, run against it, passes the 473 tests of stage 5 |
| 7b | **Changes while it runs**: documents patched, replaced and removed, as you edit | 20 more tests |
| 7c | **The editor's own functions**: pinned and previewed states, scrubbing, clip previews, device sizes, reloading assets, the editor's camera, aids and look in 3D, grid tracks, guides | 16 more tests: all 509 |
| 7d | **The editor works with it**: canvas, 3D scene views, Play and the pictures Claude sees, with the setting _Engine › New_ | The golden pictures, the acceptance tests, and the editor at least as fast as today |
| 7e | Your look at your projects in the editor. Then today's engine leaves the product, after you agree | Your yes |

A change of a document while it runs makes a new package of documents only. Texts and expressions keep their numbers from one package to the next, so the parts that did not change stay as they are in the running logic.

#### Stage 7 so far (2026-12-15)

**7a is done.** The C++ logic runs as WebAssembly (`packages/logic-native`, 1.4 MB) behind today's player interface. Today's behavior-test runner (`packages/runtime-core/src/conformance-run.ts`, now shared) runs it with the same stand-in drawing as today's logic: **all 473 tests of stage 5 pass**; the 36 of 7b and 7c wait. Today's stand-in drawing found what the C++ test driver could not: the logic did not remove its nodes from the drawing when it tore its tree down (a Play restart), and a removed player freed its parts in the wrong order.


**7b is done.** Documents now change while the logic runs: patched, replaced or removed. The editor's side keeps the documents, applies the change as today's logic does and packs them again with the same packer, so texts and expressions keep their numbers; the C++ logic takes the new package and updates what runs in place, as today: changed nodes are compared and updated, children matched by their id, instances and screens of a changed component or screen follow (or are built again when their root changed), overlays follow, and running animations keep their time with the new definition. **19 of the 20 tests of changes pass**; the 20th also scrubs an animation (7c). In all, 492 of the 509 tests pass with the C++ logic; 17 wait for 7c.

**7c is done.** The editor's own functions now run in the C++ logic: pinned states and transition previews, scrubbed animations (applied again after every change), clip previews, a new device size, reloading an asset (a new package with the assets as they are, so data tables stay valid), the 3D editor camera, aids and look, grid tracks, guides, stats and the values of a snapshot. **All 509 behavior tests pass with the C++ logic.** A new side-by-side test compares the functions the behavior tests do not call with today's logic on all 159 design-mode test projects (every state of every group previewed, at mid-transition and at its end); it found that transition previews did not move with time in design mode, now fixed. One fix of 7b's: data tables point into the package, so a change re-points them into the new package.

**7d is done, but Play starts later.** *Settings › Drawing* became *Settings › Engine*: *Previous* (the logic and drawing of version 1), *New drawing* (the logic of version 1 drawn by the C++ engine, as stage 4 left it; an earlier *Drawing › New* counts as this) and *New* (the C++ engine's logic and drawing). With *New*, the canvas, the 3D scene views, Play and the pictures Claude sees run the C++ logic: one module per window serves every player, and the sandboxed Play page gets it as bytes, like the drawing. Device preview and web export keep the previous engine for now.

| Check | Result |
| --- | --- |
| Golden pictures (`tools/golden/run.ts --logic`) | 58 of 58, every one the same pixels as the pictures accepted for the C++ drawing |
| Editor session test (Play on Home and on the 3D Vehicle page, a lost graphics context, no requests leaving the app) | passes with all three choices |
| Desktop smoke test (10 steps, Claude's link with a picture, the Windows player) | 10 of 10 with *New* and with *Previous* |
| Speed of the editor's logic (`native/tools/editor-logic-speed.mts`, your six projects and the Drive Demo) | loading a screen about as fast as today (3.6–21 ms against 3.9–23 ms; faster on five, up to 1.2 ms slower on two); an edit 0.5–2.1 ms against 0.05–0.8 ms, well under a frame |
| Speed of the built editor (`tools/perf/run.ts --engine`, same C++ drawing, today's logic against the C++ logic) | the same for opening the demo, Play's frames, panning and zooming, selection and the inspector; undoing 1,000 steps 120 → 25 ms; a change reaching Play the same (64.7 against 64.9 ms); **Play starts 30–40 ms later** (about 207 against 248 ms) |

Play's page starts cold each time: the C++ logic's code runs for the first time, and the page packs the project, compiling every expression (25 ms for the Drive Demo). Warm, both logics load the demo in about 4 ms.

Found and repaired on the way: every edit built the shown screen again (the package keeps a document's kind, not its `format` field, and the check read the field); the C++ logic did not measure texts again when a font finished loading (on the target, fonts are there before the first picture); without a time zone given it used UTC where today's logic uses the machine's. Edits got fast by keeping what did not change: the packer keeps the bytes of unchanged documents and is shared by a project's players, and the C++ reader keeps the values of documents whose bytes did not change.

**7e: ready for your look.** Looked at for you on 15 December 2026, on copies of your six projects and the Drive Demo:

- **Every document, both logics.** Every screen, component and 3D scene (187 documents) drawn through the editor's own code by the C++ drawing, once with today's logic and once with the C++ logic (`native/tools/look.ts --logic`): all 187 the same pixels, no problems reported.
- **The desktop app with _Engine › New_.** Each project opens with the C++ drawing and logic; the canvas shows the start screen, the first 3D scene opens in the scene editor, Play runs with live values. The two road scenes (HybridIC, LumenFlow) look the same with both logics.

**What removing today's engine takes**, once you agree (its own step, after your look):

1. Device preview and web export move to the C++ engine. Their page (`player-web`, 4.2 MB of script today) then carries the engine's two modules (2.0 MB drawing, 1.5 MB logic) and its font as files.
2. _Settings › Engine_ goes; the editor, Play and Claude's pictures always use the C++ engine.
3. The code of version 1 leaves: the logic in `runtime-core` (about 28,000 lines; its types, the editor's expression checks, the patch and bundle helpers stay) and the PixiJS and three.js drawing in `renderer-web`, with their dependencies and licenses.
4. Tests that make today's player move to the C++ logic, which runs in Node too; the pictures of today's drawing (`expected.png`) and the tools that compare old with new go.
5. It all stays in git.

**7e is done: today's engine left the product on 15 December 2026, on your word ("Remove it now").** The C++ engine is HmiCraft's only engine: the canvas and 3D scene views, Play, the pictures Claude sees, device preview and web export run its logic and drawing as WebAssembly; _Settings › Engine_ is gone. What left, all still in git:

- The logic of version 1 in `runtime-core` (28 modules, about 28,000 lines). What players share stays there: the `Player` and `RenderBackend` interfaces, the stand-in drawing of the tests, the data, easing, path and 3D helpers, and the behavior-test runner.
- The drawing of version 1 (`renderer-web`, PixiJS and three.js). Its pure SVG, path, gradient and color helpers moved to a new package, `@hmicraft/vector`; the glTF information to `renderer-native`. PixiJS and the JavaScript Yoga left the dependencies and the notices (42 → 27 npm packages); three.js stays for the scene editor's handles and the deploy tool's EXR reading.
- The Draco and KTX2 decoders of three.js: the engine does not read those yet, as before.
- The tools that compared the engine with today's (recordings, three.js model comparisons, text breaks, the look and speed comparisons, the side-by-side test of the editor functions), and the golden pictures of today's drawing: the accepted pictures of the engine are now `expected.png`.

Device preview and web export now carry the engine's two modules (2.0 MB drawing, 1.5 MB logic) and its font as files next to their page, with their licenses in its notices.

Before removing it, today's own player tests ran against the C++ logic: 196 of 212 passed at first. The 16 others showed small gaps, now closed: an overlay's emitted event is dropped as today, a listener that throws no longer escapes, `dispose` takes the tree out of the drawing, a garbage bundle is reported, CSV files read later (promises; device preview reads them so) arrive, an error's source range covers the whole binding, a single step while paused shows in `snapshot().t`. These 175 tests now test the C++ logic (`packages/logic-native/src/player-tests`), and so do the editor's, the Play page's and the standard library's tests that made today's player.

| Check | Result |
| --- | --- |
| Behavior tests with the C++ logic | 509 of 509 in WebAssembly, 473 of 473 natively (stage 5's counter) |
| Golden pictures | 58 of 58, the same pixels |
| Unit tests | All pass: editor 937, logic 686, model 370, expr 457, std-library 191, deploy 92, schema 91, player 56, runtime-core 52, protocol 51, vector 27, drawing 8; C++ 58 |
| Types and lint | Clean |

### The open items of stages 6 and 7 (17 December 2026)

On your word ("Let's finish the open engine items"), worked through in this order. Measured on this laptop while another program of yours kept four of its cores busy, so times in ms are rough; the logic's speed is given in processor cycles of its own thread, which other programs hardly change.

**The release build.** The desktop app built in release passes the desktop smoke test, 10 of 10 steps. A release build asks for the deploy folder with the folder dialog, which no test can use, so there the test leaves out the deploy (debug builds still check it).

**The logic's speed.** The C++ logic was a faithful port of version 1, and did as much work: when a value changed, every prop of each node that read it was worked out again, and a changed param of a component worked out every node inside that read any of its params. Now it notes which prop and which param read each value, and works out only those (06 § 6.7 asks exactly this: an expression runs again when one of *its* dependencies changed). On the way: `nodes.<name>` finds that one node instead of making all of `nodes`; what a node read is kept when only some of its props run again; each dependency knows its kind, so a walk skips what cannot have changed; the values sent to the drawing are kept by prop number, not by name. Logic per frame, as in stage 6:

| Project | Stage 6, typical | Cycles per frame, stage 7 → now | Now, typical | Version 1, typical | Faster than version 1 |
| --- | --- | --- | --- | --- | --- |
| Caldera | 1.73 ms | 4.43 → 2.30 million (1.9×) | about 0.90 ms | 1.75 ms | 1.9× |
| Alpenglow | 1.43 ms | 3.53 → 1.91 million (1.85×) | about 0.77 ms | 1.32 ms | 1.7× |
| LumenFlow | 0.93 ms | 2.31 → 1.34 million (1.7×) | about 0.54 ms | 0.55 ms | 1.0× |
| HybridIC | 0.40 ms | 1.01 → 0.73 million (1.4×) | about 0.29 ms | 0.71 ms | 2.5× |
| HybridCluster | 0.18 ms | 0.44 → 0.31 million (1.4×) | about 0.13 ms | 0.34 ms | 2.7× |
| VoyaCenterDisplay | under 0.01 ms | about 3,000 (the same) | under 0.01 ms | under 0.01 ms | 2.5× |
| Drive Demo | 0.08 ms | 0.199 → 0.125 million (1.6×) | about 0.05 ms | 0.19 ms | 3.8× |

"Now" is stage 6's time divided by the change in cycles (`artz_conformance --speed` counts them; the committed stage 7 built beside it for the comparison). The 473 behavior tests natively, the 509 in WebAssembly and the 58 golden pictures give the same answers as before.

**An edit in the editor.** A plain change of a prop (a text, a color, a size) no longer packs the whole document again: the logic changes its own copy of the document (`patchDoc`) and looks only at the changed nodes. Anything else (bindings, tokens, other places than props) still comes as a package. One text edit and a step on the 2,000-node screen of the speed tests: 0.3 ms and 0.6 ms (with the package it was 12 ms and 1.7 ms on the same busy machine; version 1 took 1.5 ms in all on a quiet one). Seven new tests play every change both ways side by side, in design and Play mode: the same drawing calls, layout, values and trace.

**Play's start.** Still 30–40 ms later than version 1. The project is already packed while the drawing gets ready; what is left is the first run of the logic's code in each new Play page (about 55 ms cold, 15 ms warm in Node). It would go if the Play page were kept between runs instead of made anew for each; that is a choice of yours, as a new page per run is what keeps runs apart.

**Caldera's drawing.** Measured off the screen (`proof_engine_fast --speed`, 1920 × 1080, on the GTX 1650 Ti as HmiCraft Player runs): a frame is typically 7.3 ms with the chip's work, but one in twenty takes 18–24 ms. The slow frames come in runs, while the project animates shapes that the drawing rasterizes on the processor: a filled line of about 1,250 points covering 1,250 × 1,060 px costs 4–6 ms each time it changes, and lines that turn are rasterized again each frame. Parts of a path that cannot be seen are now left out before rasterizing (the same pixels: whole sub-paths of a fill, runs of a line with a margin wider than any join or cap); a turning line of which only a thin strip shows got ten times cheaper. What remains needs shapes filled by the graphics chip instead of the processor, a larger piece of work. On the laptop's built-in Intel chip the same frames take 38 ms: there the chip itself is the limit.

**Data feeds in HmiCraft Player.** The Windows engine now connects data feeds (08 § 8.5) with Windows' own WebSockets (WinHTTP; nothing downloaded): one thread per feed, values reach the logic before each step, writes go back with `sendWrites`, and it connects again after 0.5 s, doubling to 5 s, as the player page does. _Play in a Windows program_ always connects them, as Play in the editor does; _Deploy › Windows_ has a **Data feeds** option, off by default as in web export (`feeds = on` in `player.cfg`). `native/tools/feeds-check.mts` runs the program against a WebSocket server: a value in and its write out, the server closing, the program back after 0.55 s, a batch in and out.

**Memory.** `proof_engine --soak` plays a package as fast as it can (about 2,000 frames a second, each 16.67 ms of the project's time) with random taps and drags, and notes its memory every 30 s. Caldera stays level: what it uses (working set) is 220–245 MB over 7 minutes; what it asked of Windows swings up and down with the graphics driver. **The Drive Demo grows**: about 1–2 KB a frame while taps open and close screens and dialogs; without taps it stays level (150 → 152 MB over 225,000 frames). The cause: when a screen or overlay closes, its nodes and document instances are only marked as gone, and stay in the player's lists until the project stops. That is how version 1 worked too, but there JavaScript's garbage collector freed them once nothing pointed at them; in C++ nothing does. The committed stage 7 grows the same way. Freeing them needs care, because timers, waits, input, layout and animations may still point at a node after it is gone.

**Fixed the same day, on your word ("fix that memory leak issue").** At the start of a step, once 128 nodes were removed, the logic frees the removed nodes and document instances that nothing points at any more (`sweep` in `native/logic/src/player.cpp`). Caches and queues forget them; whatever gives such a pointer a meaning keeps it for a later sweep, with its parents and documents: a live node or document, a navigator, an overlay, an animation, a gesture, focus, a timer or a wait, and since 1.0.1 also a delayed call, an `await` and a queued event. (At first nothing was freed while one of these waited, so a design with a long `await` still grew.) Navigators of navigator nodes that went go with them. Checked with `ARTZ_SWEEP_ALWAYS`, which sweeps at every step: the 473 behavior tests natively, also built with Visual Studio's address checker (`--sanitize`; a use of freed memory stops the program), and one minute of random taps on each of the seven projects under the address checker: no error. The Drive Demo with random taps for 10 minutes, about 1.9 million frames (some 9 hours of the project's time at 60 frames a second): what it uses stays at 105–118 MB (it was 883 MB after 7 minutes); what it asked of Windows swings with the driver and does not grow. The 8-hour run in real time, on the computer or a board, can follow when you want it.

**Still open:**

- The 8-hour run in real time (the leak above is fixed).
- The logic is twice as fast as version 1 on the smaller projects and nearly so on Caldera (1.9×) and Alpenglow (1.7×); LumenFlow is as fast as version 1. More needs the broader change this plan named in stage 6 (names as numbers, values without asking for memory).
- Caldera's slow frames: shapes filled by the graphics chip.
- Play's start: keeping the Play page between runs (your choice).
- 4 of your 187 documents differ between the program and the editor in 1 to 6 single pixels (stage 6d).
- Draco and KTX2: reading them needs their decoders, which are downloads (your yes).

### After that

CAN signals, then the targets. They got their own plan (Docs/plans/deployment-and-can.md): CAN first; the targets became integration kits in source for QNX, Android and any other platform, which a car's software team or a coding agent builds for its board, instead of a system layer of ours per target.

The drawing stages (2 to 4) and the logic stage (5) do not depend on each other. If one is stuck, we continue with the other.

## 8. How we test

| Test | What it proves |
|---|---|
| 509 behavior tests | Same values, events and errors as today, number for number |
| Compare runs | Both engines play the same project for minutes with random touches and data; every difference is a bug |
| 57 pictures against today's engine | The new engine keeps today's look. These are two different engines, so small differences are allowed here, and **you accept each picture once** |
| **Editor against Windows program**, the same 57 pictures | One engine in two homes. Strict: the limit measured in stage 0 |
| The 57 pictures against the accepted new ones | No change by accident later: at most 0.1 % of the pixels may change |
| Damaged files | A broken package shows an error and never crashes |
| Memory and speed | Section 9, checked by a script |

## 9. Speed goals

Logic per frame today, _measured_ on this laptop without drawing (a frame at 60 pictures per second has 16.7 ms):

| Project | Nodes | Typical | Slow frames (95 %) |
|---|---|---|---|
| Caldera | 643 | 1.85 ms | 2.57 ms |
| Alpenglow | 503 | 1.39 ms | 2.50 ms |
| HybridIC | 987 | 0.71 ms | 1.27 ms |
| LumenFlow | 499 | 0.54 ms | 0.78 ms |
| HybridCluster | 277 | 0.35 ms | 0.62 ms |

Goals for the new engine on this laptop (_goals, not promises_):

- Logic at least twice as fast as today, with no memory requested during normal running.
- All seven projects at a steady 60 pictures per second in 1920 × 1080.
- First picture within 1 second after start.
- In the editor at least as fast as today. WebAssembly is usually somewhat slower than a normal program; stage 0 measures how much.

Car chips are slower than this laptop. Whether a project is smooth there can only be measured on a board.

## 10. Risks

| Risk | What we do |
|---|---|
| **Text looks or breaks differently** | Tested first, in stage 0. Same font files and the same line-breaking rules |
| **3D looks different from today** | Same formulas, and the sphere scene in stage 0 |
| **The editor and the car still differ** | One code, the test between both, and _Show as on target_ |
| **The switch breaks something in the editor** | The setting to go back, all of today's tests with the new drawing, and your own look at the seven projects |
| **It takes long before there is something to see** | Pictures after stage 0, real scenes in stage 2, your own projects in the editor after stage 4 |
| **New features slow it down** | New features wait, or must be built twice until stage 7 is done |
| **Weak graphics chips lack a feature** (fine color steps, soft edges) | The engine checks at start and uses a simpler method; the report names it |
| **A library causes trouble on a system** | Only five in the engine and its tests, all small and replaceable |
| **We cannot measure real car speed** | A Raspberry Pi later; until then we say "correct in the emulator", not "fast enough" |

## 11. Not in the first version

- Safety-certified warning lamps (ISO 26262). The package will mark them, so a certified part can draw them one day.
- Chips without OpenGL ES 3.0, and QNX 7.1.
- Video, particles and custom shaders: today's engine does not have them either.

## 12. Asked and answered

Agreed on 14 December 2026: a local commit before the work starts, decisions 1 to 7 in section 5, and the downloads in section 6. On 15 December 2026: stage 3 accepted and committed, lamps corrected with a conversion of existing projects, no Arabic or Hebrew text in the first version, and the download of brotli.

Not needed yet: whether the engine will be open source. It matters before QNX, because QNX's free license covers open-source ports but not commercial development.
