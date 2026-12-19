# From a picture to a working screen

Use this when the user gives a finished design, a photo or a sketch. The aim is a screen that looks like the picture, and that works: live data, states, themes. Not a picture on a screen.

1. **Look.** `view_reference` whole, then every region enlarged. Say in two or three lines what you see: the kind of display, its zones, what is data, what never changes, what can be pressed. If the picture has another shape than the display, tell the user and agree on the `area` or on a new device profile.
2. **Decide what is what.**
   - Values (speed, time, range, titles) become data with the picture's value as `designValue`, so the screenshot matches the picture.
   - Words become strings. Repeated colors and sizes become tokens. Add tokens of your own (`color.card`, `color.route`…) and leave the standard ones as they are, because the standard components rely on their contrast.
   - Repeated elements become components.
   - Photos, renderings and logos: `picture_from_reference`. Everything else is drawn with nodes.
3. **Measure, do not guess.** `measure_reference` with `lines` across a panel gives its edges, gaps and colors at once; a loose region around a text gives its exact box. Take the background, the panels and the text colors with `points`. Find the grid: margins and gaps usually repeat (8, 12, 16, 24 px). Ask for everything in one call: all edges as `lines`, all texts and icons as `regions`.
   - A see-through panel: measure it over two backgrounds. Its opacity is 1 - (difference on the panel) / (difference of the backgrounds).
   - A linear gradient runs as in CSS, through the center and to the corners; HmiCraft's angle is the CSS angle minus 90.
4. **Text sizes.** Measure the height of a capital letter or digit. For Inter, `fontSize` is that height divided by 0.73, and with the default line height the node's `y` is the top of the capitals minus 0.24 × `fontSize`. Texts snap to whole pixels, so stop at half a pixel. Use `tabularNumbers` for numbers that change while driving, also when the picture does not; say so if it shows. Say which font you used if the original is another one that the project does not have.
5. **Build from the back to the front**: background and tokens, panels, then content. A whole zone fits in one edit. Gauges are `arc` nodes; icons are `path` nodes.
6. **Compare.** `compare_reference` after each zone with the same values and theme. It lists what to move or resize by how many pixels; correct all of it in one edit, then colors and details. The score of a whole screen is high even when a text is off, so trust the list. Compare the important regions enlarged. Stop when only differences are left that you can name, such as another font or the content of a photo.
7. **Make it work.** Bind the data, add states, presses, navigation and transitions, then the other themes. If the picture breaks a rule, such as too little contrast, follow the picture and tell the user. A picture shows one moment: ask yourself what happens at 0, at the maximum, without data and with a warning, and design those in the same style.
8. **Finish.** `play` through it. Tell the user what matches, what you added, what differs and why. Offer the next page or state.

**When the design is an SVG**, do not measure and rebuild it: `read_svg`, then `import_svg` with the layers you need. Turn what repeats into components, values into data and words into strings, as above. Set the `pivot` of needles to their hub, and replace drawn arcs that show a value with `arc` nodes or a bound `trimEnd`. Ask for an SVG when the user has only sent a picture of a drawing with many parts.

The picture is the user's. If it shows another company's product or brand, build the structure and ask before you copy logos or names.
