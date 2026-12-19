# Instrument clusters

What a cluster has to show, and how production clusters arrange it. Symbols and colors are regulated (ISO 2575, UN R121, FMVSS 101); limits differ by market. Treat the numbers here as good starting points and let the user's specification win.

## What is always visible

| Content                   | Notes                                                                                    |
| ------------------------- | ---------------------------------------------------------------------------------------- |
| Speed                     | Largest element. Digital 120–200 px on a 720 px high display. Never below another layer. |
| Gear                      | P R N D, or M1–M8; the active one clearly marked                                         |
| Telltales                 | Fixed places, see below                                                                  |
| Energy                    | Fuel and range, or battery and range; both for a hybrid                                  |
| Speed limit, set speed    | Next to the speed                                                                        |
| Time, outside temperature | Small, in the corners                                                                    |

Everything else (trip, media, navigation, tyres, energy flow) lives on pages in one central area that the driver changes with the steering wheel keys.

## Zones for 1920×720

- Two dials: 600 px wide, centers near x 390 and 1530, with the pages between x 700 and 1220.
- Corners: time and temperature at the top, fuel and battery at the bottom, gear in the bottom center.
- Telltale rows: at the top, 46 px high, left and right of the center; a second pair at the bottom for faults.
- Keep 30 px free at the edges: the bezel hides part of a real display.

## Telltales

| Color         | Means                                              | Examples                                                                                                           |
| ------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Red           | Danger: stop, or act now                           | Brake, oil pressure, coolant temperature, 12 V battery, airbag, seat belt, steering, high-voltage fault, door open |
| Amber         | Caution: have it checked, or a function is limited | Check engine, ABS, ESC, tyre pressure, low fuel, brake pads, washer fluid, bulb, rear fog light                    |
| Green         | On and working                                     | Turn signals, low beam, position light, READY, ECO, cruise control, lane keeping                                   |
| Blue          | High beam only                                     |                                                                                                                    |
| White or gray | Ready but not active                               | Lane keeping on standby                                                                                            |

- Each lamp has one place that no other lamp and no page uses.
- Lamp check: all lamps light for two to three seconds when the car starts.
- Turn signals blink at about 1.5 Hz, both together for the hazard lights.
- A telltale shows that something is wrong; a message says what to do. Serious faults need both.

## Alerts by priority

| Level       | Look                                     | Closes                                         | Examples                                                     |
| ----------- | ---------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------ |
| Emergency   | Full center card, red, large word, sound | By itself                                      | Collision warning, automatic braking, take over the wheel    |
| Critical    | Center card, red                         | When the cause is gone                         | Brake failure, oil pressure, overheating, high-voltage fault |
| Warning     | Card or banner, amber                    | With OK, or after about 7 s; stays in the list | Tyre pressure, ABS, sensor blocked, low fuel, reduced power  |
| Information | Banner, neutral                          | After about 5 s                                | Service due, software update, key battery                    |

Text: what happened in two to four words, then what to do. "Tyre pressure low. Check rear left." No codes, no exclamation marks. Keep the speed visible in every case.

Functional safety ratings (ASIL A–D, QM) belong to the function in the real system, and only a hazard analysis sets them. Typical in practice: braking and steering warnings B–D, telltales B, comfort messages QM. Never present such a label as certified.

## Driver assistance

Show the road from behind the car: lanes, the own car, the car in front, others beside it. `add_from_library` with `driver-assistance` adds exactly this as a 3D scene, with a recorded drive; page `cars` says how to use it. The picture must agree with what the car does.

| Function                | States to design                                                                                          |
| ----------------------- | --------------------------------------------------------------------------------------------------------- |
| Cruise control, limiter | off, standby, active with set speed, overridden, fault                                                    |
| Adaptive cruise (ACC)   | standby, active on a free road, following (distance bars 1–4), stopped, driver accelerates, not available |
| Lane keeping            | off, searching (gray), active (green lines), departure (line turns red or amber, steering moves), fault   |
| Lane change             | requested, checking, moving, done, blocked by a vehicle                                                   |
| Blind spot              | vehicle beside the car (amber), with the turn signal on (red, blinking)                                   |
| Collision               | warning ("BRAKE"), automatic braking, for vehicles, people, cyclists                                      |
| Hands on the wheel      | hint, then amber, then red "Take over", with growing urgency                                              |
| Traffic signs           | limit, limit ahead, no overtaking, exceeded                                                               |
| Parking                 | distance in steps green, amber, red; cross traffic from the side                                          |

## Layouts and moments

Offer layouts that change the weight, not the content: classic dials, assistance in the center, map across the display, sport with revs and gear, calm with speed only. Besides driving, design: welcome with lamp check, ready, reversing, charging, goodbye with trip summary, and each with the doors open.

## Check list

- Speed readable in every layout and over every alert; no page covers a telltale.
- 0, 8, 88, 188 km/h; −18 °C and 41 °C; range 0 and 1,200 km; the longest street name.
- Day and night theme; a red card on both.
- Two alerts at once: the more important one shows.
- Simulated values move as calmly as a real car.
