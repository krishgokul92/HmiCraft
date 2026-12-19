# The HmiCraft engine from source, as it comes in an integration kit. Our own code needs C++17 and
# OpenGL ES 3.0; Yoga (layout) needs C++20. No other system library: the app finds the OpenGL ES
# functions (artz_options.gl). Results must not depend on the compiler: no fast math, and no
# contraction of a * b + c.
cmake_minimum_required(VERSION 3.22)

option(ARTZ_FEEDS "Data feeds over WebSockets, for the desk (--feeds); off for systems without sockets" ON)
option(ARTZ_WARNINGS_AS_ERRORS "Stop at warnings in the engine's own code" OFF)

set(E ${CMAKE_CURRENT_SOURCE_DIR})
set(T ${E}/third_party)

add_library(artz_options INTERFACE)
if(MSVC)
  target_compile_options(artz_options INTERFACE /W4 /utf-8 /fp:precise /permissive-)
  target_compile_definitions(artz_options INTERFACE NOMINMAX WIN32_LEAN_AND_MEAN _CRT_SECURE_NO_WARNINGS)
  if(ARTZ_WARNINGS_AS_ERRORS)
    target_compile_options(artz_options INTERFACE /WX)
  endif()
else()
  target_compile_options(artz_options INTERFACE -Wall -Wextra -ffp-contract=off -fno-fast-math)
  if(ARTZ_WARNINGS_AS_ERRORS)
    target_compile_options(artz_options INTERFACE -Werror)
  endif()
endif()

# FreeType: TrueType, CFF and variable fonts, the gray rasterizer and the stroker.
set(FT ${T}/freetype)
add_library(artz_freetype STATIC
  ${FT}/src/base/ftsystem.c ${FT}/src/base/ftinit.c ${FT}/src/base/ftdebug.c
  ${FT}/src/base/ftbase.c ${FT}/src/base/ftbbox.c ${FT}/src/base/ftbitmap.c
  ${FT}/src/base/ftglyph.c ${FT}/src/base/ftmm.c ${FT}/src/base/ftstroke.c
  ${FT}/src/truetype/truetype.c ${FT}/src/cff/cff.c ${FT}/src/sfnt/sfnt.c
  ${FT}/src/psaux/psaux.c ${FT}/src/psnames/psnames.c ${FT}/src/pshinter/pshinter.c
  ${FT}/src/smooth/smooth.c)
target_include_directories(artz_freetype BEFORE PUBLIC ${T}/freetype-config)
target_include_directories(artz_freetype SYSTEM PUBLIC ${FT}/include)
target_compile_definitions(artz_freetype PRIVATE FT2_BUILD_LIBRARY
  PUBLIC FT_CONFIG_MODULES_H=<hc-ftmodule.h> FT_CONFIG_OPTIONS_H=<hc-ftoption.h>)

# HarfBuzz: shaping.
add_library(artz_harfbuzz STATIC ${T}/harfbuzz/src/harfbuzz.cc)
target_include_directories(artz_harfbuzz SYSTEM PUBLIC ${T}/harfbuzz/src)
target_compile_features(artz_harfbuzz PUBLIC cxx_std_17)

# Yoga: layout of stacks.
file(GLOB_RECURSE ARTZ_YOGA_SOURCES CONFIGURE_DEPENDS ${T}/yoga/yoga/*.cpp)
add_library(artz_yoga STATIC ${ARTZ_YOGA_SOURCES})
target_include_directories(artz_yoga SYSTEM PUBLIC ${T}/yoga)
set_target_properties(artz_yoga PROPERTIES CXX_STANDARD 20 CXX_STANDARD_REQUIRED ON)

foreach(lib artz_freetype artz_harfbuzz artz_yoga)
  if(MSVC)
    target_compile_options(${lib} PRIVATE /w /utf-8 /bigobj)
    target_compile_definitions(${lib} PRIVATE _CRT_SECURE_NO_WARNINGS)
  else()
    target_compile_options(${lib} PRIVATE -w -ffp-contract=off -fno-fast-math)
  endif()
endforeach()

# Values, expressions, packages, pictures and models as data.
file(GLOB_RECURSE ARTZ_CORE_SOURCES CONFIGURE_DEPENDS ${E}/core/src/*.cpp)
add_library(artz_core STATIC ${ARTZ_CORE_SOURCES})
target_include_directories(artz_core PUBLIC ${E}/core/include)
target_link_libraries(artz_core PRIVATE artz_options)

# Fonts and text.
add_library(artz_text STATIC ${E}/text/src/font.cpp ${E}/text/src/layout.cpp)
target_include_directories(artz_text PUBLIC ${E}/text/include)
target_link_libraries(artz_text PUBLIC artz_freetype artz_harfbuzz PRIVATE artz_options)

# Drawing in 2D and 3D with OpenGL ES 3.0.
add_library(artz_render STATIC ${E}/render/src/canvas2d.cpp ${E}/render/src/gl.cpp
  ${E}/render/src/masks.cpp ${E}/render/src/models3d.cpp ${E}/render/src/pick3d.cpp
  ${E}/render/src/pictures.cpp ${E}/render/src/raster.cpp ${E}/render/src/renderer2d.cpp
  ${E}/render/src/renderer3d.cpp)
target_include_directories(artz_render PUBLIC ${E}/render/include PRIVATE ${E}/render/src)
target_include_directories(artz_render SYSTEM PUBLIC ${T}/khronos)
target_link_libraries(artz_render PUBLIC artz_core artz_text PRIVATE artz_options)

# The tree of render nodes that the logic keeps up to date.
add_library(artz_json STATIC ${E}/host/src/json.cpp)
target_include_directories(artz_json PUBLIC ${E}/host/include)
target_link_libraries(artz_json PRIVATE artz_options)
add_library(artz_host STATIC ${E}/host/src/drawing.cpp ${E}/host/src/nodes.cpp)
target_link_libraries(artz_host PUBLIC artz_render artz_json PRIVATE artz_options)

# The logic: documents, nodes, props, states, actions, data, input, animations, CAN.
file(GLOB ARTZ_LOGIC_SOURCES CONFIGURE_DEPENDS ${E}/logic/src/*.cpp)
add_library(artz_logic STATIC ${ARTZ_LOGIC_SOURCES})
target_include_directories(artz_logic PUBLIC ${E}/logic/include PRIVATE ${E}/logic/src)
target_link_libraries(artz_logic PUBLIC artz_core PRIVATE artz_yoga artz_options)

# The engine and its C interface, artz_engine.h.
add_library(artz_engine STATIC ${E}/engine/src/engine.cpp ${E}/engine/src/c_api.cpp)
target_include_directories(artz_engine PUBLIC ${E}/engine/include PRIVATE ${E}/logic/src)
target_link_libraries(artz_engine PUBLIC artz_logic artz_host PRIVATE artz_options)
if(NOT ARTZ_FEEDS)
  target_sources(artz_engine PRIVATE ${E}/engine/src/feeds_none.cpp)
elseif(WIN32)
  target_sources(artz_engine PRIVATE ${E}/engine/src/feeds_windows.cpp
    ${E}/engine/src/feeds_sockets.cpp ${E}/engine/src/websocket.cpp)
  target_link_libraries(artz_engine PRIVATE winhttp ws2_32)
else()
  find_package(Threads REQUIRED)
  target_sources(artz_engine PRIVATE ${E}/engine/src/feeds_sockets.cpp ${E}/engine/src/websocket.cpp)
  target_link_libraries(artz_engine PRIVATE Threads::Threads)
  if(QNX)
    # QNX keeps the socket functions in libsocket, and its full POSIX headers behind _QNX_SOURCE.
    target_link_libraries(artz_engine PRIVATE socket)
    target_compile_definitions(artz_engine PRIVATE _QNX_SOURCE)
  endif()
endif()
