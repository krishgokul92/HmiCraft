# The native HmiCraft engine (Docs/plans/native-engine.md). Build with tools/build.mjs.
cmake_minimum_required(VERSION 3.22)
project(hmicraft_native LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
set(ARTZ_DEPS "${CMAKE_CURRENT_SOURCE_DIR}/.deps" CACHE PATH "Third-party sources (tools/fetch-deps.mjs)")

option(ARTZ_SANITIZE "Stop at the first wrong use of memory (tests)" OFF)
option(ARTZ_SYMBOLS "Names of functions in an optimized build (profiles)" OFF)
if(ARTZ_SYMBOLS AND MSVC)
  add_compile_options(/Zi)
  add_link_options(/DEBUG /OPT:REF /OPT:ICF)
endif()
if(ARTZ_SYMBOLS AND EMSCRIPTEN)
  add_link_options(--profiling-funcs)
endif()
if(ARTZ_SANITIZE AND MSVC)
  add_compile_options(/fsanitize=address /Zi)
  # Names in the reports.
  add_link_options(/DEBUG)
endif()

# Compiler options of our own code. Results must not depend on the compiler: no fast math, and no
# contraction of a * b + c, which changes the last digit on processors that have it.
add_library(artz_options INTERFACE)
if(MSVC)
  target_compile_options(artz_options INTERFACE /W4 /WX /utf-8 /fp:precise /permissive-)
  target_compile_definitions(artz_options INTERFACE NOMINMAX WIN32_LEAN_AND_MEAN _CRT_SECURE_NO_WARNINGS)
else()
  target_compile_options(artz_options INTERFACE -Wall -Wextra -Werror -ffp-contract=off -fno-fast-math)
endif()

# Logic: no operating system, no graphics. Every .cpp below core/src belongs to it.
file(GLOB_RECURSE ARTZ_CORE_SOURCES CONFIGURE_DEPENDS core/src/*.cpp)
if(ARTZ_CORE_SOURCES)
  add_library(artz_core STATIC ${ARTZ_CORE_SOURCES})
  target_include_directories(artz_core PUBLIC core/include)
  target_link_libraries(artz_core PRIVATE artz_options)
endif()

include(cmake/third-party.cmake)
include(cmake/drawing.cmake)
include(cmake/expr.cmake OPTIONAL)
include(cmake/model.cmake OPTIONAL)
include(cmake/package.cmake OPTIONAL)
include(cmake/logic.cmake)
include(cmake/engine.cmake)

# Unit tests: one program, every .cpp below tests.
if(NOT EMSCRIPTEN)
  file(GLOB ARTZ_TEST_SOURCES CONFIGURE_DEPENDS tests/*.cpp)
  if(ARTZ_TEST_SOURCES)
    add_executable(artz_tests ${ARTZ_TEST_SOURCES})
    target_include_directories(artz_tests SYSTEM PRIVATE ${ARTZ_DEPS}/doctest ${ARTZ_DEPS}/stb)
    # The CAN bit helpers are tested directly (logic/src/can.h), the WebSocket protocol of the
    # engine's feed client (engine/src/websocket.h), the masks of the renderer (render/src/masks.h),
    # and the apps' shared parts (player/common).
    target_include_directories(artz_tests PRIVATE logic/src engine/src render/src player/common)
    # (websocket.cpp comes with artz_engine.)
    target_sources(artz_tests PRIVATE player/common/settings.cpp player/common/check.cpp
                                    player/common/png.cpp)
    target_link_libraries(artz_tests PRIVATE artz_options)
    foreach(lib artz_core artz_text artz_logic artz_engine)
      if(TARGET ${lib})
        target_link_libraries(artz_tests PRIVATE ${lib})
      endif()
    endforeach()
  endif()
endif()
include(cmake/prepare.cmake OPTIONAL)
