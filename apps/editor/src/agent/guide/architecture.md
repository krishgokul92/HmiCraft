# How an HMI is built

A production HMI is not a set of pictures. It is a small system: data comes in, rules decide what matters now, and a fixed structure shows it. Build prototypes the same way, even small ones, so that they can grow and every state can be shown.

## The layers, bottom to top

| Layer          | Job                                                            | In HmiCraft                                                                                |
| -------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Data interface | Every value the display shows, named by meaning, not by widget | `data` documents: one per domain (`car`, `adas`, `nav`, `media`, `climate`, `alert`, `ui`) |
| Logic          | Decides modes and priorities from the data                     | State groups with `auto` rules; triggers on `dataChanged` and `timer`                      |
| Content        | Pages the user moves between                                   | One `screen` per page, shown by a `navigator`                                              |
| Frame          | What is always there: clock, gear, status, navigation bar      | The shell screen, around the `navigator`                                                   |
| Alerts         | Warnings, calls, dialogs: on top of every page                 | Groups in the shell after the `navigator`, or overlays                                     |
| Telltales      | Warning lamps that nothing may cover                           | The last group in the shell, in fixed places                                               |

Put tokens (colors, sizes, fonts), texts and components under all of it. The start screen is the shell.

## Data interface

- Plan it before drawing. List each signal with name, type, unit, range and what happens when it is missing. In the car these come from the bus; here the prototype simulates them, and a real source can replace the simulation later without touching the screens.
- Screens read data (`$bind`) and never compute business rules in a text. A rule that two places need becomes a data field or a state group.
- User actions write to data (`setData`), and the screens follow. Do not move nodes directly from a button.
- Keep interface state in `data.ui` (current view, page, open menu), so any scenario can put the display into any state.
- Give every field a `designValue` that shows the design at its best, and check the extreme values with `data` in `screenshot`.

## Modes and priorities

- Name the modes (off, welcome, driving, reversing, charging, goodbye) and what each shows. One state group per independent question: gear, theme of the drive mode, alert level, call. Never mix two questions in one group.
- `auto` rules are read from the top and the first that is true wins. Order them by importance, the most critical first, and end with `autoElse`.
- When two things want the same place, decide by priority, not by time: collision warning, then critical fault, then warning, then call, then information. Write the order down once, in the alert list.
- Critical messages appear at once (0–100 ms), stay until the cause is gone and cannot be dismissed. Others may be dismissed or close after a few seconds, and stay readable in a list.

## Components

- Anything that appears twice, or has states of its own, is a component with `params` for what changes: a telltale, a tile, a list row, a dial, a card.
- A component gets values through params and reports with `events`. It may read `data` directly only when it is bound to one signal by nature, like a speed dial.
- Split by what changes together, not by what looks alike.

## Simulation and scenarios

A prototype convinces when people can see every situation, also the rare ones. Build two things early:

1. A moving base: signals (`sine`, `triangle`, sequences) or a `tick` timer that moves speed, power and distance smoothly.
2. A list of scenarios. Each sets the data to one situation (normal drive, low fuel, incoming call, sensor fault…), chosen by a key or a hidden menu. Then every alert and mode can be shown and tested with `play`.

## Order of work

1. Brief: product, display, users, what must always be visible, style. Note what was decided (`remember`).
2. Structure: pages, modes, data, alerts. Show it to the user in a few lines before building a large job.
3. Tokens and texts for all themes.
4. Data and simulation.
5. Components, smallest first, each with a screenshot.
6. Shell and pages.
7. States, alerts, transitions.
8. Scenarios, then check every one in every theme.

## What HmiCraft is not

It makes interactive prototypes and specifications. It does not generate code for a control unit, and its runtime is not certified. Legally required telltales need a monitored, certified path in the product (ISO 26262); say so when the user plans a real vehicle.
