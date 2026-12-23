# 12. Native package

A package (`.hcpkg`) is one file that holds everything the native engine needs to play a project: documents, expressions, texts, fonts, pictures, 3D models, environment light and recorded data. The deploy tool (`packages/deploy`) makes it on the author's computer; the engine (`native/`) only reads it. Why and when: [Docs/plans/native-engine.md](../plans/native-engine.md).

The format is our own design and may change with every version until the first release; the version number in the header decides.

## 12.1 Principles

- **Prepared.** Work that can be done on the author's computer is not done on the target: there is no parser for JSON, expressions, messages, CSV, SVG, glTF or compressed fonts in the engine.
- **The same input gives the same file**, on every computer. Documents come in the order of their paths, nothing depends on time, place or the graphics chip, and calculations that could differ in the last digit run in our own code (`native/prepare`, compiled to WebAssembly). One exception: vector pictures are drawn by the browser the deploy tool runs in, so another version of it may draw them slightly differently.
- **Nothing is trusted.** The reader checks every offset, count, index and text before anything is used. A damaged file gives an error and never a crash (09 § 9.7). Sections carry a hash, but the checks do not rely on it.
- **Ready to map.** Large data is aligned and can be used where it lies in the file, without a copy.
- **No silent gaps.** What cannot be packed is a problem in the report of the deploy tool, with the asset and the reason.

## 12.2 File

All numbers are little endian. `u8`, `u16`, `u32`, `u64`, `f32`, `f64` have their usual meaning; `v` is an unsigned LEB128 number of at most 32 bits, `z` a zigzag-coded signed one.

| Offset | Type | Header (64 bytes) |
|---|---|---|
| 0 | 8 bytes | `48 43 50 4B 0D 0A 1A 0A` ("HCPK" and four bytes that show damage by text transfer) |
| 8 | `u32` | Format version, now 1 |
| 12 | `u32` | 0 (reserved) |
| 16 | `u64` | Size of the file in bytes |
| 24 | `u32` | Number of sections, at most 65,535 |
| 28 | `u32` | 0 (reserved) |
| 32 | `u64` | Hash of the section table |
| 40 | 16 bytes | 0 (reserved) |
| 56 | `u64` | Hash of the bytes 0 to 55 |

The section table follows at offset 64. Each entry has 32 bytes:

| Offset | Type | Entry |
|---|---|---|
| 0 | 4 bytes | Kind, four ASCII letters |
| 4 | `u32` | Number of the section within its kind, counted from 0 |
| 8 | `u64` | Offset in the file, a multiple of 16 |
| 16 | `u64` | Size in bytes |
| 24 | `u64` | Hash of the bytes |

Sections lie in the order of the table, without overlap; gaps are filled with zeros and shorter than 16 bytes. The hash is XXH64 with seed 0.

| Kind | How many | Content |
|---|---|---|
| `TEXT` | 1 | All names and texts (12.3) |
| `CODE` | 1 | Compiled expressions (12.4) |
| `DOCS` | 1 | The documents (12.5) |
| `MSGS` | 1 | The texts of all languages, ready to fill in (12.6) |
| `ASET` | 1 | The list of assets (12.7) |
| `FONT` | any | One font file each (12.8) |
| `PICT` | any | One picture each (12.9) |
| `MODL` | any | One 3D model each (12.10) |
| `LITE` | any | One environment light each (12.11) |
| `DATA` | any | One table of recorded data each (12.12) |

`TEXT`, `CODE`, `DOCS`, `MSGS` and `ASET` are read when the package is opened. The others are checked when they are first used, on the loader thread.

## 12.3 `TEXT`: names and texts

`u32` count, then for each text an `u32` offset into the bytes that follow the table and an `u32` with the length in UTF-16 units shifted left by one; the lowest bit is 1 when the text is stored as UTF-16 (at an even offset), 0 when every unit is ASCII and takes one byte. Texts are stored once, in the order of their first use. Other sections name a text by its number.

## 12.4 `CODE`: expressions

The module of `packages/deploy/src/expr-code.ts`, where its format is described. Equal sources share a program.

## 12.5 `DOCS`: documents

`v` count, then for each document: `u8` kind (0 project, 1 screen, 2 component, 3 scene3d, 4 tokens, 5 data), `v` size in bytes, and a value. The project comes first, the others in the order of their paths. Strings documents are in `MSGS` instead.

Data documents leave out what the program has no use for: their `feed`, unless it is enabled and the program may connect it ([08 § 8.5](08-preview-and-protocol.md#85-external-data-feed-p1)), and the notes of a CAN catalog (`catalog`, and `comment` of messages and signals).

A value is a tag (`u8`) and its content:

| Tag | Value | Content |
|---|---|---|
| 0 | null | |
| 1, 2 | false, true | |
| 3 | whole number | `z` |
| 4 | any other number | `f64` |
| 5 | text | `v` number in `TEXT` |
| 6 | list | `v` count, values |
| 7 | object | `v` count, then per key `v` number in `TEXT` and a value, in the order of the document |
| 8 | expression | reference to an expression |
| 9 | binding: `{"$bind": …}` | reference to an expression, then the object's other fields as in tag 7 (`fallback`, `smoothMs`) |
| 10 | token: `{"$token": …}` | `v` name in `TEXT` |
| 11 | localized text: `{"$t": …}` | `v` key in `TEXT`, then `args` as in tag 7 |

Tag 8 stands where the document has the source of an expression as plain text (`when`, `itemKey`, …). Values nest at most 200 levels. Fields that only the editor uses (`editor`, `format`, `formatVersion`) are left out.

A reference to an expression is `v`: the number of its program in `CODE` plus 1, or 0 for an expression that does not compile. Its error follows then: `v` code and `v` message (both in `TEXT`), `v` start and `v` end in the source. The engine reports it whenever it would evaluate the expression, as the editor's player does.

Tags 9 to 11 stand only where the runtime looks for such values. In other literal data, an object with `$bind` is an object like any other (tag 7).

## 12.6 `MSGS`: texts of the languages

`v` number of languages, then for each, in the order of their codes: `v` code in `TEXT`, `v` count and per text `v` key in `TEXT`, `v` problem and a message. The problem is 0, or the number of a text plus 1 that says what is wrong with a plural block (05 § 5.14 `string.plural`).

A message is `v` count and that many parts, each a tag (`u8`) and its content:

| Tag | Part | Content |
|---|---|---|
| 0 | text | `v` number in `TEXT` |
| 1 | `{name}` | `v` name, `v` how it was written (both in `TEXT`; shown when the value is missing) |
| 2 | plural block | `v` name, `v` how it was written, `f64` offset, `v` count of cases, per case `u8` (0 to 5: zero, one, two, few, many, other; 6: an exact value, then `f64`) and a message |
| 3 | `#` | |

A template with a mistake in a plural block has only texts and placeholders, as 02 § 2.11 says.

## 12.7 `ASET`: assets

`v` count, then for each asset, in the order of their paths: `v` id in `TEXT`, `u8` kind (0 image, 1 font, 2 model, 3 environment, 4 data), `v` number of sections and their numbers (`v`, within the kind that belongs to the asset), and a value (12.5) with its settings. An asset without sections could not be packed; the engine treats it as a file that failed to load.

The settings are those of the asset's meta file without `id`, `kind` and `stats`. A picture made from a vector image also has `naturalWidth` and `naturalHeight`, the size it has in the project.

An image has one `PICT`, a font one `FONT`, an environment one `LITE`, data one `DATA`. A model has one `MODL`; the `PICT` sections of its textures follow in the list, in the order in which the model counts them.

The last entry is the built-in font: id `default-font`, kind 1. The engine uses it for texts without a font and for characters that the project's fonts lack. It shares the section of a project font when that is the same family.

## 12.8 `FONT`: fonts

A TrueType or OpenType file, not compressed. WOFF and WOFF2 files are unpacked.

## 12.9 `PICT`: pictures

Made by `native/prepare`, read by `native/core/include/artz/picture.h`.

| Offset | Type | Header (32 bytes) |
|---|---|---|
| 0 | 4 bytes | `HCPI` |
| 4 | `u8` | Version of this layout, now 1 |
| 5 | `u8` | Format: 0 exact, 1 ETC2 RGB8, 2 ETC2 RGBA8 (EAC alpha) |
| 6 | `u8` | Flags: 1 colors are sRGB (else plain numbers such as normals), 2 opaque, 4 colors are multiplied by alpha |
| 7 | `u8` | Number of levels, from 1 to all (down to 1 × 1) |
| 8, 12 | `u32` | Width and height, 1 to 16,384 |
| 16, 20 | `u32` | Width and height before `maxSize` made the picture smaller; layout and nine-slice edges count in this size |
| 24 | 8 bytes | 0 |
| 32 | | Per level an `u32` offset from the start of the section and an `u32` size in bytes |

The levels follow, the largest first, each at the next multiple of 16, the top row first. Level _n_ has max(1, width >> _n_) × max(1, height >> _n_) pixels. ETC2 levels can be given to the graphics chip where they lie; format 1 is for opaque pictures, format 2 for all others. Colors are averaged as light and weighted by alpha, then multiplied by alpha as sRGB numbers. Pictures whose file is multiplied by alpha already (`premultiplied: false`, 02 § 2.12) keep their numbers.

An exact level is one stream of bits. Every pixel is predicted from its neighbors (seven predictors, one per row); only the difference is stored, as Huffman codes (at most 11 bits) whose table depends on how busy the place is. Pixels without a difference are stored as runs. The details are in `picture.h`.

The deploy tool can compress only where nobody sees it (`auto`). A picture stays exact when

- it has fewer than 4,096 pixels, or
- in one area of 64 × 64 pixels more than 1 % of the pixels have an error above 3 of 255 steps plus half the calmest difference around them, or
- in more than 2 % of its places, two smooth blocks of 4 × 4 pixels get a step of more than 2 % of the light there.

## 12.10 `MODL`: 3D models

Made from a glTF 2.0 file by `packages/deploy/src/model.ts`, read by `native/core/include/artz/model.h`. The engine uses the bytes where they lie. A number that refers to nothing is `0xFFFFFFFF`. The blocks follow each other, each at the next multiple of 16, and end exactly with the section:

| Block | Size | Content |
|---|---|---|
| header | 128 | `HCMO`, `u32` version 1, `f32` scale of the asset, `u32` triangles shown, `f32`×3 box min, `f32`×3 box max (what is shown, at rest, before the scale; zeros when nothing is shown), then `u32` numbers of: nodes, shown nodes, meshes, parts, vertex sets, index sets, materials, textures, pictures, skins, joints, clips, channels, timelines, numbers; `u32` bytes of texts, vertices, indices; zeros |
| nodes | 64 each | `u32` name, parent, mesh, skin; `f32`×3 position, ×4 rotation (x y z w), ×3 scale, `f32` drawing order; 0 |
| meshes | 16 | `u32` first part, parts, joints needed, triangles |
| parts | 40 | `u32` vertex set, index set, material, 0; `f32`×3 box min, ×3 box max |
| vertex sets | 48 | `u32` offset, vertices, bytes per vertex, largest joint number + 1; 8 × (`u8` type, normalized, numbers, offset) |
| index sets | 16 | `u32` offset, indices, largest index + 1, bytes per index (2 or 4) |
| materials | 144 | `u32` name; `u8` alpha mode (0 opaque, 1 mask, 2 blend), double-sided, unlit, 0; `f32`×4 base color, metal, roughness, ×3 emissive, its strength, normal scale, occlusion strength, alpha cutoff, clear coat, its roughness, its normal scale, index of refraction, specular, ×3 specular color; `u8`×4 base color and `u8`×4 emissive as sRGB; `u32`×10 textures (base color, metal/roughness, normal, occlusion, emissive, clear coat, its roughness, its normal, specular, specular color); 0 |
| textures | 36 | `u32` picture; `u8` coordinates (0, 1), wrap S, wrap T (0 repeat, 1 clamp, 2 mirror), magnify (0 nearest, 1 linear), minify (0–5 in OpenGL's order), 0×3; `f32`×6 transform: x' = t0·x + t1·y + t2, y' = t3·x + t4·y + t5 |
| skins | 16 | `u32` first joint, joints, first number of the matrices (16 per joint, columns first), 0 |
| joints | 4 | `u32` node |
| clips | 16 | `u32` name, `f32` seconds, `u32` first channel, channels |
| channels | 16 | `u32` node; `u8` path (0 position, 1 rotation, 2 scale), `u8` interpolation (0 step, 1 linear, 2 cubic), `u16` 0; `u32` timeline, `u32` first value |
| timelines | 8 | `u32` first number, keys |
| numbers | 4 | `f32`; the key times come first |
| texts | | as in 12.3 |
| vertices, indices | | each set at a multiple of 16, ready to upload |

Colors are linear unless stated.

- **Nodes.** Parents come before their children. Shown nodes come first, depth first, so the first node with a name is the one `part.<name>` addresses. The rest only serve skins and clips. Drawing order already includes that of the nodes above. Copies of an instanced mesh are nodes without a name.
- **Vertices.** The eight attributes are position, normal, tangent, texture coordinates 0 and 1, color, joints, weights. The type plus `0x1400` is OpenGL's name for it. Each starts at a multiple of 4; 0 numbers means it is missing. Small whole-number types stay small. Only what the material uses is there, and texture coordinates 0 for `baseColorMap`. A mesh without normals gets those of its triangles.
- **Triangles** always have indices. 65535 is never a 16-bit index.
- **See-through parts** that are equally far come in the order of nodes and parts. Distance is measured at the middle of the part's box.
- **Normal maps.** Without tangents, y is multiplied by the negative scale.
- **Skins.** A skinned part ignores the place of its own node.
- **Cubic keys** have three values: slope before, value, slope after.
- **Materials.** A material without a name stands for parts that have none. One that nothing shows keeps its values but not its pictures.

Carried over: metallic-roughness materials with all their textures, alpha modes, `KHR_materials_clearcoat`, `_emissive_strength`, `_unlit`, `_ior`, `_specular`, `KHR_texture_transform`, `KHR_mesh_quantization`, meshopt and Draco compression, Basis textures, `EXT_mesh_gpu_instancing`, skins and clips. The report warns about points, lines, lamps in the file, other material extensions, moving shape keys (their fixed weights are built in), more than four joints per vertex and more than two sets of texture coordinates.

## 12.11 `LITE`: environment light

Made by `native/prepare`, read by `native/core/include/artz/environment.h`.

| Offset | Type | Header (32 bytes) |
|---|---|---|
| 0 | 4 bytes | `HCLI` |
| 4 | `u8` | Version of this layout, now 1 |
| 5 | `u8` | 0 (number format RGB9_E5) |
| 6 | `u8` | Number of levels: log2(side) − 2 |
| 7 | `u8` | 0 |
| 8 | `u32` | Side of a face of level 0, a power of two from 8 to 2,048 |
| 12 | `u32` | Side of a face of the background, at most 2,048, or 0 without one |
| 16 | 16 bytes | 0 |

Then the levels without gaps, the largest first, down to 8 × 8, and the background. A level is its faces +X, −X, +Y, −Y, +Z, −Z, each side × side × `u32` (`GL_UNSIGNED_INT_5_9_9_9_REV`, linear light). Level _n_ of _N_ is filtered for the roughness 1 − √(1 − _n_ / (_N_ − 1)). All data is used in place.

The deploy tool makes faces of at most 512 pixels, and at most 1,024 for the background.

## 12.12 `DATA`: recorded data

The numbers of a CSV file (02 § 2.12, 05 § 5.9). `u32` rows, `u32` columns, then per column an `u32` name in `TEXT` and an `u32` that is 0; then, at the next multiple of 8, the columns one after the other, `rows` × `f64` each. A cell without a number is a quiet NaN whose lowest bits say why: `7FF8000000000000` the cell holds something else, `7FF8000000000001` it is empty, `7FF8000000000002` its row has the wrong number of cells.
