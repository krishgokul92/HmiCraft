include(cmake/yoga.cmake)

# The logic of stage 5: documents, nodes, props, expressions, data, events and actions.
file(GLOB ARTZ_LOGIC_SOURCES CONFIGURE_DEPENDS logic/src/*.cpp)
add_library(artz_logic STATIC ${ARTZ_LOGIC_SOURCES})
target_include_directories(artz_logic PUBLIC logic/include PRIVATE logic/src)
target_link_libraries(artz_logic PUBLIC artz_core PRIVATE artz_yoga artz_options)

if(EMSCRIPTEN)
  # The logic for the editor (packages/logic-native, native/tools/logic-wasm.mjs). No code from
  # strings: the desktop editor forbids it (09 § 9.7). Node runs it in the tests.
  add_executable(artz_logic_web web/logic.cpp)
  set_target_properties(artz_logic_web PROPERTIES OUTPUT_NAME "artz_logic" SUFFIX ".mjs")
  target_link_libraries(artz_logic_web PRIVATE artz_logic artz_core artz_options)
  target_link_options(artz_logic_web PRIVATE -sDYNAMIC_EXECUTION=0 -sALLOW_MEMORY_GROWTH=1
    -sMODULARIZE=1 -sEXPORT_ES6=1 -sENVIRONMENT=web,node -sSTACK_SIZE=4MB
    -sEXPORTED_FUNCTIONS=_malloc,_free
    -sEXPORTED_RUNTIME_METHODS=UTF8ToString,HEAPU8,HEAP32,HEAPF64)
endif()

# Plays behavior tests for native/tools/conformance.ts.
add_executable(artz_conformance proofs/conformance/main.cpp)
target_link_libraries(artz_conformance PRIVATE artz_logic artz_core artz_options)
