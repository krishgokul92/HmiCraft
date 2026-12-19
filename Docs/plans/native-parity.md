# What the native engine can do

Made by `native/tools/parity.mts`; do not edit. What is done stands in `native/parity.json`. The plan: [native-engine.md](native-engine.md).

| | Done | Of |
|---|---|---|
| Node types | 16 | 16 |
| Properties | 136 | 136 |
| Behaviors | 6 | 6 |
| Actions | 24 | 24 |
| Expression functions | 53 | 53 |
| Behavior tests | 516 | 516 |
| Reference pictures | 58 | 58 |

## Node types

Done: `group`, `rect`, `ellipse`, `arc`, `path`, `image`, `text`, `instance`, `repeater`, `navigator`, `viewport3d`, `scene`, `group3d`, `model`, `camera`, `light`

## Properties

Done: `common2d.x`, `common2d.y`, `common2d.width`, `common2d.height`, `common2d.minWidth`, `common2d.minHeight`, `common2d.maxWidth`, `common2d.maxHeight`, `common2d.constraintH`, `common2d.constraintV`, `common2d.grow`, `common2d.shrink`, `common2d.alignSelf`, `common2d.ignoreLayout`, `common2d.rotation`, `common2d.scaleX`, `common2d.scaleY`, `common2d.pivotX`, `common2d.pivotY`, `common2d.opacity`, `common2d.visible`, `common2d.clip`, `common2d.enabled`, `common2d.hitTest`, `common2d.blendMode`, `common2d.isolate`, `common2d.glow`, `common2d.glowColor`, `common2d.glowStrength`, `common2d.blur`, `common2d.guide`, `common2d.guideProgress`, `common2d.guideRotate`, `common2d.guideOffset`, `common2d.gridColumn`, `common2d.gridRow`, `common2d.gridColumnSpan`, `common2d.gridRowSpan`, `layoutContainer.layout`, `layoutContainer.direction`, `layoutContainer.gap`, `layoutContainer.padding`, `layoutContainer.alignItems`, `layoutContainer.justifyContent`, `layoutContainer.wrap`, `layoutContainer.gridColumns`, `layoutContainer.gridRows`, `common3d.position`, `common3d.rotation`, `common3d.scale`, `common3d.visible`, `group.fill`, `group.stroke`, `group.strokeWidth`, `group.cornerRadius`, `rect.fill`, `rect.stroke`, `rect.strokeWidth`, `rect.strokeAlign`, `rect.cornerRadius`, `rect.shadow`, `ellipse.fill`, `ellipse.stroke`, `ellipse.strokeWidth`, `arc.startAngle`, `arc.endAngle`, `arc.thickness`, `arc.color`, `arc.cap`, `path.d`, `path.viewBox`, `path.fill`, `path.stroke`, `path.strokeWidth`, `path.lineCap`, `path.lineJoin`, `path.trimStart`, `path.trimEnd`, `image.source`, `image.fit`, `image.tint`, `image.nineSlice`, `image.smoothing`, `text.text`, `text.fontFamily`, `text.fontWeight`, `text.fontStyle`, `text.fontSize`, `text.lineHeight`, `text.letterSpacing`, `text.color`, `text.alignH`, `text.alignV`, `text.wrap`, `text.overflow`, `text.minFontSize`, `text.maxLines`, `text.tabularNumbers`, `repeater.items`, `repeater.virtualize`, `navigator.initialScreen`, `viewport3d.camera`, `viewport3d.transparent`, `viewport3d.renderScale`, `viewport3d.antialias`, `viewport3d.toneMapping`, `viewport3d.exposure`, `viewport3d.bloom`, `viewport3d.renderMode`, `scene.envMap`, `scene.envIntensity`, `scene.envRotation`, `scene.background`, `scene.backgroundColor`, `scene.backgroundBlur`, `scene.shadowCatcher`, `model.asset`, `model.castShadow`, `model.receiveShadow`, `camera.projection`, `camera.fov`, `camera.near`, `camera.far`, `camera.orthoHeight`, `camera.target`, `light.kind`, `light.color`, `light.intensity`, `light.range`, `light.spotAngle`, `light.penumbra`, `light.castShadow`, `light.shadowMapSize`, `light.shadowBias`, `light.shadowNormalBias`, `light.shadowExtent`

## Behaviors

Done: `pressable`, `draggable`, `scrollable`, `focusable`, `orbit`, `pickable`

## Actions

Done: `setState`, `cycleState`, `setProperty`, `resetProperty`, `setData`, `navigate`, `back`, `openOverlay`, `closeOverlay`, `playAnimation`, `stopAnimation`, `pauseAnimation`, `resumeAnimation`, `playClip`, `stopClip`, `setTheme`, `setLocale`, `startTimer`, `stopTimer`, `wait`, `if`, `emit`, `log`, `focus`

## Expression functions

Done: `abs`, `at`, `atan2`, `avg`, `ceil`, `clamp`, `coalesce`, `contains`, `cos`, `count`, `darken`, `exp`, `first`, `fixed`, `floor`, `format`, `formatDuration`, `formatNumber`, `formatTime`, `get`, `has`, `indexOf`, `join`, `last`, `len`, `lerp`, `lighten`, `log`, `lower`, `mapRange`, `max`, `min`, `mix`, `pad`, `pow`, `random`, `range`, `rgba`, `round`, `sign`, `sin`, `slice`, `smoothstep`, `sqrt`, `str`, `substr`, `sum`, `t`, `tan`, `trunc`, `typeOf`, `upper`, `withAlpha`

## Behavior tests

### 5a: Expressions, number and text formats, languages (22 of 22)

Done.

### 5b: Nodes, properties, components, lists, layout (88 of 88)

Done.

### 5c: States, triggers, actions, timers, themes (77 of 77)

Done.

### 5d: Data, signals, recordings, live feed (44 of 44)

Done.

### 5e: Touch, drag, scroll, focus (57 of 57)

Done.

### 5f: Animations, layers, guides (67 of 67)

Done.

### 5g: Pages, overlays, transitions (62 of 62)

Done.

### 5h: 3D scene logic, model clips, picking (57 of 57)

Done.

### 7a: Changes while a project runs (23 of 23)

Done.

### 7b: Functions of the editor (19 of 19)

Done.

## Reference pictures

Done: `3d-background`, `3d-bloom`, `3d-camera-groups`, `3d-car-doors-clip`, `3d-car-overrides`, `3d-car-part-transforms`, `3d-car-presets`, `3d-car-studio`, `3d-draw-order`, `3d-environment-exr`, `3d-lights`, `3d-pbr-spheres`, `3d-shadows`, `3d-tonemapping`, `3d-viewport-2d`, `arc`, `blend-modes`, `blur`, `ellipse`, `ellipse-flat`, `focus-ring`, `glow`, `gradient-alpha`, `gradient-conic`, `gradient-linear`, `gradient-radial`, `gradient-smooth`, `grid-layout`, `group-clip`, `image-fit`, `image-missing`, `image-smoothing-nineslice`, `image-svg`, `instance-missing`, `instance-repeater`, `isolate`, `motion-guide-layers`, `navigator`, `opacity`, `opacity-text-live`, `path`, `play-animation-mid`, `rect-corners-strokes`, `rect-fill`, `rect-shadow`, `rect-shadow-cutout`, `stack-layout`, `stroke-gradient`, `text-align`, `text-font-fallback`, `text-fractional-resolution`, `text-paint`, `text-style`, `text-tabular`, `text-tabular-gradient`, `text-wrap-overflow`, `theme-tokens`, `transforms`
