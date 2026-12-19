/**
 * The app on every system: reads its settings (the command line, and app.cfg next to the
 * package), opens the display through platform.h, starts the engine with the package, and runs
 * the frame loop with the signals (signals.h). `--check` draws the reference frames and compares
 * them (common/check.h). A system's own entry point calls this: main.cpp has the usual `main`;
 * Android's NativeActivity calls it from `android_main`.
 */
#pragma once

int app_run(int argc, char** argv);
