// Where the car's signals come in and the HMI's go out (signals.h).
//
// Two ways in, both from this thread (the thread of the graphics context):
//
// - Raw CAN frames, if the project has a CAN catalog: artz_can_frame(engine, id, extended, bytes,
//   length). The engine decodes them with the project's signal catalog, as the editor does.
// - Values by name and type, with the setters of the data contract in include/ (hmi_project.h
//   includes it), for example <project>_set_vehicle_speed(engine, kmh). The contract lists every
//   value, its unit, range and CAN signal.
//
// The simulation of the editor is off here (--demo turns it on for a show): what only it gave has
// no value until the car sets it. A field with a start value of its own shows that one, which can
// look real; the README lists them. For those that come from the car, say in signals_start that
// they are not known yet: artz_set_none(engine, "data.vehicle.range").
//
// Say the same when a value is not known any more (a sensor fault, a service that stopped): the
// last value must not stay on the screen as if it were true. For CAN frames the engine does this
// itself, after the time limit of the message (the contract lists it).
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
