# Drawing: text, 2D and 3D.
add_library(artz_text STATIC text/src/font.cpp text/src/layout.cpp)
target_include_directories(artz_text PUBLIC text/include)
target_link_libraries(artz_text PUBLIC artz_freetype artz_harfbuzz PRIVATE artz_options)

# Values as the logic sends them (and as the recordings of the proofs keep them).
add_library(artz_json STATIC host/src/json.cpp)
target_include_directories(artz_json PUBLIC host/include)
target_link_libraries(artz_json PRIVATE artz_options)

add_executable(proof_text proofs/text_check.cpp proofs/common/recording.cpp)
target_include_directories(proof_text PRIVATE proofs)
target_link_libraries(proof_text PRIVATE artz_text artz_json artz_options)
if(EMSCRIPTEN)
  # A test program for Node: it reads files like any other program. `.cjs`: an old-style module.
  set_target_properties(proof_text PROPERTIES SUFFIX ".cjs")
  target_link_options(proof_text PRIVATE -sNODERAWFS=1 -sALLOW_MEMORY_GROWTH=1 -sDYNAMIC_EXECUTION=0)
endif()

add_library(artz_render STATIC render/src/canvas2d.cpp render/src/gl.cpp render/src/masks.cpp
  render/src/models3d.cpp render/src/pick3d.cpp render/src/pictures.cpp render/src/raster.cpp
  render/src/renderer2d.cpp
  render/src/renderer3d.cpp)
target_include_directories(artz_render PUBLIC render/include PRIVATE render/src)
target_link_libraries(artz_render PUBLIC artz_core artz_text PRIVATE artz_options)
if(NOT EMSCRIPTEN)
  target_include_directories(artz_render SYSTEM PUBLIC third_party/khronos)
endif()

# What the logic tells the drawing: the tree of render nodes and their props.
file(GLOB ARTZ_HOST_SOURCES CONFIGURE_DEPENDS host/src/*.cpp)
list(REMOVE_ITEM ARTZ_HOST_SOURCES ${CMAKE_CURRENT_SOURCE_DIR}/host/src/json.cpp)
add_library(artz_host STATIC ${ARTZ_HOST_SOURCES})
target_link_libraries(artz_host PUBLIC artz_render artz_json PRIVATE artz_options)

add_library(proof_common STATIC proofs/common/recording.cpp proofs/common/scene_loader.cpp
  proofs/common/player.cpp)
target_include_directories(proof_common PUBLIC proofs)
target_link_libraries(proof_common PUBLIC artz_host PRIVATE artz_options)

if(WIN32)
  add_library(artz_platform STATIC platform/windows/gl_window.cpp)
  target_include_directories(artz_platform PUBLIC platform/windows)
  target_link_libraries(artz_platform PUBLIC artz_render opengl32 PRIVATE artz_options)
  add_executable(proof_scene proofs/scene_windows.cpp)
  target_link_libraries(proof_scene PRIVATE proof_common artz_platform artz_options)
  # Random screens: what the renderer keeps between frames.
  add_executable(proof_render_random proofs/render/random.cpp)
  target_link_libraries(proof_render_random PRIVATE proof_common artz_platform artz_options)
  add_executable(proof_render_random3d proofs/render/random3d.cpp)
  target_link_libraries(proof_render_random3d PRIVATE proof_common artz_platform artz_options)
  # The live tree of the editor against the recordings.
  add_executable(proof_drawing proofs/render/drawing.cpp)
  target_link_libraries(proof_drawing PRIVATE proof_common artz_platform artz_options)
  # The same program on the second graphics chip of a laptop.
  add_executable(proof_scene_fast proofs/scene_windows.cpp)
  target_compile_definitions(proof_scene_fast PRIVATE PROOF_FAST_GPU)
  target_link_libraries(proof_scene_fast PRIVATE proof_common artz_platform artz_options)
endif()

if(EMSCRIPTEN)
  add_executable(proof_web proofs/scene_web.cpp)
  target_link_libraries(proof_web PRIVATE proof_common artz_options)
  set_target_properties(proof_web PROPERTIES SUFFIX ".mjs")
  # No code from strings: the desktop editor forbids it (09 § 9.7).
  target_link_options(proof_web PRIVATE -sMIN_WEBGL_VERSION=2 -sMAX_WEBGL_VERSION=2
    -sDYNAMIC_EXECUTION=0 -sALLOW_MEMORY_GROWTH=1 -sMODULARIZE=1 -sEXPORT_ES6=1 -sENVIRONMENT=web
    -sEXPORTED_FUNCTIONS=_malloc,_free -sEXPORTED_RUNTIME_METHODS=UTF8ToString,HEAPU8)
endif()

if(EMSCRIPTEN)
  # The drawing of the editor (packages/renderer-native). No code from strings: the desktop editor
  # forbids it (09 § 9.7).
  add_executable(artz_editor web/editor.cpp)
  target_link_libraries(artz_editor PRIVATE artz_host artz_brotli artz_options)
  set_target_properties(artz_editor PROPERTIES SUFFIX ".mjs")
  target_link_options(artz_editor PRIVATE -sMIN_WEBGL_VERSION=2 -sMAX_WEBGL_VERSION=2
    -sDYNAMIC_EXECUTION=0 -sALLOW_MEMORY_GROWTH=1 -sMODULARIZE=1 -sEXPORT_ES6=1 -sENVIRONMENT=web
    -sEXPORTED_FUNCTIONS=_malloc,_free
    -sEXPORTED_RUNTIME_METHODS=UTF8ToString,HEAPU8,HEAP32,HEAPF64,specialHTMLTargets)
endif()
