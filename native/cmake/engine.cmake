# The engine on a target (stage 6): a package, its logic and its drawing together, and the C
# interface for programs (`artz_engine.h`).
add_library(artz_engine STATIC engine/src/engine.cpp engine/src/c_api.cpp)
target_include_directories(artz_engine PUBLIC engine/include PRIVATE logic/src)
target_link_libraries(artz_engine PUBLIC artz_logic artz_host PRIVATE artz_options)
# Data feeds (engine/src/feeds.h): Windows' own WebSockets, and the engine's own client on plain
# sockets, which the other systems use (and Windows with ARTZ_FEEDS=sockets, for tests).
if(WIN32)
  target_sources(artz_engine PRIVATE engine/src/feeds_windows.cpp engine/src/feeds_sockets.cpp
                                   engine/src/websocket.cpp)
  target_link_libraries(artz_engine PRIVATE winhttp ws2_32)
elseif(EMSCRIPTEN)
  target_sources(artz_engine PRIVATE engine/src/feeds_none.cpp)
else()
  find_package(Threads REQUIRED)
  target_sources(artz_engine PRIVATE engine/src/feeds_sockets.cpp engine/src/websocket.cpp)
  target_link_libraries(artz_engine PRIVATE Threads::Threads)
endif()

if(WIN32)
  # Plays packages with the whole engine and writes pictures (native/tools/engine-golden.mts).
  add_executable(proof_engine proofs/engine/main.cpp)
  target_link_libraries(proof_engine PRIVATE artz_engine artz_platform artz_options)
  # The same on the faster graphics chip of a laptop with two, as HmiCraft Player runs (`--speed`).
  add_executable(proof_engine_fast proofs/engine/main.cpp)
  target_compile_definitions(proof_engine_fast PRIVATE ARTZ_FAST_CHIP)
  target_link_libraries(proof_engine_fast PRIVATE artz_engine artz_platform artz_options)
endif()

if(WIN32)
  # HmiCraft Player: plays a package in a window, through the C interface only.
  add_executable(artz_player WIN32 player/windows/main.cpp player/windows/player.rc
                           player/common/settings.cpp player/common/check.cpp
                           player/common/png.cpp)
  target_include_directories(artz_player PRIVATE player/common)
  set_target_properties(artz_player PROPERTIES OUTPUT_NAME "HmiCraftPlayer")
  target_link_libraries(artz_player PRIVATE artz_engine artz_platform artz_options)
endif()
