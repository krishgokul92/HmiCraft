# Light

How to draw light, glass and depth, with complete `edit_project` operations that work in a new project. "Home" stands for the screen you build on; positions are for 1920×720. Copy a block, then change colors, sizes and data. Every block is tested.

## How light works here

Every 2D node has four props for it:

- `glow`: how far light reaches around the node with its children, in px. 0 is none. Fine lines: 14–24. A signature shape: 60–120.
- `glowStrength`: 1 is natural, 2–3 is strong. A thin line needs more than a filled shape. The light never gets brighter than the color itself.
- `glowColor`: null means every part glows in its own color, also along a gradient. Give a deeper, more saturated color than the shape: white or ice for the line, blue for the glow.
- `blur`: softens the node itself, for haze, shadows on the ground and things out of focus.

What makes it look real:

1. **A hot core.** Light is nearly white in the middle and has its color around it. Draw a line of 3–8 px in a very light tint and give it a glow in the full color. A thick line in the full color looks like a sticker.
2. **Light falls off.** Use gradients along the line (`stroke` takes a gradient): strong where the energy is, transparent at the ends. Closed, evenly bright outlines look flat.
3. **Three layers:** wide haze (a radial gradient or a big `blur`, 20–40 % opacity), the light itself, and one or two echoes: thin lines of 1.5 px at 10–35 % next to it.
4. **Darkness is part of it.** Keep two thirds of the screen dark. Use a dark tint of the accent color for the background, not gray and not pure black.
5. **Only what lives shines:** the value, the route, the active button. Labels, panels and idle things do not glow.
6. **Text stays calm.** White, no glow or a very small one, with a soft dark shade behind it where light passes (block "Shade behind text").

Large dark gradients are drawn without steps. `blendMode: "add"` adds light of pictures and shapes to what is below.

**Cost.** A glow or blur is drawn once and kept. Moving, turning or fading the node costs nothing more; changing its shape, its children or its strength draws it again. So a needle may glow freely, while an arc that grows with a value costs a little in every frame: keep those to about four per display.

## Ring of light

A signature shape around the main value: a colored ring with a wide glow, a thin hot core that is thicker at the sides, and two echoes. The conic gradient fades it at the bottom, where the horizon or the road takes over. The core is a `$path` of shape `ring`, 7 px wide at the sides and 2.6 px at the top.

```json
[
  {
    "op": "add_nodes",
    "doc": "Home",
    "nodes": [
      {
        "type": "group",
        "name": "ring",
        "props": {
          "width": 1920,
          "height": 720
        },
        "children": [
          {
            "type": "rect",
            "name": "ringHaze",
            "props": {
              "x": 260,
              "y": -60,
              "width": 1400,
              "height": 760,
              "fill": {
                "type": "radial",
                "center": [0.5, 0.5],
                "radius": 0.5,
                "stops": [
                  {
                    "at": 0,
                    "color": "#0E4A8C40"
                  },
                  {
                    "at": 0.6,
                    "color": "#0A2A5226"
                  },
                  {
                    "at": 1,
                    "color": "#02060D00"
                  }
                ]
              }
            }
          },
          {
            "type": "ellipse",
            "name": "ringEcho",
            "props": {
              "x": 404,
              "y": 70,
              "width": 1112,
              "height": 492,
              "fill": null,
              "stroke": {
                "type": "conic",
                "startAngle": 0,
                "stops": [
                  {
                    "at": 0,
                    "color": "#39D8FF10"
                  },
                  {
                    "at": 0.25,
                    "color": "#39D8FF60"
                  },
                  {
                    "at": 0.5,
                    "color": "#39D8FF00"
                  },
                  {
                    "at": 0.75,
                    "color": "#39D8FF60"
                  },
                  {
                    "at": 1,
                    "color": "#39D8FF10"
                  }
                ]
              },
              "strokeWidth": 1.5
            }
          },
          {
            "type": "ellipse",
            "name": "ringEchoInner",
            "props": {
              "x": 490,
              "y": 108,
              "width": 940,
              "height": 412,
              "fill": null,
              "stroke": {
                "type": "conic",
                "startAngle": 0,
                "stops": [
                  {
                    "at": 0,
                    "color": "#39D8FF08"
                  },
                  {
                    "at": 0.25,
                    "color": "#39D8FF38"
                  },
                  {
                    "at": 0.5,
                    "color": "#39D8FF00"
                  },
                  {
                    "at": 0.75,
                    "color": "#39D8FF38"
                  },
                  {
                    "at": 1,
                    "color": "#39D8FF08"
                  }
                ]
              },
              "strokeWidth": 1.5
            }
          },
          {
            "type": "ellipse",
            "name": "ringLight",
            "props": {
              "x": 441,
              "y": 84,
              "width": 1038,
              "height": 456,
              "fill": null,
              "stroke": {
                "type": "conic",
                "startAngle": 0,
                "stops": [
                  {
                    "at": 0,
                    "color": "#39C8FFB0"
                  },
                  {
                    "at": 0.25,
                    "color": "#39C8FFFF"
                  },
                  {
                    "at": 0.4,
                    "color": "#39C8FF70"
                  },
                  {
                    "at": 0.5,
                    "color": "#39C8FF30"
                  },
                  {
                    "at": 0.6,
                    "color": "#39C8FF70"
                  },
                  {
                    "at": 0.75,
                    "color": "#39C8FFFF"
                  },
                  {
                    "at": 1,
                    "color": "#39C8FFB0"
                  }
                ]
              },
              "strokeWidth": 6,
              "glow": 100,
              "glowColor": "#1B9CFFFF",
              "glowStrength": 2
            }
          },
          {
            "type": "path",
            "name": "ringCore",
            "props": {
              "width": 1060,
              "height": 478,
              "viewBox": [0, 0, 1060, 478],
              "d": {
                "$path": {
                  "shape": "ring",
                  "center": [530, 239],
                  "radius": [520, 229],
                  "width": [7, 2.6]
                }
              },
              "fill": {
                "type": "linear",
                "angle": 90,
                "stops": [
                  {
                    "at": 0,
                    "color": "#D9F8FFFF"
                  },
                  {
                    "at": 0.45,
                    "color": "#FFFFFFFF"
                  },
                  {
                    "at": 0.7,
                    "color": "#8FEBFFFF"
                  },
                  {
                    "at": 0.86,
                    "color": "#39D8FF90"
                  },
                  {
                    "at": 0.97,
                    "color": "#39D8FF18"
                  }
                ]
              },
              "x": 430,
              "y": 73,
              "glow": 14,
              "glowColor": "#57DDFFFF",
              "glowStrength": 1.2
            }
          }
        ]
      }
    ]
  }
]
```

## Horizon and road

A bright line where the road meets the sky, haze behind it, a bundle of fine lines that leave the middle, and lanes in perspective. The line carries a gradient from transparent over the accent to white in the middle and back. Lanes are thin wedges, narrow at the horizon (`y` 557) and wide at the bottom, so they look like paint on the road.

```json
[
  {
    "op": "add_nodes",
    "doc": "Home",
    "nodes": [
      {
        "type": "group",
        "name": "horizonScene",
        "props": {
          "width": 1920,
          "height": 720
        },
        "children": [
          {
            "type": "rect",
            "name": "horizonHaze",
            "props": {
              "x": 160,
              "y": 241,
              "width": 1600,
              "height": 600,
              "fill": {
                "type": "radial",
                "center": [0.5, 0.5],
                "radius": 0.5,
                "stops": [
                  {
                    "at": 0,
                    "color": "#1FA4FF6B"
                  },
                  {
                    "at": 0.35,
                    "color": "#1FA4FF2E"
                  },
                  {
                    "at": 1,
                    "color": "#1FA4FF00"
                  }
                ]
              }
            }
          },
          {
            "type": "ellipse",
            "name": "horizonBand",
            "props": {
              "x": 400,
              "y": 515,
              "width": 1120,
              "height": 52,
              "fill": "#1FA4FF88",
              "blur": 80
            }
          },
          {
            "type": "ellipse",
            "name": "horizonCore",
            "props": {
              "x": 660,
              "y": 532,
              "width": 600,
              "height": 18,
              "fill": "#DFF8FFFF",
              "blur": 22
            }
          },
          {
            "type": "path",
            "name": "horizonFan",
            "props": {
              "width": 1920,
              "height": 720,
              "viewBox": [0, 0, 1920, 720],
              "d": "M960 541 Q528 551 0 700 M960 541 Q1392 551 1920 700 M960 541 Q528 549 0 640 M960 541 Q1392 549 1920 640 M960 541 Q528 545 0 588 M960 541 Q1392 545 1920 588 M960 541 Q528 535 0 520 M960 541 Q1392 535 1920 520",
              "fill": null,
              "stroke": {
                "type": "radial",
                "center": [0.5, 0.751],
                "radius": 0.5,
                "stops": [
                  {
                    "at": 0,
                    "color": "#8FE6FF80"
                  },
                  {
                    "at": 0.5,
                    "color": "#3FB4F030"
                  },
                  {
                    "at": 1,
                    "color": "#3FB4F000"
                  }
                ]
              },
              "strokeWidth": 1.5
            }
          },
          {
            "type": "path",
            "name": "horizonLine",
            "props": {
              "width": 1920,
              "height": 720,
              "viewBox": [0, 0, 1920, 720],
              "d": "M150 668 Q560 547 960 541 Q1360 547 1770 668",
              "fill": null,
              "stroke": {
                "type": "linear",
                "angle": 0,
                "stops": [
                  {
                    "at": 0.08,
                    "color": "#39D8FF00"
                  },
                  {
                    "at": 0.3,
                    "color": "#39D8FFC8"
                  },
                  {
                    "at": 0.5,
                    "color": "#FFFFFFFF"
                  },
                  {
                    "at": 0.7,
                    "color": "#39D8FFC8"
                  },
                  {
                    "at": 0.92,
                    "color": "#39D8FF00"
                  }
                ]
              },
              "strokeWidth": 4,
              "glow": 60,
              "glowColor": "#1FA4FFFF",
              "glowStrength": 1.8
            }
          },
          {
            "type": "path",
            "name": "roadShade",
            "props": {
              "width": 1920,
              "height": 720,
              "viewBox": [0, 0, 1920, 720],
              "d": "M890 545 L1030 545 L1230 720 L690 720 Z",
              "fill": {
                "type": "linear",
                "angle": 90,
                "stops": [
                  {
                    "at": 0.74,
                    "color": "#02060D00"
                  },
                  {
                    "at": 0.86,
                    "color": "#02060DA0"
                  },
                  {
                    "at": 1,
                    "color": "#02060DE0"
                  }
                ]
              },
              "blur": 26
            }
          },
          {
            "type": "path",
            "name": "roadLanes",
            "props": {
              "width": 1920,
              "height": 720,
              "viewBox": [0, 0, 1920, 720],
              "d": "M925 557 L927 557 L720 720 L712 720 Z M993 557 L995 557 L1208 720 L1200 720 Z M959.3 557 L960.7 557 L961 574.6 L959 574.6 Z M958.9 584 L961.1 584 L961.5 605 L958.5 605 Z M958.3 618 L961.7 618 L962 637 L958 637 Z",
              "fill": {
                "type": "linear",
                "angle": 90,
                "stops": [
                  {
                    "at": 0.76,
                    "color": "#8FE6FF00"
                  },
                  {
                    "at": 0.84,
                    "color": "#8FE6FFCC"
                  },
                  {
                    "at": 1,
                    "color": "#FFFFFFF0"
                  }
                ]
              }
            }
          }
        ]
      }
    ]
  }
]
```

## Light that grows with a value

Power grows up the right side, recovered energy up the left side. Each is a path that is cut to the value with `trimEnd`. Use it for power, revs, charge or volume. `max(0.001, …)` keeps the path from vanishing at 0, and the opacity hides it there.

```json
[
  {
    "op": "create_document",
    "kind": "data",
    "name": "drive",
    "data": {
      "fields": {
        "power": {
          "kind": "signal",
          "wave": "sine",
          "min": -0.4,
          "max": 0.95,
          "periodMs": 9000,
          "designValue": 0.45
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
        "name": "powerLight",
        "props": {
          "width": 1920,
          "height": 720
        },
        "children": [
          {
            "type": "path",
            "name": "powerArc",
            "props": {
              "width": 1920,
              "height": 720,
              "viewBox": [0, 0, 1920, 720],
              "d": "M1473 358 A515 225 0 0 0 1070 92",
              "fill": null,
              "stroke": {
                "type": "linear",
                "angle": 90,
                "stops": [
                  {
                    "at": 0.1,
                    "color": "#FFFFFF00"
                  },
                  {
                    "at": 0.2,
                    "color": "#FFFFFFFF"
                  },
                  {
                    "at": 0.5,
                    "color": "#E9FCFFFF"
                  }
                ]
              },
              "strokeWidth": 9,
              "lineCap": "round",
              "trimEnd": {
                "$bind": "max(0.001, data.drive.power)",
                "fallback": 0,
                "smoothMs": 120
              },
              "opacity": {
                "$bind": "data.drive.power > 0.01 ? 1 : 0",
                "fallback": 0,
                "smoothMs": 200
              },
              "glow": 70,
              "glowColor": "#39D8FFFF",
              "glowStrength": 2.4
            }
          },
          {
            "type": "path",
            "name": "regenArc",
            "props": {
              "width": 1920,
              "height": 720,
              "viewBox": [0, 0, 1920, 720],
              "d": "M447 358 A515 225 0 0 1 850 92",
              "fill": null,
              "stroke": {
                "type": "linear",
                "angle": 90,
                "stops": [
                  {
                    "at": 0.1,
                    "color": "#43E3BE00"
                  },
                  {
                    "at": 0.2,
                    "color": "#B9FFEDFF"
                  },
                  {
                    "at": 0.5,
                    "color": "#D9FFF5FF"
                  }
                ]
              },
              "strokeWidth": 9,
              "lineCap": "round",
              "trimEnd": {
                "$bind": "max(0.001, -data.drive.power)",
                "fallback": 0,
                "smoothMs": 120
              },
              "opacity": {
                "$bind": "data.drive.power < -0.01 ? 1 : 0",
                "fallback": 0,
                "smoothMs": 200
              },
              "glow": 70,
              "glowColor": "#2FE0B0FF",
              "glowStrength": 2.4
            }
          }
        ]
      }
    ]
  }
]
```

## Two streams become one

Two colors meet in the middle, for a hybrid drive, a journey or a merge. The stroke runs from one color to the other, and with `glowColor` null the light changes color with it. Add two or three thin copies with other curves for body.

```json
[
  {
    "op": "add_nodes",
    "doc": "Home",
    "nodes": [
      {
        "type": "group",
        "name": "streams",
        "props": {
          "width": 1920,
          "height": 720
        },
        "children": [
          {
            "type": "path",
            "name": "streamThin",
            "props": {
              "width": 1920,
              "height": 720,
              "viewBox": [0, 0, 1920, 720],
              "d": "M240 380 C620 400 760 520 960 528 C1160 520 1300 400 1680 380 M300 640 C640 600 800 536 960 528 C1120 536 1280 600 1620 640",
              "fill": null,
              "stroke": {
                "type": "linear",
                "angle": 0,
                "stops": [
                  {
                    "at": 0.12,
                    "color": "#FFB24A00"
                  },
                  {
                    "at": 0.4,
                    "color": "#FFB24A80"
                  },
                  {
                    "at": 0.5,
                    "color": "#FFFFFFA0"
                  },
                  {
                    "at": 0.6,
                    "color": "#36D6C080"
                  },
                  {
                    "at": 0.88,
                    "color": "#36D6C000"
                  }
                ]
              },
              "strokeWidth": 2
            }
          },
          {
            "type": "path",
            "name": "stream",
            "props": {
              "width": 1920,
              "height": 720,
              "viewBox": [0, 0, 1920, 720],
              "d": "M200 470 C560 460 740 526 960 528 C1180 526 1360 460 1720 470",
              "fill": null,
              "stroke": {
                "type": "linear",
                "angle": 0,
                "stops": [
                  {
                    "at": 0.1,
                    "color": "#FFB24A00"
                  },
                  {
                    "at": 0.34,
                    "color": "#FFC061FF"
                  },
                  {
                    "at": 0.49,
                    "color": "#FFF6E0FF"
                  },
                  {
                    "at": 0.51,
                    "color": "#E6FFF9FF"
                  },
                  {
                    "at": 0.66,
                    "color": "#36D6C0FF"
                  },
                  {
                    "at": 0.9,
                    "color": "#36D6C000"
                  }
                ]
              },
              "strokeWidth": 5,
              "glow": 80,
              "glowStrength": 2.2
            }
          }
        ]
      }
    ]
  }
]
```

## Crescents of energy

A sharper mood for a sport mode: two crescents that are closed at the sides and open at the top and bottom, and a bright rim inside them. For speed, put `make_picture` `rays` behind it with `blendMode: "add"`.

```json
[
  {
    "op": "add_nodes",
    "doc": "Home",
    "nodes": [
      {
        "type": "group",
        "name": "crescents",
        "props": {
          "width": 1920,
          "height": 720
        },
        "children": [
          {
            "type": "path",
            "name": "crescentLeft",
            "props": {
              "width": 1920,
              "height": 720,
              "viewBox": [0, 0, 1920, 720],
              "d": "M830 62 A356 250 0 0 0 830 550 A306 240 0 0 1 830 62 Z",
              "fill": {
                "type": "linear",
                "angle": 90,
                "stops": [
                  {
                    "at": 0.1,
                    "color": "#8B5CFF00"
                  },
                  {
                    "at": 0.28,
                    "color": "#7A4DFF9A"
                  },
                  {
                    "at": 0.45,
                    "color": "#A98BFFE6"
                  },
                  {
                    "at": 0.62,
                    "color": "#7A4DFF9A"
                  },
                  {
                    "at": 0.8,
                    "color": "#8B5CFF00"
                  }
                ]
              },
              "glow": 120,
              "glowColor": "#6B3DFFFF",
              "glowStrength": 1.7
            }
          },
          {
            "type": "path",
            "name": "crescentRight",
            "props": {
              "width": 1920,
              "height": 720,
              "viewBox": [0, 0, 1920, 720],
              "d": "M1090 62 A356 250 0 0 1 1090 550 A306 240 0 0 0 1090 62 Z",
              "fill": {
                "type": "linear",
                "angle": 90,
                "stops": [
                  {
                    "at": 0.1,
                    "color": "#8B5CFF00"
                  },
                  {
                    "at": 0.28,
                    "color": "#7A4DFF9A"
                  },
                  {
                    "at": 0.45,
                    "color": "#A98BFFE6"
                  },
                  {
                    "at": 0.62,
                    "color": "#7A4DFF9A"
                  },
                  {
                    "at": 0.8,
                    "color": "#8B5CFF00"
                  }
                ]
              },
              "glow": 120,
              "glowColor": "#6B3DFFFF",
              "glowStrength": 1.7
            }
          },
          {
            "type": "ellipse",
            "name": "crescentRim",
            "props": {
              "x": 528,
              "y": 66,
              "width": 864,
              "height": 480,
              "fill": null,
              "stroke": {
                "type": "conic",
                "startAngle": 0,
                "stops": [
                  {
                    "at": 0,
                    "color": "#39B8FF00"
                  },
                  {
                    "at": 0.08,
                    "color": "#39B8FF40"
                  },
                  {
                    "at": 0.18,
                    "color": "#7FD4FFFF"
                  },
                  {
                    "at": 0.25,
                    "color": "#FFFFFFFF"
                  },
                  {
                    "at": 0.34,
                    "color": "#7FD4FFFF"
                  },
                  {
                    "at": 0.45,
                    "color": "#5B6BFF50"
                  },
                  {
                    "at": 0.5,
                    "color": "#39B8FF00"
                  },
                  {
                    "at": 0.55,
                    "color": "#5B6BFF50"
                  },
                  {
                    "at": 0.66,
                    "color": "#7FD4FFFF"
                  },
                  {
                    "at": 0.75,
                    "color": "#FFFFFFFF"
                  },
                  {
                    "at": 0.82,
                    "color": "#7FD4FFFF"
                  },
                  {
                    "at": 0.92,
                    "color": "#39B8FF40"
                  },
                  {
                    "at": 1,
                    "color": "#39B8FF00"
                  }
                ]
              },
              "strokeWidth": 8,
              "glow": 70,
              "glowColor": "#2A7BFFFF",
              "glowStrength": 2.4
            }
          }
        ]
      }
    ]
  }
]
```

## Segments that light up

A scale made of bars, for revs, load or temperature. All bars are one path, from the first to the last, drawn twice: dim, and lit with `trimEnd` bound to the value, because trimming runs over the pieces of a path in their order. The conic gradient colors the end of the scale, so red appears only when the value gets there. Major marks: a second path with fewer, longer marks, and `skip` on the minor ones.

```json
[
  {
    "op": "create_document",
    "kind": "data",
    "name": "engine",
    "data": {
      "fields": {
        "rpm": {
          "kind": "signal",
          "wave": "triangle",
          "min": 900,
          "max": 7400,
          "periodMs": 12000,
          "designValue": 4800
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
        "name": "revScale",
        "props": {
          "x": 660,
          "y": 40,
          "width": 600,
          "height": 600
        },
        "children": [
          {
            "type": "ellipse",
            "name": "revFace",
            "props": {
              "x": 70,
              "y": 70,
              "width": 460,
              "height": 460,
              "fill": {
                "type": "radial",
                "center": [0.5, 0.5],
                "radius": 0.5,
                "stops": [
                  {
                    "at": 0,
                    "color": "#0B0908FF"
                  },
                  {
                    "at": 0.78,
                    "color": "#15100CFF"
                  },
                  {
                    "at": 1,
                    "color": "#2A1B10FF"
                  }
                ]
              },
              "stroke": {
                "type": "linear",
                "angle": 90,
                "stops": [
                  {
                    "at": 0,
                    "color": "#FFC48A80"
                  },
                  {
                    "at": 0.5,
                    "color": "#FFC48A18"
                  },
                  {
                    "at": 1,
                    "color": "#FFC48A00"
                  }
                ]
              },
              "strokeWidth": 1.5
            }
          },
          {
            "type": "path",
            "name": "revDim",
            "props": {
              "width": 600,
              "height": 600,
              "viewBox": [0, 0, 600, 600],
              "d": {
                "$path": {
                  "shape": "marks",
                  "count": 49,
                  "center": [300, 300],
                  "radius": [222, 262],
                  "from": -117,
                  "to": 117
                }
              },
              "fill": null,
              "stroke": "#FFFFFF1C",
              "strokeWidth": 7
            }
          },
          {
            "type": "path",
            "name": "revLit",
            "props": {
              "width": 600,
              "height": 600,
              "viewBox": [0, 0, 600, 600],
              "d": {
                "$path": {
                  "shape": "marks",
                  "count": 49,
                  "center": [300, 300],
                  "radius": [222, 262],
                  "from": -117,
                  "to": 117
                }
              },
              "fill": null,
              "stroke": {
                "type": "conic",
                "startAngle": -125,
                "stops": [
                  {
                    "at": 0,
                    "color": "#FF8A2AFF"
                  },
                  {
                    "at": 0.4,
                    "color": "#FFC27AFF"
                  },
                  {
                    "at": 0.55,
                    "color": "#FFE2BCFF"
                  },
                  {
                    "at": 0.585,
                    "color": "#FF3B2EFF"
                  },
                  {
                    "at": 0.7,
                    "color": "#FF3B2EFF"
                  }
                ]
              },
              "strokeWidth": 7,
              "trimEnd": {
                "$bind": "clamp(data.engine.rpm / 8000, 0.001, 1)",
                "fallback": 0,
                "smoothMs": 90
              },
              "glow": 30,
              "glowStrength": 1.6
            }
          },
          {
            "type": "arc",
            "name": "revEdge",
            "props": {
              "x": 20,
              "y": 20,
              "width": 560,
              "height": 560,
              "startAngle": -119,
              "endAngle": 119,
              "thickness": 2,
              "color": {
                "type": "conic",
                "startAngle": -125,
                "stops": [
                  {
                    "at": 0,
                    "color": "#FF8A2A00"
                  },
                  {
                    "at": 0.2,
                    "color": "#FFC27AC0"
                  },
                  {
                    "at": 0.5,
                    "color": "#FFFFFFE0"
                  },
                  {
                    "at": 0.585,
                    "color": "#FF3B2EFF"
                  },
                  {
                    "at": 0.69,
                    "color": "#FF3B2E00"
                  }
                ]
              }
            }
          },
          {
            "type": "text",
            "name": "revValue",
            "props": {
              "text": {
                "$bind": "fixed(data.engine.rpm / 1000, 1)",
                "fallback": "--"
              },
              "fontSize": 120,
              "color": "#F7EFE6FF",
              "fontWeight": 300,
              "tabularNumbers": true,
              "x": 100,
              "y": 220,
              "width": 400,
              "height": 130,
              "alignH": "center",
              "alignV": "middle",
              "lineHeight": 1
            }
          },
          {
            "type": "text",
            "name": "revUnit",
            "props": {
              "text": "x1000 rpm",
              "fontSize": 26,
              "color": "#B9A793FF",
              "letterSpacing": 1,
              "x": 100,
              "y": 356,
              "width": 400,
              "alignH": "center"
            }
          }
        ]
      }
    ]
  }
]
```

## Machined blades with a running light

A crown of solid blades for a mechanical character: dark metal, the lit blades on top, a white-hot head that follows the value, and light that comes from behind. What makes it look real:

- `trimEnd` is rounded to whole blades, so no blade is cut.
- The gradient of the lit blades is an expression, so its brightest point moves with the value. The end of the light at angle a sits at 0.5 + 0.46 · sin a of the box (0.46 is the middle radius, 698, divided by the box, 1520).
- The light is a blurred copy of the lit part _behind_ an opaque band. A `glow` on the blades would fill the gaps between them.
- A `multiply` gradient over the band darkens its edges and gives it volume. It needs a square box, so that the radial gradient is round: `radius` 0.5 is half the box, 760 px, and the stops count from the middle to there (0.84 is 638 px).

Change `from`, `to` and `radius` for a ring or a flatter arch; `start` and `end` instead of them put the same blades on a straight line.

```json
[
  {
    "op": "create_document",
    "kind": "data",
    "name": "rev",
    "data": {
      "fields": {
        "load": {
          "kind": "signal",
          "wave": "sine",
          "min": 0.12,
          "max": 0.95,
          "periodMs": 9000,
          "designValue": 0.62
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
        "name": "crown",
        "props": {
          "width": 1920,
          "height": 720
        },
        "children": [
          {
            "type": "path",
            "name": "crownLight",
            "props": {
              "width": 1520,
              "height": 1520,
              "viewBox": [0, 0, 1520, 1520],
              "d": {
                "$path": {
                  "shape": "arc",
                  "center": [760, 760],
                  "radius": 700,
                  "from": -62,
                  "to": 62
                }
              },
              "fill": null,
              "x": 200,
              "y": 140,
              "stroke": "#FF5A1FFF",
              "strokeWidth": 116,
              "trimEnd": {
                "$bind": "max(0.001, floor(72 * clamp(data.rev.load, 0, 1)) / 72)",
                "fallback": 0
              },
              "blur": 120,
              "opacity": 0.7
            }
          },
          {
            "type": "path",
            "name": "crownBand",
            "props": {
              "width": 1520,
              "height": 1520,
              "viewBox": [0, 0, 1520, 1520],
              "d": {
                "$path": {
                  "shape": "arc",
                  "center": [760, 760],
                  "radius": 698,
                  "from": -63.2,
                  "to": 64.6
                }
              },
              "fill": null,
              "x": 200,
              "y": 140,
              "stroke": "#0A0605FF",
              "strokeWidth": 132
            }
          },
          {
            "type": "path",
            "name": "crownDim",
            "props": {
              "width": 1520,
              "height": 1520,
              "viewBox": [0, 0, 1520, 1520],
              "d": {
                "$path": {
                  "shape": "marks",
                  "count": 72,
                  "center": [760, 760],
                  "radius": [640, 756],
                  "from": -62,
                  "to": 62,
                  "width": [13, 17],
                  "twist": 2.2,
                  "bend": 0.7
                }
              },
              "fill": "#3A1D13FF",
              "x": 200,
              "y": 140
            }
          },
          {
            "type": "path",
            "name": "crownLit",
            "props": {
              "width": 1520,
              "height": 1520,
              "viewBox": [0, 0, 1520, 1520],
              "d": {
                "$path": {
                  "shape": "marks",
                  "count": 72,
                  "center": [760, 760],
                  "radius": [640, 756],
                  "from": -62,
                  "to": 62,
                  "width": [13, 17],
                  "twist": 2.2,
                  "bend": 0.7
                }
              },
              "fill": {
                "$bind": "{type: 'linear', angle: 0, stops: [{at: 0, color: '#A62F14'}, {at: max(0.001, (0.5 + 0.46 * sin(124 * floor(72 * clamp(data.rev.load, 0, 1)) / 72 - 62)) - 0.2), color: '#FF6A2A'}, {at: max(0.002, (0.5 + 0.46 * sin(124 * floor(72 * clamp(data.rev.load, 0, 1)) / 72 - 62)) - 0.015), color: '#FFE9D2'}, {at: 1, color: '#FFF6EC'}]}"
              },
              "x": 200,
              "y": 140,
              "trimEnd": {
                "$bind": "max(0.001, floor(72 * clamp(data.rev.load, 0, 1)) / 72)",
                "fallback": 0
              }
            }
          },
          {
            "type": "path",
            "name": "crownVolume",
            "props": {
              "width": 1520,
              "height": 1520,
              "viewBox": [0, 0, 1520, 1520],
              "d": {
                "$path": {
                  "shape": "arc",
                  "center": [760, 760],
                  "radius": 698,
                  "from": -63.2,
                  "to": 64.6
                }
              },
              "fill": null,
              "x": 200,
              "y": 140,
              "stroke": {
                "type": "radial",
                "center": [0.5, 0.5],
                "radius": 0.5,
                "stops": [
                  {
                    "at": 0.84,
                    "color": "#8C8C8CFF"
                  },
                  {
                    "at": 0.89,
                    "color": "#FFFFFFFF"
                  },
                  {
                    "at": 0.95,
                    "color": "#FFFFFFFF"
                  },
                  {
                    "at": 0.995,
                    "color": "#8C8C8CFF"
                  }
                ]
              },
              "strokeWidth": 134,
              "blendMode": "multiply"
            }
          },
          {
            "type": "path",
            "name": "crownEdge",
            "props": {
              "width": 1520,
              "height": 1520,
              "viewBox": [0, 0, 1520, 1520],
              "d": {
                "$path": {
                  "shape": "arc",
                  "center": [760, 760],
                  "radius": 630,
                  "from": -62,
                  "to": 63.5
                }
              },
              "fill": null,
              "x": 200,
              "y": 140,
              "stroke": {
                "type": "linear",
                "angle": 0,
                "stops": [
                  {
                    "at": 0.08,
                    "color": "#FFB98A00"
                  },
                  {
                    "at": 0.5,
                    "color": "#FFE3C8B0"
                  },
                  {
                    "at": 0.92,
                    "color": "#FFB98A00"
                  }
                ]
              },
              "strokeWidth": 2
            }
          }
        ]
      }
    ]
  }
]
```

## Glass card with a value

A card like dark glass: a see-through gradient, and an edge that catches light at the top and fades downwards. Label small and spaced, number large and light, unit half as large, and one bar that glows because it is live.

```json
[
  {
    "op": "add_nodes",
    "doc": "Home",
    "nodes": [
      {
        "type": "group",
        "name": "glassCard",
        "props": {
          "x": 120,
          "y": 90,
          "width": 404,
          "height": 250,
          "cornerRadius": 30,
          "fill": {
            "type": "linear",
            "angle": 105,
            "stops": [
              {
                "at": 0,
                "color": "#12283BD9"
              },
              {
                "at": 0.45,
                "color": "#08131FE6"
              },
              {
                "at": 1,
                "color": "#050C15EB"
              }
            ]
          },
          "stroke": {
            "type": "linear",
            "angle": 90,
            "stops": [
              {
                "at": 0,
                "color": "#BFE6FF59"
              },
              {
                "at": 0.35,
                "color": "#BFE6FF1F"
              },
              {
                "at": 1,
                "color": "#BFE6FF12"
              }
            ]
          },
          "strokeWidth": 1.5
        },
        "children": [
          {
            "type": "text",
            "name": "glassLabel",
            "props": {
              "text": "BATTERY",
              "fontSize": 26,
              "color": "#A9BDCBFF",
              "fontWeight": 500,
              "letterSpacing": 1.4,
              "x": 44,
              "y": 34
            }
          },
          {
            "type": "group",
            "name": "glassNumber",
            "props": {
              "x": 40,
              "y": 66,
              "width": 324,
              "height": 120,
              "layout": "stack",
              "direction": "row",
              "alignItems": "end",
              "gap": 10
            },
            "children": [
              {
                "type": "text",
                "name": "glassValue",
                "props": {
                  "text": "78",
                  "fontSize": 104,
                  "color": "#F3F8FBFF",
                  "fontWeight": 300,
                  "tabularNumbers": true,
                  "lineHeight": 1.1
                }
              },
              {
                "type": "text",
                "name": "glassUnit",
                "props": {
                  "text": "%",
                  "fontSize": 44,
                  "color": "#F3F8FBFF",
                  "fontWeight": 300,
                  "lineHeight": 1.7
                }
              }
            ]
          },
          {
            "type": "rect",
            "name": "glassTrack",
            "props": {
              "x": 44,
              "y": 202,
              "width": 316,
              "height": 8,
              "cornerRadius": 4,
              "fill": "#FFFFFF1F"
            }
          },
          {
            "type": "rect",
            "name": "glassFill",
            "props": {
              "x": 44,
              "y": 202,
              "width": 246,
              "height": 8,
              "cornerRadius": 4,
              "fill": {
                "type": "linear",
                "angle": 0,
                "stops": [
                  {
                    "at": 0,
                    "color": "#25BDEBFF"
                  },
                  {
                    "at": 1,
                    "color": "#9BF3FFFF"
                  }
                ]
              },
              "glow": 26,
              "glowColor": "#1FA4FFFF",
              "glowStrength": 1.2
            }
          }
        ]
      }
    ]
  }
]
```

## Shade behind text

Keeps numbers readable where light passes behind them: a soft dark ellipse under the text, so dark in the middle that the contrast is right and without a visible edge.

```json
[
  {
    "op": "add_nodes",
    "doc": "Home",
    "nodes": [
      {
        "type": "ellipse",
        "name": "shade",
        "props": {
          "x": 660,
          "y": 122,
          "width": 600,
          "height": 400,
          "fill": {
            "type": "radial",
            "center": [0.5, 0.5],
            "radius": 0.5,
            "stops": [
              {
                "at": 0,
                "color": "#01050CB8"
              },
              {
                "at": 0.6,
                "color": "#01050C80"
              },
              {
                "at": 1,
                "color": "#01050C00"
              }
            ]
          }
        }
      },
      {
        "type": "text",
        "name": "shadeNumber",
        "props": {
          "text": "86",
          "fontSize": 216,
          "color": "#FFFFFFFF",
          "tabularNumbers": true,
          "x": 660,
          "y": 106,
          "width": 600,
          "height": 216,
          "alignH": "center",
          "alignV": "middle",
          "lineHeight": 1
        }
      }
    ]
  }
]
```

## Route on a map

The route of `make_picture` (kind `map`) as light: a colored line with a glow, a lighter one on top that fades with distance, and a bright piece that runs along it. Put the map's image node first and give all three paths its position, size and viewBox, and the route it returned as `d`. The car is at the start of the route. Dim the map's edges with a radial gradient to the background color.

```json
[
  {
    "op": "add_nodes",
    "doc": "Home",
    "nodes": [
      {
        "type": "group",
        "name": "routeLayer",
        "props": {
          "width": 1920,
          "height": 720
        },
        "children": [
          {
            "type": "path",
            "name": "routeGlow",
            "props": {
              "width": 1920,
              "height": 720,
              "viewBox": [0, 0, 1920, 720],
              "d": "M960 600 L960 470 Q960 420 1004 392 L1100 330 Q1150 298 1110 250 L1040 176 Q1004 138 1010 90 L1020 -20",
              "fill": null,
              "stroke": "#1B9CFFFF",
              "strokeWidth": 8,
              "lineCap": "round",
              "lineJoin": "round",
              "glow": 60,
              "glowColor": "#1B9CFFFF",
              "glowStrength": 1.5
            }
          },
          {
            "type": "path",
            "name": "routeLine",
            "props": {
              "width": 1920,
              "height": 720,
              "viewBox": [0, 0, 1920, 720],
              "d": "M960 600 L960 470 Q960 420 1004 392 L1100 330 Q1150 298 1110 250 L1040 176 Q1004 138 1010 90 L1020 -20",
              "fill": null,
              "stroke": {
                "type": "linear",
                "angle": -90,
                "stops": [
                  {
                    "at": 0,
                    "color": "#A5F8FFFF"
                  },
                  {
                    "at": 0.5,
                    "color": "#4FE6FFFF"
                  },
                  {
                    "at": 0.85,
                    "color": "#39B8F5FF"
                  },
                  {
                    "at": 1,
                    "color": "#1E6FC060"
                  }
                ]
              },
              "strokeWidth": 8,
              "lineCap": "round",
              "lineJoin": "round"
            }
          },
          {
            "type": "path",
            "name": "routeFlow",
            "props": {
              "width": 1920,
              "height": 720,
              "viewBox": [0, 0, 1920, 720],
              "d": "M960 600 L960 470 Q960 420 1004 392 L1100 330 Q1150 298 1110 250 L1040 176 Q1004 138 1010 90 L1020 -20",
              "fill": null,
              "stroke": "#F2FDFFFF",
              "strokeWidth": 4,
              "lineCap": "round",
              "opacity": 0.85,
              "trimStart": {
                "$bind": "max(0, (time.ms % 3600) / 3600 * 1.15 - 0.15)"
              },
              "trimEnd": {
                "$bind": "clamp((time.ms % 3600) / 3600 * 1.15, 0.001, 1)"
              }
            }
          },
          {
            "type": "ellipse",
            "name": "routeCar",
            "props": {
              "x": 898,
              "y": 538,
              "width": 124,
              "height": 124,
              "fill": {
                "type": "radial",
                "center": [0.5, 0.5],
                "radius": 0.5,
                "stops": [
                  {
                    "at": 0,
                    "color": "#0A3A5EF2"
                  },
                  {
                    "at": 1,
                    "color": "#041320F2"
                  }
                ]
              },
              "stroke": {
                "type": "linear",
                "angle": 90,
                "stops": [
                  {
                    "at": 0,
                    "color": "#B9F8FFFF"
                  },
                  {
                    "at": 1,
                    "color": "#39D8FFFF"
                  }
                ]
              },
              "strokeWidth": 4,
              "glow": 60,
              "glowColor": "#1FA4FFFF",
              "glowStrength": 1.6
            }
          },
          {
            "type": "path",
            "name": "routeArrow",
            "props": {
              "x": 925,
              "y": 560,
              "width": 70,
              "height": 70,
              "viewBox": [0, 0, 24, 24],
              "d": "M12 2.6 L20 20.4 L12 16.6 L4 20.4 Z",
              "fill": {
                "type": "linear",
                "angle": 90,
                "stops": [
                  {
                    "at": 0,
                    "color": "#FFFFFFFF"
                  },
                  {
                    "at": 1,
                    "color": "#8DEBFFFF"
                  }
                ]
              }
            }
          }
        ]
      }
    ]
  }
]
```

## Moods of one display

Drive modes as moods: every mood is a group with its own light, and a state group fades between them while the numbers stay in place. Values, warnings and gear are outside the moods, so nothing the driver needs ever disappears. Put the blocks above into the groups. A mood that is faded out is not drawn, but its values are still computed: bind `visible` to the mode as well when a mood is heavy.

```json
[
  {
    "op": "create_document",
    "kind": "data",
    "name": "mood",
    "data": {
      "fields": {
        "mode": {
          "kind": "value",
          "type": "string",
          "value": "normal"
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
        "name": "moods",
        "props": {
          "width": 1920,
          "height": 720,
          "hitTest": "never"
        },
        "children": [
          {
            "type": "group",
            "name": "moodNormal",
            "props": {
              "width": 1920,
              "height": 720
            },
            "children": [
              {
                "type": "rect",
                "name": "normalLight",
                "props": {
                  "width": 1920,
                  "height": 720,
                  "fill": {
                    "type": "radial",
                    "center": [0.5, 0.75],
                    "radius": 0.6,
                    "stops": [
                      {
                        "at": 0,
                        "color": "#1FA4FF66"
                      },
                      {
                        "at": 1,
                        "color": "#02060D00"
                      }
                    ]
                  }
                }
              }
            ]
          },
          {
            "type": "group",
            "name": "moodSport",
            "props": {
              "width": 1920,
              "height": 720,
              "opacity": 0
            },
            "children": [
              {
                "type": "rect",
                "name": "sportLight",
                "props": {
                  "width": 1920,
                  "height": 720,
                  "fill": {
                    "type": "radial",
                    "center": [0.5, 0.5],
                    "radius": 0.6,
                    "stops": [
                      {
                        "at": 0,
                        "color": "#7A4DFF80"
                      },
                      {
                        "at": 1,
                        "color": "#04061200"
                      }
                    ]
                  }
                }
              }
            ]
          },
          {
            "type": "group",
            "name": "moodMinimal",
            "props": {
              "width": 1920,
              "height": 720,
              "opacity": 0
            },
            "children": [
              {
                "type": "rect",
                "name": "minimalLight",
                "props": {
                  "width": 1920,
                  "height": 720,
                  "fill": {
                    "type": "radial",
                    "center": [0.5, 0.75],
                    "radius": 0.4,
                    "stops": [
                      {
                        "at": 0,
                        "color": "#1FA4FF26"
                      },
                      {
                        "at": 1,
                        "color": "#02060D00"
                      }
                    ]
                  }
                }
              }
            ]
          }
        ]
      }
    ]
  },
  {
    "op": "set",
    "doc": "Home",
    "path": "/stateGroups/-",
    "value": {
      "name": "mood",
      "initial": "normal",
      "transition": {
        "durationMs": 900,
        "easing": "easeInOutCubic"
      },
      "auto": [
        {
          "when": "data.mood.mode == 'sport'",
          "state": "sport"
        },
        {
          "when": "data.mood.mode == 'minimal'",
          "state": "minimal"
        }
      ],
      "autoElse": "normal",
      "states": [
        {
          "name": "normal",
          "overrides": []
        },
        {
          "name": "sport",
          "overrides": [
            {
              "target": "moodNormal",
              "prop": "opacity",
              "value": 0
            },
            {
              "target": "moodSport",
              "prop": "opacity",
              "value": 1
            }
          ]
        },
        {
          "name": "minimal",
          "overrides": [
            {
              "target": "moodNormal",
              "prop": "opacity",
              "value": 0
            },
            {
              "target": "moodMinimal",
              "prop": "opacity",
              "value": 1
            }
          ]
        }
      ]
    }
  }
]
```

## Concept board

A screen that presents a concept: its name, and every display live in a thin dark frame. A `navigator` in the full size of the display, scaled down, shows the real screen; taps inside work, and all displays share the data, so a button for the moods changes them together. Use your own screens instead of the two made here, and add a device profile of 2560×1440 for the board.

```json
[
  {
    "op": "create_document",
    "kind": "screen",
    "name": "Board cluster",
    "data": {
      "designSize": [1920, 720],
      "root": {
        "props": {
          "fill": "#05080EFF"
        },
        "children": []
      }
    }
  },
  {
    "op": "create_document",
    "kind": "screen",
    "name": "Board center",
    "data": {
      "designSize": [1920, 1200],
      "root": {
        "props": {
          "fill": "#05080EFF"
        },
        "children": []
      }
    }
  },
  {
    "op": "create_document",
    "kind": "screen",
    "name": "Concept board",
    "data": {
      "designSize": [2560, 1440],
      "root": {
        "props": {
          "fill": {
            "type": "radial",
            "center": [0.5, 0.45],
            "radius": 0.8,
            "stops": [
              {
                "at": 0,
                "color": "#0A0F15FF"
              },
              {
                "at": 1,
                "color": "#020304FF"
              }
            ]
          }
        },
        "children": [
          {
            "type": "text",
            "name": "boardName",
            "props": {
              "text": "LUMEN FLOW",
              "fontSize": 64,
              "color": {
                "type": "linear",
                "angle": 0,
                "stops": [
                  {
                    "at": 0,
                    "color": "#FFFFFFFF"
                  },
                  {
                    "at": 0.4,
                    "color": "#8DEBFFFF"
                  },
                  {
                    "at": 1,
                    "color": "#39D8FFFF"
                  }
                ]
              },
              "fontWeight": 300,
              "letterSpacing": 14,
              "y": 110,
              "width": 2560,
              "alignH": "center"
            }
          },
          {
            "type": "text",
            "name": "boardIdea",
            "props": {
              "text": "Silent momentum as light and open space",
              "fontSize": 28,
              "color": "#A9BDCBFF",
              "letterSpacing": 1,
              "y": 206,
              "width": 2560,
              "alignH": "center"
            }
          },
          {
            "type": "group",
            "name": "boardCluster",
            "props": {
              "x": 68,
              "y": 330,
              "width": 1188,
              "height": 468,
              "cornerRadius": 40,
              "fill": {
                "type": "linear",
                "angle": 90,
                "stops": [
                  {
                    "at": 0,
                    "color": "#0B0E12FF"
                  },
                  {
                    "at": 1,
                    "color": "#000000FF"
                  }
                ]
              },
              "stroke": {
                "type": "linear",
                "angle": 125,
                "stops": [
                  {
                    "at": 0,
                    "color": "#FFF1DDA6"
                  },
                  {
                    "at": 0.3,
                    "color": "#FFFFFF1F"
                  },
                  {
                    "at": 0.7,
                    "color": "#FFFFFF14"
                  },
                  {
                    "at": 1,
                    "color": "#FFF1DD80"
                  }
                ]
              },
              "strokeWidth": 2.5
            },
            "children": [
              {
                "type": "group",
                "name": "boardClusterGlass",
                "props": {
                  "x": 18,
                  "y": 18,
                  "width": 1152,
                  "height": 432,
                  "cornerRadius": 24,
                  "clip": true
                },
                "children": [
                  {
                    "type": "navigator",
                    "name": "boardClusterHost",
                    "props": {
                      "width": 1920,
                      "height": 720,
                      "scaleX": 0.6,
                      "scaleY": 0.6,
                      "pivotX": 0,
                      "pivotY": 0,
                      "initialScreen": "Board cluster"
                    }
                  }
                ]
              }
            ]
          },
          {
            "type": "group",
            "name": "boardCenter",
            "props": {
              "x": 1304,
              "y": 330,
              "width": 1188,
              "height": 756,
              "cornerRadius": 40,
              "fill": {
                "type": "linear",
                "angle": 90,
                "stops": [
                  {
                    "at": 0,
                    "color": "#0B0E12FF"
                  },
                  {
                    "at": 1,
                    "color": "#000000FF"
                  }
                ]
              },
              "stroke": {
                "type": "linear",
                "angle": 125,
                "stops": [
                  {
                    "at": 0,
                    "color": "#FFF1DDA6"
                  },
                  {
                    "at": 0.3,
                    "color": "#FFFFFF1F"
                  },
                  {
                    "at": 0.7,
                    "color": "#FFFFFF14"
                  },
                  {
                    "at": 1,
                    "color": "#FFF1DD80"
                  }
                ]
              },
              "strokeWidth": 2.5
            },
            "children": [
              {
                "type": "group",
                "name": "boardCenterGlass",
                "props": {
                  "x": 18,
                  "y": 18,
                  "width": 1152,
                  "height": 720,
                  "cornerRadius": 24,
                  "clip": true
                },
                "children": [
                  {
                    "type": "navigator",
                    "name": "boardCenterHost",
                    "props": {
                      "width": 1920,
                      "height": 1200,
                      "scaleX": 0.6,
                      "scaleY": 0.6,
                      "pivotX": 0,
                      "pivotY": 0,
                      "initialScreen": "Board center"
                    }
                  }
                ]
              }
            ]
          }
        ]
      }
    }
  }
]
```
