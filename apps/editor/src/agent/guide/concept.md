# From a wish to a concept

Use this when the user asks for a new design, a concept or "something premium" and gives no finished picture. The result is a live screen that could stand next to a series product, not a wireframe and not a picture.

Read `light` before you build a dark, glowing look; it has tested blocks for rings, horizons, segments, glass and moods. `symbols` has icons in one style. Structure and data come from `architecture`, the zones of a cluster from `cluster`.

## 1. Decide before you draw

Ask at most once, and only for what changes the design and cannot be assumed: kind of vehicle or product, displays and sizes, the feeling. Offer two or three directions to choose from instead of an open question. Assume the rest and say what you assumed.

Write the concept down in a few lines and show them to the user:

- **Idea**: one sentence. "Silent momentum as light and open space", "mechanical precision, warm and exact".
- **Signature**: one graphic idea that carries the most important data. A ring that grows with power, two streams that join for engine and motor, segments that fire with the revs. It is what people remember, it appears on every display of the product, and it is never only decoration.
- **Colors**, each with a job: a dark background with a hint of the accent, near-white text, a soft tone for labels, one main accent, one second accent for another mood. Every accent needs three tones: deep (glow and haze), full, and almost white (the core of the light). Red and amber stay free for warnings; with a warm accent, keep it clearly copper or gold.
- **Type**: one family. Very large and light numbers, small spaced labels.
- **Moods**: how normal, sport and minimal differ in light, density and content, with the same places for speed, gear and warnings.
- **Motion**: what moves and what it means.

If the user wants to choose, build two or three directions as one key screen each. They must differ in idea and composition, not only in color. Keep the decision with `remember`, then build the chosen one completely.

## 2. Compose

- One hero. The eye must land on one thing, usually the speed or the map. It is three to five times as large as anything else: on a cluster of 1920×720, digits of 190–230 px in weight 300–400, values of 50–60 px, labels of 24–28 px in capitals with `letterSpacing` 1–2.
- Give each mood another shape of the signature, not only another color: the same blades as a closed ring, an arch across the display, a flat line.
- Fixed anchors: label, value, bar always in the same arrangement, on one grid. Left and right balance each other around the middle.
- Leave room. At least half of the area is calm and dark. If it looks empty, make the hero better; do not add boxes.
- Depth from back to front: background gradient, haze, scene (horizon, road, map), the light of the signature, a soft shade, text. Text is always in front and never in the light.
- Group by distance and alignment, not by frames. Cards are for a center display, over a map; on a cluster the values stand free.

- A center display has another hero: the map or the page itself, over the whole area, with two to four glass cards on it and a bar for climate and pages that never moves. Cards have two or three sizes, not one, and leave the middle of the map, the car and the route free. Nothing smaller than 26 px, controls at least 76 px.
- Reserve room for the longest value. Three tabular digits are about 1.9 times as wide as the font size: a ring for a 200 px speed needs 460 px of free width inside.

## 3. Build in passes

1. Background and signature alone, without text. Dials, blades, scales and curves come from `$path` in `edit_project`: never write their points yourself. Take a screenshot and correct it until it would already make a good picture.
2. Hero value and anchors.
3. Secondary values, symbols, warnings' places.
4. The other moods, as layers that fade.
5. The second display with the same tokens, symbols, card style and data, so that a change on one shows on the other.
6. Motion: values, mood change (600–900 ms, `easeInOutCubic`), one quiet movement that shows energy or direction.

For a map, a cover, a skyline or a material use `make_picture`, with `preview` first, in the concept's colors. For a car, and for the view of the driver assistance, use `add_from_library` (page `cars`): neutral 3D cars in any color, on a mirroring floor or on the road. Nothing makes people or products: ask the user for a picture or a 3D model, and until then use a line symbol. Never leave an empty gray box.

To present a concept with several displays, add a screen "Concept board" with its own device profile (2560×1440), made the start screen: name of the concept, each display in a thin dark frame, buttons for the moods, the colors. A display is shown there by a `navigator` of its full size with `initialScreen`, `scaleX` and `scaleY` (and `pivotX`, `pivotY` 0): it is live, taps work, and all share the same data. `light` has a block for it.

## 4. Look at it like a critic

Take a screenshot, look at it as if someone else had made it, and write down the three weakest points. Correct them, and look again. Two rounds at least; the first version is never the one to show.

| Looks amateur                                                   | Looks professional                                                             |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Every box the same size, everything framed                      | One hero, few sizes with big steps between them                                |
| Flat gray or pure black background, default blue                | Deep tinted darkness, colors with a job                                        |
| Thick even outlines, light that is a colored blur around a blob | Fine hot lines that fade, haze behind, echoes next to them                     |
| Everything glows                                                | Only what is live glows                                                        |
| One flat color per area                                         | Two or three neighboring tones in a gradient, with the same light from above   |
| Icons of different weight and size                              | One symbol style, one weight                                                   |
| Bold text everywhere, labels as large as values                 | Light large numbers, small spaced labels, units half as large                  |
| Text on light or on lines                                       | A soft shade behind the text, light leads around it                            |
| Decoration without meaning                                      | Every shape answers "what does it tell the driver?"                            |
| The same picture in another color for sport                     | Another composition of the same signature, other values, the same fixed places |

Check with the picture made small (as seen from the driver's seat): is the hero still clear? Are there places where light runs into white and the shape is lost? Then lower `glowStrength` or the line's width. Is something gray and dull? Then raise the tint, not the brightness.

## 5. Make it true

A concept convinces when it works. Bind every value, show the signature at 0, at the maximum and in between, check each mood and each theme, and let the buttons do what they say. `play` through it before you show it.

Say plainly what is invented (values, names, the map) and what a real product still needs, such as certified telltales and readability tests.
