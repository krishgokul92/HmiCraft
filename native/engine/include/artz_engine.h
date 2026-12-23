/*
 * The HmiCraft engine for a program on the target (Docs/plans/native-engine.md, section 4.5).
 *
 *   artz_engine* e = artz_create(&options);         // with an OpenGL ES 3.0 context current
 *   artz_load(e, "project.hcpkg");
 *   artz_resize(e, 1920, 720, 1.0);
 *   artz_set_number(e, "data.vehicle.speed", 87.5); // from CAN, a simulator, anything
 *   artz_on_write(e, on_write, user);              // the driver changed something
 *   artz_can_frame(e, 0x123, 0, bytes, 8);         // or raw frames, decoded by the project
 *   artz_pointer(e, ARTZ_DOWN, 0, x, y, ARTZ_TOUCH, 0, 0);
 *   artz_frame(e, dt_ms);                          // logic and drawing of one frame
 *
 * Plain C, so that any system, language and older car project can use it. Every call must come
 * from the thread of the graphics context. Texts are UTF-8. Positions are pixels of the window,
 * from its top left corner.
 */
#ifndef ARTZ_ENGINE_H
#define ARTZ_ENGINE_H

#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct artz_engine artz_engine;

/** Finds an OpenGL ES function of the current context by its name. */
typedef void* (*artz_gl_function)(const char* name);

typedef struct artz_options {
  /** Required. */
  artz_gl_function gl;
  /** Id of a device profile of the project; NULL or "" for its active one, else its first. */
  const char* device_profile;
  /** The screen to start with; NULL or "" for the project's start screen. */
  const char* start_screen;
  /** NULL or "" for the project's default. */
  const char* locale;
  const char* theme;
  /** Seed of `random()`. */
  double seed;
  /** The color around the device screen, "#RRGGBB"; NULL for black. */
  const char* background;
  /**
   * 1: connect the project's data feeds (WebSockets, 08 § 8.5), a desk mode for prototypes; 0:
   * none. Every build has them except one made without sockets (a kit's ARTZ_FEEDS=OFF).
   */
  int data_feeds;
  /**
   * Milliseconds since 1970 that `time.now` stays at, with local time as UTC, so that pictures of
   * a project are the same on every computer (the kit's check); 0: the system's clock and time
   * zone.
   */
  double clock_ms;
} artz_options;

/** Pointer phases. */
enum { ARTZ_DOWN = 0, ARTZ_MOVE = 1, ARTZ_UP = 2, ARTZ_CANCEL = 3, ARTZ_LEAVE = 4 };
/** Pointer kinds. */
enum { ARTZ_MOUSE = 0, ARTZ_TOUCH = 1, ARTZ_PEN = 2 };
/** Keys held, added together. */
enum { ARTZ_SHIFT = 1, ARTZ_CTRL = 2, ARTZ_ALT = 4, ARTZ_META = 8 };
/** Levels of messages. */
enum { ARTZ_INFO = 0, ARTZ_WARNING = 1, ARTZ_ERROR = 2 };

/** NULL if the graphics driver cannot run the engine; `artz_create_error` tells why. */
artz_engine* artz_create(const artz_options* options);
const char* artz_create_error(void);
void artz_destroy(artz_engine* engine);

/** Opens a package and starts it. 0 if it cannot be played; `artz_error` tells why. */
int artz_load(artz_engine* engine, const char* path);
int artz_load_bytes(artz_engine* engine, const void* bytes, size_t size);
/** The last problem, or "". Valid until the next call. */
const char* artz_error(const artz_engine* engine);
/** Size of the device screen of the project, design px. */
double artz_width(const artz_engine* engine);
double artz_height(const artz_engine* engine);

/** The window in px, and px per design px for a screen of normal density (1, or 1.5, 2…). */
void artz_resize(artz_engine* engine, int width, int height, double density);

/**
 * Values from outside, by their path in the data (`data.vehicle.speed`). They act as the editor's
 * Live values do: they stand until they are set again, taken away or cleared. A number that is
 * none (NaN, infinite) is `artz_set_none`.
 */
void artz_set_number(artz_engine* engine, const char* path, double value);
void artz_set_bool(artz_engine* engine, const char* path, int value);
void artz_set_text(artz_engine* engine, const char* path, const char* value);
/** Any value as JSON text; "null" is `artz_set_none`. 0 if it is not JSON. */
int artz_set_json(artz_engine* engine, const char* path, const char* json);
/**
 * The value is not known now: a sensor fault, a bus that is silent. The design sees no value
 * (null) and shows what its author chose for that, such as "--". An old value must not stay on
 * the screen as if it were true.
 */
void artz_set_none(artz_engine* engine, const char* path);
/** Takes back what was set: the field shows its CAN value again, or what the project gives it. */
void artz_clear(artz_engine* engine, const char* path);
/** A value of the data as JSON text, or NULL. Valid until the next call. */
const char* artz_get_json(artz_engine* engine, const char* path);

/** The project wrote to its data: the path and the value as JSON text. */
typedef void (*artz_write_function)(void* user, const char* path, const char* json);
void artz_on_write(artz_engine* engine, artz_write_function function, void* user);
/** Errors and warnings of the project, with the screen or component and the node they are about. */
typedef void (*artz_log_function)(void* user, int level, const char* message);
void artz_on_log(artz_engine* engine, artz_log_function function, void* user);

/**
 * CAN (P1, 05 § 5.9.1). A frame from the car's bus, decoded with the project's signal catalog in
 * the next frame. `extended`: 1 for a 29-bit id. `length`: 0 to 8 bytes, or a CAN FD length up
 * to 64. Frames of messages the project does not know are kept in its bus log only. When the
 * frames of a message with a time limit stop, its values go after that time (null).
 */
void artz_can_frame(artz_engine* engine, unsigned id, int extended, const unsigned char* data,
                  size_t length);
/** Frames the project sends: the driver changed a value that belongs to a CAN signal. */
typedef void (*artz_can_function)(void* user, unsigned id, int extended, const unsigned char* data,
                                size_t length);
void artz_on_can_send(artz_engine* engine, artz_can_function function, void* user);

/**
 * The editor's simulation of the car: signal waves, CSV recordings and the simulated CAN bus.
 *
 * 0 (the default): none of it. A field that only the simulation feeds has no value (null) until
 * `artz_set_…`, a CAN frame or a data feed gives it one. 1: as in the editor's Play, with values
 * that are made up: for a show without a car, never in one. Applies to projects loaded later too.
 */
void artz_simulate(artz_engine* engine, int on);
/** The older name of `artz_simulate`. */
void artz_can_simulate(artz_engine* engine, int on);

/** A finger, mouse or pen. `button`: 0 the main one, 1 the middle, 2 the other. */
void artz_pointer(artz_engine* engine, int phase, int id, double x, double y, int kind, int button,
                int keys);
/** One finger: `artz_pointer` with id 0 and ARTZ_TOUCH. */
void artz_touch(artz_engine* engine, int phase, double x, double y);
/** Wheel or touchpad, px. */
void artz_wheel(artz_engine* engine, double x, double y, double dx, double dy);
/** A key by its name as web browsers give it: "Enter", "ArrowLeft", "a"… */
void artz_key(artz_engine* engine, int down, const char* key, int keys, int repeat);

/** Logic and drawing of one frame, into the window (framebuffer 0). */
void artz_frame(artz_engine* engine, double dt_ms);
/** The same into another framebuffer. */
void artz_frame_to(artz_engine* engine, double dt_ms, unsigned framebuffer);
/** Only the logic of one frame, for a window that is not shown. */
void artz_step(artz_engine* engine, double dt_ms);
/** 1 while pictures, fonts or models of the project are still being loaded; `artz_step` takes them. */
int artz_loading(const artz_engine* engine);
/**
 * Draws what the last step left into a picture of the window's size (`artz_resize`): RGBA, the top
 * row first, width × height × 4 bytes. With `rgba` NULL or `size` too small it draws nothing and
 * returns the bytes needed. Returns 0 without a project, or when the graphics chip cannot draw a
 * picture that large. For checks and pictures of a project.
 */
size_t artz_picture(artz_engine* engine, unsigned char* rgba, size_t size);

/** Milliseconds the last frame took: logic and drawing, of the processor. */
double artz_logic_ms(const artz_engine* engine);
double artz_draw_ms(const artz_engine* engine);

#ifdef __cplusplus
}
#endif

#endif /* ARTZ_ENGINE_H */
