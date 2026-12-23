# 3D cars and the driver assistance view

`add_from_library` adds both ready-made: `driver-assistance` (the road from behind the own car) and `car` (one car on a floor that mirrors it). The answer holds a `viewport3d` node to copy and every param. This page says how to use them well.

## The driver assistance view

- **Size.** The road needs height: 16:9 to 4:3, at least 600 px wide. The own car stands at 80 % of the height, the horizon at 20 %. Above the horizon the view is empty and see-through: the speed or the limit can stand there.
- **Place.** In a cluster, the middle, with the numbers beside or above; in a dark background of its own, without a frame. Make the view as wide as the display: a truck beside the car would be cut at the edge of a narrow one. Where values stand at the sides, lay a soft shade of the background color between road and text.
- **Colors.** Give `accent` the accent of the concept, `road` a tone slightly darker than the background, `paint` the color of the user's car. Red stays for danger, gray lines for "seen, not used".
- **One 3D view per screen.** Moods change its params (`accent`, `paint`, `high`), not the view. Two views at once cost twice.
- **It must agree with the rest.** The numbers come from the same data as the picture: `data.drive.speed`, `limit`, `power`, `danger`. Replace the sine waves of a concept by them, or the car brakes while the speed rises.
- **Say it in words too.** Danger needs a text ("Brake!") and, in a real car, a sound; color alone is not enough.

| The assistant…                     | Params                                                                                  |
| ---------------------------------- | --------------------------------------------------------------------------------------- |
| is off                             | `path: false`, `leftLine` and `rightLine: "seen"`, `bars: 0`                            |
| keeps the lane                     | `leftLine`, `rightLine: "active"`, `path: true`                                         |
| has lost a line                    | that line `"seen"` or `"none"`                                                          |
| follows a car                      | `leadMark: true`, `bars` 1 to 4 = the chosen distance                                   |
| warns of leaving the lane          | the line `"warn"`, `shift` ±0.2                                                         |
| changes the lane                   | `turn`, `shift` from 0 to 1 (left) within 4 s, `lane` to 1 halfway, then it stays there |
| warns of a collision               | `danger: 1`                                                                             |
| brakes by itself                   | `danger: 2`, `brake: true`                                                              |
| watches the sides                  | `leftCar`, `rightCar` with `…Z` between -6 and 2, and an amber symbol over the view     |
| sees a person, a cyclist           | `lead: "pedestrian"`, `"cyclist"`; also for `leftCar`, `rightCar`                       |
| shows the traffic ahead from above | `high: 0.7`, with a transition of 800 ms by a bound field or a state                    |

Params are not eased by themselves. Bind them to data that moves smoothly, such as the recorded drive, or to a prop of an unseen node with `smoothMs`.

## The recorded drive

With `demo` (the default) comes the data source `drive`: a minute in a loop, in which the car follows another, overtakes it and a truck, goes back, brakes hard for a car that cuts in and speeds up again. Its fields are `sequence`s, numbers only: the codes for `lead`, `leftCar`, `rightCar` and `farCar` are 0 nobody, 1 sedan, 2 suv, 3 compact, 4 van, 5 truck, 6 motorcycle, 7 cyclist, 8 pedestrian; for lines 0 none, 1 seen, 2 active, 3 warn; for `turn` 0 off, 1 left, 2 right, 3 both. The bindings of the node turn them into words.

The canvas and `screenshot` show one moment of it (following, a truck on the right, a van on the left). `play` with `wait` shows the others: change of lane at 22 s, danger at 45 s.

To let a button or a real car drive it, make the fields `value` fields with the same names; the view keeps its bindings.

## The car

- `heading` turns it: 145 three-quarter from behind, 35 from the front, 90 its right side, 0 the front. `height` 8 to 20 for a portrait, 88 from above for tyre pressures and doors. `distance` 7 fills the view, 11 leaves room for values around it.
- Let it turn slowly while nobody touches: `"heading": {"$bind": "145 + 12 * sin(time.ms / 60)"}`. Or turn it by a drag: a field that a `drag` trigger moves.
- `floor` is the color of the background, `accent` that of the concept; `ring: 0` for a plain floor.
- Colors of paint to offer: `#B3202AFF` red, `#1F5FBFFF` blue, `#2E7D5BFF` green, `#D9A441FF` gold, `#E9EDF2FF` white, `#20242BFF` black, `#8E99A8FF` silver.
- Values sit around the car and point to their place with thin lines; from above, the four tyres are at about 29 % and 71 % of the car's length.
- Another look at any part: `material.<name>.<param>` and `part.<name>.visible` on the `model` node, e.g. `material.Paint.opacity` 0.25 with `alphaMode: "blend"` for a car of glass that shows its energy flow. Materials: `Paint Glass Trim Gap Grille Cladding Rim Tyre Headlight Taillight TurnLeft TurnRight`. Parts: `Body WheelFrontLeft WheelFrontRight WheelRearLeft WheelRearRight Shadow`.

The models are neutral. If the user wants their own car, ask for a GLB and give it to `own` or `car`; it has to stand on y = 0, drive towards +z and be in metres.

## Numbers for the view

Put this over the view: speed, limit and the collision warning, all from the drive. Change places and sizes to your layout, and drop `assistPlate` where the background is dark anyway.

```json
[
  {
    "op": "add_nodes",
    "doc": "Home",
    "parent": "root",
    "nodes": [
      {
        "type": "group",
        "name": "assistNumbers",
        "props": { "x": 40, "y": 24, "width": 400, "height": 150 },
        "children": [
          {
            "type": "rect",
            "name": "assistPlate",
            "props": {
              "x": -20,
              "y": -14,
              "width": 400,
              "height": 176,
              "cornerRadius": 28,
              "fill": "#0A111CFF"
            }
          },
          {
            "type": "text",
            "name": "assistSpeed",
            "props": {
              "width": 230,
              "height": 120,
              "text": { "$bind": "fixed(data.drive.speed, 0)", "fallback": "--" },
              "fontSize": 110,
              "fontWeight": 300,
              "tabularNumbers": true,
              "color": {
                "$bind": "data.drive.speed > data.drive.limit + 3 ? '#FFB347FF' : '#F4F8FFFF'",
                "fallback": "#F4F8FFFF"
              }
            }
          },
          {
            "type": "text",
            "name": "assistUnit",
            "props": { "x": 4, "y": 118, "text": "km/h", "fontSize": 26, "color": "#8FA3BBFF" }
          },
          {
            "type": "ellipse",
            "name": "assistLimitSign",
            "props": {
              "x": 270,
              "y": 22,
              "width": 84,
              "height": 84,
              "fill": "#F4F6F8FF",
              "stroke": "#D7262EFF",
              "strokeWidth": 10
            }
          },
          {
            "type": "text",
            "name": "assistLimit",
            "props": {
              "x": 270,
              "y": 44,
              "width": 84,
              "height": 40,
              "alignH": "center",
              "text": { "$bind": "fixed(data.drive.limit, 0)", "fallback": "--" },
              "fontSize": 32,
              "fontWeight": 700,
              "color": "#14181FFF"
            }
          }
        ]
      },
      {
        "type": "group",
        "name": "assistBrake",
        "props": {
          "x": 480,
          "y": 40,
          "width": 320,
          "height": 88,
          "opacity": { "$bind": "data.drive.danger > 1 ? 1 : 0", "fallback": 0, "smoothMs": 120 }
        },
        "children": [
          {
            "type": "rect",
            "name": "assistBrakeBack",
            "props": {
              "width": 320,
              "height": 88,
              "cornerRadius": 44,
              "fill": "#C81E2BFF",
              "glow": 60,
              "glowColor": "#FF3B30FF"
            }
          },
          {
            "type": "text",
            "name": "assistBrakeText",
            "props": {
              "y": 20,
              "width": 320,
              "height": 48,
              "alignH": "center",
              "text": "Brake!",
              "fontSize": 40,
              "fontWeight": 700,
              "color": "#FFFFFFFF"
            }
          }
        ]
      }
    ]
  }
]
```
