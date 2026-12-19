// Where the car's signals come in and the HMI's go out (signals.h).
//
// Two ways in, both from this thread (the thread of the graphics context):
//
// - Raw CAN frames, if the project has a CAN catalog: artz_can_frame(engine, id, extended, bytes,
//   length). The engine decodes them with the project's signal catalog, as the editor does.
//   artz_can_simulate(engine, 0) stops the editor's simulated bus once a real one is connected.
// - Values by name and type, with the setters of the data contract in include/ (hmi_project.h
//   includes it), for example <project>_set_vehicle_speed(engine, kmh). The contract lists every
//   value, its unit, range and CAN signal.
//
// And out: artz_on_write tells which values the HMI changed (a button, a setting), and
// artz_on_can_send which CAN frames it would send for them.
//
// A signal service that runs on another thread puts what it receives into a queue, which
// signals_poll empties.
#include "signals.h"

#include "hmi_project.h"
#include "settings.h"

namespace {

void printWrite(void*, const char* path, const char* json) { artz::player::printWrite(path, json); }

void printCanFrame(void*, unsigned id, int extended, const unsigned char* data, size_t length) {
  artz::player::printCanFrame(id, extended != 0, data, length);
}

}  // namespace

void signals_start(artz_engine* engine, bool print) {
  if (print) {
    artz_on_write(engine, printWrite, nullptr);
    artz_on_can_send(engine, printCanFrame, nullptr);
  }
  // Connect the car's CAN driver or signal service here.
}

void signals_poll(artz_engine* engine) {
  (void)engine;
  // Hand over what came since the last frame, for example:
  //   while (driver_receive(&frame)) artz_can_frame(engine, frame.id, frame.extended, frame.data, frame.length);
}

void signals_stop(artz_engine* engine) {
  (void)engine;
  // Disconnect from the car's CAN driver or signal service here.
}
