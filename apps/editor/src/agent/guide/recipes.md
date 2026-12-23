# Building blocks

Complete `edit_project` operations that work in a new project made from a template. Copy one, change names, sizes, data paths and colors, and keep the structure. "Home" stands for the screen you build on. Every block is tested.

## Dial gauge

A component bound to one signal: track, value arc with a color gradient, scale marks, needle, tabular number. 240° from -120 to 120, in a 600 px box with its center at 300, 300. Marks are one `path`: for angle a and radius r, x = 300 + r·sin a, y = 300 - r·cos a.

```json
[
  {
    "op": "create_document",
    "kind": "data",
    "name": "car",
    "data": {
      "fields": {
        "speed": {
          "kind": "signal",
          "wave": "triangle",
          "min": 0,
          "max": 180,
          "periodMs": 24000,
          "designValue": 88
        }
      }
    }
  },
  {
    "op": "create_document",
    "kind": "component",
    "id": "cmp_speedDial",
    "name": "Speed dial",
    "data": {
      "root": {
        "props": { "width": 600, "height": 600 },
        "children": [
          {
            "type": "arc",
            "name": "track",
            "props": {
              "x": 20,
              "y": 20,
              "width": 560,
              "height": 560,
              "startAngle": -120,
              "endAngle": 120,
              "thickness": 14,
              "cap": "round",
              "color": { "$token": "color.track" }
            }
          },
          {
            "type": "arc",
            "name": "value",
            "props": {
              "x": 20,
              "y": 20,
              "width": 560,
              "height": 560,
              "startAngle": -120,
              "endAngle": {
                "$bind": "mapRange(data.car.speed, 0, 240, -120, 120, true)",
                "fallback": -120
              },
              "thickness": 14,
              "cap": "round",
              "visible": { "$bind": "data.car.speed >= 1" },
              "color": {
                "type": "conic",
                "startAngle": -120,
                "stops": [
                  { "at": 0, "color": { "$token": "color.accentSubtle" } },
                  { "at": 0.667, "color": { "$token": "color.accent" } },
                  { "at": 1, "color": { "$token": "color.accentSubtle" } }
                ]
              }
            }
          },
          {
            "type": "path",
            "name": "marks",
            "props": {
              "width": 600,
              "height": 600,
              "viewBox": [0, 0, 600, 600],
              "fill": null,
              "stroke": { "$token": "color.outline" },
              "strokeWidth": 3,
              "d": "M84.4 424.5 L98.3 416.5 M51.8 337.9 L67.5 335.1 M71 208.7 L86 213.2 M137.4 108.3 L147.8 119.9 M300 51 L300 67 M462.6 108.3 L452.2 119.9 M529 208.7 L514 213.2 M548.2 337.9 L532.5 335.1 M515.6 424.5 L501.7 416.5"
            }
          },
          {
            "type": "group",
            "name": "needle",
            "props": {
              "width": 600,
              "height": 600,
              "hitTest": "never",
              "rotation": {
                "$bind": "mapRange(data.car.speed, 0, 240, -120, 120, true)",
                "fallback": -120
              }
            },
            "children": [
              {
                "type": "rect",
                "name": "needleMark",
                "props": {
                  "x": 296,
                  "y": 12,
                  "width": 8,
                  "height": 46,
                  "cornerRadius": 4,
                  "fill": { "$token": "color.onSurface" }
                }
              }
            ]
          },
          {
            "type": "text",
            "name": "number",
            "props": {
              "x": 100,
              "y": 200,
              "width": 400,
              "alignH": "center",
              "fontSize": 160,
              "fontWeight": 600,
              "tabularNumbers": true,
              "color": { "$token": "color.onSurface" },
              "text": { "$bind": "fixed(data.car.speed, 0)", "fallback": "--" }
            }
          },
          {
            "type": "text",
            "name": "unit",
            "props": {
              "x": 200,
              "y": 390,
              "width": 200,
              "alignH": "center",
              "fontSize": 30,
              "color": { "$token": "color.onSurfaceMuted" },
              "text": "km/h"
            }
          }
        ]
      }
    }
  },
  {
    "op": "add_nodes",
    "doc": "Home",
    "nodes": [
      {
        "type": "instance",
        "name": "speedDial",
        "component": "cmp_speedDial",
        "props": { "x": 90, "y": 60 }
      }
    ]
  }
]
```

## Telltales

One component for every lamp, with the symbol as path data on a 24 grid, and a row that keeps each lamp's place also when it is off. The symbols here are simplified drawings; use the ones of the user's specification.

```json
[
  {
    "op": "create_document",
    "kind": "data",
    "name": "tell",
    "data": {
      "fields": {
        "check": { "kind": "value", "type": "boolean", "value": false },
        "lowBeam": { "kind": "value", "type": "boolean", "value": true },
        "brake": { "kind": "value", "type": "boolean", "value": false, "designValue": true },
        "tyre": { "kind": "value", "type": "boolean", "value": false, "designValue": true }
      }
    }
  },
  {
    "op": "create_document",
    "kind": "component",
    "id": "cmp_telltale",
    "name": "Telltale",
    "data": {
      "params": {
        "shape": { "type": "string", "default": "M4 4 H20 V20 H4 Z" },
        "tone": {
          "type": "enum",
          "values": ["on", "caution", "danger", "highBeam"],
          "default": "on"
        },
        "lit": { "type": "boolean", "default": true }
      },
      "root": {
        "props": { "width": 46, "height": 46 },
        "children": [
          {
            "type": "path",
            "id": "n_symbol",
            "name": "symbol",
            "props": {
              "width": 46,
              "height": 46,
              "viewBox": [0, 0, 24, 24],
              "d": { "$bind": "param.shape" },
              "fill": null,
              "stroke": { "$token": "color.success" },
              "strokeWidth": 3.4,
              "lineCap": "round",
              "lineJoin": "round",
              "visible": { "$bind": "param.lit" }
            }
          }
        ]
      },
      "stateGroups": [
        {
          "name": "tone",
          "initial": "on",
          "states": [
            { "name": "on", "overrides": [] },
            {
              "name": "caution",
              "overrides": [
                { "target": "n_symbol", "prop": "stroke", "value": { "$token": "color.warning" } }
              ]
            },
            {
              "name": "danger",
              "overrides": [
                { "target": "n_symbol", "prop": "stroke", "value": { "$token": "color.danger" } }
              ]
            },
            {
              "name": "highBeam",
              "overrides": [{ "target": "n_symbol", "prop": "stroke", "value": "#4D8DFFFF" }]
            }
          ],
          "transition": { "durationMs": 0 },
          "auto": [
            { "when": "param.tone == 'caution'", "state": "caution" },
            { "when": "param.tone == 'danger'", "state": "danger" },
            { "when": "param.tone == 'highBeam'", "state": "highBeam" }
          ],
          "autoElse": "on"
        }
      ]
    }
  },
  {
    "op": "add_nodes",
    "doc": "Home",
    "nodes": [
      {
        "type": "group",
        "name": "telltales",
        "props": {
          "x": 240,
          "y": 18,
          "width": 158,
          "height": 46,
          "layout": "stack",
          "direction": "row",
          "gap": 10,
          "hitTest": "never"
        },
        "children": [
          {
            "type": "instance",
            "name": "lampLowBeam",
            "component": "cmp_telltale",
            "params": {
              "shape": "M13 5 H15 A7 7 0 0 1 15 19 H13 C11.5 16.5 11.5 7.5 13 5 Z M3 8.8 L9.6 7 M2.4 13.8 L9 12 M3 18.8 L9.6 17",
              "tone": "on",
              "lit": { "$bind": "data.tell.check || data.tell.lowBeam" }
            }
          },
          {
            "type": "instance",
            "name": "lampBrake",
            "component": "cmp_telltale",
            "params": {
              "shape": "M12 5.8 A6.2 6.2 0 1 0 12 18.2 A6.2 6.2 0 1 0 12 5.8 Z M4.4 5.6 C2 9 2 15 4.4 18.4 M19.6 5.6 C22 9 22 15 19.6 18.4 M12 8.8 V12.6 M12 15 V15.2",
              "tone": "danger",
              "lit": { "$bind": "data.tell.check || data.tell.brake" }
            }
          },
          {
            "type": "instance",
            "name": "lampTyre",
            "component": "cmp_telltale",
            "params": {
              "shape": "M5 4 C2.6 9 3 14 6 18 H18 C21 14 21.4 9 19 4 M7 20.6 H17 M12 7 V12.6 M12 15 V15.2",
              "tone": "caution",
              "lit": { "$bind": "data.tell.check || data.tell.tyre" }
            }
          }
        ]
      }
    ]
  }
]
```

## Alert manager

Raised alerts are a list of codes. The catalog holds level and texts; the expression that sets `current` names the codes in the order of their importance. Enter confirms an alert, others close after 7 s, a critical one stays. To raise an alert, push its code to `data.alert.raised`.

```json
[
  {
    "op": "create_document",
    "kind": "data",
    "name": "alert",
    "data": {
      "fields": {
        "catalog": {
          "kind": "value",
          "type": "list",
          "value": [
            {
              "code": "brake",
              "level": "critical",
              "title": "Brake system failure",
              "text": "Stop safely now"
            },
            {
              "code": "tyre",
              "level": "warning",
              "title": "Tyre pressure low",
              "text": "Check rear left"
            },
            { "code": "service", "level": "info", "title": "Service due", "text": "In 800 km" }
          ]
        },
        "codes": { "kind": "value", "type": "list", "value": ["brake", "tyre", "service"] },
        "raised": { "kind": "value", "type": "list", "value": [], "designValue": ["tyre"] },
        "acked": { "kind": "value", "type": "list", "value": [] },
        "current": { "kind": "value", "type": "string", "value": "", "designValue": "tyre" },
        "shown": { "kind": "value", "type": "string", "value": "tyre" }
      }
    }
  },
  {
    "op": "add_nodes",
    "doc": "Home",
    "nodes": [
      {
        "type": "group",
        "id": "n_alertCard",
        "name": "alertCard",
        "props": {
          "x": 710,
          "y": 110,
          "width": 500,
          "height": 220,
          "cornerRadius": { "$token": "radius.xl" },
          "fill": { "$token": "color.surfaceRaised" },
          "stroke": { "$token": "color.outline" },
          "strokeWidth": 3,
          "opacity": 0,
          "hitTest": "never",
          "layout": "stack",
          "direction": "column",
          "gap": 10,
          "alignItems": "center",
          "justifyContent": "center"
        },
        "children": [
          {
            "type": "text",
            "id": "n_alertTitle",
            "name": "alertTitle",
            "props": {
              "width": 440,
              "alignH": "center",
              "fontSize": 40,
              "fontWeight": 700,
              "maxLines": 2,
              "color": { "$token": "color.onSurface" },
              "text": {
                "$bind": "at(data.alert.catalog, indexOf(data.alert.codes, data.alert.shown)).title"
              }
            }
          },
          {
            "type": "text",
            "id": "n_alertText",
            "name": "alertText",
            "props": {
              "width": 440,
              "alignH": "center",
              "fontSize": 30,
              "maxLines": 2,
              "color": { "$token": "color.onSurface" },
              "text": {
                "$bind": "at(data.alert.catalog, indexOf(data.alert.codes, data.alert.shown)).text"
              }
            }
          }
        ]
      }
    ]
  },
  {
    "op": "set",
    "doc": "Home",
    "path": "/stateGroups",
    "value": [
      {
        "name": "alert",
        "initial": "none",
        "states": [
          { "name": "none", "overrides": [] },
          {
            "name": "critical",
            "overrides": [
              { "target": "alertCard", "prop": "opacity", "value": 1 },
              { "target": "alertCard", "prop": "fill", "value": "#C4161CFF" },
              { "target": "alertCard", "prop": "stroke", "value": "#C4161CFF" },
              { "target": "alertTitle", "prop": "color", "value": "#FFFFFFFF" },
              { "target": "alertText", "prop": "color", "value": "#FFFFFFFF" }
            ]
          },
          {
            "name": "warning",
            "overrides": [
              { "target": "alertCard", "prop": "opacity", "value": 1 },
              { "target": "alertCard", "prop": "stroke", "value": { "$token": "color.warning" } }
            ]
          },
          {
            "name": "info",
            "overrides": [{ "target": "alertCard", "prop": "opacity", "value": 1 }]
          }
        ],
        "transition": { "durationMs": 250, "easing": "easeOutCubic" },
        "transitions": [{ "from": "*", "to": "critical", "durationMs": 60 }],
        "auto": [
          {
            "when": "data.alert.current != '' && at(data.alert.catalog, indexOf(data.alert.codes, data.alert.shown)).level == 'critical'",
            "state": "critical"
          },
          {
            "when": "data.alert.current != '' && at(data.alert.catalog, indexOf(data.alert.codes, data.alert.shown)).level == 'warning'",
            "state": "warning"
          },
          { "when": "data.alert.current != ''", "state": "info" }
        ],
        "autoElse": "none"
      }
    ]
  },
  {
    "op": "set",
    "doc": "Home",
    "path": "/triggers",
    "value": [
      {
        "on": "dataChanged",
        "path": "data.alert.raised",
        "do": [
          {
            "action": "setData",
            "path": "data.alert.current",
            "value": {
              "$bind": "contains(data.alert.raised, 'brake') ? 'brake' : contains(data.alert.raised, 'tyre') && !contains(data.alert.acked, 'tyre') ? 'tyre' : contains(data.alert.raised, 'service') && !contains(data.alert.acked, 'service') ? 'service' : ''"
            }
          }
        ]
      },
      {
        "on": "dataChanged",
        "path": "data.alert.acked",
        "do": [
          {
            "action": "setData",
            "path": "data.alert.current",
            "value": {
              "$bind": "contains(data.alert.raised, 'brake') ? 'brake' : contains(data.alert.raised, 'tyre') && !contains(data.alert.acked, 'tyre') ? 'tyre' : contains(data.alert.raised, 'service') && !contains(data.alert.acked, 'service') ? 'service' : ''"
            }
          }
        ]
      },
      {
        "on": "dataChanged",
        "path": "data.alert.current",
        "when": "data.alert.current != ''",
        "do": [
          {
            "action": "setData",
            "path": "data.alert.shown",
            "value": { "$bind": "data.alert.current" }
          },
          { "action": "startTimer", "name": "alert", "delayMs": 7000 }
        ]
      },
      {
        "on": "timer",
        "timer": "alert",
        "when": "data.alert.current != '' && data.alert.current != 'brake'",
        "do": [
          {
            "action": "setData",
            "path": "data.alert.acked",
            "op": "push",
            "value": { "$bind": "data.alert.current" }
          }
        ]
      },
      {
        "on": "keyDown",
        "key": "Enter",
        "when": "data.alert.current != '' && data.alert.current != 'brake'",
        "do": [
          {
            "action": "setData",
            "path": "data.alert.acked",
            "op": "push",
            "value": { "$bind": "data.alert.current" }
          }
        ]
      }
    ]
  }
]
```

## Shell with pages

The start screen holds what is always there and a `navigator`; each page is a screen of the host's size. The tab bar tells the shell which page to show.

```json
[
  {
    "op": "create_document",
    "kind": "screen",
    "id": "scr_media",
    "name": "Media",
    "data": {
      "designSize": [1920, 600],
      "root": {
        "children": [
          {
            "type": "text",
            "name": "mediaTitle",
            "props": {
              "x": 80,
              "y": 60,
              "fontSize": 48,
              "fontWeight": 600,
              "color": { "$token": "color.onSurface" },
              "text": "Media"
            }
          }
        ]
      }
    }
  },
  {
    "op": "create_document",
    "kind": "screen",
    "id": "scr_map",
    "name": "Map",
    "data": {
      "designSize": [1920, 600],
      "root": {
        "children": [
          {
            "type": "text",
            "name": "mapTitle",
            "props": {
              "x": 80,
              "y": 60,
              "fontSize": 48,
              "fontWeight": 600,
              "color": { "$token": "color.onSurface" },
              "text": "Map"
            }
          }
        ]
      }
    }
  },
  {
    "op": "add_nodes",
    "doc": "Home",
    "nodes": [
      {
        "type": "navigator",
        "name": "pages",
        "props": { "width": 1920, "height": 600, "initialScreen": "scr_media" }
      },
      {
        "type": "instance",
        "name": "tabs",
        "component": "cmp_stdTabBar",
        "params": { "tab1": "Media", "tab2": "Map", "tab3": "", "tab4": "" },
        "props": { "x": 560, "y": 610, "width": 800 },
        "triggers": [
          {
            "on": "changed",
            "do": [
              {
                "action": "navigate",
                "host": "pages",
                "mode": "reset",
                "to": { "$bind": "event.index == 0 ? 'scr_media' : 'scr_map'" },
                "transition": { "kind": "fade", "durationMs": 250 }
              }
            ]
          }
        ]
      }
    ]
  }
]
```

## Drive simulation

Smooth driving without a real car: a 50 ms timer moves the speed towards a target, and the rest follows from it. Set `data.drive.target` to accelerate or brake.

```json
[
  {
    "op": "create_document",
    "kind": "data",
    "name": "drive",
    "data": {
      "fields": {
        "target": { "kind": "value", "type": "number", "value": 90 },
        "speed": { "kind": "value", "type": "number", "value": 0, "designValue": 88 },
        "power": { "kind": "value", "type": "number", "value": 0, "designValue": 18 },
        "tripKm": { "kind": "value", "type": "number", "value": 12.4 },
        "gear": { "kind": "value", "type": "string", "value": "D" }
      }
    }
  },
  {
    "op": "set",
    "doc": "Home",
    "path": "/triggers",
    "value": [
      {
        "on": "created",
        "do": [{ "action": "startTimer", "name": "tick", "delayMs": 50, "repeat": true }]
      },
      {
        "on": "timer",
        "timer": "tick",
        "do": [
          {
            "action": "setData",
            "path": "data.drive.speed",
            "value": {
              "$bind": "data.drive.speed + clamp(data.drive.target - data.drive.speed, -0.9, 0.5)"
            }
          },
          {
            "action": "setData",
            "path": "data.drive.power",
            "value": {
              "$bind": "data.drive.power + clamp(data.drive.speed * 0.2 + clamp(data.drive.target - data.drive.speed, -30, 30) * 2.6 - data.drive.power, -4, 4)"
            }
          },
          {
            "action": "setData",
            "path": "data.drive.tripKm",
            "value": { "$bind": "data.drive.tripKm + data.drive.speed / 72000" }
          }
        ]
      },
      {
        "on": "keyDown",
        "key": "ArrowUp",
        "do": [
          {
            "action": "setData",
            "path": "data.drive.target",
            "value": { "$bind": "min(data.drive.target + 10, 200)" }
          }
        ]
      },
      {
        "on": "keyDown",
        "key": "ArrowDown",
        "do": [
          {
            "action": "setData",
            "path": "data.drive.target",
            "value": { "$bind": "max(data.drive.target - 10, 0)" }
          }
        ]
      }
    ]
  },
  {
    "op": "add_nodes",
    "doc": "Home",
    "nodes": [
      {
        "type": "text",
        "name": "driveSpeed",
        "props": {
          "x": 80,
          "y": 80,
          "fontSize": 140,
          "fontWeight": 600,
          "tabularNumbers": true,
          "color": { "$token": "color.onSurface" },
          "text": { "$bind": "fixed(data.drive.speed, 0)" }
        }
      }
    ]
  }
]
```

## Scenarios

A list of situations for demonstrations and tests; N shows the next one. Each entry sets every field it can touch, so the order does not matter.

```json
[
  {
    "op": "create_document",
    "kind": "data",
    "name": "demo",
    "data": {
      "fields": {
        "index": { "kind": "value", "type": "number", "value": 0 },
        "speed": { "kind": "value", "type": "number", "value": 88 },
        "fuel": { "kind": "value", "type": "number", "value": 70 },
        "list": {
          "kind": "value",
          "type": "list",
          "value": [
            { "title": "Country road", "speed": 88, "fuel": 70 },
            { "title": "Motorway", "speed": 130, "fuel": 40 },
            { "title": "Fuel low", "speed": 60, "fuel": 6 }
          ]
        }
      }
    }
  },
  {
    "op": "set",
    "doc": "Home",
    "path": "/triggers",
    "value": [
      {
        "on": "keyDown",
        "key": "n",
        "do": [
          {
            "action": "setData",
            "path": "data.demo.index",
            "value": { "$bind": "(data.demo.index + 1) % count(data.demo.list)" }
          }
        ]
      },
      {
        "on": "dataChanged",
        "path": "data.demo.index",
        "do": [
          {
            "action": "setData",
            "path": "data.demo.speed",
            "value": { "$bind": "at(data.demo.list, data.demo.index).speed" }
          },
          {
            "action": "setData",
            "path": "data.demo.fuel",
            "value": { "$bind": "at(data.demo.list, data.demo.index).fuel" }
          }
        ]
      }
    ]
  },
  {
    "op": "add_nodes",
    "doc": "Home",
    "nodes": [
      {
        "type": "text",
        "name": "scenarioTitle",
        "props": {
          "x": 80,
          "y": 640,
          "fontSize": 28,
          "color": { "$token": "color.onSurfaceMuted" },
          "text": { "$bind": "at(data.demo.list, data.demo.index).title" }
        }
      }
    ]
  }
]
```

## List from data

A `repeater` makes one component instance per item. The row reports a press with an event; the list reads `event.index`.

```json
[
  {
    "op": "create_document",
    "kind": "data",
    "name": "contacts",
    "data": {
      "fields": {
        "selected": { "kind": "value", "type": "number", "value": 0 },
        "list": {
          "kind": "value",
          "type": "list",
          "value": [
            { "name": "Alex Kim", "info": "Mobile" },
            { "name": "Sam Berg", "info": "Work" },
            { "name": "Garage", "info": "Yesterday" }
          ]
        }
      }
    }
  },
  {
    "op": "add_nodes",
    "doc": "Home",
    "nodes": [
      {
        "type": "repeater",
        "name": "contactList",
        "template": "cmp_stdListRow",
        "props": {
          "x": 80,
          "y": 80,
          "width": 640,
          "height": 480,
          "layout": "stack",
          "direction": "column",
          "items": { "$bind": "data.contacts.list" }
        },
        "itemParams": {
          "title": { "$bind": "item.name" },
          "subtitle": { "$bind": "item.info" },
          "selected": { "$bind": "index == data.contacts.selected" }
        },
        "triggers": [
          {
            "on": "activated",
            "do": [
              {
                "action": "setData",
                "path": "data.contacts.selected",
                "value": { "$bind": "event.index" }
              }
            ]
          }
        ]
      }
    ]
  }
]
```

## Temperature control

Large touch targets, limits in one place, half degrees.

```json
[
  {
    "op": "create_document",
    "kind": "data",
    "name": "climate",
    "data": { "fields": { "left": { "kind": "value", "type": "number", "value": 21.5 } } }
  },
  {
    "op": "add_nodes",
    "doc": "Home",
    "nodes": [
      {
        "type": "group",
        "name": "temperature",
        "props": {
          "x": 80,
          "y": 560,
          "width": 360,
          "height": 96,
          "layout": "stack",
          "direction": "row",
          "alignItems": "center",
          "justifyContent": "spaceBetween"
        },
        "children": [
          {
            "type": "group",
            "name": "cooler",
            "behaviors": { "pressable": {} },
            "props": {
              "width": 96,
              "height": 96,
              "cornerRadius": 48,
              "fill": { "$token": "color.surfaceRaised" }
            },
            "children": [
              {
                "type": "rect",
                "name": "coolerMinus",
                "props": {
                  "x": 34,
                  "y": 45,
                  "width": 28,
                  "height": 6,
                  "cornerRadius": 3,
                  "fill": { "$token": "color.onSurface" }
                }
              }
            ],
            "triggers": [
              {
                "on": "click",
                "do": [
                  {
                    "action": "setData",
                    "path": "data.climate.left",
                    "value": { "$bind": "max(data.climate.left - 0.5, 16)" }
                  }
                ]
              }
            ]
          },
          {
            "type": "text",
            "name": "temperatureValue",
            "props": {
              "width": 150,
              "alignH": "center",
              "fontSize": 44,
              "fontWeight": 600,
              "tabularNumbers": true,
              "color": { "$token": "color.onSurface" },
              "text": { "$bind": "fixed(data.climate.left, 1) + '°'" }
            }
          },
          {
            "type": "group",
            "name": "warmer",
            "behaviors": { "pressable": {} },
            "props": {
              "width": 96,
              "height": 96,
              "cornerRadius": 48,
              "fill": { "$token": "color.surfaceRaised" }
            },
            "children": [
              {
                "type": "rect",
                "name": "warmerPlusH",
                "props": {
                  "x": 34,
                  "y": 45,
                  "width": 28,
                  "height": 6,
                  "cornerRadius": 3,
                  "fill": { "$token": "color.onSurface" }
                }
              },
              {
                "type": "rect",
                "name": "warmerPlusV",
                "props": {
                  "x": 45,
                  "y": 34,
                  "width": 6,
                  "height": 28,
                  "cornerRadius": 3,
                  "fill": { "$token": "color.onSurface" }
                }
              }
            ],
            "triggers": [
              {
                "on": "click",
                "do": [
                  {
                    "action": "setData",
                    "path": "data.climate.left",
                    "value": { "$bind": "min(data.climate.left + 0.5, 28)" }
                  }
                ]
              }
            ]
          }
        ]
      }
    ]
  }
]
```

## Media player

Title and artist that cannot overflow, a progress bar from data, play and pause in one button.

```json
[
  {
    "op": "create_document",
    "kind": "data",
    "name": "media",
    "data": {
      "fields": {
        "title": { "kind": "value", "type": "string", "value": "Northern Lines" },
        "artist": { "kind": "value", "type": "string", "value": "The Night Ferries" },
        "playing": { "kind": "value", "type": "boolean", "value": true },
        "position": {
          "kind": "signal",
          "wave": "saw",
          "min": 0,
          "max": 214,
          "periodMs": 214000,
          "designValue": 76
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
        "name": "player",
        "props": {
          "x": 80,
          "y": 80,
          "width": 720,
          "height": 220,
          "cornerRadius": { "$token": "radius.xl" },
          "fill": { "$token": "color.surfaceRaised" }
        },
        "children": [
          {
            "type": "rect",
            "name": "cover",
            "props": {
              "x": 24,
              "y": 24,
              "width": 172,
              "height": 172,
              "cornerRadius": 16,
              "fill": {
                "type": "linear",
                "angle": 60,
                "stops": [
                  { "at": 0, "color": "#2F6BFFFF" },
                  { "at": 1, "color": "#8C4DFFFF" }
                ]
              }
            }
          },
          {
            "type": "text",
            "name": "songTitle",
            "props": {
              "x": 224,
              "y": 40,
              "width": 360,
              "fontSize": 36,
              "fontWeight": 600,
              "maxLines": 1,
              "overflow": "ellipsis",
              "color": { "$token": "color.onSurface" },
              "text": { "$bind": "data.media.title" }
            }
          },
          {
            "type": "text",
            "name": "songArtist",
            "props": {
              "x": 224,
              "y": 88,
              "width": 360,
              "fontSize": 28,
              "maxLines": 1,
              "overflow": "ellipsis",
              "color": { "$token": "color.onSurfaceMuted" },
              "text": { "$bind": "data.media.artist" }
            }
          },
          {
            "type": "rect",
            "name": "progressTrack",
            "props": {
              "x": 224,
              "y": 164,
              "width": 464,
              "height": 8,
              "cornerRadius": 4,
              "fill": { "$token": "color.track" }
            }
          },
          {
            "type": "rect",
            "name": "progressValue",
            "props": {
              "x": 224,
              "y": 164,
              "width": {
                "$bind": "mapRange(data.media.position, 0, 214, 8, 464, true)",
                "fallback": 8
              },
              "height": 8,
              "cornerRadius": 4,
              "fill": { "$token": "color.accent" }
            }
          },
          {
            "type": "group",
            "name": "playButton",
            "behaviors": { "pressable": {} },
            "props": {
              "x": 600,
              "y": 36,
              "width": 88,
              "height": 88,
              "cornerRadius": 44,
              "fill": { "$token": "color.accent" }
            },
            "children": [
              {
                "type": "path",
                "name": "playIcon",
                "props": {
                  "x": 22,
                  "y": 22,
                  "width": 44,
                  "height": 44,
                  "viewBox": [0, 0, 24, 24],
                  "fill": { "$token": "color.onAccent" },
                  "d": {
                    "$bind": "data.media.playing ? 'M7 5 H10.5 V19 H7 Z M13.5 5 H17 V19 H13.5 Z' : 'M8 5 L19 12 L8 19 Z'"
                  }
                }
              }
            ],
            "triggers": [
              {
                "on": "click",
                "do": [{ "action": "setData", "path": "data.media.playing", "op": "toggle" }]
              }
            ]
          }
        ]
      }
    ]
  }
]
```

## Dialog and toast

Overlays lie above every page. A dialog answers with `overlayClosed`; a toast closes by itself.

```json
[
  {
    "op": "add_nodes",
    "doc": "Home",
    "nodes": [
      {
        "type": "instance",
        "name": "resetTrip",
        "component": "cmp_stdButton",
        "params": { "label": "Reset trip", "variant": "secondary" },
        "props": { "x": 80, "y": 80 },
        "triggers": [
          {
            "on": "activated",
            "do": [
              {
                "action": "openOverlay",
                "component": "cmp_stdDialog",
                "id": "resetDialog",
                "params": {
                  "title": "Reset trip?",
                  "message": "Distance and consumption start at zero.",
                  "confirmLabel": "Reset"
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
    "path": "/triggers",
    "value": [
      {
        "on": "overlayClosed",
        "when": "event.id == 'resetDialog' && event.result == 'confirm'",
        "do": [
          {
            "action": "openOverlay",
            "component": "cmp_stdToast",
            "id": "resetToast",
            "modal": false,
            "position": "bottom",
            "autoCloseMs": 2500,
            "params": { "message": "Trip reset", "tone": "success" }
          }
        ]
      }
    ]
  }
]
```

## Opening animation

Content moves in once when the screen appears. Keep it under a second.

```json
[
  {
    "op": "add_nodes",
    "doc": "Home",
    "nodes": [
      {
        "type": "text",
        "name": "greeting",
        "props": {
          "x": 80,
          "y": 300,
          "fontSize": 72,
          "fontWeight": 600,
          "color": { "$token": "color.onSurface" },
          "text": "Good morning"
        }
      }
    ]
  },
  {
    "op": "set",
    "doc": "Home",
    "path": "/animations",
    "value": [
      {
        "name": "intro",
        "durationMs": 700,
        "autoplay": true,
        "tracks": [
          {
            "target": "greeting",
            "prop": "opacity",
            "keys": [
              { "t": 0, "v": 0, "easing": "easeOutCubic" },
              { "t": 500, "v": 1 }
            ]
          },
          {
            "target": "greeting",
            "prop": "y",
            "keys": [
              { "t": 0, "v": 330, "easing": "easeOutCubic" },
              { "t": 700, "v": 300 }
            ]
          }
        ]
      }
    ]
  }
]
```
