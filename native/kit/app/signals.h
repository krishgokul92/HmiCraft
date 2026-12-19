/**
 * Where the car's signals come in and the HMI's go out. This is the part the car's software team
 * connects to its CAN driver or signal service; the rest of the app stays as it is.
 */
#pragma once

#include "artz_engine.h"

/** Once, after the package is loaded. `print`: show the HMI's writes and CAN frames (--writes). */
void signals_start(artz_engine* engine, bool print);
/** Before every frame: hand the signals that came since the last frame to the engine. */
void signals_poll(artz_engine* engine);
/** Once, before the engine ends. */
void signals_stop(artz_engine* engine);
