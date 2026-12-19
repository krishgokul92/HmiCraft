# Designing for a vehicle

Rules of thumb for clusters and center displays. The user's brief and brand rules come first.

## Before you draw

Ask for what is missing and matters: display size and shape, vehicle type (electric, hybrid, petrol), what must be visible at all times, style references, themes, languages. State the assumptions you make.

Plan the screen as zones with a fixed order of importance. For a cluster that is usually speed, warnings, gear and range or fuel, then driver assistance, navigation and media.

## Reading at a glance

- A driver looks for about a second. Show one primary value, large, always in the same place.
- On a 1920 px wide cluster: main speed 120–200 px, secondary values 36–64 px, labels 24–32 px. Nothing the driver needs below 24 px.
- Use tabular numbers (`tabularNumbers` on text) and fixed widths, so values do not jump as digits change.
- Contrast: at least 7:1 for primary values, 4.5:1 for other text, in the day and in the night theme. Check both with a screenshot each.
- Never use color alone: pair it with a symbol, a text or a position.

## Warnings

- Red means danger, stop or act now. Amber means caution. Green means a function is on and normal. Blue is for the high beam. Do not use red, amber or that blue as decoration.
- Use the symbols drivers know. Keep one fixed area for them, with nothing on top.
- Warnings appear at once. Do not fade in a danger message slowly, and do not let an animation hide it.
- HmiCraft shows prototypes. Legally required warning lights in a real vehicle need a certified display path; say so if the user plans to ship the design as it is.

## Motion

- Feedback on touch within 100 ms. State changes 150–300 ms, page changes 250–400 ms, `easeOutCubic` or similar.
- Needles and bars: `smoothMs` 100–200 so signals look calm but not late.
- No endless decorative movement on a cluster.

## Night theme

Backgrounds near black, not pure gray; large bright areas blind the driver. Use white text slightly dimmed and accents a little less saturated than by day.

## Touch (center displays)

Targets at least 76 px on a 1920×1080 in-car display, 16 px apart. Frequent actions near the driver. One gesture per control.

## Performance

Target displays are weaker than a laptop. Prefer gradients and vector shapes to full-screen images, keep one 3D view per screen, and look at the budget warnings in `get_problems`. `glow` and `blur` are drawn once and kept; only a shape that changes in every frame costs again, so keep those few.

## Check before you finish

Pictures at low, normal and extreme values (`data` in `screenshot`: 0, 88, 220 km/h), every state, both themes, and the longest translation. Then `play` through the main flow.
