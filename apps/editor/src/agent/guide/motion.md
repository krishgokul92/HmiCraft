# Motion: guides and animation layers

Two tools for movement that plain keyframes do badly. Every block below is a list of operations for `edit_project` that works in a new project as it stands.

**A motion guide** puts a node on the outline of another node: `guide` names a `path`, `arc`, `ellipse` or `rect` of the same document, `guideProgress` says where on it (0 = start, 1 = end, by length). The node's pivot goes there and the node turns with the line, unless `guideRotate` is false. `guideOffset` moves it to the right of the line, in px. Its `x` and `y` do nothing then.

- Use it for a marker on a round or bent gauge, a car on a route, a dot around a ring, a light that runs along an edge. Do not compute sines and do not key `x` and `y` by hand.
- `guideProgress` is a number like any other: bind it (with `smoothMs`), key it, or override it in a state, and the transition moves along the line.
- An `arc` runs along the middle of its ring from `startAngle` to `endAngle`, so a marker with the same 0–1 value as the gauge is always in step with it. An `ellipse` runs clockwise from 12 o'clock, a `rect` from its top left corner. A closed line goes on after 1.
- A guide nobody should see has no fill and no stroke: `"fill": null`. It must stay `visible`.
- Draw an arrow or a car pointing to the **right**: that is its direction at rotation 0.

**Animation layers** let animations that move the same props run together. `/animationLayers` lists them bottom to top, `layer` puts an animation into one. Without layers the animation started last simply wins.

- `"blend": "add"`: the animation adds what it changed since its first key. Make the first key the resting value. Good for a shake, a nudge, breathing, on top of any movement.
- `"weight"`: 0–1, how much of the layer shows. Bind it to a state or to data with `smoothMs` to blend between two ways of moving.
- `fadeInMs` and `fadeOutMs` on an animation blend it in over what is shown and out again, so nothing jumps. Give every animation that can be interrupted a `fadeOutMs` and `"fill": "release"`.
- `screenshot` with an animation shows its keys alone. To see layers, use `play`.

## Marker on a curved gauge

The marker takes the same value as the gauge. Nothing else to keep in step.

```json
[
  {
    "op": "create_document",
    "kind": "data",
    "name": "power",
    "data": {
      "fields": { "level": { "kind": "value", "type": "number", "value": 0.35 } }
    }
  },
  {
    "op": "add_nodes",
    "doc": "Home",
    "nodes": [
      {
        "type": "group",
        "name": "powerGauge",
        "props": { "x": 120, "y": 80, "width": 420, "height": 420 },
        "children": [
          {
            "type": "arc",
            "name": "powerTrack",
            "props": {
              "width": 420,
              "height": 420,
              "startAngle": -120,
              "endAngle": 120,
              "thickness": 10,
              "cap": "round",
              "color": "#FFFFFF22"
            }
          },
          {
            "type": "arc",
            "name": "powerValue",
            "props": {
              "width": 420,
              "height": 420,
              "startAngle": -120,
              "endAngle": { "$bind": "-120 + 240 * data.power.level", "smoothMs": 300 },
              "thickness": 10,
              "cap": "round",
              "color": "#3D8BFF"
            }
          },
          {
            "type": "ellipse",
            "name": "powerMarker",
            "props": {
              "width": 26,
              "height": 26,
              "fill": "#FFFFFF",
              "glow": 12,
              "glowColor": "#3D8BFF",
              "guide": "powerTrack",
              "guideProgress": { "$bind": "data.power.level", "smoothMs": 300 }
            }
          }
        ]
      }
    ]
  }
]
```

## Car on a route

The traveled part is the same path, trimmed at the same value.

```json
[
  {
    "op": "create_document",
    "kind": "data",
    "name": "trip",
    "data": {
      "fields": {
        "progress": {
          "kind": "signal",
          "wave": "ramp",
          "min": 0,
          "max": 1,
          "periodMs": 20000,
          "designValue": 0.4
        }
      }
    }
  },
  {
    "op": "add_nodes",
    "doc": "Home",
    "nodes": [
      {
        "type": "group",
        "name": "routeMap",
        "props": { "x": 80, "y": 80, "width": 800, "height": 360 },
        "children": [
          {
            "type": "path",
            "name": "routeLine",
            "props": {
              "width": 800,
              "height": 360,
              "d": "M0 360 C160 360 160 80 320 80 S520 280 640 220 S740 40 800 0",
              "fill": null,
              "stroke": "#FFFFFF33",
              "strokeWidth": 10,
              "lineCap": "round"
            }
          },
          {
            "type": "path",
            "name": "routeDone",
            "props": {
              "width": 800,
              "height": 360,
              "d": "M0 360 C160 360 160 80 320 80 S520 280 640 220 S740 40 800 0",
              "viewBox": [0, 0, 800, 360],
              "fill": null,
              "stroke": "#3D8BFF",
              "strokeWidth": 10,
              "lineCap": "round",
              "trimEnd": { "$bind": "data.trip.progress", "fallback": 0 }
            }
          },
          {
            "type": "path",
            "name": "routeCar",
            "props": {
              "width": 44,
              "height": 32,
              "d": "M0 0 L44 16 L0 32 L10 16 Z",
              "fill": "#FFFFFF",
              "guide": "routeLine",
              "guideProgress": { "$bind": "data.trip.progress", "fallback": 0 }
            }
          }
        ]
      }
    ]
  }
]
```

## Calm, sport and a shake

Two looping movements of one ring, blended by the drive mode, and a shake that works on top of both. Key `s` changes the mode, key `x` shakes.

```json
[
  {
    "op": "add_nodes",
    "doc": "Home",
    "nodes": [
      {
        "type": "ellipse",
        "name": "pulseRing",
        "props": {
          "x": 420,
          "y": 120,
          "width": 300,
          "height": 300,
          "fill": null,
          "stroke": "#3D8BFF",
          "strokeWidth": 6,
          "glow": 20
        }
      }
    ]
  },
  {
    "op": "set",
    "doc": "Home",
    "path": "/stateGroups/-",
    "value": {
      "name": "pulseMode",
      "initial": "calm",
      "states": [
        { "name": "calm", "overrides": [] },
        {
          "name": "sport",
          "overrides": [{ "target": "pulseRing", "prop": "stroke", "value": "#FF4D4D" }]
        }
      ],
      "transition": { "durationMs": 500, "easing": "easeInOutCubic" }
    }
  },
  {
    "op": "set",
    "doc": "Home",
    "path": "/animationLayers",
    "value": [
      {
        "name": "sport",
        "weight": { "$bind": "state.pulseMode == 'sport' ? 1 : 0", "smoothMs": 500 }
      },
      { "name": "shake", "blend": "add" }
    ]
  },
  {
    "op": "set",
    "doc": "Home",
    "path": "/animations",
    "value": [
      {
        "name": "breatheCalm",
        "durationMs": 2400,
        "loop": "pingpong",
        "autoplay": true,
        "tracks": [
          {
            "target": "pulseRing",
            "prop": "scaleX",
            "keys": [
              { "t": 0, "v": 1, "easing": "easeInOutSine" },
              { "t": 2400, "v": 1.04 }
            ]
          },
          {
            "target": "pulseRing",
            "prop": "scaleY",
            "keys": [
              { "t": 0, "v": 1, "easing": "easeInOutSine" },
              { "t": 2400, "v": 1.04 }
            ]
          }
        ]
      },
      {
        "name": "breatheSport",
        "durationMs": 600,
        "loop": "pingpong",
        "autoplay": true,
        "layer": "sport",
        "tracks": [
          {
            "target": "pulseRing",
            "prop": "scaleX",
            "keys": [
              { "t": 0, "v": 1.1, "easing": "easeInOutSine" },
              { "t": 600, "v": 1.2 }
            ]
          },
          {
            "target": "pulseRing",
            "prop": "scaleY",
            "keys": [
              { "t": 0, "v": 1.1, "easing": "easeInOutSine" },
              { "t": 600, "v": 1.2 }
            ]
          }
        ]
      },
      {
        "name": "shake",
        "durationMs": 320,
        "layer": "shake",
        "fadeOutMs": 120,
        "tracks": [
          {
            "target": "pulseRing",
            "prop": "x",
            "keys": [
              { "t": 0, "v": 0 },
              { "t": 60, "v": 12 },
              { "t": 140, "v": -10 },
              { "t": 220, "v": 6 },
              { "t": 320, "v": 0 }
            ]
          }
        ]
      }
    ]
  },
  {
    "op": "set",
    "doc": "Home",
    "path": "/triggers",
    "value": [
      { "on": "keyDown", "key": "s", "do": [{ "action": "cycleState", "group": "pulseMode" }] },
      { "on": "keyDown", "key": "x", "do": [{ "action": "playAnimation", "animation": "shake" }] }
    ]
  }
]
```
