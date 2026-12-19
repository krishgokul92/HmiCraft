# Models: proof programs for the section MODL (12 § 12.10).
add_executable(proof_model proofs/model/main.cpp proofs/common/recording.cpp)
target_include_directories(proof_model PRIVATE proofs)
target_link_libraries(proof_model PRIVATE artz_core artz_json artz_options)
if(EMSCRIPTEN)
  # A test program for Node: it reads files like any other program. `.cjs`: an old-style module.
  set_target_properties(proof_model PROPERTIES SUFFIX ".cjs")
  target_link_options(proof_model PRIVATE -sNODERAWFS=1 -sALLOW_MEMORY_GROWTH=1 -sEXIT_RUNTIME=1)
endif()
