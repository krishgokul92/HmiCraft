// The usual entry point. Systems with another one (Android's android_main) leave this file out of
// the build and call app_run themselves.
#include "app.h"

int main(int argc, char** argv) { return app_run(argc, argv); }
