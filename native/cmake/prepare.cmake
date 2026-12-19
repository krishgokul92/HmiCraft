# Preparing pictures and environment light on the author's computer (12 § 12.9 and 12.11). The
# deploy tool uses it as WebAssembly, the tests also as a normal library.
file(GLOB ARTZ_PREPARE_SOURCES CONFIGURE_DEPENDS prepare/src/*.cpp)
list(FILTER ARTZ_PREPARE_SOURCES EXCLUDE REGEX "/wasm\\.cpp$")
add_library(artz_prepare STATIC ${ARTZ_PREPARE_SOURCES})
target_include_directories(artz_prepare PUBLIC prepare/include PRIVATE core/src)
target_include_directories(artz_prepare SYSTEM PRIVATE ${ARTZ_DEPS}/stb)
target_link_libraries(artz_prepare PUBLIC artz_core PRIVATE artz_options)

if(EMSCRIPTEN)
  # A module without Emscripten's JavaScript: packages/deploy/src/prepare.ts calls it directly.
  # tools/prepare-wasm.mjs puts it into the deploy tool.
  target_compile_options(artz_prepare PRIVATE -msimd128)
  add_executable(artz_prepare_wasm prepare/src/wasm.cpp)
  target_link_libraries(artz_prepare_wasm PRIVATE artz_prepare artz_options)
  set_target_properties(artz_prepare_wasm PROPERTIES SUFFIX ".wasm")
  target_link_options(artz_prepare_wasm PRIVATE --no-entry -sSTANDALONE_WASM=1
    -sALLOW_MEMORY_GROWTH=1 -sMAXIMUM_MEMORY=4GB -sSTACK_SIZE=1MB -sFILESYSTEM=0)
endif()

if(TARGET artz_tests)
  target_link_libraries(artz_tests PRIVATE artz_prepare)
endif()

# Proofs (native/README.md): our ETC2 against the graphics driver.
if(WIN32)
  add_executable(proof_prepare_gpu proofs/prepare/gpu.cpp)
  # The same program on the second graphics chip of a laptop.
  add_executable(proof_prepare_gpu_fast proofs/prepare/gpu.cpp)
  target_compile_definitions(proof_prepare_gpu_fast PRIVATE PROOF_FAST_GPU)
  foreach(proof proof_prepare_gpu proof_prepare_gpu_fast)
    target_link_libraries(${proof} PRIVATE artz_prepare proof_common artz_platform artz_options)
  endforeach()
endif()

# What the native build makes of files, to compare with the WebAssembly module
# (tools/prepare-proof.mts).
if(NOT EMSCRIPTEN)
  add_executable(proof_prepare proofs/prepare/main.cpp proofs/common/recording.cpp)
  target_include_directories(proof_prepare PRIVATE proofs)
  target_link_libraries(proof_prepare PRIVATE artz_prepare artz_json artz_options)
endif()
